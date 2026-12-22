import { request } from './http'

export type AssistantRuntimeState = 'preparing' | 'ready' | 'failed' | 'stopped'
export type AssistantTurnStatus = 'queued' | 'running' | 'passed' | 'failed' | 'timeout' | 'cancelled' | string

export interface AssistantRuntime {
  owner_user: string
  environment_id?: string
  state: AssistantRuntimeState
  failure_reason?: string
  expires_at?: string
  created_at?: string
  updated_at?: string
}

export interface AssistantStatus {
  runtime?: AssistantRuntime
  state: AssistantRuntimeState
  ready: boolean
}

export interface AssistantConversation {
  id: string
  owner_user: string
  environment_id?: string
  title?: string
  context_summary?: string
  created_at: string
  updated_at: string
}

export interface AssistantUIAction {
  action_id?: string
  action?: {
    type?: string
    route?: string
    params?: Record<string, string>
  }
  expires_at?: string
}

export interface AssistantTurn {
  id: string
  conversation_id: string
  owner_user: string
  prompt: string
  context_json?: string
  run_id?: string
  status: AssistantTurnStatus
  output?: string
  ui_actions?: string
  created_at: string
  updated_at: string
}

export interface AssistantConversationDetail {
  conversation: AssistantConversation
  turns: AssistantTurn[]
}

const base = '/api/v1/agentenv/v1/assistant'

export function getAssistantStatus(signal?: AbortSignal): Promise<AssistantStatus> {
  return request<AssistantStatus>({ url: base, method: 'GET', signal, silent: true })
}

export function ensureAssistantRuntime(): Promise<AssistantStatus> {
  return request<AssistantStatus>({ url: `${base}/runtime`, method: 'POST', silent: true })
}

export function restartAssistantRuntime(): Promise<AssistantStatus> {
  return request<AssistantStatus>({ url: `${base}/runtime/restart`, method: 'POST', silent: true })
}

export function deleteAssistantRuntime(): Promise<void> {
  return request<void>({ url: `${base}/runtime`, method: 'DELETE', silent: true })
}

export async function listAssistantConversations(signal?: AbortSignal): Promise<AssistantConversation[]> {
  const answer = await request<{ items?: AssistantConversation[] }>({ url: `${base}/conversations`, signal, silent: true })
  return Array.isArray(answer.items) ? answer.items : []
}

export function createAssistantConversation(title?: string): Promise<AssistantConversation> {
  return request<AssistantConversation>({
    url: `${base}/conversations`,
    method: 'POST',
    data: title ? { title } : {},
    silent: true,
  })
}

export function getAssistantConversation(id: string, signal?: AbortSignal): Promise<AssistantConversationDetail> {
  return request<AssistantConversationDetail>({
    url: `${base}/conversations/${encodeURIComponent(id)}`,
    signal,
    silent: true,
  })
}

export function deleteAssistantConversation(id: string): Promise<void> {
  return request<void>({
    url: `${base}/conversations/${encodeURIComponent(id)}`,
    method: 'DELETE',
    silent: true,
  })
}

export function sendAssistantMessage(conversationId: string, payload: { prompt: string; context: unknown }): Promise<AssistantTurn> {
  return request<AssistantTurn>({
    url: `${base}/conversations/${encodeURIComponent(conversationId)}/messages`,
    method: 'POST',
    data: payload,
    silent: true,
  })
}

export function getAssistantTurn(conversationId: string, messageId: string, signal?: AbortSignal): Promise<AssistantTurn> {
  return request<AssistantTurn>({
    url: `${base}/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}`,
    signal,
    silent: true,
  })
}

export function cancelAssistantTurn(conversationId: string, messageId: string): Promise<AssistantTurn> {
  return request<AssistantTurn>({
    url: `${base}/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}/cancel`,
    method: 'POST',
    silent: true,
  })
}
