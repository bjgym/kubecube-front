import { msg } from '@/shell/i18n/messages'
import type {
  AgentMemberView,
  AgentModificationDefaultApprovedMember,
  AgentSession,
  AgentSessionModificationApproval,
  AgentTool,
} from '@/types/agent'
import {
  isModificationDefaultApprovalKind,
  isModificationTool,
  modificationDecisionTimeoutError,
  modificationDefaultApprovedMemberError,
  modificationToolsForKind,
  sessionModificationApprovalIsEmpty,
} from './agent-modification'

/** The session coordinates a policy editor needs to address its PUT endpoint. */
export interface SessionPolicyContext {
  owner: string
  namespace: string
  name: string
  uid: string
  /** The group cluster; declared members live in this cluster. */
  cluster: string
}

/** The editable parts of one session's embedded modification policy. */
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
 * Read one embedded policy into editable state, copying its members and tool
 * lists so editing the draft never mutates the session held by the query cache.
 */
export function sessionPolicyDraftFrom(approval?: AgentSessionModificationApproval | null): SessionModificationPolicyDraft {
  return {
    defaultAction: approval?.defaultAction === 'Reject' ? 'Reject' : 'Manual',
    decisionTimeout: approval?.decisionTimeout || '',
    allowedTools: (approval?.allowedTools || []).filter((tool): tool is AgentTool => isModificationTool(tool)),
    members: (approval?.defaultApprovedMembers || []).map((member) => ({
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
 * Build the embedded policy for a session PUT or create.
 *
 * The PUT replaces the whole embedded policy, so an empty optional field is
 * omitted here and therefore clears the stored value. A blank Manual draft
 * becomes `{}`, the explicit clear; an explicit Reject is always sent because
 * it is meaningful on its own. Existing default-approved entries keep the UID
 * the server returned, while new entries carry an empty UID for the server to
 * resolve against the live declared member.
 */
export function sessionPolicySpecFromDraft(draft: SessionModificationPolicyDraft): AgentSessionModificationApproval {
  const spec: AgentSessionModificationApproval = {}
  if (draft.defaultAction === 'Reject') spec.defaultAction = 'Reject'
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
export function sessionPolicyDraftError(draft: SessionModificationPolicyDraft): string {
  const timeoutError = modificationDecisionTimeoutError(draft.decisionTimeout)
  if (timeoutError) return timeoutError
  if (draft.defaultAction === 'Reject' && draft.members.length > 0) {
    return msg('默认处理为立即拒绝时不能同时配置默认审批组员；请移除已添加的组员，或将默认处理改回人工审批。')
  }
  if (draft.members.length > 32) return msg('默认审批组员最多配置 32 个。')
  const seen = new Set<string>()
  for (const member of draft.members) {
    const memberError = modificationDefaultApprovedMemberError(member, draft.allowedTools)
    if (memberError) return memberError
    const key = defaultApprovalMemberKey(member)
    if (seen.has(key)) return msg('默认审批组员 {{0}}/{{1}} 重复添加。', member.kind, member.name)
    seen.add(key)
  }
  return ''
}

/** Whether the signed-in account may configure the given session's policy. */
export function canConfigureSessionPolicy(session: AgentSession, currentUser: string, restricted = false): boolean {
  return !restricted && Boolean(currentUser) && session.spec.owner?.user === currentUser
}

/** Whether one session carries a meaningful embedded policy. */
export function sessionHasModificationApproval(session: AgentSession): boolean {
  return !sessionModificationApprovalIsEmpty(session.spec.modificationApproval)
}

/** The number of default-approved declared members on one session. */
export function sessionDefaultApprovalCount(session: AgentSession): number {
  return session.spec.modificationApproval?.defaultApprovedMembers?.length ?? 0
}

/**
 * The caller's own sessions in this group, including terminal records, as
 * inheritance sources. A session another account owns is never offered.
 */
export function ownedSessionPolicySources(sessions: readonly AgentSession[], currentUser: string): AgentSession[] {
  if (!currentUser) return []
  return sessions.filter((session) => session.spec.owner?.user === currentUser)
}

export function defaultApprovalMemberKey(input: { cluster: string; namespace: string; kind: string; name: string }): string {
  return `${input.cluster}/${input.namespace}/${input.kind}/${input.name}`
}

/** A group workload member the session editor may offer as a default-approved target. */
export interface SessionPolicyMemberOption {
  key: string
  cluster: string
  namespace: string
  kind: string
  name: string
  label: string
}

/**
 * Group workload members that can still be added to a session policy.
 *
 * Only the three modification kinds under `apps/v1` are eligible. With an
 * environment anchor as the one declared member, those workloads are derived:
 * they belong to the group through the anchor's ownerReference. Declared
 * non-anchor workloads stay eligible for compatibility, while anchors,
 * ConfigMaps and already-listed members are left out. The namespace falls back
 * to the group namespace because the member list does not repeat it on every
 * row.
 */
export function defaultApprovalMemberOptions(
  members: readonly AgentMemberView[],
  context: { cluster: string; namespace: string },
  existing: readonly AgentModificationDefaultApprovedMember[] = [],
): SessionPolicyMemberOption[] {
  const existingKeys = new Set(existing.map(defaultApprovalMemberKey))
  const seen = new Set<string>()
  const options: SessionPolicyMemberOption[] = []
  for (const member of members) {
    if (member.apiVersion !== 'apps/v1') continue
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
