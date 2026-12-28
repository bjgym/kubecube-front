import { msg } from '@/shell/i18n/messages'
// Same-origin API client (implementation plan §9.5). The component never sees a token: the
// browser sends the HttpOnly session cookie, `credentials: 'same-origin'` keeps it on this
// origin, and every mutating request carries the two headers the backend requires. Errors
// keep the stable `reason` and never expose the upstream response body.
import type { NetmgmtContext } from './context'
import {
  normalizeCalicoList,
  normalizeCapabilities,
  normalizeClusters,
  normalizeExplain,
  normalizeExposure,
  normalizeGraph,
  normalizeImpact,
  normalizeNamespaces,
  normalizePolicies,
  normalizePolicyDetail,
  normalizeWorkloads,
  normalizeWriteResponse,
  toDeleteRequest,
  toWriteRequest,
} from './normalize'
import type {
  Capabilities,
  CalicoList,
  ClusterInfo,
  DeleteRequest,
  ErrorEnvelope,
  ExplainResponse,
  ExposureResponse,
  GraphResponse,
  ImpactRequest,
  ImpactResponse,
  NamespaceInfo,
  PolicyDetail,
  PolicyListItem,
  PreviewDigests,
  WorkloadItem,
  WriteRequest,
  WriteResponse,
} from './types'

// The analyse query shape and the reserved Calico resource names are declared here so the
// path builders stay the single source of truth for every route.
export type CalicoPolicyName = 'globalnetworkpolicies' | 'clusternetworkpolicies'

export interface ExplainQueryParams {
  scope: 'namespace' | 'cluster'
  namespace?: string
  from: string
  to: string
  port?: string
  protocol?: string
}

export interface AnalysisQuery {
  scope: 'namespace' | 'cluster'
  namespace?: string
}

export class ApiError extends Error {
  readonly status: number
  readonly reason: string
  readonly details: Record<string, unknown>

  constructor(status: number, reason: string, message: string, details: Record<string, unknown> = {}) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.reason = reason
    this.details = details
  }
}

/** Build a query string from defined values only; no token or credential ever goes here. */
export function toQueryString(params: Record<string, string | undefined>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') {
      search.set(key, value)
    }
  }
  const query = search.toString()
  return query ? `?${query}` : ''
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE'
  query?: Record<string, string | undefined>
  body?: unknown
  signal?: AbortSignal
}

export interface RequestOptionsOverride {
  onUnauthorized?: () => void
}

function baseUrl(context: NetmgmtContext): string {
  return context.apiBase.replace(/\/+$/, '')
}

async function requestRaw(
  context: NetmgmtContext,
  path: string,
  options: RequestOptions = {},
  hooks: RequestOptionsOverride = {},
): Promise<unknown> {
  const method = options.method ?? 'GET'
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (method !== 'GET') {
    headers['Content-Type'] = 'application/json'
    // CSRF companion header for every real write (plan §9.5).
    headers['X-KubeCube-Netmgmt'] = 'v1'
  }
  const response = await fetch(`${baseUrl(context)}${path}${toQueryString(options.query ?? {})}`, {
    method,
    headers,
    credentials: 'same-origin',
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    signal: options.signal,
  })
  if (!response.ok) {
    if (response.status === 401) hooks.onUnauthorized?.()
    throw await errorFromResponse(response)
  }
  if (response.status === 204) {
    return null
  }
  const text = await response.text()
  if (!text) {
    return null
  }
  try {
    return JSON.parse(text) as unknown
  } catch {
    throw new ApiError(response.status, 'UPSTREAM_HEADER_INVALID', msg('服务返回了非 JSON 响应，无法安全解释'), {})
  }
}

async function errorFromResponse(response: Response): Promise<ApiError> {
  let body: Partial<ErrorEnvelope & WriteResponse> | undefined
  try {
    body = (await response.json()) as Partial<ErrorEnvelope>
  } catch {
    body = undefined
  }
  // Go's finishUpsert/finishDelete return the write result itself on non-2xx.
  // Keep all its fields, including the UID and resource version of applied writes.
  const write = typeof body?.writeState === 'string' ? body : undefined
  const rawReason = body?.reason || write?.details?.reason
  const reason = typeof rawReason === 'string' && rawReason ? rawReason : 'HTTP_ERROR'
  const message = typeof body?.message === 'string' && body.message ? body.message : msg('请求失败（HTTP {{0}}）', response.status)
  const rawDetails = write ?? body?.details
  const details = rawDetails !== null && typeof rawDetails === 'object' ? (rawDetails as Record<string, unknown>) : {}
  return new ApiError(response.status, reason, message, details)
}

/** The fresh preview a 409/422 response may carry under details.preview. */
export function previewFromError(error: unknown): ImpactResponse | null {
  if (!(error instanceof ApiError)) {
    return null
  }
  const preview = error.details.preview
  if (preview === null || typeof preview !== 'object' || Array.isArray(preview)) {
    return null
  }
  return normalizeImpact(preview)
}

/**
 * Both a top-level write result and an error envelope may carry the machine state.
 */
export function writeResponseFromError(error: unknown): WriteResponse | null {
  if (!(error instanceof ApiError)) {
    return null
  }
  if (typeof error.details.writeState !== 'string') {
    return null
  }
  return normalizeWriteResponse(error.details)
}

export interface ApiClient {
  health(signal?: AbortSignal): Promise<boolean>
  listClusters(signal?: AbortSignal): Promise<ClusterInfo[]>
  listNamespaces(cluster: string, signal?: AbortSignal): Promise<NamespaceInfo[]>
  listWorkloads(cluster: string, query: AnalysisQuery, signal?: AbortSignal): Promise<WorkloadItem[]>
  listPolicies(cluster: string, namespace: string, signal?: AbortSignal): Promise<PolicyListItem[]>
  getPolicy(cluster: string, namespace: string, name: string, signal?: AbortSignal): Promise<PolicyDetail>
  listCalico(cluster: string, kind: CalicoPolicyName, signal?: AbortSignal): Promise<CalicoList>
  graph(cluster: string, query: AnalysisQuery, signal?: AbortSignal): Promise<GraphResponse>
  exposure(cluster: string, query: AnalysisQuery, signal?: AbortSignal): Promise<ExposureResponse>
  explain(cluster: string, query: ExplainQueryParams, signal?: AbortSignal): Promise<ExplainResponse>
  impact(cluster: string, body: ImpactRequest, signal?: AbortSignal): Promise<ImpactResponse>
  capabilities(cluster: string, namespace?: string, signal?: AbortSignal): Promise<Capabilities>
  createPolicy(cluster: string, namespace: string, candidate: Record<string, unknown>, preview: PreviewDigests): Promise<WriteResponse>
  updatePolicy(
    cluster: string,
    namespace: string,
    name: string,
    candidate: Record<string, unknown>,
    preview: PreviewDigests,
  ): Promise<WriteResponse>
  deletePolicy(cluster: string, namespace: string, name: string, preview: PreviewDigests): Promise<WriteResponse>
}

function clusterPath(cluster: string): string {
  return `/v1/clusters/${encodeURIComponent(cluster)}`
}

function namespacePath(cluster: string, namespace: string): string {
  return `${clusterPath(cluster)}/namespaces/${encodeURIComponent(namespace)}`
}

function policyPath(cluster: string, namespace: string, name?: string): string {
  const base = `${namespacePath(cluster, namespace)}/policies`
  return name === undefined ? base : `${base}/${encodeURIComponent(name)}`
}

/** Build the client bound to one element context. The context is fixed for the element life. */
export function createApi(context: NetmgmtContext, hooks: RequestOptionsOverride = {}): ApiClient {
  return {
    async health(signal) {
      const response = await fetch(`${baseUrl(context)}/healthz`, {
        credentials: 'same-origin',
        headers: { Accept: 'text/plain' },
        signal,
      })
      return response.ok
    },
    async listClusters(signal) {
      return normalizeClusters(await requestRaw(context, '/v1/clusters', { signal }, hooks))
    },
    async listNamespaces(cluster, signal) {
      return normalizeNamespaces(await requestRaw(context, `${clusterPath(cluster)}/namespaces`, { signal }, hooks))
    },
    async listWorkloads(cluster, query, signal) {
      const raw = await requestRaw(context, `${clusterPath(cluster)}/workloads`, { query: { ...query }, signal }, hooks)
      return normalizeWorkloads(raw, query.namespace)
    },
    async listPolicies(cluster, namespace, signal) {
      return normalizePolicies(await requestRaw(context, policyPath(cluster, namespace), { signal }, hooks))
    },
    async getPolicy(cluster, namespace, name, signal) {
      return normalizePolicyDetail(await requestRaw(context, policyPath(cluster, namespace, name), { signal }, hooks))
    },
    async listCalico(cluster, kind, signal) {
      return normalizeCalicoList(await requestRaw(context, `${clusterPath(cluster)}/calico/${kind}`, { signal }, hooks))
    },
    async graph(cluster, query, signal) {
      return normalizeGraph(
        await requestRaw(
          context,
          `${clusterPath(cluster)}/graph`,
          {
            query: { scope: query.scope, namespace: query.namespace },
            signal,
          },
          hooks,
        ),
      )
    },
    async exposure(cluster, query, signal) {
      return normalizeExposure(
        await requestRaw(
          context,
          `${clusterPath(cluster)}/exposure`,
          {
            query: { scope: query.scope, namespace: query.namespace },
            signal,
          },
          hooks,
        ),
      )
    },
    async explain(cluster, query, signal) {
      return normalizeExplain(
        await requestRaw(
          context,
          `${clusterPath(cluster)}/explain`,
          {
            query: {
              scope: query.scope,
              namespace: query.namespace,
              from: query.from,
              to: query.to,
              port: query.port,
              protocol: query.protocol,
            },
            signal,
          },
          hooks,
        ),
      )
    },
    async impact(cluster, body, signal) {
      return normalizeImpact(await requestRaw(context, `${clusterPath(cluster)}/impact`, { method: 'POST', body, signal }, hooks))
    },
    async capabilities(cluster, namespace, signal) {
      return normalizeCapabilities(
        await requestRaw(
          context,
          `${clusterPath(cluster)}/capabilities`,
          {
            query: { namespace },
            signal,
          },
          hooks,
        ),
      )
    },
    async createPolicy(cluster, namespace, candidate, preview) {
      const body: WriteRequest = toWriteRequest('create', candidate, preview)
      return normalizeWriteResponse(await requestRaw(context, policyPath(cluster, namespace), { method: 'POST', body }, hooks))
    },
    async updatePolicy(cluster, namespace, name, candidate, preview) {
      const body: WriteRequest = toWriteRequest('update', candidate, preview)
      return normalizeWriteResponse(await requestRaw(context, policyPath(cluster, namespace, name), { method: 'PUT', body }, hooks))
    },
    async deletePolicy(cluster, namespace, name, preview) {
      const body: DeleteRequest = toDeleteRequest(preview)
      return normalizeWriteResponse(await requestRaw(context, policyPath(cluster, namespace, name), { method: 'DELETE', body }, hooks))
    },
  }
}

/** Build the `from`/`to` workload identity strings the explain query expects. */
export function workloadQueryValue(kind: string, namespace: string, name: string): string {
  return `${kind}/${namespace}/${name}`
}
