import { afterEach, describe, expect, it, vi } from 'vitest'
import { AgentEnvApi } from './api'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('AgentEnvApi', () => {
  it('covers runtime defaults, tool source, chunked upload and environment toolchain endpoints', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.endsWith('/v1/tool-source/uploads/up%2F1') && init?.method === 'GET') {
        return new Response(JSON.stringify({ id: 'up/1', parts: [1] }), { status: 200 })
      }
      if (url.includes('/v1/tool-source/uploads/up%2F1/parts/')) {
        return new Response(JSON.stringify({ parts: [1, 2, 3] }), { status: 200 })
      }
      return new Response(JSON.stringify({ items: [], total: 0 }), { status: 200 })
    })
    const api = new AgentEnvApi('/api/v1/agentenv')

    await api.getRuntimeDefaults()
    await api.listToolSourceTools({ tool: 'java', os: 'linux', arch: 'arm64', page: 1, page_size: 20 })
    await api.getToolSourceStatus()
    await api.getToolSourceSettings()
    await api.updateToolSourceSettings({
      revision: '1',
      allow_on_demand: false,
      upstreams: [{ id: 'corp', base_url: 'https://tools.example.internal/', credentials_secret: 'tools-read' }],
    })
    await api.checkToolSourceUpstream('corp/id')
    await api.listToolSourceJobs()
    await api.createToolSourceJob({ operation: 'sync', targets: ['java@17'], platforms: ['linux/amd64'] })
    await api.retryToolSourceJob('job/1')
    await api.getEnvironmentToolchain('env/a')
    await api.retryEnvironmentToolchain('env/a')
    const uploaded = await api.uploadToolSourceArchive(new Blob(['abcdefghij']), { uploadId: 'up/1', chunkSize: 4 })
    expect(uploaded.upload.verified_parts).toEqual([1, 2, 3])
    expect(uploaded.parts).toBe(3)

    const calls = fetchSpy.mock.calls.map(([url, init]) => ({ url: String(url), method: init?.method, body: init?.body }))
    expect(calls).toEqual(
      expect.arrayContaining([
        { url: '/api/v1/agentenv/v1/runtime-defaults', method: 'GET', body: undefined },
        {
          url: '/api/v1/agentenv/v1/tool-source/tools?tool=java&os=linux&arch=arm64&page=1&page_size=20',
          method: 'GET',
          body: undefined,
        },
        { url: '/api/v1/agentenv/v1/tool-source/status', method: 'GET', body: undefined },
        { url: '/api/v1/agentenv/v1/settings/tool-source', method: 'GET', body: undefined },
        {
          url: '/api/v1/agentenv/v1/settings/tool-source',
          method: 'PUT',
          body: JSON.stringify({
            revision: '1',
            allow_on_demand: false,
            upstreams: [{ id: 'corp', base_url: 'https://tools.example.internal/', credentials_secret: 'tools-read' }],
          }),
        },
        { url: '/api/v1/agentenv/v1/tool-source/upstreams/corp%2Fid/check', method: 'POST', body: '{}' },
        { url: '/api/v1/agentenv/v1/tool-source/jobs', method: 'GET', body: undefined },
        {
          url: '/api/v1/agentenv/v1/tool-source/jobs',
          method: 'POST',
          body: JSON.stringify({ operation: 'sync', targets: ['java@17'], platforms: ['linux/amd64'] }),
        },
        { url: '/api/v1/agentenv/v1/tool-source/jobs/job%2F1/retry', method: 'POST', body: '{}' },
        { url: '/api/v1/agentenv/v1/environments/env%2Fa/toolchain', method: 'GET', body: undefined },
        { url: '/api/v1/agentenv/v1/environments/env%2Fa/toolchain/retry', method: 'POST', body: '{}' },
        { url: '/api/v1/agentenv/v1/tool-source/uploads/up%2F1', method: 'GET', body: undefined },
      ]),
    )
    const partCalls = fetchSpy.mock.calls.filter(([url]) => String(url).includes('/parts/'))
    expect(partCalls.map(([url, init]) => ({ url: String(url), method: init?.method }))).toEqual([
      { url: '/api/v1/agentenv/v1/tool-source/uploads/up%2F1/parts/2', method: 'PUT' },
      { url: '/api/v1/agentenv/v1/tool-source/uploads/up%2F1/parts/3', method: 'PUT' },
    ])
    for (const [, init] of partCalls) {
      expect(init?.body).toBeInstanceOf(Blob)
      expect((init?.headers as Record<string, string>)['Content-Type']).toBe('application/octet-stream')
    }
  })
})
