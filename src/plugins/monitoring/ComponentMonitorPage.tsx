import { useMessage } from '@/shell/i18n/messages'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, Input, Select, Typography } from 'antd'
import { RefreshCw, Search } from 'lucide-react'
import { useState } from 'react'
import { monitorApi } from '@/api/observability'
import { clusterTargetOption } from '@/domain/cluster-target'
import { PageHeader } from '@/shell/components/PageHeader'
import { EmptyState, ErrorState, LoadingState } from '@/shell/components/feedback.tsx'
import { Panel, PanelBody } from '@/shell/components/primitives.tsx'
import { useScopeState } from '@/shell/scope-service'
import { useCompactLayout } from '@/shell/use-media-query'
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
  const msg = useMessage()

  const scope = useScopeState()
  const compact = useCompactLayout(760)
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
        breadcrumbs={[msg('平台治理'), msg('监控')]}
        title={msg('组件监控')}
        description={msg('查看 KubeCube 监控组件 Dashboard 与 Prometheus 指标。')}
        actions={
          <>
            <Select
              className="w-[190px] max-w-full"
              aria-label={msg('选择管控集群')}
              value={targetCluster || undefined}
              placeholder={msg('选择管控集群')}
              options={clusters.map((item) => clusterTargetOption(item, item.clusterDisplayName || item.clusterName))}
              onChange={setCluster}
              popupMatchSelectWidth={false}
            />
            <Button icon={<RefreshCw size={14} />} loading={refreshing} onClick={() => void refresh()}>
              {msg('刷新')}
            </Button>
          </>
        }
      />
      {dashboardsQuery.isError ? (
        <div className="mb-3">
          <ErrorState
            title={msg('组件监控数据加载失败')}
            description={userFacingError(dashboardsQuery.error)}
            onRetry={() => void dashboardsQuery.refetch()}
          />
        </div>
      ) : null}
      <Panel className="mb-4">
        <PanelBody>
          <div className={compact ? 'grid grid-cols-1 gap-2' : 'grid grid-cols-[minmax(0,320px)_minmax(0,1fr)_auto] items-center gap-3'}>
            <Input
              prefix={<Search size={14} />}
              placeholder={msg('搜索组件')}
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
            />
            <Select
              className="w-full min-w-0"
              aria-label={msg('选择组件 Dashboard')}
              disabled={!filtered.length}
              value={active?.metadata.name}
              placeholder={msg('选择组件 Dashboard')}
              options={filtered.map((dashboard) => ({
                label: String(record(dashboard.spec).title || dashboard.metadata.name),
                value: dashboard.metadata.name,
              }))}
              onChange={setSelected}
            />
            <Typography.Text type="secondary">
              {filtered.length} {msg('个 Dashboard')}
            </Typography.Text>
          </div>
          {active ? (
            <div className="mt-2 text-xs text-ink-weak [overflow-wrap:anywhere]">
              {String(record(active.spec).description || msg('当前看板'))} · {active.metadata.name}
            </div>
          ) : null}
        </PanelBody>
      </Panel>
      {active ? (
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
      ) : (
        <Panel>
          <PanelBody className="grid min-h-[260px] place-items-center">
            {dashboardsQuery.isLoading ? (
              <LoadingState text={msg('正在加载组件 Dashboard')} />
            ) : (
              <EmptyState text={keyword ? msg('没有匹配的组件，请修改搜索词') : msg('暂无组件 Dashboard')} />
            )}
          </PanelBody>
        </Panel>
      )}
    </div>
  )
}
