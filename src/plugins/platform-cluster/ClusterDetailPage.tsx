import { msg, useMessage } from '@/shell/i18n/messages'
import { drainPlan, evictTargets } from '@/domain/cluster-safety'
import type { Context } from '@deepseek-ai/cordis'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Descriptions, Modal, Space, Table, Tabs, Tag, Tooltip, Typography, message } from 'antd'
import type { TableColumnsType } from 'antd'
import { FileCode2, RefreshCw, Server } from 'lucide-react'
import { useState } from 'react'
import { clusterApi } from '@/api/cluster'
import { monitorApi } from '@/api/observability'
import { instantValue } from '@/domain/dashboard/prometheus'
import { formatMetricValue } from '@/domain/monitor-metric'
import { resourceApi } from '@/api/resource'
import { PageHeader } from '@/shell/components/PageHeader'
import { ErrorState, LoadingState } from '@/shell/components/feedback.tsx'
import { Panel, PanelBody } from '@/shell/components/primitives.tsx'
import { StatusBadge } from '@/shell/components/feedback.tsx'
import { Contribution, useSlot } from '@/shell/slot'
import { useCompactLayout } from '@/shell/use-media-query'
import type { KubeResource } from '@/types/api'
import { CLUSTER_RESTRICTED_HINT, CLUSTER_RESTRICTED_LABEL, clusterIsRestricted } from '@/domain/cluster-grain'
import { statusLabel } from '@/domain/status-label'
import { formatDate } from '@/utils/format'
import { toYAML } from '@/utils/yaml'
import { record, userFacingError, YamlEditorModal } from '../shared'
import { ClusterPolicyInventory } from './ClusterPolicyInventory'
import { clusterPodDefinition, nodeDefinition, persistentVolumeDefinition, storageClassDefinition } from './definitions'
import {
  clusterCredentialKind,
  clusterNodeCountLabel,
  clusterOnboardMode,
  clusterSpaceCountLabel,
  clusterStatusLabel,
  clusterStatusTone,
  credentialLabel,
  onboardPathLabel,
} from './onboard-mode'

const BUILTIN_TABS = [
  {
    key: 'info',
    get label() {
      return msg('基本信息')
    },
  },
  {
    key: 'node',
    get label() {
      return msg('节点列表')
    },
  },
  {
    key: 'storageclass',
    get label() {
      return msg('存储类别')
    },
  },
  {
    key: 'persistentvolumes',
    get label() {
      return msg('持久卷')
    },
  },
  {
    key: 'network',
    get label() {
      return msg('网络策略')
    },
  },
  {
    key: 'monitor',
    get label() {
      return msg('集群监控')
    },
  },
]

function nodeReady(node: KubeResource): boolean {
  const conditions = record(node.status).conditions
  return Array.isArray(conditions) && conditions.some((item) => record(item).type === 'Ready' && record(item).status === 'True')
}

function nodeAddress(node: KubeResource): string {
  const addresses = record(node.status).addresses
  return Array.isArray(addresses) ? String(record(addresses.find((item) => record(item).type === 'InternalIP')).address || '—') : '—'
}

function nodeRoles(node: KubeResource): string {
  return (
    Object.keys(node.metadata.labels || {})
      .filter((key) => key.startsWith('node-role.kubernetes.io/'))
      .map((key) => key.split('/')[1])
      .join(', ') || 'worker'
  )
}

function isDefaultStorageClass(resource: KubeResource): boolean {
  return resource.metadata.annotations?.['storageclass.kubernetes.io/is-default-class'] === 'true'
}

function repeatLabel(value: unknown): string {
  return Array.isArray(value) ? value.join(', ') : value === undefined ? '—' : String(value)
}

export function ClusterDetailPage({ ctx, clusterName, activeTab }: { ctx: Context; clusterName: string; activeTab: string }) {
  const msg = useMessage()

  const queryClient = useQueryClient()
  const dynamicTabs = useSlot(ctx, 'cluster.detail.tab')
  const [yamlOpen, setYamlOpen] = useState(false)
  const [yamlTitle, setYamlTitle] = useState('')
  const [yamlContent, setYamlContent] = useState('')
  const [draining, setDraining] = useState('')
  const summaryQuery = useQuery({
    queryKey: ['cluster-summary', clusterName],
    queryFn: () => clusterApi.list({ cluster: clusterName }),
  })
  const cluster = (summaryQuery.data?.items || []).find((item) => item.clusterName === clusterName)
  const refresh = async () => {
    await Promise.all([
      summaryQuery.refetch(),
      queryClient.invalidateQueries({ queryKey: ['cluster-resources', clusterName] }),
      queryClient.invalidateQueries({ queryKey: ['cluster-monitor-overview', clusterName] }),
    ])
  }
  const accessibleDynamicTabs = dynamicTabs.filter(
    (entry) =>
      entry.tabKey && ctx.policy.canAccessPath(`/platform/cluster/${encodeURIComponent(clusterName)}/${encodeURIComponent(entry.tabKey)}`),
  )
  const networkTab = accessibleDynamicTabs.find((entry) => entry.tabKey === 'netmgmt')
  const activeKey = networkTab && activeTab === 'network' ? 'netmgmt' : activeTab
  const openYaml = async (resource: KubeResource, definition: typeof nodeDefinition) => {
    try {
      const loaded = await resourceApi.get(definition, { cluster: clusterName, name: resource.metadata.name })
      setYamlTitle(msg('{{0}} · 只读 YAML', resource.metadata.name))
      setYamlContent(toYAML(loaded))
      setYamlOpen(true)
    } catch (error) {
      void message.error(userFacingError(error))
    }
  }

  const [drainResult, setDrainResult] = useState<{
    cluster: string
    node: KubeResource
    success: number
    failures: { pod: KubeResource; error: unknown }[]
  }>()
  const toggleNode = (node: KubeResource) => {
    const blocked = Boolean(node.spec?.unschedulable)
    Modal.confirm({
      title: (blocked ? msg('恢复调度') : msg('禁止调度')) + ' · ' + clusterName + ' / ' + node.metadata.name,
      content: blocked
        ? msg('当前禁止调度。此操作影响新 Pod 的调度，不会驱逐已有 Pod。')
        : msg('当前允许调度。此操作影响新 Pod 的调度，不会驱逐已有 Pod。'),
      okText: msg('确认'),
      cancelText: msg('取消'),
      onOk: async () => {
        setDraining(node.metadata.name)
        try {
          await resourceApi.patch(
            nodeDefinition,
            { cluster: clusterName, name: node.metadata.name },
            { metadata: { resourceVersion: node.metadata.resourceVersion }, spec: { unschedulable: !blocked } },
            'merge',
          )
          await queryClient.invalidateQueries({ queryKey: ['cluster-resources', clusterName, 'node'] })
          void message.success(
            blocked
              ? msg('{{0}} 已恢复调度，可在本行反向操作', node.metadata.name)
              : msg('{{0}} 已禁止调度，可在本行反向操作', node.metadata.name),
          )
        } finally {
          setDraining('')
        }
      },
    })
  }
  const podTitle = (pod: KubeResource) => [pod.metadata.namespace, pod.metadata.name].join('/')
  const drainNode = async (node: KubeResource, retry?: KubeResource[]) => {
    setDraining(node.metadata.name)
    try {
      const result = await resourceApi.list(
        clusterPodDefinition,
        { cluster: clusterName },
        { pageNum: 1, pageSize: 10000, fieldSelector: 'spec.nodeName=' + node.metadata.name },
      )
      if ((result.total ?? (result.items.length === 10000 ? Infinity : 0)) > result.items.length)
        throw new Error(msg('Pod 列表不完整，已停止迁移'))
      const plan = drainPlan(result.items, node.metadata.name)
      const targets = retry
        ? plan.targets.filter((p) => retry.some((old) => podTitle(old) === podTitle(p) && old.metadata.uid === p.metadata.uid))
        : plan.targets
      Modal.confirm({
        title: msg('平滑迁移节点 ·') + ' ' + clusterName + ' / ' + node.metadata.name,
        content: (
          <div className="max-h-80 overflow-auto">
            <p>{msg('确认后禁止调度。将申请驱逐 {{0}} 个 Pod。', targets.length)}</p>
            {targets.map((p) => (
              <div key={podTitle(p)}>{podTitle(p)}</div>
            ))}
            <p>{msg('跳过系统、静态、其他节点或 DaemonSet Pod（{{0}}）', plan.skipped.length)}</p>
            {plan.skipped.map((p) => (
              <div key={podTitle(p)}>{podTitle(p)}</div>
            ))}
          </div>
        ),
        okText: msg('开始迁移'),
        okButtonProps: { disabled: !targets.length },
        cancelText: msg('取消'),
        onOk: async () => {
          setDraining(node.metadata.name)
          try {
            await resourceApi.patch(
              nodeDefinition,
              { cluster: clusterName, name: node.metadata.name },
              { spec: { unschedulable: true } },
              'merge',
            )
            const outcome = await evictTargets(targets, (p) =>
              resourceApi.evictPod(clusterName, p.metadata.namespace!, p.metadata.name, {
                apiVersion: 'policy/v1',
                kind: 'Eviction',
                metadata: { name: p.metadata.name, namespace: p.metadata.namespace },
                deleteOptions: { preconditions: { uid: p.metadata.uid } },
              }),
            )
            setDrainResult({ ...outcome, cluster: clusterName, node })
          } finally {
            setDraining('')
            await queryClient.invalidateQueries({ queryKey: ['cluster-resources', clusterName, 'node'] })
          }
        },
      })
    } catch (e) {
      void message.error(msg('迁移预检失败，本次未修改调度状态。') + ' ' + userFacingError(e))
    } finally {
      setDraining('')
    }
  }
  function renderBuiltin(tab: string) {
    if (tab === 'network') return <ClusterPolicyInventory key={clusterName} cluster={clusterName} />
    if (tab === 'info') {
      return cluster ? (
        <Descriptions
          bordered
          size="small"
          column={{ xs: 1, md: 2 }}
          items={[
            { key: 'name', label: msg('集群标识'), children: cluster.clusterName },
            { key: 'display', label: msg('集群名称'), children: cluster.clusterDisplayName || '—' },
            {
              key: 'status',
              label: msg('状态'),
              children: (
                <Space size={6} wrap>
                  <StatusBadge status={clusterStatusTone(cluster)}>{clusterStatusLabel(cluster)}</StatusBadge>
                  {clusterIsRestricted(cluster) ? (
                    <Tooltip title={msg(CLUSTER_RESTRICTED_HINT)}>
                      <Tag color="warning">{msg(CLUSTER_RESTRICTED_LABEL)}</Tag>
                    </Tooltip>
                  ) : null}
                  {cluster.statusReason ? <Typography.Text type="secondary">{cluster.statusReason}</Typography.Text> : null}
                </Space>
              ),
            },
            {
              key: 'role',
              label: msg('用途'),
              children: cluster.isMemberCluster
                ? cluster.accessScope === 'namespace'
                  ? msg('业务集群（命名空间级）')
                  : msg('业务集群')
                : msg('管控集群'),
            },
            // The grain's managed namespace and verification level are the two
            // facts a namespace-grain reader needs; both stay empty for
            // cluster-grain members, whose verification is the state machine.
            ...(cluster.accessScope === 'namespace'
              ? [
                  { key: 'restricted', label: msg('访问范围'), children: msg('受限（仅被管辖命名空间）') },
                  { key: 'managedNs', label: msg('管辖命名空间'), children: cluster.managedNamespace || '—' },
                  {
                    key: 'verified',
                    label: msg('验证层级'),
                    children:
                      cluster.verifiedLevel === 'operational'
                        ? msg('operational（agent 已部署并上报）')
                        : cluster.verifiedLevel === 'observed'
                          ? msg('observed（凭据可读，无 agent）')
                          : msg('recorded（已记录，未验证）'),
                  },
                ]
              : []),
            // How the cluster got here and what the platform holds for it. These
            // are the two facts a reader of this page most needs and the two the
            // page did not answer before: a pushed cluster leaves the platform
            // holding its administrator kubeconfig, a registered one leaves it
            // holding a token that can be revoked.
            { key: 'onboard', label: msg('接入方式'), children: onboardPathLabel(clusterOnboardMode(cluster)) },
            { key: 'credential', label: msg('平台持有凭据'), children: credentialLabel(clusterCredentialKind(cluster)) },
            {
              key: 'writable',
              label: msg('可部署工作负载'),
              children: cluster.isWritable === false ? msg('否') : cluster.isWritable === true ? msg('是') : msg('未记录'),
            },
            { key: 'network', label: msg('网络类型'), children: String(record(cluster).networkType || '—') },
            { key: 'nodes', label: msg('节点（正常/总数）'), children: clusterNodeCountLabel(cluster) },
            { key: 'spaces', label: msg('空间（纳管/总数）'), children: clusterSpaceCountLabel(cluster) },
            { key: 'description', label: msg('描述'), span: 2, children: cluster.clusterDescription || '—' },
          ]}
        />
      ) : summaryQuery.isLoading ? (
        <LoadingState text={msg('正在加载集群信息')} />
      ) : (
        <Alert type="warning" showIcon message={msg('集群摘要不可用')} />
      )
    }
    if (tab === 'monitor') return <ClusterMonitor ctx={ctx} cluster={clusterName} label={cluster?.clusterDisplayName || clusterName} />
    return (
      <ClusterResourceTable
        ctx={ctx}
        cluster={clusterName}
        tab={tab}
        draining={draining}
        onOpenYaml={(resource, definition) => void openYaml(resource, definition)}
        onToggleNode={(node) => void toggleNode(node)}
        onDrainNode={(node) => void drainNode(node)}
      />
    )
  }

  // Keep the original resource-only URL reachable even if the optional
  // analysis service is offline. There is just one network tab in either mode.
  const tabs = [
    ...BUILTIN_TABS.filter((tab) => tab.key !== 'network' || !networkTab).map((tab) => ({ ...tab, children: renderBuiltin(tab.key) })),
    ...accessibleDynamicTabs.map((entry) => ({
      key: entry.tabKey!,
      label: msg(entry.label || entry.tabKey!),
      children:
        entry === networkTab && activeTab === 'network' ? (
          <ClusterPolicyInventory
            key={clusterName}
            cluster={clusterName}
            onManage={(policy) => {
              const params = new URLSearchParams(ctx.router.search)
              params.delete('policyNamespace')
              params.delete('policy')
              if (policy) {
                params.set('policy', policy.name)
                params.set('policyNamespace', policy.namespace)
              }
              void ctx.router.navigate(
                '/platform/cluster/' + encodeURIComponent(clusterName) + '/netmgmt' + (params.size ? '?' + params : ''),
              )
            }}
          />
        ) : entry.tabKey === activeTab ? (
          <Contribution entry={entry} ownerProps={{ cluster: clusterName }} />
        ) : null,
    })),
  ]

  return (
    <div>
      <PageHeader
        breadcrumbs={[msg('平台治理'), msg('资源管理'), msg('集群管理')]}
        title={cluster?.clusterDisplayName || clusterName}
        description={msg('查看集群概况、节点、存储、网络与监控指标。')}
        actions={
          <>
            <Button onClick={() => void ctx.router.navigate('/platform/cluster/list')}>{msg('返回列表')}</Button>
            <Button icon={<RefreshCw size={14} />} loading={summaryQuery.isFetching} onClick={() => void refresh()}>
              {msg('刷新')}
            </Button>
          </>
        }
      />
      {drainResult?.cluster === clusterName && (
        <Alert
          className="mb-3"
          showIcon
          closable
          type={drainResult.failures.length ? 'warning' : 'success'}
          message={msg(
            '{{0}} · 已禁止调度，驱逐请求已受理 {{1}} 个，失败 {{2}} 个',
            drainResult.node.metadata.name,
            drainResult.success,
            drainResult.failures.length,
          )}
          description={drainResult.failures.map(({ pod, error }) => (
            <p key={podTitle(pod)}>
              {podTitle(pod)} · {userFacingError(error)}
            </p>
          ))}
          action={
            drainResult.failures.length ? (
              <Button
                disabled={!!draining}
                onClick={() =>
                  void drainNode(
                    drainResult.node,
                    drainResult.failures.map((f) => f.pod),
                  )
                }
              >
                {msg('只重试失败项')}
              </Button>
            ) : undefined
          }
        />
      )}
      {summaryQuery.isError ? (
        <div className="mb-3">
          <ErrorState description={userFacingError(summaryQuery.error)} onRetry={() => void summaryQuery.refetch()} />
        </div>
      ) : null}
      <Panel>
        <Tabs
          activeKey={tabs.some((tab) => tab.key === activeKey) ? activeKey : 'info'}
          items={tabs}
          onChange={(key) =>
            void ctx.router.navigate(`/platform/cluster/${encodeURIComponent(clusterName)}/${encodeURIComponent(key)}${ctx.router.search}`)
          }
        />
      </Panel>
      <YamlEditorModal ctx={ctx} open={yamlOpen} title={yamlTitle} value={yamlContent} readOnly onCancel={() => setYamlOpen(false)} />
    </div>
  )
}

function ClusterMonitor({ ctx, cluster, label }: { ctx: Context; cluster: string; label: string }) {
  const msg = useMessage()

  const queries = [
    { label: msg('节点数量'), query: `count(kube_node_info{cluster="${label}"})`, unit: msg('个') },
    { label: msg('CPU 空闲率'), query: `avg(rate(node_cpu_seconds_total{cluster="${label}",mode="idle"}[5m]))`, unit: '%' },
    {
      label: msg('内存可用率'),
      query: `sum(node_memory_MemAvailable_bytes{cluster="${label}"}) / sum(node_memory_MemTotal_bytes{cluster="${label}"})`,
      unit: '%',
    },
  ]
  const query = useQuery({
    queryKey: ['cluster-monitor-overview', cluster],
    queryFn: async () => {
      const responses = await Promise.all(queries.map((item) => monitorApi.query({ query: item.query, time: Date.now() / 1000 })))
      // A failed or empty Prometheus response is *no data*, not zero: showing
      // "0 个节点" and "0.0% 空闲" for a reachable cluster reads as a healthy
      // empty cluster and hides that monitoring is broken.
      return queries.map((item, index) => ({ ...item, value: instantValue(responses[index]) }))
    },
    refetchInterval: 30_000,
    retry: 1,
  })
  if (query.isError) {
    return (
      <div className="mb-3">
        <ErrorState description={userFacingError(query.error)} onRetry={() => void query.refetch()} />
      </div>
    )
  }
  return (
    <div className="grid gap-3 md:grid-cols-3">
      {queries.map((definition, index) => {
        const metric = query.data?.[index]
        const display = formatMetricValue(metric?.value, definition.unit, definition.unit === '%')
        return (
          <Panel key={definition.label}>
            <PanelBody>
              <div className="flex items-center justify-between gap-2">
                <Typography.Text type="secondary">{definition.label}</Typography.Text>
                <Tooltip title={definition.query}>
                  <Typography.Text type="secondary" className="cursor-help text-xs">
                    {msg('查看查询')}
                  </Typography.Text>
                </Tooltip>
              </div>
              <strong className="mt-2 block text-xl">{query.isLoading ? '…' : display}</strong>
              <div className="text-xs">
                {metric?.value == null
                  ? msg('暂无采样')
                  : formatDate(new Date(query.dataUpdatedAt).toISOString()) + ' · ' + (definition.unit || msg('个'))}
              </div>
              <Button type="link" onClick={() => void ctx.router.navigate('/control/dashboard?cluster=' + encodeURIComponent(cluster))}>
                {msg('同集群趋势')}
              </Button>
            </PanelBody>
          </Panel>
        )
      })}
    </div>
  )
}

function ClusterResourceTable({
  ctx,
  cluster,
  tab,
  draining,
  onOpenYaml,
  onToggleNode,
  onDrainNode,
}: {
  ctx: Context
  cluster: string
  tab: string
  draining: string
  onOpenYaml: (resource: KubeResource, definition: typeof nodeDefinition) => void
  onToggleNode: (node: KubeResource) => void
  onDrainNode: (node: KubeResource) => void
}) {
  const msg = useMessage()

  const compact = useCompactLayout(860)
  const targetClass = tab === 'storageclass' ? new URLSearchParams(ctx.router.search).get('storageClass') : null
  const definition = tab === 'node' ? nodeDefinition : tab === 'storageclass' ? storageClassDefinition : persistentVolumeDefinition
  const query = useQuery({
    queryKey: ['cluster-resources', cluster, tab],
    queryFn: () => resourceApi.list(definition, { cluster }, { pageNum: 1, pageSize: 1000 }),
  })
  const linkClass = 'max-w-full !h-auto !whitespace-normal !p-0 [overflow-wrap:anywhere] [&>span]:text-left'
  const columns = (
    tab === 'node'
      ? [
          {
            title: msg('节点名称'),
            key: 'name',
            width: 236,
            render: (_value, node) => (
              <Button
                type="link"
                className={linkClass}
                onClick={() =>
                  void ctx.router.navigate(
                    `/platform/cluster/${encodeURIComponent(cluster)}/node/${encodeURIComponent(node.metadata.name)}${ctx.router.search}`,
                  )
                }
              >
                {node.metadata.name}
              </Button>
            ),
          },
          { title: msg('角色'), key: 'roles', render: (_value, node) => nodeRoles(node) },
          {
            title: msg('状态'),
            key: 'status',
            width: 88,
            render: (_value, node) => (
              <StatusBadge status={nodeReady(node) ? 'Ready' : 'NotReady'}>{nodeReady(node) ? msg('就绪') : msg('未就绪')}</StatusBadge>
            ),
          },
          { title: 'Internal IP', key: 'address', width: 140, render: (_value, node) => nodeAddress(node) },
          { title: 'CPU', key: 'cpu', width: 76, render: (_value, node) => String(record(node.status).capacity?.cpu || '—') },
          { title: msg('内存'), key: 'memory', width: 122, render: (_value, node) => String(record(node.status).capacity?.memory || '—') },
          {
            title: msg('可调度'),
            key: 'schedulable',
            width: 88,
            render: (_value, node) => (record(node.spec).unschedulable ? msg('禁止') : msg('允许')),
          },
          {
            title: msg('操作'),
            key: 'actions',
            width: 252,
            fixed: 'right',
            render: (_value, node) => (
              <Space size={compact ? 10 : 0} className={compact ? '[&_.ant-btn]:!px-0' : undefined} wrap>
                <Button type="link" size="small" disabled={!!draining} onClick={() => onToggleNode(node)}>
                  {record(node.spec).unschedulable ? msg('恢复调度') : msg('禁止调度')}
                </Button>
                <Button type="link" size="small" disabled={!!draining} onClick={() => onDrainNode(node)}>
                  {msg('平滑迁移')}
                </Button>
                <Button type="link" size="small" icon={<FileCode2 size={13} />} onClick={() => onOpenYaml(node, nodeDefinition)}>
                  YAML
                </Button>
              </Space>
            ),
          },
        ]
      : tab === 'storageclass'
        ? [
            {
              title: msg('存储类别'),
              key: 'name',
              render: (_value, resource) => (
                <Space wrap>
                  <strong>{resource.metadata.name}</strong>
                  {isDefaultStorageClass(resource) ? <Tag>{msg('默认')}</Tag> : null}
                </Space>
              ),
            },
            { title: 'Provisioner', key: 'provisioner', render: (_value, resource) => String(record(resource).provisioner || '—') },
            { title: msg('回收策略'), key: 'reclaim', render: (_value, resource) => String(record(resource).reclaimPolicy || '—') },
            { title: msg('绑定模式'), key: 'binding', render: (_value, resource) => String(record(resource).volumeBindingMode || '—') },
            {
              title: msg('创建时间'),
              key: 'created',
              width: 170,
              render: (_value, resource) => formatDate(resource.metadata.creationTimestamp),
            },
          ]
        : [
            { title: msg('持久卷'), key: 'name', render: (_, resource) => resource.metadata.name },
            {
              title: msg('状态'),
              key: 'phase',
              width: 100,
              render: (_value, resource) => (
                <StatusBadge status={String(record(resource.status).phase || '')}>{statusLabel(record(resource.status).phase)}</StatusBadge>
              ),
            },
            {
              title: msg('容量'),
              key: 'capacity',
              width: 110,
              render: (_value, resource) => String(record(record(resource.spec).capacity).storage || '—'),
            },
            {
              title: msg('存储类别'),
              key: 'class',
              render: (_, resource) =>
                resource.spec?.storageClassName ? (
                  <Button
                    className={linkClass}
                    type="link"
                    onClick={() =>
                      void ctx.router.navigate(
                        '/platform/cluster/' +
                          encodeURIComponent(cluster) +
                          '/storageclass?storageClass=' +
                          encodeURIComponent(String(resource.spec?.storageClassName)),
                      )
                    }
                  >
                    {String(resource.spec.storageClassName)}
                  </Button>
                ) : (
                  '—'
                ),
            },
            { title: msg('访问模式'), key: 'access', render: (_value, resource) => repeatLabel(record(resource.spec).accessModes) },
            {
              title: msg('绑定声明'),
              key: 'claim',
              render: (_, resource) => {
                const claim = record(resource.spec?.claimRef)
                return claim.name && claim.namespace ? (
                  <Button
                    className={linkClass}
                    type="link"
                    onClick={() =>
                      void ctx.router.navigate(
                        '/control/persistentvolumeclaims/' +
                          encodeURIComponent(claim.name) +
                          '/info?' +
                          new URLSearchParams({ cluster, namespace: claim.namespace }),
                      )
                    }
                  >
                    {claim.namespace} / {claim.name}
                  </Button>
                ) : (
                  '—'
                )
              },
            },
          ]
  ) satisfies TableColumnsType<KubeResource>

  // Reuse each desktop cell so the compact layout keeps all links and row actions.
  const [name, ...fields] = columns
  const compactColumns: TableColumnsType<KubeResource> = [
    {
      title: name.title,
      key: 'summary',
      render: (_, resource) => (
        <div className="grid min-w-0 grid-cols-1 justify-items-start gap-1.5 [overflow-wrap:anywhere]">
          {name.render(undefined, resource)}
          {fields.map((field) =>
            field.key === 'actions' ? (
              <div key={field.key} className="max-w-full pt-1">
                {field.render(undefined, resource)}
              </div>
            ) : (
              <div key={field.key} className="grid w-full grid-cols-[5rem_minmax(0,1fr)] items-start gap-2">
                <span className="text-ink-weak">{field.title}</span>
                <div>{field.render(undefined, resource)}</div>
              </div>
            ),
          )}
        </div>
      ),
    },
  ]
  return (
    <>
      {query.isError ? (
        <div className="mb-3">
          <ErrorState description={userFacingError(query.error)} onRetry={() => void query.refetch()} />
        </div>
      ) : null}
      <Space className="mb-3 max-w-full px-4 [overflow-wrap:anywhere]" wrap>
        {targetClass && (
          <Button
            className="max-w-full !h-auto !whitespace-normal"
            onClick={() => void ctx.router.navigate('/platform/cluster/' + encodeURIComponent(cluster) + '/storageclass')}
          >
            {msg('清除存储类别筛选 ·')} {targetClass}
          </Button>
        )}
        <Server size={14} />
        <Typography.Text type="secondary">
          {BUILTIN_TABS.find((item) => item.key === tab)?.label} {msg('· 已加载')} {query.data?.items.length || 0} /{' '}
          {query.data?.total ?? msg('总数未知')} {msg('项')}
        </Typography.Text>
      </Space>
      <Table
        rowKey={(resource) => resource.metadata.uid || resource.metadata.name}
        loading={query.isLoading}
        columns={compact ? compactColumns : columns}
        dataSource={query.data?.items?.filter((item) => !targetClass || item.metadata.name === targetClass) || []}
        scroll={compact ? undefined : { x: tab === 'node' ? 1070 : 950 }}
        pagination={{ pageSize: 10, simple: compact, hideOnSinglePage: true }}
      />
    </>
  )
}
