import { Alert, Button, Segmented, Select, Space, Statistic, Table, Typography } from 'antd'
import { useQuery } from '@tanstack/react-query'
import { useMemo, useState, type ReactNode } from 'react'
import { monitorApi } from '@/api/observability'
import { ErrorState, EmptyState, LoadingState } from '@/shell/components/feedback.tsx'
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
  type DynamicPanel,
  type DynamicRow,
} from '@/domain/dashboard/parser'
import { tableFromResponses, resultSeries, queryStep } from '@/domain/dashboard/prometheus'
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
}) {
  const resource = dashboardResourceName({ contextKind, workload, component })
  const definition = useQuery({
    queryKey: ['dashboard-definition', cluster, resource],
    queryFn: () => monitorApi.dashboard(cluster, resource),
    enabled: Boolean(cluster),
    staleTime: 5 * 60_000,
  })
  const spec = dashboardSpec(definition.data)
  const variables = useMemo(() => (spec ? parseVariables(spec) : []), [spec])

  // Variable options come from the same `label_values` request the CR declares.
  const variableQuery = useQuery({
    queryKey: ['dashboard-variables', cluster, variables.map((variable) => variable.name).join(','), rangeMinutes],
    queryFn: () => loadVariableOptions(variables, rangeMinutes),
    enabled: Boolean(cluster && variables.length),
  })

  const [selected, setSelected] = useState<Record<string, string>>({})
  // Derived, not mutated in place: a variable the operator has not chosen yet
  // takes the value its own options and the page context imply.
  const values = useMemo(() => {
    const merged = { ...contextValues, ...selected }
    for (const variable of variables) {
      if (merged[variable.name]) continue
      const options = buildVariableOptions(variableQuery.data?.[variable.name] || variable.options || [], variable.includeAll)
      if (!options.length) continue
      merged[variable.name] = selectVariableValue(options, contextValues[variable.name] || '', variable.includeAll)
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
  const rangeMinutesKey = rangeMinutes
  const panelQuery = useQuery({
    queryKey: ['dashboard-panels', cluster, namespace, resource, rangeMinutesKey, queries.map((entry) => entry.query).join('|')],
    queryFn: async () => {
      const { start, end, stepMs } = windowFor(rangeMinutes)
      const step = queryStep(stepMs)
      const responses = await Promise.all(
        queries.map((entry) =>
          entry.instant
            ? monitorApi.query({ query: entry.query, time: end })
            : monitorApi.queryRange({ query: entry.query, start, end, step }),
        ),
      )
      // Fold each response back onto its panel: a graph collects series, a
      // table merges rows through its styles, a single stat reads one value.
      const byPanel = new Map<string, unknown[]>()
      queries.forEach((entry, index) => {
        const list = byPanel.get(entry.panelId) || []
        list.push(responses[index])
        byPanel.set(entry.panelId, list)
      })
      return shown.map((row) => ({
        ...row,
        panels: row.panels.map((panel) => {
          const responses = byPanel.get(panel.id) || []
          if (panel.type === 'table') {
            const table = tableFromResponses(responses, panel.targets, panel.tableStyles)
            return { ...panel, tableRows: table.rows, tableColumns: table.columns }
          }
          if (panel.type === 'singleStat') {
            return {
              ...panel,
              stats: panel.targets.map((target, index) => ({
                name: target.legend || target.name,
                value: responses[index] ? instantLast(responses[index]) : null,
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
    },
    enabled: Boolean(cluster && queries.length),
    refetchInterval: refreshMs || false,
  })

  if (definition.isLoading) return <LoadingState text="正在加载 Dashboard 定义" minHeight={200} />
  if (definition.isError) {
    return (
      <>
        <Alert
          className="mb-4"
          type="warning"
          showIcon
          message={fallbackNotice('failed', String((definition.error as Error)?.message || ''))}
        />
        {fallback}
      </>
    )
  }
  if (!spec)
    return (
      <>
        <Alert className="mb-4" type="info" showIcon message={fallbackNotice('missing')} />
        {fallback}
      </>
    )
  if (!hasDashboardRows(rows))
    return (
      <>
        <Alert className="mb-4" type="info" showIcon message={fallbackNotice('empty')} />
        {fallback}
      </>
    )

  return (
    <>
      {variables.length ? (
        <Panel className="mb-4">
          <PanelBody>
            <div className="flex flex-wrap gap-3">
              {variables.map((variable) => {
                const options = buildVariableOptions(variableQuery.data?.[variable.name] || variable.options || [], variable.includeAll)
                return (
                  <div key={variable.name} className="flex min-w-0 flex-wrap items-center gap-2 [overflow-wrap:anywhere]">
                    <Typography.Text type="secondary">{variable.label || variable.name}</Typography.Text>
                    <Select
                      className="w-40 max-w-full"
                      aria-label={variable.label || variable.name}
                      value={values[variable.name]}
                      disabled={!options.length}
                      placeholder={options.length ? '请选择' : '暂无可选值'}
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
      <div className="mb-3 flex flex-wrap gap-2">
        {rows
          .flatMap((row) => row.panels)
          .map((panel) => {
            const visible = hiddenPanels[panel.id] !== false
            return (
              <Button
                key={panel.id}
                className="max-w-full !h-auto !whitespace-normal [overflow-wrap:anywhere]"
                size="small"
                type={visible ? 'primary' : 'default'}
                aria-pressed={visible}
                onClick={() => setHiddenPanels((current) => ({ ...current, [panel.id]: current[panel.id] === false ? true : false }))}
              >
                {panel.title}
              </Button>
            )
          })}
      </div>
      {panelQuery.isError ? (
        <div className="mt-3 mb-3">
          <ErrorState
            description={String((panelQuery.error as Error)?.message || panelQuery.error)}
            onRetry={() => void panelQuery.refetch()}
          />
        </div>
      ) : null}
      {(panelQuery.data || shown).map((row, rowIndex) => (
        <RowPanels key={`${row.name}-${rowIndex}`} name={row.name} panels={row.panels} values={values} />
      ))}
    </>
  )
}

function instantLast(response: unknown): number | null {
  const data = (response as Record<string, any> | undefined)?.data
  const result = Array.isArray(data?.result) ? data.result : []
  const first = result[0] as Record<string, any> | undefined
  const raw = Array.isArray(first?.value) ? first.value[1] : Array.isArray(first?.values) ? first.values.at(-1)?.[1] : undefined
  const value = Number(raw)
  return Number.isFinite(value) ? value : null
}

function RowPanels({ name, panels, values }: { name: string; panels: DynamicPanel[]; values: Record<string, string> }) {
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
            <Panel>
              <PanelBody>
                <Section title={panel.title}>
                  {panel.type === 'graph' ? (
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
                      <EmptyState text="暂无监控数据" minHeight={220} />
                    )
                  ) : panel.type === 'table' ? (
                    <Table
                      size="small"
                      rowKey={(_row, index) => String(index)}
                      dataSource={panel.tableRows}
                      pagination={{ pageSize: 8, hideOnSinglePage: true }}
                      columns={panel.tableColumns.map((column) => ({
                        title: tableColumnLabel(panel, column),
                        dataIndex: column,
                        key: column,
                        render: (_value: unknown, row: Record<string, unknown>) => {
                          const text = tableCell(panel, column, row)
                          const href = tableLink(panel, column, row, values)
                          return href ? (
                            <a href={href} target="_blank" rel="noreferrer">
                              {text}
                            </a>
                          ) : (
                            text
                          )
                        },
                      }))}
                      locale={{ emptyText: '暂无数据' }}
                    />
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

function DashStats({ panel, values }: { panel: DynamicPanel; values: Record<string, string> }) {
  if (!panel.stats.length) return <EmptyState text="暂无监控数据" minHeight={120} />
  return (
    <Space wrap>
      {panel.stats.map((stat) => {
        const href = stat.value === null ? '' : statLink(panel, stat.value, values)
        const formatted = formatMetric(stat.value, panel.unit)
        const body = (
          <Statistic
            title={panel.stats.length === 1 && stat.name === panel.title ? undefined : stat.name}
            value={stat.value === null ? '无数据' : formatted.value}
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
    </Space>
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
