import { msg } from '@/shell/i18n/messages'
import { agentGroupSessionsPath } from '@/plugins/agent/paths'
import type { PlatformMcpGrant, PlatformMcpNavigation, PlatformMcpTool, PlatformMcpToolOutcome } from './types'

export type AssistantIntent =
  { kind: 'message'; text: string } | { kind: 'tool'; tool: string; arguments: Record<string, unknown>; label?: string }

export interface AssistantHistoryMessage {
  role: 'user' | 'assistant'
  text: string
}

export interface AssistantPlannerInput {
  onSource?: (value: string) => void
  message: string
  tools: PlatformMcpTool[]
  history: AssistantHistoryMessage[]
}

/**
 * A planner turns one user message into zero or more tool intents. The local
 * planner is deliberately deterministic; a runtime-backed planner can implement
 * this same contract and let the console keep ownership of confirmation,
 * navigation and the platform MCP credential.
 */
export type PlatformAssistantPlanner = (input: AssistantPlannerInput) => AssistantIntent[] | Promise<AssistantIntent[]>

interface PlannerRule {
  tool: string
  test: (text: string, lower: string) => boolean
  args: (text: string) => Record<string, unknown>
}

const rules: PlannerRule[] = [
  {
    tool: 'whoami',
    test: (text, lower) => /我是谁|当前用户|当前身份|whoami|who am i/i.test(text) || lower === 'who am i',
    args: () => ({}),
  },
  {
    tool: 'list_platform_capabilities',
    test: (text) => /平台能力|可用能力|能力列表|capabilities/i.test(text),
    args: () => ({}),
  },
  {
    tool: 'list_clusters',
    test: (text) => /集群|cluster/i.test(text),
    args: () => ({}),
  },
  {
    tool: 'list_tenants',
    test: (text) => /租户|tenant/i.test(text),
    args: () => ({}),
  },
  {
    tool: 'list_projects',
    test: (text) => /项目|project/i.test(text),
    args: (text) => compact({ tenant: namedValue(text, 'tenant') }),
  },
  {
    tool: 'list_namespaces',
    test: (text) => /命名空间|namespace|空间列表/i.test(text),
    args: (text) => compact({ cluster: namedValue(text, 'cluster') }),
  },
  {
    tool: 'list_resource_groups',
    test: (text) => /资源组|resource\s*group/i.test(text),
    args: (text) => compact({ cluster: namedValue(text, 'cluster') }),
  },
  {
    tool: 'list_agent_sessions',
    test: (text) => /资源会话|智能体会话|agent\s*session|会话列表|sessions?/i.test(text),
    args: (text) =>
      compact({
        namespace: namedValue(text, 'namespace'),
        group: namedValue(text, 'group'),
      }),
  },
  {
    tool: 'list_permission_requests',
    test: (text) => /权限申请|permission\s*request/i.test(text),
    args: (text) => compact({ phase: namedValue(text, 'phase') }),
  },
  {
    tool: 'list_modification_requests',
    test: (text) => /修改申请|modification\s*request/i.test(text),
    args: (text) => compact({ phase: namedValue(text, 'phase') }),
  },
  {
    tool: 'list_change_requests',
    test: (text) => /变更申请|变更单|change\s*request/i.test(text),
    args: (text) => compact({ phase: namedValue(text, 'phase') }),
  },
  {
    tool: 'list_users',
    test: (text) => /用户列表|用户|users?/i.test(text),
    args: () => ({}),
  },
]

export const planPlatformAssistant: (input: AssistantPlannerInput) => AssistantIntent[] = ({ message, tools }) => {
  const text = message.trim()
  if (!text) return []

  const names = new Set(tools.map((tool) => tool.name))
  const explicit = parseToolCommand(text)
  if (explicit) {
    if (explicit.kind === 'invalid') return [{ kind: 'message', text: explicit.text }]
    if (!names.has(explicit.tool)) return [{ kind: 'message', text: msg('当前平台没有提供工具 {{0}}。', explicit.tool) }]
    return [explicit]
  }

  const navigation = navigationIntent(text, names)
  if (navigation) return [navigation]

  const subject = text.replace(/\b(?:tenant|cluster|namespace|group|phase)\s*[=:]\s*["']?[^\s"'，,;；]+/gi, ' ')
  const lower = subject.toLowerCase()
  const matches = rules.filter((candidate) => names.has(candidate.tool) && candidate.test(subject, lower))
  if (matches.length > 1)
    return [
      { kind: 'message', text: msg('识别到多个查询目标，请在工具目录分别核对范围：{{0}}', matches.map((m) => m.tool).join(msg('、'))) },
    ]
  const rule = matches[0]
  if (rule && names.has(rule.tool)) {
    return [{ kind: 'tool', tool: rule.tool, arguments: rule.args(text) }]
  }

  return [
    {
      kind: 'message',
      text: msg(
        '我目前只能调用平台已声明的工具。可以试试“查看集群”“查看租户”“查看项目”“查看命名空间”“查看资源组”“查看权限申请”，或使用 /tool <工具名> <JSON 参数> 直接调用。',
      ),
    },
  ]
}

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

function parseToolCommand(text: string): Extract<AssistantIntent, { kind: 'tool' }> | { kind: 'invalid'; text: string } | null {
  const match = text.match(/^(?:\/tool|tool:)\s+([A-Za-z0-9_./-]+)(?:\s+([\s\S]+))?$/)
  if (!match) return null
  const tool = match[1]
  const rawArgs = match[2]?.trim()
  if (!rawArgs) return { kind: 'tool', tool, arguments: {} }
  try {
    const parsed = JSON.parse(rawArgs) as unknown
    if (!isRecord(parsed)) return { kind: 'invalid', text: msg('工具参数必须是 JSON 对象。') }
    return { kind: 'tool', tool, arguments: parsed }
  } catch {
    return { kind: 'invalid', text: msg('工具参数不是有效 JSON。示例：/tool {{0}} {"name":"web"}', tool) }
  }
}

function navigationIntent(text: string, names: Set<string>): AssistantIntent | null {
  if (!names.has('navigate')) return null
  const match = text.match(/(\/control\/[^\s，。;；]+|\/platform\/[^\s，。;；]+|\/settings\/[^\s，。;；]+)/)
  if (!match) return null
  const path = match[1].replace(/[),，。;；]+$/, '')
  if (!isInternalConsolePath(path)) return null
  return { kind: 'tool', tool: 'navigate', arguments: { path }, label: msg('打开控制台页面') }
}

function isInternalConsolePath(path: string): boolean {
  if (!path.startsWith('/') || path.startsWith('//')) return false
  if (path.includes('..') || path.includes('\\')) return false
  return path.startsWith('/control/') || path.startsWith('/platform/') || path.startsWith('/settings/')
}

function namedValue(text: string, key: string): string | undefined {
  const match = text.match(new RegExp(`${key}\\s*[=:]\\s*["']?([^\\s"'，,;；]+)`, 'i'))
  return match?.[1]
}

function compact(values: Record<string, string | undefined>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => Boolean(value)))
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}
