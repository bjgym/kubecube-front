import { describe, expect, it } from 'vitest'
import { availableLinks, platformLanding } from '@/domain/platform-landing'
import type { RoleIdentities } from '@/types/api'

describe('platform landing', () => {
  it('sends each manager to the first page their role owns', () => {
    expect(platformLanding({ platformAdmin: true })?.path).toBe('/platform/user/list')
    expect(platformLanding({ tenantAdmin: true })?.path).toBe('/platform/tenant/tenant')
    expect(platformLanding({ projectAdmin: true })?.path).toBe('/platform/tenant/project')
    expect(platformLanding({ reviewer: true })?.path).toBe('/control/agent/approvals')
  })

  it('prefers the higher role when an identity holds several', () => {
    expect(platformLanding({ platformAdmin: true, tenantAdmin: true })?.path).toBe('/platform/user/list')
    expect(platformLanding({ tenantAdmin: true, projectAdmin: true })?.path).toBe('/platform/tenant/tenant')
  })

  it('leaves an identity the directory when no platform page is theirs', () => {
    expect(platformLanding({})).toBeNull()
  })

  it('states why the landing page was chosen', () => {
    expect(platformLanding({ platformAdmin: true })?.reason).toContain('账号')
    expect(platformLanding({ reviewer: true })?.reason).toContain('权限申请')
  })
})

describe('home cards', () => {
  const links = [
    { path: '/platform/user/list', roles: ['platformAdmin'] as Array<keyof RoleIdentities> },
    { path: '/platform/tenant/tenant', roles: ['tenantAdmin', 'platformAdmin'] as Array<keyof RoleIdentities> },
    { path: '/platform/bootstrap', roles: [] as Array<keyof RoleIdentities> },
  ]

  it('offers only the cards this identity can open, plus the unrestricted ones', () => {
    expect(availableLinks(links, { projectAdmin: true }).map((link) => link.path)).toEqual(['/platform/bootstrap'])
    expect(availableLinks(links, { platformAdmin: true }).map((link) => link.path)).toEqual([
      '/platform/user/list',
      '/platform/tenant/tenant',
      '/platform/bootstrap',
    ])
  })
})
