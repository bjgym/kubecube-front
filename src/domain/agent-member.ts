import type { AgentMemberCandidate, AgentMemberRef, AgentMemberView } from '@/types/agent'

/**
 * The member actions of a resource group.
 *
 * Declaring a member is the group's core action -- it puts an existing object
 * into the group by labelling it -- and releasing one takes it out. Both APIs
 * shipped in `api/agent.ts` with no caller: the React group page could list who
 * was in a group and had no way to add or remove anybody. The Vue dialog at
 * `components/agent/DeclareMemberDialog.vue` was the surface that used them.
 */

/** The API versions and kinds the dialog offers as first choices. */
export const MEMBER_API_VERSIONS = ['apps/v1', 'v1', 'batch/v1', 'networking.k8s.io/v1'] as const
export const MEMBER_KINDS = ['Deployment', 'StatefulSet', 'ConfigMap', 'Service'] as const

export const DECLARE_MEMBER_HINT =
  '添加只会给已存在的对象打上本组标签，不会创建新对象；它的下级对象会自动加入。一个对象最多属于一个资源组。'

/** What "对象" means when the dialog asks for a name. */
export const MEMBER_OBJECT_EXPLANATION =
  '对象是集群里已经存在的 Kubernetes 资源（如 Deployment、StatefulSet、ConfigMap、Service）。可以从候选列表中搜索并选择，也可以直接输入它在资源组命名空间里的名称（例如 Deployment 下的 web）；不会新建对象，也不是镜像名或应用名。'

/** The API version that belongs to each kind the dialog offers. */
export const MEMBER_API_VERSION_BY_KIND: Record<string, string> = {
  Deployment: 'apps/v1',
  StatefulSet: 'apps/v1',
  ConfigMap: 'v1',
  Service: 'v1',
}

/**
 * The order the member picker reads candidates in.
 *
 * The declaration dialog used to offer only four kinds while the API accepts
 * any namespaced kind outside the group's denylist. Candidates are offered by
 * kind, with the objects a person usually declares first; a kind outside this
 * list still appears after them instead of being hidden.
 */
const MEMBER_CANDIDATE_KIND_ORDER = [
  'Deployment',
  'StatefulSet',
  'DaemonSet',
  'Job',
  'CronJob',
  'ConfigMap',
  'Service',
  'Ingress',
  'Pod',
] as const

/** The stable key one candidate is selected by; kind and name are unique in one namespace. */
export function memberCandidateKey(candidate: AgentMemberRef): string {
  return `${candidate.kind}/${candidate.name}`
}

/** The text a candidate reads as in the picker. */
export function memberCandidateLabel(candidate: AgentMemberRef): string {
  return `${candidate.kind} / ${candidate.name}`
}

/**
 * Sorts candidates into the order the picker presents: usual member kinds
 * first, then the rest by kind and name, so the same namespace always reads
 * the same way and the API's discovery order cannot reorder the list.
 */
export function sortMemberCandidates<T extends AgentMemberRef>(candidates: readonly T[]): T[] {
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
 * Every whitespace-separated token has to match the kind, name, API version or
 * "Kind/name" spelling, so "deploy shop" and "config portal" both narrow the
 * list the way a person expects.
 */
export function memberCandidateMatches(candidate: AgentMemberCandidate, query: string): boolean {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (tokens.length === 0) return true
  const haystack = `${candidate.kind} ${candidate.name} ${candidate.apiVersion} ${candidate.kind}/${candidate.name}`.toLowerCase()
  return tokens.every((token) => haystack.includes(token))
}

/**
 * Filters the member table by the same terms a person reads in it.
 *
 * A row's kind, name, owner and declared/derived class are searchable; the
 * class words let "自动" or "手动" find one half of a long list.
 */
export function filterMemberRows<T extends Pick<AgentMemberView, 'kind' | 'name' | 'class' | 'derivedFrom'>>(
  rows: readonly T[],
  query: string,
): T[] {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (tokens.length === 0) return [...rows]
  return rows.filter((row) => {
    const haystack = [row.kind, row.name, row.derivedFrom || '', row.class === 'declared' ? '手动添加 手动' : '自动纳入 自动']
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
  return `当前账号没有在命名空间 ${namespace || '—'} 添加资源组成员的权限（${DECLARE_MEMBER_PERMISSION}）。请联系平台管理员或该空间的管理员授予权限。`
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
 * reconcile. Only a declared member can be released, and the row says why.
 */
export function canRelease(memberClass: 'declared' | 'derived'): boolean {
  return memberClass === 'declared'
}

/** The message a release asks before it proceeds. */
export function releaseMessage(kind: string, name: string): string {
  return `移除后将去掉 ${kind}/${name} 的本组标签，对象本身不会被删除。确定继续吗？`
}
