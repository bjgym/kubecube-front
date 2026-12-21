import { Context } from '@deepseek-ai/cordis'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { authApi } from '@/api/auth'
import { agentPlugin } from '@/plugins/agent'
import { crdPlugin } from '@/plugins/crd'
import { monitoringPlugin } from '@/plugins/monitoring'
import { openapiPlugin } from '@/plugins/openapi'
import { platformClusterPlugin } from '@/plugins/platform-cluster'
import { platformOrgPlugin } from '@/plugins/platform-org'
import { workloadsPlugin } from '@/plugins/workloads'
import { ActionsService } from '@/shell/actions-service'
import { AuthService } from '@/shell/auth-service'
import { FeatureService } from '@/shell/feature-service'
import { PolicyService } from '@/shell/policy-service'
import { RouterService } from '@/shell/router'
import { ScopeService } from '@/shell/scope-service'
import { ThemeService } from '@/shell/theme-service'
import { UiService } from '@/shell/ui-service'

vi.mock('@/api/auth', async () => {
  const actual = await vi.importActual<typeof import('@/api/auth')>('@/api/auth')
  return { ...actual, authApi: { ...actual.authApi, features: vi.fn() } }
})

async function createContext() {
  const ctx = new Context()
  await ctx.plugin(class extends RouterService {})
  await ctx.plugin(class extends PolicyService {})
  await ctx.plugin(class extends UiService {})
  await ctx.plugin(class extends AuthService {})
  await ctx.plugin(class extends FeatureService {})
  await ctx.plugin(class extends ScopeService {})
  await ctx.plugin(class extends ThemeService {})
  await ctx.plugin(class extends ActionsService {})
  return ctx
}

describe('legacy deep links', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.mocked(authApi.features).mockReset()
    vi.mocked(authApi.features).mockResolvedValue({ mcp: 'enabled', netmgmt: 'enabled', agentenv: 'enabled' })
  })

  it('sends a bare /control to the dashboard, but not /control/dashboard itself', async () => {
    const ctx = await createContext()
    await ctx.features.initialize()
    await ctx.plugin(monitoringPlugin)
    await ctx.plugin(workloadsPlugin)
    await ctx.plugin(openapiPlugin)

    expect(ctx.router.redirectTarget('/control')).toBe('/control/dashboard')
    expect(ctx.router.redirectTarget('/control/dashboard')).toBeNull()
    // A workload with no tab still lands on its info tab, which is the one
    // registered page the old console linked to.
    expect(ctx.router.redirectTarget('/control/deployments/shop-web')).toBe('/control/deployments/shop-web/info')
    // /metauser was the old account area.
    expect(ctx.router.redirectTarget('/metauser')).toBe('/settings/openapi')
  })

  it('keeps every old agent sub-page reachable at its sidebar surface', async () => {
    const ctx = await createContext()
    await ctx.features.initialize()
    await ctx.plugin(monitoringPlugin)
    await ctx.plugin(agentPlugin)
    await ctx.plugin(openapiPlugin)

    const legacy = [
      ['/control/agent/sessions', '/control/agent/resource-groups'],
      ['/control/agent/permissions', '/control/agent/resource-groups'],
      ['/control/agent/change-requests', '/control/agent/approvals?approval=change'],
      ['/control/agent/requests', '/control/agent/approvals?approval=permission'],
    ]
    for (const [path, target] of legacy) {
      expect(ctx.router.redirectTarget(path)).toBe(target)
    }
    // A bookmarked old tab path carries its workspace query onto the new URL.
    expect(ctx.router.redirectTarget('/control/agent/sessions?tenant=digital-retail&cluster=pivot-cluster')).toBe(
      '/control/agent/resource-groups?tenant=digital-retail&cluster=pivot-cluster',
    )
    // The resource group list is a page again rather than a legacy redirect.
    expect(ctx.router.redirectTarget('/control/agent/resource-groups')).toBeNull()
    expect(ctx.router.resolve('/control/agent/resource-groups')).not.toBeNull()
    // A group is an object with its own page again, so this path is served
    // rather than redirected: it resolves to the detail route.
    expect(ctx.router.redirectTarget('/control/agent/resource-groups/online-shop/shop-web')).toBeNull()
    expect(ctx.router.resolve('/control/agent/resource-groups/online-shop/shop-web')?.params).toEqual({
      namespace: 'online-shop',
      name: 'shop-web',
    })
  })

  it('keeps the old node and component-monitor deep links reachable', async () => {
    const ctx = await createContext()
    await ctx.features.initialize()
    await ctx.plugin(monitoringPlugin)
    await ctx.plugin(platformClusterPlugin)

    expect(ctx.router.redirectTarget('/platform/cluster/prod/worker-1/info')).toBe('/platform/cluster/prod/node/worker-1')
    expect(ctx.router.redirectTarget('/platform/cluster/prod/worker-1/pod')).toBe('/platform/cluster/prod/node/worker-1')
    expect(ctx.router.redirectTarget('/platform/monitor/node-overview')).toBe('/platform/monitor/list')
  })

  it('does not loop when a legacy path is redirected twice', async () => {
    const ctx = await createContext()
    await ctx.features.initialize()
    await ctx.plugin(monitoringPlugin)
    await ctx.plugin(workloadsPlugin)
    await ctx.plugin(agentPlugin)

    // /control/agent/requests -> /control/agent/approvals is a registered page,
    // so the redirect chain must stop there instead of bouncing.
    const target = ctx.router.redirectTarget('/control/agent/requests')
    expect(target).toBe('/control/agent/approvals?approval=permission')
    expect(ctx.router.redirectTarget(target!)).toBeNull()

    // A bare workload path first hits the tab redirect, then resolves.
    const workloadTarget = ctx.router.redirectTarget('/control/services')
    expect(workloadTarget).toBe('/control/services/list')
    expect(ctx.router.redirectTarget(workloadTarget!)).toBeNull()
  })

  it('does not redirect a path that is already registered', async () => {
    const ctx = await createContext()
    await ctx.features.initialize()
    await ctx.plugin(monitoringPlugin)
    await ctx.plugin(platformOrgPlugin)
    await ctx.plugin(crdPlugin)

    expect(ctx.router.redirectTarget('/platform/user/list')).toBeNull()
    expect(ctx.router.redirectTarget('/control/crd/Cluster')).toBeNull()
    expect(ctx.router.redirectTarget('/platform/cluster/list')).toBeNull()
  })
})
