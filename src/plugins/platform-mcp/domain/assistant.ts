import { msg } from '@/shell/i18n/messages'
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
  const draft = draftResultOf(outcome.result)
  if (draft) return describeDraftResult(draft)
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
 * The server's normalized form result. It names the action and target the
 * human may complete; the assistant only opens the existing form and never
 * submits or accepts on the person's behalf.
 */
export interface PlatformMcpDraftResult {
  draftId: string
  action: string
  target: Record<string, unknown>
  fields: Record<string, unknown>
  missingFields: string[]
  permission: { allowed: true }
  requiresHumanSubmit: true
  form: string
  summary?: string
  note?: string
  consolePath: string
}

export function draftResultOf(result: unknown): PlatformMcpDraftResult | null {
  const record = asRecord(result)
  if (typeof record.draftId !== 'string' || !record.draftId) return null
  if (typeof record.action !== 'string' || !record.action) return null
  if (typeof record.consolePath !== 'string' || !record.consolePath) return null
  if (!isRecord(record.target) || !isRecord(record.fields)) return null
  if (!Array.isArray(record.missingFields) || !record.missingFields.every((value) => typeof value === 'string')) return null
  const permission = asRecord(record.permission)
  if (permission.allowed !== true) return null
  if (record.requiresHumanSubmit !== true) return null
  if (typeof record.form !== 'string' || record.form !== record.action) return null
  const draft: PlatformMcpDraftResult = {
    draftId: record.draftId,
    action: record.action,
    target: record.target,
    fields: record.fields,
    missingFields: record.missingFields,
    permission: { allowed: true },
    requiresHumanSubmit: true,
    form: record.form,
    consolePath: record.consolePath,
  }
  if (typeof record.summary === 'string' && record.summary) draft.summary = record.summary
  if (typeof record.note === 'string' && record.note) draft.note = record.note
  return draft
}

export function assistantTarget(navigation: PlatformMcpNavigation | undefined, draft: PlatformMcpDraftResult | null = null) {
  return navigation ?? (draft ? { path: draft.consolePath, label: draft.summary } : null)
}

export function describeDraftResult(draft: PlatformMcpDraftResult): string {
  const what = draft.summary || draft.action || msg('该平台操作')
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
