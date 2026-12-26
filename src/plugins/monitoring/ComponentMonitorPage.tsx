import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, Input, Select, Typography } from 'antd'
import { RefreshCw, Search } from 'lucide-react'
import { useState } from 'react'
import { monitorApi } from '@/api/observability'
import { clusterTargetOption } from '@/domain/cluster-target'
import { PageHeader } from '@/shell/components/PageHeader'
import { EmptyState, ErrorState, LoadingState } from '@/shell/components/feedback.tsx'
import { Panel, PanelBody, PanelToolbar, Section } from '@/shell/components/primitives.tsx'
import { useScopeState } from '@/shell/scope-service'
import type { KubeResource } from '@/types/api'
import { record, userFacingError } from '../shared'
import type { PrometheusContext } from '@/domain/dashboard/prometheus'
import { BuiltInDashboard } from './DashboardPage'
import { DashboardPanels } from './DashboardPanels'

interface DashboardResponse {
  items?: KubeResource[]
}

async function loadComponentDashboards(cluster: string): Promise<KubeResource[]> {
  const response = (await monitorApi.componentDashboards(cluster)) as KubeResource[] | DashboardResponse
  return Array.isArray(response) ? response : response.items || []
}

export function ComponentMonitorPage() {
  const scope = useScopeState()
  const queryClient = useQueryClient()
  const platformControlCluster = scope.clusters.find((item) => !item.isMemberCluster)?.clusterName || ''
  const [cluster, setCluster] = useState(platformControlCluster)
  const [selected, setSelected] = useState('')
  const [keyword, setKeyword] = useState('')
  const [refreshing, setRefreshing] = useState(false)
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
  const active = filtered.find((dashboard) => dashboard.metadata.name === selected) || filtered[0]
  const context: PrometheusContext = {
    contextKind: 'component',
    cluster: targetCluster,
    namespace: 'kubecube-monitoring',
    workload: '',
    instance: active?.metadata.name || '',
    node: '',
  }
  const refresh = async () => {
    setRefreshing(true)
    try {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['component-dashboards', targetCluster] }),
        queryClient.invalidateQueries({ queryKey: ['monitoring-dashboard', targetCluster] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard-definition', targetCluster] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard-variables', targetCluster] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard-panels', targetCluster] }),
      ])
    } finally {
      setRefreshing(false)
    }
  }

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
            <Button icon={<RefreshCw size={14} />} loading={refreshing} onClick={() => void refresh()}>
              刷新
            </Button>
          </>
        }
      />
      {dashboardsQuery.isError ? (
        <div className="mb-3">
          <ErrorState
            title="组件监控数据加载失败"
            description={userFacingError(dashboardsQuery.error)}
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
                disabled={!filtered.length}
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
          <DashboardPanels
            key={targetCluster + '/' + active.metadata.name}
            componentSource={{ dashboard: active, retry: () => void dashboardsQuery.refetch() }}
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
            fallback={<BuiltInDashboard context={context} rangeMinutes={60} refreshMs={60000} />}
          />
        </>
      ) : (
        <Panel>
          <PanelBody className="grid min-h-[260px] place-items-center">
            {dashboardsQuery.isLoading ? (
              <LoadingState text="正在加载组件 Dashboard" />
            ) : (
              <EmptyState text={keyword ? '没有匹配的组件，请修改搜索词' : '暂无组件 Dashboard'} />
            )}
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
