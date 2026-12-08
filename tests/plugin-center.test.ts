import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PluginCenterService, PluginCenterUnavailableError } from '@/shell/plugin-center'

function service(): PluginCenterService {
  return new PluginCenterService(new Context())
}

function respond(body: string, contentType: string, status = 200): Response {
  return new Response(body, { status, headers: { 'content-type': contentType } })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('PluginCenterService', () => {
  it('treats the SPA index.html fallback as an unavailable plugin center', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(respond('<!doctype html><html></html>', 'text/html')))

    await expect(service().list()).rejects.toBeInstanceOf(PluginCenterUnavailableError)
  })

  it('treats a failed connection as an unavailable plugin center', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))

    await expect(service().list()).rejects.toBeInstanceOf(PluginCenterUnavailableError)
  })

  it('returns the plugins listed by a JSON plugin center', async () => {
    const plugins = [{ name: 'hello-kubecube', filename: 'hello-kubecube.js', size: 1024, uploadedAt: '2026-12-08T00:00:00.000Z' }]
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(respond(JSON.stringify({ plugins }), 'application/json')))

    await expect(service().list()).resolves.toEqual(plugins)
  })

  it('reports a non-JSON upload response instead of a JSON syntax error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(respond('<!doctype html><html></html>', 'text/html')))

    await expect(service().upload(new File([''], 'plugin.js'))).rejects.toBeInstanceOf(PluginCenterUnavailableError)
  })
})
