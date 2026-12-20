import type {
  AgentMemberView,
  AgentModificationDefaultApprovedMember,
  AgentModificationPolicy,
  AgentModificationPolicySpec,
  AgentSession,
  AgentTool,
} from '@/types/agent'
import {
  isModificationDefaultApprovalKind,
  isModificationTool,
  modificationDecisionTimeoutError,
  modificationDefaultApprovedMemberError,
  modificationToolsForKind,
} from './agent-modification'

/** What a session policy editor needs to bind a policy to one session. */
export interface SessionPolicyContext {
  owner: string
  namespace: string
  name: string
  uid: string
  /** The group cluster; declared members live in this cluster. */
  cluster: string
}

/** The editable parts of one session's standing modification policy. */
export interface SessionModificationPolicyDraft {
  defaultAction: 'Manual' | 'Reject'
  decisionTimeout: string
  allowedTools: AgentTool[]
  members: AgentModificationDefaultApprovedMember[]
}

export function sessionPolicyContextOf(session: AgentSession, cluster: string): SessionPolicyContext {
  return {
    owner: session.spec.owner?.user || '',
    namespace: session.metadata.namespace || '',
    name: session.metadata.name,
    uid: session.metadata.uid || '',
    cluster,
  }
}

/**
 * The written policy that belongs to one session, if the caller can see it.
 *
 * The UID is the identity the backend binds; the namespace/name fallback keeps
 * an older or partially answered object visible. A policy naming another owner
 * is not this session's policy even when a UID was reused.
 */
export function findSessionPolicy(
  policies: readonly AgentModificationPolicy[],
  session: AgentSession,
  owner?: string,
): AgentModificationPolicy | undefined {
  const namespace = session.metadata.namespace || ''
  const name = session.metadata.name
  const uid = session.metadata.uid || ''
  return policies.find((policy) => {
    if (policy.spec.scope !== 'session') return false
    if (owner && policy.spec.owner && policy.spec.owner !== owner) return false
    const ref = policy.spec.sessionRef
    if (!ref) return false
    if (uid && ref.uid) return ref.uid === uid
    return ref.namespace === namespace && ref.name === name
  })
}

export function sessionPolicyDraftFrom(policy?: AgentModificationPolicy): SessionModificationPolicyDraft {
  return {
    defaultAction: policy?.spec.defaultAction === 'Reject' ? 'Reject' : 'Manual',
    decisionTimeout: policy?.spec.decisionTimeout || '',
    allowedTools: (policy?.spec.allowedTools || []).filter((tool): tool is AgentTool => isModificationTool(tool)),
    members: (policy?.spec.defaultApprovedMembers || []).map((member) => ({
      cluster: member.cluster,
      namespace: member.namespace,
      kind: member.kind,
      name: member.name,
      uid: member.uid || '',
      tools: [...(member.tools || [])],
    })),
  }
}

/**
 * Build the request spec for a session policy.
 *
 * The update route replaces the whole spec, so an empty optional field is
 * omitted here and therefore clears the stored value; `scope`, `owner` and
 * `sessionRef` are always sent because the backend requires them. Existing
 * default-approved entries keep the UID the server returned, while new entries
 * carry an empty UID for the server to resolve against the live declared member.
 */
export function sessionPolicySpecFromDraft(
  draft: SessionModificationPolicyDraft,
  context: SessionPolicyContext,
): AgentModificationPolicySpec {
  const spec: AgentModificationPolicySpec = {
    scope: 'session',
    owner: context.owner,
    sessionRef: {
      namespace: context.namespace,
      name: context.name,
      uid: context.uid,
    },
    defaultAction: draft.defaultAction,
  }
  const timeout = draft.decisionTimeout.trim()
  if (timeout) spec.decisionTimeout = timeout
  if (draft.allowedTools.length) spec.allowedTools = [...draft.allowedTools]
  if (draft.members.length) {
    spec.defaultApprovedMembers = draft.members.map((member) => ({
      cluster: member.cluster,
      namespace: member.namespace,
      kind: member.kind,
      name: member.name,
      uid: member.uid || '',
      tools: [...member.tools],
    }))
  }
  return spec
}

/** The client-side reason the draft cannot be saved, or an empty string when it can. */
export function sessionPolicyDraftError(draft: SessionModificationPolicyDraft, context: SessionPolicyContext): string {
  if (!context.owner) return '会话缺少所有者信息，无法保存审批策略。'
  if (!context.namespace || !context.name) return '会话缺少命名空间或名称，无法保存审批策略。'
  if (!context.uid) return '会话缺少 UID，无法保存审批策略；请刷新会话列表后重试。'
  const timeoutError = modificationDecisionTimeoutError(draft.decisionTimeout)
  if (timeoutError) return timeoutError
  if (draft.defaultAction === 'Reject' && draft.members.length > 0) {
    return '默认处理为立即拒绝时不能同时配置默认审批组员；请移除已添加的组员，或将默认处理改回人工审批。'
  }
  if (draft.members.length > 32) return '默认审批组员最多配置 32 个。'
  const seen = new Set<string>()
  for (const member of draft.members) {
    const memberError = modificationDefaultApprovedMemberError(member, draft.allowedTools)
    if (memberError) return memberError
    const key = defaultApprovalMemberKey(member)
    if (seen.has(key)) return `默认审批组员 ${member.kind}/${member.name} 重复添加。`
    seen.add(key)
  }
  return ''
}

/** Whether the signed-in account may configure the given session's policy. */
export function canConfigureSessionPolicy(session: AgentSession, currentUser: string, restricted = false): boolean {
  return !restricted && Boolean(currentUser) && session.spec.owner?.user === currentUser
}

export function defaultApprovalMemberKey(input: { cluster: string; namespace: string; kind: string; name: string }): string {
  return `${input.cluster}/${input.namespace}/${input.kind}/${input.name}`
}

/** A declared member the session editor may offer as a default-approved target. */
export interface SessionPolicyMemberOption {
  key: string
  cluster: string
  namespace: string
  kind: string
  name: string
  label: string
}

/**
 * Declared workload members that can still be added to a session policy.
 *
 * Only declared rows of the three modification kinds under `apps/v1` are
 * eligible; derived objects, ConfigMaps and already-listed members are left
 * out. The namespace falls back to the group namespace because the member list
 * does not repeat it on every declared row.
 */
export function defaultApprovalMemberOptions(
  declared: readonly AgentMemberView[],
  context: { cluster: string; namespace: string },
  existing: readonly AgentModificationDefaultApprovedMember[] = [],
): SessionPolicyMemberOption[] {
  const existingKeys = new Set(existing.map(defaultApprovalMemberKey))
  const seen = new Set<string>()
  const options: SessionPolicyMemberOption[] = []
  for (const member of declared) {
    if (member.class !== 'declared' || member.apiVersion !== 'apps/v1') continue
    if (!isModificationDefaultApprovalKind(member.kind)) continue
    const namespace = member.namespace || context.namespace
    const key = defaultApprovalMemberKey({ cluster: context.cluster, namespace, kind: member.kind, name: member.name })
    if (existingKeys.has(key) || seen.has(key)) continue
    seen.add(key)
    options.push({
      key,
      cluster: context.cluster,
      namespace,
      kind: member.kind,
      name: member.name,
      label: `${member.kind} / ${member.name}`,
    })
  }
  const kindOrder = (kind: string) => {
    const index = (['Deployment', 'StatefulSet', 'DaemonSet'] as readonly string[]).indexOf(kind)
    return index < 0 ? 3 : index
  }
  return options.sort((left, right) => {
    const byKind = kindOrder(left.kind) - kindOrder(right.kind)
    return byKind || left.label.localeCompare(right.label)
  })
}

/**
 * The tools every selected member kind supports, narrowed by the policy's
 * optional allowedTools. An empty selection offers nothing because the editor
 * asks for a member first.
 */
export function defaultApprovalToolsForKinds(kinds: readonly string[], allowedTools: readonly AgentTool[] = []): AgentTool[] {
  if (!kinds.length) return []
  const tools = modificationToolsForKind(kinds[0]).filter((tool) => kinds.every((kind) => modificationToolsForKind(kind).includes(tool)))
  return allowedTools.length ? tools.filter((tool) => allowedTools.includes(tool)) : tools
}
