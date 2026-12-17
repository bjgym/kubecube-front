import { useQuery } from '@tanstack/react-query'
import { Alert, Button, Segmented, Select, Space, Typography } from 'antd'
import { RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { monitorApi } from '@/api/observability'
import { useScopeState } from '@/shell/scope-service'
import { ErrorState, EmptyState, LoadingState } from '@/shell/components/feedback.tsx'
import { PageHeader } from '@/shell/components/PageHeader'
import { Metric, MetricGroup, Panel, PanelBody, Section } from '@/shell/components/primitives.tsx'
import {
  buildChartDefinitions,
  buildMetricDefinitions,
  instantValue,
  queryStep,
  resultSeries,
  type PrometheusContext,
} from '@/domain/dashboard/prometheus'
import { chartOption, formatMetric } from '@/domain/dashboard/charts'
import type { ChartDefinition, ChartState, MetricDefinition } from '@/domain/dashboard/parser'
import { userFacingError } from '../shared'
import { EChart } from '@/shell/components/EChart.tsx'
import { DashboardPanels } from './DashboardPanels'

const RANGES = [
  { label: '15 分钟', value: 15 },
  { label: '1 小时', value: 60 },
  { label: '6 小时', value: 360 },
  { label: '24 小时', value: 1440 },
  { label: '7 天', value: 10080 },
]

const REFRESH = [
  { label: '关闭', value: 0 },
  { label: '30 秒', value: 30_000 },
  { label: '1 分钟', value: 60_000 },
  { label: '5 分钟', value: 300_000 },
]

interface DashboardData {
  metrics: Array<MetricDefinition & { value: number | null }>
  charts: Array<{ definition: ChartDefinition; state: ChartState }>
}

async function queryDashboard(context: PrometheusContext, rangeMinutes: number): Promise<DashboardData> {
  const charts = buildChartDefinitions(context)
  const metrics = buildMetricDefinitions(context, charts)
  const end = Date.now()
  const start = end - rangeMinutes * 60_000
  const [metricValues, chartValues] = await Promise.all([
    Promise.all(metrics.map((metric) => monitorApi.query({ query: metric.query, time: end / 1000 }))),
    Promise.all(
      charts.map(async (definition) => {
        const query = definition.queries[0]!
        const response = await monitorApi.queryRange({
          query: query.query,
          start: start / 1000,
          end: end / 1000,
          step: queryStep(end - start),
        })
        return { definition, state: { series: resultSeries(response, query), loading: false, error: '' } }
      }),
    ),
  ])
  return {
    metrics: metrics.map((metric, index) => ({ ...metric, value: instantValue(metricValues[index]) })),
    charts: chartValues,
  }
}

export function DashboardPage() {
  const scope = useScopeState()
  const [rangeMinutes, setRangeMinutes] = useState(60)
  const [refreshMs, setRefreshMs] = useState(0)
  const ready = Boolean(scope.cluster && scope.namespace)
  const context: PrometheusContext = {
    contextKind: 'namespace',
    cluster: scope.cluster,
    namespace: scope.namespace,
    workload: '',
    instance: '',
    node: '',
  }
  // The platform's own Dashboard CR is the first source: its rows and panels
  // are what the console shipped, and the built-in metric view is the fallback
  // when a context has no definition.
  const dashboardValues = {
    tenant: scope.tenant,
    project: scope.project,
    cluster: scope.cluster,
    namespace: scope.namespace,
    instance: '',
    workload: '',
    node: '',
  }
  const query = useQuery({
    queryKey: ['monitoring-dashboard', scope.cluster, scope.namespace, rangeMinutes],
    queryFn: () => queryDashboard(context, rangeMinutes),
    enabled: ready,
    refetchInterval: refreshMs || false,
  })

  return (
    <div>
      <PageHeader
        breadcrumbs={['资源控制台', '可观测性']}
        title="资源监控"
        description={`${scope.namespace || (scope.allNamespaces ? '全部空间' : '当前空间')} · ${scope.cluster || '未选择集群'}，查看资源用量与趋势。`}
        actions={
          <Button icon={<RefreshCw size={14} />} loading={query.isFetching} disabled={!ready} onClick={() => void query.refetch()}>
            立即刷新
          </Button>
        }
      />
      <Panel className="mb-4">
        <PanelBody>
          <Space wrap>
            <Typography.Text type="secondary">时间范围</Typography.Text>
            <Segmented value={rangeMinutes} options={RANGES} onChange={(value) => setRangeMinutes(Number(value))} />
            <Typography.Text type="secondary">自动刷新</Typography.Text>
            <Select className="w-[130px]" value={refreshMs} options={REFRESH} onChange={setRefreshMs} />
          </Space>
        </PanelBody>
      </Panel>
      {!scope.cluster ? (
        <Alert className="mb-4" type="warning" showIcon message="请先选择集群与空间" />
      ) : !scope.namespace ? (
        <Alert className="mb-4" type="warning" showIcon message="请选择一个空间查看资源监控" />
      ) : null}
      {query.isError ? (
        <div className="mb-4">
          <ErrorState
            title="监控刷新失败，当前仍显示上次成功加载的数据。"
            description={userFacingError(query.error)}
            onRetry={() => void query.refetch()}
          />
        </div>
      ) : null}
      {ready ? (
        <DashboardPanels
          contextKind="namespace"
          cluster={scope.cluster}
          namespace={scope.namespace}
          rangeMinutes={rangeMinutes}
          refreshMs={refreshMs}
          contextValues={dashboardValues}
        />
      ) : null}
      {ready ? (
        <>
          <Typography.Text type="secondary" className="mt-2 mb-2 block">
            以下为内置指标视图，作为 Dashboard 定义缺失或不可用时的兜底。
          </Typography.Text>
          {query.data?.metrics.length ? (
            <MetricGroup aria-label="核心指标">
              {query.data.metrics.map((metric) => {
                const formatted = formatMetric(metric.value, metric.unit)
                return (
                  <Metric
                    key={metric.key}
                    label={metric.label}
                    value={formatted.value}
                    suffix={formatted.unit}
                    caption={metric.caption}
                    loading={query.isLoading}
                  />
                )
              })}
            </MetricGroup>
          ) : null}
          <div className="mt-4 grid gap-4 xl:grid-cols-2">
            {(query.data?.charts || []).map(({ definition, state }) => (
              <Panel key={definition.key}>
                <PanelBody>
                  <Section title={definition.title} description={definition.description}>
                    {state.series.length ? (
                      <EChart option={chartOption(definition, state)} ariaLabel={definition.title} />
                    ) : query.isLoading ? (
                      <LoadingState text="正在加载监控数据" minHeight={280} />
                    ) : (
                      <EmptyState text="暂无监控数据" minHeight={280} />
                    )}
                  </Section>
                </PanelBody>
              </Panel>
            ))}
          </div>
        </>
      ) : null}
    </div>
  )
}
