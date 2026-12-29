import { describe, expect, it, vi } from 'vitest'
import {
  AssistantRuntime,
  assistantSocketUrl,
  createAssistantSession,
  type AssistantSession,
  type AssistantSessionHandlers,
  type AssistantToolReply,
  type AssistantToolRequest,
} from './runtime'
import type { PlatformMcpTool, PlatformMcpToolResult } from './types'

const tools: PlatformMcpTool[] = [
  {
    name: 'list_clusters',
    description: 'List clusters',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
  },
  { name: 'update_user', description: 'Update a user', annotations: { readOnlyHint: false } },
]

class FakeSocket {
  readyState = 0
  onopen: (() => void) | null = null
  onmessage: ((event: { data: string }) => void) | null = null
  onerror: (() => void) | null = null
  onclose: (() => void) | null = null
  sent: Array<Record<string, unknown>> = []
  closeCount = 0

  send(data: string) {
    this.sent.push(JSON.parse(data) as Record<string, unknown>)
  }

  close() {
    this.closeCount += 1
    this.readyState = 3
    this.onclose?.()
  }

  openSocket() {
    this.readyState = 1
    this.onopen?.()
  }

  receive(message: Record<string, unknown>) {
    this.onmessage?.({ data: JSON.stringify(message) })
  }
}

function session(handlers?: Partial<AssistantSessionHandlers>) {
  const sockets: FakeSocket[] = []
  const onTool = vi.fn()
  const onMessage = vi.fn()
  const onDone = vi.fn()
  const onError = vi.fn()
  const onClose = vi.fn()
  const active: AssistantSession = createAssistantSession(
    () => {
      const socket = new FakeSocket()
      sockets.push(socket)
      return socket as unknown as WebSocket
    },
    { onTool, onMessage, onDone, onError, onClose, ...handlers },
  )
  return { active, sockets, onTool, onMessage, onDone, onError, onClose }
}

describe('AssistantRuntime', () => {
  it('reports the status surface without a credential header', async () => {
    const transport = vi.fn(async (config: { url: string; method?: string; headers?: Record<string, string> }) => {
      expect(config.headers?.['Authorization']).toBeUndefined()
      expect(config.url).toBe('/api/v1/agentenv/v1/assistant')
      expect(config.method).toBe('GET')
      return {
        available: true,
        mode: 'unavailable',
        planner: 'dsh',
        endpoint: '/v1/assistant/ws',
        resourceSession: false,
        credentialToModel: false,
        humanConfirmation: true,
      }
    })
    const runtime = new AssistantRuntime(transport as never)
    await expect(runtime.status()).resolves.toEqual({
      available: true,
      mode: 'unavailable',
      planner: 'dsh',
      endpoint: '/v1/assistant/ws',
      resourceSession: false,
      credentialToModel: false,
      humanConfirmation: true,
    })
  })

  it('uses the same-origin assistant socket and refuses other endpoints', () => {
    const url = new URL(assistantSocketUrl())
    expect(url.protocol).toBe(window.location.protocol === 'https:' ? 'wss:' : 'ws:')
    expect(url.host).toBe(window.location.host)
    expect(url.pathname).toBe('/api/v1/agentenv/v1/assistant')
    expect(() => assistantSocketUrl('/api/v1/agentenv/v1/assistant/plan')).toThrow(/agentenv\/v1\/assistant/)
    expect(() => assistantSocketUrl('https://other.example/api/v1/agentenv/v1/assistant')).toThrow()
  })
})

describe('assistant session', () => {
  it('connects lazily on the first prompt and sends start before prompt', () => {
    const { active, sockets } = session()
    expect(sockets).toHaveLength(0)

    active.sendPrompt('查看集群', { route: '/control/clusters?tab=1#top', cluster: 'c1' }, tools)
    expect(sockets).toHaveLength(1)
    expect(sockets[0].sent).toEqual([])
    sockets[0].openSocket()

    expect(sockets[0].sent[0]).toEqual({
      type: 'start',
      tools: [
        { name: 'list_clusters', description: 'List clusters', inputSchema: { type: 'object', properties: {} } },
        { name: 'update_user', description: 'Update a user', inputSchema: { type: 'object', properties: {} } },
      ],
    })
    expect(sockets[0].sent[1]).toEqual({
      type: 'prompt',
      text: '查看集群',
      context: { route: '/control/clusters', cluster: 'c1' },
    })
  })

  it('reuses one socket for later prompts after the first turn', () => {
    const { active, sockets } = session()
    active.sendPrompt('one', {}, tools)
    sockets[0].openSocket()
    sockets[0].receive({ type: 'done' })
    active.sendPrompt('two', {}, tools)

    expect(sockets).toHaveLength(1)
    expect(sockets[0].sent.map((message) => message.type)).toEqual(['start', 'prompt', 'prompt'])
    expect(sockets[0].sent[2]).toEqual({ type: 'prompt', text: 'two', context: {} })
  })

  it('relays tool calls and accepts the browser MCP result object', () => {
    const { active, sockets, onTool } = session()
    active.sendPrompt('ask', {}, tools)
    sockets[0].openSocket()
    sockets[0].receive({ type: 'tool', id: 'call-1', name: 'list_clusters', arguments: { cluster: 'c1' } })

    expect(onTool).toHaveBeenCalledTimes(1)
    const [call, reply] = onTool.mock.calls[0] as [AssistantToolRequest, AssistantToolReply]
    expect(call).toEqual({ id: 'call-1', name: 'list_clusters', arguments: { cluster: 'c1' } })
    const result: PlatformMcpToolResult = {
      content: [{ type: 'text', text: '{"items":[]}' }],
      isError: false,
      structuredContent: { result: { items: [] } },
    }
    reply(result, false)
    expect(sockets[0].sent.at(-1)).toEqual({ type: 'result', id: 'call-1', result, isError: false })
  })

  it('reports message, done and structured errors', () => {
    const { active, sockets, onMessage, onDone, onError } = session()
    active.sendPrompt('ask', {}, tools)
    sockets[0].openSocket()
    sockets[0].receive({ type: 'message', text: '查询完成' })
    sockets[0].receive({ type: 'done' })
    expect(onMessage).toHaveBeenCalledWith('查询完成')
    expect(onDone).toHaveBeenCalled()
    expect(onError).not.toHaveBeenCalled()

    active.sendPrompt('again', {}, tools)
    sockets[0].receive({ type: 'error', text: '模型失败' })
    expect(onError).toHaveBeenCalledWith('模型失败')
  })

  it('closes the socket and relays nothing after close', () => {
    const { active, sockets, onTool } = session()
    active.sendPrompt('ask', {}, tools)
    sockets[0].openSocket()
    active.close()

    expect(sockets[0].closeCount).toBe(1)
    active.sendPrompt('ignored', {}, tools)
    expect(sockets).toHaveLength(1)
    sockets[0].receive({ type: 'tool', id: 'late', name: 'list_clusters', arguments: {} })
    expect(onTool).not.toHaveBeenCalled()
  })

  it('opens a fresh socket for a later prompt after the server closed the first one', () => {
    const { active, sockets } = session()
    active.sendPrompt('ask', {}, tools)
    sockets[0].openSocket()
    sockets[0].close()
    active.sendPrompt('after-close', {}, tools)
    expect(sockets).toHaveLength(2)
  })
})
