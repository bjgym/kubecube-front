import { msg, useMessage } from '@/shell/i18n/messages'
import { Alert, Button, Segmented, Select, Statistic, Table, Typography } from 'antd'
import { Check, Minus } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { useMemo, useState, type ReactNode } from 'react'
import { monitorApi } from '@/api/observability'
import { formatDate } from '@/utils/format'
import { EmptyState, LoadingState } from '@/shell/components/feedback.tsx'
import { TargetStatus, usePromTargets, type TargetResult } from './MonitoringTarget'
import { Panel, PanelBody, Section } from '@/shell/components/primitives.tsx'
import { useCompactLayout } from '@/shell/use-media-query'
import { chartOption, formatMetric, statLink, tableCell, tableColumnLabel, tableLink } from '@/domain/dashboard/charts'
import {
  buildVariableOptions,
  hasDashboardRows,
  parseLabelValuesRequest,
  parseRows,
  parseVariables,
  selectVariableValue,
  seriesLabelValues,
  labelValues,
  visibleRows,
  type DashboardTarget,
  type DynamicPanel,
  type DynamicRow,
} from '@/domain/dashboard/parser'
import { tableFromResponses, resultSeries, instantValue } from '@/domain/dashboard/prometheus'
import {
  dashboardResourceName,
  dashboardSpec,
  fallbackNotice,
  panelQueries,
  panelSpan,
  type DashboardContextKind,
} from '@/domain/dashboard/source'
import { EChart } from '@/shell/components/EChart.tsx'

/**
 * The Dashboard custom resource's panels.
 *
 * The Vue console read a Dashboard CR (`cube-resource-namespace`,
 * `cube-workload-resource`, `cube-pod-resource`, …) and rendered whatever rows
 * and panels it declared, with variables resolved from `label_values(...)`,
 * table panels mapped through their styles, and drill-down links on cells and
 * single stats. The React page queries only its built-in PromQL, so a dashboard
 * the platform shipped had no effect at all.
 *
 * The definition layer was already complete and tested; this is the surface
 * that loads it.
 */
/** The window a dashboard query covers, resolved once per render pass. */
function windowFor(rangeMinutes: number): { start: number; end: number; stepMs: number } {
  const end = Math.floor(Date.now() / 1000)
  const start = end - rangeMinutes * 60
  return { start, end, stepMs: rangeMinutes * 60_000 }
}

async function loadVariableOptions(variables: ReturnType<typeof parseVariables>, rangeMinutes: number): Promise<Record<string, string[]>> {
  const { start, end } = windowFor(rangeMinutes)
  const resolved: Record<string, string[]> = {}
  for (const variable of variables) {
    const parsed = parseLabelValuesRequest(variable.request)
    if (!parsed) {
      resolved[variable.name] = []
      continue
    }
    const response = parsed.metric
      ? await monitorApi.series({ 'match[]': parsed.metric, start, end: end })
      : await monitorApi.labels(parsed.label, { start, end })
    resolved[variable.name] = parsed.metric ? seriesLabelValues(response, parsed.label) : labelValues(response)
  }
  return resolved
}

export function DashboardPanels({
  contextKind,
  cluster,
  namespace,
  workload,
  component,
  rangeMinutes,
  refreshMs,
  contextValues,
  fallback,
  componentSource,
}: {
  contextKind: DashboardContextKind
  cluster: string
  namespace: string
  workload?: string
  component?: string
  rangeMinutes: number
  refreshMs: number
  contextValues: Record<string, string>
  /** Rendered only when the Dashboard definition is missing, empty or failed. */
  fallback?: ReactNode
  componentSource?: { dashboard: unknown; retry: () => void }
}) {
  const msg = useMessage()

  const resource = dashboardResourceName({ contextKind, workload, component })
  const compact = useCompactLayout(640)
  const definition = useQuery({
    queryKey: ['dashboard-definition', cluster, resource],
    queryFn: () => monitorApi.dashboard(cluster, resource),
    enabled: Boolean(cluster && !componentSource),
    retry: false,
    staleTime: 5 * 60_000,
  })
  const spec = dashboardSpec(componentSource?.dashboard ?? definition.data)
  const variables = useMemo(() => (spec ? parseVariables(spec) : []), [spec])

  // Variable options come from the same `label_values` request the CR declares.
  const variableQuery = useQuery({
    queryKey: ['dashboard-variables', cluster, namespace, resource, variables.map((v) => [v.name, v.request]), rangeMinutes],
    retry: false,
    queryFn: () => loadVariableOptions(variables, rangeMinutes),
    enabled: Boolean(cluster && variables.length),
  })

  const [selected, setSelected] = useState<Record<string, string>>({})
  // Derived, not mutated in place: a variable the operator has not chosen yet
  // takes the value its own options and the page context imply.
  const values = useMemo(() => {
    const merged = { ...contextValues }
    for (const variable of variables) {
      const options = buildVariableOptions(variableQuery.data?.[variable.name] || variable.options || [], variable.includeAll)
      const chosen = selected[variable.name]
      if (chosen && options.includes(chosen)) merged[variable.name] = chosen
      else if (options.length) merged[variable.name] = selectVariableValue(options, contextValues[variable.name] || '', variable.includeAll)
    }
    return merged
  }, [contextValues, selected, variables, variableQuery.data])

  const rows: DynamicRow[] = spec ? parseRows(spec) : []
  const [hiddenPanels, setHiddenPanels] = useState<Record<string, boolean>>({})
  // Derived from the definition and the visibility choices, so a re-render
  // does not re-parse the CR or re-filter the rows.
  const shown = visibleRows(rows, hiddenPanels)

  // One request per target, in the order the panels declare them; the results
  // are grouped back onto the panel they came from.
  const queries = panelQueries(shown, values)
  const results = usePromTargets(
    ['dashboard-panels', cluster, namespace, resource],
    queries,
    rangeMinutes,
    refreshMs,
    Boolean(cluster && !variableQuery.isLoading && !definition.isError),
  )
  const byPanel = new Map<string, TargetResult[]>()
  queries.forEach((entry, index) => {
    const list = byPanel.get(entry.panelId) || []
    list[entry.targetIndex] = results[index]!
    byPanel.set(entry.panelId, list)
  })
  const rendered = shown.map((row) => ({
    ...row,
    panels: row.panels.map((panel) => {
      const responses = (byPanel.get(panel.id) || []).map((result) => result.data)
      if (panel.type === 'table') {
        const table = tableFromResponses(responses, panel.targets, panel.tableStyles)
        return { ...panel, tableRows: table.rows, tableColumns: table.columns }
      }
      if (panel.type === 'singleStat') {
        return {
          ...panel,
          stats: panel.targets.map((target, index) => ({
            name: targetLabel(target, index),
            value: instantValue(responses[index]),
          })),
        }
      }
      return {
        ...panel,
        state: {
          series: panel.targets.flatMap((target, index) =>
            responses[index] ? resultSeries(responses[index], { ...target, name: target.name, color: '' }) : [],
          ),
          loading: false,
          error: '',
        },
      }
    }),
  }))

  if (definition.isLoading) return <LoadingState text={msg('正在加载 Dashboard 定义')} minHeight={200} />
  if (definition.isError || !spec || !hasDashboardRows(rows)) {
    const reason = definition.isError ? 'failed' : !spec ? 'missing' : 'empty'
    return (
      <>
        <div className="mb-4">
          <Alert
            type={definition.isError ? 'warning' : 'info'}
            showIcon
            className={compact ? '!flex-wrap gap-y-2 [overflow-wrap:anywhere]' : '[overflow-wrap:anywhere]'}
            classNames={{ actions: compact ? 'basis-full !ms-0 text-right' : undefined }}
            title={fallbackNotice(reason, definition.error?.message)}
            action={
              <Button
                loading={definition.isFetching}
                onClick={() => (componentSource ? componentSource.retry() : void definition.refetch())}
              >
                {msg('重试加载定义')}
              </Button>
            }
          />
        </div>
        {fallback}
      </>
    )
  }

  const panels = rows.flatMap((row) => row.panels)
  const switches = (
    <div className="flex flex-wrap gap-2">
      {panels.map((panel) => {
        const visible = hiddenPanels[panel.id] !== false
        return (
          <Button
            key={panel.id}
            className="max-w-full !h-auto !whitespace-normal [overflow-wrap:anywhere]"
            size="small"
            icon={visible ? <Check size={14} className="text-info" /> : <Minus size={14} className="text-ink-weak" />}
            aria-pressed={visible}
            onClick={() => setHiddenPanels((current) => ({ ...current, [panel.id]: current[panel.id] === false }))}
          >
            {panel.title}
          </Button>
        )
      })}
    </div>
  )

  return (
    <>
      {variableQuery.isError && (
        <Alert
          type="warning"
          message={msg('看板变量加载失败，请检查筛选范围')}
          action={<Button onClick={() => void variableQuery.refetch()}>{msg('重试变量')}</Button>}
        />
      )}
      {variableQuery.isLoading && <LoadingState text={msg('正在读取看板变量')} minHeight={60} />}
      {variables.length ? (
        <Panel className="mb-4">
          <PanelBody>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,16rem),1fr))] gap-3">
              {variables.map((variable) => {
                const options = buildVariableOptions(variableQuery.data?.[variable.name] || variable.options || [], variable.includeAll)
                return (
                  <div
                    key={variable.name}
                    className="grid min-w-0 grid-cols-[fit-content(40%)_minmax(0,1fr)] items-center gap-2 [overflow-wrap:anywhere]"
                  >
                    <Typography.Text type="secondary">{variable.label || variable.name}</Typography.Text>
                    <Select
                      className="w-full min-w-0"
                      aria-label={variable.label || variable.name}
                      value={values[variable.name]}
                      disabled={!options.length}
                      placeholder={options.length ? msg('请选择') : msg('暂无可选值')}
                      options={options.map((option) => ({ value: option, label: option }))}
                      onChange={(next) => setSelected((current) => ({ ...current, [variable.name]: next }))}
                    />
                  </div>
                )
              })}
            </div>
          </PanelBody>
        </Panel>
      ) : null}
      <div className="mb-3">
        {panels.length > 6 ? (
          <details>
            <summary className="cursor-pointer text-ink-weak">
              {msg('选择面板 · 已显示')} {panels.filter((panel) => hiddenPanels[panel.id] !== false).length} / {panels.length}
            </summary>
            <div className="mt-2">{switches}</div>
          </details>
        ) : (
          switches
        )}
      </div>
      {rendered.map((row, rowIndex) => (
        <RowPanels key={row.name + '-' + rowIndex} name={row.name} panels={row.panels} values={values} byPanel={byPanel} />
      ))}
    </>
  )
}

// Query status describes the entire target. Template variables are resolved only on each individual series.
function targetLabel(target: DashboardTarget, index: number) {
  const label = target.legend || target.name
  return label.includes('{{') ? msg('序列 {{0}}', index + 1) : label
}

function PanelStatus({ panel, results }: { panel: DynamicPanel; results: TargetResult[] }) {
  const msg = useMessage()

  const first = results[0]
  if (!first) return null
  const statuses = results.map((result, index) => (
    <TargetStatus key={index} target={result} label={panel.targets[index] ? targetLabel(panel.targets[index], index) : panel.title} />
  ))
  // Once the entire panel is ready, keep individual completion times available without repeating them above the chart.
  if (!results.every((result) => result.isSuccess)) return <div className="mb-2">{statuses}</div>
  if (results.length === 1) {
    return (
      <div className="mb-2">
        <TargetStatus target={first} label={panel.title} showLabel={false} />
      </div>
    )
  }
  const latest = Math.max(...results.map((result) => result.dataUpdatedAt))
  return (
    <details className="mb-2">
      <summary className="cursor-pointer text-xs text-ink-weak">
        {msg('上次成功')} {formatDate(new Date(latest).toISOString(), true)}
      </summary>
      <div className="mt-1">{statuses}</div>
    </details>
  )
}

function RowPanels({
  name,
  panels,
  values,
  byPanel,
}: {
  name: string
  panels: DynamicPanel[]
  values: Record<string, string>
  byPanel: Map<string, TargetResult[]>
}) {
  const msg = useMessage()

  const compact = useCompactLayout(760)
  return (
    <div className="mb-4">
      <Typography.Text strong>{name}</Typography.Text>
      <div className="mt-2 grid grid-cols-12 gap-3">
        {panels.map((panel) => (
          <div
            key={panel.id}
            className="min-w-0"
            style={{ gridColumn: compact ? '1 / -1' : `span ${Math.min(12, Math.round(panelSpan(panel) / 2))}` }}
          >
            <Panel className="h-full [overflow-wrap:anywhere]">
              <PanelBody>
                <Section title={panel.title}>
                  <PanelStatus panel={panel} results={byPanel.get(panel.id) ?? []} />
                  {byPanel.get(panel.id)?.every((result) => !result.dataUpdatedAt) ? null : panel.type === 'graph' ? (
                    panel.state.series.length ? (
                      <EChart
                        option={chartOption(
                          {
                            key: panel.id as never,
                            title: panel.title,
                            description: '',
                            footer: '',
                            unit: panel.unit,
                            queries: panel.targets.map((target) => ({ name: target.name, query: target.query, color: '' })),
                          },
                          panel.state,
                          panel,
                        )}
                        ariaLabel={panel.title}
                      />
                    ) : (
                      <EmptyState text={msg('暂无监控数据')} minHeight={220} />
                    )
                  ) : panel.type === 'table' ? (
                    <DashTable panel={panel} values={values} compact={compact} />
                  ) : (
                    <DashStats panel={panel} values={values} />
                  )}
                </Section>
              </PanelBody>
            </Panel>
          </div>
        ))}
      </div>
    </div>
  )
}

function DashTable({ panel, values, compact }: { panel: DynamicPanel; values: Record<string, string>; compact: boolean }) {
  const msg = useMessage()

  if (compact && !panel.tableRows.length) return <EmptyState text={msg('暂无监控数据')} minHeight={120} />
  const cell = (column: string, row: Record<string, unknown>) => {
    const text = tableCell(panel, column, row)
    const href = tableLink(panel, column, row, values)
    return href ? (
      <a href={href} target="_blank" rel="noreferrer">
        {text}
      </a>
    ) : (
      text
    )
  }
  return (
    <Table<{ key: number; cells: Record<string, unknown> }>
      size="small"
      dataSource={panel.tableRows.map((cells, key) => ({ key, cells }))}
      pagination={{ pageSize: 8, hideOnSinglePage: true, simple: compact, showSizeChanger: false }}
      showHeader={!compact}
      className="[overflow-wrap:anywhere]"
      tableLayout={compact ? 'fixed' : undefined}
      columns={
        compact
          ? [
              {
                key: 'values',
                render: (_, { cells }) => (
                  <dl className="@container m-0 grid grid-cols-1 gap-2">
                    {panel.tableColumns.map((column) => (
                      <div
                        className="grid grid-cols-1 gap-0.5 @min-[216px]:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] @min-[216px]:gap-2"
                        key={column}
                      >
                        <dt className="text-balance text-ink-weak">{tableColumnLabel(panel, column)}</dt>
                        <dd className="m-0">{cell(column, cells)}</dd>
                      </div>
                    ))}
                  </dl>
                ),
              },
            ]
          : panel.tableColumns.map((column) => ({
              title: tableColumnLabel(panel, column),
              key: column,
              render: (_, { cells }) => cell(column, cells),
            }))
      }
      locale={{ emptyText: msg('暂无数据') }}
    />
  )
}

function DashStats({ panel, values }: { panel: DynamicPanel; values: Record<string, string> }) {
  const msg = useMessage()

  if (!panel.stats.length) return <EmptyState text={msg('暂无监控数据')} minHeight={120} />
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,7rem),1fr))] gap-3">
      {panel.stats.map((stat) => {
        const href = stat.value === null ? '' : statLink(panel, stat.value, values)
        const formatted = formatMetric(stat.value, panel.unit)
        const body = (
          <Statistic
            title={panel.stats.length === 1 && (stat.name === panel.title || !panel.targets[0]?.legend) ? undefined : stat.name}
            value={stat.value === null ? msg('无数据') : formatted.value}
            suffix={stat.value === null ? undefined : formatted.unit}
          />
        )
        return href ? (
          <a key={stat.name} href={href} target="_blank" rel="noreferrer">
            {body}
          </a>
        ) : (
          <div key={stat.name}>{body}</div>
        )
      })}
    </div>
  )
}

/** The segmented control a page shows to pick a component dashboard, kept here so both pages agree. */
export function ComponentDashboardPicker({
  names,
  value,
  onChange,
}: {
  names: string[]
  value: string
  onChange: (value: string) => void
}) {
  if (!names.length) return null
  return (
    <Segmented value={value} options={names.map((name) => ({ value: name, label: name }))} onChange={(next) => onChange(String(next))} />
  )
}
