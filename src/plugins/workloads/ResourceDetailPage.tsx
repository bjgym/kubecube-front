import { msg, useMessage } from '@/shell/i18n/messages'
import { logSearchHref } from '@/domain/log-query'
import {
  appendLogPage,
  logRequest,
  conditionHelp,
  externalPortError,
  externalPortKey,
  planExternalPorts,
  type PortEdit,
  type LogWindow,
} from '@/domain/resource-detail'
import { readResourcePages } from '@/domain/resource-pages'
import { ingressMappings } from '@/domain/ingress'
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
import { useState, useEffect, useRef } from 'react'
import { objectIdentity, podImpact, restartImpact, validateObjectEdit } from '@/domain/resource-actions'
import { DeleteImpact, ScaleDialog, TerminalDialog } from './ResourceActions'
import { resourceApi } from '@/api/resource'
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
import { useCompactLayout } from '@/shell/use-media-query'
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
  protectedSecret,
} from '../shared'

const TAB_LABELS: Record<ResourceConfig['tabs'][number], string> = {
  get info() {
    return msg('概览')
  },
  get pod() {
    return msg('关联 Pods')
  },
  get monitor() {
    return msg('监控')
  },
  get jobs() {
    return msg('任务')
  },
  get event() {
    return msg('事件')
  },
  get condition() {
    return msg('状态条件')
  },
  get log() {
    return msg('容器日志')
  },
  get extrnal() {
    return msg('外部访问')
  },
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
  ready: boolean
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
  return []
}

/** The facts panel a detail page shows, per kind. */
function factsFor(resource: KubeResource, key: string): Fact[] {
  if (key === 'services') return serviceFacts(resource)
  if (key === 'persistentvolumeclaims') return pvcFacts(resource)
  if (key === 'ingresses') return ingressFacts(resource)
  if (key === 'configmaps' || key === 'secrets') return configFacts(resource, key)
  return workloadFacts(resource, key)
}

function TemplateContainers({ containers }: { containers: ReturnType<typeof containerRows> }) {
  const msg = useMessage()

  const compact = useCompactLayout(600)
  if (!containers.length) return null
  const cpu = (row: Record<string, unknown>) =>
    `${asText(record(record(row.resources).requests).cpu)} / ${asText(record(record(row.resources).limits).cpu)}`
  const ports = (row: Record<string, unknown>) =>
    (Array.isArray(row.ports) ? row.ports : []).map((port) => `${port.containerPort}/${port.protocol || 'TCP'}`).join(', ') || '—'
  return (
    <Section title={msg('容器')} className="mt-4">
      <Table
        size="small"
        pagination={false}
        rowKey={(row) => String(row.name)}
        dataSource={containers}
        columns={[
          {
            title: msg('名称'),
            dataIndex: 'name',
            render: (name, row) =>
              compact ? (
                <div className="grid gap-1 [overflow-wrap:anywhere]">
                  <strong>{String(name)}</strong>
                  <span>{asText(row.image)}</span>
                  <span className="text-xs text-ink-weak">
                    {msg('CPU 请求 / 限制')} {cpu(row)}
                  </span>
                  <span className="text-xs text-ink-weak">
                    {msg('端口')} {ports(row)}
                  </span>
                </div>
              ) : (
                String(name)
              ),
          },
          { title: msg('镜像'), dataIndex: 'image', ellipsis: true, hidden: compact },
          {
            title: msg('资源'),
            hidden: compact,
            render: (_value, row) => `${cpu(row)} CPU`,
          },
          {
            title: msg('端口'),
            hidden: compact,
            render: (_value, row) => ports(row),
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
  const msg = useMessage()

  const scope = useScopeState()
  const compactContainers = useCompactLayout(940)
  // Reads and writes here speak the version the scope's own cluster serves.
  const clusterInfo = scope.clusters.find((c) => c.clusterName === scope.cluster)
  const effectiveConfig = useResourceDefinition(config, clusterInfo)
  const queryClient = useQueryClient()
  const [yamlOpen, setYamlOpen] = useState(false)
  const [yamlContent, setYamlContent] = useState('')
  const [yamlSaving, setYamlSaving] = useState(false)
  const [selectedPod, setSelectedPod] = useState('')
  const [selectedContainer, setSelectedContainer] = useState('')
  const [rangeMinutes, setRangeMinutes] = useState(60)
  const [monitorRefresh, setMonitorRefresh] = useState(0)
  const [eventNear, setEventNear] = useState('')
  const logBox = useRef<HTMLDivElement>(null)
  const [logBusy, setLogBusy] = useState(false)
  const [logFollow, setLogFollow] = useState(false)
  const [previousLogs, setPreviousLogs] = useState(false)
  const [externalEdits, setExternalEdits] = useState<Record<string, PortEdit>>({})
  const [externalError, setExternalError] = useState('')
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
    queryKey: [
      'resource-related-pods',
      config.key,
      scope.cluster,
      scope.namespace,
      name,
      resource?.metadata.uid,
      resource?.metadata.resourceVersion,
    ],
    queryFn: async ({ signal }) => {
      if (!resource) return { pods: [], replicaSets: [] as KubeResource[] }
      if (config.key === 'persistentvolumeclaims') {
        return { pods: (await resourceApi.pvcPods(scope.cluster, scope.namespace, name)).pods || [], replicaSets: [] as KubeResource[] }
      }
      if (config.key === 'pods') return { pods: [resource], replicaSets: [] as KubeResource[] }
      const pods = await readResourcePages(podDefinition, resourceContext(scope), signal)
      if (config.key === 'deployments') {
        const sets = await readResourcePages(replicaSetDefinition, resourceContext(scope), signal)
        // The ReplicaSets come back with the Pods: a Deployment's revision
        // history is its ReplicaSets, and the Pods are attached to it.
        return { pods: associatedPods(resource, config, pods, sets), replicaSets: sets }
      }
      return { pods: associatedPods(resource, config, pods, []), replicaSets: [] as KubeResource[] }
    },
    enabled:
      ready &&
      Boolean(resource) &&
      (config.tabs.includes('pod') || config.tabs.includes('log') || config.key === 'services' || eventScope === 'pods'),
  })
  const relatedPods = relatedPodsQuery.data?.pods || []
  const relatedProblem = relatedPodsQuery.isError ? (
    <ErrorState
      title={msg('关联 Pod 读取失败，无法确认匹配范围')}
      description={userFacingError(relatedPodsQuery.error)}
      onRetry={() => void relatedPodsQuery.refetch()}
    />
  ) : null
  const relatedStatus = (
    <>
      {relatedProblem}
      <Space wrap>
        <span>
          {scope.namespace} ·{' '}
          {relatedPodsQuery.isLoading
            ? msg('正在读取全部分页…')
            : relatedPodsQuery.isError
              ? msg('关联范围未知')
              : msg('共') + ' ' + relatedPods.length + (' ' + msg('个关联 Pod'))}
        </span>
        <Button size="small" loading={relatedPodsQuery.isFetching} onClick={() => void relatedPodsQuery.refetch()}>
          {msg('刷新关联 Pod')}
        </Button>
      </Space>
    </>
  )
  const revisionCandidates =
    config.key === 'deployments' && resource ? revisionRows(resource, relatedPodsQuery.data?.replicaSets || [], relatedPods) : []
  const currentVersion = revisionCandidates.find((row) => row.state === 'current')?.revision ?? 'all'
  const [revisionFilter, setRevisionFilter] = useState<number | 'all'>('all')
  const shownPods = filterPodsByRevision(relatedPods, revisionCandidates, revisionFilter)

  const jobsQuery = useQuery({
    queryKey: ['resource-related-jobs', scope.cluster, scope.namespace, name, resource?.metadata.uid],
    queryFn: async ({ signal }) => {
      const ownerUid = String(resource?.metadata.uid || '')
      if (!ownerUid) return []
      const jobs = await readResourcePages(jobDefinition, resourceContext(scope), signal)
      return jobs.filter((job) => ownedBy(job, new Set([ownerUid])))
    },
    enabled: ready && Boolean(resource) && config.key === 'cronjobs',
  })

  const activePod = relatedPods.find((pod) => pod.metadata.name === selectedPod) || relatedPods[0]
  const activeContainers = activePod ? podContainers(activePod) : []
  const activeContainer = activeContainers.includes(selectedContainer) ? selectedContainer : activeContainers[0] || ''

  const selectedStatus = activePod && podContainerRows(activePod).find((row) => row.name === activeContainer)
  const canPrevious = Boolean(selectedStatus?.restarts)
  const previous = canPrevious && previousLogs
  const hasLogTarget = ready && !!activePod?.metadata.name && !!activeContainer && !relatedPodsQuery.isError
  const logKey = [
    'resource-pod-logs',
    scope.cluster,
    scope.namespace,
    activePod?.metadata.name,
    activePod?.metadata.uid,
    activeContainer,
    previous,
  ]
  const logsQuery = useQuery({
    queryKey: logKey,
    queryFn: async () => {
      const page = await resourceApi.podLogs(
        scope.cluster,
        scope.namespace,
        activePod!.metadata.name,
        podLogQuery(activeContainer, 500, previous),
      )
      return appendLogPage(queryClient.getQueryData<LogWindow>(logKey), page, 'newer')
    },
    enabled: hasLogTarget && activeTab === 'log',
    refetchInterval: logFollow && !logBusy && !previous ? 3000 : false,
    refetchOnWindowFocus: false,
  })
  const lines = logsQuery.data?.logs || []
  useEffect(() => {
    if (logFollow && logBox.current) logBox.current.scrollTop = logBox.current.scrollHeight
  }, [logFollow, lines.length])
  const canPage = hasLogTarget && !!logsQuery.data?.selection && !logsQuery.isFetching && !logsQuery.isError && !logBusy
  const loadLogPage = async (direction: 'older' | 'newer') => {
    if (!canPage || !activePod || !logsQuery.data) return
    setLogBusy(true)
    try {
      const page = await resourceApi.podLogs(
        scope.cluster,
        scope.namespace,
        activePod.metadata.name,
        logRequest(direction, activeContainer, logsQuery.data, previous),
      )
      queryClient.setQueryData<LogWindow>(logKey, (old) => appendLogPage(old, page, direction))
      if (!page.logs?.length) void message.info(direction === 'older' ? msg('没有更早日志') : msg('没有更新日志'))
    } catch (reason) {
      void message.error(userFacingError(reason))
    } finally {
      setLogBusy(false)
    }
  }

  const jobPodsQuery = useQuery({
    queryKey: ['resource-job-pods', scope.cluster, scope.namespace, jobPods?.metadata.name, jobPods?.metadata.uid],
    queryFn: async ({ signal }) => {
      // Kubernetes rejects `involvedObject.name` as a Pod field selector, so
      // the old query failed with 400 and the dialog always opened empty. A
      // Job's Pods are found by the owner reference, which the client can
      // check exactly, so list the namespace's Pods and filter here.
      const rows = await readResourcePages(podDefinition, resourceContext(scope), signal)
      const ownerUid = String(jobPods?.metadata.uid || '')
      return rows.filter((pod) => ownedBy(pod, new Set([ownerUid])))
    },
    enabled: Boolean(jobPods),
  })
  const deleteJobMutation = useMutation({
    mutationFn: (job: KubeResource) => resourceApi.delete(jobDefinition, resourceContext(scope, job.metadata.name)),
    onSuccess: async (_result, job) => {
      void message.success(msg('任务 {{0}} 已删除', job.metadata.name))
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['resource-related-jobs', scope.cluster, scope.namespace, name] }),
        queryClient.invalidateQueries({ queryKey: ['resource-list', 'jobs'] }),
      ])
    },
  })

  const eventSelector = eventFieldSelector({
    scope: eventScope,
    name,
    kind: resource?.kind || config.kind,
    pod: eventPod,
  })
  const eventsQuery = useQuery({
    queryKey: [
      'resource-events',
      scope.cluster,
      scope.namespace,
      name,
      resource?.kind,
      eventScope,
      eventPod,
      eventScope === 'pods' ? relatedPodsQuery.dataUpdatedAt : 0,
    ],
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
      const events = (response.items || [])
        .map((item) => item as EventResource)
        .filter((event) => eventInScope(event, { scope: eventScope, name, kind: resource?.kind || config.kind, pod: eventPod }, podNames))
        .sort(
          (left, right) =>
            Date.parse(String(right.lastTimestamp || right.metadata.creationTimestamp || '')) -
            Date.parse(String(left.lastTimestamp || left.metadata.creationTimestamp || '')),
        )
      return { events, total: response.total, count: response.items?.length ?? 0, more: !!response.metadata?.continue }
    },
    enabled: ready && !!resource && activeTab === 'event' && (eventScope === 'resource' || relatedPodsQuery.isSuccess),
  })

  const endpointsQuery = useQuery({
    queryKey: ['service-endpoints', scope.cluster, scope.namespace, name],
    queryFn: () => resourceApi.serviceEndpoints(scope.cluster, scope.namespace, name),
    enabled: ready && config.key === 'services',
  })

  const externalQuery = useQuery({
    queryKey: ['service-external-access', scope.cluster, scope.namespace, name],
    queryFn: () => resourceApi.getExternalAccess(scope.cluster, scope.namespace, name),
    enabled: ready && config.key === 'services' && activeTab === 'extrnal',
    retry: false,
    refetchOnWindowFocus: false,
  })

  const externalWritable = writeAllowed && externalQuery.isSuccess && !externalQuery.isFetching && !externalSaving
  const plan = planExternalPorts(externalQuery.data || [], externalEdits, externalWritable)
  const externalPorts = plan.ports

  const saveYamlMutation = useMutation({
    mutationFn: (content: string) =>
      resourceApi.replace(
        effectiveConfig,
        context,
        validateObjectEdit(fromYAML<KubeResource>(initialYaml), fromYAML<KubeResource>(content)),
      ),
    onError: (error) => void message.error(userFacingError(error)),
    onSuccess: async () => {
      void message.success(msg('YAML 已保存并应用'))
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
      void message.success(msg('副本数已调整'))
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
      void message.success(msg('重启请求已受理，请按更新策略核对关联 Pod'))
      await queryClient.invalidateQueries({ queryKey: ['resource-detail', config.key] })
    },
  })

  const deleteMutation = useMutation({
    mutationFn: () => resourceApi.delete(effectiveConfig, context),
    onSuccess: async () => {
      void message.success(msg('资源已删除'))
      await ctx.router.navigate(scopedPath(ctx, `/control/${config.key}/list`))
    },
    onError: (error) => void message.error(userFacingError(error)),
  })
  const protectedResource = Boolean(resource && protectedSecret(resource))
  const confirmEvict = () => {
    modal.confirm({
      title: msg('驱逐 Pod'),
      content: resource && objectIdentity(scope.cluster, scope.namespace, config.kind, resource) + msg('。') + podImpact(resource, true),
      okText: msg('确认驱逐'),
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await resourceApi.evictPod(scope.cluster, scope.namespace, name, {
            apiVersion: 'policy/v1',
            kind: 'Eviction',
            metadata: { name, namespace: scope.namespace },
          })
          void message.success(msg('已提交驱逐请求'))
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
      title: msg('删除资源'),
      content: (
        <>
          <DeleteImpact item={resource} cluster={scope.cluster} namespace={scope.namespace} kind={config.kind} />
          {msg('删除后无法恢复，确定继续吗？')}
        </>
      ),
      okText: msg('确认删除'),
      okButtonProps: { danger: true },
      onOk: () => deleteMutation.mutateAsync(),
    })
  }
  const moreActions: MenuProps['items'] = [
    ...(config.key === 'pods' && writeAllowed ? [{ key: 'evict', danger: true, label: msg('驱逐 Pod'), onClick: confirmEvict }] : []),
    ...(writeAllowed
      ? [
          {
            key: 'delete',
            danger: true,
            label: msg('删除资源'),
            disabled: protectedResource,
            title: protectedResource ? msg('默认镜像拉取凭据不可在此删除') : undefined,
            onClick: confirmDelete,
          },
        ]
      : []),
  ]
  const yamlReadOnly = config.key === 'pods' || !writeAllowed
  const yamlReadOnlyReason =
    config.key === 'pods'
      ? msg('Pod 由控制器管理，不支持在此直接修改 YAML。')
      : !writeAllowed
        ? msg('当前账号没有修改该资源的权限，仅可查看。')
        : undefined

  const eventRows = (eventsQuery.data?.events || []).filter(
    (row) =>
      !eventNear ||
      Math.abs(Date.parse(row.lastTimestamp || row.metadata.creationTimestamp || '') - Date.parse(eventNear)) <= 15 * 60 * 1000,
  )
  const eventPage = eventsQuery.data
  const eventLimited =
    eventPage && (eventPage.more || (eventPage.total !== undefined ? eventPage.total > eventPage.count : eventPage.count >= 300))
  const hasSelector = Object.keys(record(resource?.spec?.selector)).length > 0
  const conditions: Array<Record<string, any>> = Array.isArray(record(resource?.status).conditions)
    ? record(resource?.status).conditions.map((item: unknown) => record(item))
    : []
  const addresses: ServiceAddress[] = (endpointsQuery.data?.subsets || []).flatMap((subset) => {
    const ports = (subset.ports || []).map((port) => `${port.port || ''}${port.protocol ? `/${port.protocol}` : ''}`).join(', ')
    return [
      ...(subset.addresses || []).map((a) => ({ ...a, ready: true })),
      ...(subset.notReadyAddresses || []).map((a) => ({ ...a, ready: false })),
    ].map((address) => ({
      ready: address.ready,
      ip: address.ip || address.hostname || '—',
      target: address.targetRef?.name || address.nodeName || '—',
      ports: ports || '—',
    }))
  })

  const saveExternalPorts = async () => {
    if (!plan.canSave) return
    if (plan.removed.length) {
      const confirmed = await modal.confirm({
        title: msg('确认移除原有外部映射？'),
        content: (
          <>
            <p>
              {scope.cluster} · {scope.namespace} · {name}
            </p>
            {plan.removed.map((port) => (
              <p key={externalPortKey(port)}>
                {port.protocol} {msg('外部')} {port.externalPort} {msg('→ 服务')} {port.servicePort}
              </p>
            ))}
          </>
        ),
        okText: msg('确认保存'),
        cancelText: msg('取消'),
        okButtonProps: { danger: true },
      })
      if (!confirmed) return
    }
    setExternalError('')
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
      void message.success(msg('外部访问设置已保存'))
      setExternalEdits({})
      await externalQuery.refetch()
    } catch (error) {
      setExternalError(externalPortError(error))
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
    if (podContainers(pod).length !== 1) {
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

  const originPvc = config.key === 'pods' ? new URLSearchParams(ctx.router.search).get('fromPvc') : null
  const status = !resource
    ? '—'
    : config.key === 'jobs'
      ? statusLabel(jobPhase(resource))
      : ['deployments', 'statefulsets', 'daemonsets'].includes(config.key)
        ? replicaLabel(resource, config.key === 'daemonsets')
        : config.key === 'cronjobs'
          ? resource.spec?.suspend
            ? msg('已暂停')
            : msg('正在调度')
          : resource.status?.phase
            ? statusLabel(String(resource.status.phase))
            : msg('不适用')
  const podColumns: TableColumnsType<KubeResource> = [
    {
      title: msg('Pod 名称'),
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
      title: msg('状态'),
      render: (_value, pod) => (
        <StatusBadge status={asText(record(pod.status).phase)}>{statusLabel(asText(record(pod.status).phase))}</StatusBadge>
      ),
    },
    { title: 'Pod IP', render: (_value, pod) => asText(record(pod.status).podIP) },
    { title: msg('节点'), render: (_value, pod) => asText(record(pod.spec).nodeName) },
    { title: msg('创建时间'), render: (_value, pod) => formatDate(pod.metadata.creationTimestamp) },
    {
      title: msg('操作'),
      align: 'right',
      render: (_value, pod) => (
        <Space size={2}>
          <Button
            type="link"
            size="small"
            icon={<ScrollText size={13} />}
            onClick={() => {
              if (config.key === 'persistentvolumeclaims' || config.key === 'services') {
                const params = new URLSearchParams(ctx.router.search)
                if (config.key === 'persistentvolumeclaims') params.set('fromPvc', name)
                void ctx.router.navigate('/control/pods/' + encodeURIComponent(pod.metadata.name) + '/log?' + params.toString())
                return
              }
              setPreviousLogs(false)
              setSelectedPod(pod.metadata.name)
              setSelectedContainer(podContainers(pod)[0] || '')
              goTab('log')
            }}
          >
            {msg('日志')}
          </Button>
          {ctx.actions.has('shell') ? (
            <Button type="link" size="small" icon={<TerminalSquare size={13} />} onClick={() => openTerminal(pod)}>
              {msg('终端')}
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
        breadcrumbs={[msg('资源控制台'), msg(config.title), name]}
        title={name}
        description={`${config.shortTitle} · ${scope.cluster} / ${scope.namespace}`}
        actions={
          <>
            {originPvc && (
              <Button
                onClick={() => {
                  const params = new URLSearchParams(ctx.router.search)
                  params.delete('fromPvc')
                  void ctx.router.navigate('/control/persistentvolumeclaims/' + encodeURIComponent(originPvc) + '/pod?' + params.toString())
                }}
              >
                {msg('返回 PVC')} {originPvc}
              </Button>
            )}
            <Button onClick={() => void ctx.router.navigate(scopedPath(ctx, `/control/${config.key}/list`))}>{msg('返回列表')}</Button>
            <Button icon={<FileCode2 size={14} />} title={yamlReadOnly ? msg('查看 YAML') : msg('查看 / 编辑 YAML')} onClick={openYaml}>
              YAML
            </Button>
            {config.canEdit && writeAllowed ? (
              <Button
                icon={<Pencil size={14} />}
                onClick={() => void ctx.router.navigate(scopedPath(ctx, `/control/${config.key}/${encodeURIComponent(name)}/edit`))}
              >
                {msg('设置')}
              </Button>
            ) : null}
            {['deployments', 'statefulsets', 'replicasets'].includes(config.key) && writeAllowed && resource ? (
              <Button
                icon={<RefreshCw size={14} />}
                onClick={() => {
                  setScaleOpen(true)
                }}
              >
                {msg('调整副本数')}
              </Button>
            ) : null}
            {['deployments', 'statefulsets', 'daemonsets'].includes(config.key) && writeAllowed ? (
              <Button
                icon={<RotateCcw size={14} />}
                loading={restartMutation.isPending}
                onClick={() =>
                  modal.confirm({
                    title: msg('重启工作负载'),
                    content:
                      resource &&
                      objectIdentity(scope.cluster, scope.namespace, config.kind, resource) + msg('。') + restartImpact(resource),
                    okText: msg('确认重启'),
                    onOk: () => restartMutation.mutateAsync(),
                  })
                }
              >
                {msg('重启工作负载')}
              </Button>
            ) : null}
            {config.key === 'pods' && ctx.actions.has('shell') && resource ? (
              <Button type="primary" icon={<TerminalSquare size={14} />} onClick={() => openTerminal(resource)}>
                {msg('打开终端')}
              </Button>
            ) : null}
            {moreActions?.length ? (
              <Dropdown menu={{ items: moreActions }} trigger={['click']} placement="bottomRight">
                <Button icon={<MoreHorizontal size={14} />}>{msg('更多')}</Button>
              </Dropdown>
            ) : null}
          </>
        }
      />
      {!ready ? <Alert className="mb-4" type="warning" showIcon message={msg('请先选择集群和空间')} /> : null}
      {detailQuery.isError ? (
        <ErrorState
          title={msg('资源刷新失败，页面保留上次成功加载的数据。')}
          description={userFacingError(detailQuery.error)}
          className="mb-4"
        />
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
                        { key: 'name', label: msg('名称'), children: resource?.metadata.name || name },
                        { key: 'kind', label: msg('类型'), children: resource?.kind || config.kind },
                        { key: 'api', label: msg('API 版本'), children: resource?.apiVersion || '—' },
                        { key: 'namespace', label: msg('命名空间'), children: resource?.metadata.namespace || '—' },
                        { key: 'uid', label: 'UID', children: resource?.metadata.uid || '—' },
                        { key: 'version', label: 'Resource Version', children: resource?.metadata.resourceVersion || '—' },
                        { key: 'created', label: msg('创建时间'), children: formatDate(resource?.metadata.creationTimestamp, true) },
                        { key: 'status', label: msg('状态'), children: status || '—' },
                      ]}
                    />
                    {/* Per-kind facts the Vue detail page showed and this one
                        dropped: replica readiness, update strategy, selector,
                        job activity, CronJob schedule, Pod QoS, Service type,
                        PVC binding, config key counts, Ingress class. */}
                    {resource && factsFor(resource, config.key).length ? (
                      <Section title={msg('资源概览')} className="mt-4">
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
                      <Section key={group} title={group === 'labels' ? msg('标签') : msg('注解')} className="mt-4">
                        <Space wrap>
                          {Object.entries(resource?.metadata[group] || {}).map(([key, value]) => (
                            <Typography.Text key={key} copyable className="[overflow-wrap:anywhere]">
                              {key}={value}
                            </Typography.Text>
                          ))}
                          {Object.keys(resource?.metadata[group] || {}).length === 0 ? msg('暂无记录') : null}
                        </Space>
                      </Section>
                    ))}
                    {resource?.data ? (
                      <Section title={msg('数据')} className="mt-4">
                        <Table
                          size="small"
                          pagination={false}
                          rowKey={(row) => row.key}
                          dataSource={Object.entries(resource.data).map(([key, value]) => ({ key, value }))}
                          columns={[
                            { title: msg('键'), dataIndex: 'key' },
                            {
                              title: msg('值'),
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
                                      {reveal.includes(row.key) ? msg('隐藏') : msg('显示编码值')}
                                    </Button>
                                    {reveal.includes(row.key) ? <CodeBlock>{value}</CodeBlock> : null}
                                  </>
                                ) : (
                                  <CodeBlock>{value}</CodeBlock>
                                ),
                            },
                          ]}
                          locale={{ emptyText: msg('暂无数据项') }}
                        />
                      </Section>
                    ) : null}
                    <Collapse
                      size="small"
                      className="mt-4"
                      items={[
                        {
                          key: 'raw',
                          label: msg('Spec 与 Status（YAML）'),
                          children: <CodeBlock>{toYAML({ spec: resource?.spec, status: resource?.status })}</CodeBlock>,
                        },
                      ]}
                    />
                    {config.key === 'pods' && resource ? (
                      <Section
                        title={msg('容器')}
                        // A container that is restarting without becoming ready is
                        // the first thing to read, so the section says so.
                        description={podHasRestartLoop(resource) ? msg('有容器在重启且未就绪，先看它的状态与重启次数。') : undefined}
                      >
                        <Table
                          size="small"
                          pagination={false}
                          rowKey={(row) => `${row.kind}-${row.name}`}
                          dataSource={podContainerRows(resource)}
                          columns={[
                            {
                              title: msg('名称'),
                              render: (_value, row) => (
                                <div className="grid min-w-0 gap-1.5 [overflow-wrap:anywhere]">
                                  <Button
                                    type="link"
                                    className="!h-auto max-w-full justify-self-start !whitespace-normal !px-0 !text-left [overflow-wrap:anywhere]"
                                    onClick={() =>
                                      void ctx.router.navigate(
                                        containerDetailPath(resource.metadata.name, row.name) +
                                          '?' +
                                          new URLSearchParams([
                                            ...new URLSearchParams(ctx.router.search).entries(),
                                            ['containerKind', row.kind],
                                          ]).toString(),
                                      )
                                    }
                                  >
                                    {row.name}
                                  </Button>
                                  {compactContainers && (
                                    <>
                                      <div className="flex flex-wrap items-center gap-1">
                                        <Tag color={toneTagColor(row.kind === 'Init' ? 'warning' : 'info')}>{msg(row.kind)}</Tag>
                                        <StatusBadge status={row.state}>{statusLabel(row.state)}</StatusBadge>
                                        <span>{row.ready ? msg('已就绪') : msg('未就绪')}</span>
                                        <Typography.Text type={row.restarts > 0 ? 'danger' : undefined}>
                                          {msg('重启')} {row.restarts} {msg('次')}
                                        </Typography.Text>
                                      </div>
                                      <span>{row.image}</span>
                                      <div className="grid gap-1 text-xs text-ink-weak">
                                        <span>
                                          {msg('CPU 请求 / 限制')} {row.cpuRequest} / {row.cpuLimit}
                                        </span>
                                        <span>
                                          {msg('内存请求 / 限制')} {row.memoryRequest} / {row.memoryLimit}
                                        </span>
                                      </div>
                                    </>
                                  )}
                                </div>
                              ),
                            },
                            {
                              title: msg('类型'),
                              hidden: compactContainers,
                              width: 80,
                              render: (_value, row) => (
                                <Tag color={toneTagColor(row.kind === 'Init' ? 'warning' : 'info')}>{msg(row.kind)}</Tag>
                              ),
                            },
                            {
                              title: msg('状态'),
                              hidden: compactContainers,
                              render: (_value, row) => <StatusBadge status={row.state}>{statusLabel(row.state)}</StatusBadge>,
                            },
                            {
                              title: msg('就绪'),
                              hidden: compactContainers,
                              width: 70,
                              render: (_value, row) => (row.ready ? msg('是') : msg('否')),
                            },
                            {
                              title: msg('重启次数'),
                              hidden: compactContainers,
                              width: 96,
                              // A restart count is the first thing to read in a
                              // CrashLoopBackOff; zero restarts means it has not
                              // been restarting, which is worth showing as such.
                              render: (_value, row) => (
                                <Typography.Text type={row.restarts > 0 ? 'danger' : undefined}>{row.restarts}</Typography.Text>
                              ),
                            },
                            {
                              title: msg('CPU 请求 / 限制'),
                              hidden: compactContainers,
                              render: (_value, row) => `${row.cpuRequest} / ${row.cpuLimit}`,
                            },
                            {
                              title: msg('内存请求 / 限制'),
                              hidden: compactContainers,
                              render: (_value, row) => `${row.memoryRequest} / ${row.memoryLimit}`,
                            },
                            { title: msg('镜像'), hidden: compactContainers, render: (_value, row) => row.image, ellipsis: true },
                          ]}
                        />
                      </Section>
                    ) : resource ? (
                      <TemplateContainers containers={containerRows(resource)} />
                    ) : null}
                    {config.key === 'ingresses' && (
                      <Section title={msg('域名 · 路径 · 服务 · 端口 · 证书')}>
                        {ingressMappings(record(resource?.spec)).map((row, i) => (
                          <p key={i}>{row}</p>
                        ))}
                      </Section>
                    )}
                    {config.key === 'logconfigs' && (
                      <Section title={msg('全部采集输入与覆盖范围')}>
                        <Button onClick={() => void ctx.router.navigate(logSearchHref(ctx.router.search, { task: name }))}>
                          {msg('按任务查询日志')}
                        </Button>
                        <CodeBlock>{toYAML(resource?.spec)}</CodeBlock>
                      </Section>
                    )}
                    {config.key === 'services' ? (
                      <Section title={msg('Endpoints 与关联 Pods')} className="mt-4">
                        {endpointsQuery.isError ? (
                          <ErrorState
                            title={msg('Endpoints 读取失败')}
                            description={userFacingError(endpointsQuery.error)}
                            onRetry={() => void endpointsQuery.refetch()}
                          />
                        ) : null}
                        <Table
                          loading={endpointsQuery.isLoading}
                          size="small"
                          pagination={false}
                          rowKey={(row) => `${row.ip}-${row.target}`}
                          dataSource={addresses}
                          locale={{
                            emptyText: endpointsQuery.isError
                              ? msg('无法确认地址')
                              : endpointsQuery.isLoading
                                ? msg('正在加载 Endpoint…')
                                : msg('暂无就绪 Endpoint'),
                          }}
                          columns={[
                            { title: msg('状态'), render: (_, row) => (row.ready ? msg('就绪') : msg('尚未就绪')) },
                            { title: msg('地址'), dataIndex: 'ip' },
                            { title: msg('目标'), dataIndex: 'target' },
                            { title: msg('端口'), dataIndex: 'ports' },
                          ]}
                        />
                        {!hasSelector ? (
                          <p>{msg('Service 未配置选择器，不会自动关联 Pod。')}</p>
                        ) : (
                          <>
                            {relatedStatus}
                            <Table
                              loading={relatedPodsQuery.isLoading}
                              className="mt-3"
                              size="small"
                              pagination={false}
                              rowKey={(pod) => pod.metadata.uid || pod.metadata.name}
                              dataSource={relatedPods}
                              columns={podColumns.slice(0, 4)}
                              locale={{
                                emptyText: relatedPodsQuery.isError
                                  ? msg('无法核实 Pod 数量')
                                  : relatedPodsQuery.isLoading
                                    ? msg('正在加载…')
                                    : msg('当前选择器没有匹配到 Pod'),
                              }}
                            />
                          </>
                        )}
                      </Section>
                    ) : null}
                    {config.key === 'persistentvolumeclaims' ? (
                      <Section title={msg('使用此 PVC 的 Pods')} className="mt-4">
                        {relatedStatus}
                        <Table
                          loading={relatedPodsQuery.isLoading}
                          size="small"
                          pagination={false}
                          rowKey={(pod) => pod.metadata.name}
                          dataSource={relatedPods}
                          columns={podColumns}
                        />
                      </Section>
                    ) : null}
                  </>
                ) : null}
                {tab === 'pod' ? (
                  <>
                    {relatedStatus}
                    {revisionCandidates.length ? (
                      <div className="mb-3 flex flex-wrap items-center gap-2">
                        <Typography.Text type="secondary">{msg('版本')}</Typography.Text>
                        <Select
                          className="min-w-[180px]"
                          value={revisionFilter}
                          options={[
                            { value: 'all' as const, label: msg('全部版本（{{0}} 个 Pod）', relatedPods.length) },
                            ...revisionCandidates.map((row) => ({
                              value: row.revision,
                              label: msg(
                                '{{0}}（{{1}} 个 Pod · 期望 {{2}} / 可用 {{3}}）',
                                revisionLabel(row),
                                row.pods.length,
                                row.desired ?? 0,
                                row.available ?? 0,
                              ),
                            })),
                          ]}
                          onChange={(value) => setRevisionFilter(value as number | 'all')}
                        />
                        {currentVersion !== 'all' ? (
                          <Button size="small" onClick={() => setRevisionFilter(currentVersion)}>
                            {msg('只看当前版本 r')}
                            {currentVersion}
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
                      locale={{
                        emptyText: relatedPodsQuery.isError
                          ? msg('无法核实 Pod 数量')
                          : revisionFilter === 'all'
                            ? msg('暂无关联 Pods')
                            : msg('该版本没有存活的 Pod'),
                      }}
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
                        {msg('共')} {filterJobs(jobsQuery.data || [], jobStateFilter, (job) => jobPhase(job)).length} {msg('个任务')}
                      </Typography.Text>
                    </div>
                    {jobsQuery.isError && (
                      <ErrorState
                        title={msg('关联任务读取失败')}
                        description={userFacingError(jobsQuery.error)}
                        onRetry={() => void jobsQuery.refetch()}
                      />
                    )}
                    <Table
                      loading={jobsQuery.isLoading}
                      rowKey={(job) => job.metadata.uid || job.metadata.name}
                      dataSource={filterJobs(jobsQuery.data || [], jobStateFilter, (job) => jobPhase(job))}
                      columns={[
                        { title: msg('任务名称'), render: (_value, job) => job.metadata.name },
                        {
                          title: msg('完成 / 目标'),
                          render: (_, job) => String(job.status?.succeeded ?? 0) + ' / ' + String(job.spec?.completions ?? 1),
                        },
                        {
                          title: msg('状态'),
                          render: (_value, job) => <StatusBadge status={jobPhase(job)}>{statusLabel(jobPhase(job))}</StatusBadge>,
                        },
                        { title: msg('创建时间'), render: (_value, job) => formatDate(job.metadata.creationTimestamp) },
                        {
                          title: msg('操作'),
                          align: 'right',
                          width: 160,
                          render: (_value, job) => (
                            <Space size={2}>
                              <Button type="link" size="small" onClick={() => setJobPods(job)}>
                                Pods
                              </Button>
                              {writeAllowed && ctx.scope.canWrite('jobs') ? (
                                <Button
                                  type="link"
                                  size="small"
                                  danger
                                  onClick={() =>
                                    modal.confirm({
                                      title: msg('删除任务'),
                                      content: scope.cluster + ' · ' + scope.namespace + ' · Job · ' + deleteJobMessage(job.metadata.name),
                                      okText: msg('确认删除'),
                                      okButtonProps: { danger: true },
                                      onOk: () => deleteJobMutation.mutateAsync(job),
                                    })
                                  }
                                >
                                  {msg('删除')}
                                </Button>
                              ) : null}
                            </Space>
                          ),
                        },
                      ]}
                      pagination={false}
                      locale={{ emptyText: jobsQuery.isError ? msg('无法确认任务数量') : msg('暂无关联任务') }}
                    />
                  </>
                ) : null}
                {tab === 'event' ? (
                  <>
                    {eventScope === 'pods' && relatedProblem}
                    {eventsQuery.isError && (
                      <ErrorState
                        title={msg('事件读取失败')}
                        description={userFacingError(eventsQuery.error)}
                        onRetry={() => void eventsQuery.refetch()}
                      />
                    )}
                    <p>
                      {eventPage
                        ? msg('已读取最新') +
                          ' ' +
                          eventPage.count +
                          (' ' + msg('条')) +
                          (eventPage.total !== undefined ? ' ' + msg('/ 共') + ' ' + eventPage.total + (' ' + msg('条')) : '') +
                          (' ' + msg('· 上次成功') + ' ') +
                          formatDate(new Date(eventsQuery.dataUpdatedAt).toISOString(), true)
                        : msg('每次最多读取最近 300 条事件。')}
                    </p>
                    {eventLimited && <Alert type="warning" message={msg('仅筛选最新 300 条，较早事件未显示。')} />}
                    {eventNear && (
                      <Button onClick={() => setEventNear('')}>
                        {msg('查看')} {formatDate(eventNear, true)} {msg('前后 15 分钟 · 清除时间筛选')}
                      </Button>
                    )}
                    <div className="mb-3 flex flex-wrap items-center gap-2">
                      <Segmented
                        value={eventScope}
                        options={[
                          { value: 'resource', label: msg('当前资源') },
                          { value: 'pods', label: msg('关联 Pod（{{0}}）', relatedPods.length) },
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
                          placeholder={msg('全部关联 Pod')}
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
                      <Button loading={eventsQuery.isFetching} onClick={() => void eventsQuery.refetch()}>
                        {msg('刷新事件')}
                      </Button>
                    </div>
                    <Table<EventResource>
                      loading={eventsQuery.isLoading}
                      rowKey={(event) => eventRowKey(event)}

                      pagination={{ pageSize: 20, hideOnSinglePage: true }}
                      columns={[
                        {
                          title: msg('时间'),
                          render: (_value, event) => formatDate(event.lastTimestamp || event.metadata.creationTimestamp, true),
                        },
                        {
                          title: msg('类型'),
                          render: (_value, event) => (
                            <StatusBadge tone={event.type === 'Warning' ? 'danger' : 'info'}>{event.type || 'Normal'}</StatusBadge>
                          ),
                        },
                        { title: msg('原因'), dataIndex: 'reason' },
                        {
                          title: msg('消息'),
                          dataIndex: 'message',
                          render: (v) => (
                            <Typography.Paragraph copyable ellipsis={{ rows: 2, expandable: true }}>
                              {v}
                            </Typography.Paragraph>
                          ),
                        },
                        { title: msg('次数'), dataIndex: 'count', width: 80 },
                      ]}
                      locale={{
                        emptyText: eventsQuery.isError
                          ? msg('事件范围未知')
                          : eventPage?.count
                            ? msg('当前筛选无匹配事件')
                            : eventsQuery.isLoading
                              ? msg('正在加载事件…')
                              : msg('暂无事件'),
                      }}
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
                      {
                        title: msg('类型'),
                        dataIndex: 'type',
                        render: (v) => (
                          <>
                            {v}
                            <p>{conditionHelp(v)}</p>
                          </>
                        ),
                      },
                      {
                        title: msg('状态'),
                        dataIndex: 'status',
                        render: (value) => <StatusBadge status={String(value)}>{statusLabel(value)}</StatusBadge>,
                      },
                      { title: msg('原因'), dataIndex: 'reason' },
                      {
                        title: msg('消息'),
                        dataIndex: 'message',
                        render: (v) =>
                          v ? (
                            <Typography.Paragraph copyable ellipsis={{ rows: 2, expandable: true }}>
                              {v}
                            </Typography.Paragraph>
                          ) : (
                            '—'
                          ),
                      },
                      {
                        title: msg('关联事件'),
                        render: (_, row) => (
                          <Button
                            disabled={!row.lastTransitionTime}
                            onClick={() => {
                              setEventScope('resource')
                              setEventPod('')
                              setEventType('')
                              setEventNear(row.lastTransitionTime)
                              goTab('event')
                            }}
                          >
                            {msg('相近事件')}
                          </Button>
                        ),
                      },
                      { title: msg('更新时间'), dataIndex: 'lastTransitionTime', render: (value) => formatDate(String(value), true) },
                    ]}
                    locale={{ emptyText: msg('暂无状态条件') }}
                  />
                ) : null}
                {tab === 'monitor' ? (
                  <>
                    <Space wrap className="mb-3">
                      <Segmented
                        value={rangeMinutes}
                        options={[
                          { label: msg('最近 1 小时'), value: 60 },
                          { label: msg('最近 6 小时'), value: 360 },
                        ]}
                        onChange={(v) => setRangeMinutes(Number(v))}
                      />
                      <Select
                        aria-label={msg('监控自动刷新')}
                        value={monitorRefresh}
                        onChange={setMonitorRefresh}
                        options={[
                          { label: msg('自动刷新关闭'), value: 0 },
                          { label: msg('每 30 秒刷新'), value: 30000 },
                          { label: msg('每分钟刷新'), value: 60000 },
                        ]}
                      />
                      <Button
                        onClick={() =>
                          void queryClient.invalidateQueries({ queryKey: ['dashboard-panels', scope.cluster, scope.namespace] })
                        }
                      >
                        {msg('刷新指标')}
                      </Button>
                    </Space>
                    <DashboardPanels
                      contextKind={config.key === 'pods' ? 'pod' : 'workload'}
                      cluster={scope.cluster}
                      namespace={scope.namespace}
                      workload={config.key}
                      rangeMinutes={rangeMinutes}
                      refreshMs={activeTab === 'monitor' ? monitorRefresh : 0}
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
                  </>
                ) : null}
                {tab === 'log' ? (
                  <>
                    {relatedProblem}
                    {!hasLogTarget ? (
                      <Alert
                        type="info"
                        message={
                          relatedPodsQuery.isLoading ? msg('正在查找日志目标…') : msg('暂无可读取日志的 Pod 或容器，请先检查关联 Pod。')
                        }
                      />
                    ) : (
                      <p>
                        {msg('日志目标')} {activePod?.metadata.name} · {activeContainer} ·{' '}
                        {previous ? msg('上次运行实例') : msg('当前运行实例')}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center justify-between gap-3 py-3.5">
                      <div className="flex min-w-0 flex-wrap items-center gap-2.5">
                        <Typography.Text strong>Pod</Typography.Text>
                        <div className="w-[min(320px,48vw)]">
                          <Select
                            disabled={!relatedPods.length}
                            value={activePod?.metadata.name || ''}
                            options={relatedPods.map((pod) => ({ label: pod.metadata.name, value: pod.metadata.name }))}
                            onChange={(value) => {
                              setPreviousLogs(false)
                              setSelectedPod(value)
                              const pod = relatedPods.find((item) => item.metadata.name === value)
                              setSelectedContainer(pod ? podContainers(pod)[0] || '' : '')
                            }}
                            placeholder={msg('输入 Pod 名称')}
                          />
                        </div>
                        <Typography.Text strong>{msg('容器')}</Typography.Text>
                        <div className="w-[min(320px,48vw)]">
                          <Select
                            disabled={!activeContainers.length}
                            value={activeContainer}
                            options={activeContainers.map((container) => ({ label: container, value: container }))}
                            onChange={(value) => {
                              setSelectedContainer(value)
                              setPreviousLogs(false)
                            }}
                            placeholder={msg('输入容器名称')}
                          />
                        </div>
                      </div>
                      <div className="flex min-w-0 flex-wrap items-center gap-2.5">
                        <Space wrap>
                          <Button
                            disabled={!hasLogTarget}
                            onClick={() =>
                              void ctx.router.navigate(
                                logSearchHref(ctx.router.search, { pod: activePod?.metadata.name, container: activeContainer }),
                              )
                            }
                          >
                            {msg('按 Pod 和容器查询日志')}
                          </Button>
                          <Typography.Text type="secondary">{msg('上一实例')}</Typography.Text>
                          <Switch
                            disabled={!hasLogTarget || !canPrevious}
                            checked={previous}
                            onChange={(value) => {
                              setPreviousLogs(value)
                              setLogFollow(false)
                            }}
                          />
                          {!canPrevious && <span>{msg('无重启记录')}</span>}
                          <Typography.Text type="secondary">{msg('自动跟随')}</Typography.Text>
                          <Switch disabled={!hasLogTarget || previous} checked={logFollow && !previous} onChange={setLogFollow} />
                          <Button disabled={!canPage} loading={logBusy} onClick={() => void loadLogPage('older')}>
                            {msg('加载更早')}
                          </Button>
                          <Button disabled={!canPage} loading={logBusy} onClick={() => void loadLogPage('newer')}>
                            {msg('加载更新')}
                          </Button>
                          <Button
                            icon={<TerminalSquare size={14} />}
                            disabled={
                              !ctx.actions.has('shell') ||
                              !hasLogTarget ||
                              previous ||
                              !['Running', 'Unknown'].includes(selectedStatus?.state || '')
                            }
                            onClick={() => {
                              if (activePod) openTerminal(activePod, activeContainer)
                            }}
                          >
                            {msg('容器终端')}
                          </Button>
                          <Button
                            disabled={!hasLogTarget || logBusy}
                            icon={<RefreshCw size={14} />}
                            loading={logsQuery.isFetching}
                            onClick={() => void logsQuery.refetch()}
                          >
                            {msg('刷新')}
                          </Button>
                        </Space>
                      </div>
                    </div>
                    {logsQuery.isError ? (
                      <div className="mb-3">
                        <ErrorState title={msg('日志加载失败')} description={userFacingError(logsQuery.error)} />
                      </div>
                    ) : null}
                    <Typography.Text type="secondary" className="mb-2 block">
                      {msg('已加载')} {lines.length} {msg('行')}
                      {logsQuery.data?.info?.truncated ? msg('（后端日志已被截断）') : ''}
                    </Typography.Text>
                    <div ref={logBox} className="max-h-[28rem] overflow-auto">
                      <CodeBlock maxHeight="none">
                        {logsQuery.isLoading ? msg('正在加载日志…') : formatPodLogs(logsQuery.data, true) || msg('暂无日志')}
                      </CodeBlock>
                    </div>
                  </>
                ) : null}
                {tab === 'extrnal' ? (
                  <>
                    <Typography.Paragraph type="secondary">
                      {msg('为 Service 端口映射外部访问端口。未启用外部访问的端口会移除已有映射。')}
                    </Typography.Paragraph>
                    {!writeAllowed && <Alert type="info" message={msg('当前无服务写权限，只能查看映射。')} />}
                    {externalError && <Alert type="error" message={externalError} />}
                    {plan.removed.length > 0 && (
                      <Alert
                        type="warning"
                        message={msg('保存时将移除') + ' ' + plan.removed.map((p) => p.protocol + '/' + p.externalPort).join(msg('、'))}
                      />
                    )}
                    {externalQuery.isError ? (
                      <div className="mb-3">
                        <ErrorState
                          title={msg('外部访问读取失败')}
                          description={externalPortError(externalQuery.error)}
                          onRetry={() => void externalQuery.refetch()}
                        />
                      </div>
                    ) : null}
                    <Space className="mb-3">
                      <Button
                        icon={<RefreshCw size={14} />}
                        loading={externalQuery.isFetching}
                        onClick={() => {
                          setExternalError('')
                          void externalQuery.refetch()
                        }}
                      >
                        {msg('加载端口')}
                      </Button>
                      <Button
                        type="primary"
                        icon={<ExternalLink size={14} />}
                        disabled={!plan.canSave}
                        loading={externalSaving}
                        onClick={() => void saveExternalPorts()}
                      >
                        {msg('保存')}
                      </Button>
                    </Space>
                    <Table
                      rowKey={(port) => `${port.protocol}-${port.servicePort}`}
                      dataSource={externalQuery.data ? externalPorts : []}
                      pagination={false}
                      columns={[
                        { title: msg('协议'), dataIndex: 'protocol' },
                        { title: msg('Service 端口'), dataIndex: 'servicePort' },
                        {
                          title: msg('启用外部访问'),
                          render: (_value, port) => (
                            <Switch
                              disabled={!externalWritable}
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
                          title: msg('外部端口'),
                          render: (_, port, index) => (
                            <>
                              <InputNumber
                                status={plan.issues[index] ? 'error' : undefined}
                                min={1}
                                max={65535}
                                value={port.externalPort}
                                disabled={!port.enabled || !externalWritable}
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
                              {plan.issues[index] && <Typography.Text type="danger">{plan.issues[index]}</Typography.Text>}
                            </>
                          ),
                        },
                      ]}
                      locale={{
                        emptyText: externalQuery.isLoading
                          ? msg('正在加载…')
                          : externalQuery.isError
                            ? msg('原配置未知，禁止保存')
                            : msg('暂无外部访问端口'),
                      }}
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
        title={msg('任务 {{0}} 的 Pods', jobPods?.metadata.name || '')}
        footer={null}
        width="min(820px, 96vw)"
        onCancel={() => setJobPods(null)}
      >
        {jobPodsQuery.isError && (
          <ErrorState
            title={msg('任务 Pod 读取失败')}
            description={userFacingError(jobPodsQuery.error)}
            onRetry={() => void jobPodsQuery.refetch()}
          />
        )}
        <Table<KubeResource>
          size="small"
          rowKey={(pod) => pod.metadata.uid || pod.metadata.name}
          loading={jobPodsQuery.isLoading}
          dataSource={jobPodsQuery.data || []}
          pagination={false}
          columns={[
            {
              title: msg('Pod 名称'),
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
              title: msg('状态'),
              render: (_value, pod) => (
                <StatusBadge status={asText(record(pod.status).phase)}>{statusLabel(asText(record(pod.status).phase))}</StatusBadge>
              ),
            },
            { title: msg('节点'), render: (_value, pod) => asText(record(pod.spec).nodeName) },
            { title: msg('创建时间'), render: (_value, pod) => formatDate(pod.metadata.creationTimestamp) },
          ]}
          locale={{ emptyText: jobPodsQuery.isError ? msg('无法确认 Pod 数量') : msg('该任务还没有 Pod') }}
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
  const msg = useMessage()

  const scope = useScopeState()
  const config = getResourceConfig(params.workload || '')
  if (!config) return <ErrorState title={msg('未知资源类型')} />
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
