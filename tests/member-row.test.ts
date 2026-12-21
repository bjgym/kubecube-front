import { describe, expect, it } from 'vitest'
import { bindingFor, findBindingName, memberRows, scopeNamespace, userEnabled, userOptions } from '@/plugins/platform-org/member-row'
import type { KubeResource } from '@/types/api'

const tenant = {
  metadata: { name: 'digital-retail' },
  spec: { displayName: '数字零售', namespace: 'kubecube-tenant-digital-retail' },
} as KubeResource
const project = {
  metadata: { name: 'online-business', labels: { 'kubecube.io/tenant': 'digital-retail' } },
  spec: { displayName: '线上业务', namespace: 'kubecube-project-online-business' },
} as KubeResource

function user(name: string, bindings: Array<Record<string, unknown>>, state?: string): KubeResource {
  return {
    metadata: { name },
    spec: { displayName: name, ...(state ? { state } : {}), scopeBindings: bindings },
  } as KubeResource
}

describe('memberRows', () => {
  it('keeps one row per binding so two roles are two rows', () => {
    const rows = memberRows({
      users: [
        user('li.na', [
          { scopeType: 'project', scopeName: 'online-business', role: 'project-admin' },
          { scopeType: 'project', scopeName: 'online-business', role: 'project-viewer' },
        ]),
      ],
      tenants: [tenant],
      projects: [project],
      scopeType: 'project',
      scopeName: 'online-business',
    })
    expect(rows.map((row) => row.role)).toEqual(['project-admin', 'project-viewer'])
    expect(rows.every((row) => row.namespace === 'kubecube-project-online-business')).toBe(true)
    expect(rows.every((row) => row.tenant === 'digital-retail')).toBe(true)
  })

  it('ignores bindings that belong to another scope', () => {
    const rows = memberRows({
      users: [user('li.na', [{ scopeType: 'tenant', scopeName: 'data-ai', role: 'tenant-admin' }])],
      tenants: [tenant],
      projects: [project],
      scopeType: 'project',
      scopeName: 'online-business',
    })
    expect(rows).toEqual([])
  })

  it('lists nothing until a scope is chosen', () => {
    expect(
      memberRows({
        users: [user('li.na', [{ scopeType: 'tenant', scopeName: 'digital-retail', role: 'tenant-admin' }])],
        tenants: [tenant],
        projects: [],
        scopeType: 'tenant',
        scopeName: '',
      }),
    ).toEqual([])
  })

  it('carries the account state onto every row the account holds', () => {
    const rows = memberRows({
      users: [user('li.na', [{ scopeType: 'tenant', scopeName: 'digital-retail', role: 'tenant-admin' }], 'forbidden')],
      tenants: [tenant],
      projects: [],
      scopeType: 'tenant',
      scopeName: 'digital-retail',
    })
    expect(rows).toHaveLength(1)
    expect(rows[0]?.enabled).toBe(false)
  })
})

describe('flat user shape', () => {
  it('reads the account name when the user endpoint returns a top-level name', () => {
    const flat = {
      name: 'li.na',
      spec: { displayName: '李娜', scopeBindings: [{ scopeType: 'project', scopeName: 'online-business', role: 'project-admin' }] },
    } as unknown as KubeResource
    const rows = memberRows({
      users: [flat],
      tenants: [tenant],
      projects: [project],
      scopeType: 'project',
      scopeName: 'online-business',
    })
    expect(rows).toHaveLength(1)
    expect(rows[0]?.user).toBe('li.na')
    expect(rows[0]?.displayName).toBe('李娜')
  })

  it('keeps the flat account name as the select value in both pickers', () => {
    const flat = { name: 'li.na', spec: { displayName: '李娜' } } as unknown as KubeResource
    expect(userOptions([flat])).toEqual([{ label: '李娜 (li.na)', value: 'li.na' }])
  })
})

describe('userEnabled', () => {
  it('treats a missing state as enabled', () => {
    expect(userEnabled(user('li.na', []))).toBe(true)
  })

  it('treats the platform forbidden state as disabled', () => {
    expect(userEnabled(user('li.na', [], 'forbidden'))).toBe(false)
  })

  it('treats normal as enabled', () => {
    expect(userEnabled(user('li.na', [], 'normal'))).toBe(true)
  })
})

describe('findBindingName', () => {
  const materialized = {
    metadata: { name: 'li.na-HASHED', namespace: 'kubecube-project-online-business', labels: { 'kubecube.io/rbac': 'true' } },
    roleRef: { kind: 'ClusterRole', name: 'project-admin' },
    subjects: [{ kind: 'User', name: 'li.na' }],
  } as KubeResource

  it('returns the name the platform materialized, not one derived from the user', () => {
    expect(findBindingName([materialized], 'li.na', 'project-admin')).toBe('li.na-HASHED')
  })

  it('matches the role, so two roles on one account resolve to different bindings', () => {
    const viewer = {
      ...materialized,
      metadata: { ...materialized.metadata, name: 'li.na-VIEWER' },
      roleRef: { kind: 'ClusterRole', name: 'project-viewer' },
    } as KubeResource
    expect(findBindingName([materialized, viewer], 'li.na', 'project-viewer')).toBe('li.na-VIEWER')
  })

  it('matches the subject, so two accounts holding one role resolve apart', () => {
    const other = {
      ...materialized,
      metadata: { ...materialized.metadata, name: 'wang.wei-HASHED' },
      subjects: [{ kind: 'User', name: 'wang.wei' }],
    } as KubeResource
    expect(findBindingName([materialized, other], 'wang.wei', 'project-admin')).toBe('wang.wei-HASHED')
  })

  it('falls back to an unlabelled binding from an older release', () => {
    const legacy = {
      ...materialized,
      metadata: { ...materialized.metadata, name: 'li.na-in-kubecube-project-online-business', labels: {} },
    } as KubeResource
    expect(findBindingName([legacy], 'li.na', 'project-admin')).toBe('li.na-in-kubecube-project-online-business')
  })

  it('answers empty when no binding carries that member, so the caller can refuse', () => {
    expect(findBindingName([materialized], 'li.na', 'tenant-admin')).toBe('')
    expect(findBindingName([], 'li.na', 'project-admin')).toBe('')
  })
})

describe('scopeNamespace', () => {
  it('reads the namespace the tenant actually materialized', () => {
    expect(scopeNamespace({ scopeType: 'tenant', tenant })).toBe('kubecube-tenant-digital-retail')
  })

  it('reads the namespace the project actually materialized', () => {
    expect(scopeNamespace({ scopeType: 'project', project })).toBe('kubecube-project-online-business')
  })

  it('answers empty when the scope has no resource', () => {
    expect(scopeNamespace({ scopeType: 'tenant' })).toBe('')
  })
})

describe('bindingFor', () => {
  it('labels a project binding with both the tenant and the project', () => {
    const payload = bindingFor('li.na', 'project-admin', 'digital-retail', 'online-business', 'kubecube-project-online-business')
    expect(payload.metadata.labels).toMatchObject({
      'kubecube.io/rbac': 'true',
      'kubecube.io/tenant': 'digital-retail',
      'kubecube.io/project': 'online-business',
    })
    expect(payload.roleRef).toEqual({ apiGroup: 'rbac.authorization.k8s.io', kind: 'ClusterRole', name: 'project-admin' })
    expect(payload.subjects).toEqual([{ kind: 'User', name: 'li.na' }])
  })

  it('labels a tenant binding with no project label', () => {
    const payload = bindingFor('li.na', 'tenant-admin', 'digital-retail', '', 'kubecube-tenant-digital-retail')
    expect(payload.metadata.labels).not.toHaveProperty('kubecube.io/project')
  })
})
