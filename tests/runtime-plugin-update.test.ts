// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { PluginManagerService } from '@/shell/plugin-manager'
import { RuntimePluginService } from '@/shell/runtime-plugins'

afterEach(() => {
  localStorage.clear()
  vi.restoreAllMocks()
})
it('keeps the previous plugin available if an update cannot be loaded, validated or activated', async () => {
  const ctx = new Context()
  const plugins = new PluginManagerService(ctx)
  const apply = vi.fn()
  const loader = vi.fn(async () => ({ name: 'sample', apply }))
  const runtime = new RuntimePluginService(ctx, loader)
  const saved = await runtime.install('/plugin.js')
  expect(plugins.isActive('sample')).toBe(true)
  loader.mockRejectedValueOnce(new Error('offline'))
  await expect(runtime.install('/plugin.js')).rejects.toThrow('offline')
  loader.mockResolvedValueOnce({ name: 'other', apply: vi.fn() })
  await expect(runtime.install('/plugin.js')).rejects.toThrow('名称不匹配')
  expect(plugins.isActive('sample')).toBe(true)
  expect(apply).toHaveBeenCalledTimes(1)
  vi.spyOn(plugins, 'activate').mockRejectedValueOnce(new Error('failed update'))
  await expect(runtime.install('/plugin.js')).rejects.toThrow('failed update')
  expect(plugins.isActive('sample')).toBe(true)
  expect(runtime.list()).toEqual([saved])
  expect(apply).toHaveBeenCalledTimes(2)
  const updated = vi.fn()
  loader.mockResolvedValueOnce({ name: 'sample', apply: updated })
  await runtime.install('/plugin.js')
  expect(updated).toHaveBeenCalledOnce()
  expect(runtime.list()).toHaveLength(1)
  await runtime.uninstall('sample')
  expect(plugins.has('sample')).toBe(false)
  expect(runtime.list()).toEqual([])
})

it.each([false, true])('keeps a conflicting built-in intact during restore and removal (active %s)', async (active) => {
  localStorage.setItem(
    'kubecube-cordis.runtime-plugins',
    JSON.stringify([{ name: 'sample', label: 'old', url: '/old.js', installedAt: 10 }]),
  )
  const ctx = new Context()
  const plugins = new PluginManagerService(ctx)
  plugins.declare([{ name: 'sample', label: 'built-in', plugin: { name: 'sample', apply: vi.fn() } }])
  if (active) await plugins.activate('sample')
  const loader = vi.fn()
  const runtime = new RuntimePluginService(ctx, loader)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  await runtime.restoreAll()
  expect(loader).not.toHaveBeenCalled()
  expect(runtime.list()[0]?.error).toContain('同名')
  await runtime.uninstall('sample')
  expect(plugins.has('sample')).toBe(true)
  expect(plugins.isActive('sample')).toBe(active)
  expect(runtime.list()).toHaveLength(0)
})
