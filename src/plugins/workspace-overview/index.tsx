import { msg, useMessage } from '@/shell/i18n/messages'
import type { Context, Plugin } from '@deepseek-ai/cordis'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Alert, Button, Input, Select, Table, Tag, Tooltip, Typography } from 'antd'
import { ArrowRight, Boxes, Building2, FolderKanban, Layers3, RefreshCw, Search } from 'lucide-react'
import { useState } from 'react'
import type { TableColumnsType } from 'antd'
import { overviewQuota } from '@/domain/overview-quota'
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
import { useCompactLayout } from '@/shell/use-media-query.ts'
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
  quotaFailed: boolean
  error: string[] | null
}

function clusterLabel(cluster: ClusterInfo): string {
  return cluster.clusterDisplayName || cluster.annotations?.['cluster.kubecube.io/cn-name'] || cluster.clusterName
}

function resourceLabel(resource: KubeResource | undefined): string {
  if (!resource) return msg('未选择')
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
  let quotaFailed = !controlCluster
  if (controlCluster) {
    try {
      quotas = (await scopeApi.quotas(controlCluster)).items || []
    } catch {
      quotaFailed = true
    }
  }
  return {
    clusters,
    filterClusters,
    namespaces,
    quotas,
    quotaFailed,
    error: namespaceErrors.length ? namespaceErrors : null,
  }
}

export function WorkspaceOverviewPage({ ctx }: { ctx: Context }) {
  const msg = useMessage()

  const compact = useCompactLayout(760)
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
  const enter = (row: OverviewNamespace) =>
    void ctx.router.navigate(
      `/control/deployments/list?${new URLSearchParams({
        tenant: tenantOf(row) || scope.tenant,
        project: projectOf(row) || scope.project,
        cluster: row.cluster,
        namespace: row.metadata.name,
      }).toString()}`,
    )
  const status = (row: OverviewNamespace) => <StatusBadge status={row.status?.phase}>{statusLabel(row.status?.phase)}</StatusBadge>
  const columns: TableColumnsType<OverviewNamespace> = [
    {
      title: msg('空间'),
      key: 'name',
      render: (_value, row) => (
        <div className="grid gap-1 [overflow-wrap:anywhere]">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              className="flex min-w-0 cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 text-left text-brand hover:underline focus-visible:outline-offset-2"
              onClick={() => enter(row)}
            >
              <strong>{row.metadata.name}</strong>
              {compact && <ArrowRight size={15} className="shrink-0" aria-hidden />}
            </button>
            {row.restricted && (
              <Tooltip title={msg(CLUSTER_RESTRICTED_HINT)}>
                <Tag color="warning">{msg(CLUSTER_RESTRICTED_LABEL)}</Tag>
              </Tooltip>
            )}
          </div>
          {compact && (
            <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs text-ink-weak">
              <span>{row.clusterLabel}</span>
              {status(row)}
            </div>
          )}
        </div>
      ),
    },
    { title: msg('集群'), key: 'cluster', hidden: compact, render: (_value, row) => row.clusterLabel },
    { title: msg('租户'), key: 'tenant', hidden: compact, render: (_value, row) => (row.restricted ? '—' : tenantOf(row) || scope.tenant) },
    {
      title: msg('项目'),
      key: 'project',
      hidden: compact,
      render: (_value, row) => (row.restricted ? '—' : projectOf(row) || scope.project),
    },
    { title: msg('状态'), key: 'status', hidden: compact, width: 90, render: (_value, row) => status(row) },
    {
      title: msg('操作'),
      key: 'actions',
      width: 156,
      hidden: compact,
      render: (_value, row) => (
        <Button type="link" size="small" icon={<ArrowRight size={13} />} onClick={() => enter(row)}>
          {msg('进入资源控制台')}
        </Button>
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        breadcrumbs={[msg('工作空间')]}
        title={msg('空间总览')}
        description={compact ? undefined : msg('集中查看可见集群、空间与租户配额。')}
        actions={
          <Button icon={<RefreshCw size={14} />} loading={query.isFetching} onClick={() => void query.refetch()}>
            {msg('刷新')}
          </Button>
        }
      />
      {query.isError && data ? (
        <div className="mb-4">
          <ErrorState
            title={msg('空间总览刷新失败，当前仍显示上次成功加载的数据。')}
            description={query.error instanceof Error ? query.error.message : String(query.error)}
            onRetry={() => void query.refetch()}
          />
        </div>
      ) : null}
      {data?.error ? (
        <Alert className="mb-4" type="warning" showIcon title={msg('部分空间加载失败：{{0}}', data.error.join(msg('；')))} />
      ) : null}
      <MetricGroup className={compact ? 'mb-4 [&>div]:!grid-cols-2' : 'mb-5'} aria-label={msg('工作空间摘要')}>
        {compact ? (
          <div className="col-span-full grid gap-1 bg-surface px-4 py-3 [overflow-wrap:anywhere]">
            <strong>
              {resourceLabel(currentTenant)} / {resourceLabel(currentProject)}
            </strong>
            <span className="text-xs text-ink-weak">
              {data
                ? overviewQuota(data.quotas, scope.tenant, clusterFilter || scope.cluster, data.quotaFailed)
                : query.isError
                  ? msg('配额读取失败')
                  : msg('配额加载中')}
            </span>
          </div>
        ) : (
          <>
            <Metric
              label={msg('当前租户')}
              value={resourceLabel(currentTenant)}
              icon={<Building2 size={15} />}
              caption={
                data
                  ? overviewQuota(data.quotas, scope.tenant, clusterFilter || scope.cluster, data.quotaFailed)
                  : query.isError
                    ? msg('配额读取失败')
                    : msg('配额加载中')
              }
            />
            <Metric label={msg('当前项目')} value={resourceLabel(currentProject)} icon={<FolderKanban size={15} />} />
          </>
        )}
        <Metric
          className={compact ? '!p-3' : undefined}
          label={msg('可见集群')}
          value={data?.filterClusters.length || 0}
          icon={!compact && <Layers3 size={15} />}
          loading={query.isLoading}
        />
        <Metric
          className={compact ? '!p-3' : undefined}
          label={msg('可见空间')}
          value={namespaces.length}
          icon={!compact && <Boxes size={15} />}
          loading={query.isLoading}
        />
      </MetricGroup>
      <Panel>
        <PanelToolbar
          start={
            <>
              <SectionTitle>{msg('可见空间')}</SectionTitle>
              <Typography.Text type="secondary">
                {visible.length === namespaces.length
                  ? msg('{{0}} 个空间', namespaces.length)
                  : msg('{{0}} / {{1}} 个空间', visible.length, namespaces.length)}
              </Typography.Text>
            </>
          }
          end={
            <div className="flex w-[420px] max-w-full min-w-0 flex-wrap items-center gap-2">
              <div className="min-w-0 flex-[1_1_220px]">
                <Input
                  allowClear
                  prefix={<Search size={14} />}
                  aria-label={msg('搜索空间、集群或集群别名')}
                  placeholder={compact ? msg('搜索空间或集群') : msg('搜索空间、集群或集群别名')}
                  value={keyword}
                  onChange={(event) => setKeyword(event.target.value)}
                />
              </div>
              <Select
                allowClear
                className="min-w-0 flex-[1_1_140px]"
                placeholder={msg('全部集群')}
                value={clusterFilter || undefined}
                options={clusters}
                onChange={(value) => setClusterFilter(value || '')}
                popupMatchSelectWidth={false}
              />
            </div>
          }
        />
        <Table
          rowKey={(row) => `${row.cluster}/${row.metadata.name}`}
          loading={query.isLoading}
          columns={columns}
          dataSource={visible.map((entry) => entry.row)}
          tableLayout="fixed"
          pagination={{ simple: compact, pageSize: 10, hideOnSinglePage: true }}
          locale={{
            emptyText:
              query.isError && !data ? (
                <ErrorState
                  title={msg('空间总览加载失败')}
                  description={query.error instanceof Error ? query.error.message : String(query.error)}
                  onRetry={() => void query.refetch()}
                />
              ) : hasFilters ? (
                <EmptyState
                  text={msg('没有匹配的空间')}
                  hint={msg('当前搜索词或集群筛选没有匹配的空间。')}
                  action={<Button onClick={clearFilters}>{msg('清空筛选')}</Button>}
                />
              ) : (
                <EmptyState text={msg('暂无可查看的空间')} hint={msg('当前租户与项目范围内没有可查看的空间。')} />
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
