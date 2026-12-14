import { describe, expect, it } from 'vitest'
import { belongsToIdentity, declaredIdentity, roleBuiltIn, roleIdentity } from '@/domain/role-scope'
import type { KubeResource } from '@/types/api'

function role(metadata: Record<string, any> = {}, spec: Record<string, any> = {}, extra: Record<string, any> = {}): KubeResource {
  return { metadata: { name: 'role-x', ...metadata }, spec, ...extra } as KubeResource
}

describe('role identity', () => {
  it('reads the label the platform writes before anything else', () => {
    expect(
      roleIdentity(role({ labels: { 'kubecube.io/role': 'tenant', scope: 'project' } }), undefined, {
        name: 'role-x',
        identity: 'platform',
      }),
    ).toBe('tenant')
  })

  it('falls back through labels.scope, spec.scope and spec.identity', () => {
    expect(roleIdentity(role({ labels: { scope: 'project' } }), undefined, { name: 'role-x', identity: 'platform' })).toBe('project')
    expect(roleIdentity(role({}, { scope: 'tenant' }), undefined, { name: 'role-x', identity: 'platform' })).toBe('tenant')
    expect(roleIdentity(role({}, { identity: 'project' }), undefined, { name: 'role-x', identity: 'platform' })).toBe('project')
  })

  it('reads the role detail payload as the last declaration', () => {
    expect(roleIdentity(role(), { items: { scope: 'tenant' } }, { name: 'role-x', identity: 'platform' })).toBe('tenant')
  })

  it('names the aggregated admin role by its suffix', () => {
    expect(roleIdentity(role({ name: 'tenant-admin' }), undefined, { name: 'tenant-admin', identity: 'platform' })).toBe('tenant')
    expect(roleIdentity(role({ name: 'platform-admin' }), undefined, { name: 'platform-admin', identity: 'tenant' })).toBe('platform')
  })

  it('does not force an undeclared role onto the platform level', () => {
    // The Vue console listed such a role under whichever identity tab the API
    // was asked for; the React page put it on platform, where delete acts.
    const declared = declaredIdentity(role({ name: 'custom-role' }), undefined, 'custom-role')
    expect(declared).toBeUndefined()
    expect(roleIdentity(role({ name: 'custom-role' }), undefined, { name: 'custom-role', identity: 'tenant' })).toBe('tenant')
    // It appears on the page whose API answered for it, and on no other.
    expect(belongsToIdentity(role({ name: 'custom-role' }), undefined, { name: 'custom-role', identity: 'project' })).toBe(true)
    expect(belongsToIdentity(role({ name: 'custom-role' }), undefined, { name: 'custom-role', identity: 'platform' })).toBe(true)
  })

  it('keeps a declared role on the one page that declares it', () => {
    const tenantRole = role({ name: 'tenant-operator', labels: { 'kubecube.io/role': 'tenant' } })
    expect(belongsToIdentity(tenantRole, undefined, { name: 'tenant-operator', identity: 'tenant' })).toBe(true)
    expect(belongsToIdentity(tenantRole, undefined, { name: 'tenant-operator', identity: 'platform' })).toBe(false)
  })
})

describe('built-in roles', () => {
  it('trusts the API first and the aggregation rule second', () => {
    expect(roleBuiltIn(role(), { builtin: true, items: {}, holders: 0 })).toBe(true)
    expect(roleBuiltIn(role({}, { builtIn: true }), undefined)).toBe(true)
    expect(roleBuiltIn(role({}, {}, { aggregationRule: {} }), undefined)).toBe(true)
    expect(roleBuiltIn(role(), undefined)).toBe(false)
  })
})
