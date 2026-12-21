import { request } from './http'

/**
 * The AI working environment surface behind a resource group. It is served by
 * the optional agentenv component; when that component is off the console
 * never queries it because the card is gated on the agentenv feature flag.
 */
export type AIEnvironmentState = 'preparing' | 'ready' | 'failed' | 'stopped'

export interface AIEnvironmentRecord {
  group_uid: string
  group_cluster: string
  group_namespace: string
  group_name: string
  preset: 'analyze' | 'sandbox' | string
  /** Lifetime in seconds; -1 means the environment has no practical time limit. */
  ttl_seconds?: number
  session_namespace?: string
  session_name?: string
  environment_id?: string
  owner_user: string
  last_operator?: string
  state: AIEnvironmentState
  failure_reason?: string
  expires_at?: string
  created_at: string
  updated_at: string
}

export interface AIEnvironmentPresetOption {
  name: string
  available: boolean
  reason?: string
}

export interface AIEnvironmentOptions {
  presets: AIEnvironmentPresetOption[]
  defaultTTLSeconds: number
  maxTTLSeconds: number
  unlimitedAllowed?: boolean
}

export interface AIEnvironmentGroup {
  cluster: string
  namespace: string
  name: string
  uid: string
}

export interface AIEnvironmentTask {
  id: string
  env_id: string
  trigger_user: string
  mode: string
  cli_name: string
  prompt_or_command: string
  status: 'queued' | 'running' | 'passed' | 'failed' | 'timeout' | 'cancelled' | string
  exit_code?: number | null
  log_summary: string
  artifacts?: Array<Record<string, unknown>>
  started_at?: string | null
  finished_at?: string | null
  created_at: string
}

const base = '/api/v1/agentenv/v1/ai-environments'

interface ErrorPayload {
  code?: string
  error?: string
  message?: string
}

function errorMessage(error: unknown, fallback: string): string {
  const data = (error as { data?: ErrorPayload } | null)?.data
  const message = data?.error || data?.message
  return typeof message === 'string' && message.trim() ? message : fallback
}

async function aiRequest<T>(config: Parameters<typeof request>[0]): Promise<T> {
  try {
    return await request<T>({ ...config, silent: true })
  } catch (error) {
    throw new Error(errorMessage(error, 'AI 工作环境请求失败，请稍后重试'), { cause: error })
  }
}

export async function listAIEnvironments(groupUID: string, signal?: AbortSignal): Promise<AIEnvironmentRecord[]> {
  const answer = await aiRequest<{ items?: AIEnvironmentRecord[] }>({
    url: base,
    params: { group_uid: groupUID },
    signal,
  })
  return Array.isArray(answer.items) ? answer.items : []
}

export function getAIEnvironmentOptions(group: AIEnvironmentGroup, signal?: AbortSignal): Promise<AIEnvironmentOptions> {
  return aiRequest<AIEnvironmentOptions>({
    url: `${base}/options`,
    params: { cluster: group.cluster, namespace: group.namespace, name: group.name, uid: group.uid },
    signal,
  })
}

export async function createAIEnvironment(input: {
  group: AIEnvironmentGroup
  preset: string
  ttlSeconds?: number
  replace?: boolean
}): Promise<AIEnvironmentRecord> {
  const answer = await aiRequest<{ environment: AIEnvironmentRecord }>({
    url: base,
    method: 'POST',
    data: {
      group: input.group,
      preset: input.preset,
      ...(input.ttlSeconds ? { ttl_seconds: input.ttlSeconds } : {}),
      ...(input.replace ? { replace: true } : {}),
    },
  })
  return answer.environment
}

export async function stopAIEnvironment(groupUID: string): Promise<AIEnvironmentRecord> {
  const answer = await aiRequest<{ environment: AIEnvironmentRecord }>({
    url: `${base}/${encodeURIComponent(groupUID)}/stop`,
    method: 'POST',
  })
  return answer.environment
}

export async function retryAIEnvironment(groupUID: string): Promise<AIEnvironmentRecord> {
  const answer = await aiRequest<{ environment: AIEnvironmentRecord }>({
    url: `${base}/${encodeURIComponent(groupUID)}/retry`,
    method: 'POST',
  })
  return answer.environment
}

export async function renewAIEnvironment(groupUID: string, ttlSeconds?: number): Promise<AIEnvironmentRecord> {
  const answer = await aiRequest<{ environment: AIEnvironmentRecord }>({
    url: `${base}/${encodeURIComponent(groupUID)}/renew`,
    method: 'POST',
    data: ttlSeconds ? { ttl_seconds: ttlSeconds } : {},
  })
  return answer.environment
}

export async function deleteAIEnvironment(groupUID: string): Promise<void> {
  await aiRequest<{ deleted?: string }>({
    url: `${base}/${encodeURIComponent(groupUID)}`,
    method: 'DELETE',
  })
}

export async function listAIEnvironmentTasks(groupUID: string, signal?: AbortSignal): Promise<AIEnvironmentTask[]> {
  const answer = await aiRequest<{ items?: AIEnvironmentTask[] }>({
    url: `${base}/${encodeURIComponent(groupUID)}/tasks`,
    signal,
  })
  return Array.isArray(answer.items) ? answer.items : []
}

export function startAIEnvironmentTask(groupUID: string, prompt: string): Promise<AIEnvironmentTask> {
  return aiRequest<AIEnvironmentTask>({
    url: `${base}/${encodeURIComponent(groupUID)}/tasks`,
    method: 'POST',
    data: { prompt },
  })
}

export function getAIEnvironmentTask(groupUID: string, runID: string, signal?: AbortSignal): Promise<AIEnvironmentTask> {
  return aiRequest<AIEnvironmentTask>({
    url: `${base}/${encodeURIComponent(groupUID)}/tasks/${encodeURIComponent(runID)}`,
    signal,
  })
}

/**
 * The generic group-level agent environment access. It is independent of the
 * AI working-environment scheme: a person can see and edit which templates AI
 * may use and which environment is exposed, even when a scheme supplied it.
 */
export type EnvironmentTemplateMode = 'all' | 'selected' | 'none'
export type EnvironmentBindingMode = 'auto' | 'environment' | 'none'

export interface EnvironmentTemplateOption {
  id: number
  name: string
}

export interface EnvironmentAccessPolicy {
  template_mode: EnvironmentTemplateMode
  allowed_template_ids: number[]
  allowed_templates: EnvironmentTemplateOption[]
}

export interface EnvironmentAccessEnvironment {
  id: string
  name: string
  template_id: number
  template_name: string
  status: string
  expires_at?: string
}

export interface EnvironmentAccessBinding {
  environment_id: string
  name?: string
  template_id?: number
  template_name?: string
  status?: string
  expires_at?: string
  source: string
}

export interface AgentEnvironmentAccess {
  group_uid: string
  group_cluster: string
  group_namespace: string
  group_name: string
  policy: EnvironmentAccessPolicy
  /** The stored mode: auto falls back to the operation scheme's environment. */
  binding_mode: EnvironmentBindingMode
  binding_environment_id: string
  binding: EnvironmentAccessBinding | null
  accessible: boolean
  blocked_reason?: string
  templates: EnvironmentTemplateOption[]
  environments: EnvironmentAccessEnvironment[]
}

export interface AgentEnvironmentAccessInput {
  template_mode: EnvironmentTemplateMode
  allowed_template_ids: number[]
  binding_mode: EnvironmentBindingMode
  binding_environment_id: string
}

const accessBase = '/api/v1/agentenv/v1/agent-environment-access'

export function getAgentEnvironmentAccess(group: AIEnvironmentGroup, signal?: AbortSignal): Promise<AgentEnvironmentAccess> {
  return aiRequest<AgentEnvironmentAccess>({
    url: `${accessBase}/${encodeURIComponent(group.uid)}`,
    params: { cluster: group.cluster, namespace: group.namespace, name: group.name },
    signal,
  })
}

export function saveAgentEnvironmentAccess(group: AIEnvironmentGroup, input: AgentEnvironmentAccessInput): Promise<AgentEnvironmentAccess> {
  return aiRequest<AgentEnvironmentAccess>({
    url: `${accessBase}/${encodeURIComponent(group.uid)}`,
    method: 'PUT',
    params: { cluster: group.cluster, namespace: group.namespace, name: group.name },
    data: input,
  })
}
