import type { ResourceGroup } from '@/types/agent'

/**
 * What a resource group's detail page states.
 *
 * `/control/agent/resource-groups/:namespace/:name` was a page of its own in the
 * Vue console: an overview of the group's environment, UID, default session
 * mode, maximum TTL and member counts, then a member tab with declare and
 * release. The React console folded the five agent surfaces into one page with
 * tabs and redirected that path to it, so a group stopped being an object and
 * became a row in a list -- no group UID, no environment, no TTL, and no
 * per-group session entry.
 */

export interface GroupOverviewFact {
  label: string
  value: string
}

const ENVIRONMENT_LABELS: Record<string, string> = { prod: '生产', staging: '预发', dev: '开发' }

/** The environment word the console shows, or the raw value when it is unknown. */
export function environmentLabel(environment: string | undefined): string {
  if (!environment) return '—'
  return ENVIRONMENT_LABELS[environment] || environment
}

/** The mode word, with read-only as the platform's default. */
export function groupModeLabel(mode: string | undefined): string {
  return mode === 'sandbox' ? '沙箱' : '只读'
}

/**
 * The overview facts.
 *
 * Every value is stated even when the controller has not written it yet: a
 * missing group UID is shown as `—` rather than omitted, because "the controller
 * has not observed this group" is itself information the operator needs before
 * declaring members.
 */
export function groupOverview(group: ResourceGroup): GroupOverviewFact[] {
  const status = group.status || {}
  const spec = group.spec || { cluster: '' }
  const statusMembers = status.members
  return [
    { label: '资源组', value: `${group.metadata.namespace || '—'} / ${group.metadata.name}` },
    { label: '集群', value: spec.cluster || '—' },
    { label: '环境', value: environmentLabel(status.environment) },
    { label: '组 UID', value: status.groupUID || '—' },
    { label: '默认会话模式', value: groupModeLabel(spec.agent?.defaultMode) },
    { label: '会话最长有效期', value: spec.agent?.maxSessionTTL || '—' },
    { label: '声明成员', value: String(statusMembers?.declared ?? 0) },
    { label: '派生成员', value: String(statusMembers?.derived ?? 0) },
    { label: '标签丢失告警', value: String(statusMembers?.unlabelledWarnings ?? 0) },
  ]
}

/**
 * Whether declarative membership is possible yet.
 *
 * A member is declared by labelling it with the group's UID, which the
 * controller writes into the status. Before that exists there is no label to
 * write, so the declare action is disabled with the reason stated rather than
 * offered and rejected.
 */
export function canDeclareMember(group: ResourceGroup): { allowed: boolean; reason: string } {
  if (statusGroupUid(group)) return { allowed: true, reason: '' }
  return { allowed: false, reason: '控制器还没有观测到这个资源组（组 UID 为空），暂时无法声明成员；请稍后刷新。' }
}

function statusGroupUid(group: ResourceGroup): string {
  return String(group.status?.groupUID || '').trim()
}

/** The conditions a detail page lists, in the words the console uses. */
export function groupConditions(group: ResourceGroup): Array<{ type: string; status: string; reason: string; message: string }> {
  const conditions = group.status?.conditions
  if (!Array.isArray(conditions)) return []
  return conditions.map((condition) => ({
    type: String(condition.type || ''),
    status: String(condition.status || ''),
    reason: String(condition.reason || ''),
    message: String(condition.message || ''),
  }))
}

/** Whether any condition is currently failing, which the page surfaces first. */
export function groupHasFailure(group: ResourceGroup): boolean {
  return groupConditions(group).some((condition) => condition.status === 'False' && /ready|active/i.test(condition.type))
}

/** The label a group's status badge shows. */
export function groupPhaseLabel(phase: string | undefined): string {
  const labels: Record<string, string> = { Ready: '就绪', Pending: '等待中', Degraded: '降级', Failed: '失败' }
  return labels[phase || ''] || phase || '未知'
}
