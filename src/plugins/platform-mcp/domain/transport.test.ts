import { afterEach, describe, expect, it, vi } from 'vitest'
import { createPlatformMcpTransport } from './transport'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('platform MCP transport', () => {
  it('uses the same-origin cookie and adds no Authorization header', async () => {
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    )
    vi.stubGlobal('fetch', fetchMock)
    const transport = createPlatformMcpTransport()

    await transport({
      url: '/mcp/platform',
      method: 'POST',
      data: { jsonrpc: '2.0', id: 1, method: 'initialize' },
      headers: { 'X-KubeCube-Page-Context': '{}' },
    })

    const init = fetchMock.mock.calls[0][1] as RequestInit
    const headers = init.headers as Record<string, string>
    expect(init.credentials).toBe('same-origin')
    expect(headers.Authorization).toBeUndefined()
    expect(headers['X-KubeCube-Page-Context']).toBe('{}')
  })

  it('reports a 401 once so the shell can drop a dead session', async () => {
    const onUnauthorized = vi.fn()
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('denied', { status: 401 })),
    )
    const transport = createPlatformMcpTransport({ onUnauthorized })

    await expect(transport({ url: '/api/v1/cube/platformmcp/grants' })).rejects.toThrow('登录状态已失效')
    expect(onUnauthorized).toHaveBeenCalledTimes(1)
  })
})
