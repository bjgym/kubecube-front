import { describe, expect, it } from 'vitest'
import { permissionBody, type AgentPermissionInput } from '@/api/agent'
import {
  isPermissionKindToken,
  operationSummary,
  operationsOfPermission,
  parseTargetObjectList,
  parseTargetObjects,
  permissionKindLabel,
  permissionKindValue,
  permissionObjectLabel,
  permissionObjectValue,
  permissionPairValue,
  permissionDraftProblem,
  permissionRiskReasons,
} from '@/domain/agent-permission-draft'
import { simulatePermissions } from '@/domain/agent-permission-simulate'
import type { AgentPermission, AgentSession, ResourceGroup } from '@/types/agent'

const group: ResourceGroup = {
  metadata: { name: 'shop', namespace: 'online-shop', uid: 'group-uid' },
  spec: { cluster: 'production-shanghai' },
  status: { groupUID: 'group-uid' },
}

const session = {
  metadata: { name: 'sess-a', namespace: 'online-shop', uid: 'session-a-uid' },
  spec: {
    owner: { user: 'alice' },
    groupRef: { name: 'shop', uid: 'group-uid', cluster: 'production-shanghai', namespace: 'online-shop' },
  },
} as AgentSession

function permission(name: string, spec: Partial<AgentPermission['spec']>, extra: Partial<AgentPermission> = {}): AgentPermission {
  return {
    metadata: { name, namespace: 'online-shop', uid: `uid-${name}` },
    spec: {
      cluster: 'production-shanghai',
      namespaces: ['online-shop'],
      effect: 'Allow',
      source: 'Manual',
      ...spec,
    },
    ...extra,
  }
}

describe('operation authorization drafts', () => {
  it('parses exact objects with an optional UID and refuses a malformed line', () => {
    const parsed = parseTargetObjects('online-shop apps/v1 Deployment web dep-uid\nonline-shop v1 ConfigMap app')
    expect(parsed.problem).toBeNull()
    expect(parsed.objects).toEqual([
      { namespace: 'online-shop', apiVersion: 'apps/v1', kind: 'Deployment', name: 'web', uid: 'dep-uid' },
      { namespace: 'online-shop', apiVersion: 'v1', kind: 'ConfigMap', name: 'app' },
    ])
    expect(parseTargetObjects('not enough fields').problem).toContain('namespace apiVersion Kind name')
  })

  it('builds selectable label/value tokens the saved authorization reads back', () => {
    expect(permissionKindValue('apps/v1', 'Deployment')).toBe('apps/v1/Deployment')
    expect(permissionKindLabel('apps/v1', 'Deployment')).toBe('无状态应用（Deployment · apps/v1）')
    expect(permissionKindLabel('example.com/v1', 'Widget')).toBe('Widget（example.com/v1）')
    expect(isPermissionKindToken('apps/v1/Deployment')).toBe(true)
    expect(isPermissionKindToken('v1/ConfigMap')).toBe(true)
    expect(isPermissionKindToken('Deployment')).toBe(false)
    expect(isPermissionKindToken('apps/v1/Deployment/extra')).toBe(false)

    const object = { namespace: 'online-shop', apiVersion: 'apps/v1', kind: 'Deployment', name: 'web', uid: 'dep-uid' }
    expect(permissionObjectValue(object)).toBe('online-shop apps/v1 Deployment web dep-uid')
    expect(permissionObjectLabel(object)).toBe('web（无状态应用 · online-shop）')
    expect(permissionPairValue({ key: 'app', value: 'shop-web' })).toBe('app=shop-web')
    expect(parseTargetObjectList([permissionObjectValue(object)]).objects).toEqual([object])
  })

  it('refuses a pasted kind that is not a version/Kind token', () => {
    expect(
      permissionDraftProblem({
        name: 'perm-read',
        namespaces: ['online-shop'],
        operations: ['get'],
        kinds: ['Deployment'],
        execution: '',
      }),
    ).toContain('apps/v1/Deployment')
  })

  it('keeps a legacy tools grant readable through the operation vocabulary', () => {
    expect(operationsOfPermission({ spec: { tools: ['get_resource', 'get_events'] } })).toEqual(['get', 'events'])
    expect(operationSummary({ spec: { operations: ['get', 'exec'] } })).toContain('执行命令')
  })

  it('requires an explicit execution mode and confirms direct mutating scope', () => {
    const draft = {
      name: 'perm-ops',
      namespaces: ['online-shop'],
      operations: ['get', 'apply'] as const,
      execution: '' as const,
    }
    expect(permissionDraftProblem({ ...draft, operations: [...draft.operations] })).toContain('执行环境')
    const direct = { ...draft, operations: [...draft.operations], execution: 'direct' as const }
    expect(permissionDraftProblem(direct)).toBeNull()
    expect(permissionRiskReasons(direct).join(' ')).toContain('直接执行')
  })

  it('writes a group scope and an operation list into the object posted to the server', () => {
    const input: AgentPermissionInput = {
      name: 'perm-group',
      namespace: 'online-shop',
      cluster: 'production-shanghai',
      scope: 'group',
      group: { name: 'shop', namespace: 'online-shop', uid: 'group-uid', cluster: 'production-shanghai' },
      namespaces: ['online-shop'],
      kinds: ['apps/v1/Deployment'],
      objects: [{ namespace: 'online-shop', apiVersion: 'apps/v1', kind: 'Deployment', name: 'web', uid: 'dep-uid' }],
      operations: ['get', 'apply'],
      execution: 'direct',
      effect: 'Allow',
    }
    const body = permissionBody(input)
    expect(body.spec.groupRef).toEqual({
      name: 'shop',
      namespace: 'online-shop',
      cluster: 'production-shanghai',
      uid: 'group-uid',
    })
    expect(body.spec.sessionRef).toBeUndefined()
    expect(body.spec.operations).toEqual(['get', 'apply'])
    expect(body.spec.tools).toBeUndefined()
    expect(body.spec.execution).toBe('direct')
    expect(body.spec.target?.objects?.[0]?.uid).toBe('dep-uid')
  })
})

describe('permission simulation', () => {
  const target = {
    namespace: 'online-shop',
    apiVersion: 'apps/v1',
    kind: 'Deployment',
    name: 'web',
    uid: 'dep-uid',
    labels: { app: 'shop' },
  }
  const members = [{ namespace: 'online-shop', apiVersion: 'apps/v1', kind: 'Deployment', name: 'web' }]

  it('lets an allow rule match a class-wide target and denies a deny rule in front of it', () => {
    const allow = permission('allow-ops', {
      groupRef: { name: 'shop', namespace: 'online-shop', cluster: 'production-shanghai', uid: 'group-uid' },
      operations: ['get', 'apply'],
      execution: 'direct',
      target: { kinds: ['apps/v1/Deployment'], matchLabels: { app: 'shop' } },
    })
    const allowed = simulatePermissions({ permissions: [allow], group, members, target, operation: 'apply' })
    expect(allowed.allowed).toBe(true)

    const deny = permission('deny-web', {
      groupRef: { name: 'shop', namespace: 'online-shop', cluster: 'production-shanghai', uid: 'group-uid' },
      effect: 'Deny',
      operations: ['apply'],
      execution: 'direct',
      target: { objects: [{ namespace: 'online-shop', apiVersion: 'apps/v1', kind: 'Deployment', name: 'web', uid: 'dep-uid' }] },
    })
    const denied = simulatePermissions({ permissions: [allow, deny], group, members, target, operation: 'apply' })
    expect(denied.allowed).toBe(false)
    expect(denied.explanation).toContain('拒绝规则优先')
  })

  it('requires direct execution for a mutation and respects a UID-pinned object', () => {
    const sandboxOnly = permission('only-sandbox', {
      groupRef: { name: 'shop', namespace: 'online-shop', cluster: 'production-shanghai', uid: 'group-uid' },
      operations: ['delete'],
      execution: 'sandbox',
      target: { kinds: ['apps/v1/Deployment'] },
    })
    expect(simulatePermissions({ permissions: [sandboxOnly], group, members, target, operation: 'delete' }).allowed).toBe(false)

    const direct = { ...sandboxOnly, spec: { ...sandboxOnly.spec, execution: 'direct' as const } }
    expect(simulatePermissions({ permissions: [direct], group, members, target, operation: 'delete' }).allowed).toBe(true)
    expect(
      simulatePermissions({
        permissions: [direct],
        group,
        members,
        target: { ...target, uid: 'recreated-object-uid' },
        operation: 'delete',
      }).allowed,
    ).toBe(true)
    const pinned = permission('pinned', {
      groupRef: { name: 'shop', namespace: 'online-shop', cluster: 'production-shanghai', uid: 'group-uid' },
      operations: ['delete'],
      execution: 'direct',
      target: { objects: [{ namespace: 'online-shop', apiVersion: 'apps/v1', kind: 'Deployment', name: 'web', uid: 'dep-uid' }] },
    })
    expect(
      simulatePermissions({
        permissions: [pinned],
        group,
        members,
        target: { ...target, uid: 'recreated-object-uid' },
        operation: 'delete',
      }).allowed,
    ).toBe(false)
  })

  it('includes session grants only when the tested session is selected', () => {
    const grant = permission('session-grant', {
      sessionRef: { name: 'sess-a', namespace: 'online-shop', uid: 'session-a-uid' },
      operations: ['get'],
      target: { kinds: ['apps/v1/Deployment'] },
    })
    expect(simulatePermissions({ permissions: [grant], group, members, target, operation: 'get' }).allowed).toBe(false)
    expect(simulatePermissions({ permissions: [grant], group, session, members, target, operation: 'get' }).allowed).toBe(true)
  })
})
