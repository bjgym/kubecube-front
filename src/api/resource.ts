import { request } from './http'
import { createLogConfig, deleteLogConfig, getLogConfig, listLogConfigs, replaceLogConfig } from './logconfig'
import type { KubeResource, ListResponse, PaginationQuery } from '@/types/api'

export interface ResourceContext {
  cluster: string
  namespace?: string
  name?: string
}

export interface ResourceDefinition {
  plural: string
  kind: string
  group?: string
  version: string
  namespaced: boolean
}

/** One served version and the kubernetes minor span that covers it. */
export interface CatalogVersionSpan {
  version: string
  minServer?: number
  maxServer?: number
}

/** One logical resource as the platform's resource catalogue records it. */
export interface CatalogResource extends ResourceDefinition {
  versions: CatalogVersionSpan[]
}

export interface ResourceCatalog {
  total: number
  items: CatalogResource[]
}

export interface ExternalAccessPort {
  protocol: string
  servicePort: number
  servicePortName?: string
  externalPort?: number
}

export type ExternalAccessPortUpdate = Pick<ExternalAccessPort, 'protocol' | 'servicePort'> &
  ({ externalPort: number } | { externalPort?: never })

export interface PodLogLine {
  timestamp: string
  content: string
}

export interface PodLogSelection {
  referencePoint: {
    timestamp: string
    lineNum: number
  }
  offsetFrom: number
  offsetTo: number
  logFilePosition: 'beginning' | 'end'
}

export interface PodLogInfo {
  podName: string
  containerName: string
  initContainerName?: string
  fromDate?: string
  toDate?: string
  truncated?: boolean
}

export interface PodLogDetails {
  info: PodLogInfo
  selection: PodLogSelection
  logs: PodLogLine[]
}

export interface PodLogQuery {
  containerName: string
  offsetFrom: number
  offsetTo: number
  referenceTimestamp: string
  referenceLineNum: number
  logFilePosition: 'beginning' | 'end'
  previous: boolean
}

/**
 * Resolves the version to speak for one logical resource against the
 * catalogue the platform serves, given a cluster's minor.
 *
 * The catalogue carries birth-to-removal spans per served version (a beta
 * entry with maxServer 20, its stable successor from 21), so a cluster
 * running 1.19 gets the spelling its own apiserver answers and a cluster on
 * 1.28 stops being offered the one that was removed. The answer is not a
 * guess: a resource with no covering version errors, and the caller decides
 * how to say so — the resolver never falls back to a literal.
 *
 * `clusterMinor` comes from the cluster's own record (its capability
 * profile); `catalog` is read once per console session and reused.
 */

/**
 * Reads the cluster minor a console needs for version resolution, out of the
 * cluster's capability profile. Answers undefined when the cluster has not
 * reported one — the resolver then keeps the catalogue's newest spelling,
 * which is the right default for a cluster whose age is unknown.
 */
export function clusterMinorFromProfile(profile?: { serverVersion?: { minor?: string; gitVersion?: string } }): number | undefined {
  const raw = profile?.serverVersion?.minor ?? profile?.serverVersion?.gitVersion?.split('.')[1]
  if (raw === undefined) return undefined
  const n = Number.parseInt(String(raw).replace(/\+$/, ''), 10)
  return Number.isNaN(n) ? undefined : n
}

export function resolveResourceVersion(
  catalog: ResourceCatalog | undefined,
  definition: ResourceDefinition,
  clusterMinor: number | undefined,
): { version: string } | { error: string } {
  const spanOf = (v: string): number => {
    // v1, v1beta1, v2alpha3 — the numeric minor in the spelling.
    const m = /v(\d+)/.exec(v)
    return m ? Number(m[1]) : 0
  }

  const row = catalog?.items.find((item) => (item.group ?? '') === (definition.group ?? '') && item.kind === definition.kind)
  if (!row || row.versions.length === 0) {
    // No recorded fact: return the definition's own version untouched — a
    // table silent about a resource is not a table overruling it.
    return { version: definition.version || 'v1' }
  }

  const minor = clusterMinor ?? 0
  const covering = row.versions.filter((v) => (v.minServer ?? 0) <= minor && ((v.maxServer ?? 0) === 0 || minor <= (v.maxServer ?? 0)))
  const pool = covering.length > 0 ? covering : row.versions

  if (pool.length === 0) {
    return { error: `no recorded version of ${definition.kind} serves kubernetes 1.${minor}` }
  }

  // Stable spelling wins where versions overlap mid-removal.
  const stable = pool.filter((v) => /^v\d+$/.test(v.version))
  const chosen = (stable.length > 0 ? stable : pool).reduce((best, v) => (spanOf(v.version) > spanOf(best.version) ? v : best), pool[0])
  return { version: chosen.version }
}

export function resourcePath(definition: ResourceDefinition, context: ResourceContext, includeName = false): string {
  const groupPath = definition.group ? `/apis/${definition.group}/${definition.version}` : `/api/${definition.version}`
  const namespacePath = definition.namespaced ? `/namespaces/${encodeURIComponent(context.namespace || '')}` : ''
  const namePath = includeName && context.name ? `/${encodeURIComponent(context.name)}` : ''
  return `/api/v1/cube/proxy/clusters/${encodeURIComponent(context.cluster)}${groupPath}${namespacePath}/${definition.plural}${namePath}`
}

function externalAccessPath(cluster: string, namespace: string, name: string): string {
  return `/api/v1/cube/extend/clusters/${encodeURIComponent(cluster)}/namespaces/${encodeURIComponent(namespace)}/externalAccess/${encodeURIComponent(name)}`
}

export function pvcPodsPath(cluster: string, namespace: string, name: string): string {
  return `/api/v1/cube/extend/clusters/${encodeURIComponent(cluster)}/namespaces/${encodeURIComponent(namespace)}/pvcworkloads/${encodeURIComponent(name)}`
}

export interface PvcPodsResponse {
  pods: Array<KubeResource & { reason?: string }>
  total: number
}

export interface EndpointAddress {
  ip?: string
  hostname?: string
  nodeName?: string
  targetRef?: { kind?: string; name?: string; namespace?: string }
}

export interface EndpointSubset {
  addresses?: EndpointAddress[]
  notReadyAddresses?: EndpointAddress[]
  ports?: Array<{ name?: string; port?: number; protocol?: string }>
}

export interface EndpointsResource {
  metadata?: { name?: string }
  subsets?: EndpointSubset[]
}

const endpointsDefinition: ResourceDefinition = {
  plural: 'endpoints',
  kind: 'Endpoints',
  version: 'v1',
  namespaced: true,
}

const isLogConfig = (definition: ResourceDefinition) => definition.kind === 'LogConfig'

/**
 * Reads the platform's resource catalogue: the version facts the console no
 * longer carries in code. A definition asked of it returns with the group and
 * version the table records for the cluster style in hand — the caller picks
 * a version span from the row, not a literal.
 */
export const resourceCatalogApi = {
  get: (options?: { silent?: boolean }) => request<ResourceCatalog>({ url: '/api/v1/cube/resources/catalog', silent: options?.silent }),
}

export const resourceApi = {
  list: (definition: ResourceDefinition, context: ResourceContext, params?: Partial<PaginationQuery>, options?: { silent?: boolean }) =>
    isLogConfig(definition)
      ? listLogConfigs(context, params)
      : request<ListResponse<KubeResource>>({ url: resourcePath(definition, context), params, silent: options?.silent }),
  get: (definition: ResourceDefinition, context: ResourceContext) =>
    isLogConfig(definition) ? getLogConfig(context) : request<KubeResource>({ url: resourcePath(definition, context, true) }),
  create: (definition: ResourceDefinition, context: ResourceContext, data: unknown) =>
    isLogConfig(definition)
      ? createLogConfig(context, data as KubeResource)
      : request<KubeResource>({ url: resourcePath(definition, context), method: 'POST', data }),
  replace: (definition: ResourceDefinition, context: ResourceContext, data: unknown, yaml = false) =>
    isLogConfig(definition)
      ? replaceLogConfig(context, data as KubeResource)
      : request<KubeResource>({
          url: resourcePath(definition, context, true),
          method: 'PUT',
          data,
          headers: yaml ? { 'Content-Type': 'application/yaml' } : undefined,
        }),
  patch: (
    definition: ResourceDefinition,
    context: ResourceContext,
    data: unknown,
    strategy: 'strategic' | 'merge' | 'json' = 'strategic',
  ) => {
    const contentTypes = {
      strategic: 'application/strategic-merge-patch+json',
      merge: 'application/merge-patch+json',
      json: 'application/json-patch+json',
    }
    return request<KubeResource>({
      url: resourcePath(definition, context, true),
      method: 'PATCH',
      data,
      headers: { 'Content-Type': contentTypes[strategy] },
    })
  },
  delete: (definition: ResourceDefinition, context: ResourceContext) =>
    isLogConfig(definition) ? deleteLogConfig(context) : request<void>({ url: resourcePath(definition, context, true), method: 'DELETE' }),
  getExternalAccess: (cluster: string, namespace: string, name: string) =>
    request<ExternalAccessPort[]>({ url: externalAccessPath(cluster, namespace, name) }),
  setExternalAccess: (cluster: string, namespace: string, name: string, data: ExternalAccessPortUpdate[]) =>
    request<void>({ url: externalAccessPath(cluster, namespace, name), method: 'POST', data }),
  pvcPods: (cluster: string, namespace: string, name: string) => request<PvcPodsResponse>({ url: pvcPodsPath(cluster, namespace, name) }),
  serviceEndpoints: (cluster: string, namespace: string, name: string) =>
    request<EndpointsResource>({ url: resourcePath(endpointsDefinition, { cluster, namespace, name }, true) }),
  deployYaml: (cluster: string, data: unknown, dryRun = false) =>
    request<unknown>({
      url: `/api/v1/cube/extend/clusters/${encodeURIComponent(cluster)}/yaml/deploy`,
      method: 'POST',
      data,
      params: dryRun ? { dryRun: true } : undefined,
    }),
  podLogs: (cluster: string, namespace: string, pod: string, params: PodLogQuery) =>
    request<PodLogDetails>({
      url: `/api/v1/cube/extend/clusters/${encodeURIComponent(cluster)}/namespaces/${encodeURIComponent(namespace)}/logs/${encodeURIComponent(pod)}`,
      params,
    }),
  evictPod: (cluster: string, namespace: string, name: string, data?: unknown) =>
    request<void>({
      url: `/api/v1/cube/proxy/clusters/${encodeURIComponent(cluster)}/api/v1/namespaces/${encodeURIComponent(namespace)}/pods/${encodeURIComponent(name)}/eviction`,
      method: 'POST',
      data,
    }),
}

export async function environmentAnchorUID(env: { id: string; cluster: string; namespace: string; uid?: string; anchor_uid?: string }) {
  if (env.anchor_uid || env.uid) return env.anchor_uid || env.uid
  const anchor = await resourceApi.get(
    { plural: 'agentenvironments', kind: 'AgentEnvironment', group: 'app.kubecube.io', version: 'v1', namespaced: true },
    { cluster: env.cluster, namespace: env.namespace, name: env.id },
  )
  return anchor.metadata?.uid
}
