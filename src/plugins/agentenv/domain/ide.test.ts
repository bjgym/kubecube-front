import { afterEach, describe, expect, it, vi } from 'vitest'
import { AgentEnvApi, ApiError } from './api'
import { isReservedRuntimePort } from './baseline'
import { availableIDEProfiles, ideDisabledReason, ideError, openIDE, workspaceUsagePercent } from './ide'
import type { EnvironmentIDE, WorkspaceCacheCleanupResult, WorkspaceUsage } from './types'

const api = new AgentEnvApi('/api/v1/agentenv')
const root = '/api/v1/agentenv/v1/environments/env-1/ide'
const origin = 'https://env-1.ide.example.test'
const running: EnvironmentIDE = {
  provider: 'vscode',
  status: 'running',
  resource_profile: 'standard',
  idle_timeout_minutes: 60,
  proxy_path: root + '/vscode/proxy/',
  same_origin_allowed: true,
  supported_providers: ['vscode'],
  workspace_layout: 'managed_v1',
  workspace_persisted: true,
  qa_locked: false,
  workspace_busy: { busy: true, run_id: 'run-1' },
}

afterEach(() => vi.restoreAllMocks())

describe('Cloud IDE lifecycle', () => {
  it('uses the runtime ID and leaves the start profile to the template', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json(running))
    const signal = new AbortController().signal
    expect(await api.getEnvironmentIDE('env-1', { signal })).toEqual(running)
    await api.startEnvironmentIDE('env-1')
    await api.stopEnvironmentIDE('env-1')
    expect(fetch).toHaveBeenNthCalledWith(1, root, expect.objectContaining({ method: 'GET', signal, credentials: 'same-origin' }))
    expect(fetch).toHaveBeenNthCalledWith(2, root + '/vscode/start', expect.objectContaining({ method: 'POST', body: '{}' }))
    expect(fetch).toHaveBeenNthCalledWith(3, root + '/vscode/stop', expect.objectContaining({ method: 'POST' }))
  })

  it('distinguishes unavailable workspaces, QA locks and permission failures from ordinary AI tasks', () => {
    expect(ideDisabledReason(running)).toBe('')
    expect(ideDisabledReason({ ...running, workspace_layout: 'ephemeral' })).toContain('临时卷')
    expect(ideDisabledReason({ ...running, workspace_layout: 'external_root' })).toContain('外部静态 PVC')
    expect(ideDisabledReason({ ...running, workspace_persisted: false })).toContain('托管工作区')
    expect(ideError(new ApiError(423, 'VERIFICATION_LOCKED', 'locked'))).toContain('QA 验证锁定中')
    expect(ideError(new ApiError(403, 'FORBIDDEN', 'forbidden'))).toContain('权限')
    expect(ideError(new ApiError(404, 'CLOUD_IDE_DISABLED', 'disabled'))).toContain('未启用')
  })

  it('reserves the agent, browser, IDE and bridge ports for runtime and IDE previews', () => {
    for (const port of [18080, 18081, 18082, 18088, 18089, 6080, 5900, 9222, 28000, 28999]) expect(isReservedRuntimePort(port)).toBe(true)
    for (const port of [5173, 27999, 29000]) expect(isReservedRuntimePort(port)).toBe(false)
  })
})

describe('Cloud IDE navigation', () => {
  it('opens the canonical workspace URL only when same-origin access is enabled', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    await openIDE(api, 'env-1', running)
    expect(open).toHaveBeenCalledWith(root + '/vscode/proxy/?folder=/workspace', '_blank', 'noopener,noreferrer')
    await expect(openIDE(api, 'env-2', running)).rejects.toThrow('访问地址无效')
    await expect(openIDE(api, 'env-1', { ...running, same_origin_allowed: false })).rejects.toThrow('访问地址无效')
    await expect(openIDE(api, 'env-1', { ...running, proxy_path: '//other.example/' })).rejects.toThrow('访问地址无效')
    expect(open).toHaveBeenCalledTimes(1)
  })

  it('requests a fresh ticket on each launch and closes the blank tab if the destination changes', async () => {
    const tab = { opener: window, location: { replace: vi.fn() }, close: vi.fn() }
    vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window)
    const auth = origin + '/_auth?ticket=single-use'
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json({ auth_url: auth }))
      .mockResolvedValueOnce(Response.json({ auth_url: 'https://other.ide.example.test/_auth?ticket=invalid' }))
    const ide = { ...running, subdomain_url: origin }
    await openIDE(api, 'env-1', ide)
    expect(fetch).toHaveBeenCalledWith(root + '/vscode/ticket', expect.objectContaining({ method: 'POST' }))
    expect(tab.opener).toBeNull()
    expect(tab.location.replace).toHaveBeenCalledWith(auth)
    await expect(openIDE(api, 'env-1', ide)).rejects.toThrow('访问地址无效')
    expect(tab.close).toHaveBeenCalledTimes(1)
    expect(tab.location.replace).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('does not issue tickets for invalid subdomains or blocked popups', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    const fetch = vi.spyOn(globalThis, 'fetch')
    for (const subdomain_url of ['http://env-1.ide.example.test', 'https://env-2.ide.example.test', origin + '/other'])
      await expect(openIDE(api, 'env-1', { ...running, subdomain_url })).rejects.toThrow('访问地址无效')
    expect(open).not.toHaveBeenCalled()
    await expect(openIDE(api, 'env-1', { ...running, subdomain_url: origin })).rejects.toThrow('拦截')
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('Cloud IDE profiles and workspace usage', () => {
  const usage: WorkspaceUsage = {
    total_bytes: 10_000,
    used_bytes: 4_000,
    available_bytes: 6_000,
    workspace_bytes: 1_000,
    mise_bytes: 2_000,
    vscode_bytes: 3_000,
    caches: [{ key: 'pip', label: 'pip 缓存', path: '/home/agent/.cache/pip', size_bytes: 500, in_use: false }],
    cleanable_bytes: 500,
  }
  const cleanup: WorkspaceCacheCleanupResult = {
    freed_bytes: 500,
    cleaned_keys: ['pip'],
    skipped_keys: [],
    usage,
  }

  it('sends an explicit resource profile, fetches usage and confirms cleanup', async () => {
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json(running))
      .mockResolvedValueOnce(Response.json(usage))
      .mockResolvedValueOnce(Response.json(cleanup))
    await api.startEnvironmentIDE('env-1', 'light')
    await api.getWorkspaceUsage('env-1')
    await api.cleanupWorkspaceCache('env-1', ['pip'])
    expect(fetch).toHaveBeenNthCalledWith(
      1,
      root + '/vscode/start',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ profile: 'light' }) }),
    )
    expect(fetch).toHaveBeenNthCalledWith(
      2,
      '/api/v1/agentenv/v1/environments/env-1/workspace/usage',
      expect.objectContaining({ method: 'GET' }),
    )
    expect(fetch).toHaveBeenNthCalledWith(
      3,
      '/api/v1/agentenv/v1/environments/env-1/workspace/cleanup-cache',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ confirm: true, keys: ['pip'] }) }),
    )
  })

  it('uses fallback resource profiles and clean error copy', () => {
    expect(availableIDEProfiles(running).map((profile) => profile.name)).toEqual(['light', 'standard', 'enhanced'])
    expect(availableIDEProfiles(running).map((profile) => profile.label)).toEqual([
      '轻量 (1C / 1.5Gi)',
      '标准 (2C / 3Gi)',
      '增强 (3C / 4Gi)',
    ])
    expect(availableIDEProfiles({ ...running, available_profiles: [{ name: 'light', label: 'Custom' }] })).toEqual([
      { name: 'light', label: 'Custom' },
    ])
    expect(workspaceUsagePercent(usage)).toBe(60)
    expect(workspaceUsagePercent({ total_bytes: 0, available_bytes: 0 })).toBe(0)
    expect(ideError(new ApiError(409, 'WORKSPACE_BUSY', 'busy'))).toContain('任务')
  })
})
