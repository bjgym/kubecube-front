import { msg } from '@/shell/i18n/messages'
import type { AgentPermission, AgentSession, ResourceGroup } from '@/types/agent'

/** The annotation that records a person pausing a group's default read scope. */
export const BASELINE_PAUSED_ANNOTATION = 'kubecube.io/agent-baseline-paused'

export const PERMISSION_SOURCE_LABELS: Record<string, string> = {
  get Baseline() {
    return msg('组默认')
  },
  get Manual() {
    return msg('手动添加')
  },
  get Request() {
    return msg('申请生成')
  },
}

export const PERMISSION_PHASE_LABELS: Record<string, string> = {
  get Active() {
    return msg('生效中')
  },
  get Pending() {
    return msg('等待中')
  },
  get Expired() {
    return msg('已过期')
  },
  get Revoked() {
    return msg('已撤销')
  },
}

export function isBaselinePermission(permission: AgentPermission): boolean {
  return permission.spec.source === 'Baseline' || permission.metadata.labels?.['kubecube.io/agent-baseline'] === 'true'
}

export function isPausedBaseline(permission: AgentPermission): boolean {
  return permission.metadata.annotations?.[BASELINE_PAUSED_ANNOTATION] === 'true'
}

/**
 * The default authorization a group's sessions inherit, if the controller has
 * materialized it. A baseline belongs to the group by UID; name and namespace
 * are only a fallback for records written before UIDs were observed.
 */
export function baselinePermissionForGroup(permissions: readonly AgentPermission[], group: ResourceGroup): AgentPermission | undefined {
  const groupUID = String(group.metadata.uid || group.status?.groupUID || '')
  return permissions.find((permission) => {
    if (!isBaselinePermission(permission)) return false
    const ref = permission.spec.groupRef
    if (!ref) return false
    if (groupUID && ref.uid) return ref.uid === groupUID
    return ref.name === group.metadata.name && (!ref.namespace || ref.namespace === group.metadata.namespace)
  })
}

/**
 * The extra authorizations attached to one session.
 *
 * A session grant is recognized by the sessionRef it carries, never by its
 * location: several sessions share a namespace, and the group's baseline is not
 * a session grant even though it lives beside them.
 */
export function sessionGrantsForSession(permissions: readonly AgentPermission[], session: AgentSession): AgentPermission[] {
  const sessionUID = String(session.metadata.uid || '')
  const namespace = session.metadata.namespace || ''
  return permissions.filter((permission) => {
    if (isBaselinePermission(permission)) return false
    const ref = permission.spec.sessionRef
    if (!ref) return false
    if (sessionUID && ref.uid) return ref.uid === sessionUID
    return ref.name === session.metadata.name && (!ref.namespace || ref.namespace === namespace)
  })
}

/** The extra grants that apply to every session of one group. */
export function groupGrantsForGroup(permissions: readonly AgentPermission[], group: ResourceGroup): AgentPermission[] {
  const groupUID = String(group.metadata.uid || group.status?.groupUID || '')
  return permissions.filter((permission) => {
    if (isBaselinePermission(permission)) return false
    const ref = permission.spec.groupRef
    if (!ref) return false
    if (ref.uid && groupUID) return ref.uid === groupUID
    return ref.name === group.metadata.name && (!ref.namespace || ref.namespace === group.metadata.namespace)
  })
}
