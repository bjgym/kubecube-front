import { Context } from '@deepseek-ai/cordis'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { authApi } from '@/api/auth'
import { agentPlugin } from '@/plugins/agent'
import { agentenvPlugin } from '@/plugins/agentenv'
import { BASELINE_PATH, BASELINE_PROJECTS_PATH, baselinePlugin } from '@/plugins/baseline'
import { AuthService } from '@/shell/auth-service'
import { FeatureService } from '@/shell/feature-service'
import { PluginManagerService } from '@/shell/plugin-manager'
import { PolicyService } from '@/shell/policy-service'
import { RouterService } from '@/shell/router'
import { ScopeService } from '@/shell/scope-service'
import { UiService } from '@/shell/ui-service'

vi.mock('@/api/auth', async () => {
  const actual = await vi.importActual<typeof import('@/api/auth')>('@/api/auth')
  return {
    ...actual,
    authApi: {
      ...actual.authApi,
      features: vi.fn(),
    },
  }
})

async function createContext() {
  const ctx = new Context()
  await ctx.plugin(class extends RouterService {})
  await ctx.plugin(class extends PolicyService {})
  await ctx.plugin(class extends UiService {})
  await ctx.plugin(class extends AuthService {})
  await ctx.plugin(class extends FeatureService {})
  await ctx.plugin(class extends ScopeService {})
  await ctx.plugin(class extends PluginManagerService {})
  return ctx
}

describe('agent environment plugins', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.mocked(authApi.features).mockReset()
    vi.mocked(authApi.features).mockResolvedValue({ agentenv: 'enabled', mcp: 'enabled' })
  })

  it('keeps baseline registered when agentenv is deactivated and reactivated', async () => {
    const ctx = await createContext()
    await ctx.features.initialize()
    ctx.plugins.declare([
      { name: 'kubecube-baseline', label: '基准环境', plugin: baselinePlugin, core: false, feature: 'agentenv' },
      { name: 'kubecube-agentenv', label: '智能体环境', plugin: agentenvPlugin, core: false, feature: 'agentenv' },
    ])
    await ctx.plugins.mountAll()

    expect(ctx.ui.list('nav.menu')).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'ctrl-baseline' }), expect.objectContaining({ id: 'ctrl-agentenv' })]),
    )
    expect(ctx.router.redirectTarget(BASELINE_PATH)).toBe(BASELINE_PROJECTS_PATH)
    expect(ctx.router.resolve(BASELINE_PROJECTS_PATH)).not.toBeNull()

    await ctx.plugins.deactivate('kubecube-agentenv')
    expect(ctx.ui.list('nav.menu').some((entry) => entry.id === 'ctrl-agentenv')).toBe(false)
    expect(ctx.ui.list('nav.menu').some((entry) => entry.id === 'ctrl-baseline')).toBe(true)
    expect(ctx.router.resolve('/control/agentenv/environments')).toBeNull()
    expect(ctx.router.resolve(BASELINE_PROJECTS_PATH)).not.toBeNull()

    await ctx.plugins.activate('kubecube-agentenv')
    expect(ctx.ui.list('nav.menu').some((entry) => entry.id === 'ctrl-agentenv')).toBe(true)
    expect(ctx.ui.list('nav.menu').some((entry) => entry.id === 'ctrl-baseline')).toBe(true)
    expect(ctx.router.resolve('/control/agentenv/environments')).not.toBeNull()
    expect(JSON.parse(localStorage.getItem('kubecube-cordis.disabled-plugins') ?? '[]')).toEqual([])
  })

  it('matches the most specific policy prefix instead of a later sibling plugin', async () => {
    const ctx = await createContext()
    await ctx.features.initialize()
    ctx.plugins.declare([
      { name: 'kubecube-agentenv', label: '智能体环境', plugin: agentenvPlugin, core: false, feature: 'agentenv' },
      { name: 'kubecube-agent', label: '智能体申请中心', plugin: agentPlugin, core: false, feature: 'mcp' },
    ])
    await ctx.plugins.mountAll()

    expect(ctx.policy.policyForPath('/control/agentenv/environments')).toEqual({ feature: 'agentenv' })
    expect(ctx.policy.canAccessPath('/control/agentenv/environments')).toBe(true)
  })
})
