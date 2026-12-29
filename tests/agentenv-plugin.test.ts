import { Context } from '@deepseek-ai/cordis'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { authApi } from '@/api/auth'
import { agentPlugin } from '@/plugins/agent'
import { agentenvPlugin } from '@/plugins/agentenv'
import { BASELINE_PATH, BASELINE_PROJECTS_PATH, BASELINE_RELEASES_PATH, baselinePlugin } from '@/plugins/baseline'
import { AuthService } from '@/shell/auth-service'
import { FeatureService } from '@/shell/feature-service'
import { PluginManagerService } from '@/shell/plugin-manager'
import { PolicyService } from '@/shell/policy-service'
import { RouterService } from '@/shell/router'
import { ScopeService } from '@/shell/scope-service'
import { ThemeService } from '@/shell/theme-service'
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
  await ctx.plugin(class extends ThemeService {})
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
      { name: 'kubecube-baseline', label: '应用交付', plugin: baselinePlugin, core: false, feature: 'agentenv' },
      { name: 'kubecube-agentenv', label: '智能体环境', plugin: agentenvPlugin, core: false, feature: 'agentenv' },
    ])
    await ctx.plugins.mountAll()

    const runtimePath = '/control/agentenv/environments'
    const legacyPath = '/control/agentenv/ai-environments'
    const query = '?tenant=team&project=project-a&cluster=cluster-a&namespace=team-a&envId=runtime-1'
    expect(ctx.ui.list('nav.menu')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'ctrl-baseline' }),
        expect.objectContaining({ id: 'ctrl-agentenv' }),
        expect.objectContaining({ id: 'ctrl-agentenv-environments', parentId: 'ctrl-agentenv', path: runtimePath }),
      ]),
    )
    expect(ctx.ui.list('nav.menu').some((entry) => entry.path === legacyPath)).toBe(false)
    expect(ctx.router.redirectTarget(BASELINE_PATH)).toBe(BASELINE_PROJECTS_PATH)
    expect(ctx.router.resolve(BASELINE_PROJECTS_PATH)).not.toBeNull()
    expect(ctx.router.resolve(runtimePath)).not.toBeNull()
    expect(ctx.router.resolve(legacyPath)).toBeNull()
    expect(ctx.router.redirectTarget(legacyPath + query)).toBe(runtimePath + query)

    await ctx.plugins.deactivate('kubecube-agentenv')
    expect(ctx.ui.list('nav.menu').some((entry) => entry.id === 'ctrl-agentenv')).toBe(false)
    expect(ctx.ui.list('nav.menu').some((entry) => entry.path === runtimePath)).toBe(false)
    expect(ctx.ui.list('nav.menu').some((entry) => entry.id === 'ctrl-baseline')).toBe(true)
    expect(ctx.router.resolve(runtimePath)).toBeNull()
    expect(ctx.router.redirectTarget(legacyPath + query)).toBeNull()
    expect(ctx.router.resolve(BASELINE_PROJECTS_PATH)).not.toBeNull()

    await ctx.plugins.activate('kubecube-agentenv')
    expect(ctx.ui.list('nav.menu').some((entry) => entry.id === 'ctrl-agentenv')).toBe(true)
    expect(ctx.ui.list('nav.menu').filter((entry) => entry.path === runtimePath)).toHaveLength(1)
    expect(ctx.ui.list('nav.menu').some((entry) => entry.path === legacyPath)).toBe(false)
    expect(ctx.ui.list('nav.menu').some((entry) => entry.id === 'ctrl-baseline')).toBe(true)
    expect(ctx.router.resolve(runtimePath)).not.toBeNull()
    expect(ctx.router.redirectTarget(legacyPath + query)).toBe(runtimePath + query)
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
    expect(ctx.policy.policyForPath('/control/agentenv/llm')).toEqual({ feature: 'agentenv' })
  })

  it('places the agent surfaces under the workspace rail areas', async () => {
    const ctx = await createContext()
    await ctx.features.initialize()
    ctx.plugins.declare([
      { name: 'kubecube-baseline', label: '应用交付', plugin: baselinePlugin, core: false, feature: 'agentenv' },
      { name: 'kubecube-agentenv', label: '智能体环境', plugin: agentenvPlugin, core: false, feature: 'agentenv' },
      { name: 'kubecube-agent', label: '智能体申请中心', plugin: agentPlugin, core: false, feature: 'mcp' },
    ])
    await ctx.plugins.mountAll()

    const menu = ctx.ui.list('nav.menu')
    for (const id of ['ctrl-baseline', 'ctrl-agentenv', 'ctrl-agent']) {
      expect(menu.find((entry) => entry.id === id)?.area, `${id} menu area`).toBe('workspace')
    }
    for (const id of ['ctrl-baseline-projects', 'ctrl-agentenv-environments']) {
      expect(menu.find((entry) => entry.id === id)?.area, `${id} menu area`).toBe('workspace')
    }
    expect(menu.find((entry) => entry.id === 'ctrl-agentenv-llm')).toMatchObject({
      parentId: 'ctrl-agentenv',
      label: 'LLM配置',
      path: '/control/agentenv/llm',
      area: 'workspace',
    })
    for (const [id, label, path] of [
      ['ctrl-agent-sessions', '会话管理', '/control/agent/sessions'],
      ['ctrl-agent-groups', '资源组', '/control/agent/resource-groups'],
      ['ctrl-agent-approvals', '审批', '/control/agent/approvals'],
      ['ctrl-agent-policies', '策略', '/control/agent/policies'],
    ]) {
      expect(menu.find((entry) => entry.id === id)).toMatchObject({
        parentId: 'ctrl-agent',
        label,
        path,
        area: 'workspace',
      })
    }
    expect(ctx.policy.policyForPath('/control/agent/policies')).toEqual({ feature: 'mcp', requiresManager: true })

    expect(menu.find((entry) => entry.id === 'ctrl-baseline-releases')).toMatchObject({
      parentId: 'ctrl-baseline',
      label: '版本与发布',
      path: BASELINE_RELEASES_PATH,
    })
    expect(ctx.policy.policyForPath(BASELINE_RELEASES_PATH)).toMatchObject({ feature: 'agentenv' })
    const pages = ctx.ui.list('page')
    for (const item of menu.filter((entry) => entry.parentId === 'ctrl-agentenv')) {
      expect(pages.find((page) => page.path === item.path)).toMatchObject({
        area: 'workspace',
        showScope: item.id !== 'ctrl-agentenv-tool-source',
        policy: { feature: 'agentenv' },
      })
    }
    for (const path of [
      BASELINE_PROJECTS_PATH,
      BASELINE_RELEASES_PATH,
      '/control/agent',
      '/control/agent/sessions',
      '/control/agent/resource-groups',
      '/control/agent/approvals',
      '/control/agent/policies',
      '/control/agent/resource-groups/:namespace/:name',
    ]) {
      const page = pages.find((entry) => entry.path === path)
      expect(page?.area, `${path} page area`).toBe('workspace')
    }
  })
})
