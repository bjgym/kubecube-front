import type { AgentCondition, ResourceGroup } from '@/types/agent'
import { sessionModeLabel } from './agent-session'
import { templatePolicySummary } from './agent-template-policy'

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

export interface GroupCondition {
  type: string
  status: string
  reason: string
  message: string
}

/** The console word for an agent condition type, with the controller's own name kept. */
const CONDITION_TYPE_LABELS: Record<string, string> = {
  Ready: '就绪',
  MembershipStripped: '成员标签丢失',
  InventoryConflicted: '清单冲突',
}

/** The console word for a condition reason, with the controller's own name kept. */
const CONDITION_REASON_LABELS: Record<string, string> = {
  NoMembers: '尚无成员',
  MembersDeclared: '成员已添加',
  InventoryDegraded: '清单不可信',
  MemberLostLabel: '成员丢失标签',
  AllMembersLabelled: '成员标签完好',
  MembershipConflict: '成员归属冲突',
  NoConflict: '无冲突',
}

/** Conditions whose True means the group is broken, not healthy. */
const NEGATIVE_CONDITION_TYPES = new Set(['MembershipStripped', 'InventoryConflicted'])

const CONDITION_MESSAGES: Record<string, string> = {
  NoMembers: '还没有成员。点击「添加成员」绑定一个环境锚点，组随后会就绪。',
  MembersDeclared: '成员已添加；环境锚点及其下级资源构成了组的可达清单。',
  InventoryDegraded: '清单不可信：有环境锚点丢失了本组标签，或对象归属与其他资源组冲突。请查看「成员标签丢失」与「清单冲突」条件。',
  MemberLostLabel: '有已绑定的环境锚点丢失了本组标签，已不再属于本组。请查看条件消息中的对象明细。',
  AllMembersLabelled: '所有已绑定的环境锚点仍带有本组标签。',
  MembershipConflict: '有对象的归属与其他资源组冲突，派生链在此中断。请查看条件消息中的对象明细。',
  NoConflict: '没有对象的归属与其他资源组冲突。',
}

/** The environment word the console shows, or the raw value when it is unknown. */
export function environmentLabel(environment: string | undefined): string {
  if (!environment) return '—'
  return ENVIRONMENT_LABELS[environment] || environment
}

/**
 * The one-line subtitle under a group's name in a list.
 *
 * The API often repeats the object name in `displayName` (the CLI and the
 * console copy the name when no other title was given), so printing that again
 * would read as a duplicate row. Only a genuinely different title or
 * description is worth the second line.
 */
export function groupSubtitle(group: ResourceGroup): string {
  const name = group.metadata.name.trim()
  const displayName = (group.spec?.displayName || '').trim()
  if (displayName && displayName !== name) return displayName
  const description = (group.spec?.description || '').trim()
  if (description && description !== name) return description
  return ''
}

/** The mode word, with read-only as the platform's default. */
export function groupModeLabel(mode: string | undefined, restricted = false): string {
  return sessionModeLabel(mode, restricted)
}

/**
 * The overview facts.
 *
 * Every value is stated even when the controller has not written it yet: a
 * missing group UID is shown as `—` rather than omitted, because "the controller
 * has not observed this group" is itself information the operator needs before
 * declaring members.
 */
export function groupOverview(group: ResourceGroup, restricted = false): GroupOverviewFact[] {
  const status = group.status || {}
  const spec = group.spec || { cluster: '' }
  const statusMembers = status.members
  return [
    { label: '资源组', value: `${group.metadata.namespace || '—'} / ${group.metadata.name}` },
    { label: '集群', value: spec.cluster || '—' },
    { label: '环境', value: environmentLabel(status.environment) },
    { label: '组 UID', value: status.groupUID || '—' },
    { label: '默认会话模式', value: groupModeLabel(spec.agent?.defaultMode, restricted) },
    { label: '会话最长有效期', value: spec.agent?.maxSessionTTL || '—' },
    { label: '模板策略', value: templatePolicySummary(spec.templatePolicy) },
    { label: '手动添加', value: String(statusMembers?.declared ?? 0) },
    { label: '自动纳入', value: String(statusMembers?.derived ?? 0) },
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
  return { allowed: false, reason: '控制器还没有观测到这个资源组（组 UID 为空），暂时无法绑定环境锚点；请稍后刷新。' }
}

function statusGroupUid(group: ResourceGroup): string {
  return String(group.status?.groupUID || '').trim()
}

/** The conditions a detail page lists, in the words the console uses. */
export function groupConditions(group: ResourceGroup): GroupCondition[] {
  const conditions = group.status?.conditions
  if (!Array.isArray(conditions)) return []
  return conditions.map((condition) => ({
    type: String(condition.type || ''),
    status: String(condition.status || ''),
    reason: String(condition.reason || ''),
    message: String(condition.message || ''),
  }))
}

/**
 * The type and reason labels keep the controller's identifier beside the
 * console word: an operator matching a row against `kubectl` or an MCP tool
 * answer has to be able to find both words on the page.
 */
export function groupConditionTypeLabel(type: string): string {
  const label = CONDITION_TYPE_LABELS[type]
  return label ? `${label}（${type}）` : type || '—'
}

export function groupConditionReasonLabel(reason: string): string {
  const label = CONDITION_REASON_LABELS[reason]
  return label ? `${label}（${reason}）` : reason || '—'
}

/**
 * Whether a condition is in its healthy state.
 *
 * `Ready` is healthy when it is True. The two inventory conditions are
 * findings, so they are healthy when False; rendering their True as a green
 * badge would read as success while the group is degraded.
 */
export function groupConditionHealthy(condition: AgentCondition): boolean | undefined {
  if (condition.status !== 'True' && condition.status !== 'False') return undefined
  if (!(condition.type in CONDITION_TYPE_LABELS)) return undefined
  return NEGATIVE_CONDITION_TYPES.has(condition.type) ? condition.status === 'False' : condition.status === 'True'
}

export function groupConditionStatusLabel(condition: AgentCondition): string {
  const healthy = groupConditionHealthy(condition)
  if (healthy === undefined) return condition.status || '—'
  return healthy ? '正常' : '异常'
}

/**
 * The condition message as an operator reads it.
 *
 * The controller writes its conditions in English because the API is also read
 * by people and models without the console. The console translates the known
 * reasons and falls back to the controller's message when a reason is new, so
 * the page never hides a fact it does not understand.
 */
export function groupConditionMessage(condition: AgentCondition): string {
  return CONDITION_MESSAGES[condition.reason || ''] || condition.message || ''
}

/**
 * The controller's own message when its detail names the objects that need
 * inspection.
 *
 * A lost label or a conflicting owner names the objects in its prose; parsing
 * that prose here would make the console depend on its wording. The console
 * states the finding in Chinese and keeps this line for the names.
 */
export function groupConditionDetail(condition: AgentCondition): string {
  if (condition.reason === 'MemberLostLabel' || condition.reason === 'MembershipConflict') return condition.message || ''
  return ''
}

/** Whether any condition is currently failing, which the page surfaces first. */
export function groupHasFailure(group: ResourceGroup): boolean {
  return groupConditions(group).some((condition) => condition.status === 'False' && /ready|active/i.test(condition.type))
}

/** Whether the controller reports no declared or derived member in the group yet. */
export function groupIsEmpty(group: ResourceGroup): boolean {
  const members = group.status?.members
  return (members?.declared ?? 0) + (members?.derived ?? 0) === 0
}

type KnownGroupPhase = 'Pending' | 'Ready' | 'Degraded' | 'Failed'

const GROUP_PHASE_VIEWS: Record<KnownGroupPhase, { label: string; tone: 'success' | 'warning' | 'danger' }> = {
  Pending: { label: '等待中', tone: 'warning' },
  Ready: { label: '就绪', tone: 'success' },
  Degraded: { label: '降级', tone: 'danger' },
  Failed: { label: '失败', tone: 'danger' },
}

export interface GroupStatusView {
  phase: KnownGroupPhase | 'Empty' | 'Unknown'
  label: string
  tone: 'success' | 'warning' | 'danger' | 'neutral'
}

/**
 * The one status model consumed by both the group list and the detail header.
 * Empty is the console's derived state and takes precedence in both places;
 * otherwise the controller's `status.phase` owns the reading. A non-empty
 * object whose controller has not written a phase yet is Pending, while a
 * future phase stays visible instead of being mistaken for a known state.
 */
export function groupStatus(group: ResourceGroup): GroupStatusView {
  if (groupIsEmpty(group)) return { phase: 'Empty', label: '空组', tone: 'warning' }
  const rawPhase = String(group.status?.phase || 'Pending').trim() || 'Pending'
  if (rawPhase in GROUP_PHASE_VIEWS) {
    const phase = rawPhase as KnownGroupPhase
    return { phase, ...GROUP_PHASE_VIEWS[phase] }
  }
  return { phase: 'Unknown', label: rawPhase, tone: 'neutral' }
}

/** The label a group's status badge shows. */
export function groupPhaseLabel(phase: string | undefined): string {
  const value = phase?.trim()
  if (!value) return '未知'
  if (value in GROUP_PHASE_VIEWS) return GROUP_PHASE_VIEWS[value as KnownGroupPhase].label
  return value
}
