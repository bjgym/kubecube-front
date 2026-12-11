import type { Context } from '@deepseek-ai/cordis'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Descriptions, InputNumber, Modal, Space, Select, Switch, Table, Tabs, Tag, Typography, message } from 'antd'
import type { TableColumnsType } from 'antd'
import { ExternalLink, FileCode2, Pencil, RefreshCw, ScrollText, TerminalSquare } from 'lucide-react'
import { useState } from 'react'
import { resourceApi, type ExternalAccessPort } from '@/api/resource'
import { useResourceDefinition } from '@/api/resource-catalog'
import { getResourceConfig, type ResourceConfig } from '@/config/resources'
import { PageHeader } from '@/shell/components/PageHeader'
import { StatusBadge } from '@/shell/components/StatusBadge'
import { useScopeState } from '@/shell/scope-service'
import type { PageProps } from '@/shell/ui-service'
import type { KubeResource } from '@/types/api'
import { asText, formatDate } from '@/utils/format'
import { formatPodLogs, podLogQuery } from '@/utils/pod-log'
import { fromYAML, toYAML, validateYAML } from '@/utils/yaml'
import {
  eventDefinition,
  jobDefinition,
  podDefinition,
  record,
  replicaSetDefinition,
  resourceContext,
  scopeReady,
  scopedPath,
  userFacingError,
  YamlEditorModal,
} from '../shared'

const TAB_LABELS: Record<ResourceConfig['tabs'][number], string> = {
  info: '概览',
  pod: '关联 Pods',
  monitor: '监控',
  jobs: '任务',
  event: '事件',
  condition: 'Condition',
  log: '容器日志',
  extrnal: '外部访问',
}

interface EventResource extends KubeResource {
  type?: string
  reason?: string
  message?: string
  count?: number
  lastTimestamp?: string
  involvedObject?: { kind?: string; name?: string; uid?: string }
  source?: { component?: string }
}

interface ServiceAddress {
  ip: string
  target: string
  ports: string
}

type ExternalPortEdit = Partial<Pick<ExternalAccessPort, 'externalPort'>> & { enabled?: boolean }

function externalPortKey(port: Pick<ExternalAccessPort, 'protocol' | 'servicePort'>): string {
  return `${port.protocol}:${port.servicePort}`
}

function ownerReferences(resource: KubeResource): Array<Record<string, any>> {
  const refs = record(resource.metadata).ownerReferences
  return Array.isArray(refs) ? refs.map(record) : []
}

function ownedBy(resource: KubeResource, uids: Set<string>): boolean {
  return ownerReferences(resource).some((ref) => uids.has(String(ref.uid || '')))
}

function matchSelector(resource: KubeResource, selector: Record<string, any>): boolean {
  const entries = Object.entries(selector)
  return entries.length > 0 && entries.every(([key, value]) => resource.metadata.labels?.[key] === value)
}

function containerRows(resource: KubeResource | undefined): Array<Record<string, any>> {
  if (!resource) return []
  const spec = record(resource.spec)
  const podSpec =
    record(record(spec.template).spec).containers ||
    record(record(record(record(spec.jobTemplate).spec).template).spec).containers ||
    spec.containers
  return Array.isArray(podSpec) ? podSpec.map(record) : []
}

function podContainers(pod: KubeResource): string[] {
  const spec = record(pod.spec)
  const names = [
    ...(Array.isArray(spec.initContainers) ? spec.initContainers : []),
    ...(Array.isArray(spec.containers) ? spec.containers : []),
  ]
  return names.map((container, index) => String(record(container).name || `container-${index + 1}`))
}

function associatedPods(resource: KubeResource, config: ResourceConfig, pods: KubeResource[], replicaSets: KubeResource[]) {
  if (config.key === 'pods') return [resource]
  const ownerUid = String(resource.metadata.uid || '')
  if (config.key === 'deployments' && ownerUid) {
    const sets = replicaSets.filter((item) => ownedBy(item, new Set([ownerUid])))
    const setUids = new Set(sets.map((item) => String(item.metadata.uid || '')).filter(Boolean))
    if (setUids.size) return pods.filter((item) => ownedBy(item, setUids))
  }
  if (ownerUid) return pods.filter((item) => ownedBy(item, new Set([ownerUid])))
  return pods.filter((item) => matchSelector(item, record(record(resource.spec).selector).matchLabels))
}

function ContainerLinks({
  ctx,
  config,
  resource,
  containers,
}: {
  ctx: Context
  config: ResourceConfig
  resource: KubeResource
  containers: Array<Record<string, any>>
}) {
  if (!containers.length) return null
  return (
    <section className="console-section">
      <Typography.Title level={4} className="console-section-title">
        容器
      </Typography.Title>
      <Table
        size="small"
        pagination={false}
        rowKey={(row) => String(row.name)}
        dataSource={containers}
        columns={[
          {
            title: '名称',
            dataIndex: 'name',
            render: (name, row) =>
              config.key === 'pods' ? (
                <Button
                  type="link"
                  className="!px-0"
                  onClick={() =>
                    void ctx.router.navigate(
                      scopedPath(
                        ctx,
                        `/control/pods/${encodeURIComponent(resource.metadata.name)}/${encodeURIComponent(String(name))}/${encodeURIComponent(String(row.name))}`,
                      ),
                    )
                  }
                >
                  {String(name)}
                </Button>
              ) : (
                String(name)
              ),
          },
          { title: '镜像', dataIndex: 'image', ellipsis: true },
          {
            title: '资源',
            render: (_value, row) =>
              `${asText(record(record(row.resources).requests).cpu)} / ${asText(record(record(row.resources).limits).cpu)} CPU`,
          },
          {
            title: '端口',
            render: (_value, row) =>
              (Array.isArray(row.ports) ? row.ports : [])
                .map((port: Record<string, unknown>) => `${port.containerPort}/${port.protocol || 'TCP'}`)
                .join(', ') || '—',
          },
        ]}
      />
    </section>
  )
}

export function ResourceDetailPage({
  ctx,
  config,
  name,
  activeTab,
}: {
  ctx: Context
  config: ResourceConfig
  name: string
  activeTab: ResourceConfig['tabs'][number]
}) {
  const scope = useScopeState()
  // Reads and writes here speak the version the scope's own cluster serves.
  const clusterInfo = scope.clusters.find((c) => c.clusterName === scope.cluster)
  const effectiveConfig = useResourceDefinition(config, clusterInfo)
  const queryClient = useQueryClient()
  const [yamlOpen, setYamlOpen] = useState(false)
  const [yamlContent, setYamlContent] = useState('')
  const [yamlSaving, setYamlSaving] = useState(false)
  const [selectedPod, setSelectedPod] = useState('')
  const [selectedContainer, setSelectedContainer] = useState('')
  const [previousLogs, setPreviousLogs] = useState(false)
  const [externalEdits, setExternalEdits] = useState<Record<string, ExternalPortEdit>>({})
  const [externalSaving, setExternalSaving] = useState(false)

  const context = resourceContext(scope, name)
  const ready = scopeReady(scope, config)
  const detailQuery = useQuery({
    queryKey: ['resource-detail', config.key, scope.cluster, scope.namespace, name],
    queryFn: () => resourceApi.get(effectiveConfig, context),
    enabled: ready,
  })
  const resource = detailQuery.data

  const relatedPodsQuery = useQuery({
    queryKey: ['resource-related-pods', config.key, scope.cluster, scope.namespace, name],
    queryFn: async () => {
      if (!resource) return []
      if (config.key === 'persistentvolumeclaims') {
        return (await resourceApi.pvcPods(scope.cluster, scope.namespace, name)).pods || []
      }
      if (config.key === 'pods') return [resource]
      const pods =
        (await resourceApi.list(podDefinition, resourceContext(scope), { pageNum: 1, pageSize: 500 }, { silent: true })).items || []
      if (config.key === 'deployments') {
        const sets =
          (await resourceApi.list(replicaSetDefinition, resourceContext(scope), { pageNum: 1, pageSize: 500 }, { silent: true })).items ||
          []
        return associatedPods(resource, config, pods, sets)
      }
      return associatedPods(resource, config, pods, [])
    },
    enabled: ready && Boolean(resource),
  })
  const relatedPods = relatedPodsQuery.data || []

  const jobsQuery = useQuery({
    queryKey: ['resource-related-jobs', scope.cluster, scope.namespace, name, resource?.metadata.uid],
    queryFn: async () => {
      const ownerUid = String(resource?.metadata.uid || '')
      if (!ownerUid) return []
      const jobs =
        (
          await resourceApi.list(
            jobDefinition,
            resourceContext(scope),
            { pageNum: 1, pageSize: 300, selector: `metadata.ownerReferences.uid=${ownerUid}` },
            { silent: true },
          )
        ).items || []
      return jobs.filter((job) => ownedBy(job, new Set([ownerUid])))
    },
    enabled: ready && Boolean(resource) && config.key === 'cronjobs',
  })

  const activePod = relatedPods.find((pod) => pod.metadata.name === selectedPod) || relatedPods[0]
  const activeContainers = activePod ? podContainers(activePod) : []
  const activeContainer = activeContainers.includes(selectedContainer) ? selectedContainer : activeContainers[0] || ''

  const logsQuery = useQuery({
    queryKey: ['resource-pod-logs', scope.cluster, scope.namespace, activePod?.metadata.name, activeContainer, previousLogs],
    queryFn: () =>
      resourceApi.podLogs(scope.cluster, scope.namespace, activePod!.metadata.name, podLogQuery(activeContainer, 500, previousLogs)),
    enabled: ready && Boolean(activePod?.metadata.name && activeContainer),
  })

  const eventsQuery = useQuery({
    queryKey: ['resource-events', scope.cluster, scope.namespace, name, resource?.kind],
    queryFn: async () => {
      const response = await resourceApi.list(
        eventDefinition,
        resourceContext(scope),
        {
          pageNum: 1,
          pageSize: 300,
          fieldSelector: `involvedObject.name=${name},involvedObject.kind=${resource?.kind || config.kind}`,
          sortName: 'lastTimestamp',
          sortOrder: 'desc',
          sortFunc: 'time',
        },
        { silent: true },
      )
      return (response.items || [])
        .map((item) => item as EventResource)
        .filter((event) => event.involvedObject?.name === name && event.involvedObject?.kind === (resource?.kind || config.kind))
        .sort(
          (left, right) =>
            Date.parse(String(right.lastTimestamp || right.metadata.creationTimestamp || '')) -
            Date.parse(String(left.lastTimestamp || left.metadata.creationTimestamp || '')),
        )
    },
    enabled: ready && Boolean(resource),
  })

  const endpointsQuery = useQuery({
    queryKey: ['service-endpoints', scope.cluster, scope.namespace, name],
    queryFn: () => resourceApi.serviceEndpoints(scope.cluster, scope.namespace, name),
    enabled: ready && config.key === 'services',
  })

  const externalQuery = useQuery({
    queryKey: ['service-external-access', scope.cluster, scope.namespace, name],
    queryFn: () => resourceApi.getExternalAccess(scope.cluster, scope.namespace, name),
    enabled: ready && config.key === 'services',
  })

  const externalPorts = (externalQuery.data || []).map((port) => {
    const edit = externalEdits[externalPortKey(port)]
    return {
      ...port,
      enabled: edit?.enabled ?? Boolean(port.externalPort),
      externalPort: edit?.externalPort ?? port.externalPort,
    }
  })

  const saveYamlMutation = useMutation({
    mutationFn: (content: string) => resourceApi.replace(effectiveConfig, context, fromYAML<KubeResource>(content)),
    onSuccess: async () => {
      void message.success('YAML 已保存并应用')
      setYamlOpen(false)
      await queryClient.invalidateQueries({ queryKey: ['resource-detail', config.key] })
    },
  })

  const deleteMutation = useMutation({
    mutationFn: () => resourceApi.delete(effectiveConfig, context),
    onSuccess: async () => {
      void message.success('资源已删除')
      await ctx.router.navigate(scopedPath(ctx, `/control/${config.key}/list`))
    },
  })

  const eventRows = eventsQuery.data || []
  const conditions: Array<Record<string, any>> = Array.isArray(record(resource?.status).conditions)
    ? record(resource?.status).conditions.map((item: unknown) => record(item))
    : []
  const addresses: ServiceAddress[] = (endpointsQuery.data?.subsets || []).flatMap((subset) => {
    const ports = (subset.ports || []).map((port) => `${port.port || ''}${port.protocol ? `/${port.protocol}` : ''}`).join(', ')
    return (subset.addresses || []).map((address) => ({
      ip: address.ip || address.hostname || '—',
      target: address.targetRef?.name || address.nodeName || '—',
      ports: ports || '—',
    }))
  })

  const saveExternalPorts = async () => {
    if (externalPorts.some((port) => port.enabled && (!Number.isInteger(port.externalPort) || Number(port.externalPort) < 1))) {
      void message.warning('已启用外部访问的端口必须填写 1-65535 的整数')
      return
    }
    setExternalSaving(true)
    try {
      await resourceApi.setExternalAccess(
        scope.cluster,
        scope.namespace,
        name,
        externalPorts.map((port) =>
          port.enabled
            ? { protocol: port.protocol, servicePort: port.servicePort, externalPort: Number(port.externalPort) }
            : { protocol: port.protocol, servicePort: port.servicePort },
        ),
      )
      void message.success('外部访问设置已保存')
      setExternalEdits({})
      await externalQuery.refetch()
    } catch (error) {
      void message.error(userFacingError(error))
    } finally {
      setExternalSaving(false)
    }
  }

  const openYaml = () => {
    if (!resource) return
    setYamlContent(toYAML(resource))
    setYamlOpen(true)
  }

  const saveYaml = () => {
    const issue = validateYAML(yamlContent)
    if (issue) {
      void message.warning(issue)
      return
    }
    setYamlSaving(true)
    void saveYamlMutation.mutateAsync(yamlContent).finally(() => setYamlSaving(false))
  }

  const openTerminal = (pod: KubeResource, container = '') => {
    const containerName = container || podContainers(pod)[0]
    if (!ctx.actions.has('shell')) return
    void ctx.actions.invoke('shell', {
      cluster: scope.cluster,
      namespace: scope.namespace,
      pod: pod.metadata.name,
      container: containerName,
    })
  }

  const goTab = (tab: string) => {
    void ctx.router.replace(scopedPath(ctx, `/control/${config.key}/${encodeURIComponent(name)}/${tab}`))
  }

  const status = asText(
    record(resource?.status).phase ||
      record(resource?.status).conditions?.find?.((item: Record<string, unknown>) => item.type === 'Available')?.status,
  )
  const podColumns: TableColumnsType<KubeResource> = [
    {
      title: 'Pod 名称',
      dataIndex: ['metadata', 'name'],
      render: (podName: string) => (
        <Button
          type="link"
          className="!px-0"
          onClick={() => void ctx.router.navigate(scopedPath(ctx, `/control/pods/${encodeURIComponent(podName)}/info`))}
        >
          {podName}
        </Button>
      ),
    },
    { title: '状态', render: (_value, pod) => <StatusBadge status={asText(record(pod.status).phase)} /> },
    { title: 'Pod IP', render: (_value, pod) => asText(record(pod.status).podIP) },
    { title: '节点', render: (_value, pod) => asText(record(pod.spec).nodeName) },
    { title: '创建时间', render: (_value, pod) => formatDate(pod.metadata.creationTimestamp) },
    {
      title: '操作',
      align: 'right',
      render: (_value, pod) => (
        <Space size={2}>
          <Button
            type="link"
            size="small"
            icon={<ScrollText size={13} />}
            onClick={() => {
              setSelectedPod(pod.metadata.name)
              setSelectedContainer(podContainers(pod)[0] || '')
              goTab('log')
            }}
          >
            日志
          </Button>
          {ctx.actions.has('shell') ? (
            <Button type="link" size="small" icon={<TerminalSquare size={13} />} onClick={() => openTerminal(pod)}>
              终端
            </Button>
          ) : null}
        </Space>
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        breadcrumbs={['资源控制台', config.title, name]}
        title={name}
        description={`${config.shortTitle} · ${scope.cluster} / ${scope.namespace}`}
        actions={
          <>
            <Button onClick={() => void ctx.router.navigate(scopedPath(ctx, `/control/${config.key}/list`))}>返回列表</Button>
            <Button icon={<FileCode2 size={14} />} onClick={openYaml}>
              YAML
            </Button>
            {config.canEdit ? (
              <Button
                icon={<Pencil size={14} />}
                onClick={() => void ctx.router.navigate(scopedPath(ctx, `/control/${config.key}/${encodeURIComponent(name)}/edit`))}
              >
                设置
              </Button>
            ) : null}
            {config.key === 'pods' && ctx.actions.has('shell') && resource ? (
              <Button type="primary" icon={<TerminalSquare size={14} />} onClick={() => openTerminal(resource)}>
                打开终端
              </Button>
            ) : null}
          </>
        }
      />
      {!ready ? <Alert className="mb-4" type="warning" showIcon message="请先选择集群和空间" /> : null}
      {detailQuery.isError ? (
        <Alert
          className="mb-4"
          type="error"
          showIcon
          message="资源刷新失败，页面保留上次成功加载的数据。"
          description={userFacingError(detailQuery.error)}
        />
      ) : null}
      <section className="console-panel">
        <Tabs
          className="resource-detail-tabs"
          activeKey={config.tabs.includes(activeTab) ? activeTab : config.tabs[0]}
          items={config.tabs.map((tab) => ({
            key: tab,
            label: TAB_LABELS[tab],
            children: (
              <div className="console-panel-body">
                {tab === 'info' ? (
                  <>
                    <Descriptions
                      size="small"
                      bordered
                      column={{ xs: 1, md: 2 }}
                      items={[
                        { key: 'name', label: '名称', children: resource?.metadata.name || name },
                        { key: 'kind', label: '类型', children: resource?.kind || config.kind },
                        { key: 'api', label: 'API 版本', children: resource?.apiVersion || '—' },
                        { key: 'namespace', label: '命名空间', children: resource?.metadata.namespace || '—' },
                        { key: 'created', label: '创建时间', children: formatDate(resource?.metadata.creationTimestamp, true) },
                        { key: 'status', label: '状态', children: status || '—' },
                      ]}
                    />
                    <section className="console-section">
                      <Typography.Title level={4} className="console-section-title">
                        标签与注解
                      </Typography.Title>
                      <Space wrap>
                        {Object.entries(resource?.metadata.labels || {}).map(([key, value]) => (
                          <Tag key={`label-${key}`}>
                            {key}={value}
                          </Tag>
                        ))}
                        {Object.entries(resource?.metadata.annotations || {}).map(([key, value]) => (
                          <Tag color="blue" key={`annotation-${key}`}>
                            {key}={value}
                          </Tag>
                        ))}
                        {!Object.keys(resource?.metadata.labels || {}).length &&
                        !Object.keys(resource?.metadata.annotations || {}).length ? (
                          <Typography.Text type="secondary">暂无标签与注解</Typography.Text>
                        ) : null}
                      </Space>
                    </section>
                    {resource?.data ? (
                      <section className="console-section">
                        <Typography.Title level={4} className="console-section-title">
                          数据
                        </Typography.Title>
                        <Table
                          size="small"
                          pagination={false}
                          rowKey={(row) => row.key}
                          dataSource={Object.entries(resource.data).map(([key, value]) => ({ key, value }))}
                          columns={[
                            { title: '键', dataIndex: 'key' },
                            { title: '值', dataIndex: 'value', ellipsis: true },
                          ]}
                          locale={{ emptyText: '暂无数据项' }}
                        />
                      </section>
                    ) : null}
                    <section className="console-section">
                      <Typography.Title level={4} className="console-section-title">
                        Spec 与 Status
                      </Typography.Title>
                      <pre className="console-code">{toYAML({ spec: resource?.spec, status: resource?.status })}</pre>
                    </section>
                    <ContainerLinks ctx={ctx} config={config} resource={resource!} containers={containerRows(resource)} />
                    {config.key === 'services' ? (
                      <section className="console-section">
                        <Typography.Title level={4} className="console-section-title">
                          Endpoints 与关联 Pods
                        </Typography.Title>
                        <Table
                          size="small"
                          pagination={false}
                          rowKey={(row) => `${row.ip}-${row.target}`}
                          dataSource={addresses}
                          locale={{ emptyText: '暂无就绪 Endpoint' }}
                          columns={[
                            { title: '地址', dataIndex: 'ip' },
                            { title: '目标', dataIndex: 'target' },
                            { title: '端口', dataIndex: 'ports' },
                          ]}
                        />
                        <Table
                          className="mt-3"
                          size="small"
                          pagination={false}
                          rowKey={(pod) => pod.metadata.uid || pod.metadata.name}
                          dataSource={relatedPods}
                          columns={podColumns.slice(0, 4)}
                          locale={{ emptyText: '当前选择器没有匹配到 Pod' }}
                        />
                      </section>
                    ) : null}
                    {config.key === 'persistentvolumeclaims' ? (
                      <section className="console-section">
                        <Typography.Title level={4} className="console-section-title">
                          使用此 PVC 的 Pods
                        </Typography.Title>
                        <Table
                          size="small"
                          pagination={false}
                          rowKey={(pod) => pod.metadata.name}
                          dataSource={relatedPods}
                          columns={podColumns.slice(0, 4)}
                        />
                      </section>
                    ) : null}
                  </>
                ) : null}
                {tab === 'pod' ? (
                  <Table<KubeResource>
                    loading={relatedPodsQuery.isLoading}
                    rowKey={(pod) => pod.metadata.uid || pod.metadata.name}
                    dataSource={relatedPods}
                    columns={podColumns}
                    pagination={{ pageSize: 20, hideOnSinglePage: true }}
                    locale={{ emptyText: '暂无关联 Pods' }}
                  />
                ) : null}
                {tab === 'jobs' ? (
                  <Table
                    loading={jobsQuery.isLoading}
                    rowKey={(job) => job.metadata.uid || job.metadata.name}
                    dataSource={jobsQuery.data || []}
                    columns={[
                      { title: '任务名称', render: (_value, job) => job.metadata.name },
                      {
                        title: '完成 / 目标',
                        render: (_value, job) => `${asText(record(job.status).succeeded)} / ${asText(record(job.spec).completions)}`,
                      },
                      {
                        title: '状态',
                        render: (_value, job) => <StatusBadge status={record(job.status).succeeded ? 'Completed' : 'Running'} />,
                      },
                      { title: '创建时间', render: (_value, job) => formatDate(job.metadata.creationTimestamp) },
                    ]}
                    pagination={false}
                    locale={{ emptyText: '暂无关联任务' }}
                  />
                ) : null}
                {tab === 'event' ? (
                  <Table<EventResource>
                    loading={eventsQuery.isLoading}
                    rowKey={(event) => event.metadata.uid || event.metadata.name}
                    dataSource={eventRows}
                    pagination={{ pageSize: 20, hideOnSinglePage: true }}
                    columns={[
                      {
                        title: '时间',
                        render: (_value, event) => formatDate(event.lastTimestamp || event.metadata.creationTimestamp, true),
                      },
                      {
                        title: '类型',
                        render: (_value, event) => <Tag color={event.type === 'Warning' ? 'red' : 'blue'}>{event.type || 'Normal'}</Tag>,
                      },
                      { title: '原因', dataIndex: 'reason' },
                      { title: '消息', dataIndex: 'message', ellipsis: true },
                      { title: '次数', dataIndex: 'count', width: 80 },
                    ]}
                    locale={{ emptyText: '暂无事件' }}
                  />
                ) : null}
                {tab === 'condition' ? (
                  <Table<Record<string, any>>
                    rowKey={(condition) => `${condition.type}-${condition.lastTransitionTime}`}
                    dataSource={conditions}
                    pagination={false}
                    columns={[
                      { title: '类型', dataIndex: 'type' },
                      { title: '状态', dataIndex: 'status', render: (value) => <StatusBadge status={String(value)} /> },
                      { title: '原因', dataIndex: 'reason' },
                      { title: '消息', dataIndex: 'message', ellipsis: true },
                      { title: '更新时间', dataIndex: 'lastTransitionTime', render: (value) => formatDate(String(value), true) },
                    ]}
                    locale={{ emptyText: '暂无 Condition' }}
                  />
                ) : null}
                {tab === 'log' ? (
                  <>
                    <div className="console-toolbar !border-0 !px-0">
                      <div className="console-toolbar-left">
                        <Typography.Text strong>Pod</Typography.Text>
                        <Select
                          value={activePod?.metadata.name || ''}
                          className="console-search"
                          options={relatedPods.map((pod) => ({ label: pod.metadata.name, value: pod.metadata.name }))}
                          onChange={(value) => {
                            setSelectedPod(value)
                            const pod = relatedPods.find((item) => item.metadata.name === value)
                            setSelectedContainer(pod ? podContainers(pod)[0] || '' : '')
                          }}
                          placeholder="输入 Pod 名称"
                        />
                        <Typography.Text strong>容器</Typography.Text>
                        <Select
                          value={activeContainer}
                          className="console-search"
                          options={activeContainers.map((container) => ({ label: container, value: container }))}
                          onChange={(value) => setSelectedContainer(value)}
                          placeholder="输入容器名称"
                        />
                      </div>
                      <div className="console-toolbar-right">
                        <Space>
                          <Typography.Text type="secondary">上一实例</Typography.Text>
                          <Switch checked={previousLogs} onChange={setPreviousLogs} />
                          <Button icon={<RefreshCw size={14} />} loading={logsQuery.isFetching} onClick={() => void logsQuery.refetch()}>
                            刷新
                          </Button>
                        </Space>
                      </div>
                    </div>
                    {logsQuery.isError ? <Alert className="mb-3" type="error" showIcon message={userFacingError(logsQuery.error)} /> : null}
                    <pre className="console-code resource-log-output">
                      {logsQuery.data ? formatPodLogs(logsQuery.data, true) : '暂无日志'}
                    </pre>
                  </>
                ) : null}
                {tab === 'extrnal' ? (
                  <>
                    <Typography.Paragraph type="secondary">
                      为 Service 端口映射外部访问端口。未启用外部访问的端口会移除已有映射。
                    </Typography.Paragraph>
                    {externalQuery.isError ? (
                      <Alert className="mb-3" type="error" showIcon message={userFacingError(externalQuery.error)} />
                    ) : null}
                    <Space className="mb-3">
                      <Button
                        icon={<RefreshCw size={14} />}
                        loading={externalQuery.isFetching}
                        onClick={() => {
                          void externalQuery.refetch()
                        }}
                      >
                        加载端口
                      </Button>
                      <Button
                        type="primary"
                        icon={<ExternalLink size={14} />}
                        loading={externalSaving}
                        onClick={() => void saveExternalPorts()}
                      >
                        保存
                      </Button>
                    </Space>
                    <Table
                      rowKey={(port) => `${port.protocol}-${port.servicePort}`}
                      dataSource={externalQuery.data ? externalPorts : []}
                      pagination={false}
                      columns={[
                        { title: '协议', dataIndex: 'protocol' },
                        { title: 'Service 端口', dataIndex: 'servicePort' },
                        {
                          title: '启用外部访问',
                          render: (_value, port) => (
                            <Switch
                              checked={port.enabled}
                              onChange={(enabled) =>
                                setExternalEdits((current) => ({
                                  ...current,
                                  [externalPortKey(port)]: { ...current[externalPortKey(port)], enabled },
                                }))
                              }
                            />
                          ),
                        },
                        {
                          title: '外部端口',
                          render: (_value, port) => (
                            <InputNumber
                              min={1}
                              max={65535}
                              value={port.externalPort}
                              disabled={!port.enabled}
                              onChange={(value) =>
                                setExternalEdits((current) => ({
                                  ...current,
                                  [externalPortKey(port)]: {
                                    ...current[externalPortKey(port)],
                                    externalPort: value === null ? undefined : Number(value),
                                  },
                                }))
                              }
                            />
                          ),
                        },
                      ]}
                      locale={{ emptyText: externalQuery.isLoading ? '正在加载…' : '暂无外部访问端口' }}
                    />
                  </>
                ) : null}
              </div>
            ),
          }))}
          onChange={(key) => {
            if (key === 'log' && !selectedPod && relatedPods[0]) {
              setSelectedPod(relatedPods[0].metadata.name)
              setSelectedContainer(podContainers(relatedPods[0])[0] || '')
            }
            goTab(key)
          }}
        />
      </section>
      <YamlEditorModal
        ctx={ctx}
        open={yamlOpen}
        title={`${name} · YAML`}
        value={yamlContent}
        readOnly={!config.canEdit}
        submitting={yamlSaving}
        onChange={setYamlContent}
        onCancel={() => setYamlOpen(false)}
        onSubmit={saveYaml}
      />
      {config.key === 'pods' ? (
        <Button
          className="mt-3"
          danger
          onClick={() => {
            const eviction = () =>
              resourceApi
                .evictPod(scope.cluster, scope.namespace, name, {
                  apiVersion: 'policy/v1',
                  kind: 'Eviction',
                  metadata: { name, namespace: scope.namespace },
                })
                .then(async () => {
                  void message.success('已提交驱逐请求')
                  await queryClient.invalidateQueries({ queryKey: ['resource-detail', config.key] })
                })
            Modal.confirm({
              title: '驱逐 Pod',
              content: `驱逐会终止 Pod ${name}，并由其控制器重建；确定继续吗？`,
              okText: '确认驱逐',
              okButtonProps: { danger: true },
              onOk: eviction,
            })
          }}
        >
          驱逐 Pod
        </Button>
      ) : null}
      {config.canEdit ? (
        <Button
          className="mt-3 ml-2"
          danger
          onClick={() =>
            Modal.confirm({
              title: '删除资源',
              content: `删除后无法恢复，确定删除 ${name} 吗？`,
              okText: '确认删除',
              okButtonProps: { danger: true },
              onOk: () => deleteMutation.mutateAsync(),
            })
          }
        >
          删除资源
        </Button>
      ) : null}
    </div>
  )
}

export function WorkloadDetailContribution({ ctx, params }: { ctx: Context; params: PageProps['params'] }) {
  const config = getResourceConfig(params.workload || '')
  if (!config) return <Alert type="error" showIcon message="未知资源类型" />
  const tab = config.tabs.find((item) => item === params.tab) || config.tabs[0]
  return <ResourceDetailPage ctx={ctx} config={config} name={params.instance || ''} activeTab={tab} />
}
