import type {
  AgentChangeApprovalCounts,
  AgentModificationDefaultApprovedMember,
  AgentModificationPolicySpec,
  AgentModificationRequestStatus,
  AgentSessionModificationApproval,
  AgentTool,
} from '@/types/agent'

/**
 * The request-only tools that can appear in a modification request or policy.
 *
 * The order is the order an operator reads the risk: scale, image, restart,
 * delete. Labels describe the reviewed action, not the wire tool name.
 */
export const MODIFICATION_TOOL_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'request_scale_workload', label: '调整工作负载副本数' },
  { value: 'request_set_container_image', label: '更换容器镜像' },
  { value: 'request_restart_workload', label: '重启工作负载' },
  { value: 'request_delete_workload', label: '删除工作负载' },
]

export function modificationToolLabel(tool: string | undefined): string {
  return MODIFICATION_TOOL_OPTIONS.find((option) => option.value === tool)?.label || tool || '修改工作负载'
}

export const MODIFICATION_PHASE_LABELS: Record<string, string> = {
  PendingUser: '待所有者同意',
  PendingAuthority: '待管理员审批',
  Executing: '执行中',
  Applied: '已执行',
  Rejected: '已拒绝',
  TimedOut: '已超时',
  Cancelled: '已取消',
  Failed: '执行失败',
  Unknown: '执行结果未知',
}

export function modificationPhaseLabel(phase: string | undefined): string {
  return (phase && MODIFICATION_PHASE_LABELS[phase]) || phase || '待所有者同意'
}

export const MODIFICATION_PHASE_TONES: Record<string, 'success' | 'warning' | 'danger' | 'info' | 'neutral'> = {
  PendingUser: 'warning',
  PendingAuthority: 'warning',
  Executing: 'info',
  Applied: 'success',
  Rejected: 'danger',
  TimedOut: 'neutral',
  Cancelled: 'neutral',
  Failed: 'danger',
  Unknown: 'warning',
}

export function modificationEnvironmentLabel(environment: AgentModificationRequestStatus['environment']): string {
  if (environment === 'prod') return '生产'
  if (environment === 'staging') return '预发'
  if (environment === 'dev') return '开发'
  return environment || '生产'
}

export const MODIFICATION_POLICY_SCOPE_LABELS: Record<string, string> = {
  tenant: '租户',
  project: '项目',
  platform: '平台',
}

export function modificationPolicyScopeLabel(spec: AgentModificationPolicySpec | undefined): string {
  if (!spec) return '—'
  const scope = MODIFICATION_POLICY_SCOPE_LABELS[spec.scope] || spec.scope
  const subject = spec.scope === 'tenant' ? spec.tenant : spec.scope === 'project' ? spec.project : ''
  return subject ? `${scope} · ${subject}` : scope
}

/**
 * Whether an embedded session policy has no effect.
 *
 * The backend normalizes a policy carrying no members, no allowed tools, no
 * decision timeout and an empty/Manual default action to absent (`null`). An
 * explicit `{ defaultAction: 'Reject' }` is meaningful and is not empty.
 */
export function sessionModificationApprovalIsEmpty(approval: AgentSessionModificationApproval | null | undefined): boolean {
  if (!approval) return true
  if (
    approval.decisionTimeout?.trim() ||
    approval.allowedTools?.length ||
    approval.autoApprovedKinds?.length ||
    approval.defaultApprovedMembers?.length
  ) {
    return false
  }
  return !approval.defaultAction || approval.defaultAction === 'Manual'
}

/** The four write requests are the only allowedTools a policy can name. */
export function isModificationTool(value: string): value is AgentTool {
  return MODIFICATION_TOOL_OPTIONS.some((option) => option.value === value)
}

/** The workload kinds a session policy may pre-approve as default-approved members. */
export const MODIFICATION_DEFAULT_APPROVAL_KINDS = ['Deployment', 'StatefulSet', 'DaemonSet'] as const
export type ModificationDefaultApprovalKind = (typeof MODIFICATION_DEFAULT_APPROVAL_KINDS)[number]

export function isModificationDefaultApprovalKind(kind: string): kind is ModificationDefaultApprovalKind {
  return (MODIFICATION_DEFAULT_APPROVAL_KINDS as readonly string[]).includes(kind)
}

export const MODIFICATION_KIND_OPTIONS: ReadonlyArray<{
  kind: ModificationDefaultApprovalKind
  label: string
  hint: string
}> = [
  { kind: 'Deployment', label: 'Deployment', hint: '无状态工作负载；支持扩容、换镜像、重启与删除' },
  { kind: 'StatefulSet', label: 'StatefulSet', hint: '有状态工作负载；支持扩容、换镜像、重启与删除' },
  { kind: 'DaemonSet', label: 'DaemonSet', hint: '节点守护工作负载；支持换镜像、重启与删除，不支持扩容' },
]

export function modificationKindLabel(kind: string | undefined): string {
  return MODIFICATION_KIND_OPTIONS.find((option) => option.kind === kind)?.label || kind || '工作负载'
}

export const DEFAULT_CHANGE_APPROVAL_COUNTS: AgentChangeApprovalCounts = { dev: 0, staging: 1, prod: 2 }
export const MAX_CHANGE_APPROVERS = 5

export function changeApprovalCountError(counts: AgentChangeApprovalCounts): string {
  for (const [key, label] of [
    ['dev', '开发'],
    ['staging', '预发'],
    ['prod', '生产'],
  ] as const) {
    const value = counts[key]
    if (!Number.isInteger(value) || value < 0 || value > MAX_CHANGE_APPROVERS) {
      return `${label}环境审批人数需为 0–${MAX_CHANGE_APPROVERS} 的整数。`
    }
  }
  return ''
}

export function normalizeChangeApprovalCounts(counts: Partial<AgentChangeApprovalCounts> | undefined): AgentChangeApprovalCounts {
  const fallback = DEFAULT_CHANGE_APPROVAL_COUNTS
  const value = (raw: unknown, defaultValue: number): number => {
    const number = Number(raw)
    return Number.isInteger(number) && number >= 0 && number <= MAX_CHANGE_APPROVERS ? number : defaultValue
  }
  return {
    dev: value(counts?.dev, fallback.dev),
    staging: value(counts?.staging, fallback.staging),
    prod: value(counts?.prod, fallback.prod),
  }
}

/**
 * The request-only tools a default-approved member of one kind can carry.
 *
 * DaemonSet supports image replacement, restart and delete, but not scale:
 * the backend refuses a DaemonSet grant naming the scale tool, so the editor
 * filters it out instead of offering a save the server would reject.
 */
export function modificationToolsForKind(kind: string): AgentTool[] {
  if (!isModificationDefaultApprovalKind(kind)) return []
  return MODIFICATION_TOOL_OPTIONS.map((option) => option.value as AgentTool).filter((tool) =>
    kind === 'DaemonSet' ? tool !== 'request_scale_workload' : true,
  )
}

const MODIFICATION_MIN_TIMEOUT_MS = 60_000
const MODIFICATION_MAX_TIMEOUT_MS = 24 * 3_600_000

/** Parse a Go duration written as `1m`, `10m`, `1h30m`; null when malformed. */
export function modificationDurationMs(value: string): number | null {
  const trimmed = value.trim()
  if (!/^(\d+(?:\.\d+)?(?:ms|s|m|h))+$/.test(trimmed)) return null
  let total = 0
  for (const match of trimmed.matchAll(/(\d+(?:\.\d+)?)(ms|s|m|h)/g)) {
    const amount = Number(match[1])
    const unit = match[2]
    total += amount * (unit === 'h' ? 3_600_000 : unit === 'm' ? 60_000 : unit === 's' ? 1_000 : 1)
  }
  return total
}

/**
 * Client-side check for the optional decision timeout.
 *
 * The backend repeats this validation; the editor states the bounds before a
 * save so a typo is not answered by a raw server refusal. An empty value keeps
 * the platform default of 15 minutes.
 */
export function modificationDecisionTimeoutError(value: string): string {
  const trimmed = value.trim()
  if (!trimmed) return ''
  const duration = modificationDurationMs(trimmed)
  if (duration === null) return '决策时限格式需为 1m–24h，例如 10m、1h；留空使用默认 15 分钟。'
  if (duration < MODIFICATION_MIN_TIMEOUT_MS || duration > MODIFICATION_MAX_TIMEOUT_MS) {
    return '决策时限必须在 1 分钟到 24 小时之间。'
  }
  return ''
}

/**
 * Client-side check for one default-approved member entry.
 *
 * A new entry's UID may still be empty here: the backend resolves the live
 * declared member and returns its UID, so this only checks what the editor
 * itself controls (kind support, at least one tool, the per-kind tool set and
 * the policy's tool allowlist).
 */
export function modificationDefaultApprovedMemberError(
  member: AgentModificationDefaultApprovedMember,
  allowedTools: readonly AgentTool[] = [],
): string {
  const label = `${member.kind || '工作负载'}/${member.name || '未命名'}`
  if (!member.cluster || !member.namespace || !member.kind || !member.name) {
    return `默认审批组员 ${label} 缺少集群、命名空间、类型或名称。`
  }
  if (!isModificationDefaultApprovalKind(member.kind)) {
    return `默认审批组员 ${label} 的类型不受支持；仅支持 Deployment、StatefulSet 与 DaemonSet。`
  }
  if (!member.tools.length) return `默认审批组员 ${label} 至少需要授权一个修改工具。`
  const validTools = modificationToolsForKind(member.kind)
  const seen = new Set<string>()
  for (const tool of member.tools) {
    if (!isModificationTool(tool)) return `默认审批组员 ${label} 包含非修改工具：${tool}。`
    if (seen.has(tool)) return `默认审批组员 ${label} 重复列出工具「${modificationToolLabel(tool)}」。`
    seen.add(tool)
    if (!validTools.includes(tool)) return `默认审批组员 ${label} 不支持工具「${modificationToolLabel(tool)}」。`
    if (allowedTools.length && !allowedTools.includes(tool)) {
      return `默认审批组员 ${label} 的工具「${modificationToolLabel(tool)}」不在允许的修改工具内。`
    }
  }
  return ''
}

/**
 * The action names the backend returns in a view's `actions`.
 *
 * The console never maps a role to a button; it reads these names and renders
 * only the buttons the server says this caller may use now.
 */
export type ModificationViewAction = 'consent' | 'approve' | 'reject' | 'cancel'

export function modificationViewActions(actions: string[] | undefined): ModificationViewAction[] {
  return (actions || []).filter(
    (action): action is ModificationViewAction =>
      action === 'consent' || action === 'approve' || action === 'reject' || action === 'cancel',
  )
}

/**
 * Human-facing Chinese wording for the platform's fixed modification messages.
 *
 * The server remains the authority for whether a caller may act and why; this
 * only presents its known protocol strings in the console's language. A
 * rejection reason typed by a person or a Kubernetes error passes through
 * unchanged, so the console never invents or rewrites a decision's reason.
 */
const MODIFICATION_REASON_ZH: Record<string, string> = {
  "waiting for the session owner's consent": '等待会话所有者同意',
  'you have already approved this request; waiting for other approvers': '你已审批该申请，等待其他审批人',
  'you do not hold the live modification RBAC for this exact operation': '你当前不具备该精确操作所需的实时成员集群 RBAC',
  'platform administrators are read-only for tenant-targeted modification requests': '平台管理员对租户目标的修改申请只读，不能参与审批',
  'waiting for a target authority administrator to decide': '等待目标范围管理员审批',
  'waiting for target authority approval': '等待目标范围管理员审批',
  'the final approval claimed the one execution attempt': '最终审批已占用唯一执行尝试，正在执行',
  'the Kubernetes write was accepted; this does not claim rollout completion': 'Kubernetes 已接受写入，不代表滚动或就绪完成',
  'the write definitely failed; a retry needs a fresh request': '写入明确失败；需要重新提交申请',
  'the write outcome is unknown; inspect the target and submit a fresh request if needed': '写入结果未知；请核对目标，必要时重新提交申请',
  'the request was rejected': '申请已被拒绝',
  'the decision deadline passed': '决策期限已到',
  'the request was withdrawn': '申请已取消',
  'the decision deadline passed before the required approvals were reached': '决策期限已到，未达到所需审批人数',
  'the execution claim stopped reporting before a result was recorded; the outcome is unknown':
    '执行尝试在记录结果前停止上报，结果未知；平台不会自动重试',
  'read-only server-generated snapshot; it is evidence for review only, never execution input':
    '以只读方式展示提交时由服务端生成的技术快照，仅用于审阅，不是执行输入。',
}

export function modificationReasonLabel(reason: string | undefined): string {
  if (!reason) return ''
  const known = MODIFICATION_REASON_ZH[reason]
  if (known) return known
  const defaultApproval = /^default-approved by session policy (\S+); executing once as (.+)$/.exec(reason)
  if (defaultApproval) {
    return `已由会话策略 ${defaultApproval[1]} 默认审批通过；以所有者 ${defaultApproval[2]} 身份执行一次绑定写入`
  }
  const memberWrite = /^member write by (.+) was accepted by Kubernetes; rollout or dependent completion is not claimed$/.exec(reason)
  if (memberWrite) {
    return `成员写入已由 ${memberWrite[1]} 执行并被 Kubernetes 接受；不代表工作负载已完成滚动或就绪`
  }
  const policyReject = /^rejected by modification approval policy (.+)$/.exec(reason)
  if (policyReject) return `已被修改审批策略 ${policyReject[1]} 拒绝`
  return reason
}
