import { msg, useMessage } from '@/shell/i18n/messages'
import { useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Segmented, Select, Typography } from 'antd'
import { RefreshCw } from 'lucide-react'
import { useState, useContext } from 'react'
import { ScopeContext, useScopeState } from '@/shell/scope-service'
import { TargetStatus, usePromTargets } from './MonitoringTarget'
import { useCompactLayout } from '@/shell/use-media-query'
import { EmptyState } from '@/shell/components/feedback.tsx'
import { PageHeader } from '@/shell/components/PageHeader'
import { Metric, MetricGroup, Panel, PanelBody, Section } from '@/shell/components/primitives.tsx'
import {
  buildChartDefinitions,
  buildMetricDefinitions,
  instantValue,
  resultSeries,
  type PrometheusContext,
} from '@/domain/dashboard/prometheus'
import { chartOption, formatMetric } from '@/domain/dashboard/charts'

import { EChart } from '@/shell/components/EChart.tsx'
import { DashboardPanels } from './DashboardPanels'

const RANGES = [
  {
    get label() {
      return msg('15 分钟')
    },
    value: 15,
  },
  {
    get label() {
      return msg('1 小时')
    },
    value: 60,
  },
  {
    get label() {
      return msg('6 小时')
    },
    value: 360,
  },
  {
    get label() {
      return msg('24 小时')
    },
    value: 1440,
  },
  {
    get label() {
      return msg('7 天')
    },
    value: 10080,
  },
]

const REFRESH = [
  {
    get label() {
      return msg('关闭')
    },
    value: 0,
  },
  {
    get label() {
      return msg('30 秒')
    },
    value: 30_000,
  },
  {
    get label() {
      return msg('1 分钟')
    },
    value: 60_000,
  },
  {
    get label() {
      return msg('5 分钟')
    },
    value: 300_000,
  },
]

export function BuiltInDashboard({
  context,
  rangeMinutes,
  refreshMs,
}: {
  context: PrometheusContext
  rangeMinutes: number
  refreshMs: number
}) {
  const msg = useMessage()

  const charts = buildChartDefinitions(context)
  const metrics = buildMetricDefinitions(context, charts)
  const results = usePromTargets(
    ['monitoring-dashboard', context.cluster, context.namespace, context.instance],
    [
      ...metrics.map((metric) => ({ panelId: metric.key, targetIndex: 0, instant: true, query: metric.query })),
      ...charts.flatMap((chart) =>
        chart.queries.map((target, targetIndex) => ({ panelId: chart.key, targetIndex, instant: false, query: target.query })),
      ),
    ],
    rangeMinutes,
    refreshMs,
    !!context.cluster,
  )

  return (
    <>
      <MetricGroup aria-label={msg('核心指标')}>
        {metrics.map((metric, i) => {
          const target = results[i]!
          const formatted = formatMetric(instantValue(target.data), metric.unit)
          return (
            <Metric
              key={metric.key}
              label={metric.label}
              value={formatted.value}
              suffix={formatted.unit}
              caption={
                <>
                  {metric.caption}
                  <TargetStatus target={target} label={metric.label} showLabel={false} />
                </>
              }
              loading={target.isLoading}
            />
          )
        })}
      </MetricGroup>

      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        {charts.map((definition, index) => {
          const chartIndex = metrics.length + charts.slice(0, index).reduce((n, c) => n + c.queries.length, 0)
          const seriesTargets = results.slice(chartIndex, chartIndex + definition.queries.length)

          const state = {
            series: seriesTargets.flatMap((target, index) => (target.data ? resultSeries(target.data, definition.queries[index]!) : [])),
            error: '',
            loading: false,
          }
          return (
            <Panel key={definition.key}>
              <PanelBody>
                <Section title={definition.title} description={definition.description}>
                  {seriesTargets.map((target, index) => (
                    <TargetStatus key={index} label={definition.queries[index]!.name} target={target} />
                  ))}
                  {state.series.length ? (
                    <EChart option={chartOption(definition, state)} ariaLabel={definition.title} />
                  ) : seriesTargets.every((t) => !t.dataUpdatedAt) ? null : (
                    <EmptyState text={msg('暂无监控数据')} minHeight={280} />
                  )}
                </Section>
              </PanelBody>
            </Panel>
          )
        })}
      </div>
    </>
  )
}

export function DashboardPage() {
  const msg = useMessage()

  const scope = useScopeState()
  const service = useContext(ScopeContext)
  const queryClient = useQueryClient()
  const [rangeMinutes, setRangeMinutes] = useState(60)
  const compact = useCompactLayout(600)
  const [refreshMs, setRefreshMs] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  const ready = Boolean(scope.cluster && scope.namespace)
  const context: PrometheusContext = {
    contextKind: 'namespace',
    cluster: scope.cluster,
    namespace: scope.namespace,
    workload: '',
    instance: '',
    node: '',
  }
  // The platform's Dashboard CR is the source; the built-in metric view is
  // rendered inside DashboardPanels only when that definition is unavailable.
  const dashboardValues = {
    tenant: scope.tenant,
    project: scope.project,
    cluster: scope.cluster,
    namespace: scope.namespace,
    instance: '',
    workload: '',
    node: '',
  }
  const refresh = async () => {
    setRefreshing(true)
    try {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['monitoring-dashboard', scope.cluster, scope.namespace] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard-definition', scope.cluster] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard-variables', scope.cluster] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard-panels', scope.cluster, scope.namespace] }),
      ])
    } finally {
      setRefreshing(false)
    }
  }

  return (
    <div>
      <PageHeader
        breadcrumbs={[msg('资源控制台'), msg('可观测性')]}
        title={msg('资源监控')}
        description={
          <span className="block text-balance">
            {scope.namespace || (scope.allNamespaces ? msg('全部空间') : msg('当前空间'))} · {scope.cluster || msg('未选择集群')}
            {msg('，查看资源用量与趋势。')}
          </span>
        }
        actions={
          <Button icon={<RefreshCw size={14} />} loading={refreshing} disabled={!ready} onClick={() => void refresh()}>
            {msg('立即刷新')}
          </Button>
        }
      />
      <Panel className="mb-4">
        <PanelBody>
          <div className={compact ? 'grid grid-cols-[auto_minmax(0,1fr)] items-center gap-2' : 'flex items-center gap-3'}>
            <Typography.Text type="secondary">{msg('时间范围')}</Typography.Text>
            {compact ? (
              <Select aria-label={msg('时间范围')} value={rangeMinutes} options={RANGES} onChange={setRangeMinutes} />
            ) : (
              <Segmented value={rangeMinutes} options={RANGES} onChange={(value) => setRangeMinutes(Number(value))} />
            )}
            <Typography.Text type="secondary">{msg('自动刷新')}</Typography.Text>
            <Select
              aria-label={msg('自动刷新')}
              className={compact ? 'w-full' : 'w-[130px]'}
              value={refreshMs}
              options={REFRESH}
              onChange={setRefreshMs}
            />
          </div>
        </PanelBody>
      </Panel>
      {!scope.cluster ? (
        <Alert className="mb-4" type="warning" showIcon message={msg('请先选择集群与空间')} />
      ) : !scope.namespace ? (
        <Alert
          className="mb-4"
          type="warning"
          showIcon
          message={msg('请选择一个空间查看资源监控')}
          description={
            <div>
              {msg('指标按空间隔离，不提供全部空间汇总。切换空间将保留时间范围。')}
              <Select
                aria-label={msg('选择监控空间')}
                showSearch
                className="w-full max-w-sm"
                placeholder={msg('选择监控空间')}
                loading={scope.loading}
                options={scope.namespaces.map((ns) => ({ label: ns.metadata.name, value: ns.metadata.name }))}
                onChange={(value) => void service?.setNamespace(value)}
              />
            </div>
          }
        />
      ) : null}
      {ready ? (
        <DashboardPanels
          key={scope.cluster + '/' + scope.namespace}
          contextKind="namespace"
          cluster={scope.cluster}
          namespace={scope.namespace}
          rangeMinutes={rangeMinutes}
          refreshMs={refreshMs}
          contextValues={dashboardValues}
          fallback={<BuiltInDashboard context={context} rangeMinutes={rangeMinutes} refreshMs={refreshMs} />}
        />
      ) : null}
    </div>
  )
}
