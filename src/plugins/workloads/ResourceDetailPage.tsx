import type { Context } from '@deepseek-ai/cordis'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Alert,
  Button,
  Collapse,
  Descriptions,
  Dropdown,
  InputNumber,
  Modal,
  Segmented,
  Space,
  Select,
  Switch,
  Table,
  Tabs,
  Tag,
  Typography,
  message,
} from 'antd'
import type { MenuProps, TableColumnsType } from 'antd'
import { ExternalLink, FileCode2, MoreHorizontal, Pencil, RefreshCw, RotateCcw, ScrollText, TerminalSquare } from 'lucide-react'
import { useEffect, useState } from 'react'
import { objectIdentity, podImpact, restartImpact, validateObjectEdit } from '@/domain/resource-actions'
import { DeleteImpact, ScaleDialog, TerminalDialog } from './ResourceActions'
import { resourceApi, type ExternalAccessPort } from '@/api/resource'
import { useResourceDefinition } from '@/api/resource-catalog'
import { getResourceConfig, type ResourceConfig } from '@/config/resources'
import { PageHeader } from '@/shell/components/PageHeader'
import { ErrorState, StatusBadge, toneTagColor } from '@/shell/components/feedback.tsx'
import { CodeBlock, Field, FieldGrid, Panel, PanelBody, Section } from '@/shell/components/primitives.tsx'
import { containerDetailPath } from '@/domain/container-route'
import { statusLabel } from '@/domain/status-label'
import { podContainerRows, podHasRestartLoop } from '@/domain/pod-containers'
import { filterPodsByRevision, revisionLabel, revisionRows } from '@/domain/deployment-revisions'
import {
  EVENT_REFRESH_INTERVALS,
  EVENT_TYPES,
  eventFieldSelector,
  eventInScope,
  eventRowKey,
  filterEventType,
  filterJobs,
  deleteJobMessage,
  JOB_STATES,
  type EventScope,
  type JobState,
} from '@/domain/event-scope'
import {
  configFacts,
  ingressFacts,
  replicaLabel,
  jobPhase,
  podsForService,
  pvcFacts,
  serviceFacts,
  workloadFacts,
  type Fact,
} from '@/domain/resource-facts'
import { DashboardPanels } from '../monitoring/DashboardPanels'
import { useScopeState } from '@/shell/scope-service'
import type { PageProps } from '@/shell/ui-service'
import type { KubeResource } from '@/types/api'
import { asText, formatDate } from '@/utils/format'
import { formatPodLogs, mergeNewerLogs, mergeOlderLogs, newerPodLogQuery, olderPodLogQuery, podLogQuery } from '@/utils/pod-log'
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
  protectedSecret,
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
  return podContainerRows(pod)
    .sort((a, b) => Number(b.kind === '业务') - Number(a.kind === '业务') || Number(b.state === 'Running') - Number(a.state === 'Running'))
    .map((row) => row.name)
}
function associatedPods(resource: KubeResource, config: ResourceConfig, pods: KubeResource[], replicaSets: KubeResource[]) {
  if (config.key === 'pods') return [resource]
  // A Service has no controller, so the ownerReference branch below would
  // always return an empty list. Its selector is what the Service means.
  if (config.key === 'services') return podsForService(resource, pods)
  const ownerUid = String(resource.metadata.uid || '')
  if (config.key === 'deployments' && ownerUid) {
    const sets = replicaSets.filter((item) => ownedBy(item, new Set([ownerUid])))
    const setUids = new Set(sets.map((item) => String(item.metadata.uid || '')).filter(Boolean))
    if (setUids.size) return pods.filter((item) => ownedBy(item, setUids))
  }
  if (ownerUid) return pods.filter((item) => ownedBy(item, new Set([ownerUid])))
  return pods
}

/** The facts panel a detail page shows, per kind. */
function factsFor(resource: KubeResource, key: string): Fact[] {
  if (key === 'services') return serviceFacts(resource)
  if (key === 'persistentvolumeclaims') return pvcFacts(resource)
  if (key === 'ingresses') return ingressFacts(resource)
  if (key === 'configmaps' || key === 'secrets') return configFacts(resource, key)
  return workloadFacts(resource, key)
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
    <Section title="容器" className="mt-4">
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
                  styles={{ root: { paddingInline: 0 } }}
                  onClick={() => void ctx.router.navigate(scopedPath(ctx, containerDetailPath(resource.metadata.name, String(row.name))))}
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
    </Section>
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
  const [logState, setLogState] = useState<{ key: string; lines: Array<{ timestamp: string; content: string }> }>({
    key: '',
    lines: [],
  })
  const [logBusy, setLogBusy] = useState(false)
  const [logFollow, setLogFollow] = useState(false)
  const [previousLogs, setPreviousLogs] = useState(false)
  const [externalEdits, setExternalEdits] = useState<Record<string, ExternalPortEdit>>({})
  const [externalSaving, setExternalSaving] = useState(false)
  // The event tab could show the resource's own events or its Pods', narrow to
  // one Pod, and filter to Warning; the rewrite sent one fixed selector.
  const [eventScope, setEventScope] = useState<EventScope>('resource')
  const [eventPod, setEventPod] = useState('')
  const [eventType, setEventType] = useState('')
  const [eventRefreshMs, setEventRefreshMs] = useState(0)
  // A CronJob that has produced two hundred tasks is a wall of rows; the
  // failures are the ones an operator is looking for.
  const [jobStateFilter, setJobStateFilter] = useState<JobState>('all')
  const [jobPods, setJobPods] = useState<KubeResource | null>(null)
  const [scaleOpen, setScaleOpen] = useState(false)
  const [modal, holder] = Modal.useModal()
  const [terminal, setTerminal] = useState<{ pod: KubeResource; preferred?: string }>()
  const [initialYaml, setInitialYaml] = useState('')
  const [reveal, setReveal] = useState<string[]>([])

  const context = resourceContext(scope, name)
  const ready = scopeReady(scope, config)
  // `canEdit` says the *kind* is editable; whether this session may write is a
  // scope permission. The Vue console consulted both; the React page only the
  // former, so a read-only user could write back through the YAML dialog and a
  // Job's YAML could never be edited at all.
  const writeAllowed = ready && !scope.loading && (ctx.scope.canWrite(config.key) || ctx.scope.canWrite(config.plural))
  const detailQuery = useQuery({
    queryKey: ['resource-detail', config.key, scope.cluster, scope.namespace, name],
    queryFn: () => resourceApi.get(effectiveConfig, context),
    enabled: ready,
  })
  const resource = detailQuery.data

  const relatedPodsQuery = useQuery({
    queryKey: ['resource-related-pods', config.key, scope.cluster, scope.namespace, name],
    queryFn: async () => {
      if (!resource) return { pods: [], replicaSets: [] as KubeResource[] }
      if (config.key === 'persistentvolumeclaims') {
        return { pods: (await resourceApi.pvcPods(scope.cluster, scope.namespace, name)).pods || [], replicaSets: [] as KubeResource[] }
      }
      if (config.key === 'pods') return { pods: [resource], replicaSets: [] as KubeResource[] }
      const pods =
        (await resourceApi.list(podDefinition, resourceContext(scope), { pageNum: 1, pageSize: 500 }, { silent: true })).items || []
      if (config.key === 'deployments') {
        const sets =
          (await resourceApi.list(replicaSetDefinition, resourceContext(scope), { pageNum: 1, pageSize: 500 }, { silent: true })).items ||
          []
        // The ReplicaSets come back with the Pods: a Deployment's revision
        // history is its ReplicaSets, and the Pods are attached to it.
        return { pods: associatedPods(resource, config, pods, sets), replicaSets: sets }
      }
      return { pods: associatedPods(resource, config, pods, []), replicaSets: [] as KubeResource[] }
    },
    enabled: ready && Boolean(resource),
  })
  const relatedPods = relatedPodsQuery.data?.pods || []
  const revisionCandidates =
    config.key === 'deployments' && resource ? revisionRows(resource, relatedPodsQuery.data?.replicaSets || [], relatedPods) : []
  const currentVersion = revisionCandidates.find((row) => row.state === 'current')?.revision ?? 'all'
  const [revisionFilter, setRevisionFilter] = useState<number | 'all'>('all')
  const shownPods = filterPodsByRevision(relatedPods, revisionCandidates, revisionFilter)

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

  // Logs follow in near-real time when the operator asks for it; the Vue panel
  // polled every three seconds and this one only refreshed on a click.
  useEffect(() => {
    if (!logFollow || !activePod?.metadata.name || !activeContainer) return
    const handle = setInterval(() => void logsQuery.refetch(), 3000)
    return () => clearInterval(handle)
  }, [logFollow, activePod?.metadata.name, activeContainer, logsQuery])

  // The loaded lines are the first page, plus whatever "加载更早/加载更新"
  // appended. The key names the query they belong to, so switching container
  // starts from that container's own tail without a resetting effect.
  const linesKey = `${activePod?.metadata.name || ''}:${activeContainer}:${previousLogs}`
  const seeded = logsQuery.data?.logs || []
  const lines = logState.lines.length && logState.key === linesKey ? logState.lines : seeded

  const loadOlder = async () => {
    const selection = logsQuery.data?.selection
    if (!selection || !activePod || !activeContainer) return
    setLogBusy(true)
    try {
      const older = await resourceApi.podLogs(
        scope.cluster,
        scope.namespace,
        activePod.metadata.name,
        olderPodLogQuery(activeContainer, selection, 500, previousLogs),
      )
      setLogState(() => ({ key: linesKey, lines: mergeOlderLogs(lines, older.logs || []) }))
    } catch (error) {
      void message.error(userFacingError(error))
    } finally {
      setLogBusy(false)
    }
  }

  const loadNewer = async () => {
    const selection = logsQuery.data?.selection
    if (!selection || !activePod || !activeContainer) return
    setLogBusy(true)
    try {
      const newer = await resourceApi.podLogs(
        scope.cluster,
        scope.namespace,
        activePod.metadata.name,
        newerPodLogQuery(activeContainer, selection, 500, previousLogs),
      )
      setLogState(() => ({ key: linesKey, lines: mergeNewerLogs(lines, newer.logs || []) }))
    } catch (error) {
      void message.error(userFacingError(error))
    } finally {
      setLogBusy(false)
    }
  }

  const jobPodsQuery = useQuery({
    queryKey: ['resource-job-pods', scope.cluster, scope.namespace, jobPods?.metadata.name, jobPods?.metadata.uid],
    queryFn: async () => {
      // Kubernetes rejects `involvedObject.name` as a Pod field selector, so
      // the old query failed with 400 and the dialog always opened empty. A
      // Job's Pods are found by the owner reference, which the client can
      // check exactly, so list the namespace's Pods and filter here.
      const response = await resourceApi.list(podDefinition, resourceContext(scope), { pageNum: 1, pageSize: 500 }, { silent: true })
      const ownerUid = String(jobPods?.metadata.uid || '')
      return (response.items || []).filter((pod) => ownedBy(pod, new Set([ownerUid])))
    },
    enabled: Boolean(jobPods),
  })
  const deleteJobMutation = useMutation({
    mutationFn: (job: KubeResource) => resourceApi.delete(jobDefinition, resourceContext(scope, job.metadata.name)),
    onSuccess: async (_result, job) => {
      void message.success(`任务 ${job.metadata.name} 已删除`)
      await queryClient.invalidateQueries({ queryKey: ['resource-related-jobs', config.key] })
    },
  })

  const eventSelector = eventFieldSelector({
    scope: eventScope,
    name,
    kind: resource?.kind || config.kind,
    pod: eventPod,
  })
  const eventsQuery = useQuery({
    queryKey: ['resource-events', scope.cluster, scope.namespace, name, resource?.kind, eventScope, eventPod],
    refetchInterval: eventRefreshMs || false,
    queryFn: async () => {
      const response = await resourceApi.list(
        eventDefinition,
        resourceContext(scope),
        {
          pageNum: 1,
          pageSize: 300,
          fieldSelector: eventSelector,
          sortName: 'lastTimestamp',
          sortOrder: 'desc',
          sortFunc: 'time',
        },
        { silent: true },
      )
      // The proxy may ignore the field selector, so the rows are filtered again
      // against the same scope the request asked for.
      const podNames = relatedPods.map((pod) => pod.metadata.name)
      return (response.items || [])
        .map((item) => item as EventResource)
        .filter((event) => eventInScope(event, { scope: eventScope, name, kind: resource?.kind || config.kind, pod: eventPod }, podNames))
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
    mutationFn: (content: string) =>
      resourceApi.replace(
        effectiveConfig,
        context,
        validateObjectEdit(fromYAML<KubeResource>(initialYaml), fromYAML<KubeResource>(content)),
      ),
    onError: (error) => void message.error(userFacingError(error)),
    onSuccess: async () => {
      void message.success('YAML 已保存并应用')
      setYamlOpen(false)
      await queryClient.invalidateQueries({ queryKey: ['resource-detail', config.key] })
    },
  })

  // Scaling and rolling a workload are the two actions the Vue header carried;
  // the rewrite moved them to the list page only, so a detail page could not do
  // either for the object it was showing.
  const scaleMutation = useMutation({
    mutationFn: (next: number) => resourceApi.patch(effectiveConfig, resourceContext(scope, name), { spec: { replicas: next } }, 'merge'),
    onSuccess: async () => {
      void message.success('副本数已调整')
      setScaleOpen(false)
      await queryClient.invalidateQueries({ queryKey: ['resource-detail', config.key] })
    },
  })
  const restartMutation = useMutation({
    mutationFn: () =>
      resourceApi.patch(
        effectiveConfig,
        resourceContext(scope, name),
        { spec: { template: { metadata: { annotations: { 'kubectl.kubernetes.io/restartedAt': new Date().toISOString() } } } } },
        'merge',
      ),
    onSuccess: async () => {
      void message.success('已触发重建')
      await queryClient.invalidateQueries({ queryKey: ['resource-detail', config.key] })
    },
  })

  const deleteMutation = useMutation({
    mutationFn: () => resourceApi.delete(effectiveConfig, context),
    onSuccess: async () => {
      void message.success('资源已删除')
      await ctx.router.navigate(scopedPath(ctx, `/control/${config.key}/list`))
    },
    onError: (error) => void message.error(userFacingError(error)),
  })
  const protectedResource = Boolean(resource && protectedSecret(resource))
  const confirmEvict = () => {
    modal.confirm({
      title: '驱逐 Pod',
      content: resource && objectIdentity(scope.cluster, scope.namespace, config.kind, resource) + '。' + podImpact(resource, true),
      okText: '确认驱逐',
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await resourceApi.evictPod(scope.cluster, scope.namespace, name, {
            apiVersion: 'policy/v1',
            kind: 'Eviction',
            metadata: { name, namespace: scope.namespace },
          })
          void message.success('已提交驱逐请求')
          await queryClient.invalidateQueries({ queryKey: ['resource-detail', config.key] })
        } catch (error) {
          void message.error(userFacingError(error))
        }
      },
    })
  }
  const confirmDelete = () => {
    if (protectedResource || !resource) return
    modal.confirm({
      title: '删除资源',
      content: (
        <>
          <DeleteImpact item={resource} cluster={scope.cluster} namespace={scope.namespace} kind={config.kind} />
          删除后无法恢复，确定继续吗？
        </>
      ),
      okText: '确认删除',
      okButtonProps: { danger: true },
      onOk: () => deleteMutation.mutateAsync(),
    })
  }
  const moreActions: MenuProps['items'] = [
    ...(config.key === 'pods' && writeAllowed ? [{ key: 'evict', danger: true, label: '驱逐 Pod', onClick: confirmEvict }] : []),
    ...(writeAllowed
      ? [
          {
            key: 'delete',
            danger: true,
            label: '删除资源',
            disabled: protectedResource,
            title: protectedResource ? '默认镜像拉取凭据不可在此删除' : undefined,
            onClick: confirmDelete,
          },
        ]
      : []),
  ]
  const yamlReadOnly = config.key === 'pods' || !writeAllowed
  const yamlReadOnlyReason =
    config.key === 'pods'
      ? 'Pod 由控制器管理，不支持在此直接修改 YAML。'
      : !writeAllowed
        ? '当前账号没有修改该资源的权限，仅可查看。'
        : undefined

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
    // The input caps at 65535, but a value typed into the field and never
    // blurred still reaches this path; the bound has to be checked here too.
    if (
      externalPorts.some(
        (port) =>
          port.enabled && (!Number.isInteger(port.externalPort) || Number(port.externalPort) < 1 || Number(port.externalPort) > 65535),
      )
    ) {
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
    setInitialYaml(toYAML(resource))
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
    saveYamlMutation.mutate(yamlContent, { onSettled: () => setYamlSaving(false) })
  }

  const openTerminal = (pod: KubeResource, container = '') => {
    const containerName = container || podContainers(pod)[0]
    if (podContainers(pod).length > 1) {
      setTerminal({ pod, preferred: container })
      return
    }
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

  const status = !resource
    ? '—'
    : config.key === 'jobs'
      ? statusLabel(jobPhase(resource))
      : ['deployments', 'statefulsets', 'daemonsets'].includes(config.key)
        ? replicaLabel(resource, config.key === 'daemonsets')
        : config.key === 'cronjobs'
          ? resource.spec?.suspend
            ? '已暂停'
            : '正在调度'
          : resource.status?.phase
            ? statusLabel(String(resource.status.phase))
            : '不适用'
  const podColumns: TableColumnsType<KubeResource> = [
    {
      title: 'Pod 名称',
      dataIndex: ['metadata', 'name'],
      render: (podName: string) => (
        <Button
          type="link"
          styles={{ root: { paddingInline: 0 } }}
          onClick={() => void ctx.router.navigate(scopedPath(ctx, `/control/pods/${encodeURIComponent(podName)}/info`))}
        >
          {podName}
        </Button>
      ),
    },
    {
      title: '状态',
      render: (_value, pod) => (
        <StatusBadge status={asText(record(pod.status).phase)}>{statusLabel(asText(record(pod.status).phase))}</StatusBadge>
      ),
    },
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
              if (config.key === 'persistentvolumeclaims') {
                void ctx.router.navigate(scopedPath(ctx, `/control/pods/${encodeURIComponent(pod.metadata.name)}/log`))
                return
              }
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
      {holder}
      <PageHeader
        breadcrumbs={['资源控制台', config.title, name]}
        title={name}
        description={`${config.shortTitle} · ${scope.cluster} / ${scope.namespace}`}
        actions={
          <>
            <Button onClick={() => void ctx.router.navigate(scopedPath(ctx, `/control/${config.key}/list`))}>返回列表</Button>
            <Button icon={<FileCode2 size={14} />} title={yamlReadOnly ? '查看 YAML' : '查看 / 编辑 YAML'} onClick={openYaml}>
              YAML
            </Button>
            {config.canEdit && writeAllowed ? (
              <Button
                icon={<Pencil size={14} />}
                onClick={() => void ctx.router.navigate(scopedPath(ctx, `/control/${config.key}/${encodeURIComponent(name)}/edit`))}
              >
                设置
              </Button>
            ) : null}
            {['deployments', 'statefulsets', 'replicasets'].includes(config.key) && writeAllowed && resource ? (
              <Button
                icon={<RefreshCw size={14} />}
                onClick={() => {
                  setScaleOpen(true)
                }}
              >
                调整副本数
              </Button>
            ) : null}
            {['deployments', 'statefulsets', 'daemonsets'].includes(config.key) && writeAllowed ? (
              <Button
                icon={<RotateCcw size={14} />}
                loading={restartMutation.isPending}
                onClick={() =>
                  modal.confirm({
                    title: '重启工作负载',
                    content:
                      resource && objectIdentity(scope.cluster, scope.namespace, config.kind, resource) + '。' + restartImpact(resource),
                    okText: '确认重建',
                    onOk: () => restartMutation.mutateAsync(),
                  })
                }
              >
                重启工作负载
              </Button>
            ) : null}
            {config.key === 'pods' && ctx.actions.has('shell') && resource ? (
              <Button type="primary" icon={<TerminalSquare size={14} />} onClick={() => openTerminal(resource)}>
                打开终端
              </Button>
            ) : null}
            {moreActions?.length ? (
              <Dropdown menu={{ items: moreActions }} trigger={['click']} placement="bottomRight">
                <Button icon={<MoreHorizontal size={14} />}>更多</Button>
              </Dropdown>
            ) : null}
          </>
        }
      />
      {!ready ? <Alert className="mb-4" type="warning" showIcon message="请先选择集群和空间" /> : null}
      {detailQuery.isError ? (
        <ErrorState title="资源刷新失败，页面保留上次成功加载的数据。" description={userFacingError(detailQuery.error)} className="mb-4" />
      ) : null}
      <Panel>
        <Tabs
          className="resource-detail-tabs"
          activeKey={config.tabs.includes(activeTab) ? activeTab : config.tabs[0]}
          items={config.tabs.map((tab) => ({
            key: tab,
            label: TAB_LABELS[tab],
            children: (
              <PanelBody>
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
                        { key: 'uid', label: 'UID', children: resource?.metadata.uid || '—' },
                        { key: 'version', label: 'Resource Version', children: resource?.metadata.resourceVersion || '—' },
                        { key: 'created', label: '创建时间', children: formatDate(resource?.metadata.creationTimestamp, true) },
                        { key: 'status', label: '状态', children: status || '—' },
                      ]}
                    />
                    {/* Per-kind facts the Vue detail page showed and this one
                        dropped: replica readiness, update strategy, selector,
                        job activity, CronJob schedule, Pod QoS, Service type,
                        PVC binding, config key counts, Ingress class. */}
                    {resource && factsFor(resource, config.key).length ? (
                      <Section title="资源概览" className="mt-4">
                        <FieldGrid>
                          {factsFor(resource, config.key).map((fact) => (
                            <Field key={fact.key} label={fact.label}>
                              <Typography.Text className="font-mono">{fact.value}</Typography.Text>
                            </Field>
                          ))}
                        </FieldGrid>
                      </Section>
                    ) : null}
                    {(['labels', 'annotations'] as const).map((group) => (
                      <Section key={group} title={group === 'labels' ? '标签' : '注解'} className="mt-4">
                        <Space wrap>
                          {Object.entries(resource?.metadata[group] || {}).map(([key, value]) => (
                            <Typography.Text key={key} copyable className="[overflow-wrap:anywhere]">
                              {key}={value}
                            </Typography.Text>
                          ))}
                          {Object.keys(resource?.metadata[group] || {}).length === 0 ? '暂无记录' : null}
                        </Space>
                      </Section>
                    ))}
                    {resource?.data ? (
                      <Section title="数据" className="mt-4">
                        <Table
                          size="small"
                          pagination={false}
                          rowKey={(row) => row.key}
                          dataSource={Object.entries(resource.data).map(([key, value]) => ({ key, value }))}
                          columns={[
                            { title: '键', dataIndex: 'key' },
                            {
                              title: '值',
                              dataIndex: 'value',
                              render: (value: string, row) =>
                                config.key === 'secrets' ? (
                                  <>
                                    <Button
                                      type="link"
                                      onClick={() =>
                                        setReveal((keys) =>
                                          keys.includes(row.key) ? keys.filter((key) => key !== row.key) : [...keys, row.key],
                                        )
                                      }
                                    >
                                      {reveal.includes(row.key) ? '隐藏' : '显示编码值'}
                                    </Button>
                                    {reveal.includes(row.key) ? <CodeBlock>{value}</CodeBlock> : null}
                                  </>
                                ) : (
                                  <CodeBlock>{value}</CodeBlock>
                                ),
                            },
                          ]}
                          locale={{ emptyText: '暂无数据项' }}
                        />
                      </Section>
                    ) : null}
                    <Collapse
                      size="small"
                      className="mt-4"
                      items={[
                        {
                          key: 'raw',
                          label: 'Spec 与 Status（YAML）',
                          children: <CodeBlock>{toYAML({ spec: resource?.spec, status: resource?.status })}</CodeBlock>,
                        },
                      ]}
                    />
                    {config.key === 'pods' && resource ? (
                      <Section
                        title="容器"
                        // A container that is restarting without becoming ready is
                        // the first thing to read, so the section says so.
                        description={podHasRestartLoop(resource) ? '有容器在重启且未就绪，先看它的状态与重启次数。' : undefined}
                      >
                        <Table
                          size="small"
                          pagination={false}
                          rowKey={(row) => `${row.kind}-${row.name}`}
                          dataSource={podContainerRows(resource)}
                          columns={[
                            {
                              title: '名称',
                              render: (_value, row) => (
                                <Button
                                  type="link"
                                  styles={{ root: { paddingInline: 0 } }}
                                  onClick={() =>
                                    void ctx.router.navigate(scopedPath(ctx, containerDetailPath(resource.metadata.name, row.name)))
                                  }
                                >
                                  {row.name}
                                </Button>
                              ),
                            },
                            {
                              title: '类型',
                              width: 80,
                              render: (_value, row) => <Tag color={toneTagColor(row.kind === 'Init' ? 'warning' : 'info')}>{row.kind}</Tag>,
                            },
                            {
                              title: '状态',
                              render: (_value, row) => <StatusBadge status={row.state}>{statusLabel(row.state)}</StatusBadge>,
                            },
                            { title: '就绪', width: 70, render: (_value, row) => (row.ready ? '是' : '否') },
                            {
                              title: '重启次数',
                              width: 96,
                              // A restart count is the first thing to read in a
                              // CrashLoopBackOff; zero restarts means it has not
                              // been restarting, which is worth showing as such.
                              render: (_value, row) => (
                                <Typography.Text type={row.restarts > 0 ? 'danger' : undefined}>{row.restarts}</Typography.Text>
                              ),
                            },
                            { title: 'CPU 请求 / 限制', render: (_value, row) => `${row.cpuRequest} / ${row.cpuLimit}` },
                            { title: '内存请求 / 限制', render: (_value, row) => `${row.memoryRequest} / ${row.memoryLimit}` },
                            { title: '镜像', render: (_value, row) => row.image, ellipsis: true },
                          ]}
                        />
                      </Section>
                    ) : resource ? (
                      <ContainerLinks ctx={ctx} config={config} resource={resource} containers={containerRows(resource)} />
                    ) : null}
                    {config.key === 'services' ? (
                      <Section title="Endpoints 与关联 Pods" className="mt-4">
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
                      </Section>
                    ) : null}
                    {config.key === 'persistentvolumeclaims' ? (
                      <Section title="使用此 PVC 的 Pods" className="mt-4">
                        <Table
                          size="small"
                          pagination={false}
                          rowKey={(pod) => pod.metadata.name}
                          dataSource={relatedPods}
                          columns={podColumns.slice(0, 4)}
                        />
                      </Section>
                    ) : null}
                  </>
                ) : null}
                {tab === 'pod' ? (
                  <>
                    {revisionCandidates.length ? (
                      <div className="mb-3 flex flex-wrap items-center gap-2">
                        <Typography.Text type="secondary">版本</Typography.Text>
                        <Select
                          className="min-w-[180px]"
                          value={revisionFilter}
                          options={[
                            { value: 'all' as const, label: `全部版本（${relatedPods.length} 个 Pod）` },
                            ...revisionCandidates.map((row) => ({
                              value: row.revision,
                              label: `${revisionLabel(row)}（${row.pods.length} 个 Pod · 期望 ${row.desired ?? 0} / 可用 ${row.available ?? 0}）`,
                            })),
                          ]}
                          onChange={(value) => setRevisionFilter(value as number | 'all')}
                        />
                        {currentVersion !== 'all' ? (
                          <Button size="small" onClick={() => setRevisionFilter(currentVersion)}>
                            只看当前版本 r{currentVersion}
                          </Button>
                        ) : null}
                      </div>
                    ) : null}
                    <Table<KubeResource>
                      loading={relatedPodsQuery.isLoading}
                      rowKey={(pod) => pod.metadata.uid || pod.metadata.name}
                      dataSource={shownPods}
                      columns={podColumns}
                      pagination={{ pageSize: 20, hideOnSinglePage: true }}
                      locale={{ emptyText: revisionFilter === 'all' ? '暂无关联 Pods' : '该版本没有存活的 Pod' }}
                    />
                  </>
                ) : null}
                {tab === 'jobs' ? (
                  <>
                    <div className="mb-3 flex flex-wrap items-center gap-2">
                      <Select
                        className="w-[150px]"
                        value={jobStateFilter}
                        options={JOB_STATES.map((entry) => ({ value: entry.value, label: entry.label }))}
                        onChange={(value) => setJobStateFilter(value as JobState)}
                      />
                      <Typography.Text type="secondary">
                        共 {filterJobs(jobsQuery.data || [], jobStateFilter, (job) => jobPhase(job)).length} 个任务
                      </Typography.Text>
                    </div>
                    <Table
                      loading={jobsQuery.isLoading}
                      rowKey={(job) => job.metadata.uid || job.metadata.name}
                      dataSource={filterJobs(jobsQuery.data || [], jobStateFilter, (job) => jobPhase(job))}
                      columns={[
                        { title: '任务名称', render: (_value, job) => job.metadata.name },
                        {
                          title: '完成 / 目标',
                          render: (_value, job) => `${asText(record(job.status).succeeded)} / ${asText(record(job.spec).completions)}`,
                        },
                        {
                          title: '状态',
                          render: (_value, job) => <StatusBadge status={jobPhase(job)}>{statusLabel(jobPhase(job))}</StatusBadge>,
                        },
                        { title: '创建时间', render: (_value, job) => formatDate(job.metadata.creationTimestamp) },
                        {
                          title: '操作',
                          align: 'right',
                          width: 160,
                          render: (_value, job) => (
                            <Space size={2}>
                              <Button type="link" size="small" onClick={() => setJobPods(job)}>
                                Pods
                              </Button>
                              {writeAllowed ? (
                                <Button
                                  type="link"
                                  size="small"
                                  danger
                                  onClick={() =>
                                    modal.confirm({
                                      title: '删除任务',
                                      content: deleteJobMessage(job.metadata.name),
                                      okText: '确认删除',
                                      okButtonProps: { danger: true },
                                      onOk: () => deleteJobMutation.mutateAsync(job),
                                    })
                                  }
                                >
                                  删除
                                </Button>
                              ) : null}
                            </Space>
                          ),
                        },
                      ]}
                      pagination={false}
                      locale={{ emptyText: '暂无关联任务' }}
                    />
                  </>
                ) : null}
                {tab === 'event' ? (
                  <>
                    <div className="mb-3 flex flex-wrap items-center gap-2">
                      <Segmented
                        value={eventScope}
                        options={[
                          { value: 'resource', label: '当前资源' },
                          { value: 'pods', label: `关联 Pod（${relatedPods.length}）` },
                        ]}
                        onChange={(value) => {
                          setEventScope(value as EventScope)
                          setEventPod('')
                        }}
                      />
                      {eventScope === 'pods' ? (
                        <Select
                          className="min-w-[200px]"
                          allowClear
                          value={eventPod || undefined}
                          placeholder="全部关联 Pod"
                          options={relatedPods.map((pod) => ({ value: pod.metadata.name, label: pod.metadata.name }))}
                          onChange={(value) => setEventPod(value || '')}
                        />
                      ) : null}
                      <Select
                        className="w-[140px]"
                        value={eventType}
                        options={EVENT_TYPES.map((entry) => ({ value: entry.value, label: entry.label }))}
                        onChange={setEventType}
                      />
                      <Select
                        className="w-[130px]"
                        value={eventRefreshMs}
                        options={EVENT_REFRESH_INTERVALS.map((entry) => ({ value: entry.value, label: entry.label }))}
                        onChange={setEventRefreshMs}
                      />
                    </div>
                    <Table<EventResource>
                      loading={eventsQuery.isLoading}
                      rowKey={(event) => eventRowKey(event)}

                      pagination={{ pageSize: 20, hideOnSinglePage: true }}
                      columns={[
                        {
                          title: '时间',
                          render: (_value, event) => formatDate(event.lastTimestamp || event.metadata.creationTimestamp, true),
                        },
                        {
                          title: '类型',
                          render: (_value, event) => (
                            <StatusBadge tone={event.type === 'Warning' ? 'danger' : 'info'}>{event.type || 'Normal'}</StatusBadge>
                          ),
                        },
                        { title: '原因', dataIndex: 'reason' },
                        { title: '消息', dataIndex: 'message', ellipsis: true },
                        { title: '次数', dataIndex: 'count', width: 80 },
                      ]}
                      locale={{ emptyText: '暂无事件' }}
                      dataSource={filterEventType(eventRows, eventType)}
                    />
                  </>
                ) : null}
                {tab === 'condition' ? (
                  <Table<Record<string, any>>
                    rowKey={(condition) => `${condition.type}-${condition.lastTransitionTime}`}
                    dataSource={conditions}
                    pagination={false}
                    columns={[
                      { title: '类型', dataIndex: 'type' },
                      {
                        title: '状态',
                        dataIndex: 'status',
                        render: (value) => <StatusBadge status={String(value)}>{statusLabel(value)}</StatusBadge>,
                      },
                      { title: '原因', dataIndex: 'reason' },
                      { title: '消息', dataIndex: 'message', ellipsis: true },
                      { title: '更新时间', dataIndex: 'lastTransitionTime', render: (value) => formatDate(String(value), true) },
                    ]}
                    locale={{ emptyText: '暂无 Condition' }}
                  />
                ) : null}
                {tab === 'monitor' ? (
                  // The Vue detail page opened a monitoring tab for every kind
                  // that declares one. The rewrite kept the tab and rendered
                  // nothing, which reads as "monitoring is broken".
                  <DashboardPanels
                    contextKind={config.key === 'pods' ? 'pod' : 'workload'}
                    cluster={scope.cluster}
                    namespace={scope.namespace}
                    workload={config.key}
                    rangeMinutes={60}
                    refreshMs={0}
                    contextValues={{
                      tenant: scope.tenant,
                      project: scope.project,
                      cluster: scope.cluster,
                      namespace: scope.namespace,
                      instance: resource?.metadata.name || name,
                      workload: config.key,
                      node: '',
                    }}
                  />
                ) : null}
                {tab === 'log' ? (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-3 py-3.5">
                      <div className="flex min-w-0 flex-wrap items-center gap-2.5">
                        <Typography.Text strong>Pod</Typography.Text>
                        <div className="w-[min(320px,48vw)]">
                          <Select
                            value={activePod?.metadata.name || ''}
                            options={relatedPods.map((pod) => ({ label: pod.metadata.name, value: pod.metadata.name }))}
                            onChange={(value) => {
                              setSelectedPod(value)
                              const pod = relatedPods.find((item) => item.metadata.name === value)
                              setSelectedContainer(pod ? podContainers(pod)[0] || '' : '')
                            }}
                            placeholder="输入 Pod 名称"
                          />
                        </div>
                        <Typography.Text strong>容器</Typography.Text>
                        <div className="w-[min(320px,48vw)]">
                          <Select
                            value={activeContainer}
                            options={activeContainers.map((container) => ({ label: container, value: container }))}
                            onChange={(value) => setSelectedContainer(value)}
                            placeholder="输入容器名称"
                          />
                        </div>
                      </div>
                      <div className="flex min-w-0 flex-wrap items-center gap-2.5">
                        <Space wrap>
                          <Typography.Text type="secondary">上一实例</Typography.Text>
                          <Switch checked={previousLogs} onChange={setPreviousLogs} />
                          <Typography.Text type="secondary">自动跟随</Typography.Text>
                          <Switch checked={logFollow} onChange={setLogFollow} />
                          <Button loading={logBusy} onClick={() => void loadOlder()}>
                            加载更早
                          </Button>
                          <Button loading={logBusy} onClick={() => void loadNewer()}>
                            加载更新
                          </Button>
                          <Button
                            icon={<TerminalSquare size={14} />}
                            disabled={!ctx.actions.has('shell') || !activePod || !activeContainer}
                            onClick={() => {
                              if (!activePod) return
                              void ctx.actions.invoke('shell', {
                                cluster: scope.cluster,
                                namespace: scope.namespace,
                                pod: activePod.metadata.name,
                                container: activeContainer,
                              })
                            }}
                          >
                            容器终端
                          </Button>
                          <Button icon={<RefreshCw size={14} />} loading={logsQuery.isFetching} onClick={() => void logsQuery.refetch()}>
                            刷新
                          </Button>
                        </Space>
                      </div>
                    </div>
                    {logsQuery.isError ? (
                      <div className="mb-3">
                        <ErrorState title="日志加载失败" description={userFacingError(logsQuery.error)} />
                      </div>
                    ) : null}
                    <Typography.Text type="secondary" className="mb-2 block">
                      已加载 {lines.length} 行{logsQuery.data?.info?.truncated ? '（后端日志已被截断）' : ''}
                    </Typography.Text>
                    <CodeBlock>
                      {lines.length
                        ? lines.map((line) => (line.timestamp ? `${line.timestamp} ${line.content}` : line.content)).join('\n')
                        : logsQuery.data
                          ? formatPodLogs(logsQuery.data, true)
                          : '暂无日志'}
                    </CodeBlock>
                  </>
                ) : null}
                {tab === 'extrnal' ? (
                  <>
                    <Typography.Paragraph type="secondary">
                      为 Service 端口映射外部访问端口。未启用外部访问的端口会移除已有映射。
                    </Typography.Paragraph>
                    {externalQuery.isError ? (
                      <div className="mb-3">
                        <ErrorState title="外部访问读取失败" description={userFacingError(externalQuery.error)} />
                      </div>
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
              </PanelBody>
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
      </Panel>
      {scaleOpen && resource ? (
        <ScaleDialog
          item={resource}
          kind={config.kind}
          cluster={scope.cluster}
          namespace={scope.namespace}
          saving={scaleMutation.isPending}
          onClose={() => setScaleOpen(false)}
          onSubmit={(n) => scaleMutation.mutate(n)}
        />
      ) : null}
      {terminal ? (
        <TerminalDialog
          item={terminal.pod}
          preferred={terminal.preferred}
          cluster={scope.cluster}
          namespace={scope.namespace}
          onClose={() => setTerminal(undefined)}
          onConnect={(container) =>
            void ctx.actions.invoke('shell', {
              cluster: scope.cluster,
              namespace: scope.namespace,
              pod: terminal.pod.metadata.name,
              container,
            })
          }
        />
      ) : null}
      <Modal
        open={Boolean(jobPods)}
        title={`任务 ${jobPods?.metadata.name || ''} 的 Pods`}
        footer={null}
        width="min(820px, 96vw)"
        onCancel={() => setJobPods(null)}
      >
        <Table<KubeResource>
          size="small"
          rowKey={(pod) => pod.metadata.uid || pod.metadata.name}
          loading={jobPodsQuery.isLoading}
          dataSource={jobPodsQuery.data || []}
          pagination={false}
          columns={[
            {
              title: 'Pod 名称',
              render: (_value, pod) => (
                <Button
                  type="link"
                  styles={{ root: { paddingInline: 0 } }}
                  onClick={() => {
                    setJobPods(null)
                    void ctx.router.navigate(scopedPath(ctx, `/control/pods/${encodeURIComponent(pod.metadata.name)}/info`))
                  }}
                >
                  {pod.metadata.name}
                </Button>
              ),
            },
            {
              title: '状态',
              render: (_value, pod) => (
                <StatusBadge status={asText(record(pod.status).phase)}>{statusLabel(asText(record(pod.status).phase))}</StatusBadge>
              ),
            },
            { title: '节点', render: (_value, pod) => asText(record(pod.spec).nodeName) },
            { title: '创建时间', render: (_value, pod) => formatDate(pod.metadata.creationTimestamp) },
          ]}
          locale={{ emptyText: '该任务还没有 Pod' }}
        />
      </Modal>

      <YamlEditorModal
        ctx={ctx}
        open={yamlOpen}
        title={`${name} · YAML`}
        initialValue={initialYaml}
        value={yamlContent}
        readOnly={yamlReadOnly}
        readOnlyReason={yamlReadOnlyReason}
        submitting={yamlSaving}
        onChange={setYamlContent}
        onCancel={() => setYamlOpen(false)}
        onSubmit={saveYaml}
      />
    </div>
  )
}

export function WorkloadDetailContribution({ ctx, params }: { ctx: Context; params: PageProps['params'] }) {
  const scope = useScopeState()
  const config = getResourceConfig(params.workload || '')
  if (!config) return <ErrorState title="未知资源类型" />
  const tab = config.tabs.find((item) => item === params.tab) || config.tabs[0]
  return (
    <ResourceDetailPage
      key={[scope.cluster, scope.namespace, config.key, params.instance].join('/')}
      ctx={ctx}
      config={config}
      name={params.instance || ''}
      activeTab={tab}
    />
  )
}
