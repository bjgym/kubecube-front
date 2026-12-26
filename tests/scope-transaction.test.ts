import { Context } from '@deepseek-ai/cordis'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { clusterApi, namespaceApi } from '@/api/cluster'
import { userApi } from '@/api/auth'
import { AuthService } from '@/shell/auth-service'
import { RouterService } from '@/shell/router'
import { ALL_NAMESPACES, ScopeService } from '@/shell/scope-service'

vi.mock('@/api/cluster', () => ({
  clusterApi: { list: vi.fn(), subnamespaces: vi.fn() },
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

describe('all-namespaces scope', () => {
  it('loads the all-namespaces sentinel from the URL without choosing a space', async () => {
    window.history.replaceState(
      null,
      '',
      `/control/deployments/list?tenant=t1&project=p1&cluster=pivot-cluster&namespace=${ALL_NAMESPACES}`,
    )

    const ctx = await createContext()
    await ctx.scope.initialize()

    expect(ctx.scope.list().allNamespaces).toBe(true)
    expect(ctx.scope.namespace).toBe('')
    expect(ctx.scope.query.namespace).toBe(ALL_NAMESPACES)
  })

  it('keeps the all-namespaces choice in the URL and can leave it', async () => {
    const ctx = await createContext()
    await ctx.scope.initialize()

    await ctx.scope.setNamespace(ALL_NAMESPACES)
    expect(ctx.scope.list().allNamespaces).toBe(true)
    expect(ctx.scope.namespace).toBe('')
    expect(ctx.router.search).toContain(`namespace=${ALL_NAMESPACES}`)

    await ctx.scope.refresh()
    expect(ctx.scope.list().allNamespaces).toBe(true)
    expect(ctx.router.search).toContain(`namespace=${ALL_NAMESPACES}`)

    await ctx.scope.setNamespace('ns-b')
    expect(ctx.scope.list().allNamespaces).toBe(false)
    expect(ctx.scope.namespace).toBe('ns-b')
    expect(ctx.router.search).toContain('namespace=ns-b')
  })
})

describe('namespace-grain workspace', () => {
  it('uses the grain-aware inventory instead of a cluster-wide namespace list', async () => {
    window.history.replaceState(null, '', '/control/deployments/list?tenant=t1&project=p1&cluster=sit-98&namespace=gym')
    vi.mocked(clusterApi.list).mockResolvedValue({
      items: [
        {
          clusterName: 'sit-98',
          isMemberCluster: true,
          status: 'normal',
          accessScope: 'namespace',
          managedNamespace: 'gym',
        },
      ],
    } as never)
    vi.mocked(clusterApi.subnamespaces).mockResolvedValue({
      items: [
        {
          namespace: 'gym',
          cluster: 'sit-98',
          unmanaged: true,
          namespaceBody: { metadata: { name: 'gym' }, status: { phase: 'Active' } },
        },
      ],
      total: 1,
    } as never)
    vi.mocked(namespaceApi.list).mockClear()

    const ctx = await createContext()
    await ctx.scope.initialize()

    expect(ctx.scope.cluster).toBe('sit-98')
    expect(ctx.scope.list().namespaces.map((item) => item.metadata.name)).toEqual(['gym'])
    expect(ctx.scope.namespace).toBe('gym')
    expect(namespaceApi.list).not.toHaveBeenCalled()
    expect(clusterApi.subnamespaces).toHaveBeenCalledWith({ cluster: 'sit-98', pageNum: 1, pageSize: 10000 })
  })

  it('does not invent a namespace for a grain when the inventory answers none', async () => {
    window.history.replaceState(null, '', '/control/deployments/list?tenant=t1&project=p1&cluster=sit-98&namespace=gym')
    vi.mocked(clusterApi.list).mockResolvedValue({
      items: [
        {
          clusterName: 'sit-98',
          isMemberCluster: true,
          status: 'normal',
          accessScope: 'namespace',
          managedNamespace: 'gym',
        },
      ],
    } as never)
    vi.mocked(clusterApi.subnamespaces).mockResolvedValue({ items: [], total: 0 } as never)
    vi.mocked(namespaceApi.list).mockClear()

    const ctx = await createContext()
    await ctx.scope.initialize()

    expect(ctx.scope.list().namespaces).toEqual([])
    expect(ctx.scope.namespace).toBe('')
    expect(namespaceApi.list).not.toHaveBeenCalled()
  })
})

describe('abnormal cluster targets', () => {
  it('does not make an abnormal cluster the active scope', async () => {
    vi.mocked(clusterApi.list).mockResolvedValue({
      items: [
        { clusterName: 'pivot-cluster', isMemberCluster: false, status: 'normal' },
        { clusterName: 'edge-qingdao', isMemberCluster: true, status: 'processing' },
      ],
    } as never)
    window.history.replaceState(null, '', '/control/deployments/list?tenant=t1&project=p1&cluster=edge-qingdao')

    const explicit = await createContext()
    await explicit.scope.initialize()

    expect(explicit.scope.list().replacement).toContain('edge-qingdao')
    expect(explicit.router.search).toContain('cluster=edge-qingdao')
    explicit.scope.acceptReplacement()
    await vi.waitFor(() => expect(explicit.router.search).toContain('cluster=pivot-cluster'))
    expect(explicit.scope.list().replacement).toBeUndefined()
    expect(explicit.scope.cluster).toBe('pivot-cluster')
    expect(explicit.scope.activeClusters.map((item) => item.clusterName)).toEqual(['pivot-cluster'])
  })
  it('keeps the requested location on namespace read failure and can retry', async () => {
    vi.mocked(namespaceApi.list).mockRejectedValueOnce(new Error('offline'))
    const ctx = await createContext()
    await ctx.scope.initialize()
    expect(ctx.scope.list().error).toContain('offline')
    expect(ctx.router.search).toContain('namespace=ns-a')
    await ctx.scope.refresh()
    expect(ctx.scope.list().error).toBeNull()
    expect(ctx.scope.namespace).toBe('ns-a')
  })
})
