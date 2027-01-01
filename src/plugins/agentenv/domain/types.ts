export interface ListEnvelope<T> {
  items: T[]
  total: number
}

export interface FormField {
  key: string
  label: string
  type: 'string' | 'int' | 'secret' | 'select' | 'bool' | string
  required?: boolean
  default?: unknown
  options?: string[]
  help?: string
}

export interface MiddlewareTemplate {
  id: number
  name: string
  type: string
  version: string
  defaults: Record<string, unknown>
  form_schema: FormField[]
  manifest_tmpl: string
  entrypoint_tmpl?: string
  dockerfile_tmpl?: string
  build_sh_tmpl?: string
  description?: string
  created_at: string
  updated_at: string
}

export interface ResourceRef {
  group: string
  version: string
  resource: string
  name: string
  namespace?: string
}

export interface MiddlewareInstance {
  id: number
  name: string
  tenant?: string
  project?: string
  cluster: string
  namespace: string
  template_id: number
  template_name?: string
  owner_env_id?: string
  spec: Record<string, unknown>
  status: string
  resource_refs: ResourceRef[]
  shareable?: boolean
  share_scope?: 'tenant' | 'project' | 'cluster'
  share_description?: string
  created_at: string
  updated_at: string
}

export interface MiddlewareConnectionInfo {
  namespace?: string
  service_name?: string
  port?: number
  service_dns?: string
  node_port?: number
  nodeport_endpoints?: string[]
  database?: string
  credential_keys?: string[]
  client_command?: string
}

export interface MiddlewareInstanceStatus {
  instance_id: number
  status: string
  checked: number
  exist: number
  live: boolean
  connection?: MiddlewareConnectionInfo
}

export interface NetworkDeployment {
  cluster?: string
  namespace?: string
  status?: string
  error?: string
  connectivity?: string
  checked_at?: string
  health_reason?: string
  resource_refs?: ResourceRef[]
}

export interface GatewayItem {
  id: number
  name: string
  tenant?: string
  project?: string
  type: 'nodeport' | 'ingress' | 'proxy' | string
  direction: string
  source_cluster: string
  spec?: Record<string, unknown>
  description?: string
  created_at: string
  updated_at?: string
  deployment?: NetworkDeployment
}

export interface NetworkRouteItem {
  id: number
  instance_id: number
  gateway_id: number
  service_cluster: string
  endpoint: string
  protocol: string
  connection_string: string
  direction: string
  status: string
  created_at: string
  updated_at?: string
  deployments?: { primary: NetworkDeployment; reverse?: NetworkDeployment }
}

export interface MiddlewarePreset {
  alias: string
  mode: 'dedicated' | 'shared_attached'
  template_name?: string
  shared_instance_id?: number
  spec_override?: Record<string, unknown>
  reset_hook?: string
}

export interface EnvironmentGitRepo {
  repo_url: string
  branch?: string
  commit?: string
  auth_credential_id?: number
  auth_secret_name?: string
  subdir?: string
}

export interface EnvironmentGitConfig {
  repo_url: string
  branch?: string
  commit?: string
  auth_credential_id?: number
  auth_secret_name?: string
  subdir?: string
  repos?: EnvironmentGitRepo[]
}

export interface EnvironmentSQLScript {
  alias: string
  script: string
}

export interface EnvironmentBootstrapHooks {
  wait_tcp_targets?: string[]
  sql_scripts?: EnvironmentSQLScript[]
  bootstrap_script?: string
  reset_script?: string
}

export interface EnvironmentNetworkPolicy {
  mode: 'standard' | 'strict_no_egress'
  denied_cidrs?: string[]
  allowed_egress_cidrs?: string[]
  allowed_namespaces?: string[]
}

export interface EnvironmentTemplate {
  id: number
  name: string
  tenant?: string
  project?: string
  description?: string
  runtime_image: string
  /** Declarative default toolchain for the environment; project mise.toml overrides it. */
  toolchain?: ToolchainConfig
  runtime_class_name?: string
  workspace_pvc_name?: string
  workspace_pvc_enabled?: boolean
  workspace_storage_size?: string
  workspace_storage_class?: string
  ide_spec?: {
    default_profile?: IDEProfile
    idle_timeout_minutes?: number
    resources?: Record<string, unknown>
  }
  runtime_resources: Record<string, unknown>
  agent_cli_config: Record<string, unknown>
  env_schema: EnvironmentVariable[]
  browser_enabled: boolean
  browser_spec?: Record<string, unknown>
  middleware_presets: MiddlewarePreset[]
  dynamic_middleware_policy?: DynamicMiddlewarePolicy
  git_config: EnvironmentGitConfig
  bootstrap_hooks: EnvironmentBootstrapHooks
  network_policy_spec: EnvironmentNetworkPolicy
  llm_provider_id?: number
  default_ttl_minutes: number
  created_at?: string
  updated_at?: string
}

export interface ToolchainConfig {
  enabled: boolean
  tools: Record<string, string>
}

export type RuntimeImagePurpose = 'general' | 'work' | 'custom'

export interface RuntimeImagePreset {
  key: string
  label: string
  purpose: RuntimeImagePurpose
  description?: string
  image_ref: string
  source: 'chart' | 'builtin_fallback'
}

export interface RuntimeImageItem {
  id: number
  name: string
  scope: 'platform' | 'tenant'
  tenant?: string
  image_ref: string
  purpose: RuntimeImagePurpose
  description?: string
  enabled: boolean
  created_by?: string
  created_at?: string
  updated_at?: string
  template_count?: number
  templates?: string[]
}

export interface RuntimeImageInput {
  name: string
  scope: 'platform' | 'tenant'
  tenant?: string
  image_ref: string
  purpose: RuntimeImagePurpose
  description?: string
  enabled?: boolean
}

export interface RuntimeDefaults {
  builtin_image?: boolean
  auto_seed_env_templates?: boolean
  runtime_image: string
  presets?: RuntimeImagePreset[]
  toolchain: ToolchainConfig
}

export interface DynamicMiddlewarePolicy {
  enabled: boolean
  allowed_templates?: string[]
  allow_shared_attach: boolean
  max_instances: number
  max_cpu_millicores: number
  max_memory_mb: number
  allow_pod_self_mutate: boolean
}

export interface EnvironmentVariable {
  key: string
  label: string
  type: 'string' | 'url' | 'secret'
  required?: boolean
  default?: string
  group?: string
  credential_type?: string
}

export interface IntegrationCredential {
  id: number
  name: string
  scope: 'platform' | 'tenant'
  tenant?: string
  type: IntegrationCredentialType
  description?: string
  metadata?: Record<string, unknown>
  created_at: string
  updated_at: string
}

export interface CredentialTestResult {
  ok: boolean
  credential_id: number
  credential_type: 'git_https' | 'git_ssh'
  repo_url: string
  host?: string
  status?: string
  code?: string
  message: string
  warning?: string
  duration_ms?: number
  default_ref?: string
}

export type IntegrationCredentialType = 'mesh_token' | 'multica_token' | 'git_https' | 'git_ssh' | 'container_registry'

export interface CreateIntegrationCredentialPayload {
  name: string
  scope: 'platform' | 'tenant'
  tenant?: string
  type: IntegrationCredentialType
  description?: string
  metadata?: Record<string, unknown>
  secret: string
}

export type ProjectType = 'java' | 'go' | 'node' | 'web_spa' | 'python' | 'dockerfile'

export interface PipelineStageSpec {
  id: string
  name: string
  kind: string
  enabled: boolean
  image?: string
  params?: Record<string, unknown>
  custom_script?: string
  env?: Record<string, string>
  timeout_sec?: number
}

export interface SpaProxyRule {
  path_prefix: string
  target_service: string
  target_port: number
}

export interface ProjectDeploySpec {
  container_port: number
  command?: string[]
  args?: string[]
  readiness_path?: string
  initial_delay_sec?: number
  resources?: Record<string, unknown>
  dockerfile_mode: 'auto' | 'repo' | 'inline' | string
  dockerfile_path?: string
  inline_dockerfile?: string
  spa_api_proxy_rules?: SpaProxyRule[]
}

export interface ProjectRepo {
  id: number
  name: string
  display_name?: string
  tenant: string
  project?: string
  description?: string
  repo_url: string
  default_branch: string
  subdir?: string
  git_credential_id?: number
  registry_cred_id?: number
  project_type: ProjectType
  stages: PipelineStageSpec[]
  deploy_spec: ProjectDeploySpec
  created_by: string
  created_at: string
  updated_at: string
}

export type ProjectRepoPayload = Omit<ProjectRepo, 'id' | 'created_by' | 'created_at' | 'updated_at'>

export interface ProjectPreset {
  type: ProjectType
  display_name: string
  description: string
  stages: PipelineStageSpec[]
  deploy_spec: ProjectDeploySpec
}

export interface ProjectDockerfilePreview {
  project_id: number
  dockerfile_mode: string
  dockerfile: string
  extra_files: Record<string, string>
}

export interface AppProjectItem {
  project_id: number
  service_name: string
  default_branch?: string
  replicas: number
  deploy_order: number
  port_override?: number
  env_mappings?: Record<string, string>
  workload_kind?: 'service' | 'worker' | 'cronjob' | 'hook_job'
  exposure_mode?: 'none' | 'internal' | 'external'
  cron_job?: {
    schedule: string
    time_zone: string
    concurrency_policy: 'Forbid' | 'Allow' | 'Replace'
    starting_deadline_seconds: number
    suspend: boolean
  }
  hook?: {
    phase: 'pre' | 'post'
    timeout_seconds: number
    retry: number
    migration_id?: string
    irreversible?: boolean
  }
  script_sha256?: string
  liveness_exec?: string[]
  validation_exec?: string[]
}

export interface VersionInputs {
  app_id: number
  blueprint_sha256: string
  components: string[]
}

export interface BuildInput {
  component_name: string
  commit_sha: string
  evidence_ids?: string[]
  source_sha256?: string
  suite_sha256?: string
  patch_sha256?: string
}

export interface BuildRequest {
  event_key: string
  blueprint_sha256: string
  components: BuildInput[]
}

export interface SealRequest {
  idempotency_key: string
  pipeline_run_id: string
  blueprint_sha256: string
  base_version_id?: string
  components: { component_name: string }[]
}

export interface VersionComponent extends BuildInput {
  config_ref?: string
  config_sha256?: string
  image_repo: string
  image_digest: string
  workload_kind: NonNullable<AppProjectItem['workload_kind']>
  exposure_mode: NonNullable<AppProjectItem['exposure_mode']>
  platforms: { os: string; architecture: string; variant?: string; manifest_digest: string; config_digest?: string }[]
  template?: Record<string, unknown>
  template_sha256?: string
  script_sha256?: string
  pipeline_run_id?: string
  unit_test_status?: string
}

export interface ApplicationVersion {
  event_key?: string
  id: string
  app_id: number
  version_no: number
  source: string
  created_by: string
  created_at: string
  blueprint_sha256: string
  manifest_sha256: string
  base_version_id?: string
  preview_only: boolean
  components: VersionComponent[]
}

export interface VersionAdmission {
  version_id: string
  manifest_sha256: string
  checked_at: string
  allowed: boolean
  checks: { component_name: string; evidence_ids?: string[]; reason: string }[]
}

export interface AppIngressRoute {
  host_prefix?: string
  path: string
  service_name: string
  port?: number
}

export interface CompanionRuntimeSpec {
  default_enabled: boolean
  template_id?: number
  browser_enabled: boolean
  llm_provider_id?: number
  llm_model?: string
}

export interface ApplicationBlueprint {
  id: number
  name: string
  display_name?: string
  tenant: string
  project?: string
  description?: string
  isolation_default: 'dedicated_ns' | 'space_shared' | string
  default_ttl_minutes: number
  projects: AppProjectItem[]
  artifact_repository_template?: string
  image_registry_template?: string
  artifact_repository_instance_id?: number
  image_registry_instance_id?: number
  middleware_presets: MiddlewarePreset[]
  bootstrap_hooks: EnvironmentBootstrapHooks
  ingress_routes: AppIngressRoute[]
  global_env?: Record<string, string>
  companion_runtime: CompanionRuntimeSpec
  dynamic_policy?: DynamicMiddlewarePolicy
  created_by: string
  created_at: string
  updated_at: string
}

export type ApplicationBlueprintPayload = Omit<ApplicationBlueprint, 'id' | 'created_by' | 'created_at' | 'updated_at'>

export interface AppEnvironmentService {
  name: string
  service_name: string
  resource_name?: string
  project_id: number
  branch: string
  port: number
  replicas: number
  deploy_order: number
  status: string
  image_ref?: string
  [key: string]: unknown
}

export interface PipelineRunStageStatus {
  id: string
  name?: string
  kind?: string
  service_name?: string
  project_id?: number
  branch?: string
  status?: string
  job_name?: string
  image_ref?: string
  error?: string
  logs?: Record<string, string> | string
  stages?: Array<Record<string, unknown>>
  [key: string]: unknown
}

export interface PipelineRun {
  id: string
  env_id: string
  app_id: number
  project_id?: number
  service_name?: string
  scope: 'app_full' | 'service_single' | string
  branch?: string
  commit_sha?: string
  image_ref?: string
  trigger_source: string
  trigger_actor: string
  status: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled' | string
  stages_status: PipelineRunStageStatus[]
  k8s_job_name?: string
  error_message?: string
  started_at?: string | null
  finished_at?: string | null
  created_at: string
}

export interface PipelineRunLogs {
  run_id: string
  status: string
  tail: number
  logs: Record<string, string>
  stages_status: PipelineRunStageStatus[]
}

export interface CreateAppEnvironmentPayload {
  app_id: number
  name: string
  tenant?: string
  project?: string
  cluster: string
  namespace: string
  isolation_mode: 'dedicated_ns' | 'space_shared' | string
  ttl_minutes?: number
  branch_overrides?: Record<string, string>
  selected_services?: string[]
  enable_runtime?: boolean
  gateway_type?: 'nodeport' | 'ingress'
  ingress_host?: string
  node_port?: number
  env_overrides?: Record<string, string>
}

export interface CreateAppEnvironmentResult {
  environment: EnvironmentInstance
  run: PipelineRun
}

export interface BuiltinRegistryStatus {
  default_mode: 'credential' | 'builtin' | string
  builtin_enabled: boolean
  failure?: string
  ready: boolean
  push_endpoint: string
  pull_endpoint: string
  node_port: number
  namespace: string
}

export interface ExposedEndpoint {
  id?: string
  target_type?: string
  target?: string
  type?: string
  gateway_type: string
  internal_host?: string
  addresses?: string[]
  urls?: string[]
  service_name?: string
  resource_name?: string
  host?: string
  path?: string
  port?: number
  bridge_port?: number
  node_port?: number
}

export interface ExposedEndpointStatus {
  id: string
  gateway_ready: boolean
  bridge_ready?: boolean
  target_state?: 'pod_reachable' | 'loopback_only' | 'not_listening' | 'middleware_live' | 'middleware_down' | string
}

export interface MiddlewareBinding {
  id: number
  env_id: string
  instance_id: number
  mode: string
  alias: string
  injected_env_keys: string[]
  reset_hook?: string
  origin?: 'preset' | 'create_override' | 'dynamic'
  created_by?: string
  created_at?: string
}

export type IDEProfile = 'light' | 'standard' | 'enhanced'
export type WorkspaceLayout = 'managed_v1' | 'external_root' | 'ephemeral'

export interface IDEProfileOption {
  name: IDEProfile
  label: string
  requests?: Record<string, string>
  limits?: Record<string, string>
}

export interface IDECacheEntry {
  key: string
  label: string
  path: string
  size_bytes: number
  in_use: boolean
}

export interface WorkspaceUsage {
  total_bytes: number
  used_bytes: number
  available_bytes: number
  workspace_bytes: number
  mise_bytes: number
  vscode_bytes: number
  caches: IDECacheEntry[]
  cleanable_bytes: number
}

export interface WorkspaceCacheCleanupResult {
  freed_bytes: number
  cleaned_keys: string[]
  skipped_keys: string[]
  usage: WorkspaceUsage
}

export interface EnvironmentIDE {
  provider: 'vscode'
  status: 'stopped' | 'starting' | 'running' | 'stopping' | 'failed'
  status_message?: string
  resource_profile: IDEProfile
  available_profiles?: IDEProfileOption[]
  scheduling_diagnostic?: string
  idle_timeout_minutes: number
  proxy_path: string
  same_origin_allowed: boolean
  subdomain_url?: string
  supported_providers: string[]
  workspace_layout?: WorkspaceLayout
  workspace_persisted: boolean
  disabled_reason?: string
  qa_locked: boolean
  workspace_busy: { busy: boolean; run_id?: string } | boolean
}

export interface RuntimeProcess {
  id: string
  name: string
  pid: number
  status: string
}

export interface RuntimeProcessList {
  items: RuntimeProcess[]
}

export interface RuntimeProcessLogs {
  id: string
  lines: string[]
}

export interface IDETicket {
  auth_url: string
  subdomain_url: string
  expires_at: string
}

export interface EnvironmentInstance {
  id: string
  name: string
  template_id?: number
  llm_provider_id?: number
  llm_model?: string
  app_id?: number
  tenant?: string
  project?: string
  cluster: string
  namespace: string
  group_uid?: string
  uid?: string
  anchor_uid?: string
  isolation_mode: 'space_shared' | 'dedicated_ns'
  owner_user: string
  status: string
  status_message?: string
  runtime_pod_name?: string
  runtime_deployment_name?: string
  env_key?: string
  mode?: string
  runtime_enabled?: boolean
  workspace_id?: string
  archive_status?: string
  archive_hold_until?: string
  workspace_layout?: WorkspaceLayout
  workspace_pvc_name?: string
  /** Last known toolchain summary carried by the environment list; details are queried on demand. */
  toolchain?: EnvironmentToolchain
  toolchain_state?: string
  toolchain_updated_at?: string
  dynamic_policy?: DynamicMiddlewarePolicy
  app_services?: AppEnvironmentService[]
  branch_overrides?: Record<string, string>
  latest_pipeline_run_id?: string
  exposed_endpoints: ExposedEndpoint[]
  resource_refs: ResourceRef[]
  bindings?: MiddlewareBinding[]
  expires_at: string
  created_at: string
  updated_at: string
}

export interface EnvironmentToolchainTool {
  tool: string
  requested: string
  version?: string
  state: string
  code?: string
  message?: string
  source?: string
  retryable?: boolean
}

export interface EnvironmentToolchain {
  state: string
  tools: EnvironmentToolchainTool[]
  updated_at?: string
  checked_at?: string
  code?: string
  message?: string
}

export interface ToolSourceTool {
  tool: string
  version: string
  spec?: string
  arch: string
  sha256: string
  size: number
  source: string
  os?: string
  cached?: boolean | string
  cache_state?: string
  cache_status?: string
  available?: boolean
  missing?: boolean
  on_demand?: boolean
  preset?: boolean
  verified?: boolean
  state?: string
  status?: string
}

export interface ToolReadiness {
  readiness?: 'ready' | 'partial' | 'failed' | 'initializing' | 'unavailable'
  counts?: { target: number; ready: number; failed?: number; pending?: number; retrying?: number }
}

export interface ToolSourceToolList extends ToolReadiness {
  items: ToolSourceTool[]
  total?: number
}

export interface ToolSourceStatus extends ToolReadiness {
  import_configured?: boolean
  limits?: { allow_on_demand: boolean; allow_public: boolean }
  targets?: { platform: string; spec: string; status: string; message?: string; attempts: number; next_retry?: string }[]
  catalog_error?: string
  index_digest?: string
  by_platform?: { platform: string; target: number; ready: number }[]
  allow_public?: boolean
  revision: string
  total_bytes: number
  used_bytes: number
  allow_on_demand: boolean
  mode: string
  initialized?: boolean
  staging_bytes?: number
  reclaimable_bytes?: number
  preset_bytes?: number
  upstreams?: Array<{
    id: string
    healthy?: boolean
    message?: string
    checked_at?: string
  }>
}

export interface ToolSourceUpstream {
  id: string
  base_url: string
  credentials_secret: string
}

export interface ToolSourceSettings {
  allow_public?: boolean
  revision: string
  allow_on_demand: boolean
  upstreams: ToolSourceUpstream[]
}

export interface ToolSourceSettingsPayload {
  allow_public?: boolean
  revision: string
  allow_on_demand: boolean
  upstreams: ToolSourceUpstream[]
}

export interface ToolSourceJobFailure {
  tool?: string
  version?: string
  arch?: string
  target?: string
  code?: string
  message?: string
  error?: string
}

export interface ToolSourceJob {
  id: string
  operation: string
  status: string
  error?: string
  created_at: string
  updated_at?: string
  revision?: string
  target_revision?: string
  operator?: string
  progress?: number
  targets?: string[]
  platforms?: string[]
  upload_id?: string
  preview?: boolean
  prune_candidates?: string[]
  reclaimable_bytes?: number
  failures?: ToolSourceJobFailure[]
  missing?: ToolSourceJobFailure[]
}

export interface ToolSourceJobList {
  items: ToolSourceJob[]
  total?: number
}

export interface ToolSourceJobPayload {
  operation: string
  revision?: string
  targets?: string[]
  platforms?: string[]
  preview?: boolean
  upload_id?: string
  [key: string]: unknown
}

export interface ToolSourceUploadSession {
  id: string
  verified_parts?: Array<number | string>
  parts?: Array<number | string>
  expires_at?: string
  chunk_size?: number
  [key: string]: unknown
}

export interface ToolSourceUploadPartResult {
  part_number?: number
  verified?: boolean
  sha256?: string
  [key: string]: unknown
}

export interface ToolSourceUploadCreatePayload {
  file_name?: string
  size: number
  parts: number
  sha256: string
  operation?: string
  [key: string]: unknown
}

export interface MiddlewareCatalogTemplate {
  id: number
  name: string
  type: string
  version: string
  description?: string
  defaults: Record<string, unknown>
  form_schema: FormField[]
}

export interface MiddlewareCatalogShared {
  id: number
  name: string
  template_name: string
  template_type: string
  tenant?: string
  project?: string
  namespace: string
  share_scope: 'tenant' | 'project' | 'cluster' | string
  share_description?: string
  status: string
}

export interface MiddlewareQuotaUsage {
  used_instances: number
  max_instances: number
  used_cpu_millicores: number
  max_cpu_millicores: number
  used_memory_mb: number
  max_memory_mb: number
}

export interface MiddlewareCatalog {
  policy: DynamicMiddlewarePolicy
  quota: MiddlewareQuotaUsage
  templates: MiddlewareCatalogTemplate[]
  shared_instances: MiddlewareCatalogShared[]
}

export interface DynamicMiddlewareAttachPayload {
  alias?: string
  mode?: 'dedicated' | 'shared_attached'
  template_name?: string
  shared_instance_id?: number
  spec_override?: Record<string, unknown>
  reset_hook?: string
  wait_ready?: boolean
  wait_timeout_sec?: number
}

export interface MiddlewareBindingInfo {
  alias: string
  mode: string
  instance_id: number
  instance_name: string
  template: string
  host: string
  port: number
  database?: string
}

export interface DynamicMiddlewareResult {
  binding: MiddlewareBinding
  info: MiddlewareBindingInfo
  env_prefix: string
  env_keys: string[]
  source_cmd: string
  ready: boolean
  message?: string
}

export interface UpdateInstanceSharingPayload {
  shareable: boolean
  share_scope: 'tenant' | 'project' | 'cluster'
  share_description?: string
}

export interface EnvironmentStatus {
  git?: EnvironmentGitConfig
  environment: EnvironmentInstance
  runtime: {
    pod_name: string
    ready: boolean
    envd_ok: boolean
    cdp_ready: boolean
    message?: string
  }
  middlewares: Array<{
    alias: string
    mode: string
    instance_id: number
    instance_name: string
    template_name?: string
    status: string
    live: boolean
  }>
  endpoints?: ExposedEndpointStatus[]
}

export interface MCPSession {
  id: string
  env_id: string
  owner_user: string
  client_name?: string
  allowed_tools: string[]
  status: 'active' | 'revoked' | 'expired' | string
  expires_at: string
  last_used_at?: string
  created_at: string
  token?: string
  mcp_endpoint?: string
}

export type MCPGatewayTokenScope = 'env' | 'user' | 'ci' | 'env_external'

export interface MCPGatewayToken<Scope extends MCPGatewayTokenScope = 'env' | 'user' | 'ci'> {
  id: string
  name: string
  token_prefix: string
  scope_type: Scope
  owner_user: string
  tenant?: string
  project?: string
  env_id?: string
  allowed_tools: string[]
  status: string
  expires_at?: string
  revoked_at?: string
  last_used_at?: string
  created_at: string
  token?: string
  gateway_endpoint?: string
  ca_cert_url?: string
  skill_download_url?: string
  client_configs?: {
    antigravity?: unknown
    codex?: unknown
    dsh?: unknown
    claude?: unknown
    cursor?: unknown
    [key: string]: unknown
  }
}

export interface CreateMCPGatewayTokenPayload {
  name: string
  scope_type?: 'user' | 'ci' | 'env_external'
  tenant?: string
  project?: string
  env_id?: string
  ttl_minutes?: number
  allowed_tools?: string[]
  allow_expose?: boolean
}

export interface LLMProvider {
  id: number
  name: string
  scope: 'platform' | 'tenant'
  tenant?: string
  protocol: 'openai' | 'anthropic' | 'gemini'
  wire_api: LLMWireAPI
  base_url: string
  models: LLMModel[]
  default_model: string
  allowed_models: string[]
  routes?: LLMProviderRoute[]
  enabled: boolean
  created_at: string
  updated_at: string
}

export interface LLMProviderRoute {
  client_protocol: 'openai' | 'anthropic' | 'gemini'
  upstream_protocol: 'openai' | 'anthropic' | 'gemini'
  wire_api: LLMWireAPI
  base_url: string
  mode: 'passthrough'
  enabled: boolean
}

export type LLMWireAPI = 'openai-chat' | 'openai-responses' | 'anthropic-messages' | 'gemini'

export interface LLMModel {
  id: string
  display_name?: string
  context_window?: number
  max_output_tokens?: number
  reasoning_effort?: string
  supports_responses?: boolean
}

export interface FetchedLLMModel {
  id: string
  display_name: string
  context_window?: number
  max_output_tokens?: number
}

export interface FetchLLMModelsRequest {
  protocol: 'openai' | 'anthropic'
  base_url: string
  api_key?: string
  provider_id?: number
  tenant?: string
}

export interface FetchLLMModelsResponse {
  items: FetchedLLMModel[]
  total: number
  endpoint: string
}

export interface LLMVirtualKey {
  id: string
  env_id: string
  provider_id: number
  max_tokens: number
  used_tokens: number
  request_count: number
  status: 'active' | 'revoked' | 'expired' | string
  expires_at: string
  created_at: string
  key?: string
}

export interface RunArtifact {
  // A verification initially records only the Pod and session.
  name?: string
  size?: number
  artifact_id?: string
  sha256?: string
  source_sha256?: string
  suite_sha256?: string
  pod?: string
  pod_uid?: string
  session_id?: string
  repositories?: { directory: string; commit: string; patch_sha256: string }[]
}

export type TaskArtifactKind = 'input_attachment' | 'deliverable' | 'e2e_evidence'

export interface TaskArtifact {
  artifact_id: string
  env_id: string
  run_id: string
  kind: TaskArtifactKind
  filename: string
  size_bytes: number
  sha256: string
  content_type: string
  created_by: string
  created_at: string
  expires_at: string
  state: 'delivered' | 'expired'
}

export interface E2ERun {
  session_id?: string
  write_mode?: 'workspace_write' | 'read_only'
  pre_snapshot_ref?: string
  post_snapshot_ref?: string
  id: string
  env_id: string
  trigger_user: string
  mode: string
  cli_name: string
  prompt_or_command: string
  status: 'queued' | 'running' | 'passed' | 'failed' | 'timeout' | 'cancelled' | 'invalid' | 'unarchived' | string
  exit_code?: number | null
  log_summary: string
  artifacts: RunArtifact[]
  started_at?: string | null
  finished_at?: string | null
  created_at: string
}

export interface AuditLog {
  id: number
  actor: string
  action: string
  entity: string
  payload?: Record<string, unknown>
  at: string
}

export interface Setting {
  category: string
  key: string
  value: unknown
  editable: boolean
}

export interface EnvironmentFilter {
  cluster?: string
  namespace?: string
  group_uid?: string
  tenant?: string
  project?: string
  owner?: string
  includeDeleted?: boolean
}

export interface CreateEnvironmentPayload {
  name: string
  template_id?: number
  cluster: string
  namespace?: string
  isolation_mode?: string
  /** Supplying a resource group requires all three group fields. */
  group_uid?: string
  group_name?: string
  group_namespace?: string
  tenant?: string
  project?: string
  ttl_minutes?: int
  git_branch?: string
  git_commit?: string
  git_config?: EnvironmentGitConfig
  use_own_llm_key?: boolean
  llm_provider_id?: number
  llm_model?: string
  llm_max_tokens?: number
  env_overrides?: Record<string, string>
  env_groups?: string[]
  env_credential_refs?: Record<string, number>
  runtime_image?: string
  middlewares?: MiddlewarePreset[]
  replace_template_presets?: boolean
  dynamic_policy?: DynamicMiddlewarePolicy
  env_key?: string
}

export interface ResetPreview {
  revision: string
  ide_available?: boolean
  ide_active?: boolean
  repositories: { directory: string; changes: string; unavailable?: boolean }[]
  seed_aliases: string[]
  browser_enabled: boolean
  hooks: { alias: string; instance_id: number; shared: boolean; script: string }[]
  reset_script: string
}

export interface ResetEnvironmentPayload {
  reset_git: boolean
  reset_ide?: boolean
  reset_middlewares: boolean
  reset_browser: boolean
  reset_hooks: string[]
  reset_script: boolean
  preview_revision: string
}

export interface WorkspaceRevision {
  workspace_id: string
  revision_id: string
  tenant?: string
  owner_user?: string
  trigger_kind: 'manual' | 'stop' | 'ttl' | 'pre_reset' | string
  sha256: string
  size_bytes: number
  manifest_json?: unknown
  created_at: string
}

export interface WorkspaceRevisionList {
  items: WorkspaceRevision[]
  enabled: boolean
  archive_status: string
  archive_hold_until?: string | null
  export_available: boolean
  warning?: string
}

export interface WorkspaceRestoreResult {
  revision_id: string
  backup: WorkspaceRevision
}

export interface ExposeEnvironmentPayload {
  target_type: 'runtime_port' | 'ide_port' | 'middleware'
  target_alias_or_port: string
  gateway_type: string
  node_port?: number
  ingress_host?: string
  ingress_class?: string
  ingress_tls_secret?: string
}

export interface CreateMiddlewareInstancePayload {
  name: string
  template_id: number
  cluster: string
  namespace: string
  tenant?: string
  project?: string
  spec?: Record<string, unknown>
  deploy?: boolean
}

export interface CreateMCPSessionPayload {
  client_name?: string
  allowed_tools?: string[]
  ttl_minutes?: number
}

export interface LLMProviderPayload {
  name: string
  scope: string
  tenant?: string
  protocol: string
  wire_api: string
  base_url: string
  api_key?: string
  models: LLMModel[]
  default_model: string
  allowed_models: string[]
  routes?: LLMProviderRoute[]
  enabled: boolean
}

export interface CreateLLMKeyPayload {
  provider_id: number
  max_tokens?: number
  ttl_minutes?: number
}

export interface StartRunPayload {
  resume_session_id?: string
  write_mode?: 'workspace_write' | 'read_only'
  mode?: string
  cli_name?: string
  prompt?: string
  cmd?: string[]
  cwd?: string
  env?: Record<string, string>
  timeout_seconds?: number
}

type int = number
