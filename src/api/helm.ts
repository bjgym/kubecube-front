import { request } from './http'

export interface HelmScope {
  tenant: string
  project: string
  cluster: string
  namespace: string
}
export type Values = Record<string, unknown>
export type SourceType = 'git' | 'https' | 'oci' | 'offline'
export interface Repository {
  name: string
  type: SourceType
  url: string
  enabled: boolean
  credential?: string
  digest?: string
  projects?: string[]
  synced?: boolean
  updated?: string
}
export interface SourceSelection {
  repo: string
  refType?: 'branch' | 'tag' | 'commit'
  ref?: string
  commit?: string
  path?: string
  chart?: string
  version?: string
  valuesFile?: string
  digest?: string
}
export interface ChartEntry {
  name: string
  path: string
  description: string
  version: string
  appVersion: string
  valuesFiles?: string[]
}
export interface Catalog {
  ref?: string
  branches?: string[]
  tags?: string[]
  commit?: string
  charts?: ChartEntry[]
}
export interface Resolved {
  selection: SourceSelection
  values?: Values
  defaults?: Values
}
export type Owner = 'workspace' | 'group' | 'platform' | 'external' | 'delivery' | 'unmanaged'
export interface Member {
  status?: string
  ready?: number
  desired?: number
  kind: string
  name: string
  namespace: string
  apiVersion: string
}
export interface Release {
  ready?: number
  desired?: number
  name: string
  namespace: string
  chart: string
  version: string
  appVersion: string
  revision: number
  status: string
  uid: string
  updated: string
  owner: Owner
  source?: SourceSelection
  values?: Values
  defaults?: Values
  sourceValues?: Values
  manifest?: string
  resources?: Member[]
}
export interface ReleaseEvent {
  time: string
  type: string
  reason: string
  message: string
  object: string
}
export interface Permissions {
  write: boolean
  admin: boolean
  approve: boolean
  values: boolean
}
export interface Inventory {
  items: Release[]
  permissions: Permissions
}
export type Action = 'install' | 'upgrade' | 'update' | 'rollback' | 'uninstall'
export interface Operation {
  action: Action
  name: string
  uid?: string
  revision?: number
  targetRevision?: number
  source?: SourceSelection
  values?: Values
}
export interface ChangeItem {
  apiVersion?: string
  namespace?: string
  events?: string[]
  deletePolicies?: string[]
  kind: string
  name: string
  action: 'add' | 'modify' | 'delete' | 'keep' | 'unchanged'
}
export type Phase = 'preview' | 'pending' | 'approved' | 'executing' | 'succeeded' | 'failed' | 'rejected' | 'stale'
export interface Change {
  id: string
  action: Action | 'adopt' | 'detach'
  name: string
  namespace: string
  cluster: string
  requester: string
  status: Phase
  revision: number
  targetRevision?: number
  source?: SourceSelection
  previousSource?: SourceSelection
  approval: boolean
  created: string
  updated: string
  reviewer?: string
  executor?: string
  note?: string
  comment?: string
  message?: string
  plan?: { digest: string; version: string; changes?: ChangeItem[]; hooks?: ChangeItem[]; before?: Values; after?: Values }
}
export interface Policy {
  requireApproval: boolean
  protectedNamespaces: string[]
}
export interface RepoInput extends Repository {
  data?: string
}
export type Command = 'submit' | 'approve' | 'reject' | 'execute'
export interface Decision {
  digest?: string
  note?: string
  confirm?: string
  comment?: string
}
interface Items<T> {
  items: T[]
}
type Saved = { ok: boolean }
const base = '/api/v1/cube/helm'
const id = encodeURIComponent
function get<T>(url: string, params?: unknown, signal?: AbortSignal) {
  return request<T>({ url: base + url, method: 'GET', params, signal, silent: true })
}
function post<T>(url: string, scope?: HelmScope, data?: unknown, method = 'POST', signal?: AbortSignal) {
  return request<T>({
    url: base + url,
    method,
    params: scope,
    data,
    signal,
    silent: true,
    timeout: url.startsWith('/changes/') ? 520000 : url === '/preview' ? 180000 : 90000,
  })
}
export const helmApi = {
  projectRepositories: (tenant: string, project: string, signal?: AbortSignal) =>
    request<Items<{ id: number; name: string; display_name?: string; repo_url: string }>>({
      url: '/api/v1/agentenv/v1/projects',
      params: { tenant, project },
      signal,
      silent: true,
    }),
  releases: (scope: HelmScope, signal?: AbortSignal) => get<Inventory>('/releases', scope, signal),
  detail: (scope: HelmScope, name: string, revision = 0, signal?: AbortSignal) =>
    get<Release>('/releases/' + id(name), { ...scope, revision }, signal),
  history: (scope: HelmScope, name: string, signal?: AbortSignal) =>
    get<Items<Release>>('/releases/' + id(name) + '/history', scope, signal),
  events: (scope: HelmScope, name: string, signal?: AbortSignal) =>
    get<Items<ReleaseEvent>>('/releases/' + id(name) + '/events', scope, signal),
  resource: (scope: HelmScope, name: string, member: Member, signal?: AbortSignal) =>
    get<{ object: Values }>(
      '/releases/' + id(name) + '/resource',
      { ...scope, kind: member.kind, resourceName: member.name, apiVersion: member.apiVersion },
      signal,
    ),
  ownership: (scope: HelmScope, r: Release, manage: boolean) =>
    post<Saved>('/releases/' + id(r.name) + '/ownership', scope, { manage, uid: r.uid, revision: r.revision }),
  repositories: (scope: HelmScope, signal?: AbortSignal) => get<Items<Repository>>('/repositories', scope, signal),
  catalog: (scope: HelmScope, selection: SourceSelection, signal?: AbortSignal) =>
    post<Catalog>('/catalog', scope, selection, 'POST', signal),
  resolve: (scope: HelmScope, selection: SourceSelection, signal?: AbortSignal) =>
    post<Resolved>('/resolve', scope, selection, 'POST', signal),
  preview: (scope: HelmScope, operation: Operation) => post<Change>('/preview', scope, operation),
  changes: (scope: HelmScope, signal?: AbortSignal) => get<Items<Change>>('/changes', scope, signal),
  change: (scope: HelmScope, key: string, signal?: AbortSignal) => get<Change>('/changes/' + id(key), scope, signal),
  decide: (scope: HelmScope, key: string, command: Command, input: Decision) =>
    post<Change>('/changes/' + id(key) + '/' + command, scope, input),
  sources: (signal?: AbortSignal) => get<Items<Repository>>('/admin/repositories', undefined, signal),
  test: (repo: RepoInput) => post<Saved>('/admin/repositories/test', undefined, repo),
  save: (repo: RepoInput) => post<Saved>('/admin/repositories/' + id(repo.name), undefined, repo, 'PUT'),
  sync: (name: string) => post<Saved>('/admin/repositories/' + id(name) + '/sync'),
  remove: (name: string) => post<Saved>('/admin/repositories/' + id(name), undefined, undefined, 'DELETE'),
  policy: (signal?: AbortSignal) => get<Policy>('/admin/policy', undefined, signal),
  setPolicy: (value: Policy) => post<Saved>('/admin/policy', undefined, value, 'PUT'),
}
