import { msg } from '@/shell/i18n/messages'
import { Context, Service } from '@deepseek-ai/cordis'
import { createContext, useContext, useSyncExternalStore } from 'react'
import { clusterApi, type Subnamespace } from '@/api/cluster'
import { userApi } from '@/api/auth'
import { clusterAccessScope } from '@/domain/cluster-grain'
import { clusterTargetUnavailable } from '@/domain/cluster-target'
import { namespaceProject, namespaceTenant, workspaceNamespace } from '@/domain/tenancy'
import { mergeScopeQuery } from '@/router/scope-query'
import { scopeChangePath, scopeChangeQuery, type ScopeField } from '@/router/scope-transition'
import type { ClusterInfo, KubeResource, NamespaceInfo } from '@/types/api'

export interface ScopeSnapshot {
  tenant: string
  project: string
  cluster: string
  namespace: string
}

export interface ScopeQuery {
  tenant?: string
  project?: string
  cluster?: string
  namespace?: string
}

export interface ScopeState extends ScopeSnapshot {
  // The operator chose 全部空间. namespace stays empty; views that only address
  // one namespace keep their guard, while list views that can aggregate do so.
  allNamespaces: boolean
  tenants: KubeResource[]
  projects: KubeResource[]
  clusters: ClusterInfo[]
  namespaces: NamespaceInfo[]
  permissions: Record<string, boolean>
  loading: boolean
  initialized: boolean
  error: string | null
  readonly replacement?: string
}

// A pending scope change can outlive the language in which it was requested.
type ScopeData = ScopeState & { unavailable?: ScopeQuery }

// The URL value for 全部空间; a Kubernetes namespace name cannot contain underscores.
export const ALL_NAMESPACES = '__all__'

const scopeKeys = ['tenant', 'project', 'cluster', 'namespace'] as const
const resourcePermissions = [
  'dashboards',
  'deployments',
  'statefulsets',
  'daemonsets',
  'cronjobs',
  'jobs',
  'pods',
  'services',
  'ingresses',
  'persistentvolumeclaims',
  'secrets',
  'configmaps',
  'poddisruptionbudgets',
  'customresourcedefinitions',
]

const EMPTY_STATE: ScopeState = Object.freeze({
  tenant: '',
  project: '',
  cluster: '',
  namespace: '',
  allNamespaces: false,
  tenants: [],
  projects: [],
  clusters: [],
  namespaces: [],
  permissions: {},
  loading: false,
  initialized: false,
  error: null,
})

export class ScopeService extends Service {
  static readonly provide = 'scope'

  private state: ScopeData = EMPTY_STATE
  private readonly listeners = new Set<() => void>()
  private generation = 0
  private applying: Promise<void> | null = null
  private lastSearch = ''

  constructor(ctx: Context) {
    super(ctx, 'scope')
    this.lastSearch = this.ctx.root.router?.search ?? ''
    const unsubscribe = this.ctx.root.router?.subscribe(() => {
      const search = this.ctx.root.router.search
      if (search === this.lastSearch) return
      this.lastSearch = search
      void this.applyRouteScope(readScopeQuery(search))
    })
    ctx.effect(() => () => unsubscribe?.())
  }

  get tenant(): string {
    return this.state.tenant
  }

  get project(): string {
    return this.state.project
  }

  get cluster(): string {
    return this.state.cluster
  }

  get namespace(): string {
    return this.state.namespace
  }

  get controlClusters(): ClusterInfo[] {
    return this.state.clusters.filter((item) => !item.isMemberCluster)
  }

  get controlCluster(): string {
    return this.controlClusters[0]?.clusterName || ''
  }

  get activeClusters(): ClusterInfo[] {
    return this.state.clusters.filter((item) => !clusterTargetUnavailable(item))
  }

  get currentTenant(): KubeResource | undefined {
    return this.state.tenants.find((item) => item.metadata.name === this.state.tenant)
  }

  get currentProject(): KubeResource | undefined {
    return this.state.projects.find((item) => item.metadata.name === this.state.project)
  }

  get currentCluster(): ClusterInfo | undefined {
    return this.state.clusters.find((item) => item.clusterName === this.state.cluster)
  }

  get query(): ScopeQuery {
    return Object.fromEntries(
      scopeKeys.flatMap((key) => {
        const value = scopeStateValue(this.state, key)
        return value ? [[key, value]] : []
      }),
    )
  }

  get key(): string {
    return scopeKeys.map((key) => scopeStateValue(this.state, key)).join('/')
  }

  list(): ScopeState {
    return this.state
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  initialize(query: ScopeQuery = readScopeQuery(this.ctx.root.router?.search ?? '')): Promise<void> {
    return this.loadAll(query)
  }

  applyRouteScope(query: ScopeQuery = readScopeQuery(this.ctx.root.router?.search ?? '')): Promise<void> {
    if (this.applying) return this.applying.then(() => this.applyRouteScope(query))
    if (this.state.initialized && scopeKeys.every((key) => !query[key] || query[key] === scopeStateValue(this.state, key))) {
      return Promise.resolve()
    }
    const run = this.loadAll(query)
    this.applying = run
    return run.finally(() => {
      if (this.applying === run) this.applying = null
    })
  }

  acceptReplacement() {
    if (this.state.replacement && !this.state.loading && !this.state.error) {
      this.update({ unavailable: undefined })
      this.commitQuery()
    }
  }

  refresh(): Promise<void> {
    return this.loadAll(this.state.error || this.state.replacement ? readScopeQuery(this.ctx.root.router?.search ?? '') : this.query)
  }

  /**
   * A scope change is transactional: it navigates first and only records the
   * new scope once the router and its leave guards have accepted the target.
   *
   * `scope-transition.ts` chooses the destination and drops dependent scope
   * values that no longer apply.
   *
   * The store used to write the new state, commit the query and then force the
   * navigation through the guards. A dirty editor's refusal therefore arrived
   * after the scope and the URL had already changed, and the force discarded
   * the form the prompt was protecting. Navigation now runs with the guards in
   * charge; when they refuse, nothing is written and the URL is untouched.
   */
  private async changeScope(field: ScopeField, value: string): Promise<boolean> {
    const router = this.ctx.root.router
    if (!router) return false
    const next = scopeChangeQuery(field, value, this.state)
    const resolved = router.resolve(router.path)
    const path = scopeChangePath(field, { path: router.path, params: resolved?.params || {} })
    const search = new URLSearchParams(next).toString()
    const accepted = await router.navigate(`${path}${search ? `?${search}` : ''}`)
    if (!accepted) return false
    // The router subscription may have started loading the new scope already;
    // awaiting it here keeps the caller's completion tied to the loaded state.
    await this.applyRouteScope(next)
    return true
  }

  async setTenant(value: string): Promise<void> {
    await this.changeScope('tenant', value)
  }

  async setProject(value: string): Promise<void> {
    await this.changeScope('project', value)
  }

  async setCluster(value: string): Promise<void> {
    await this.changeScope('cluster', value)
  }

  async setNamespace(value: string): Promise<void> {
    await this.changeScope('namespace', value)
  }

  canWrite(resource: string): boolean {
    return this.state.permissions[resource] === true
  }

  reset(): void {
    this.generation += 1
    this.state = EMPTY_STATE
    this.applying = null
    this.notify()
  }

  private async loadAll(requested: ScopeQuery): Promise<void> {
    const user = this.ctx.root.auth?.user
    if (!user) {
      this.reset()
      return
    }
    const current = ++this.generation
    this.update({ loading: true, error: null, permissions: {}, unavailable: undefined })
    try {
      await Promise.all([this.loadClusters(requested.cluster), this.loadTenants(requested.tenant)])
      if (current !== this.generation) return
      await this.loadProjects(requested.project)
      if (current !== this.generation) return
      await this.loadNamespaces(requested.namespace)
      if (!this.state.namespaces.length && !requested.cluster) {
        for (const candidate of this.activeClusters) {
          if (candidate.clusterName === this.state.cluster) continue
          this.update({ cluster: candidate.clusterName })
          await this.loadNamespaces(requested.namespace)
          if (this.state.namespaces.length) break
        }
      }
      await this.loadPermissions()
      if (current === this.generation) {
        const mismatches = scopeKeys.filter((key) => requested[key] && requested[key] !== scopeStateValue(this.state, key))
        const unavailable = mismatches.length ? Object.fromEntries(mismatches.map((key) => [key, requested[key]])) : undefined
        this.update({ initialized: true, unavailable })
        if (!unavailable) this.commitQuery()
      }
    } catch (error) {
      if (current === this.generation) this.update({ error: errorMessage(error) })
    } finally {
      if (current === this.generation) this.update({ loading: false })
    }
  }

  private async loadTenants(requested?: string): Promise<void> {
    const user = this.ctx.root.auth?.user
    if (!user) return
    const response = await userApi.tenants(user.AccountId)
    const tenants = response.items || []
    const selected = choose(tenants, requested || this.state.tenant, (item) => item.metadata.name)
    this.update({ tenants, tenant: selected?.metadata.name || '' })
  }

  private async loadProjects(requested?: string): Promise<void> {
    const user = this.ctx.root.auth?.user
    if (!user || !this.state.tenant) {
      this.update({ projects: [], project: '' })
      return
    }
    const response = await userApi.projects(user.AccountId, this.state.tenant)
    const projects = response.items || []
    const selected = choose(projects, requested || this.state.project, (item) => item.metadata.name)
    this.update({ projects, project: selected?.metadata.name || '' })
  }

  private async loadClusters(requested?: string): Promise<void> {
    const response = await clusterApi.list({ prune: true })
    const clusters = response.items || []
    // Abnormal clusters stay in the scope picker as disabled options, but the
    // scope itself still lands only on a cluster that can be used.
    const selectable = clusters.filter((item) => !clusterTargetUnavailable(item))
    const selected = choose(selectable, requested || this.state.cluster, (item) => item.clusterName)
    this.update({ clusters, cluster: selected?.clusterName || '' })
  }

  private async loadNamespaces(requested?: string): Promise<void> {
    if (!this.state.cluster) {
      this.update({ namespaces: [], namespace: '', allNamespaces: false })
      return
    }
    try {
      const cluster = this.state.clusters.find((item) => item.clusterName === this.state.cluster)
      const namespaces =
        clusterAccessScope(cluster) === 'namespace' ? await this.loadNamespaceGrainNamespaces() : await this.loadTenancyNamespaces()
      if (requested === ALL_NAMESPACES) {
        this.update({ namespaces, namespace: '', allNamespaces: true })
        return
      }
      const selected = choose(namespaces, requested || this.state.namespace, (item) => item.metadata.name)
      this.update({ namespaces, namespace: selected?.metadata.name || '', allNamespaces: false })
    } catch (error) {
      this.update({ namespaces: [], namespace: '', allNamespaces: false, permissions: {} })
      throw new Error(msg('命名空间读取失败 ·') + ' ' + this.state.cluster + ' · ' + errorMessage(error), { cause: error })
    }
  }

  /**
   * A namespace-grain member's credential can read only its managed namespace.
   * The proxy namespace list is cluster-scoped and forbidden for that
   * credential, so the grain-aware inventory endpoint answers instead. It
   * returns the managed namespace only to a platform administrator, which is
   * also the only console user the pivot admits to the member.
   */
  private async loadNamespaceGrainNamespaces(): Promise<NamespaceInfo[]> {
    const response = await clusterApi.subnamespaces({
      cluster: this.state.cluster,
      pageNum: 1,
      pageSize: 10000,
    })
    return (response.items || []).map((item) => ({ ...item.namespaceBody, cluster: this.state.cluster }))
  }

  private async loadTenancyNamespaces(): Promise<NamespaceInfo[]> {
    const response = await clusterApi.subnamespaces({
      cluster: this.state.cluster,
      tenant: this.state.tenant,
      pageNum: 1,
      pageSize: 10000,
    })
    return (response.items || [])
      .filter((item) => namespaceMatchesScope(item, this.state.tenant, this.state.project))
      .map((item) => ({ ...item.namespaceBody, cluster: this.state.cluster }))
  }

  private async loadPermissions(): Promise<void> {
    if (!this.state.cluster || !this.state.namespace) {
      this.update({ permissions: {} })
      return
    }
    try {
      const permissions = await userApi.permissions({
        cluster: this.state.cluster,
        infos: resourcePermissions.map((resource) => ({
          resource,
          operator: 'write',
          namespace: this.state.namespace,
        })),
      })
      this.update({ permissions })
    } catch {
      this.update({ permissions: {} })
    }
  }

  /**
   * Rewrites the scope keys and keeps everything else the URL carries.
   *
   * A list page's `keyword`, a detail page's selected container and any other
   * route-specific query used to be dropped the moment the scope changed: the
   * whole query string was rebuilt from the four scope keys. Only the keys this
   * service owns are replaced now.
   */
  private commitQuery(): void {
    const router = this.ctx.root.router
    if (!router) return
    const nextSearch = mergeScopeQuery(router.search, {
      tenant: this.state.tenant,
      project: this.state.project,
      cluster: this.state.cluster,
      namespace: scopeStateValue(this.state, 'namespace'),
    })
    if (nextSearch === router.search) return
    this.lastSearch = nextSearch
    // Canonicalizing the URL to the scope that is already loaded is not a user
    // navigation; a leave guard that has not unmounted yet must not intercept
    // it (that would prompt for a change the operator already confirmed).
    void router.replace(`${router.path}${nextSearch}`, { preserveQuery: false, force: true })
  }

  private update(patch: Partial<ScopeData>): void {
    const next: ScopeData = {
      ...this.state,
      ...patch,
      get replacement() {
        return scopeReplacementMessage(this)
      },
    }
    this.state = Object.freeze(next)
    this.notify()
  }

  private notify(): void {
    for (const listener of this.listeners) listener()
  }
}

export const ScopeContext = createContext<ScopeService | null>(null)

export function useScopeState(): ScopeState {
  const service = useContext(ScopeContext)
  if (!service) throw new Error('useScopeState must be used inside ScopeContext.Provider')
  return useSyncExternalStore(
    (listener) => service.subscribe(listener),
    () => service.list(),
  )
}

function choose<T>(items: T[], requested: string | undefined, value: (item: T) => string): T | undefined {
  return items.find((item) => value(item) === requested) ?? items[0]
}

function namespaceMatchesScope(item: Subnamespace, tenant: string, project: string): boolean {
  const namespace = item.namespaceBody
  if (!namespace) return false
  const labels = namespace.metadata?.labels || {}
  if (!workspaceNamespace(labels)) return false
  return (
    ownershipMatches(namespaceTenant(labels), item.tenant || '', tenant) &&
    ownershipMatches(namespaceProject(labels), item.project || '', project)
  )
}

// The inventory carries the ownership both as top-level fields and as the
// namespace labels. Either signal may identify the owner; a present signal
// that disagrees with the selected scope always excludes the namespace.
function ownershipMatches(label: string, field: string, expected: string): boolean {
  if (!expected) return true
  if (label && label !== expected) return false
  if (field && field !== expected) return false
  return label === expected || field === expected
}

function scopeReplacementMessage(state: ScopeData): string | undefined {
  if (!state.unavailable) return undefined
  const names = { tenant: msg('租户'), project: msg('项目'), cluster: msg('集群'), namespace: msg('命名空间') }
  const requested = state.unavailable
  return scopeKeys
    .filter((key) => requested[key])
    .map((key) => msg('{{0}} {{1}} 不可用，当前候选 {{2}}', names[key], requested[key], scopeStateValue(state, key) || msg('未选择')))
    .join(msg('。'))
}

function scopeStateValue(state: ScopeState, key: (typeof scopeKeys)[number]): string {
  return key === 'namespace' && state.allNamespaces ? ALL_NAMESPACES : state[key]
}

function readScopeQuery(search: string): ScopeQuery {
  const params = new URLSearchParams(search)
  return Object.fromEntries(
    scopeKeys.flatMap((key) => {
      const value = params.get(key)
      return value ? [[key, value]] : []
    }),
  )
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    scope: ScopeService
  }
}
