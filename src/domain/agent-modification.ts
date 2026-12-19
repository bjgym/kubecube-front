import type { AgentModificationPolicySpec, AgentModificationRequestStatus, AgentTool } from '@/types/agent'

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
  owner: '会话所有者',
  tenant: '租户',
  project: '项目',
  platform: '平台',
}

export function modificationPolicyScopeLabel(spec: AgentModificationPolicySpec | undefined): string {
  if (!spec) return '—'
  const scope = MODIFICATION_POLICY_SCOPE_LABELS[spec.scope] || spec.scope
  const subject = spec.scope === 'owner' ? spec.owner : spec.scope === 'tenant' ? spec.tenant : spec.scope === 'project' ? spec.project : ''
  return subject ? `${scope} · ${subject}` : scope
}

/** The four write requests are the only allowedTools a policy can name. */
export function isModificationTool(value: string): value is AgentTool {
  return MODIFICATION_TOOL_OPTIONS.some((option) => option.value === value)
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
  const memberWrite = /^member write by (.+) was accepted by Kubernetes; rollout or dependent completion is not claimed$/.exec(reason)
  if (memberWrite) {
    return `成员写入已由 ${memberWrite[1]} 执行并被 Kubernetes 接受；不代表工作负载已完成滚动或就绪`
  }
  const policyReject = /^rejected by modification approval policy (.+)$/.exec(reason)
  if (policyReject) return `已被修改审批策略 ${policyReject[1]} 拒绝`
  return reason
}
