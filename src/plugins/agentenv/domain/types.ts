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
}

export interface MiddlewarePreset {
  alias: string
  mode: 'dedicated' | 'shared_attached'
  template_name?: string
  shared_instance_id?: number
  spec_override?: Record<string, unknown>
  reset_hook?: string
}

export interface EnvironmentGitConfig {
  repo_url: string
  branch?: string
  commit?: string
  auth_secret_name?: string
  subdir?: string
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
  runtime_class_name?: string
  workspace_pvc_name?: string
  runtime_resources: Record<string, unknown>
  agent_cli_config: Record<string, unknown>
  browser_enabled: boolean
  browser_spec?: Record<string, unknown>
  middleware_presets: MiddlewarePreset[]
  git_config: EnvironmentGitConfig
  bootstrap_hooks: EnvironmentBootstrapHooks
  network_policy_spec: EnvironmentNetworkPolicy
  llm_provider_id?: number
  default_ttl_minutes: number
  created_at?: string
  updated_at?: string
}

export interface ExposedEndpoint {
  id: string
  target_type: string
  target: string
  gateway_type: string
  internal_host: string
  addresses: string[]
  port: number
}

export interface MiddlewareBinding {
  id: number
  env_id: string
  instance_id: number
  mode: string
  alias: string
  injected_env_keys: string[]
  reset_hook?: string
}

export interface EnvironmentInstance {
  id: string
  name: string
  template_id: number
  tenant?: string
  project?: string
  cluster: string
  namespace: string
  isolation_mode: 'space_shared' | 'dedicated_ns'
  owner_user: string
  status: string
  status_message?: string
  runtime_pod_name?: string
  runtime_deployment_name?: string
  exposed_endpoints: ExposedEndpoint[]
  resource_refs: ResourceRef[]
  bindings?: MiddlewareBinding[]
  expires_at: string
  created_at: string
  updated_at: string
}

export interface EnvironmentStatus {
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
  name: string
  size: number
}

export interface E2ERun {
  id: string
  env_id: string
  trigger_user: string
  mode: string
  cli_name: string
  prompt_or_command: string
  status: 'queued' | 'running' | 'passed' | 'failed' | 'timeout' | 'cancelled' | string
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
  tenant?: string
  project?: string
  owner?: string
  includeDeleted?: boolean
}

export interface CreateEnvironmentPayload {
  name: string
  template_id: number
  cluster: string
  namespace: string
  isolation_mode: string
  tenant?: string
  project?: string
  ttl_minutes?: int
  git_branch?: string
  git_commit?: string
  use_own_llm_key?: boolean
  llm_provider_id?: number
  llm_model?: string
  llm_max_tokens?: number
  env_overrides?: Record<string, string>
}

export interface ResetEnvironmentPayload {
  reset_git?: boolean
  reset_middlewares?: boolean
  reset_browser?: boolean
}

export interface ExposeEnvironmentPayload {
  target_type: string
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
  mode?: string
  cli_name?: string
  prompt?: string
  cmd?: string[]
  cwd?: string
  env?: Record<string, string>
  timeout_seconds?: number
}

type int = number
