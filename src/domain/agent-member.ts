import type { AgentMemberCandidate, AgentMemberRef, AgentMemberView } from '@/types/agent'

/**
 * The member actions of a resource group.
 *
 * A member is declared by labelling one existing namespaced object with the
 * group's UID. The object may be an environment anchor (the AgentEnvironment
 * object agentenv creates beside an environment's resources), an ordinary
 * Kubernetes resource or a custom resource. Declaring a member brings its
 * owned descendants in through the owner chain; releasing one removes the label
 * without deleting the object, its environment or its resources. Derived
 * members are never added or removed by hand.
 */

/** The API versions and kinds the dialog offers as first choices. */
export const MEMBER_API_VERSIONS = ['app.kubecube.io/v1', 'apps/v1', 'v1', 'batch/v1', 'networking.k8s.io/v1'] as const
export const MEMBER_KINDS = ['AgentEnvironment', 'Deployment', 'StatefulSet', 'ConfigMap', 'Service'] as const

export const DECLARE_MEMBER_HINT =
  '添加只会给已有的环境锚点、Kubernetes 资源或自定义资源打上本组标签，不会创建对象；一次可以添加多个成员。环境锚点下的运行时、服务、Secret 等资源会随锚点自动加入，任何成员的下级对象也会随上级自动纳入。一个对象最多属于一个资源组。'

/** How the member table folds derived rows under the declared rows they came with. */
export const MEMBER_LIST_DISPLAY_HINT = '默认只展示手动添加的成员；展开行可查看随其自动纳入的下级对象。'

/** What "对象" means when the dialog asks for a name. */
export const MEMBER_OBJECT_EXPLANATION =
  '对象是集群里已经存在的命名空间资源：可以是环境锚点（AgentEnvironment，名称为环境 ID），也可以是 Deployment、StatefulSet、ConfigMap、Service 等 Kubernetes 资源，或集群已安装的自定义资源。可以从候选列表中搜索并选择多个，也可以选择资源类型与 API 版本后直接输入对象名称（多个可用逗号或换行分隔）；这里只建立成员归属关系，不会创建对象，也不会改动环境里的部署、服务或镜像。'

/** The API version that belongs to each kind the dialog offers as a first choice. */
export const MEMBER_API_VERSION_BY_KIND: Record<string, string> = {
  AgentEnvironment: 'app.kubecube.io/v1',
  Deployment: 'apps/v1',
  StatefulSet: 'apps/v1',
  ConfigMap: 'v1',
  Service: 'v1',
}

/**
 * The order the member picker reads candidates in.
 *
 * Environment anchors, common Kubernetes resources, then the rest by kind and
 * name: a custom resource kind is still offered after the familiar kinds rather
 * than hidden by the order.
 */
const MEMBER_CANDIDATE_KIND_ORDER = [
  'AgentEnvironment',
  'Deployment',
  'StatefulSet',
  'DaemonSet',
  'Job',
  'CronJob',
  'ConfigMap',
  'Service',
  'Ingress',
  'NetworkPolicy',
  'Pod',
] as const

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

/** One declared member with the derived members it reached folded underneath it. */
export interface AgentMemberTreeRow extends AgentMemberView {
  children?: AgentMemberTreeRow[]
}

/**
 * Folds every derived member under the declared member whose scope reached it.
 *
 * The owner chain can be several hops deep (Deployment -> ReplicaSet -> Pod),
 * but a person thinks in terms of what they added by hand. The derived row's
 * `derivedFrom` still names its direct owner in the reason column, so the
 * folded tree does not lose the ownership path.
 */
export function buildMemberTree(declared: readonly AgentMemberView[], derived: readonly AgentMemberView[]): AgentMemberTreeRow[] {
  const nodes = new Map<string, AgentMemberTreeRow>()
  const roots = declared.map((row) => {
    const node: AgentMemberTreeRow = { ...row }
    nodes.set(`${row.kind}/${row.name}`, node)
    return node
  })
  for (const row of derived) {
    const key = `${row.kind}/${row.name}`
    if (!nodes.has(key)) nodes.set(key, { ...row })
  }
  for (const row of derived) {
    const key = `${row.kind}/${row.name}`
    const node = nodes.get(key)
    if (!node || node.class === 'declared') continue
    const seen = new Set<string>([key])
    let ownerKey = row.derivedFrom
    let root: AgentMemberTreeRow | undefined
    while (ownerKey && !seen.has(ownerKey)) {
      seen.add(ownerKey)
      const owner = nodes.get(ownerKey)
      if (!owner) break
      if (owner.class === 'declared') {
        root = owner
        break
      }
      ownerKey = owner.derivedFrom
    }
    if (!root) continue
    if (!root.children) root.children = []
    root.children.push(node)
  }
  return roots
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
 * Resolves the add-member picker's tags into the declarations to submit.
 *
 * A tag chosen from the candidate picker is a candidate key; a tag typed by
 * hand names an object of the form's selected kind and API version directly.
 * Both paths are trimmed and de-duplicated by the member they resolve to.
 * Invalid typed tags are reported with the reason rather than dropped, because
 * a batch must not hide which input would not be sent.
 */
export function memberRefsFromSelection(
  selection: readonly string[],
  candidates: readonly AgentMemberCandidate[],
  form: { apiVersion: string; kind: string },
): { members: AgentMemberRef[]; problems: string[] } {
  const members: AgentMemberRef[] = []
  const problems: string[] = []
  const seenValues = new Set<string>()
  const seenMembers = new Set<string>()
  let missingForm = false
  for (const raw of selection) {
    const value = raw.trim()
    if (!value || seenValues.has(value)) continue
    seenValues.add(value)
    const candidate = memberCandidateByKey(candidates, value)
    const name = (candidate?.name ?? value).trim()
    const apiVersion = (candidate?.apiVersion ?? form.apiVersion).trim()
    const kind = (candidate?.kind ?? form.kind).trim()
    const nameProblem = validateMemberName(name)
    if (nameProblem) {
      problems.push(`${name}：${nameProblem}`)
      continue
    }
    if (!apiVersion || !kind) {
      if (!missingForm) problems.push('请填写完整的 API 版本、资源类型与对象名称')
      missingForm = true
      continue
    }
    const key = `${kind}/${name}`
    if (seenMembers.has(key)) continue
    seenMembers.add(key)
    members.push({ apiVersion, kind, name })
  }
  if (!members.length && !problems.length) problems.push('请选择或输入至少一个对象名称')
  return { members, problems }
}

/**
 * Whether an object may be released.
 *
 * Any declared member can be released; a derived member was never declared by
 * a person -- it is in the group because its owner is -- so releasing it would
 * be undone by the owner chain on the next reconcile.
 */
export function canRelease(memberClass: 'declared' | 'derived', _kind?: string): boolean {
  return memberClass === 'declared'
}

/** The message a release asks before it proceeds. */
export function releaseMessage(kind: string, name: string): string {
  if (kind === 'AgentEnvironment') {
    return `移除后将去掉 ${kind}/${name} 的本组标签，只解除环境与资源组的绑定；环境及其资源不会被删除，解绑后该环境对 AI 暂不可见，之后可以重新绑定。确定继续吗？`
  }
  return `移除后将去掉 ${kind}/${name} 的本组标签，对象本身不会被删除，它的下级资源也不再随它进入本组。确定继续吗？`
}

/** The object name a member row shows; anchors carry their environment display name. */
export function memberObjectLabel(member: Pick<AgentMemberView, 'kind' | 'name'> & MemberNameContext): string {
  return member.environmentName || member.name
}
