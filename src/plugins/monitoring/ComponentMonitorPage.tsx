import type { Context } from '@deepseek-ai/cordis'
import { useQuery } from '@tanstack/react-query'
import { Alert, Button, Card, Empty, Input, Select, Space, Statistic, Typography } from 'antd'
import { Boxes, RefreshCw, Search } from 'lucide-react'
import { useState } from 'react'
import { monitorApi } from '@/api/observability'
import { PageHeader } from '@/shell/components/PageHeader'
import { useScopeState } from '@/shell/scope-service'
import type { KubeResource } from '@/types/api'
import { record, userFacingError } from '../shared'
import {
  buildChartDefinitions,
  buildMetricDefinitions,
  instantValue,
  queryStep,
  resultSeries,
  type PrometheusContext,
} from '@/domain/dashboard/prometheus'
import { chartOption, formatMetric } from '@/domain/dashboard/charts'
import { EChart } from './EChart'

interface DashboardResponse {
  items?: KubeResource[]
}

async function loadComponentDashboards(cluster: string): Promise<KubeResource[]> {
  const response = (await monitorApi.componentDashboards(cluster)) as KubeResource[] | DashboardResponse
  return Array.isArray(response) ? response : response.items || []
}

async function queryComponentPanels(context: PrometheusContext) {
  const charts = buildChartDefinitions(context)
  const metrics = buildMetricDefinitions(context, charts)
  const end = Date.now()
  const start = end - 60 * 60_000
  const [metricResponses, chartResponses] = await Promise.all([
    Promise.all(metrics.map((metric) => monitorApi.query({ query: metric.query, time: end / 1000 }))),
    Promise.all(
      charts.map((chart) =>
        monitorApi.queryRange({ query: chart.queries[0]!.query, start: start / 1000, end: end / 1000, step: queryStep(end - start) }),
      ),
    ),
  ])
  return {
    metrics: metrics.map((metric, index) => ({ ...metric, value: instantValue(metricResponses[index]) })),
    charts: charts.map((chart, index) => ({
      chart,
      state: { series: resultSeries(chartResponses[index], chart.queries[0]!), loading: false, error: '' },
    })),
  }
}

export function ComponentMonitorPage({ ctx }: { ctx: Context }) {
  const scope = useScopeState()
  const platformControlCluster = scope.clusters.find((item) => !item.isMemberCluster)?.clusterName || ''
  const [cluster, setCluster] = useState(platformControlCluster)
  const [selected, setSelected] = useState('')
  const [keyword, setKeyword] = useState('')
  const clusters = scope.clusters.filter((item) => !item.isMemberCluster)
  const targetCluster = cluster || platformControlCluster || clusters[0]?.clusterName || ''
  const dashboardsQuery = useQuery({
    queryKey: ['component-dashboards', targetCluster],
    queryFn: () => loadComponentDashboards(targetCluster),
    enabled: Boolean(targetCluster),
  })
  const dashboards = dashboardsQuery.data || []
  const filtered = dashboards.filter((dashboard) =>
    `${dashboard.metadata.name} ${String(record(dashboard.spec).title || '')}`.toLowerCase().includes(keyword.trim().toLowerCase()),
  )
  const active = dashboards.find((dashboard) => dashboard.metadata.name === selected) || filtered[0]
  const context: PrometheusContext = {
    contextKind: 'component',
    cluster: targetCluster,
    namespace: 'kubecube-monitoring',
    workload: '',
    instance: '',
    node: '',
  }
  const panelsQuery = useQuery({
    queryKey: ['component-panels', targetCluster, active?.metadata.name],
    queryFn: () => queryComponentPanels(context),
    enabled: Boolean(targetCluster && active),
    refetchInterval: 60_000,
  })

  return (
    <div>
      <PageHeader
        breadcrumbs={['平台治理', '监控']}
        title="组件监控"
        description="查看 KubeCube 监控组件 Dashboard 与 Prometheus 指标。"
        actions={
          <>
            <Select
              className="min-w-[190px]"
              value={targetCluster || undefined}
              placeholder="选择管控集群"
              options={clusters.map((item) => ({ label: item.clusterDisplayName || item.clusterName, value: item.clusterName }))}
              onChange={setCluster}
            />
            <Button icon={<RefreshCw size={14} />} loading={dashboardsQuery.isFetching} onClick={() => void dashboardsQuery.refetch()}>
              刷新
            </Button>
          </>
        }
      />
      {dashboardsQuery.isError || panelsQuery.isError ? (
        <Alert className="mb-3" type="error" showIcon message={userFacingError(dashboardsQuery.error || panelsQuery.error)} />
      ) : null}
      <section className="console-panel console-panel-body mb-4">
        <Space wrap>
          <Input
            prefix={<Search size={14} />}
            placeholder="搜索组件"
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
          />
          <Select
            className="min-w-[240px]"
            value={active?.metadata.name}
            placeholder="选择组件 Dashboard"
            options={filtered.map((dashboard) => ({
              label: String(record(dashboard.spec).title || dashboard.metadata.name),
              value: dashboard.metadata.name,
            }))}
            onChange={setSelected}
          />
          <Typography.Text type="secondary">{filtered.length} 个 Dashboard</Typography.Text>
        </Space>
      </section>
      {active ? (
        <>
          <DashboardOverview dashboard={active} />
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            {(panelsQuery.data?.metrics || []).map((metric) => {
              const formatted = formatMetric(metric.value, metric.unit)
              return (
                <Card key={metric.key}>
                  <Statistic title={metric.label} value={formatted.value} suffix={formatted.unit} loading={panelsQuery.isLoading} />
                </Card>
              )
            })}
          </div>
          <div className="mt-4 grid gap-4 xl:grid-cols-2">
            {(panelsQuery.data?.charts || []).map(({ chart, state }) => (
              <section key={chart.key} className="console-panel">
                <div className="console-panel-body">
                  <Typography.Title level={4} className="!mb-0 !text-[16px]">
                    {chart.title}
                  </Typography.Title>
                  <Typography.Text type="secondary">{chart.description}</Typography.Text>
                  {state.series.length ? (
                    <EChart ctx={ctx} option={chartOption(chart, state)} ariaLabel={chart.title} />
                  ) : (
                    <Empty className="py-10" description="暂无监控数据" />
                  )}
                </div>
              </section>
            ))}
          </div>
        </>
      ) : (
        <div className="console-panel console-panel-body grid min-h-[260px] place-items-center">
          <Empty image={<Boxes size={32} />} description={dashboardsQuery.isLoading ? '正在加载组件 Dashboard' : '暂无组件 Dashboard'} />
        </div>
      )}
    </div>
  )
}

function DashboardOverview({ dashboard }: { dashboard: KubeResource }) {
  return (
    <section className="console-panel console-panel-body mb-4">
      <Typography.Title level={3} className="!mb-1 !text-[18px]">
        {String(record(dashboard.spec).title || dashboard.metadata.name)}
      </Typography.Title>
      <Typography.Paragraph type="secondary" className="!mb-0">
        {String(record(dashboard.spec).description || 'KubeCube 组件监控 Dashboard')} · {dashboard.metadata.name}
      </Typography.Paragraph>
    </section>
  )
}
