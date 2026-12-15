import { Context } from '@deepseek-ai/cordis'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { clusterApi, namespaceApi } from '@/api/cluster'
import { userApi } from '@/api/auth'
import { AuthService } from '@/shell/auth-service'
import { RouterService } from '@/shell/router'
import { ScopeService } from '@/shell/scope-service'

vi.mock('@/api/cluster', () => ({
  clusterApi: { list: vi.fn() },
  namespaceApi: { list: vi.fn() },
}))

vi.mock('@/api/auth', async () => {
  const actual = await vi.importActual<typeof import('@/api/auth')>('@/api/auth')
  return {
    ...actual,
    userApi: {
      ...actual.userApi,
      tenants: vi.fn(),
      projects: vi.fn(),
      permissions: vi.fn(),
    },
  }
})

function resource(name: string) {
  return { apiVersion: 'v1', kind: 'Tenant', metadata: { name } }
}

async function createContext() {
  const ctx = new Context()
  await ctx.plugin(class extends RouterService {})
  await ctx.plugin(class extends AuthService {})
  await ctx.plugin(class extends ScopeService {})
  return ctx
}

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('user', JSON.stringify({ AccountId: 'admin', AccountDisplayName: 'admin' }))
  window.history.replaceState(null, '', '/control/deployments/list?tenant=t1&project=p1&cluster=pivot-cluster&namespace=ns-a')
  vi.mocked(clusterApi.list).mockResolvedValue({
    items: [{ clusterName: 'pivot-cluster', status: 'normal' }],
  } as never)
  vi.mocked(namespaceApi.list).mockResolvedValue({
    items: [{ metadata: { name: 'ns-a', labels: {} } }, { metadata: { name: 'ns-b', labels: {} } }],
  } as never)
  vi.mocked(userApi.tenants).mockResolvedValue({ items: [resource('t1'), resource('t2')] } as never)
  vi.mocked(userApi.projects).mockImplementation(
    async (_user, tenant) =>
      ({
        items: [resource(tenant === 't2' ? 'p2' : 'p1')],
      }) as never,
  )
  vi.mocked(userApi.permissions).mockResolvedValue({} as never)
})

describe('scope changes and leave guards', () => {
  it('leaves the scope and the URL alone when a leave guard refuses', async () => {
    const ctx = await createContext()
    await ctx.scope.initialize()
    expect(ctx.scope.tenant).toBe('t1')

    let guardCalls = 0
    ctx.router.registerLeaveGuard('editor', () => {
      guardCalls += 1
      return false
    })

    await ctx.scope.setTenant('t2')

    expect(guardCalls).toBe(1)
    expect(ctx.scope.tenant).toBe('t1')
    expect(ctx.router.path).toBe('/control/deployments/list')
    expect(ctx.router.search).toContain('tenant=t1')
  })

  it('asks the guard before it writes the new scope', async () => {
    const ctx = await createContext()
    await ctx.scope.initialize()
    const tenantWhenAsked: string[] = []
    ctx.router.registerLeaveGuard('editor', async () => {
      tenantWhenAsked.push(ctx.scope.tenant)
      return true
    })

    await ctx.scope.setTenant('t2')

    expect(tenantWhenAsked).toEqual(['t1'])
    expect(ctx.scope.tenant).toBe('t2')
    expect(ctx.scope.project).toBe('p2')
    expect(ctx.router.path).toBe('/namespace')
    expect(ctx.router.search).toContain('tenant=t2')
  })

  it('keeps a refused change from blocking a later accepted one', async () => {
    const ctx = await createContext()
    await ctx.scope.initialize()
    let allow = false
    ctx.router.registerLeaveGuard('editor', () => allow)

    await ctx.scope.setNamespace('ns-b')
    expect(ctx.scope.namespace).toBe('ns-a')
    expect(ctx.router.search).toContain('namespace=ns-a')

    allow = true
    await ctx.scope.setNamespace('ns-b')
    expect(ctx.scope.namespace).toBe('ns-b')
    expect(ctx.router.path).toBe('/control/deployments/list')
    expect(ctx.router.search).toContain('namespace=ns-b')
  })
})
