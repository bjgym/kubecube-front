import { queryOptions } from '@tanstack/react-query'
import { msg } from '@/shell/i18n/messages'
import type { Tone } from '@/shell/components/feedback.tsx'
import { ApiError, type AgentEnvApi } from './api'
import { errorMessage } from './helpers'
import type { WorkspaceRevisionList } from './types'

export const WORKSPACE_REVISION_RETENTION = 5

export function supportsWorkspaceRevisions(api: AgentEnvApi): boolean {
  return typeof api.getWorkspaceRevisions === 'function'
}

export function workspaceMutationKey(envId: string) {
  return ['agentenv', 'workspace-write', envId]
}

export function workspaceRevisionsQueryOptions(api: AgentEnvApi, envId: string) {
  return queryOptions({
    queryKey: ['agentenv', 'workspace-revisions', envId],
    queryFn: ({ signal }) => api.getWorkspaceRevisions(envId, { signal }),
    staleTime: 0,
    retry: false,
  })
}

export function workspaceExportUrl(api: AgentEnvApi, envId: string): string {
  if (typeof api.workspaceExportUrl === 'function') return api.workspaceExportUrl(envId)
  const base = typeof api.base === 'string' && api.base ? api.base.replace(/\/+$/, '') : '/api/v1/agentenv'
  return `${base}/v1/environments/${encodeURIComponent(envId)}/workspace/export.tar.gz`
}

export function workspaceArchiveStatusLabel(status?: string): string {
  switch (status) {
    case 'none':
      return msg('未归档')
    case 'clean':
      return msg('已就绪')
    case 'archiving':
      return msg('归档中')
    case 'archived':
      return msg('已归档')
    case 'archive_failed':
      return msg('归档失败')
    default:
      return status || msg('未知')
  }
}

export function workspaceArchiveStatusTone(status?: string): Tone {
  switch (status) {
    case 'clean':
      return 'success'
    case 'archiving':
      return 'info'
    case 'archived':
      return 'success'
    case 'archive_failed':
      return 'danger'
    default:
      return 'neutral'
  }
}

export function workspaceTriggerLabel(trigger?: string): string {
  switch (trigger) {
    case 'manual':
      return msg('手动保存')
    case 'stop':
      return msg('停用归档')
    case 'ttl':
      return msg('到期归档')
    case 'pre_reset':
      return msg('恢复前保护点')
    default:
      return trigger || '—'
  }
}

export function workspaceMutationBlockedReason(data: WorkspaceRevisionList | undefined, running: boolean): string {
  if (!data) return ''
  if (!data.enabled) return msg('当前环境未启用工作区归档。')
  if (data.archive_status === 'archiving') return msg('工作区正在归档，请稍后重试。')
  if (data.archive_status === 'archive_failed') return msg('归档失败期间不能创建或恢复工作区恢复点，请先处理归档失败。')
  if (data.archive_status === 'archived') return msg('已归档的工作区不支持原地恢复。')
  if (!running) return msg('环境运行中才能创建或恢复工作区恢复点。')
  return ''
}

export function workspaceActionError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'WORKSPACE_BUSY') return msg('工作区有运行中的任务或正在归档，请稍后重试。')
    if (error.code === 'WORKSPACE_ARCHIVE_FAILED') return msg('归档失败，已保留工作区卷，请及时下载或重试。')
    if (error.code === 'WORKSPACE_ARCHIVE_DISABLED') return msg('当前环境未启用工作区归档。')
    if (error.code === 'WORKSPACE_REVISION_NOT_FOUND') return msg('未找到工作区恢复点。')
    if (error.code === 'WORKSPACE_TRANSFER_FAILED') return msg('工作区操作失败，请稍后重试或联系管理员。')
  }
  return errorMessage(error)
}
