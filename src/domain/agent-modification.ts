import { msg } from '@/shell/i18n/messages'
import type {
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
  {
    value: 'request_scale_workload',
    get label() {
      return msg('调整工作负载副本数')
    },
  },
  {
    value: 'request_set_container_image',
    get label() {
      return msg('更换容器镜像')
    },
  },
  {
    value: 'request_restart_workload',
    get label() {
      return msg('重启工作负载')
    },
  },
  {
    value: 'request_delete_workload',
    get label() {
      return msg('删除工作负载')
    },
  },
]

export function modificationToolLabel(tool: string | undefined): string {
  if (tool === 'request_create_deployment') return msg('创建 Deployment')
  return MODIFICATION_TOOL_OPTIONS.find((option) => option.value === tool)?.label || tool || msg('修改工作负载')
}

export const MODIFICATION_PHASE_LABELS: Record<string, string> = {
  get PendingUser() {
    return msg('待所有者同意')
  },
  get PendingAuthority() {
    return msg('待管理员审批')
  },
  get Executing() {
    return msg('执行中')
  },
  get Applied() {
    return msg('已执行')
  },
  get Rejected() {
    return msg('已拒绝')
  },
  get TimedOut() {
    return msg('已超时')
  },
  get Cancelled() {
    return msg('已取消')
  },
  get Failed() {
    return msg('执行失败')
  },
  get Unknown() {
    return msg('执行结果未知')
  },
}

export function modificationPhaseLabel(phase: string | undefined): string {
  return (phase && MODIFICATION_PHASE_LABELS[phase]) || phase || msg('待所有者同意')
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
  if (environment === 'prod') return msg('生产')
  if (environment === 'staging') return msg('预发')
  if (environment === 'dev') return msg('开发')
  return environment || msg('生产')
}

export const MODIFICATION_POLICY_SCOPE_LABELS: Record<string, string> = {
  get tenant() {
    return msg('租户')
  },
  get project() {
    return msg('项目')
  },
  get platform() {
    return msg('平台')
  },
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
  if (approval.decisionTimeout?.trim() || approval.allowedTools?.length || approval.defaultApprovedMembers?.length) return false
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
  if (duration === null) return msg('决策时限格式需为 1m–24h，例如 10m、1h；留空使用默认 15 分钟。')
  if (duration < MODIFICATION_MIN_TIMEOUT_MS || duration > MODIFICATION_MAX_TIMEOUT_MS) {
    return msg('决策时限必须在 1 分钟到 24 小时之间。')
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
  const label = `${member.kind || msg('工作负载')}/${member.name || msg('未命名')}`
  if (!member.cluster || !member.namespace || !member.kind || !member.name) {
    return msg('默认审批组员 {{0}} 缺少集群、命名空间、类型或名称。', label)
  }
  if (!isModificationDefaultApprovalKind(member.kind)) {
    return msg('默认审批组员 {{0}} 的类型不受支持；仅支持 Deployment、StatefulSet 与 DaemonSet。', label)
  }
  if (!member.tools.length) return msg('默认审批组员 {{0}} 至少需要授权一个修改工具。', label)
  const validTools = modificationToolsForKind(member.kind)
  const seen = new Set<string>()
  for (const tool of member.tools) {
    if (!isModificationTool(tool)) return msg('默认审批组员 {{0}} 包含非修改工具：{{1}}。', label, tool)
    if (seen.has(tool)) return msg('默认审批组员 {{0}} 重复列出工具「{{1}}」。', label, modificationToolLabel(tool))
    seen.add(tool)
    if (!validTools.includes(tool)) return msg('默认审批组员 {{0}} 不支持工具「{{1}}」。', label, modificationToolLabel(tool))
    if (allowedTools.length && !allowedTools.includes(tool)) {
      return msg('默认审批组员 {{0}} 的工具「{{1}}」不在允许的修改工具内。', label, modificationToolLabel(tool))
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
export type ModificationViewAction = 'consent' | 'escalate' | 'approve' | 'reject' | 'cancel'

export function modificationViewActions(actions: string[] | undefined): ModificationViewAction[] {
  return (actions || []).filter(
    (action): action is ModificationViewAction =>
      action === 'consent' || action === 'escalate' || action === 'approve' || action === 'reject' || action === 'cancel',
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
  get OwnerRequested() {
    return msg('会话所有者确认向管理员申请')
  },
  get "waiting for the session owner's consent"() {
    return msg('等待会话所有者同意')
  },
  get 'you have already approved this request; waiting for other approvers'() {
    return msg('你已审批该申请，等待其他审批人')
  },
  get 'you do not hold the live modification RBAC for this exact operation'() {
    return msg('你当前不具备该精确操作所需的实时成员集群 RBAC')
  },
  get 'platform administrators are read-only for tenant-targeted modification requests'() {
    return msg('平台管理员对租户目标的修改申请只读，不能参与审批')
  },
  get 'waiting for a target authority administrator to decide'() {
    return msg('等待目标范围管理员审批')
  },
  get 'waiting for target authority approval'() {
    return msg('等待目标范围管理员审批')
  },
  get 'the final approval claimed the one execution attempt'() {
    return msg('最终审批已占用唯一执行尝试，正在执行')
  },
  get 'the Kubernetes write was accepted; this does not claim rollout completion'() {
    return msg('Kubernetes 已接受写入，不代表滚动或就绪完成')
  },
  get 'the write definitely failed; a retry needs a fresh request'() {
    return msg('写入明确失败；需要重新提交申请')
  },
  get 'the write outcome is unknown; inspect the target and submit a fresh request if needed'() {
    return msg('写入结果未知；请核对目标，必要时重新提交申请')
  },
  get 'the request was rejected'() {
    return msg('申请已被拒绝')
  },
  get 'the decision deadline passed'() {
    return msg('决策期限已到')
  },
  get 'the request was withdrawn'() {
    return msg('申请已取消')
  },
  get 'the decision deadline passed before the required approvals were reached'() {
    return msg('决策期限已到，未达到所需审批人数')
  },
  get 'the execution claim stopped reporting before a result was recorded; the outcome is unknown'() {
    return msg('执行尝试在记录结果前停止上报，结果未知；平台不会自动重试')
  },
  get 'read-only server-generated snapshot; it is evidence for review only, never execution input'() {
    return msg('以只读方式展示提交时由服务端生成的技术快照，仅用于审阅，不是执行输入。')
  },
}

export function modificationReasonLabel(reason: string | undefined): string {
  if (!reason) return ''
  const known = MODIFICATION_REASON_ZH[reason]
  if (known) return known
  const defaultApproval = /^default-approved by session policy (\S+); executing once as (.+)$/.exec(reason)
  if (defaultApproval) {
    return msg('已由会话策略 {{0}} 默认审批通过；以所有者 {{1}} 身份执行一次绑定写入', defaultApproval[1], defaultApproval[2])
  }
  const memberWrite = /^member write by (.+) was accepted by Kubernetes; rollout or dependent completion is not claimed$/.exec(reason)
  if (memberWrite) {
    return msg('成员写入已由 {{0}} 执行并被 Kubernetes 接受；不代表工作负载已完成滚动或就绪', memberWrite[1])
  }
  const policyReject = /^rejected by modification approval policy (.+)$/.exec(reason)
  if (policyReject) return msg('已被修改审批策略 {{0}} 拒绝', policyReject[1])
  return reason
}
