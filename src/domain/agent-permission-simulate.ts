import { msg } from '@/shell/i18n/messages'
import type { AgentPermission, AgentSession, ResourceGroup } from '@/types/agent'
import { operationsOfPermission } from './agent-permission-draft'
import { isBaselinePermission } from './agent-permission'

export interface SimulationTarget {
  namespace: string
  apiVersion: string
  kind: string
  name: string
  uid?: string
  labels?: Record<string, string>
  annotations?: Record<string, string>
}

export interface SimulationMatch {
  name: string
  effect: 'Allow' | 'Deny'
  reason: string
}

export interface SimulationResult {
  allowed: boolean
  matches: SimulationMatch[]
  explanation: string
}

const READ_OPERATIONS = ['get', 'list', 'events', 'logs', 'render', 'validate', 'chart_versions']

function groupMatches(permission: AgentPermission, group: ResourceGroup): boolean {
  const ref = permission.spec.groupRef
  if (!ref) return false
  const uid = String(group.metadata.uid || group.status?.groupUID || '')
  if (uid && ref.uid) return ref.uid === uid
  return ref.name === group.metadata.name
}

function sessionMatches(permission: AgentPermission, session: AgentSession): boolean {
  const ref = permission.spec.sessionRef
  if (!ref) return false
  const uid = String(session.metadata.uid || '')
  if (uid && ref.uid) return ref.uid === uid
  return ref.name === session.metadata.name && (!ref.namespace || ref.namespace === session.metadata.namespace)
}

function objectMatches(
  object: { namespace?: string; apiVersion?: string; kind?: string; name?: string; uid?: string },
  target: SimulationTarget,
): boolean {
  if (object.namespace && object.namespace !== target.namespace) return false
  if (object.apiVersion && object.apiVersion !== target.apiVersion) return false
  if (object.kind && object.kind !== target.kind) return false
  if (object.name && object.name !== target.name) return false
  if (object.uid && object.uid !== (target.uid || '')) return false
  return true
}

function scopeMatches(permission: AgentPermission, target: SimulationTarget): boolean {
  const namespaces = permission.spec.namespaces || []
  if (!namespaces.includes(target.namespace)) return false
  const targetKind = `${target.apiVersion}/${target.kind}`
  const kinds = permission.spec.target?.kinds || []
  if (kinds.length && !kinds.includes(targetKind) && !kinds.includes(target.kind)) return false
  const matchLabels = permission.spec.target?.matchLabels || {}
  for (const [key, value] of Object.entries(matchLabels)) {
    if ((target.labels || {})[key] !== value) return false
  }
  const matchAnnotations = permission.spec.target?.matchAnnotations || {}
  for (const [key, value] of Object.entries(matchAnnotations)) {
    if ((target.annotations || {})[key] !== value) return false
  }
  const objects = permission.spec.target?.objects || []
  if (objects.length && !objects.some((object) => objectMatches(object, target))) return false
  const excludeKinds = permission.spec.target?.excludeKinds || []
  if (excludeKinds.includes(targetKind) || excludeKinds.includes(target.kind)) return false
  const excludeObjects = permission.spec.target?.excludeObjects || []
  if (excludeObjects.some((object) => objectMatches(object, target))) return false
  return true
}

function memberMatches(
  permission: AgentPermission,
  target: SimulationTarget,
  members: Array<{ apiVersion: string; kind: string; name: string; namespace?: string }>,
): boolean {
  const baseline = isBaselinePermission(permission)
  if (!baseline) return true
  return members.some(
    (member) =>
      member.name === target.name &&
      member.kind === target.kind &&
      member.apiVersion === target.apiVersion &&
      (!member.namespace || member.namespace === target.namespace),
  )
}

function permissionApplies(permission: AgentPermission, operation: string): boolean {
  const operations = operationsOfPermission(permission)
  if (operations.length) {
    if (!operations.includes(operation)) return false
    if (['apply', 'delete', 'exec'].includes(operation) && permission.spec.execution !== 'direct') return false
    return true
  }
  return isBaselinePermission(permission) && READ_OPERATIONS.includes(operation)
}

/**
 * Evaluate a test request against the authorizations the console has loaded.
 *
 * This is a display aid, not the platform's decision: it uses the permission
 * records and member snapshot already on the page, and the authoritative
 * decision also checks the session tool list, the live member walk and the
 * owner's RBAC in the member cluster.
 */
export function simulatePermissions({
  permissions,
  group,
  session,
  members,
  target,
  operation,
}: {
  permissions: readonly AgentPermission[]
  group: ResourceGroup
  session?: AgentSession
  members: Array<{ apiVersion: string; kind: string; name: string; namespace?: string }>
  target: SimulationTarget
  operation: string
}): SimulationResult {
  const matches: SimulationMatch[] = []
  for (const permission of permissions) {
    const phase = permission.status?.phase
    if (phase === 'Revoked' || phase === 'Expired') continue
    const baseline = isBaselinePermission(permission)
    if (baseline) {
      if (!permissionApplies(permission, operation)) continue
      if (!memberMatches(permission, target, members)) continue
    } else {
      const appliesToGroup = groupMatches(permission, group)
      const appliesToSession = session ? sessionMatches(permission, session) : false
      if (!appliesToGroup && !appliesToSession) continue
      if (!permissionApplies(permission, operation)) continue
      if (!scopeMatches(permission, target)) continue
    }
    const effect = permission.spec.effect === 'Deny' ? 'Deny' : 'Allow'
    matches.push({
      name: permission.metadata.name,
      effect,
      reason:
        effect === 'Deny'
          ? msg('命中拒绝规则')
          : baseline
            ? msg('组默认读取命中组成员')
            : permission.spec.execution === 'direct' && ['apply', 'delete', 'exec'].includes(operation)
              ? msg('命中允许规则且执行环境为直接执行')
              : msg('命中允许规则'),
    })
  }
  const denied = matches.filter((match) => match.effect === 'Deny')
  const allowed = matches.filter((match) => match.effect === 'Allow')
  if (denied.length) {
    return {
      allowed: false,
      matches,
      explanation: msg('拒绝规则优先：{{0}} 命中，即使有允许规则也不能操作', denied.map((match) => match.name).join(msg('、'))),
    }
  }
  if (allowed.length) {
    return {
      allowed: true,
      matches,
      explanation: msg(
        '命中允许规则：{{0}}。真正执行时仍要满足会话工具和白名单、执行约束等条件。',
        allowed.map((match) => match.name).join(msg('、')),
      ),
    }
  }
  return {
    allowed: false,
    matches,
    explanation: msg('当前已加载的授权中没有任何规则允许这次操作；也可能是会话工具、UID、标签或执行环境不满足。'),
  }
}
