import { msg } from '@/shell/i18n/messages'
import { request } from './http'

export type AIEnvironmentState = 'preparing' | 'ready' | 'failed' | 'cleanup_pending' | 'stopped'

export interface AIEnvironmentRecord {
  id: string
  name: string
  template_id?: number
  template_name?: string
  llm_provider_id?: number
  llm_model?: string
  cluster: string
  namespace: string
  /** Lifetime in seconds; -1 means the environment has no practical time limit. */
  ttl_seconds?: number
  environment_id?: string
  workspace_id?: string
  archive_status?: string
  archive_hold_until?: string | null
  owner_user: string
  last_operator?: string
  state: AIEnvironmentState
  failure_reason?: string
  expires_at?: string
  created_at: string
  updated_at: string
}

export interface AIRuntimeTemplate {
  id: number
  name: string
  description?: string
  runtime_image: string
  default_ttl_minutes: number
  browser_enabled: boolean
  disabled_reason?: string
  llm_provider_id?: number
  llm_model?: string
  model_hint?: string
  model_required?: boolean
}

export interface AIEnvironmentOptions {
  defaultTTLSeconds: number
  maxTTLSeconds: number
  unlimitedAllowed?: boolean
  defaultTemplateId?: number
  templates: AIRuntimeTemplate[]
  models: Array<{ provider_id: number; provider_name: string; model: string }>
}

export interface AIEnvironmentScope {
  cluster: string
  namespace: string
}

export interface AIEnvironmentTask {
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
  status: 'queued' | 'running' | 'passed' | 'failed' | 'timeout' | 'cancelled' | string
  exit_code?: number | null
  log_summary: string
  artifacts?: Array<Record<string, unknown>>
  started_at?: string | null
  finished_at?: string | null
  created_at: string
}

const base = '/api/v1/agentenv/v1/ai-environments'
// Releasing a runtime can synchronously archive its volume. Match the AgentEnv proxy read timeout.
const workspaceReleaseTimeout = 60 * 60 * 1000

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
    throw new Error(errorMessage(error, msg('AI 工作环境请求失败，请稍后重试')), { cause: error })
  }
}

export async function listAIEnvironments(scope: AIEnvironmentScope, signal?: AbortSignal): Promise<AIEnvironmentRecord[]> {
  const answer = await aiRequest<{ items?: AIEnvironmentRecord[] }>({
    url: base,
    params: scope,
    signal,
  })
  return Array.isArray(answer.items) ? answer.items : []
}

export function getAIEnvironmentOptions(scope: AIEnvironmentScope, signal?: AbortSignal): Promise<AIEnvironmentOptions> {
  return aiRequest<AIEnvironmentOptions>({
    url: `${base}/options`,
    params: scope,
    signal,
  })
}

export async function createAIEnvironment(
  input: AIEnvironmentScope & { name: string; templateId: number; llmProviderId: number; llmModel: string; ttlSeconds: number },
): Promise<AIEnvironmentRecord> {
  const answer = await aiRequest<{ environment: AIEnvironmentRecord }>({
    url: base,
    method: 'POST',
    data: {
      cluster: input.cluster,
      namespace: input.namespace,
      name: input.name,
      template_id: input.templateId,
      llm_provider_id: input.llmProviderId,
      llm_model: input.llmModel,
      ttl_seconds: input.ttlSeconds,
    },
  })
  return answer.environment
}

export async function stopAIEnvironment(id: string): Promise<AIEnvironmentRecord> {
  const answer = await aiRequest<{ environment: AIEnvironmentRecord }>({
    url: `${base}/${encodeURIComponent(id)}/stop`,
    timeout: workspaceReleaseTimeout,
    method: 'POST',
  })
  return answer.environment
}

export async function retryAIEnvironment(id: string): Promise<AIEnvironmentRecord> {
  const answer = await aiRequest<{ environment: AIEnvironmentRecord }>({
    url: `${base}/${encodeURIComponent(id)}/retry`,
    timeout: workspaceReleaseTimeout,
    method: 'POST',
  })
  return answer.environment
}

export async function renewAIEnvironment(id: string, ttlSeconds?: number): Promise<AIEnvironmentRecord> {
  const answer = await aiRequest<{ environment: AIEnvironmentRecord }>({
    url: `${base}/${encodeURIComponent(id)}/renew`,
    method: 'POST',
    data: ttlSeconds ? { ttl_seconds: ttlSeconds } : {},
  })
  return answer.environment
}

export async function deleteAIEnvironment(id: string): Promise<void> {
  await aiRequest<{ deleted?: string }>({
    url: `${base}/${encodeURIComponent(id)}`,
    timeout: workspaceReleaseTimeout,
    method: 'DELETE',
  })
}

export async function listAIEnvironmentTasks(id: string, signal?: AbortSignal): Promise<AIEnvironmentTask[]> {
  const answer = await aiRequest<{ items?: AIEnvironmentTask[] }>({
    url: `${base}/${encodeURIComponent(id)}/tasks`,
    signal,
  })
  return Array.isArray(answer.items) ? answer.items : []
}

export function startAIEnvironmentTask(
  id: string,
  prompt: string,
  options: { cli_name?: string; resume_session_id?: string; write_mode?: AIEnvironmentTask['write_mode'] } = {},
): Promise<AIEnvironmentTask> {
  return aiRequest<AIEnvironmentTask>({
    url: `${base}/${encodeURIComponent(id)}/tasks`,
    method: 'POST',
    data: { prompt, ...options },
  })
}

export function getAIEnvironmentTask(id: string, runID: string, signal?: AbortSignal): Promise<AIEnvironmentTask> {
  return aiRequest<AIEnvironmentTask>({
    url: `${base}/${encodeURIComponent(id)}/tasks/${encodeURIComponent(runID)}`,
    signal,
  })
}
