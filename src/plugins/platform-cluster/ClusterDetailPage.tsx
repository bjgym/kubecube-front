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
import type { KubeResource } from '@/types/api'
import { CLUSTER_RESTRICTED_HINT, CLUSTER_RESTRICTED_LABEL, clusterIsRestricted } from '@/domain/cluster-grain'
import { statusLabel } from '@/domain/status-label'
import { formatDate } from '@/utils/format'
import { toYAML } from '@/utils/yaml'
import { record, userFacingError, YamlEditorModal } from '../shared'
import {
  clusterNetworkPolicyDefinition,
  clusterPodDefinition,
  nodeDefinition,
  persistentVolumeDefinition,
  storageClassDefinition,
} from './definitions'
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
  { key: 'info', label: '基本信息' },
  { key: 'node', label: '节点列表' },
  { key: 'storageclass', label: '存储类别' },
  { key: 'persistentvolumes', label: '持久卷' },
  { key: 'network', label: '网络策略' },
  { key: 'monitor', label: '集群监控' },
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
  const dynamic = accessibleDynamicTabs.find((entry) => entry.tabKey === activeTab)
  const openYaml = async (resource: KubeResource, definition: typeof nodeDefinition) => {
    try {
      const loaded = await resourceApi.get(definition, { cluster: clusterName, name: resource.metadata.name })
      setYamlTitle(`${resource.metadata.name} · 只读 YAML`)
      setYamlContent(toYAML(loaded))
      setYamlOpen(true)
    } catch (error) {
      void message.error(userFacingError(error))
    }
  }

  const toggleNode = async (node: KubeResource) => {
    try {
      const unschedulable = Boolean(record(node.spec).unschedulable)
      await resourceApi.patch(
        nodeDefinition,
        { cluster: clusterName, name: node.metadata.name },
        { spec: { unschedulable: !unschedulable } },
        'merge',
      )
      void message.success(`${node.metadata.name} 已${unschedulable ? '允许' : '禁止'}调度`)
      await queryClient.invalidateQueries({ queryKey: ['cluster-resources', clusterName, 'node'] })
    } catch (error) {
      void message.error(userFacingError(error))
    }
  }

  const drainNode = (node: KubeResource) => {
    Modal.confirm({
      title: '平滑迁移节点',
      content: `将禁止节点“${node.metadata.name}”调度并逐個驱逐业务 Pod，确定继续吗？`,
      okText: '开始迁移',
      cancelText: '取消',
      onOk: async () => {
        setDraining(node.metadata.name)
        try {
          await resourceApi.patch(
            nodeDefinition,
            { cluster: clusterName, name: node.metadata.name },
            { spec: { unschedulable: true } },
            'merge',
          )
          const response = await resourceApi.list(
            clusterPodDefinition,
            { cluster: clusterName },
            {
              pageNum: 1,
              pageSize: 10000,
              fieldSelector: `spec.nodeName=${node.metadata.name}`,
            },
          )
          const targets = response.items.filter((pod) => {
            const owners = Array.isArray(record(pod.metadata).ownerReferences) ? record(pod.metadata).ownerReferences : []
            return !['kube-system', 'kube-public'].includes(pod.metadata.namespace || '') && record(owners[0]).kind !== 'DaemonSet'
          })
          let success = 0
          const failures: string[] = []
          for (const pod of targets) {
            const namespace = pod.metadata.namespace
            if (!namespace) continue
            try {
              await resourceApi.evictPod(clusterName, namespace, pod.metadata.name, {
                apiVersion: 'policy/v1',
                kind: 'Eviction',
                metadata: { name: pod.metadata.name, namespace },
              })
              success++
            } catch (error) {
              failures.push(`${namespace}/${pod.metadata.name}: ${userFacingError(error)}`)
            }
          }
          await queryClient.invalidateQueries({ queryKey: ['cluster-resources', clusterName, 'node'] })
          void message.success(`迁移完成：${success} 个 Pod 已驱逐${failures.length ? `，${failures.length} 个失败` : ''}`)
        } catch (error) {
          void message.error(`平滑迁移失败：${userFacingError(error)}`)
        } finally {
          setDraining('')
        }
      },
    })
  }

  function renderBuiltin(tab: string) {
    if (tab === 'info') {
      return cluster ? (
        <Descriptions
          bordered
          size="small"
          column={{ xs: 1, md: 2 }}
          items={[
            { key: 'name', label: '集群标识', children: cluster.clusterName },
            { key: 'display', label: '集群名称', children: cluster.clusterDisplayName || '—' },
            {
              key: 'status',
              label: '状态',
              children: (
                <Space size={6} wrap>
                  <StatusBadge status={clusterStatusTone(cluster)}>{clusterStatusLabel(cluster)}</StatusBadge>
                  {clusterIsRestricted(cluster) ? (
                    <Tooltip title={CLUSTER_RESTRICTED_HINT}>
                      <Tag color="warning">{CLUSTER_RESTRICTED_LABEL}</Tag>
                    </Tooltip>
                  ) : null}
                  {cluster.statusReason ? <Typography.Text type="secondary">{cluster.statusReason}</Typography.Text> : null}
                </Space>
              ),
            },
            {
              key: 'role',
              label: '用途',
              children: cluster.isMemberCluster
                ? cluster.accessScope === 'namespace'
                  ? '业务集群（命名空间级）'
                  : '业务集群'
                : '管控集群',
            },
            // The grain's managed namespace and verification level are the two
            // facts a namespace-grain reader needs; both stay empty for
            // cluster-grain members, whose verification is the state machine.
            ...(cluster.accessScope === 'namespace'
              ? [
                  { key: 'restricted', label: '访问范围', children: '受限（仅被管辖命名空间）' },
                  { key: 'managedNs', label: '管辖命名空间', children: cluster.managedNamespace || '—' },
                  {
                    key: 'verified',
                    label: '验证层级',
                    children:
                      cluster.verifiedLevel === 'operational'
                        ? 'operational（agent 已部署并上报）'
                        : cluster.verifiedLevel === 'observed'
                          ? 'observed（凭据可读，无 agent）'
                          : 'recorded（已记录，未验证）',
                  },
                ]
              : []),
            // How the cluster got here and what the platform holds for it. These
            // are the two facts a reader of this page most needs and the two the
            // page did not answer before: a pushed cluster leaves the platform
            // holding its administrator kubeconfig, a registered one leaves it
            // holding a token that can be revoked.
            { key: 'onboard', label: '接入方式', children: onboardPathLabel(clusterOnboardMode(cluster)) },
            { key: 'credential', label: '平台持有凭据', children: credentialLabel(clusterCredentialKind(cluster)) },
            {
              key: 'writable',
              label: '可部署工作负载',
              children: cluster.isWritable === false ? '否' : cluster.isWritable === true ? '是' : '未记录',
            },
            { key: 'network', label: '网络类型', children: String(record(cluster).networkType || '—') },
            { key: 'nodes', label: '节点（正常/总数）', children: clusterNodeCountLabel(cluster) },
            { key: 'spaces', label: '空间（纳管/总数）', children: clusterSpaceCountLabel(cluster) },
            { key: 'description', label: '描述', span: 2, children: cluster.clusterDescription || '—' },
          ]}
        />
      ) : summaryQuery.isLoading ? (
        <LoadingState text="正在加载集群信息" />
      ) : (
        <Alert type="warning" showIcon message="集群摘要不可用" />
      )
    }
    if (tab === 'monitor') return <ClusterMonitor cluster={clusterName} label={cluster?.clusterDisplayName || clusterName} />
    return (
      <ClusterResourceTable
        ctx={ctx}
        cluster={clusterName}
        tab={tab}
        draining={draining}
        onOpenYaml={(resource, definition) => void openYaml(resource, definition)}
        onToggleNode={(node) => void toggleNode(node)}
        onDrainNode={drainNode}
      />
    )
  }

  const tabs = [
    ...BUILTIN_TABS.map((tab) => ({ ...tab, children: renderBuiltin(tab.key) })),
    ...accessibleDynamicTabs.map((entry) => ({
      key: entry.tabKey!,
      label: entry.label || entry.tabKey!,
      children: entry.tabKey === activeTab ? <Contribution entry={entry} ownerProps={{ cluster: clusterName }} /> : null,
    })),
  ]

  return (
    <div>
      <PageHeader
        breadcrumbs={['平台治理', '资源管理', '集群管理']}
        title={cluster?.clusterDisplayName || clusterName}
        description="查看集群概况、节点、存储、网络与监控指标。"
        actions={
          <>
            <Button onClick={() => void ctx.router.navigate('/platform/cluster/list')}>返回列表</Button>
            <Button icon={<RefreshCw size={14} />} loading={summaryQuery.isFetching} onClick={() => void refresh()}>
              刷新
            </Button>
          </>
        }
      />
      {summaryQuery.isError ? (
        <div className="mb-3">
          <ErrorState description={userFacingError(summaryQuery.error)} onRetry={() => void summaryQuery.refetch()} />
        </div>
      ) : null}
      <Panel>
        <Tabs
          activeKey={dynamic || BUILTIN_TABS.some((tab) => tab.key === activeTab) ? activeTab : 'info'}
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

function ClusterMonitor({ cluster, label }: { cluster: string; label: string }) {
  const queries = [
    { label: '节点数量', query: `count(kube_node_info{cluster="${label}"})`, unit: '个' },
    { label: 'CPU 空闲率', query: `avg(rate(node_cpu_seconds_total{cluster="${label}",mode="idle"}[5m]))`, unit: '%' },
    {
      label: '内存可用率',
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
                    查看查询
                  </Typography.Text>
                </Tooltip>
              </div>
              <strong className="mt-2 block text-xl">{query.isLoading ? '…' : display}</strong>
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
  const definition =
    tab === 'node'
      ? nodeDefinition
      : tab === 'storageclass'
        ? storageClassDefinition
        : tab === 'persistentvolumes'
          ? persistentVolumeDefinition
          : clusterNetworkPolicyDefinition
  const query = useQuery({
    queryKey: ['cluster-resources', cluster, tab],
    queryFn: () => resourceApi.list(definition, { cluster }, { pageNum: 1, pageSize: 1000 }),
  })
  const columns: TableColumnsType<KubeResource> =
    tab === 'node'
      ? [
          {
            title: '节点名称',
            key: 'name',
            minWidth: 220,
            render: (_value, node) => (
              <Button
                type="link"
                className="!h-auto !p-0"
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
          { title: '角色', key: 'roles', render: (_value, node) => nodeRoles(node) },
          {
            title: '状态',
            key: 'status',
            width: 100,
            render: (_value, node) => (
              <StatusBadge status={nodeReady(node) ? 'Ready' : 'NotReady'}>{nodeReady(node) ? '就绪' : '未就绪'}</StatusBadge>
            ),
          },
          { title: 'Internal IP', key: 'address', width: 140, render: (_value, node) => nodeAddress(node) },
          { title: 'CPU', key: 'cpu', width: 100, render: (_value, node) => String(record(node.status).capacity?.cpu || '—') },
          { title: '内存', key: 'memory', width: 110, render: (_value, node) => String(record(node.status).capacity?.memory || '—') },
          {
            title: '可调度',
            key: 'schedulable',
            width: 100,
            render: (_value, node) => (record(node.spec).unschedulable ? '禁止' : '允许'),
          },
          {
            title: '操作',
            key: 'actions',
            width: 260,
            fixed: 'right',
            render: (_value, node) => (
              <Space size={0}>
                <Button type="link" size="small" onClick={() => onToggleNode(node)}>
                  {record(node.spec).unschedulable ? '恢复调度' : '禁止调度'}
                </Button>
                <Button type="link" size="small" disabled={draining === node.metadata.name} onClick={() => onDrainNode(node)}>
                  平滑迁移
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
              title: '存储类别',
              key: 'name',
              render: (_value, resource) => (
                <Space>
                  <strong>{resource.metadata.name}</strong>
                  {isDefaultStorageClass(resource) ? <Tag>默认</Tag> : null}
                </Space>
              ),
            },
            { title: 'Provisioner', key: 'provisioner', render: (_value, resource) => String(record(resource).provisioner || '—') },
            { title: '回收策略', key: 'reclaim', render: (_value, resource) => String(record(resource).reclaimPolicy || '—') },
            { title: '绑定模式', key: 'binding', render: (_value, resource) => String(record(resource).volumeBindingMode || '—') },
            {
              title: '创建时间',
              key: 'created',
              width: 170,
              render: (_value, resource) => formatDate(resource.metadata.creationTimestamp),
            },
          ]
        : tab === 'persistentvolumes'
          ? [
              { title: '持久卷', key: 'name', dataIndex: ['metadata', 'name'] },
              {
                title: '状态',
                key: 'phase',
                width: 100,
                render: (_value, resource) => (
                  <StatusBadge status={String(record(resource.status).phase || '')}>
                    {statusLabel(record(resource.status).phase)}
                  </StatusBadge>
                ),
              },
              {
                title: '容量',
                key: 'capacity',
                width: 110,
                render: (_value, resource) => String(record(record(resource.spec).capacity).storage || '—'),
              },
              { title: '存储类别', key: 'class', render: (_value, resource) => String(record(resource.spec).storageClassName || '—') },
              { title: '访问模式', key: 'access', render: (_value, resource) => repeatLabel(record(resource.spec).accessModes) },
              {
                title: '绑定声明',
                key: 'claim',
                render: (_value, resource) =>
                  `${String(record(record(resource.spec).claimRef).namespace || '—')} / ${String(record(record(resource.spec).claimRef).name || '—')}`,
              },
            ]
          : [
              { title: '网络策略', key: 'name', dataIndex: ['metadata', 'name'] },
              { title: '空间', key: 'namespace', render: (_value, resource) => resource.metadata.namespace || '—' },
              { title: '策略类型', key: 'types', render: (_value, resource) => repeatLabel(record(resource.spec).policyTypes) },
              {
                title: '入口 / 出口',
                key: 'rules',
                width: 130,
                render: (_value, resource) =>
                  `${Array.isArray(record(resource.spec).ingress) ? record(resource.spec).ingress.length : 0} / ${Array.isArray(record(resource.spec).egress) ? record(resource.spec).egress.length : 0}`,
              },
              {
                title: '创建时间',
                key: 'created',
                width: 170,
                render: (_value, resource) => formatDate(resource.metadata.creationTimestamp),
              },
            ]
  return (
    <>
      {query.isError ? (
        <div className="mb-3">
          <ErrorState description={userFacingError(query.error)} onRetry={() => void query.refetch()} />
        </div>
      ) : null}
      <Space className="mb-3">
        <Server size={14} />
        <Typography.Text type="secondary">
          {BUILTIN_TABS.find((item) => item.key === tab)?.label} · {query.data?.items.length || 0} 项
        </Typography.Text>
      </Space>
      <Table
        rowKey={(resource) => resource.metadata.uid || resource.metadata.name}
        loading={query.isLoading}
        columns={columns}
        dataSource={query.data?.items || []}
        scroll={{ x: 950 }}
        pagination={{ pageSize: 10, hideOnSinglePage: true }}
      />
    </>
  )
}
