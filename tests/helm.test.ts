import { Context } from '@deepseek-ai/cordis'
import { describe, it, expect, vi, afterEach } from 'vitest'
import * as http from '@/api/http'
import { helmApi, type Release } from '@/api/helm'
import { helmPlugin } from '@/plugins/helm'
import { paths } from '@/plugins/helm/routes'
import { chartKey, cleanValues, initialValues, parseValues, yaml } from '@/plugins/helm/model'
import { AuthService } from '@/shell/auth-service'
import { FeatureService } from '@/shell/feature-service'
import { PluginManagerService } from '@/shell/plugin-manager'
import { PolicyService } from '@/shell/policy-service'
import { RouterService } from '@/shell/router'
import { ScopeService } from '@/shell/scope-service'
import { ThemeService } from '@/shell/theme-service'
import { UiService } from '@/shell/ui-service'

const scope = { tenant: 'tenant-a', project: 'platform', cluster: 'prod-cluster', namespace: 'apps' }
const release: Release = {
  name: 'checkout',
  namespace: 'apps',
  status: 'deployed',
  uid: 'uid-2',
  owner: 'workspace',
  revision: 2,
  chart: 'checkout',
  version: '1.0.0',
  appVersion: '1.0',
  updated: '2026-01-02T00:00:00Z',
}
const source = {
  repo: 'retail',
  path: 'charts/checkout',
  version: '1.0.0',
  refType: 'branch' as const,
  ref: 'main',
  commit: '1'.repeat(40),
  digest: 'sha256:' + '2'.repeat(64),
  valuesFile: 'values-qa.yaml',
}

describe('Helm console', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })
  it('owns two menu groups and keeps platform grants out of the workspace', async () => {
    const ctx = new Context()
    await ctx.plugin(class extends RouterService {})
    await ctx.plugin(class extends PolicyService {})
    await ctx.plugin(class extends UiService {})
    await ctx.plugin(class extends AuthService {})
    await ctx.plugin(class extends FeatureService {})
    await ctx.plugin(class extends ScopeService {})
    await ctx.plugin(class extends ThemeService {})
    await ctx.plugin(class extends PluginManagerService {})
    ctx.plugins.declare([{ name: 'kubecube-helm', label: 'Helm 管理', plugin: helmPlugin, core: false }])
    await ctx.plugins.mountAll()
    const menu = ctx.ui.list('nav.menu')
    expect(menu.filter((x) => x.parentId === 'workspace-helm').map((x) => x.path)).toEqual([paths.releases, paths.charts, paths.changes])
    expect(menu.filter((x) => x.parentId === 'platform-helm').map((x) => x.path)).toEqual([paths.repositories, paths.policy])
    for (const path of Object.values(paths)) {
      const workspace = path.startsWith('/control/')
      expect(ctx.ui.list('page').find((x) => x.path === path)).toMatchObject({
        area: workspace ? 'workspace' : 'platform',
        showScope: workspace,
      })
      expect(ctx.policy.canAccessPath(path)).toBe(workspace)
    }
    expect(ctx.router.redirectTarget('/control/helm')).toEqual(paths.releases)
    await ctx.plugins.deactivate('kubecube-helm')
    expect(ctx.ui.list('nav.menu').filter((x) => x.id.includes('helm'))).toHaveLength(0)
    expect(ctx.router.redirectTarget('/control/helm')).toBeNull()
  })
  it('compares pinned Git artifacts even at a constant chart version', () => {
    expect(chartKey(source)).not.toEqual(chartKey({ ...source, commit: '3'.repeat(40) }))
    expect(chartKey(source)).not.toEqual(chartKey({ ...source, digest: 'sha256:' + '4'.repeat(64) }))
    expect(chartKey(source)).not.toEqual(chartKey({ ...source, valuesFile: 'values-prod.yaml' }))
    expect(chartKey({ repo: 'charts', path: '' })).toEqual(chartKey({ repo: 'charts' }))
  })
  it('keeps only manual overrides when upgrading a chart with a values file', () => {
    const old = {
      ...release,
      defaults: { replicas: 1, image: { tag: '0.1.0' } },
      sourceValues: { replicas: 2, image: { tag: '1.0.0', name: 'qa' }, enabled: false },
      values: { replicas: 3, image: { tag: '1.0.0', name: 'local' }, enabled: false, auth: { token: '***REDACTED***' } },
    }
    const next = { replicas: 4, image: { tag: '1.1.0', name: 'stable' }, enabled: true }
    const merged = initialValues({
      scope,
      name: release.name,
      release: old,
      action: 'upgrade',
      resolved: { selection: source, values: next },
    })
    expect(merged).toMatchObject({ replicas: 3, image: { tag: '1.1.0', name: 'local' }, enabled: true })
    expect(next.image.name).toBe('stable')
    expect(yaml(merged)).not.toContain('***REDACTED***')
  })
  it('drops redacted arrays as a whole and handles scalar types in a YAML roundtrip', () => {
    const input = {
      env: [{ token: '***REDACTED***', name: 'private' }],
      flags: [false, true],
      tls: { key: '***REDACTED***', enabled: false },
      tag: '1.0',
      replicas: 0,
    }
    const sanitized = cleanValues(input)
    expect(sanitized).toEqual({ flags: [false, true], tls: { enabled: false }, tag: '1.0', replicas: 0 })
    expect(parseValues(yaml(sanitized))).toEqual(sanitized)
  })
  it.each(['- a', 'true', 'key: 1\nkey: 2', 'duplicate: &foo 1\ncopy: *foo', '__proto__: 1', 'nested: [{constructor: 1}]'])(
    'rejects invalid Values %s',
    (raw) => expect(() => parseValues(raw)).toThrow(),
  )
  it('passes scope, release identity, source pin and plan digest on their own endpoints', async () => {
    const request = vi.spyOn(http, 'request').mockResolvedValue({})
    await helmApi.ownership(scope, release, true)
    expect(request).toHaveBeenLastCalledWith(
      expect.objectContaining({
        url: '/api/v1/cube/helm/releases/checkout/ownership',
        method: 'POST',
        params: scope,
        data: { manage: true, uid: release.uid, revision: release.revision },
      }),
    )
    await helmApi.preview(scope, { name: 'checkout', action: 'upgrade', revision: 2, uid: release.uid, source })
    expect(request).toHaveBeenLastCalledWith(
      expect.objectContaining({
        url: '/api/v1/cube/helm/preview',
        params: scope,
        data: { name: 'checkout', action: 'upgrade', revision: 2, uid: release.uid, source },
      }),
    )
    await helmApi.decide(scope, 'abc', 'submit', { digest: 'abcdef' })
    expect(request).toHaveBeenLastCalledWith(
      expect.objectContaining({ url: '/api/v1/cube/helm/changes/abc/submit', params: scope, data: { digest: 'abcdef' } }),
    )
    await helmApi.save({ name: 'retail', url: 'https://charts.example.org', enabled: true, type: 'https' })
    expect(request).toHaveBeenLastCalledWith(
      expect.objectContaining({ url: '/api/v1/cube/helm/admin/repositories/retail', method: 'PUT', params: undefined }),
    )
  })
})
