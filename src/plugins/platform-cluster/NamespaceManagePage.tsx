import { msg, useMessage } from '@/shell/i18n/messages'
import type { Context } from '@deepseek-ai/cordis'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Alert,
  Button,
  Dropdown,
  Form,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Spin,
  Switch,
  Table,
  Tag,
  Tooltip,
  Typography,
  message,
} from 'antd'
import type { MenuProps, TableColumnsType } from 'antd'
import { Minus, MoreHorizontal, Plus, RefreshCw, Search, Upload } from 'lucide-react'
import { useState } from 'react'
import { clusterApi, namespaceApi } from '@/api/cluster'
import { ApiError } from '@/api/http'
import { resourceApi } from '@/api/resource'
import { scopeApi } from '@/api/scope'
import { CLUSTER_RESTRICTED_LABEL, clusterIsRestricted } from '@/domain/cluster-grain'
import { statusLabel } from '@/domain/status-label'
import { clusterTargetOption, clusterTargetUnavailable } from '@/domain/cluster-target'
import { PageHeader } from '@/shell/components/PageHeader'
import { EmptyState, StatusBadge } from '@/shell/components/feedback.tsx'
import { FieldGrid, Panel, PanelBody, PanelToolbar, RowGrid, Section, SectionTitle } from '@/shell/components/primitives.tsx'
import { useAuthState } from '@/shell/auth-service'
import { useScopeState } from '@/shell/scope-service'
import { useCompactLayout } from '@/shell/use-media-query'
import type { ClusterInfo, KubeResource } from '@/types/api'
import { formatDate } from '@/utils/format'
import { record, userFacingError } from '../shared'
import { getResourceConfig } from '@/config/resources'
import { namespaceDefinition } from './definitions'
import {
  PROTECTED_SPACE_LABELS,
  SPACE_QUOTA_FIELDS,
  emptySpaceQuota,
  mapWithLimit,
  spaceQuotaDefinition,
  spaceQuotaFormFromHard,
  spaceQuotaHard,
  spaceQuotaName,
  spaceQuotaResource,
  spaceQuotaSummary,
  type SpaceQuotaForm,
} from './space-quota'
import {
  NAMESPACE_GRAIN_SPACE_HINT,
  SPACE_ACTION_LABELS,
  adoptionIsAdministratorOnly,
  spaceActionStates,
  spaceMatchesManagement,
  spaceLevelLabel,
  spaceOwnership,
  spaceRow,
  structural,
  type SpaceAction,
  type SpaceManagementFilter,
  type SpaceRow,
} from './space-row'

interface SpaceForm extends SpaceQuotaForm {
  mode: 'create' | 'onboard'
  cluster: string
  namespace: string
  tenant: string
  project: string
}

interface MetaEntry {
  key: string
  value: string
}

const QUOTA_LIST_LIMIT = 4
const PAGE_SIZE = 10
// Selecting this means "no cluster filter": the backend lists every cluster when
// the query names none. It is a value rather than an empty selection so that the
// page can start on the control cluster and still offer the cross-cluster view.
const ALL_CLUSTERS = '__all'

function controlCluster(clusters: ClusterInfo[]): string {
  return clusters.find((cluster) => !cluster.isMemberCluster)?.clusterName || clusters[0]?.clusterName || ''
}

function clusterTitle(cluster: ClusterInfo): string {
  return cluster.clusterDisplayName || cluster.annotations?.['cluster.kubecube.io/cn-name'] || cluster.clusterName
}

function projectTenant(project: KubeResource): string {
  return String(project.metadata.labels?.['kubecube.io/tenant'] || record(project.spec).tenant || '')
}

// A space is created inside its project's namespace, which is the one directory
// the project records. Deriving it here from the project name is the same default
// the project controller applies, so a project that predates this field still
// resolves to the namespace that actually holds its spaces.
function projectNamespace(project: KubeResource | undefined): string {
  return String(record(project?.spec).namespace || `kubecube-project-${project?.metadata.name || ''}`)
}

function nameOf(resource: KubeResource | undefined): string {
  return resource?.metadata?.name || ''
}

function displayName(resource: KubeResource | undefined): string {
  return String(record(resource?.spec).displayName || nameOf(resource))
}

function toEntries(value: Record<string, string> | undefined): MetaEntry[] {
  return Object.entries(value || {}).map(([key, entryValue]) => ({ key, value: entryValue }))
}

function entriesToObject(entries: MetaEntry[]): Record<string, string> {
  return Object.fromEntries(entries.map((entry) => [entry.key.trim(), entry.value]))
}

function validateEntries(entries: MetaEntry[], label: string): string {
  if (entries.some((entry) => !entry.key.trim())) return msg('{{0}}的键不能为空', label)
  if (new Set(entries.map((entry) => entry.key.trim())).size !== entries.length) return msg('{{0}}的键不能重复', label)
  return ''
}

function isNotFound(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 404 || (error.data as { reason?: string } | undefined)?.reason === 'NotFound')
}

/**
 * spaceQuotaOf finds a row's own quota in the cluster-wide list.
 *
 * The name is the authority: it is the one the create and onboard paths write.
 * Falling back to the namespace-scoped path keeps a space whose quota was named
 * differently — an older space, or one a kubectl user created — editable instead
 * of showing it as unconfigured on a technicality.
 */
function spaceQuotaOf(row: SpaceRow, quotas: Array<KubeResource | undefined>): KubeResource | undefined {
  const expected = spaceQuotaName(row.cluster, row.tenant, row.project, row.namespace)
  return quotas.find((quota) => quota?.metadata.namespace === row.namespace && quota.metadata.name === expected)
}

/**
 * loadSpaceQuota reads the quota a space is expected to hold, by its name.
 *
 * A space that has none answers 404, which is a fact about the space rather than
 * a failure: onboarding may deliberately leave one out. Any other error is
 * carried up so the list can say its quota column is incomplete instead of
 * reporting every space as unconfigured.
 */
async function loadSpaceQuota(row: SpaceRow): Promise<KubeResource | undefined> {
  const name = spaceQuotaName(row.cluster, row.tenant, row.project, row.namespace)
  try {
    return await resourceApi.get(spaceQuotaDefinition, { cluster: row.cluster, namespace: row.namespace, name })
  } catch (error) {
    if (isNotFound(error)) return undefined
    throw error
  }
}

export function NamespaceManagePage({ ctx }: { ctx: Context }) {
  const msg = useMessage()

  const queryClient = useQueryClient()
  const scope = useScopeState()
  const compact = useCompactLayout(850)
  const grouped = useCompactLayout(1350)
  // Adoption and release are platform-administrator operations on the backend;
  // the page states that up front rather than letting a manager fill in a dialog
  // and read the refusal afterwards.
  const auth = useAuthState()
  const platformAdmin = Boolean(auth.identities.platformAdmin)

  // The cluster filter starts unset on purpose and the query falls back to the
  // cluster the workspace is already in, then to the control cluster: entering
  // the page used to land on an empty table because no cluster was selected yet,
  // which reads as the page being broken. The workspace's cluster is where the
  // operator was last working, and the control cluster is where the platform's
  // own tenancy lives.
  const [clusterFilter, setClusterFilter] = useState('')
  const [tenantFilter, setTenantFilter] = useState('')
  const [manageFilter, setManageFilter] = useState<SpaceManagementFilter>('')
  const [keyword, setKeyword] = useState('')

  const [formMode, setFormMode] = useState<'create' | 'onboard'>('create')
  const [spaceOpen, setSpaceOpen] = useState(false)
  const [spaceForm] = Form.useForm<SpaceForm>()
  const [limited, setLimited] = useState(true)
  // Onboarding from a row names the cluster and the namespace already: the row
  // is the namespace being adopted, and the operator picked it by clicking it.
  // Opening the same dialog from the page header has no row behind it, so both
  // fields are selections there. They are one flag rather than two because the
  // two fields are pinned together or not at all.
  const [spacePinned, setSpacePinned] = useState(false)

  const [quotaRow, setQuotaRow] = useState<SpaceRow>()
  const [quotaOpen, setQuotaOpen] = useState(false)
  const [quotaForm] = Form.useForm<SpaceQuotaForm>()
  // The edit dialog decides whether the space is bounded at all, so that a space
  // adopted without a quota can be given one and a bounded space can have it
  // removed — the same two states onboarding offers.
  const [quotaLimited, setQuotaLimited] = useState(true)

  const [metadataRow, setMetadataRow] = useState<SpaceRow>()
  const [metadataOpen, setMetadataOpen] = useState(false)
  const [metadataDocument, setMetadataDocument] = useState<KubeResource>()
  const [undo, setUndo] = useState<() => void>()
  const duplicate = (items: MetaEntry[], entry: MetaEntry) =>
    !entry.key.trim() || items.filter((v) => v.key.trim() === entry.key.trim()).length > 1
  const [labels, setLabels] = useState<MetaEntry[]>([])
  const [annotations, setAnnotations] = useState<MetaEntry[]>([])

  const [deleteRow, setDeleteRow] = useState<SpaceRow>()
  const [deleteConfirm, setDeleteConfirm] = useState('')

  const [offboardRow, setOffboardRow] = useState<SpaceRow>()
  const [offboardConfirm, setOffboardConfirm] = useState('')

  // Every dialog keeps its own last failure, and the quota list's failure is kept
  // apart from the quota dialog's: the list's says the column is incomplete, the
  // dialog's says a save was refused. The Vue 3 page showed the refusal inside the
  // dialog rather than closing over it, and an over-small quota or a name already
  // taken is exactly the kind of error the operator has to read and correct there.
  const [spaceError, setSpaceError] = useState('')
  const [quotaSaveError, setQuotaSaveError] = useState('')
  const [metadataError, setMetadataError] = useState('')
  const [deleteError, setDeleteError] = useState('')
  const [offboardError, setOffboardError] = useState('')

  const clustersQuery = useQuery({ queryKey: ['namespace-clusters'], queryFn: () => clusterApi.list({ prune: true }) })
  const clusters = clustersQuery.data?.items || []
  const control = controlCluster(clusters) || ctx.scope.controlCluster
  // `clusterFilter` empty means "not chosen yet": the page lands on the control
  // cluster's inventory, which is the useful default. `ALL_CLUSTERS` is the
  // operator explicitly asking for every cluster, so it must not fall back.
  const defaultCluster = scope.cluster || control
  const activeCluster = clusterFilter === ALL_CLUSTERS ? '' : clusterFilter || defaultCluster
  const activeClusterInfo = clusters.find((cluster) => cluster.clusterName === activeCluster)
  const activeRestricted = clusterIsRestricted(activeClusterInfo)
  // A namespace-grain member is not offered as a space target and its one
  // managed namespace is not an adoptable, unowned namespace. Both facts come
  // from the cluster record's grain, not from the row: the backend answers the
  // member's namespace as unmanaged because no tenant or project owns it.
  const restrictedClusters = new Set(clusters.filter((cluster) => clusterIsRestricted(cluster)).map((cluster) => cluster.clusterName))
  const rowIsNamespaceGrain = (row: SpaceRow) => restrictedClusters.has(row.cluster)
  const writableClusters = clusters.filter((cluster) => !clusterIsRestricted(cluster))
  const selectableWritableClusters = writableClusters.filter((cluster) => !clusterTargetUnavailable(cluster))
  const defaultFormCluster =
    [activeCluster, scope.cluster, control].find((name) =>
      name ? selectableWritableClusters.some((cluster) => cluster.clusterName === name) : false,
    ) ||
    selectableWritableClusters[0]?.clusterName ||
    ''

  const tenantsQuery = useQuery({
    queryKey: ['namespace-tenants', control],
    queryFn: () => scopeApi.list(control, 'tenants', { pageNum: 1, pageSize: 1000 }),
    enabled: Boolean(control),
  })
  const projectsQuery = useQuery({
    queryKey: ['namespace-projects', control],
    queryFn: () => scopeApi.list(control, 'projects', { pageNum: 1, pageSize: 1000 }),
    enabled: Boolean(control),
  })
  const spacesQuery = useQuery({
    queryKey: ['managed-spaces', activeCluster],
    queryFn: () => clusterApi.subnamespaces({ cluster: activeCluster, pageNum: 1, pageSize: 10000 }),
    enabled: Boolean(activeCluster),
    placeholderData: keepPreviousData,
  })
  const spaceRows: SpaceRow[] = (spacesQuery.data?.items || [])
    .map(spaceRow)
    .filter((row) => !activeCluster || row.cluster === activeCluster)
  // The backend already answers "no quota" for a managed space that holds none,
  // so only the rows it does not answer for are asked about. That keeps a page of
  // spaces the platform created and bounded to zero extra requests.
  // A structural namespace is not asked about at all: it is not a space, so "no
  // quota" is its normal state rather than a gap to report.
  const quotaTargets = spaceRows.filter((row) => !row.unmanaged && !row.quotaMissing && !structural(row) && !rowIsNamespaceGrain(row))
  // `resourcequotas` is namespaced, so there is no cluster-wide list to ask for:
  // each space's quota is read in its own namespace. The requests are capped and
  // memoised on the set of spaces, which is what keeps one page of rows behind a
  // bounded number of calls instead of one per render.
  const quotasQuery = useQuery({
    queryKey: ['space-quotas', activeCluster, quotaTargets.map((row) => `${row.namespace}:${row.tenant}:${row.project}`).join('|')],
    queryFn: () => mapWithLimit(quotaTargets, QUOTA_LIST_LIMIT, (row) => loadSpaceQuota(row)),
    enabled: quotaTargets.length > 0,
    placeholderData: keepPreviousData,
  })

  // The form's own cluster, which the header button leaves open to selection: the
  // adoptable namespaces belong to that cluster, not to the one the table is
  // filtered to.
  const formCluster = Form.useWatch('cluster', spaceForm)
  const spaceName = Form.useWatch('namespace', spaceForm)
  const inventory = useQuery({
    queryKey: ['adoption-inventory', formCluster, spaceName],
    enabled: Boolean(spaceOpen && formMode === 'onboard' && formCluster && spaceName),
    queryFn: async () =>
      Promise.all(
        ['pods', 'deployments', 'statefulsets', 'daemonsets', 'services', 'configmaps'].map(async (key) => {
          const definition = getResourceConfig(key)
          const label = definition?.shortTitle || key
          if (!definition) return { label, count: undefined }
          try {
            const data = await resourceApi.list(
              definition,
              { cluster: formCluster, namespace: spaceName },
              { pageNum: 1, pageSize: 1 },
              { silent: true },
            )
            return { label, count: data.total ?? (data.items.length ? msg('至少 1') : 0) }
          } catch {
            return { label, count: undefined }
          }
        }),
      ),
  })
  // Adoption picks a namespace that already exists and nobody owns. The backend
  // only reports unowned ones to a platform administrator, which is why this
  // dialog is reachable from that role alone; a manager sees the button refused
  // with the reason instead of an empty list they could not have filled.
  const adoptableQuery = useQuery({
    queryKey: ['adoptable-namespaces', formCluster],
    queryFn: () => clusterApi.subnamespaces({ cluster: formCluster, pageNum: 1, pageSize: 10000 }),
    enabled: spaceOpen && formMode === 'onboard' && !spacePinned && Boolean(formCluster),
  })
  const adoptable = (adoptableQuery.data?.items || [])
    .map(spaceRow)
    .filter((row) => row.unmanaged && row.cluster === formCluster && !rowIsNamespaceGrain(row))

  const tenants = tenantsQuery.data?.items || []
  const projects = projectsQuery.data?.items || []
  const quotas = quotasQuery.data || []
  const rows = spaceRows
  const matching = rows.filter(
    (row) =>
      (!tenantFilter || row.tenant === tenantFilter) &&
      spaceMatchesManagement(row, rowIsNamespaceGrain(row), manageFilter) &&
      `${row.namespace} ${row.cluster} ${row.tenant} ${row.project}`.toLowerCase().includes(keyword.trim().toLowerCase()),
  )
  // 空间和结构命名空间分开列：前者是工作负载待的地方，后者是树的中间层——
  // 项目空间建在项目命名空间之下，两者的配额与生命周期也不同。混在一张表里，
  // 运维会把「租户命名空间」当成一个可以部署的空间。
  const spaces = matching.filter((row) => row.unmanaged || !structural(row))
  const structuralRows = matching.filter((row) => !row.unmanaged && structural(row))

  const quotaListError = quotasQuery.isError ? userFacingError(quotasQuery.error) : ''
  const loadError =
    spacesQuery.isError || clustersQuery.isError || tenantsQuery.isError || projectsQuery.isError
      ? userFacingError(spacesQuery.error || clustersQuery.error || tenantsQuery.error || projectsQuery.error)
      : ''

  const invalidate = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['managed-spaces'] }),
      queryClient.invalidateQueries({ queryKey: ['space-quotas'] }),
    ])
  }

  const resetFilters = () => {
    setClusterFilter('')
    setTenantFilter('')
    setManageFilter('')
    setKeyword('')
  }

  const openSpace = (mode: 'create' | 'onboard', row?: SpaceRow) => {
    spaceForm.resetFields()
    spaceForm.setFieldsValue({
      mode,
      // In the cross-cluster view there is no cluster to inherit, and a
      // namespace-grain member cannot host the tenancy space the form writes,
      // so the form starts on a whole-cluster target.
      cluster: row?.cluster || (activeCluster && !activeRestricted ? activeCluster : '') || defaultFormCluster,
      namespace: row?.namespace || '',
      tenant: row?.tenant || '',
      project: row?.project || '',
      ...emptySpaceQuota(),
      requestsCpu: 1,
      limitsCpu: 2,
      requestsMemory: 2,
      limitsMemory: 4,
      requestsStorage: 10,
    })
    setLimited(true)
    setSpaceError('')
    setFormMode(mode)
    // A row names the cluster and the namespace it is about; the header button
    // has no row, so both stay open for selection.
    setSpacePinned(Boolean(row))
    setSpaceOpen(true)
  }

  // openQuota opens the edit dialog: the space's resource configuration, which
  // may be a quota it already holds, a quota it does not, or none at all.
  const openQuota = (row: SpaceRow) => {
    const existing = spaceQuotaOf(row, quotas)
    setQuotaRow(row)
    quotaForm.setFieldsValue({ ...emptySpaceQuota(), ...spaceQuotaFormFromHard(record(existing?.spec).hard) })
    setQuotaLimited(Boolean(existing))
    setQuotaSaveError('')
    setQuotaOpen(true)
  }

  const openOffboard = (row: SpaceRow) => {
    setOffboardRow(row)
    setOffboardConfirm('')
    setOffboardError('')
  }

  const openMetadata = async (row: SpaceRow) => {
    setUndo(undefined)
    setMetadataRow(row)
    setMetadataDocument(undefined)
    setLabels([])
    setAnnotations([])
    setMetadataError('')
    setMetadataOpen(true)
    try {
      const document = (await namespaceApi.get(row.cluster, row.namespace)) as unknown as KubeResource
      setMetadataDocument(document)
      setLabels(toEntries(document.metadata.labels))
      setAnnotations(toEntries(document.metadata.annotations))
    } catch (error) {
      void message.error(msg('空间元信息读取失败：{{0}}', userFacingError(error)))
      setMetadataOpen(false)
    }
  }

  const openDelete = (row: SpaceRow) => {
    setDeleteRow(row)
    setDeleteConfirm('')
    setDeleteError('')
  }

  const saveSpaceMutation = useMutation({
    mutationFn: async (values: SpaceForm) => {
      const project = projects.find((item) => nameOf(item) === values.project)
      if (!project || projectTenant(project) !== values.tenant || !tenants.some((t) => nameOf(t) === values.tenant))
        throw new Error(msg('请重新选择所属租户和项目'))
      if (
        values.mode === 'onboard' &&
        !spacePinned &&
        (!adoptableQuery.isSuccess ||
          adoptableQuery.isFetching ||
          !adoptable.some((r) => r.namespace === values.namespace && r.cluster === values.cluster))
      )
        throw new Error(msg('请重新读取候选空间并核对目标'))
      const payload: Record<string, unknown> = {
        cluster: values.cluster,
        space: {
          metadata: {
            name: values.namespace.trim(),
            namespace: projectNamespace(project),
            labels: { 'kubecube.io/tenant': values.tenant, 'kubecube.io/project': values.project },
          },
        },
      }
      // A space without a quota is a state both endpoints accept: an operator may
      // not want to bound a namespace whose limits are managed elsewhere. Omitting
      // the field says that; sending an empty quota would put the namespace under
      // an admission check that admits nothing.
      if (limited) {
        payload.resourceQuota = spaceQuotaResource(values.cluster, values.namespace.trim(), values.tenant, values.project, values)
      }
      return values.mode === 'onboard' ? clusterApi.onboardNamespace(payload) : namespaceApi.createQuota(payload)
    },
    onSuccess: async (_result, values) => {
      const destination = new URLSearchParams({
        tenant: values.tenant,
        project: values.project,
        cluster: values.cluster,
        namespace: values.namespace.trim(),
      })
      void message.success({
        duration: 8,
        content: (
          <>
            <span>{values.mode === 'onboard' ? msg('空间已纳管') : msg('空间已创建')}</span>{' '}
            <a href={'/control/deployments/list?' + destination.toString()}>{msg('进入空间')}</a>
          </>
        ),
      })
      setSpaceOpen(false)
      await invalidate()
    },
    onError: (error) => setSpaceError(userFacingError(error)),
  })

  // saving quota: the four states an edit can reach.
  //
  //   - unlimited and no quota    → nothing to do
  //   - unlimited and a quota     → the quota is removed, which is how a space
  //                                 goes back to being unbounded
  //   - limited and a quota       → the hard limits are merged in
  //   - limited and no quota      → one is created, which is how a space adopted
  //                                 without one gets bounded
  //
  // A removal and a create are separate requests from a patch because they are
  // separate facts: the quota's name carries the space's project, and a project
  // that changed underneath would otherwise rename the object mid-edit.
  const saveQuotaMutation = useMutation({
    mutationFn: async (values: SpaceQuotaForm) => {
      if (!quotaRow) throw new Error(msg('未选择空间'))
      const existing = spaceQuotaOf(quotaRow, quotas)

      if (!quotaLimited) {
        if (!existing) return undefined
        try {
          return await resourceApi.delete(spaceQuotaDefinition, {
            cluster: quotaRow.cluster,
            namespace: quotaRow.namespace,
            name: existing.metadata.name,
          })
        } catch (error) {
          if (isNotFound(error)) return undefined
          throw error
        }
      }

      if (existing) {
        return resourceApi.patch(
          spaceQuotaDefinition,
          { cluster: quotaRow.cluster, namespace: quotaRow.namespace, name: existing.metadata.name },
          { spec: { hard: spaceQuotaHard(values, 'edit') } },
          'merge',
        )
      }
      return resourceApi.create(
        spaceQuotaDefinition,
        { cluster: quotaRow.cluster, namespace: quotaRow.namespace },
        spaceQuotaResource(quotaRow.cluster, quotaRow.namespace, quotaRow.tenant, quotaRow.project, values),
      )
    },
    onSuccess: async () => {
      void message.success(quotaLimited ? msg('空间配额已保存') : msg('已取消空间配额'))
      setQuotaOpen(false)
      await invalidate()
    },
    onError: (error) => setQuotaSaveError(userFacingError(error)),
  })

  const saveMetadataMutation = useMutation({
    mutationFn: async () => {
      if (!metadataRow || !metadataDocument) throw new Error(msg('空间元信息尚未加载'))
      const data = structuredClone(metadataDocument)
      data.metadata.labels = entriesToObject(labels)
      data.metadata.annotations = entriesToObject(annotations)
      return namespaceApi.update(metadataRow.cluster, metadataRow.namespace, data)
    },
    onSuccess: async () => {
      void message.success(msg('空间元信息已更新'))
      setMetadataOpen(false)
      await invalidate()
    },
    onError: (error) => setMetadataError(userFacingError(error)),
  })

  const deleteMutation = useMutation({
    mutationFn: async (row: SpaceRow) => {
      // The quota goes first so the namespace does not keep an admission check
      // whose parent accounting has already been torn down. A quota that is not
      // there is the state the delete is meant to reach, so a 404 is success.
      const existing = spaceQuotaOf(row, quotas)
      if (existing) {
        try {
          await resourceApi.delete(spaceQuotaDefinition, {
            cluster: row.cluster,
            namespace: row.namespace,
            name: existing.metadata.name,
          })
        } catch (error) {
          if (!isNotFound(error)) throw error
        }
      }
      await resourceApi.delete(namespaceDefinition, { cluster: row.cluster, name: row.namespace })
    },
    onSuccess: async () => {
      void message.success(msg('空间 {{0}} 删除请求已完成', deleteRow?.namespace || ''))
      setDeleteRow(undefined)
      setDeleteConfirm('')
      await invalidate()
    },
    onError: (error) => setDeleteError(userFacingError(error)),
  })

  // Releasing a space is the inverse of onboarding: the backend removes the
  // ownership labels, the bindings warden spread into the namespace and its
  // ResourceQuota, and keeps everything the namespace holds. It asks for the same
  // confirmation a delete does, because it removes the project's reach over data
  // that stays where it is — the one difference being that nothing is destroyed.
  const offboardMutation = useMutation({
    mutationFn: async (row: SpaceRow) =>
      clusterApi.offboardNamespace({ cluster: row.cluster, space: { metadata: { name: row.namespace } } }),
    onSuccess: async (_result, row) => {
      void message.success(msg('空间 {{0}} 已取消纳管', row.namespace))
      setOffboardRow(undefined)
      setOffboardConfirm('')
      await invalidate()
    },
    onError: (error) => setOffboardError(userFacingError(error)),
  })

  // runAction dispatches a menu item. It sits after every dialog's opener so the
  // menu itself does not need to know what each action opens.
  const runAction = (action: SpaceAction, row: SpaceRow) => {
    if (action === 'onboard') openSpace('onboard', row)
    else if (action === 'offboard') openOffboard(row)
    else if (action === 'edit') openQuota(row)
    else if (action === 'metadata') void openMetadata(row)
    else openDelete(row)
  }

  const tenantFilterOptions = (tenantsQuery.data?.items || []).map((tenant) => ({
    value: nameOf(tenant),
    label: displayName(tenant),
  }))
  const priorQuota = quotaRow ? spaceQuotaOf(quotaRow, quotas) : undefined
  const priorValues = spaceQuotaFormFromHard(record(priorQuota?.spec).hard)
  const usage = spaceQuotaFormFromHard(record(priorQuota?.status).used)
  const selectedTenant = Form.useWatch('tenant', spaceForm)
  const selectedProject = Form.useWatch('project', spaceForm)
  const tenantProjects = projects.filter((project) => projectTenant(project) === selectedTenant)
  const clusterOptions = clusters.map((cluster) => clusterTargetOption(cluster, clusterTitle(cluster)))
  const formClusterOptions = writableClusters.map((cluster) => clusterTargetOption(cluster, clusterTitle(cluster)))
  // The filter's first entry is the cross-cluster view; the form's Select must
  // never offer it, or a namespace-grain member, because a space is created in
  // one whole-cluster target. A whole-cluster target that is abnormal stays in
  // the list, disabled, so the operator can see it exists without selecting it.
  const clusterFilterOptions = [{ value: ALL_CLUSTERS, label: msg('全部集群') }, ...clusterOptions]

  const clusterLabel = (row: SpaceRow) => {
    const cluster = clusters.find((item) => item.clusterName === row.cluster)
    return cluster ? clusterTitle(cluster) : row.clusterDisplayName || row.cluster
  }
  const clusterLink = (row: SpaceRow) => {
    return (
      <Button
        type="link"
        className="!h-auto max-w-full !whitespace-normal !p-0 text-left [overflow-wrap:anywhere]"
        onClick={() => void ctx.router.navigate(`/platform/cluster/${encodeURIComponent(row.cluster)}/info${ctx.router.search}`)}
      >
        {clusterLabel(row)}
      </Button>
    )
  }
  const levelTag = (row: SpaceRow) =>
    spaceOwnership(row, rowIsNamespaceGrain(row)) === 'restricted' ? (
      <Tooltip title={msg(NAMESPACE_GRAIN_SPACE_HINT)}>
        <Tag color="warning">{msg(CLUSTER_RESTRICTED_LABEL)}</Tag>
      </Tooltip>
    ) : (
      <Tag>{row.unmanaged ? msg('未纳管') : spaceLevelLabel(row.level)}</Tag>
    )
  const management = (row: SpaceRow) =>
    spaceOwnership(row, rowIsNamespaceGrain(row)) === 'restricted' ? (
      <Tooltip title={msg('由命名空间粒度成员凭据直接管理，不归属租户或项目')}>
        <span>
          <StatusBadge tone="success">{msg('已纳管')}</StatusBadge>
        </span>
      </Tooltip>
    ) : (
      <StatusBadge tone={row.unmanaged ? 'warning' : 'success'}>{row.unmanaged ? msg('待纳管') : msg('已纳管')}</StatusBadge>
    )
  const quota = (row: SpaceRow) => {
    if (spaceOwnership(row, rowIsNamespaceGrain(row)) === 'restricted') {
      return <Typography.Text type="secondary">{msg('受限成员不参与配额')}</Typography.Text>
    }
    if (row.unmanaged) return <Typography.Text type="secondary">{msg('未纳管')}</Typography.Text>
    // Structural namespaces intentionally have no quota.
    if (structural(row)) return <Typography.Text type="secondary">{msg('结构命名空间，不计配额')}</Typography.Text>
    const summary = spaceQuotaSummary(spaceQuotaOf(row, quotas))
    if (!summary.length) {
      return <Typography.Text type="secondary">{quotaListError ? msg('配额读取失败') : msg('未配置')}</Typography.Text>
    }
    return (
      <div className="grid gap-1 text-xs">
        {summary.map((entry) => (
          <span key={entry.key}>
            <strong className="font-medium text-ink-weak">{entry.label}</strong> {entry.value}
          </span>
        ))}
      </div>
    )
  }
  const columns: TableColumnsType<SpaceRow> = [
    {
      title: grouped && !compact ? msg('空间 / 集群') : msg('空间'),
      key: 'namespace',
      minWidth: grouped ? undefined : 180,
      render: (_value, row) =>
        compact ? (
          <div className="grid min-w-0 gap-1 [overflow-wrap:anywhere]">
            <strong>{row.namespace}</strong>
            <div className="flex flex-wrap items-center gap-1.5">
              {(structural(row) || row.level === 'sandbox' || rowIsNamespaceGrain(row)) && levelTag(row)}
              {!structural(row) && management(row)}
              <StatusBadge status={row.status}>{statusLabel(row.status)}</StatusBadge>
            </div>
            <div className="flex flex-wrap items-center gap-x-1.5 text-xs text-ink-weak">
              {clusterLink(row)}
              {[row.tenant, row.project].filter(Boolean).join(' / ')}
            </div>
            {!row.unmanaged && !structural(row) && (
              <div className="text-xs text-ink-weak">
                {msg('配额（已用 / 上限）')} {quota(row)}
              </div>
            )}
            <span className="text-xs text-ink-weak">{formatDate(row.creationTimestamp)}</span>
          </div>
        ) : (
          <span>
            <strong className="block">{row.namespace}</strong>
            {grouped && <span className="block">{clusterLink(row)}</span>}
            <Typography.Text type="secondary">{formatDate(row.creationTimestamp)}</Typography.Text>
          </span>
        ),
    },
    {
      title: msg('集群'),
      key: 'cluster',
      minWidth: 170,
      render: (_value, row) => (
        <span>
          {clusterLink(row)}
          {clusterLabel(row) !== row.cluster && (
            <Typography.Text type="secondary" className="block">
              {row.cluster}
            </Typography.Text>
          )}
        </span>
      ),
    },
    {
      title: grouped ? msg('层级 / 纳管') : msg('层级'),
      key: 'level',
      width: grouped ? 128 : 110,
      render: (_value, row) =>
        grouped ? (
          <div className="flex flex-wrap items-center gap-1">
            {(!row.unmanaged || structural(row)) && levelTag(row)}
            {!structural(row) && management(row)}
          </div>
        ) : (
          levelTag(row)
        ),
    },
    {
      title: msg('纳管状态'),
      key: 'unmanaged',
      width: 110,
      render: (_value, row) => management(row),
    },
    {
      title: grouped ? msg('租户 / 项目') : msg('租户'),
      key: 'tenant',
      width: grouped ? undefined : 140,
      render: (_value, row) =>
        grouped ? (
          <div>
            <div>{row.tenant || '—'}</div>
            {row.project && <span className="text-ink-weak">{row.project}</span>}
          </div>
        ) : (
          row.tenant || '—'
        ),
    },
    { title: msg('项目'), key: 'project', width: 140, dataIndex: 'project', render: (_value, row) => row.project || '—' },
    {
      title: msg('状态'),
      key: 'status',
      width: 100,
      render: (_value, row) => <StatusBadge status={row.status}>{statusLabel(row.status)}</StatusBadge>,
    },
    {
      title: msg('配额（已用 / 上限）'),
      key: 'quota',
      minWidth: grouped ? undefined : 230,
      render: (_value, row) => quota(row),
    },
    {
      title: msg('操作'),
      key: 'actions',
      width: compact ? 64 : grouped ? 128 : 150,
      render: (_value, row) => {
        const states = spaceActionStates(row, { platformAdmin, namespaceGrain: rowIsNamespaceGrain(row) })
        const metadataState = states.find((state) => state.action === 'metadata')
        const items: MenuProps['items'] = states.map((state) => {
          const label = SPACE_ACTION_LABELS[state.action]
          return {
            key: state.action,
            danger: state.action === 'delete',
            // A refused action stays on the menu, greyed and explaining itself on
            // hover. Hiding it would make the menu shorter on some rows than on
            // others and leave an operator guessing whether the action is missing
            // or merely refused.
            disabled: Boolean(state.reason),
            // `title` repeats the reason as a native tooltip: antd's own tooltip
            // needs a pointer over the label, which a disabled item makes
            // unreliable, and the native attribute also reaches assistive
            // technology without a hover.
            title: state.reason || undefined,
            label: (
              <Tooltip title={state.reason} placement="left">
                <span>{label}</span>
              </Tooltip>
            ),
            onClick: state.reason ? undefined : () => runAction(state.action, row),
          }
        })
        return (
          <Space size={0}>
            {!compact && (
              <Tooltip title={metadataState?.reason || undefined}>
                <span>
                  <Button type="link" size="small" disabled={Boolean(metadataState?.reason)} onClick={() => void openMetadata(row)}>
                    {msg('元信息')}
                  </Button>
                </span>
              </Tooltip>
            )}
            <Dropdown menu={{ items }} trigger={['click']} placement="bottomRight">
              <Button type="text" size={compact ? 'middle' : 'small'} aria-label={msg('{{0}} 更多操作', row.namespace)}>
                <MoreHorizontal size={15} />
              </Button>
            </Dropdown>
          </Space>
        )
      },
    },
  ]

  const visibleColumns = columns.filter(({ key }) => {
    if (compact) return key === 'namespace' || key === 'actions'
    return !grouped || (key !== 'cluster' && key !== 'unmanaged' && key !== 'project')
  })
  const adoptionReason = activeRestricted ? msg(NAMESPACE_GRAIN_SPACE_HINT) : platformAdmin ? '' : msg(adoptionIsAdministratorOnly)

  return (
    <div>
      <PageHeader
        breadcrumbs={[msg('平台治理'), msg('资源管理')]}
        title={msg('空间管理')}
        description={msg('查看空间的归属、配额与元信息，或纳管已有命名空间。')}
        actions={
          <>
            <Button
              icon={<RefreshCw size={14} />}
              loading={spacesQuery.isFetching || quotasQuery.isFetching || clustersQuery.isFetching}
              onClick={() => void Promise.all([spacesQuery.refetch(), quotasQuery.refetch(), clustersQuery.refetch()])}
            >
              {msg('刷新')}
            </Button>
            {/* The button stays in place and explains itself on hover rather
                than disappearing, so a manager can tell "this is refused to me"
                from "this deployment does not offer it". A disabled antd button
                swallows the pointer events its own tooltip needs, hence the
                wrapper span. */}
            <Tooltip title={adoptionReason || undefined}>
              <span>
                <Button
                  icon={<Upload size={14} />}
                  disabled={!control || !platformAdmin || activeRestricted}
                  onClick={() => openSpace('onboard')}
                  title={adoptionReason || undefined}
                >
                  {msg('纳管空间')}
                </Button>
              </span>
            </Tooltip>
            <Tooltip title={activeRestricted ? msg(NAMESPACE_GRAIN_SPACE_HINT) : undefined}>
              <span>
                <Button
                  type="primary"
                  icon={<Plus size={14} />}
                  disabled={!control || activeRestricted || !writableClusters.length}
                  onClick={() => openSpace('create')}
                  title={activeRestricted ? msg(NAMESPACE_GRAIN_SPACE_HINT) : undefined}
                >
                  {msg('创建空间')}
                </Button>
              </span>
            </Tooltip>
          </>
        }
      />
      {loadError ? (
        <Alert
          className="mb-3"
          type="error"
          showIcon
          message={msg('空间数据加载失败，当前仍显示上次成功加载的数据。')}
          description={loadError}
          action={
            <Button
              size="small"
              onClick={() => void Promise.all([clustersQuery.refetch(), spacesQuery.refetch(), projectsQuery.refetch()])}
            >
              {msg('重新加载')}
            </Button>
          }
        />
      ) : null}
      {quotaListError ? (
        <Alert
          className="mb-3"
          type="warning"
          showIcon
          message={msg('空间配额读取失败，列表中的配额一列暂不完整。')}
          description={quotaListError}
          action={
            <Button size="small" onClick={() => void quotasQuery.refetch()}>
              {msg('重试')}
            </Button>
          }
        />
      ) : null}
      {activeRestricted && activeClusterInfo ? (
        <Alert
          className="mb-3"
          type="warning"
          showIcon
          message={msg('{{0}} 是命名空间粒度成员（受限）', clusterTitle(activeClusterInfo))}
          description={msg(
            '平台仅管理命名空间「{{0}}」，不归属租户或项目；纳管、配额与释放不适用，且只有平台管理员可查看。',
            activeClusterInfo.managedNamespace || '—',
          )}
        />
      ) : null}
      <Panel>
        <PanelToolbar
          data-testid="space-list-toolbar"
          className={compact ? '[&>div:first-child]:w-full [&>div:first-child>*]:flex-[1_1_14rem]' : undefined}
          start={
            <>
              <Select
                allowClear
                className="w-56"
                loading={clustersQuery.isLoading}
                options={clusterFilterOptions}
                placeholder={msg('选择集群')}
                showSearch
                optionFilterProp="label"
                value={clusterFilter || defaultCluster || undefined}
                onChange={(value) => setClusterFilter(value || '')}
                popupMatchSelectWidth={false}
              />
              <Select
                allowClear
                className="w-44"
                options={tenantFilterOptions}
                placeholder={msg('全部租户')}
                showSearch
                optionFilterProp="label"
                value={tenantFilter || undefined}
                onChange={(value) => setTenantFilter(value || '')}
              />
              <Select
                allowClear
                className="w-36"
                options={[
                  { value: 'managed', label: msg('已纳管') },
                  { value: 'unmanaged', label: msg('未纳管') },
                ]}
                placeholder={msg('全部纳管状态')}
                value={manageFilter || undefined}
                onChange={(value) => setManageFilter((value || '') as SpaceManagementFilter)}
              />
              <div className="w-[min(320px,48vw)]">
                <Input
                  allowClear
                  prefix={<Search size={14} />}
                  placeholder={msg('搜索空间、租户或项目')}
                  value={keyword}
                  onChange={(event) => setKeyword(event.target.value)}
                />
              </div>
            </>
          }
          end={
            <Typography.Text type="secondary">
              {msg('共')} {spaces.length} {msg('个空间')}
              {structuralRows.length ? msg('，另有 {{0}} 个结构命名空间', structuralRows.length) : ''}
            </Typography.Text>
          }
        />
        <Table
          rowKey="key"
          loading={spacesQuery.isLoading || quotasQuery.isLoading}
          columns={visibleColumns}
          dataSource={spaces}
          className="[overflow-wrap:anywhere]"
          tableLayout={grouped ? 'fixed' : undefined}
          pagination={{ simple: compact, pageSize: PAGE_SIZE, hideOnSinglePage: true }}
          locale={{
            emptyText: spacesQuery.isError ? (
              msg('空间加载失败，请检查连接后重试')
            ) : matching.length ? (
              <EmptyState text={msg('没有匹配的空间')} action={<Button onClick={resetFilters}>{msg('清空筛选')}</Button>} />
            ) : activeRestricted && rows.length === 0 ? (
              <EmptyState
                text={
                  platformAdmin
                    ? msg('该命名空间粒度成员没有可展示的被管辖命名空间')
                    : msg('命名空间粒度成员仅平台管理员可查看其被管辖命名空间')
                }
              />
            ) : (
              <EmptyState
                text={activeCluster ? msg('该集群暂无空间') : msg('暂无可纳管的空间')}
                action={
                  <Button type="primary" onClick={() => openSpace('create')}>
                    {msg('创建空间')}
                  </Button>
                }
              />
            ),
          }}
        />
        {structuralRows.length ? (
          <PanelBody className="mt-4 border-t border-line pt-3.5">
            <Section
              title={msg('结构命名空间')}
              description={msg('平台自动创建，仅用于承载租户与项目层级；不要在这里部署工作负载，也不计入空间配额。')}
            >
              <Table
                rowKey="key"
                columns={visibleColumns.filter((column) => column.key !== 'actions')}
                dataSource={structuralRows}
                className="[overflow-wrap:anywhere]"
                tableLayout={grouped ? 'fixed' : undefined}
                size="small"
                pagination={false}
              />
            </Section>
          </PanelBody>
        ) : null}
      </Panel>

      <Modal
        open={spaceOpen}
        title={formMode === 'onboard' ? msg('纳管空间') : msg('创建空间')}
        width="min(780px, 95vw)"
        okText={formMode === 'onboard' ? msg('确认纳管') : msg('创建空间')}
        cancelText={msg('取消')}
        okButtonProps={{
          disabled:
            !selectedTenant ||
            !selectedProject ||
            !formCluster ||
            tenantsQuery.isError ||
            projectsQuery.isError ||
            (formMode === 'onboard' && !spacePinned && !adoptableQuery.isSuccess),
        }}
        confirmLoading={saveSpaceMutation.isPending}
        destroyOnHidden
        onCancel={() => setSpaceOpen(false)}
        onOk={() => spaceForm.submit()}
      >
        {formMode === 'onboard' ? (
          <Alert
            className="mb-4"
            type="warning"
            showIcon
            message={msg('纳管后，空间内已有资源将纳入所选项目的权限与配额管理；删除项目时该空间也可能被一并删除。')}
          />
        ) : null}
        {formMode === 'onboard' && spaceName && (
          <div className="mb-3">
            <p>
              {msg('现有资源（部分类型） ·')}{' '}
              {inventory.isFetching
                ? msg('读取中')
                : inventory.data?.map((row) => row.label + ' ' + (row.count ?? msg('未知'))).join(msg('、')) || msg('未知')}
            </p>
            {!inventory.isFetching && (inventory.isError || inventory.data?.some((row) => row.count === undefined)) && (
              <Button onClick={() => void inventory.refetch()}>{msg('重新读取资源数量')}</Button>
            )}
          </div>
        )}
        {formMode === 'onboard' && !spacePinned && adoptableQuery.isError && (
          <Alert
            type="error"
            message={msg('读取待纳管空间失败')}
            action={<Button onClick={() => void adoptableQuery.refetch()}>{msg('重试')}</Button>}
          />
        )}
        {spaceError ? <Alert className="mb-4" type="error" showIcon message={spaceError} /> : null}
        <Form form={spaceForm} layout="vertical" onFinish={(values) => saveSpaceMutation.mutate({ ...values, mode: formMode })}>
          <Form.Item name="mode" hidden>
            <Input />
          </Form.Item>
          <FieldGrid>
            <Form.Item name="cluster" label={msg('集群')} rules={[{ required: true, message: msg('请选择集群') }]}>
              <Select
                onChange={() => {
                  if (formMode === 'onboard') spaceForm.setFieldValue('namespace', '')
                }}
                showSearch
                disabled={spacePinned}
                options={formClusterOptions}
                popupMatchSelectWidth={false}
              />
            </Form.Item>
            <Form.Item
              name="namespace"
              label={formMode === 'onboard' && !spacePinned ? msg('待纳管命名空间') : msg('空间名称')}
              rules={[
                { required: true, message: formMode === 'onboard' && !spacePinned ? msg('请选择命名空间') : msg('请输入空间名称') },
                { pattern: /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/, message: msg('空间名称格式不正确') },
              ]}
            >
              {formMode === 'onboard' && !spacePinned ? (
                // Adoption takes a namespace that already exists, so the dialog
                // offers the ones this cluster holds and nobody owns rather than
                // asking for a name to be typed. An empty list is a real answer:
                // it is why the field can legitimately have nothing to select.
                <Select
                  showSearch
                  allowClear
                  loading={adoptableQuery.isLoading}
                  options={adoptable.map((row) => ({ value: row.namespace, label: row.namespace }))}
                  placeholder={adoptableQuery.isLoading ? msg('正在读取未纳管的命名空间') : msg('选择该集群下尚未纳管的命名空间')}
                  notFoundContent={
                    <Typography.Text type="secondary" className="text-xs">
                      {msg('没有可纳管的未纳管命名空间；若该集群确实没有，可改为创建新空间')}
                    </Typography.Text>
                  }
                />
              ) : (
                <Input disabled={spacePinned} placeholder={msg('小写字母、数字或中划线')} />
              )}
            </Form.Item>
            <Form.Item name="tenant" label={msg('租户')} rules={[{ required: true, message: msg('请选择租户') }]}>
              <Select
                showSearch
                options={tenants.map((tenant) => ({ value: nameOf(tenant), label: displayName(tenant) }))}
                onChange={() => {
                  // The project has to sit inside the tenant that was just chosen:
                  // an adopted namespace whose project names another tenant is
                  // refused by the backend, so the dialog clears it here instead
                  // of submitting a request it already knows is wrong.
                  spaceForm.setFieldsValue({ project: '' })
                }}
              />
            </Form.Item>
            <Form.Item name="project" label={msg('关联项目')} rules={[{ required: true, message: msg('请选择项目') }]}>
              <Select
                showSearch
                disabled={!selectedTenant}
                options={tenantProjects.map((project) => ({ value: nameOf(project), label: displayName(project) }))}
                onChange={() => {
                  // The quota's name carries the project, so it is rebuilt when the
                  // project changes rather than left pointing at the previous one.
                  spaceForm.setFieldsValue({ project: spaceForm.getFieldValue('project') })
                }}
              />
            </Form.Item>
          </FieldGrid>
          <Section
            title={msg('初始资源配额')}
            extra={<Switch checked={limited} checkedChildren={msg('设置配额')} unCheckedChildren={msg('不设配额')} onChange={setLimited} />}
            description={msg('CPU 单位为 Cores，内存和存储单位为 GiB；0 表示不限制。')}
          >
            {limited ? (
              <FieldGrid>
                {SPACE_QUOTA_FIELDS.map((entry) => (
                  <Form.Item key={entry.field} name={entry.field} label={entry.label}>
                    <InputNumber min={0} precision={entry.precision} className="w-full" />
                  </Form.Item>
                ))}
              </FieldGrid>
            ) : null}
          </Section>
          <Form.Item shouldUpdate noStyle>
            {() => (
              <p>
                {msg('提交至')} {formCluster || msg('待选集群')} / {spaceName || msg('待选空间')} · {selectedTenant || msg('待选租户')} /{' '}
                {selectedProject || msg('待选项目')} ·{' '}
                {limited
                  ? Object.entries(spaceQuotaHard(spaceForm.getFieldsValue(), 'create'))
                      .map(([key, value]) => key + ' ' + value)
                      .join(msg('、')) || msg('未设置限制')
                  : msg('不设配额')}
              </p>
            )}
          </Form.Item>
          {selectedProject ? (
            <Typography.Text type="secondary">
              {msg('项目命名空间：')} {projectNamespace(projects.find((item) => nameOf(item) === selectedProject))}
            </Typography.Text>
          ) : null}
        </Form>
      </Modal>

      <Modal
        open={quotaOpen}
        title={msg('调整配额')}
        width="min(720px, 95vw)"
        okText={msg('保存')}
        cancelText={msg('取消')}
        confirmLoading={saveQuotaMutation.isPending}
        destroyOnHidden
        onCancel={() => setQuotaOpen(false)}
        onOk={() => quotaForm.submit()}
      >
        {quotaRow ? (
          <div className="mb-4 flex items-center gap-3 rounded-md bg-lane px-3.5 py-2.5">
            {msg('空间：')} <strong>{quotaRow.namespace}</strong>
            <span className="ml-auto text-ink-weak">
              {msg('集群：')} {quotaRow.cluster}
            </span>
          </div>
        ) : null}
        {quotaRow ? (
          <p className="mb-3 mt-0 text-xs text-ink-weak">
            {msg('归属：{{0}} / {{1}}。归属与层级由纳管关系决定，在元信息中也不能改写。', quotaRow.tenant || '—', quotaRow.project || '—')}
          </p>
        ) : null}
        <div className="mb-2.5 mt-1 flex flex-wrap items-center justify-between gap-3">
          <SectionTitle>{msg('资源配额')}</SectionTitle>
          <Switch checked={quotaLimited} checkedChildren={msg('设置配额')} unCheckedChildren={msg('不设配额')} onChange={setQuotaLimited} />
        </div>
        <Alert
          className="mb-4"
          type={quotaLimited ? 'info' : 'warning'}
          showIcon
          message={
            quotaLimited
              ? quotaRow && spaceQuotaOf(quotaRow, quotas)
                ? msg('正在编辑已存在的 ResourceQuota。')
                : msg('该空间当前没有 ResourceQuota，保存时会真实创建。')
              : quotaRow && spaceQuotaOf(quotaRow, quotas)
                ? msg('保存后将删除该空间的 ResourceQuota，空间内的资源与数据不受影响。')
                : msg('该空间当前没有 ResourceQuota，无需改动。')
          }
        />
        {quotaLimited ? (
          <>
            <p className="mb-3 mt-0 text-xs text-ink-weak">
              {msg('CPU 单位为 Cores，内存和存储单位为 GiB；设为 0 会移除对应配额项。Kubernetes 会校验新配额不得小于当前用量。')}
            </p>
            {quotaSaveError ? <Alert className="mb-4" type="error" showIcon message={quotaSaveError} /> : null}
            <Form form={quotaForm} layout="vertical" onFinish={(values) => saveQuotaMutation.mutate(values)}>
              <Form.Item shouldUpdate noStyle>
                {() => {
                  const releasing = SPACE_QUOTA_FIELDS.filter((e) => priorValues[e.field] > 0 && !quotaForm.getFieldValue(e.field)).map(
                    (e) => e.label,
                  )
                  return releasing.length ? <Alert type="warning" message={msg('将解除限制 ·') + ' ' + releasing.join(msg('、'))} /> : null
                }}
              </Form.Item>
              <FieldGrid>
                {SPACE_QUOTA_FIELDS.map((entry) => (
                  <Form.Item
                    key={entry.field}
                    name={entry.field}
                    label={entry.label}
                    rules={[
                      {
                        validator: (_, n) =>
                          n > 0 && n < usage[entry.field]
                            ? Promise.reject(new Error(msg('低于当前用量') + ' ' + usage[entry.field]))
                            : Promise.resolve(),
                      },
                    ]}
                  >
                    <InputNumber min={0} precision={entry.precision} className="w-full" />
                  </Form.Item>
                ))}
              </FieldGrid>
            </Form>
          </>
        ) : (
          <>
            {quotaSaveError ? <Alert className="mb-4" type="error" showIcon message={quotaSaveError} /> : null}
            <Form
              form={quotaForm}
              layout="vertical"
              onFinish={() => saveQuotaMutation.mutate(quotaForm.getFieldsValue() as SpaceQuotaForm)}
            />
          </>
        )}
      </Modal>

      <Modal
        open={metadataOpen}
        title={msg('修改空间元信息')}
        width="min(820px, 95vw)"
        okText={msg('保存元信息')}
        cancelText={msg('取消')}
        confirmLoading={saveMetadataMutation.isPending}
        okButtonProps={{ disabled: !metadataDocument }}
        destroyOnHidden
        onCancel={() => setMetadataOpen(false)}
        onOk={() => {
          const validationError = validateEntries(labels, msg('标签')) || validateEntries(annotations, msg('注解'))
          if (validationError) {
            void message.error(validationError)
            return
          }
          saveMetadataMutation.mutate()
        }}
      >
        {metadataRow ? (
          <div className="mb-4 flex items-center gap-3 rounded-md bg-lane px-3.5 py-2.5">
            {msg('空间：')} <strong>{metadataRow.namespace}</strong>
            <span className="ml-auto text-ink-weak">
              {msg('集群：')} {metadataRow.cluster}
            </span>
          </div>
        ) : null}
        {undo && (
          <Button
            onClick={() => {
              undo()
              setUndo(undefined)
            }}
          >
            {msg('撤销上次删除')}
          </Button>
        )}
        {metadataError ? <Alert className="mb-4" type="error" showIcon message={metadataError} /> : null}
        <Spin spinning={!metadataDocument} tip={msg('正在读取空间元信息')}>
          <Section
            title={msg('标签')}
            extra={
              <Button size="small" icon={<Plus size={13} />} onClick={() => setLabels([...labels, { key: '', value: '' }])}>
                {msg('添加标签')}
              </Button>
            }
          >
            {labels.map((entry, index) => (
              <RowGrid key={`label-${index}`}>
                <Input
                  status={duplicate(labels, entry) ? 'error' : undefined}
                  aria-invalid={duplicate(labels, entry)}
                  title={duplicate(labels, entry) ? msg('键为空或重复') : undefined}
                  value={entry.key}
                  placeholder={msg('键')}
                  disabled={PROTECTED_SPACE_LABELS.has(entry.key)}
                  onChange={(event) =>
                    setLabels(labels.map((item, itemIndex) => (itemIndex === index ? { ...item, key: event.target.value } : item)))
                  }
                />
                <Input
                  value={entry.value}
                  placeholder={msg('值')}
                  onChange={(event) =>
                    setLabels(labels.map((item, itemIndex) => (itemIndex === index ? { ...item, value: event.target.value } : item)))
                  }
                />
                <Button
                  type="text"
                  danger
                  aria-label={msg('删除标签')}
                  icon={<Minus size={14} />}
                  disabled={PROTECTED_SPACE_LABELS.has(entry.key)}
                  onClick={() => {
                    setUndo(() => () => setLabels((prev) => [...prev.slice(0, index), entry, ...prev.slice(index)]))
                    setLabels(labels.filter((_item, i) => i !== index))
                  }}
                />
              </RowGrid>
            ))}
            {labels.length ? null : <Typography.Text type="secondary">{msg('暂无标签')}</Typography.Text>}
            {labels.some((entry) => PROTECTED_SPACE_LABELS.has(entry.key)) ? (
              <span className="block text-xs text-ink-weak">{msg('带有命名空间归属的标签由平台维护，不能在此修改。')}</span>
            ) : null}
          </Section>
          <Section
            className="mt-4"
            title={msg('注解')}
            extra={
              <Button size="small" icon={<Plus size={13} />} onClick={() => setAnnotations([...annotations, { key: '', value: '' }])}>
                {msg('添加注解')}
              </Button>
            }
          >
            {annotations.map((entry, index) => (
              <RowGrid key={`annotation-${index}`}>
                <Input
                  status={duplicate(annotations, entry) ? 'error' : undefined}
                  aria-invalid={duplicate(annotations, entry)}
                  title={duplicate(annotations, entry) ? msg('键为空或重复') : undefined}
                  value={entry.key}
                  placeholder={msg('键')}
                  onChange={(event) =>
                    setAnnotations(
                      annotations.map((item, itemIndex) => (itemIndex === index ? { ...item, key: event.target.value } : item)),
                    )
                  }
                />
                <Input
                  value={entry.value}
                  placeholder={msg('值')}
                  onChange={(event) =>
                    setAnnotations(
                      annotations.map((item, itemIndex) => (itemIndex === index ? { ...item, value: event.target.value } : item)),
                    )
                  }
                />
                <Button
                  type="text"
                  danger
                  aria-label={msg('删除注解')}
                  icon={<Minus size={14} />}
                  onClick={() => {
                    setUndo(() => () => setAnnotations((prev) => [...prev.slice(0, index), entry, ...prev.slice(index)]))
                    setAnnotations(annotations.filter((_item, i) => i !== index))
                  }}
                />
              </RowGrid>
            ))}
            {annotations.length ? null : <Typography.Text type="secondary">{msg('暂无注解')}</Typography.Text>}
          </Section>
        </Spin>
      </Modal>

      <Modal
        open={Boolean(offboardRow)}
        title={msg('取消纳管')}
        width="min(540px, 94vw)"
        okText={msg('确认取消纳管')}
        cancelText={msg('取消')}
        okButtonProps={{ danger: true, disabled: offboardConfirm !== offboardRow?.namespace }}
        confirmLoading={offboardMutation.isPending}
        destroyOnHidden
        onCancel={() => {
          setOffboardRow(undefined)
          setOffboardConfirm('')
          setOffboardError('')
        }}
        onOk={() => (offboardRow ? offboardMutation.mutate(offboardRow) : undefined)}
      >
        <Alert
          type="warning"
          showIcon
          message={msg(
            '取消纳管后，“{{0}}”将不再属于 {{1}}，项目成员将无法再访问其中的资源。',
            offboardRow?.namespace || '',
            offboardRow?.project || msg('该项目'),
          )}
        />
        <p className="text-sm text-ink-weak">{msg('空间中的资源与数据不会被删除，ResourceQuota 会被移除；需要时可重新纳管回项目。')}</p>
        {offboardError ? <Alert className="mt-4" type="error" showIcon message={offboardError} /> : null}
        <div className="mt-4 grid gap-2">
          <p className="m-0">
            {msg('请输入空间名称')} <strong>{offboardRow?.namespace}</strong> {msg('以确认：')}
          </p>
          <Input
            autoComplete="off"
            placeholder={msg('输入完整空间名称')}
            value={offboardConfirm}
            onChange={(event) => setOffboardConfirm(event.target.value)}
            onPressEnter={() => {
              if (offboardRow && offboardConfirm === offboardRow.namespace) offboardMutation.mutate(offboardRow)
            }}
          />
        </div>
      </Modal>

      <Modal
        open={Boolean(deleteRow)}
        title={msg('删除空间')}
        width="min(540px, 94vw)"
        okText={msg('确认永久删除')}
        cancelText={msg('取消')}
        okButtonProps={{ danger: true, disabled: deleteConfirm !== deleteRow?.namespace }}
        confirmLoading={deleteMutation.isPending}
        destroyOnHidden
        onCancel={() => {
          setDeleteRow(undefined)
          setDeleteConfirm('')
          setDeleteError('')
        }}
        onOk={() => (deleteRow ? deleteMutation.mutate(deleteRow) : undefined)}
      >
        <Alert type="error" showIcon message={msg('删除空间“{{0}}”将删除其中的全部资源，且无法撤销。', deleteRow?.namespace || '')} />
        {deleteError ? <Alert className="mt-4" type="error" showIcon message={deleteError} /> : null}
        <div className="mt-4 grid gap-2">
          <p className="m-0">
            {msg('请输入空间名称')} <strong>{deleteRow?.namespace}</strong> {msg('以确认：')}
          </p>
          <Input
            autoComplete="off"
            placeholder={msg('输入完整空间名称')}
            value={deleteConfirm}
            onChange={(event) => setDeleteConfirm(event.target.value)}
            onPressEnter={() => {
              if (deleteRow && deleteConfirm === deleteRow.namespace) deleteMutation.mutate(deleteRow)
            }}
          />
        </div>
      </Modal>
    </div>
  )
}
