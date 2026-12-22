import type { AgentMemberCandidate, AgentMemberRef, AgentMemberView } from '@/types/agent'

/**
 * The member actions of a resource group.
 *
 * The group's only manual member is an environment anchor: the AgentEnvironment
 * object agentenv creates beside an environment's resources. Declaring one puts
 * the group's label on that anchor, so the environment reaches the group through
 * its owner chain; releasing one removes the label without deleting the anchor,
 * its environment or its resources. Every other environment resource is derived
 * and is never added or removed by hand.
 */

/** The API versions and kinds the dialog offers as first choices. */
export const MEMBER_API_VERSIONS = ['app.kubecube.io/v1'] as const
export const MEMBER_KINDS = ['AgentEnvironment'] as const

export const DECLARE_MEMBER_HINT =
  '添加只会给已有的环境锚点打上本组标签，不会创建环境或对象；环境运行时、服务、Secret 等下级资源会随锚点自动加入，无需单独添加。一个环境锚点最多属于一个资源组。'

/** What "对象" means when the dialog asks for a name. */
export const MEMBER_OBJECT_EXPLANATION =
  '对象是环境锚点（AgentEnvironment），由 agentenv 随环境一起创建，名称为环境 ID，位于环境所在命名空间。可以从候选列表中选择，或直接输入环境 ID；这里只建立环境与资源组的归属关系，不会创建环境，也不会改动环境里的部署、服务或镜像。'

/** The API version that belongs to each kind the dialog offers. */
export const MEMBER_API_VERSION_BY_KIND: Record<string, string> = {
  AgentEnvironment: 'app.kubecube.io/v1',
}

/**
 * The order the member picker reads candidates in.
 *
 * The API now offers only AgentEnvironment anchors as declaration candidates.
 * Keeping the order explicit still makes the picker read the same way if a
 * future answer carries another anchor kind.
 */
const MEMBER_CANDIDATE_KIND_ORDER = ['AgentEnvironment'] as const

type MemberNameContext = {
  environmentName?: string
  templateName?: string
}

/** The stable key one candidate is selected by; kind and name are unique in one namespace. */
export function memberCandidateKey(candidate: AgentMemberRef): string {
  return `${candidate.kind}/${candidate.name}`
}

/**
 * The text a candidate reads as in the picker.
 *
 * An anchor's own name is the environment id, which is not what a person
 * recognises; the API answers with the anchor's display name when it has one.
 * Show that name, and fall back to the id when the answer carries none.
 */
export function memberCandidateLabel(candidate: AgentMemberRef & MemberNameContext): string {
  if (candidate.kind === 'AgentEnvironment') {
    return `环境锚点 / ${candidate.environmentName || candidate.name}`
  }
  return `${candidate.kind} / ${candidate.name}`
}

/**
 * Sorts candidates into the order the picker presents: usual member kinds
 * first, then the rest by kind and name, so the same namespace always reads
 * the same way and the API's discovery order cannot reorder the list.
 */
export function sortMemberCandidates<T extends AgentMemberRef & MemberNameContext>(candidates: readonly T[]): T[] {
  const rank = (kind: string) => {
    const index = (MEMBER_CANDIDATE_KIND_ORDER as readonly string[]).indexOf(kind)
    return index < 0 ? MEMBER_CANDIDATE_KIND_ORDER.length : index
  }
  return [...candidates].sort((left, right) => {
    const byKind = rank(left.kind) - rank(right.kind) || (left.kind < right.kind ? -1 : left.kind > right.kind ? 1 : 0)
    if (byKind !== 0) return byKind
    const byName = left.name < right.name ? -1 : left.name > right.name ? 1 : 0
    if (byName !== 0) return byName
    return left.apiVersion < right.apiVersion ? -1 : left.apiVersion > right.apiVersion ? 1 : 0
  })
}

/** The candidates as AutoComplete options; the value is the candidate key. */
export function memberCandidateOptions(candidates: readonly AgentMemberCandidate[]): Array<{ value: string; label: string }> {
  return sortMemberCandidates(candidates).map((candidate) => ({
    value: memberCandidateKey(candidate),
    label: memberCandidateLabel(candidate),
  }))
}

/** Finds the candidate an option value names. */
export function memberCandidateByKey(candidates: readonly AgentMemberCandidate[], key: string): AgentMemberCandidate | undefined {
  return candidates.find((candidate) => memberCandidateKey(candidate) === key)
}

/**
 * Whether one candidate matches what the person typed.
 *
 * Every whitespace-separated token has to match the kind, name, environment
 * display name, API version or "Kind/name" spelling, so an operator can search
 * by the name they recognise as well as by the anchor id.
 */
export function memberCandidateMatches(candidate: AgentMemberCandidate, query: string): boolean {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (tokens.length === 0) return true
  const haystack =
    `${candidate.kind} ${candidate.name} ${candidate.apiVersion} ${candidate.kind}/${candidate.name} ${candidate.environmentName || ''}`.toLowerCase()
  return tokens.every((token) => haystack.includes(token))
}

/**
 * Filters the member table by the same terms a person reads in it.
 *
 * A row's kind, name, environment display name, owner and declared/derived
 * class are searchable; the class words let "自动" or "手动" find one half of a
 * long list.
 */
export function filterMemberRows<T extends Pick<AgentMemberView, 'kind' | 'name' | 'class' | 'derivedFrom'> & MemberNameContext>(
  rows: readonly T[],
  query: string,
): T[] {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (tokens.length === 0) return [...rows]
  return rows.filter((row) => {
    const haystack = [
      row.kind,
      row.name,
      row.environmentName || '',
      row.derivedFrom || '',
      row.class === 'declared' ? '手动添加 手动' : '自动纳入 自动',
    ]
      .join(' ')
      .toLowerCase()
    return tokens.every((token) => haystack.includes(token))
  })
}

/** The RBAC resource and subresource the declaration endpoint authorizes. */
export const DECLARE_MEMBER_RESOURCE = 'resourcegroups'
export const DECLARE_MEMBER_SUBRESOURCE = 'members'
export const DECLARE_MEMBER_PERMISSION = `${DECLARE_MEMBER_RESOURCE}/${DECLARE_MEMBER_SUBRESOURCE}`

/** Why a declaration is unavailable even though the group itself is observed. */
export function memberDeclarationDenied(namespace: string): string {
  return `当前账号没有在命名空间 ${namespace || '—'} 绑定环境锚点的权限（${DECLARE_MEMBER_PERMISSION}）。请联系平台管理员或该空间的管理员授予权限。`
}

/** Kubernetes object names are DNS subdomain names: lowercase, digits, `-` and `.`. */
export function validateMemberName(name: string): string | null {
  const trimmed = name.trim()
  if (!trimmed) return '请输入对象名称'
  if (trimmed.length > 253) return '对象名称不能超过 253 个字符'
  if (!/^[a-z0-9]([-a-z0-9.]*[a-z0-9])?$/.test(trimmed)) return '对象名称只能包含小写字母、数字、- 和 .，并以字母或数字开头结尾'
  return null
}

/** The member a form describes, or null when it is not yet complete. */
export function memberFromForm(form: { apiVersion: string; kind: string; name: string }): AgentMemberRef | null {
  if (validateMemberName(form.name)) return null
  if (!form.apiVersion.trim() || !form.kind.trim()) return null
  return { apiVersion: form.apiVersion.trim(), kind: form.kind.trim(), name: form.name.trim() }
}

/**
 * Whether an object may be released.
 *
 * A derived member was never declared by a person -- it is in the group because
 * its owner is -- so releasing it would be undone by the owner chain on the next
 * reconcile. A derived member and a legacy labelled non-anchor are never
 * releasable; only a declared AgentEnvironment anchor can be released, and the
 * row says why.
 */
export function canRelease(memberClass: 'declared' | 'derived', kind: string): boolean {
  return memberClass === 'declared' && kind === 'AgentEnvironment'
}

/** The message a release asks before it proceeds. */
export function releaseMessage(kind: string, name: string): string {
  return `移除后将去掉 ${kind}/${name} 的本组标签，只解除环境与资源组的绑定；环境及其资源不会被删除，解绑后该环境对 AI 暂不可见，之后可以重新绑定。确定继续吗？`
}

/** The object name a member row shows; anchors carry their environment display name. */
export function memberObjectLabel(member: Pick<AgentMemberView, 'kind' | 'name'> & MemberNameContext): string {
  return member.environmentName || member.name
}
