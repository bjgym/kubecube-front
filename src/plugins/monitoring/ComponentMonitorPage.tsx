import { useQuery } from '@tanstack/react-query'
import { Button, Input, Select, Typography } from 'antd'
import { RefreshCw, Search } from 'lucide-react'
import { useState } from 'react'
import { monitorApi } from '@/api/observability'
import { clusterTargetOption } from '@/domain/cluster-target'
import { PageHeader } from '@/shell/components/PageHeader'
import { EmptyState, ErrorState, LoadingState } from '@/shell/components/feedback.tsx'
import { Metric, MetricGroup, Panel, PanelBody, PanelToolbar, Section } from '@/shell/components/primitives.tsx'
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
import { EChart } from '@/shell/components/EChart.tsx'
import { DashboardPanels } from './DashboardPanels'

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

export function ComponentMonitorPage() {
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
              options={clusters.map((item) => clusterTargetOption(item, item.clusterDisplayName || item.clusterName))}
              onChange={setCluster}
              popupMatchSelectWidth={false}
            />
            <Button icon={<RefreshCw size={14} />} loading={dashboardsQuery.isFetching} onClick={() => void dashboardsQuery.refetch()}>
              刷新
            </Button>
          </>
        }
      />
      {dashboardsQuery.isError || panelsQuery.isError ? (
        <div className="mb-3">
          <ErrorState
            title="组件监控数据加载失败"
            description={userFacingError(dashboardsQuery.error || panelsQuery.error)}
            onRetry={() => void dashboardsQuery.refetch()}
          />
        </div>
      ) : null}
      <Panel className="mb-4">
        <PanelToolbar
          start={
            <div className="w-[min(320px,48vw)]">
              <Input
                prefix={<Search size={14} />}
                placeholder="搜索组件"
                value={keyword}
                onChange={(event) => setKeyword(event.target.value)}
              />
            </div>
          }
          end={
            <>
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
            </>
          }
        />
      </Panel>
      {active ? (
        <>
          <DashboardOverview dashboard={active} />
          {/*
            The component's own Dashboard CR is the panel source: the Vue page
            read it and drew whatever rows and panels it declared, and the React
            page queries built-in PromQL instead. Both are shown -- the CR's
            panels first, the built-in metrics as the fallback below -- so a
            platform that ships a component dashboard sees it.
          */}
          <DashboardPanels
            contextKind="component"
            cluster={targetCluster}
            namespace="kubecube-monitoring"
            component={active.metadata.name}
            rangeMinutes={60}
            refreshMs={60_000}
            contextValues={{
              tenant: '',
              project: '',
              cluster: targetCluster,
              namespace: 'kubecube-monitoring',
              instance: active.metadata.name,
              workload: '',
              node: '',
            }}
          />
          {panelsQuery.data?.metrics.length ? (
            <MetricGroup aria-label="组件核心指标">
              {panelsQuery.data.metrics.map((metric) => {
                const formatted = formatMetric(metric.value, metric.unit)
                return (
                  <Metric
                    key={metric.key}
                    label={metric.label}
                    value={formatted.value}
                    suffix={formatted.unit}
                    loading={panelsQuery.isLoading}
                  />
                )
              })}
            </MetricGroup>
          ) : null}
          <div className="mt-4 grid gap-4 xl:grid-cols-2">
            {(panelsQuery.data?.charts || []).map(({ chart, state }) => (
              <Panel key={chart.key}>
                <PanelBody>
                  <Section title={chart.title} description={chart.description}>
                    {state.series.length ? (
                      <EChart option={chartOption(chart, state)} ariaLabel={chart.title} />
                    ) : (
                      <EmptyState text="暂无监控数据" minHeight={240} />
                    )}
                  </Section>
                </PanelBody>
              </Panel>
            ))}
          </div>
        </>
      ) : (
        <Panel>
          <PanelBody className="grid min-h-[260px] place-items-center">
            {dashboardsQuery.isLoading ? <LoadingState text="正在加载组件 Dashboard" /> : <EmptyState text="暂无组件 Dashboard" />}
          </PanelBody>
        </Panel>
      )}
    </div>
  )
}

function DashboardOverview({ dashboard }: { dashboard: KubeResource }) {
  return (
    <Panel className="mb-4">
      <PanelBody>
        {/* The dashboard's own title and description are one block, so they are
            the section heading and its supporting line rather than two headings. */}
        <Section
          title={String(record(dashboard.spec).title || dashboard.metadata.name)}
          description={`${String(record(dashboard.spec).description || 'KubeCube 组件监控 Dashboard')} · ${dashboard.metadata.name}`}
        >
          {null}
        </Section>
      </PanelBody>
    </Panel>
  )
}
