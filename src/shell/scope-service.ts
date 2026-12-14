import { Context, Service } from '@deepseek-ai/cordis'
import { createContext, useContext, useSyncExternalStore } from 'react'
import { clusterApi, namespaceApi } from '@/api/cluster'
import { userApi } from '@/api/auth'
import { namespaceLabelSelector, workspaceNamespace } from '@/domain/tenancy'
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
  tenants: KubeResource[]
  projects: KubeResource[]
  clusters: ClusterInfo[]
  namespaces: NamespaceInfo[]
  permissions: Record<string, boolean>
  loading: boolean
  initialized: boolean
  error: string | null
}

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

  private state: ScopeState = EMPTY_STATE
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
    return this.state.clusters.filter((item) => item.status === 'normal' || !item.status)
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
    return Object.fromEntries(scopeKeys.flatMap((key) => (this.state[key] ? [[key, this.state[key]]] : [])))
  }

  get key(): string {
    return scopeKeys.map((key) => this.state[key]).join('/')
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
    if (this.state.initialized && scopeKeys.every((key) => !query[key] || query[key] === this.state[key])) {
      return Promise.resolve()
    }
    const run = this.loadAll(query)
    this.applying = run
    return run.finally(() => {
      if (this.applying === run) this.applying = null
    })
  }

  refresh(): Promise<void> {
    return this.loadAll({
      tenant: this.state.tenant,
      project: this.state.project,
      cluster: this.state.cluster,
      namespace: this.state.namespace,
    })
  }

  /**
   * A scope change navigates where the change leaves the operator.
   *
   * Tenant and project changes drop the dependent scope and return to the
   * workspace overview; a cluster change or a change made on a resource detail
   * or editor page returns to that resource's list, because the detail page's
   * object belongs to the scope that was just left. `scope-transition.ts` owns
   * that decision and the query it produces.
   */
  private navigateFor(field: ScopeField, value: string): void {
    const router = this.ctx.root.router
    if (!router) return
    const next = scopeChangeQuery(field, value, this.state)
    const resolved = router.resolve(router.path)
    const path = scopeChangePath(field, { path: router.path, params: resolved?.params || {} })
    void router.navigate(`${path}?${new URLSearchParams(next).toString()}`, { force: true })
  }

  async setTenant(value: string): Promise<void> {
    this.update({ tenant: value, project: '', namespace: '', permissions: {} })
    this.commitQuery()
    this.navigateFor('tenant', value)
    await this.loadChildren()
  }

  async setProject(value: string): Promise<void> {
    this.update({ project: value, namespace: '', permissions: {} })
    this.commitQuery()
    this.navigateFor('project', value)
    await this.loadChildren()
  }

  async setCluster(value: string): Promise<void> {
    this.update({ cluster: value, namespace: '', permissions: {} })
    this.commitQuery()
    this.navigateFor('cluster', value)
    await this.loadChildren()
  }

  async setNamespace(value: string): Promise<void> {
    this.update({ namespace: value })
    this.commitQuery()
    this.navigateFor('namespace', value)
    await this.loadPermissions()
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
    this.update({ loading: true, error: null })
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
        this.update({ initialized: true })
        this.commitQuery()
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
    const selectable = clusters.filter((item) => item.status === 'normal' || !item.status)
    const selected = choose(selectable, requested || this.state.cluster, (item) => item.clusterName)
    this.update({ clusters, cluster: selected?.clusterName || '' })
  }

  private async loadNamespaces(requested?: string): Promise<void> {
    if (!this.state.cluster) {
      this.update({ namespaces: [], namespace: '' })
      return
    }
    try {
      const response = await namespaceApi.list(this.state.cluster, {
        labelSelector: namespaceLabelSelector(this.state.tenant, this.state.project),
      })
      const namespaces = (response.items || [])
        .filter((item) => workspaceNamespace(item.metadata.labels))
        .map((item) => ({ ...item, cluster: this.state.cluster }))
      const selected = choose(namespaces, requested || this.state.namespace, (item) => item.metadata.name)
      this.update({ namespaces, namespace: selected?.metadata.name || '' })
    } catch {
      this.update({ namespaces: [], namespace: '' })
    }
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

  private async loadChildren(): Promise<void> {
    const user = this.ctx.root.auth?.user
    if (!user) return
    this.update({ loading: true, error: null })
    try {
      await this.loadProjects(this.state.project)
      await this.loadNamespaces(this.state.namespace)
      await this.loadPermissions()
      this.update({ initialized: true })
      this.commitQuery()
    } catch (error) {
      this.update({ error: errorMessage(error) })
    } finally {
      this.update({ loading: false })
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
      namespace: this.state.namespace,
    })
    if (nextSearch === router.search) return
    this.lastSearch = nextSearch
    void router.replace(`${router.path}${nextSearch}`, { preserveQuery: false })
  }

  private update(patch: Partial<ScopeState>): void {
    this.state = Object.freeze({ ...this.state, ...patch })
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
