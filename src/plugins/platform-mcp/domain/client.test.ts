import { describe, expect, it } from 'vitest'
import type { PlatformMcpRequestConfig, PlatformMcpTransport } from './transport'
import { PlatformMcpClient, platformMcpEndpoint } from './client'

function recordingTransport(responses: unknown[]): { transport: PlatformMcpTransport; calls: PlatformMcpRequestConfig[] } {
  const calls: PlatformMcpRequestConfig[] = []
  const transport: PlatformMcpTransport = async <T>(config: PlatformMcpRequestConfig): Promise<T> => {
    calls.push(config)
    if (!responses.length) throw new Error('unexpected request')
    return responses.shift() as T
  }
  return { transport, calls }
}

describe('platform MCP client', () => {
  it('initializes and lists tools with page context and no Authorization header', async () => {
    const { transport, calls } = recordingTransport([
      { jsonrpc: '2.0', id: 1, result: { protocolVersion: '2025-06-18' } },
      { jsonrpc: '2.0', id: 2, result: { tools: [{ name: 'list_clusters', annotations: { readOnlyHint: true } }] } },
    ])
    const client = new PlatformMcpClient({
      transport,
      pageContext: () => ({ route: '/control/agent?cluster=c1', cluster: 'c1', tenant: 't1', project: 'p1', namespace: 'dev' }),
    })

    await client.initialize()
    const tools = await client.listTools()

    expect(tools.map((tool) => tool.name)).toEqual(['list_clusters'])
    expect(calls.map((call) => call.url)).toEqual(['/mcp/platform', '/mcp/platform'])
    expect(calls.map((call) => call.method)).toEqual(['POST', 'POST'])
    const headers = calls[0].headers as Record<string, string>
    expect(headers.Authorization).toBeUndefined()
    expect(JSON.parse(headers['X-KubeCube-Page-Context'])).toEqual({
      route: '/control/agent?cluster=c1',
      cluster: 'c1',
      tenant: 't1',
      project: 'p1',
      namespace: 'dev',
    })
  })

  it('reads structured results and automatic navigation', async () => {
    const structured = {
      result: { items: [{ name: 'cluster-a' }], total: 1 },
      navigation: { path: '/platform/cluster/list', label: '集群列表', prefill: { replicas: 2 } },
    }
    const { transport } = recordingTransport([
      {
        jsonrpc: '2.0',
        id: 1,
        result: {
          content: [{ type: 'text', text: JSON.stringify(structured) }],
          isError: false,
          structuredContent: structured,
          _meta: { 'kubecube.io/mode': 'assistant' },
        },
      },
    ])
    const client = new PlatformMcpClient({ transport, pageContext: () => ({}) })

    const outcome = await client.callTool('list_clusters', {})

    expect(outcome.ok).toBe(true)
    expect(outcome.result).toEqual({ items: [{ name: 'cluster-a' }], total: 1 })
    expect(outcome.navigation).toEqual({ path: '/platform/cluster/list', label: '集群列表', prefill: { replicas: 2 } })
  })

  it('keeps the raw MCP result object for the assistant protocol', async () => {
    const raw = {
      content: [{ type: 'text', text: '{"items":[]}' }],
      isError: false,
      structuredContent: { result: { items: [] } },
    }
    const { transport } = recordingTransport([
      {
        jsonrpc: '2.0',
        id: 1,
        result: raw,
      },
    ])
    const client = new PlatformMcpClient({ transport, pageContext: () => ({}) })

    const { result, outcome } = await client.callToolWithResult('list_clusters', {})

    expect(result).toEqual(raw)
    expect(outcome.ok).toBe(true)
  })

  it('keeps a refusal as a tool outcome rather than an exception', async () => {
    const { transport } = recordingTransport([
      {
        jsonrpc: '2.0',
        id: 1,
        result: {
          content: [{ type: 'text', text: JSON.stringify({ code: 403, message: 'forbidden' }) }],
          isError: true,
        },
      },
    ])
    const client = new PlatformMcpClient({ transport, pageContext: () => ({}) })

    const outcome = await client.callTool('list_users', {})

    expect(outcome.ok).toBe(false)
    expect(outcome.error?.code).toBe(403)
    expect(outcome.error?.message).toBe('forbidden')
  })

  it('ignores a navigation outside the console and refuses the resource MCP endpoint', async () => {
    const { transport } = recordingTransport([
      {
        jsonrpc: '2.0',
        id: 1,
        result: {
          content: [],
          isError: false,
          structuredContent: { result: {}, navigation: { path: '//evil.example.com' } },
        },
      },
    ])
    const client = new PlatformMcpClient({ transport, pageContext: () => ({}) })

    const outcome = await client.callTool('list_clusters', {})

    expect(outcome.navigation).toBeUndefined()
    expect(platformMcpEndpoint('/mcp/platform')).toBe('/mcp/platform')
    expect(() => platformMcpEndpoint('/mcp')).toThrow(/\/mcp\/platform/)
    expect(() => platformMcpEndpoint('/api/v1/agentenv/mcp')).toThrow(/\/mcp\/platform/)
  })
})
