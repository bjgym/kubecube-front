import { Context } from '@deepseek-ai/cordis'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { authApi } from '@/api/auth'
import { AuthService } from '@/shell/auth-service'
import { FeatureService } from '@/shell/feature-service'
import { PolicyService } from '@/shell/policy-service'
import { RouterService } from '@/shell/router'
import { ScopeService } from '@/shell/scope-service'
import { UiService } from '@/shell/ui-service'
import { PluginManagerService } from '@/shell/plugin-manager'
import { ThemeService } from '@/shell/theme-service'
import { I18nService } from '@/shell/i18n/i18n-service.ts'
import { HttpService } from '@/shell/http-service'
import { MANIFEST } from '@/main'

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
  await ctx.plugin(class extends PluginManagerService {})
  await ctx.plugin(class extends HttpService {})
  await ctx.plugin(class extends ThemeService {})
  await ctx.plugin(class extends I18nService {})
  return ctx
}

describe('menu and route consistency', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.mocked(authApi.features).mockReset()
    vi.mocked(authApi.features).mockResolvedValue({
      monitoring: 'enabled',
      logseer: 'enabled',
      audit: 'enabled',
      mcp: 'enabled',
      netmgmt: 'enabled',
      agentenv: 'enabled',
    })
  })

  it('resolves every path the navigation offers', async () => {
    const ctx = await createContext()
    await ctx.features.initialize()
    ctx.plugins.declare(MANIFEST)
    await ctx.plugins.mountAll()

    const menuPaths = ctx.ui
      .list('nav.menu')
      .map((entry) => entry.path)
      .filter((path): path is string => Boolean(path))
    // A menu is a promise that a page is there. Parameterised pages are
    // registered by pattern, so a literal menu path is resolved exactly the
    // way a click is.
    const missing = menuPaths.filter((path) => ctx.router.resolve(path) === null)
    expect(menuPaths.length).toBeGreaterThan(20)
    expect(missing).toEqual([])
  })

  it('gives every registered page a label', async () => {
    const ctx = await createContext()
    await ctx.features.initialize()
    ctx.plugins.declare(MANIFEST)
    await ctx.plugins.mountAll()
    // The tab title is derived from this label; a page without one leaves the
    // browser tab on the product name while the operator is somewhere else.
    const pages = ctx.ui.list('page')
    expect(pages.filter((entry) => !entry.label)).toEqual([])
  })
})
