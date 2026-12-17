import type { Context, Plugin } from '@deepseek-ai/cordis'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Alert, Button, Input, Select, Table, Tag, Tooltip, Typography } from 'antd'
import { ArrowRight, Boxes, Building2, FolderKanban, Layers3, RefreshCw, Search } from 'lucide-react'
import { useState } from 'react'
import type { TableColumnsType } from 'antd'
import { clusterApi, namespaceApi } from '@/api/cluster.ts'
import { scopeApi } from '@/api/scope.ts'
import { CLUSTER_RESTRICTED_HINT, CLUSTER_RESTRICTED_LABEL, clusterIsRestricted } from '@/domain/cluster-grain'
import { namespaceLabelSelector, namespaceProject, namespaceTenant, workspaceNamespace } from '@/domain/tenancy'
import { clusterTargetOption } from '@/domain/cluster-target'
import { filterWorkspaces, overviewClusterFilter } from '@/domain/workspace-filter'
import { statusLabel } from '@/domain/status-label'
import { PageHeader } from '@/shell/components/PageHeader.tsx'
import { EmptyState, ErrorState, StatusBadge } from '@/shell/components/feedback.tsx'
import { Metric, MetricGroup, Panel, PanelToolbar, SectionTitle } from '@/shell/components/primitives.tsx'
import { useAuthState } from '@/shell/auth-service.ts'
import { useScopeState, type ScopeState } from '@/shell/scope-service.ts'
import type { ClusterInfo, KubeResource, NamespaceInfo } from '@/types/api'

interface OverviewNamespace extends NamespaceInfo {
  cluster: string
  clusterLabel: string
  restricted: boolean
}

interface OverviewData {
  clusters: ClusterInfo[]
  /** Clusters the filter offers: every readable cluster plus abnormal targets. */
  filterClusters: ClusterInfo[]
  namespaces: OverviewNamespace[]
  quotas: KubeResource[]
  error: string | null
}

function clusterLabel(cluster: ClusterInfo): string {
  return cluster.clusterDisplayName || cluster.annotations?.['cluster.kubecube.io/cn-name'] || cluster.clusterName
}

function resourceLabel(resource: KubeResource | undefined): string {
  if (!resource) return '未选择'
  const spec = resource.spec as Record<string, unknown> | undefined
  return String(spec?.displayName || resource.metadata.name)
}

function labels(namespace: NamespaceInfo): Record<string, string> {
  return namespace.metadata.labels || {}
}

function tenantOf(namespace: NamespaceInfo): string {
  return namespaceTenant(labels(namespace))
}

function projectOf(namespace: NamespaceInfo): string {
  return namespaceProject(labels(namespace))
}

async function loadOverview(scope: ScopeState): Promise<OverviewData> {
  const [clusterResponse, visibleResponse] = await Promise.all([clusterApi.list({ prune: true }), clusterApi.visible({ prune: true })])
  const allClusters = clusterResponse.items || []
  const visibleNames = new Set(
    (visibleResponse.items || []).map((item) => (typeof item === 'string' ? item : item.clusterName)).filter(Boolean),
  )
  const clusters = visibleNames.size ? allClusters.filter((cluster) => visibleNames.has(cluster.clusterName)) : allClusters
  const filterClusters = overviewClusterFilter(clusters, allClusters)
  const labelSelector = namespaceLabelSelector(scope.tenant, scope.project)
  const namespaceResults = await Promise.allSettled(
    clusters.map(async (cluster) => {
      if (clusterIsRestricted(cluster)) {
        // A namespace-grain member cannot list namespaces cluster-wide. Its
        // grain-aware inventory answers with the one managed namespace for a
        // platform administrator and with nothing for other users, so the
        // overview shows that namespace only where the API says it is usable.
        const response = await clusterApi.subnamespaces({
          cluster: cluster.clusterName,
          pageNum: 1,
          pageSize: 10000,
        })
        return (response.items || [])
          .map((item) => item.namespaceBody)
          .filter((namespace) => workspaceNamespace(namespace.metadata.labels))
          .map((namespace) => ({
            ...namespace,
            cluster: cluster.clusterName,
            clusterLabel: clusterLabel(cluster),
            restricted: true,
          }))
      }
      const response = await namespaceApi.list(cluster.clusterName, { labelSelector })
      return (response.items || [])
        .filter((namespace) => workspaceNamespace(namespace.metadata.labels))
        .map((namespace) => ({
          ...namespace,
          cluster: cluster.clusterName,
          clusterLabel: clusterLabel(cluster),
          restricted: false,
        }))
    }),
  )
  const namespaceErrors: string[] = []
  const namespaces = namespaceResults.flatMap((result, index) => {
    if (result.status === 'fulfilled') return result.value
    namespaceErrors.push(
      `${clusterLabel(clusters[index]!)}：${result.reason instanceof Error ? result.reason.message : String(result.reason)}`,
    )
    return []
  })
  const controlCluster = allClusters.find((cluster) => !cluster.isMemberCluster)?.clusterName
  let quotas: KubeResource[] = []
  if (controlCluster) {
    try {
      quotas = (await scopeApi.quotas(controlCluster)).items || []
    } catch {
      // Quota data is supplementary and must not hide visible namespaces.
    }
  }
  return {
    clusters,
    filterClusters,
    namespaces,
    quotas,
    error: namespaceErrors.length ? `部分空间加载失败：${namespaceErrors.join('；')}` : null,
  }
}

function quotaSummary(quotas: KubeResource[], tenant: string): string {
  const quota = quotas.find((item) => item.metadata.labels?.['kubecube.io/tenant'] === tenant)
  if (!quota) return '暂无配额'
  const used = (quota.status as Record<string, unknown> | undefined)?.used as Record<string, string> | undefined
  const hard = (quota.spec as Record<string, unknown> | undefined)?.hard as Record<string, string> | undefined
  if (!used || !hard) return '暂无配额'
  return `CPU ${used['requests.cpu'] || '0'} / ${hard['requests.cpu'] || '0'} · 内存 ${used['requests.memory'] || '0'} / ${hard['requests.memory'] || '0'}`
}

export function WorkspaceOverviewPage({ ctx }: { ctx: Context }) {
  const auth = useAuthState()
  const scope = useScopeState()
  const currentTenant = scope.tenants.find((item) => item.metadata.name === scope.tenant)
  const currentProject = scope.projects.find((item) => item.metadata.name === scope.project)
  const query = useQuery({
    queryKey: ['workspace-overview', scope.tenant, scope.project, scope.cluster, scope.namespace],
    queryFn: () => loadOverview(scope),
    enabled: auth.sessionStatus === 'authenticated' && scope.initialized,
    placeholderData: keepPreviousData,
  })
  const [keyword, setKeyword] = useState('')
  const [clusterFilter, setClusterFilter] = useState('')
  const data = query.data
  const namespaces = data?.namespaces || []
  // The Vue landing page let an operator search a space by name, cluster name or
  // cluster display name and narrow to one cluster. The rewrite dropped both, so
  // a tenant with forty spaces could only scroll.
  const visible = filterWorkspaces(
    namespaces.map((row) => ({
      name: row.metadata.name,
      cluster: row.cluster,
      clusterLabel: row.clusterLabel,
      tenant: row.restricted ? '' : tenantOf(row) || scope.tenant,
      project: row.restricted ? '' : projectOf(row) || scope.project,
      row,
    })),
    { keyword, cluster: clusterFilter },
  )
  const hasFilters = Boolean(keyword.trim() || clusterFilter.trim())
  const clearFilters = () => {
    setKeyword('')
    setClusterFilter('')
  }
  // Every visible cluster belongs in the cluster filter, including one whose
  // spaces cannot be read right now: an abnormal cluster stays listed, greyed,
  // instead of making the filter look smaller than the visible-cluster count.
  const clusters = (data?.filterClusters || []).map((cluster) => clusterTargetOption(cluster, clusterLabel(cluster)))
  const columns: TableColumnsType<OverviewNamespace> = [
    {
      title: '空间',
      dataIndex: 'name',
      key: 'name',
      render: (_value, row) => (
        <span className="inline-flex items-center gap-1.5">
          <strong>{row.metadata.name}</strong>
          {row.restricted ? (
            <Tooltip title={CLUSTER_RESTRICTED_HINT}>
              <Tag color="warning">{CLUSTER_RESTRICTED_LABEL}</Tag>
            </Tooltip>
          ) : null}
        </span>
      ),
    },
    { title: '集群', key: 'cluster', render: (_value, row) => row.clusterLabel },
    { title: '租户', key: 'tenant', render: (_value, row) => (row.restricted ? '—' : tenantOf(row) || scope.tenant) },
    { title: '项目', key: 'project', render: (_value, row) => (row.restricted ? '—' : projectOf(row) || scope.project) },
    {
      title: '状态',
      key: 'status',
      render: (_value, row) => <StatusBadge status={row.status?.phase}>{statusLabel(row.status?.phase)}</StatusBadge>,
    },
    {
      title: '操作',
      key: 'actions',
      width: 148,
      render: (_value, row) => (
        <Button
          type="link"
          size="small"
          icon={<ArrowRight size={13} />}
          onClick={() =>
            void ctx.router.navigate(
              `/control/deployments/list?${new URLSearchParams({
                tenant: tenantOf(row) || scope.tenant,
                project: projectOf(row) || scope.project,
                cluster: row.cluster,
                namespace: row.metadata.name,
              }).toString()}`,
            )
          }
        >
          进入资源控制台
        </Button>
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        breadcrumbs={['工作空间']}
        title="空间总览"
        description={`${resourceLabel(currentTenant)} / ${resourceLabel(currentProject)}，集中查看可见集群、空间与租户配额。`}
        actions={
          <Button icon={<RefreshCw size={14} />} loading={query.isFetching} onClick={() => void query.refetch()}>
            刷新
          </Button>
        }
      />
      {query.isError && data ? (
        <div className="mb-4">
          <ErrorState
            title="空间总览刷新失败，当前仍显示上次成功加载的数据。"
            description={query.error instanceof Error ? query.error.message : String(query.error)}
            onRetry={() => void query.refetch()}
          />
        </div>
      ) : null}
      {data?.error ? <Alert className="mb-4" type="warning" showIcon message={data.error} /> : null}
      <MetricGroup className="mb-5" aria-label="工作空间摘要">
        <Metric
          label="当前租户"
          value={resourceLabel(currentTenant)}
          icon={<Building2 size={15} />}
          caption={quotaSummary(data?.quotas || [], scope.tenant)}
        />
        <Metric label="当前项目" value={resourceLabel(currentProject)} icon={<FolderKanban size={15} />} />
        <Metric label="可见集群" value={data?.filterClusters.length || 0} icon={<Layers3 size={15} />} loading={query.isLoading} />
        <Metric label="可见空间" value={namespaces.length} icon={<Boxes size={15} />} loading={query.isLoading} />
      </MetricGroup>
      <Panel>
        <PanelToolbar
          start={<SectionTitle>可见空间</SectionTitle>}
          end={
            <div className="flex flex-wrap items-center gap-2">
              <div className="w-[min(240px,42vw)]">
                <Input
                  allowClear
                  prefix={<Search size={14} />}
                  placeholder="搜索空间、集群或集群别名"
                  value={keyword}
                  onChange={(event) => setKeyword(event.target.value)}
                />
              </div>
              <Select
                allowClear
                className="min-w-[160px]"
                placeholder="全部集群"
                value={clusterFilter || undefined}
                options={clusters}
                onChange={(value) => setClusterFilter(value || '')}
                popupMatchSelectWidth={false}
              />
              <Typography.Text type="secondary">
                {visible.length === namespaces.length ? `${namespaces.length} 个空间` : `${visible.length} / ${namespaces.length} 个空间`}
              </Typography.Text>
            </div>
          }
        />
        <Table
          rowKey={(row) => `${row.cluster}/${row.metadata.name}`}
          loading={query.isLoading}
          columns={columns}
          dataSource={visible.map((entry) => entry.row)}
          scroll={{ x: 760 }}
          pagination={{ pageSize: 10, hideOnSinglePage: true }}
          locale={{
            emptyText:
              query.isError && !data ? (
                <ErrorState
                  title="空间总览加载失败"
                  description={query.error instanceof Error ? query.error.message : String(query.error)}
                  onRetry={() => void query.refetch()}
                />
              ) : hasFilters ? (
                <EmptyState
                  text="没有匹配的空间"
                  hint="当前搜索词或集群筛选没有匹配的空间。"
                  action={<Button onClick={clearFilters}>清空筛选</Button>}
                />
              ) : (
                <EmptyState text="暂无可查看的空间" hint="当前租户与项目范围内没有可查看的空间。" />
              ),
          }}
        />
      </Panel>
    </div>
  )
}

export const workspaceOverviewPlugin: Plugin.Object<void> = {
  name: 'kubecube-workspace-overview',
  inject: ['ui', 'scope', 'auth', 'router'],
  apply(ctx: Context) {
    ctx.ui.place('page', {
      id: 'workspace-overview',
      order: 10,
      path: '/namespace',
      area: 'workspace',
      label: '空间总览',
      showScope: true,
      component: () => <WorkspaceOverviewPage ctx={ctx} />,
    })
    ctx.router.setLandingPath('/namespace')
  },
}
