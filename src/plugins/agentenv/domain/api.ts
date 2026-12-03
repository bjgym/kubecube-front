import type {
  AuditLog,
  CreateEnvironmentPayload,
  CreateLLMKeyPayload,
  CreateMCPSessionPayload,
  CreateMiddlewareInstancePayload,
  E2ERun,
  EnvironmentFilter,
  EnvironmentInstance,
  EnvironmentStatus,
  EnvironmentTemplate,
  ExposeEnvironmentPayload,
  GatewayItem,
  LLMProvider,
  LLMProviderPayload,
  LLMVirtualKey,
  ListEnvelope,
  MCPSession,
  MiddlewareInstance,
  MiddlewareInstanceStatus,
  MiddlewareTemplate,
  NetworkRouteItem,
  ResetEnvironmentPayload,
  Setting,
  StartRunPayload,
} from './types'

export class ApiError extends Error {
  readonly status: number
  readonly code: string

  constructor(status: number, code: string, message: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
  }
}

export interface AgentEnvApiHooks {
  onUnauthorized?: () => void
}

interface RequestOptions {
  signal?: AbortSignal
}

function toQueryString(params: Record<string, string | undefined>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, value)
  }
  const query = search.toString()
  return query ? `?${query}` : ''
}

export class AgentEnvApi {
  readonly base: string
  private readonly hooks: AgentEnvApiHooks

  constructor(apiBase: string, hooks: AgentEnvApiHooks = {}) {
    this.base = apiBase.replace(/\/+$/, '') || '/api/v1/agentenv'
    this.hooks = hooks
  }

  private async request<T>(method: string, path: string, body?: unknown, options: RequestOptions = {}): Promise<T> {
    const response = await fetch(`${this.base}${path}`, {
      method,
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: options.signal,
    })
    if (response.status === 204) return undefined as T

    const text = await response.text()
    let parsed: Record<string, unknown> = {}
    if (text) {
      try {
        parsed = JSON.parse(text) as Record<string, unknown>
      } catch {
        if (!response.ok) throw new ApiError(response.status, 'HTTP_ERROR', text)
      }
    }
    if (!response.ok) {
      if (response.status === 401) this.hooks.onUnauthorized?.()
      const code = typeof parsed.code === 'string' ? parsed.code : 'HTTP_ERROR'
      const message = typeof parsed.error === 'string' ? parsed.error : `请求失败（HTTP ${response.status}）`
      throw new ApiError(response.status, code, message)
    }
    return parsed as T
  }

  listClusters(options?: RequestOptions): Promise<ListEnvelope<{ clusterName: string; isMemberCluster?: boolean }>> {
    return this.request('GET', '/v1/clusters', undefined, options)
  }

  listNamespaces(cluster: string, options?: RequestOptions): Promise<ListEnvelope<string>> {
    return this.request('GET', `/v1/clusters/${encodeURIComponent(cluster)}/namespaces`, undefined, options)
  }

  listServices(cluster: string, namespace: string, options?: RequestOptions): Promise<ListEnvelope<Record<string, unknown>>> {
    return this.request(
      'GET',
      `/v1/clusters/${encodeURIComponent(cluster)}/namespaces/${encodeURIComponent(namespace)}/services`,
      undefined,
      options,
    )
  }

  listEnvironments(filter: EnvironmentFilter, options?: RequestOptions): Promise<ListEnvelope<EnvironmentInstance>> {
    const query = toQueryString({
      cluster: filter.cluster,
      namespace: filter.namespace,
      tenant: filter.tenant,
      project: filter.project,
      owner: filter.owner,
      include_deleted: filter.includeDeleted ? 'true' : undefined,
    })
    return this.request('GET', `/v1/environments${query}`, undefined, options)
  }

  createEnvironment(payload: CreateEnvironmentPayload): Promise<EnvironmentInstance> {
    return this.request('POST', '/v1/environments', payload)
  }

  getEnvironment(envId: string, options?: RequestOptions): Promise<EnvironmentInstance> {
    return this.request('GET', `/v1/environments/${encodeURIComponent(envId)}`, undefined, options)
  }

  getEnvironmentStatus(envId: string, options?: RequestOptions): Promise<EnvironmentStatus> {
    return this.request('GET', `/v1/environments/${encodeURIComponent(envId)}/status`, undefined, options)
  }

  resetEnvironment(envId: string, payload: ResetEnvironmentPayload): Promise<EnvironmentInstance> {
    return this.request('POST', `/v1/environments/${encodeURIComponent(envId)}/reset`, payload)
  }

  deleteEnvironment(envId: string): Promise<void> {
    return this.request('DELETE', `/v1/environments/${encodeURIComponent(envId)}`)
  }

  exposeEnvironment(envId: string, payload: ExposeEnvironmentPayload): Promise<unknown> {
    return this.request('POST', `/v1/environments/${encodeURIComponent(envId)}/expose`, payload)
  }

  unexposeEnvironment(envId: string, endpointId: string): Promise<void> {
    return this.request('DELETE', `/v1/environments/${encodeURIComponent(envId)}/expose/${encodeURIComponent(endpointId)}`)
  }

  listEnvTemplates(options?: RequestOptions): Promise<ListEnvelope<EnvironmentTemplate>> {
    return this.request('GET', '/v1/env-templates', undefined, options)
  }

  getEnvTemplate(id: number, options?: RequestOptions): Promise<EnvironmentTemplate> {
    return this.request('GET', `/v1/env-templates/${id}`, undefined, options)
  }

  createEnvTemplate(payload: Partial<EnvironmentTemplate>): Promise<EnvironmentTemplate> {
    return this.request('POST', '/v1/env-templates', payload)
  }

  updateEnvTemplate(id: number, payload: Partial<EnvironmentTemplate>): Promise<EnvironmentTemplate> {
    return this.request('PUT', `/v1/env-templates/${id}`, payload)
  }

  deleteEnvTemplate(id: number): Promise<void> {
    return this.request('DELETE', `/v1/env-templates/${id}`)
  }

  listMiddlewareTemplates(options?: RequestOptions): Promise<ListEnvelope<MiddlewareTemplate>> {
    return this.request('GET', '/v1/middleware/templates', undefined, options)
  }

  getMiddlewareTemplate(id: number, options?: RequestOptions): Promise<MiddlewareTemplate> {
    return this.request('GET', `/v1/middleware/templates/${id}`, undefined, options)
  }

  createMiddlewareTemplate(payload: Partial<MiddlewareTemplate>): Promise<MiddlewareTemplate> {
    return this.request('POST', '/v1/middleware/templates', payload)
  }

  updateMiddlewareTemplate(id: number, payload: Partial<MiddlewareTemplate>): Promise<MiddlewareTemplate> {
    return this.request('PUT', `/v1/middleware/templates/${id}`, payload)
  }

  deleteMiddlewareTemplate(id: number): Promise<void> {
    return this.request('DELETE', `/v1/middleware/templates/${id}`)
  }

  seedMiddlewareTemplates(): Promise<{ imported: number; skipped: number }> {
    return this.request('POST', '/v1/middleware/templates/seed', {})
  }

  renderMiddlewareTemplate(
    id: number,
    payload: { name: string; namespace: string; spec?: Record<string, unknown> },
  ): Promise<{ manifest: string }> {
    return this.request('POST', `/v1/middleware/templates/${id}/render`, payload)
  }

  listMiddlewareInstances(cluster?: string, options?: RequestOptions): Promise<ListEnvelope<MiddlewareInstance>> {
    const query = toQueryString({ cluster })
    return this.request('GET', `/v1/middleware/instances${query}`, undefined, options)
  }

  createMiddlewareInstance(payload: CreateMiddlewareInstancePayload): Promise<MiddlewareInstance> {
    return this.request('POST', '/v1/middleware/instances', payload)
  }

  getMiddlewareInstance(
    id: number,
    options?: RequestOptions,
  ): Promise<MiddlewareInstance & { connection?: MiddlewareInstanceStatus['connection']; manifest?: string }> {
    return this.request('GET', `/v1/middleware/instances/${id}`, undefined, options)
  }

  deployMiddlewareInstance(id: number): Promise<MiddlewareInstance> {
    return this.request('POST', `/v1/middleware/instances/${id}/deploy`, {})
  }

  getMiddlewareStatus(id: number, options?: RequestOptions): Promise<MiddlewareInstanceStatus> {
    return this.request('GET', `/v1/middleware/instances/${id}/status`, undefined, options)
  }

  deleteMiddlewareInstance(id: number): Promise<void> {
    return this.request('DELETE', `/v1/middleware/instances/${id}`)
  }

  listGateways(options?: RequestOptions): Promise<ListEnvelope<GatewayItem>> {
    return this.request('GET', '/v1/gateways', undefined, options)
  }

  getGateway(id: number, options?: RequestOptions): Promise<GatewayItem> {
    return this.request('GET', `/v1/gateways/${id}`, undefined, options)
  }

  createGateway(payload: Record<string, unknown>): Promise<GatewayItem> {
    return this.request('POST', '/v1/gateways', payload)
  }

  updateGateway(id: number, payload: Record<string, unknown>): Promise<GatewayItem> {
    return this.request('PUT', `/v1/gateways/${id}`, payload)
  }

  deployGateway(id: number, payload: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    return this.request('POST', `/v1/gateways/${id}/deploy`, payload)
  }

  undeployGateway(id: number, payload: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    return this.request('POST', `/v1/gateways/${id}/undeploy`, payload)
  }

  deleteGateway(id: number): Promise<void> {
    return this.request('DELETE', `/v1/gateways/${id}`)
  }

  listNetworks(options?: RequestOptions): Promise<ListEnvelope<NetworkRouteItem>> {
    return this.request('GET', '/v1/networks', undefined, options)
  }

  getNetwork(id: number, options?: RequestOptions): Promise<NetworkRouteItem> {
    return this.request('GET', `/v1/networks/${id}`, undefined, options)
  }

  createNetwork(payload: Record<string, unknown>): Promise<NetworkRouteItem> {
    return this.request('POST', '/v1/networks', payload)
  }

  updateNetwork(id: number, payload: Record<string, unknown>): Promise<NetworkRouteItem> {
    return this.request('PUT', `/v1/networks/${id}`, payload)
  }

  activateNetwork(id: number, payload: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    return this.request('POST', `/v1/networks/${id}/activate`, payload)
  }

  deleteNetwork(id: number): Promise<void> {
    return this.request('DELETE', `/v1/networks/${id}`)
  }

  listMCPSessions(envId: string, options?: RequestOptions): Promise<ListEnvelope<MCPSession>> {
    return this.request('GET', `/v1/environments/${encodeURIComponent(envId)}/mcp-sessions`, undefined, options)
  }

  createMCPSession(envId: string, payload: CreateMCPSessionPayload): Promise<MCPSession> {
    return this.request('POST', `/v1/environments/${encodeURIComponent(envId)}/mcp-sessions`, payload)
  }

  revokeMCPSession(envId: string, sessionId: string): Promise<void> {
    return this.request('DELETE', `/v1/environments/${encodeURIComponent(envId)}/mcp-sessions/${encodeURIComponent(sessionId)}`)
  }

  listLLMProviders(options?: RequestOptions): Promise<ListEnvelope<LLMProvider>> {
    return this.request('GET', '/v1/llm/providers', undefined, options)
  }

  getLLMProvider(id: number, options?: RequestOptions): Promise<LLMProvider> {
    return this.request('GET', `/v1/llm/providers/${id}`, undefined, options)
  }

  createLLMProvider(payload: LLMProviderPayload & { api_key: string }): Promise<LLMProvider> {
    return this.request('POST', '/v1/llm/providers', payload)
  }

  updateLLMProvider(id: number, payload: LLMProviderPayload): Promise<LLMProvider> {
    return this.request('PUT', `/v1/llm/providers/${id}`, payload)
  }

  deleteLLMProvider(id: number): Promise<void> {
    return this.request('DELETE', `/v1/llm/providers/${id}`)
  }

  listEnvLLMKeys(envId: string, options?: RequestOptions): Promise<ListEnvelope<LLMVirtualKey>> {
    return this.request('GET', `/v1/environments/${encodeURIComponent(envId)}/llm-keys`, undefined, options)
  }

  createEnvLLMKey(envId: string, payload: CreateLLMKeyPayload): Promise<LLMVirtualKey> {
    return this.request('POST', `/v1/environments/${encodeURIComponent(envId)}/llm-keys`, payload)
  }

  revokeEnvLLMKey(envId: string, keyId: string): Promise<void> {
    return this.request('DELETE', `/v1/environments/${encodeURIComponent(envId)}/llm-keys/${encodeURIComponent(keyId)}`)
  }

  listRuns(envId: string, options?: RequestOptions): Promise<ListEnvelope<E2ERun>> {
    return this.request('GET', `/v1/environments/${encodeURIComponent(envId)}/runs`, undefined, options)
  }

  startRun(envId: string, payload: StartRunPayload): Promise<E2ERun> {
    return this.request('POST', `/v1/environments/${encodeURIComponent(envId)}/runs`, payload)
  }

  getRun(envId: string, runId: string, options?: RequestOptions): Promise<E2ERun> {
    return this.request('GET', `/v1/environments/${encodeURIComponent(envId)}/runs/${encodeURIComponent(runId)}`, undefined, options)
  }

  cancelRun(envId: string, runId: string): Promise<E2ERun> {
    return this.request('POST', `/v1/environments/${encodeURIComponent(envId)}/runs/${encodeURIComponent(runId)}/cancel`, {})
  }

  artifactUrl(envId: string, runId: string, name: string): string {
    return `${this.base}/v1/environments/${encodeURIComponent(envId)}/runs/${encodeURIComponent(runId)}/artifacts/${encodeURIComponent(name)}`
  }

  novncUrl(envId: string): string {
    const basePath = this.base.replace(/^\/+/, '')
    const wsPath = `${basePath}/v1/environments/${encodeURIComponent(envId)}/novnc/websockify`
    return `${this.base}/v1/environments/${encodeURIComponent(envId)}/novnc/vnc.html?autoconnect=1&resize=scale&path=${encodeURIComponent(wsPath)}`
  }

  ptyWsUrl(envId: string, origin = typeof location !== 'undefined' ? location.origin : 'http://localhost'): string {
    const wsOrigin = origin.replace(/^http/i, 'ws')
    return `${wsOrigin}${this.base}/v1/environments/${encodeURIComponent(envId)}/pty?shell=/bin/sh`
  }

  listSettings(options?: RequestOptions): Promise<ListEnvelope<Setting>> {
    return this.request('GET', '/v1/settings', undefined, options)
  }

  updateSettings(category: string, payload: Record<string, unknown>): Promise<ListEnvelope<Setting>> {
    return this.request('PUT', `/v1/settings/${encodeURIComponent(category)}`, payload)
  }

  listAuditLogs(limit = 100, options?: RequestOptions): Promise<ListEnvelope<AuditLog>> {
    const query = toQueryString({ limit: String(limit) })
    return this.request('GET', `/v1/audit-logs${query}`, undefined, options)
  }
}
