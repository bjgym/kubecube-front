import { msg } from '@/shell/i18n/messages'
import { agentGroupSessionsPath } from '@/plugins/agent/paths'
import type { PlatformMcpGrant, PlatformMcpNavigation, PlatformMcpTool, PlatformMcpToolOutcome } from './types'

/**
 * A tool without an explicit read-only hint is treated as requiring human
 * confirmation. A destructive hint wins even if a tool claims to be read-only,
 * and a mutation-shaped name cannot be waved through by a stale annotation.
 */
export function toolNeedsConfirmation(tool: PlatformMcpTool): boolean {
  const annotations = tool.annotations ?? {}
  if (annotations.destructiveHint === true) return true
  if (
    annotations.readOnlyHint === true &&
    !/^(?:create|update|patch|delete|apply|grant|revoke|approve|rotate|scale|restart|exec|run|write|set)_?/i.test(tool.name)
  ) {
    return false
  }
  return true
}

export function toolLabel(tool: PlatformMcpTool | undefined, fallback: string): string {
  return tool?.title || tool?.name || fallback
}

export function describeToolOutcome(outcome: PlatformMcpToolOutcome): string {
  if (!outcome.ok) {
    return msg('工具 {{0}} 执行失败：{{1}}', outcome.tool, outcome.error?.message || msg('平台拒绝了该调用'))
  }
  const confirmation = confirmationOf(outcome.result)
  if (confirmation) return describeConfirmation(confirmation)
  const result = asRecord(outcome.result)
  const items = result.items
  if (Array.isArray(items)) {
    const names = items
      .map((item) => {
        const record = asRecord(item)
        const name = record.displayName ?? record.name
        return typeof name === 'string' ? name : ''
      })
      .filter(Boolean)
    const named = names.length ? msg('：{{0}}{{1}}', names.slice(0, 5).join(msg('、')), names.length > 5 ? ' ' + msg('等') : '') : ''
    return msg('已返回 {{0}} 项{{1}}。', items.length, named)
  }
  if (typeof result.user === 'string') {
    return msg('当前平台用户：{{0}}{{1}}。', result.user, typeof result.mode === 'string' ? msg('（{{0}}）', result.mode) : '')
  }
  if (typeof result.path === 'string') {
    return msg('目标页面 · {{0}}。', typeof result.label === 'string' && result.label ? result.label : result.path)
  }
  if (typeof outcome.result === 'string') return outcome.result
  return msg('平台工具已返回结果。')
}

/**
 * A `prepare_*` platform tool never performs the write. It answers a
 * `Confirmation` and the console path the human must open; the existing
 * RBAC-protected form does the work. The assistant says so instead of implying
 * that anything was changed.
 */
export interface PlatformConfirmation {
  required: boolean
  action?: string
  summary?: string
  consolePath: string
  prefill?: Record<string, unknown>
  note?: string
}

export function confirmationOf(result: unknown): PlatformConfirmation | null {
  const record = asRecord(result)
  if (record.required !== true) return null
  if (typeof record.consolePath !== 'string' || !record.consolePath) return null
  const confirmation: PlatformConfirmation = { required: true, consolePath: record.consolePath }
  if (typeof record.action === 'string' && record.action) confirmation.action = record.action
  if (typeof record.summary === 'string' && record.summary) confirmation.summary = record.summary
  if (typeof record.note === 'string' && record.note) confirmation.note = record.note
  if (isRecord(record.prefill)) confirmation.prefill = record.prefill
  return confirmation
}

export function assistantTarget(navigation: PlatformMcpNavigation | undefined, confirmation: PlatformConfirmation | null) {
  const target = navigation ?? (confirmation ? { path: confirmation.consolePath, label: confirmation.summary } : null)
  if (!target || (confirmation?.action !== 'agent_session_create' && confirmation?.action !== 'agent_session_revoke')) return target

  // Older servers point session forms at group details. Resolve the destination
  // before navigation so the draft and the link in the conversation agree.
  const legacy = target.path.match(/^\/control\/agent\/resource-groups\/([^/?#]+)\/([^/?#]+)(\?.*)?$/)
  if (!legacy) return target
  const [, namespace, group, search = ''] = legacy
  return {
    ...target,
    path: agentGroupSessionsPath(search, decodeURIComponent(namespace), decodeURIComponent(group)),
  }
}

export function describeConfirmation(confirmation: PlatformConfirmation): string {
  const what = confirmation.summary || confirmation.action || msg('该平台操作')
  return msg('{{0}}需要人工确认，助手不会自行执行；请在控制台表单中核对并提交。', what)
}

export function formatToolOutcomeDetail(outcome: PlatformMcpToolOutcome): string {
  const value = outcome.ok
    ? outcome.navigation
      ? { result: outcome.result, navigation: outcome.navigation }
      : outcome.result
    : outcome.error
  if (value === undefined) return outcome.text || ''
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2)
  return text.length > 6000 ? `${text.slice(0, 6000)}\n…` : text
}

export type PlatformGrantStatus = 'active' | 'expired' | 'revoked'

export function grantStatus(grant: PlatformMcpGrant, now: number = Date.now()): PlatformGrantStatus {
  if (grant.revoked) return 'revoked'
  const expiresAt = new Date(grant.expiresAt).getTime()
  if (Number.isFinite(expiresAt) && expiresAt <= now) return 'expired'
  return 'active'
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}
