import {
  idePresetUploadPath,
  idePresetUploadValidationError,
  type IdePreset,
  type IdePresetList,
  type IdePresetUploadInput,
} from './ide-presets'
import { msg } from '@/shell/i18n/messages'
import { computeBlobDigests } from './upload-hash'
import type {
  ApprovalSessions,
  RecoveryBaseline,
  EnvironmentSpec,
  LogicalEnvironment,
  TargetBinding,
  ReleaseTarget,
  PlanRequest,
  ReleasePlans,
  ReleasePlan,
  ReleaseExecution,
  ReleaseDetail,
} from './releases'
import type {
  ApplicationBlueprint,
  ApplicationBlueprintPayload,
  ApplicationVersion,
  BuildRequest,
  SealRequest,
  VersionAdmission,
  VersionInputs,
  AuditLog,
  BuiltinRegistryStatus,
  CreateAppEnvironmentPayload,
  CreateAppEnvironmentResult,
  CreateEnvironmentPayload,
  CreateIntegrationCredentialPayload,
  CredentialTestResult,
  CreateLLMKeyPayload,
  CreateMCPGatewayTokenPayload,
  CreateMCPSessionPayload,
  CreateMiddlewareInstancePayload,
  DynamicMiddlewareAttachPayload,
  DynamicMiddlewareResult,
  E2ERun,
  EnvironmentToolchain,
  EnvironmentFilter,
  EnvironmentIDE,
  IDEProfile,
  WorkspaceCacheCleanupResult,
  WorkspaceUsage,
  EnvironmentInstance,
  EnvironmentStatus,
  EnvironmentTemplate,
  ExposeEnvironmentPayload,
  FetchLLMModelsRequest,
  FetchLLMModelsResponse,
  GatewayItem,
  IDETicket,
  IntegrationCredential,
  LLMProvider,
  LLMProviderPayload,
  LLMVirtualKey,
  ListEnvelope,
  MCPSession,
  MCPGatewayToken,
  MiddlewareCatalog,
  MiddlewareInstance,
  MiddlewareInstanceStatus,
  MiddlewareTemplate,
  NetworkRouteItem,
  PipelineRun,
  PipelineRunLogs,
  ProjectDockerfilePreview,
  ProjectPreset,
  ProjectRepo,
  ProjectRepoPayload,
  ResetEnvironmentPayload,
  ResetPreview,
  RuntimeDefaults,
  RuntimeImageInput,
  RuntimeImageItem,
  RuntimeProcessList,
  RuntimeProcessLogs,
  Setting,
  StartRunPayload,
  TaskArtifact,
  TaskArtifactKind,
  ToolSourceJob,
  ToolSourceJobList,
  ToolSourceJobPayload,
  ToolSourceSettings,
  ToolSourceSettingsPayload,
  ToolSourceStatus,
  ToolSourceToolList,
  ToolSourceUploadCreatePayload,
  ToolSourceUploadPartResult,
  ToolSourceUploadSession,
  UpdateInstanceSharingPayload,
  WorkspaceRestoreResult,
  WorkspaceRevision,
  WorkspaceRevisionList,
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

export interface ToolSourceUploadProgress {
  uploadedBytes: number
  totalBytes: number
  partNumber: number
  totalParts: number
}

export interface ToolSourceUploadOptions {
  uploadId?: string
  chunkSize?: number
  fileName?: string
  sha256?: string
  onProgress?: (progress: ToolSourceUploadProgress) => void
  signal?: AbortSignal
}

export const TOOL_SOURCE_UPLOAD_CHUNK_SIZE = 8 * 1024 * 1024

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

  private async requestRaw<T>(
    method: string,
    path: string,
    body: BodyInit | undefined,
    contentType: string | undefined,
    options: RequestOptions = {},
    extraHeaders: Record<string, string> = {},
  ): Promise<T> {
    const response = await fetch(`${this.base}${path}`, {
      method,
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json',
        ...extraHeaders,
        ...(contentType ? { 'Content-Type': contentType } : {}),
      },
      ...(body !== undefined ? { body } : {}),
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
      const code = typeof parsed.code === 'string' ? parsed.code : 'HTTP_ERROR'
      const message = typeof parsed.error === 'string' ? parsed.error : msg('请求失败（HTTP {{0}}）', response.status)
      if (response.status === 401 && code !== 'UPSTREAM_AUTH_DENIED') this.hooks.onUnauthorized?.()
      throw new ApiError(response.status, code, message)
    }
    return parsed as T
  }

  private request<T>(method: string, path: string, body?: unknown, options: RequestOptions = {}): Promise<T> {
    return this.requestRaw<T>(
      method,
      path,
      body === undefined ? undefined : JSON.stringify(body),
      body === undefined ? undefined : 'application/json',
      options,
    )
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
      // Dedicated runtimes can be placed in a pool outside the selected workspace.
      source_namespace: filter.namespace,
      group_uid: filter.group_uid,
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

  getEnvironmentIDE(envId: string, options?: RequestOptions): Promise<EnvironmentIDE> {
    return this.request('GET', `/v1/environments/${encodeURIComponent(envId)}/ide`, undefined, options)
  }

  getWorkspaceUsage(envId: string, options?: RequestOptions): Promise<WorkspaceUsage> {
    return this.request('GET', `/v1/environments/${encodeURIComponent(envId)}/workspace/usage`, undefined, options)
  }

  cleanupWorkspaceCache(envId: string, keys: string[] = []): Promise<WorkspaceCacheCleanupResult> {
    return this.request('POST', `/v1/environments/${encodeURIComponent(envId)}/workspace/cleanup-cache`, {
      confirm: true,
      keys,
    })
  }

  getEnvironmentProcesses(envId: string, options?: RequestOptions): Promise<RuntimeProcessList> {
    return this.request('GET', `/v1/environments/${encodeURIComponent(envId)}/processes`, undefined, options)
  }

  getEnvironmentProcessLogs(envId: string, processId: string, options?: RequestOptions): Promise<RuntimeProcessLogs> {
    return this.request(
      'GET',
      `/v1/environments/${encodeURIComponent(envId)}/processes/${encodeURIComponent(processId)}/logs?tail=200`,
      undefined,
      options,
    )
  }

  startEnvironmentIDE(envId: string, profile?: IDEProfile): Promise<EnvironmentIDE> {
    return this.request('POST', `/v1/environments/${encodeURIComponent(envId)}/ide/vscode/start`, profile ? { profile } : {})
  }

  stopEnvironmentIDE(envId: string): Promise<EnvironmentIDE> {
    return this.request('POST', `/v1/environments/${encodeURIComponent(envId)}/ide/vscode/stop`)
  }

  issueIDETicket(envId: string): Promise<IDETicket> {
    return this.request('POST', `/v1/environments/${encodeURIComponent(envId)}/ide/vscode/ticket`)
  }

  getEnvironmentToolchain(envId: string, options?: RequestOptions): Promise<EnvironmentToolchain> {
    return this.request('GET', `/v1/environments/${encodeURIComponent(envId)}/toolchain`, undefined, options)
  }

  getWorkspaceRevisions(envId: string, options?: RequestOptions): Promise<WorkspaceRevisionList> {
    return this.request('GET', `/v1/environments/${encodeURIComponent(envId)}/workspace/revisions`, undefined, options)
  }

  createWorkspaceRevision(envId: string): Promise<WorkspaceRevision> {
    return this.request('POST', `/v1/environments/${encodeURIComponent(envId)}/workspace/revisions`)
  }

  restoreWorkspace(envId: string, revisionId: string): Promise<WorkspaceRestoreResult> {
    return this.request('POST', `/v1/environments/${encodeURIComponent(envId)}/workspace/restore`, {
      revision_id: revisionId,
    })
  }

  workspaceExportUrl(envId: string): string {
    return `${this.base}/v1/environments/${encodeURIComponent(envId)}/workspace/export.tar.gz`
  }

  retryEnvironmentToolchain(envId: string): Promise<EnvironmentToolchain> {
    return this.request('POST', `/v1/environments/${encodeURIComponent(envId)}/toolchain/retry`, {})
  }

  getEnvironmentMiddlewareCatalog(envId: string, options?: RequestOptions): Promise<MiddlewareCatalog> {
    return this.request('GET', `/v1/environments/${encodeURIComponent(envId)}/middleware-catalog`, undefined, options)
  }

  attachEnvironmentMiddleware(envId: string, payload: DynamicMiddlewareAttachPayload): Promise<DynamicMiddlewareResult> {
    return this.request('POST', `/v1/environments/${encodeURIComponent(envId)}/middlewares`, payload)
  }

  detachEnvironmentMiddleware(envId: string, alias: string): Promise<void> {
    return this.request('DELETE', `/v1/environments/${encodeURIComponent(envId)}/middlewares/${encodeURIComponent(alias)}`)
  }

  async previewReset(envId: string, options?: RequestOptions): Promise<ResetPreview> {
    const preview = await this.request<ResetPreview>(
      'GET',
      `/v1/environments/${encodeURIComponent(envId)}/reset-preview`,
      undefined,
      options,
    )
    if (
      !preview?.revision ||
      !Array.isArray(preview.repositories) ||
      !Array.isArray(preview.seed_aliases) ||
      !Array.isArray(preview.hooks)
    ) {
      throw new Error(msg('无法核对重置范围，请确认环境服务支持重置预览。'))
    }
    return preview
  }

  resetEnvironment(envId: string, payload: ResetEnvironmentPayload): Promise<EnvironmentInstance> {
    return this.request('POST', `/v1/environments/${encodeURIComponent(envId)}/reset`, payload)
  }

  deleteEnvironment(envId: string): Promise<void> {
    return this.request('DELETE', `/v1/environments/${encodeURIComponent(envId)}`)
  }

  restoreEnvironment(envId: string): Promise<EnvironmentInstance> {
    return this.request('POST', `/v1/environments/${encodeURIComponent(envId)}/restore`)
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

  getRuntimeDefaults(options?: RequestOptions): Promise<RuntimeDefaults> {
    return this.request('GET', '/v1/runtime-defaults', undefined, options)
  }

  listRuntimeImages(
    params: { tenant?: string; include_disabled?: boolean } = {},
    options?: RequestOptions,
  ): Promise<ListEnvelope<RuntimeImageItem>> {
    const query = toQueryString({
      tenant: params.tenant,
      include_disabled: params.include_disabled === undefined ? undefined : String(params.include_disabled),
    })
    return this.request('GET', `/v1/runtime-images${query}`, undefined, options)
  }

  createRuntimeImage(payload: RuntimeImageInput): Promise<RuntimeImageItem> {
    const query = toQueryString({ tenant: payload.scope === 'tenant' ? payload.tenant : undefined })
    return this.request('POST', `/v1/runtime-images${query}`, payload)
  }

  updateRuntimeImage(id: number, payload: RuntimeImageInput, tenant?: string): Promise<RuntimeImageItem> {
    const query = toQueryString({ tenant })
    return this.request('PUT', `/v1/runtime-images/${id}${query}`, payload)
  }

  deleteRuntimeImage(id: number, tenant?: string): Promise<void> {
    const query = toQueryString({ tenant })
    return this.request('DELETE', `/v1/runtime-images/${id}${query}`)
  }

  async listIdePresets(options: RequestOptions = {}): Promise<IdePreset[]> {
    const result = await this.request<IdePresetList>('GET', '/v1/tool-source/ide-presets', undefined, options)
    return Array.isArray(result?.items) ? result.items : []
  }

  async uploadIdePreset(input: IdePresetUploadInput, options: RequestOptions = {}): Promise<IdePreset> {
    const invalid = idePresetUploadValidationError(input)
    if (invalid) throw new Error(invalid)
    return this.requestRaw<IdePreset>(
      'PUT',
      idePresetUploadPath(input.language, input.arch),
      input.file,
      'application/octet-stream',
      options,
      { 'X-AgentEnv-SHA256': input.sha256 },
    )
  }

  listToolSourceTools(
    filter: { tool?: string; os?: string; arch?: string; page?: number; page_size?: number } = {},
    options?: RequestOptions,
  ): Promise<ToolSourceToolList> {
    const query = toQueryString({
      tool: filter.tool,
      os: filter.os,
      arch: filter.arch,
      page: filter.page ? String(filter.page) : undefined,
      page_size: filter.page_size ? String(filter.page_size) : undefined,
    })
    return this.request('GET', `/v1/tool-source/tools${query}`, undefined, options)
  }

  getToolSourceStatus(options?: RequestOptions): Promise<ToolSourceStatus> {
    return this.request('GET', '/v1/tool-source/status', undefined, options)
  }

  getToolSourceSettings(options?: RequestOptions): Promise<ToolSourceSettings> {
    return this.request('GET', '/v1/settings/tool-source', undefined, options)
  }

  updateToolSourceSettings(payload: ToolSourceSettingsPayload): Promise<ToolSourceSettings> {
    return this.request('PUT', '/v1/settings/tool-source', payload)
  }

  checkToolSourceUpstream(id: string): Promise<Record<string, unknown>> {
    return this.request('POST', `/v1/tool-source/upstreams/${encodeURIComponent(id)}/check`, {})
  }

  listToolSourceJobs(options?: RequestOptions): Promise<ToolSourceJobList> {
    return this.request('GET', '/v1/tool-source/jobs', undefined, options)
  }

  getToolSourceJob(id: string, options?: RequestOptions): Promise<ToolSourceJob> {
    return this.request('GET', `/v1/tool-source/jobs/${encodeURIComponent(id)}`, undefined, options)
  }

  createToolSourceJob(payload: ToolSourceJobPayload): Promise<ToolSourceJob> {
    return this.request('POST', '/v1/tool-source/jobs', payload)
  }

  retryToolSourceJob(id: string): Promise<ToolSourceJob> {
    return this.request('POST', `/v1/tool-source/jobs/${encodeURIComponent(id)}/retry`, {})
  }

  toolSourceJobArchiveUrl(id: string): string {
    return `${this.base}/v1/tool-source/jobs/${encodeURIComponent(id)}/archive`
  }

  getToolSourceUpload(id: string, options?: RequestOptions): Promise<ToolSourceUploadSession> {
    return this.request('GET', `/v1/tool-source/uploads/${encodeURIComponent(id)}`, undefined, options)
  }

  createToolSourceUpload(payload: ToolSourceUploadCreatePayload): Promise<ToolSourceUploadSession> {
    return this.request('POST', '/v1/tool-source/uploads', payload)
  }

  uploadToolSourcePart(
    uploadId: string,
    partNumber: number,
    chunk: Blob | ArrayBuffer | Uint8Array,
    digest: string,
    options: RequestOptions = {},
  ): Promise<ToolSourceUploadPartResult> {
    return this.requestRaw(
      'PUT',
      `/v1/tool-source/uploads/${encodeURIComponent(uploadId)}/parts/${partNumber}`,
      chunk as BodyInit,
      'application/octet-stream',
      options,
      { 'X-Part-SHA256': digest },
    )
  }

  /**
   * Uploads an offline package as binary chunks. An existing upload session is
   * resumed from its verified part numbers instead of restarting from zero.
   */
  async uploadToolSourceArchive(
    file: Blob,
    options: ToolSourceUploadOptions = {},
  ): Promise<{ upload: ToolSourceUploadSession; parts: number }> {
    const chunkSize = options.chunkSize ?? TOOL_SOURCE_UPLOAD_CHUNK_SIZE
    const digest = await computeBlobDigests(file, chunkSize, options.signal)
    if (options.sha256 && options.sha256 !== digest.sha256) throw new Error(msg('离线包摘要不匹配'))
    const totalParts = digest.parts.length
    const key = `mise-upload:${this.base}:${digest.sha256}:${chunkSize}`
    const previous = options.uploadId ?? globalThis.localStorage?.getItem(key)
    let upload: ToolSourceUploadSession | undefined
    if (previous) {
      try {
        upload = await this.getToolSourceUpload(previous, { signal: options.signal })
      } catch (error) {
        if (options.uploadId || !(error instanceof ApiError) || error.status !== 404) throw error
      }
    }
    upload ??= await this.createToolSourceUpload({
      file_name: options.fileName ?? (typeof File !== 'undefined' && file instanceof File ? file.name : 'upload.tar.gz'),
      size: file.size,
      parts: totalParts,
      sha256: digest.sha256,
    })
    if (!upload?.id) throw new ApiError(500, 'UPLOAD_SESSION_MISSING', msg('上传会话缺少 ID'))
    globalThis.localStorage?.setItem(key, upload.id)
    const verified = new Set([...(upload.verified_parts ?? []), ...(upload.parts ?? [])].map(Number))
    for (let index = 0; index < totalParts; index++) {
      const start = index * chunkSize
      const end = Math.min(file.size, start + chunkSize)
      if (!verified.has(index)) {
        await this.uploadToolSourcePart(upload.id, index, file.slice(start, end), digest.parts[index], { signal: options.signal })
        verified.add(index)
      }
      options.onProgress?.({ uploadedBytes: end, totalBytes: file.size, partNumber: index + 1, totalParts })
    }
    globalThis.localStorage?.removeItem(key)
    upload = { ...upload, verified_parts: [...verified].sort((left, right) => left - right) }
    return { upload, parts: totalParts }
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

  seedMiddlewareTemplates(): Promise<{ imported: number; skipped: number; kits?: string[]; excluded?: string[]; errors?: string[] }> {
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

  getMiddlewareUsage(
    id: number,
    options?: RequestOptions,
  ): Promise<
    ListEnvelope<Pick<EnvironmentInstance, 'id' | 'name' | 'namespace' | 'cluster' | 'tenant' | 'project' | 'mode'> & { alias: string }>
  > {
    return this.request('GET', `/v1/middleware/instances/${id}/usage`, undefined, options)
  }

  deleteMiddlewareInstance(id: number): Promise<void> {
    return this.request('DELETE', `/v1/middleware/instances/${id}`)
  }

  updateMiddlewareInstanceSharing(id: number, payload: UpdateInstanceSharingPayload): Promise<MiddlewareInstance> {
    return this.request('PATCH', `/v1/middleware/instances/${id}/sharing`, payload)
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

  undeployGateway(id: number, payload: Record<string, unknown> = {}, legacyCleaned = false): Promise<Record<string, unknown>> {
    return this.request('POST', `/v1/gateways/${id}/undeploy${legacyCleaned ? '?legacy_cleaned=true' : ''}`, payload)
  }

  deleteGateway(id: number, legacyCleaned = false): Promise<void> {
    return this.request('DELETE', `/v1/gateways/${id}${legacyCleaned ? '?legacy_cleaned=true' : ''}`)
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

  deleteNetwork(id: number, legacyCleaned = false): Promise<void> {
    return this.request('DELETE', `/v1/networks/${id}${legacyCleaned ? '?legacy_cleaned=true' : ''}`)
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

  listGatewayTools(scopeType: string, options?: RequestOptions): Promise<ListEnvelope<string>> {
    return this.request('GET', `/v1/mcp-gateway/tools${toQueryString({ scope_type: scopeType })}`, undefined, options)
  }
  listMCPGatewayTokens(scopeType?: string, options?: RequestOptions): Promise<ListEnvelope<MCPGatewayToken>> {
    const query = toQueryString({ scope_type: scopeType })
    return this.request('GET', `/v1/mcp-gateway/tokens${query}`, undefined, options)
  }

  createMCPGatewayToken(payload: CreateMCPGatewayTokenPayload & { scope_type: 'env_external' }): Promise<MCPGatewayToken<'env_external'>>
  createMCPGatewayToken(payload: CreateMCPGatewayTokenPayload): Promise<MCPGatewayToken>
  createMCPGatewayToken(payload: CreateMCPGatewayTokenPayload): Promise<MCPGatewayToken | MCPGatewayToken<'env_external'>> {
    return this.request<MCPGatewayToken | MCPGatewayToken<'env_external'>>('POST', '/v1/mcp-gateway/tokens', payload)
  }

  gatewayCACertUrl(): string {
    return `${this.base}/v1/mcp-gateway/ca.crt`
  }

  gatewaySkillZipUrl(name = 'agentenv-remote-delegate'): string {
    return `${this.base}/v1/mcp-gateway/skills/${encodeURIComponent(name)}.zip`
  }

  revokeMCPGatewayToken(id: string): Promise<void> {
    return this.request('DELETE', `/v1/mcp-gateway/tokens/${encodeURIComponent(id)}`)
  }

  listLLMProviders(options?: RequestOptions): Promise<ListEnvelope<LLMProvider>> {
    return this.request('GET', '/v1/llm/providers', undefined, options)
  }

  listGitSecretNames(cluster: string, namespace: string, options?: RequestOptions): Promise<{ names: string[] }> {
    return this.request('GET', `/v1/git-secrets${toQueryString({ cluster, namespace })}`, undefined, options)
  }

  checkGitSecret(cluster: string, namespace: string, name: string, options?: RequestOptions): Promise<{ name: string }> {
    return this.request('GET', `/v1/git-secrets${toQueryString({ cluster, namespace, name })}`, undefined, options)
  }

  getIntegrationCredentialUsage(
    id: number,
    tenant?: string,
    options?: RequestOptions,
  ): Promise<{
    project_count: number
    upstream_count: number
    projects: string[]
    upstreams: string[]
    compatible_templates: string[]
  }> {
    return this.request('GET', `/v1/credentials/${id}/usage${toQueryString({ tenant })}`, undefined, options)
  }

  checkNetworkHealth(id: number): Promise<NetworkRouteItem> {
    return this.request('POST', `/v1/networks/${id}/health`, {})
  }

  getRunCapabilities(
    envId: string,
    options?: RequestOptions,
  ): Promise<{
    environment_id: string
    checked_at: string
    supports_read_only?: boolean
    tools: Array<{ name: string; installed: boolean | null; models: string[]; model_status: string; protocol: string }>
  }> {
    return this.request('GET', `/v1/environments/${encodeURIComponent(envId)}/run-capabilities`, undefined, options)
  }

  listIntegrationCredentials(options?: RequestOptions, tenant?: string): Promise<ListEnvelope<IntegrationCredential>> {
    return this.request('GET', `/v1/credentials${toQueryString({ tenant })}`, undefined, options)
  }

  createIntegrationCredential(payload: CreateIntegrationCredentialPayload): Promise<IntegrationCredential> {
    return this.request('POST', '/v1/credentials', payload)
  }

  testIntegrationCredential(
    id: number,
    repoUrl: string,
    tenant?: string,
    options?: { signal?: AbortSignal },
  ): Promise<CredentialTestResult> {
    return this.request('POST', `/v1/credentials/${id}/test${toQueryString({ tenant })}`, { repo_url: repoUrl }, options)
  }

  deleteIntegrationCredential(id: number, tenant?: string): Promise<void> {
    return this.request('DELETE', `/v1/credentials/${id}${toQueryString({ tenant })}`)
  }

  listProjectPresets(options?: RequestOptions): Promise<ListEnvelope<ProjectPreset>> {
    return this.request('GET', '/v1/projects/presets', undefined, options)
  }

  listProjects(tenant?: string, project?: string, options?: RequestOptions): Promise<ListEnvelope<ProjectRepo>> {
    const query = toQueryString({ tenant, project })
    return this.request('GET', `/v1/projects${query}`, undefined, options)
  }

  getProject(id: number, options?: RequestOptions): Promise<ProjectRepo> {
    return this.request('GET', `/v1/projects/${id}`, undefined, options)
  }

  createProject(payload: ProjectRepoPayload): Promise<ProjectRepo> {
    return this.request('POST', '/v1/projects', payload)
  }

  updateProject(id: number, payload: ProjectRepoPayload): Promise<ProjectRepo> {
    return this.request('PUT', `/v1/projects/${id}`, payload)
  }

  deleteProject(id: number): Promise<void> {
    return this.request('DELETE', `/v1/projects/${id}`)
  }

  renderProjectDockerfile(id: number, draft?: ProjectRepoPayload): Promise<ProjectDockerfilePreview> {
    return this.request('POST', `/v1/projects/${id}/render-dockerfile`, { draft })
  }

  listApplications(tenant?: string, project?: string, options?: RequestOptions): Promise<ListEnvelope<ApplicationBlueprint>> {
    const query = toQueryString({ tenant, project })
    return this.request('GET', `/v1/applications${query}`, undefined, options)
  }

  getApplication(id: number, options?: RequestOptions): Promise<ApplicationBlueprint> {
    return this.request('GET', `/v1/applications/${id}`, undefined, options)
  }

  createApplication(payload: ApplicationBlueprintPayload): Promise<ApplicationBlueprint> {
    return this.request('POST', '/v1/applications', payload)
  }

  updateApplication(id: number, payload: ApplicationBlueprintPayload): Promise<ApplicationBlueprint> {
    return this.request('PUT', `/v1/applications/${id}`, payload)
  }

  deleteApplication(id: number): Promise<void> {
    return this.request('DELETE', `/v1/applications/${id}`)
  }

  logicalEnvironments(id: number, options?: RequestOptions): Promise<{ items: LogicalEnvironment[] }> {
    return this.request('GET', `/v1/applications/${id}/logical-environments`, undefined, options)
  }

  createLogicalEnvironment(id: number, spec: EnvironmentSpec): Promise<LogicalEnvironment> {
    return this.request('POST', `/v1/applications/${id}/logical-environments`, spec)
  }

  releaseTargets(id: number, options?: RequestOptions): Promise<{ items: ReleaseTarget[] }> {
    return this.request('GET', `/v1/applications/${id}/targets`, undefined, options)
  }

  bindReleaseTarget(id: number, spec: TargetBinding): Promise<ReleaseTarget> {
    return this.request('POST', `/v1/applications/${id}/targets`, spec)
  }

  unbindReleaseTarget(id: number, target: string): Promise<void> {
    return this.request('DELETE', `/v1/applications/${id}/targets/${encodeURIComponent(target)}`)
  }

  releasePlans(id: number, options?: RequestOptions): Promise<ReleasePlans> {
    return this.request('GET', `/v1/applications/${id}/release-plans`, undefined, options)
  }

  planRelease(id: number, request: PlanRequest): Promise<ReleasePlan> {
    return this.request('POST', `/v1/applications/${id}/release-plans`, request)
  }

  releasePlan(id: string, options?: RequestOptions): Promise<ReleasePlan> {
    return this.request('GET', `/v1/release-plans/${encodeURIComponent(id)}`, undefined, options)
  }

  submitReleaseApproval(id: string, digest: string, sessions: ApprovalSessions): Promise<ReleasePlan> {
    return this.request('POST', `/v1/release-plans/${encodeURIComponent(id)}:submit-approval`, { digest, sessions })
  }

  executeRelease(id: string, digest: string, key: string): Promise<ReleaseExecution> {
    return this.request('POST', `/v1/release-plans/${encodeURIComponent(id)}/executions`, { digest, idempotency_key: key })
  }

  releases(id: number, options?: RequestOptions): Promise<{ items: ReleaseExecution[] }> {
    return this.request('GET', `/v1/applications/${id}/releases`, undefined, options)
  }

  releaseDetails(id: string, options?: RequestOptions): Promise<ReleaseDetail> {
    return this.request('GET', `/v1/releases/${encodeURIComponent(id)}`, undefined, options)
  }

  recoveryBaseline(release: string, target: string, options?: RequestOptions): Promise<RecoveryBaseline> {
    return this.request(
      'GET',
      `/v1/releases/${encodeURIComponent(release)}/targets/${encodeURIComponent(target)}/recovery`,
      undefined,
      options,
    )
  }
  rollbackRelease(release: string, target: string, plan_id: string, digest: string): Promise<ReleaseExecution> {
    return this.request('POST', `/v1/releases/${encodeURIComponent(release)}/targets/${encodeURIComponent(target)}:rollback`, {
      confirm: true,
      plan_id,
      digest,
    })
  }

  cancelRelease(id: string, digest: string): Promise<ReleaseExecution> {
    return this.request('POST', `/v1/releases/${encodeURIComponent(id)}:cancel`, { digest })
  }

  reconcileRelease(id: string, digest: string): Promise<ReleaseExecution> {
    return this.request('POST', `/v1/releases/${encodeURIComponent(id)}:reconcile`, { digest })
  }

  resumeRelease(id: string, digest: string): Promise<ReleaseExecution> {
    return this.request('POST', `/v1/releases/${encodeURIComponent(id)}:resume`, { digest })
  }

  versionInputs(id: number, options?: RequestOptions): Promise<VersionInputs> {
    return this.request('GET', `/v1/applications/${id}/versions:inputs`, undefined, options)
  }

  buildOnly(id: number, payload: BuildRequest): Promise<PipelineRun> {
    return this.request('POST', `/v1/applications/${id}/builds`, payload)
  }

  applicationBuild(id: number, runID: string, options?: RequestOptions): Promise<PipelineRun> {
    return this.request('GET', `/v1/applications/${id}/builds/${encodeURIComponent(runID)}`, undefined, options)
  }

  sealApplicationVersion(id: number, payload: SealRequest): Promise<ApplicationVersion> {
    return this.request('POST', `/v1/applications/${id}/versions`, payload)
  }

  applicationVersions(id: number, options?: RequestOptions): Promise<{ items: ApplicationVersion[] }> {
    return this.request('GET', `/v1/applications/${id}/versions`, undefined, options)
  }

  applicationVersion(id: number, versionID: string, options?: RequestOptions): Promise<ApplicationVersion> {
    return this.request('GET', `/v1/applications/${id}/versions/${encodeURIComponent(versionID)}`, undefined, options)
  }

  versionAdmission(id: number, versionID: string, options?: RequestOptions): Promise<VersionAdmission> {
    return this.request('GET', `/v1/applications/${id}/versions/${encodeURIComponent(versionID)}/admission`, undefined, options)
  }

  listAppEnvironments(filter: EnvironmentFilter = {}, options?: RequestOptions): Promise<ListEnvelope<EnvironmentInstance>> {
    const query = toQueryString({
      cluster: filter.cluster,
      namespace: filter.namespace,
      tenant: filter.tenant,
      project: filter.project,
      owner: filter.owner,
      include_deleted: filter.includeDeleted ? 'true' : undefined,
    })
    return this.request('GET', `/v1/app-environments${query}`, undefined, options)
  }

  getAppEnvironment(envId: string, options?: RequestOptions): Promise<EnvironmentInstance> {
    return this.request('GET', `/v1/app-environments/${encodeURIComponent(envId)}`, undefined, options)
  }

  createAppEnvironment(payload: CreateAppEnvironmentPayload): Promise<CreateAppEnvironmentResult> {
    return this.request('POST', '/v1/app-environments', payload)
  }

  deleteAppEnvironment(envId: string): Promise<void> {
    return this.request('DELETE', `/v1/app-environments/${encodeURIComponent(envId)}`)
  }

  rebuildAppEnvironmentService(envId: string, serviceName: string, branch?: string): Promise<PipelineRun> {
    return this.request('POST', `/v1/app-environments/${encodeURIComponent(envId)}/rebuild`, {
      service_name: serviceName,
      branch: branch?.trim() || undefined,
    })
  }

  startAppEnvironmentRuntime(envId: string): Promise<EnvironmentInstance> {
    return this.request('POST', `/v1/app-environments/${encodeURIComponent(envId)}/runtime/start`, {})
  }

  stopAppEnvironmentRuntime(envId: string): Promise<EnvironmentInstance> {
    return this.request('POST', `/v1/app-environments/${encodeURIComponent(envId)}/runtime/stop`, {})
  }

  listPipelineRuns(filter: { envId?: string; appId?: number }, options?: RequestOptions): Promise<ListEnvelope<PipelineRun>> {
    const query = toQueryString({
      env_id: filter.envId,
      app_id: filter.appId ? String(filter.appId) : undefined,
    })
    return this.request('GET', `/v1/pipeline-runs${query}`, undefined, options)
  }

  getPipelineRun(runId: string, options?: RequestOptions): Promise<PipelineRun> {
    return this.request('GET', `/v1/pipeline-runs/${encodeURIComponent(runId)}`, undefined, options)
  }

  getPipelineRunLogs(runId: string, stage = '', tail = 200, options?: RequestOptions): Promise<PipelineRunLogs> {
    const query = toQueryString({ stage, tail: String(tail) })
    return this.request('GET', `/v1/pipeline-runs/${encodeURIComponent(runId)}/logs${query}`, undefined, options)
  }

  cancelPipelineRun(runId: string): Promise<PipelineRun> {
    return this.request('POST', `/v1/pipeline-runs/${encodeURIComponent(runId)}/cancel`, {})
  }

  getRegistryStatus(options?: RequestOptions): Promise<BuiltinRegistryStatus> {
    return this.request('GET', '/v1/registries/status', undefined, options)
  }

  enableBuiltinRegistry(): Promise<BuiltinRegistryStatus> {
    return this.request('POST', '/v1/registries/builtin/enable', {})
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

  getLLMProviderUsage(id: number, options?: RequestOptions): Promise<{ templates: number; keys: number; active_keys: number }> {
    return this.request('GET', `/v1/llm/providers/${id}/usage`, undefined, options)
  }

  deleteLLMProvider(id: number): Promise<void> {
    return this.request('DELETE', `/v1/llm/providers/${id}`)
  }

  fetchLLMProviderModels(payload: FetchLLMModelsRequest, options?: RequestOptions): Promise<FetchLLMModelsResponse> {
    return this.request('POST', `/v1/llm/providers/fetch-models${toQueryString({ tenant: payload.tenant })}`, payload, options)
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

  listTaskArtifacts(envId: string, runId?: string, options?: RequestOptions): Promise<ListEnvelope<TaskArtifact>> {
    const query = toQueryString({ run_id: runId })
    return this.request('GET', `/v1/environments/${encodeURIComponent(envId)}/artifacts${query}`, undefined, options)
  }

  async uploadTaskArtifact(
    envId: string,
    runId: string,
    kind: TaskArtifactKind,
    file: File,
    options: RequestOptions = {},
  ): Promise<TaskArtifact> {
    if (!envId || !runId || !file.size) throw new Error('请选择任务和非空文件')
    const query = toQueryString({ run_id: runId, filename: file.name, kind })
    const { sha256 } = await computeBlobDigests(file, 1024 * 1024, options.signal)
    options.signal?.throwIfAborted()
    const result = await this.requestRaw<TaskArtifact>(
      'POST',
      `/v1/environments/${encodeURIComponent(envId)}/artifacts:upload${query}`,
      file,
      file.type || 'application/octet-stream',
      options,
      { 'X-Artifact-SHA256': sha256 },
    )
    if (
      !result?.artifact_id ||
      result.state !== 'delivered' ||
      result.env_id !== envId ||
      result.run_id !== runId ||
      result.kind !== kind ||
      result.filename !== file.name ||
      result.size_bytes !== file.size ||
      result.sha256 !== sha256
    ) {
      throw new Error('归档回执与本次上传不一致，请刷新后核对文件和摘要')
    }
    return result
  }

  taskArtifactUrl(artifactId: string): string {
    return `${this.base}/v1/artifacts/${encodeURIComponent(artifactId)}/download`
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

  listAuditLogs(
    limit = 100,
    options?: RequestOptions,
    filters: { q?: string; from?: string; until?: string; before?: string } = {},
  ): Promise<ListEnvelope<AuditLog> & { nextBefore?: string }> {
    const query = toQueryString({ ...filters, limit: String(limit) })
    return this.request('GET', `/v1/audit-logs${query}`, undefined, options)
  }
}
