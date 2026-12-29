import { msg } from '@/shell/i18n/messages'
import { createPlatformMcpTransport, type PlatformMcpTransport } from './transport'
import type { PlatformMcpPageContext, PlatformMcpTool, PlatformMcpToolResult } from './types'

const base = '/api/v1/agentenv/v1/assistant'

/** The runtime's status surface, kept for the existing status UI. */
export interface AssistantRuntimeStatus {
  available: boolean
  mode: 'llm' | 'unavailable'
  planner: string
  provider?: string
  model?: string
  endpoint: string
  resourceSession: boolean
  credentialToModel: boolean
  humanConfirmation: boolean
}

export interface AssistantToolRequest {
  id: string
  name: string
  arguments: Record<string, unknown>
}

export type AssistantToolReply = (result: PlatformMcpToolResult, isError: boolean) => void

export interface AssistantSessionHandlers {
  onTool: (call: AssistantToolRequest, reply: AssistantToolReply) => void | Promise<void>
  onMessage: (text: string) => void
  onDone: () => void
  onError: (text: string) => void
  onClose?: () => void
}

/**
 * One drawer's conversation. The socket opens lazily on the first prompt, then
 * stays open for later turns; only the browser holds the MCP credential and
 * executes a tool the server names.
 */
export interface AssistantSession {
  sendPrompt(text: string, context: PlatformMcpPageContext, tools: PlatformMcpTool[]): void
  close(): void
}

export interface AssistantRuntimeLike {
  status(signal?: AbortSignal): Promise<AssistantRuntimeStatus>
  connect(handlers: AssistantSessionHandlers): AssistantSession
}

export type AssistantSocketFactory = (url: string) => WebSocket

/** Same-origin socket URL. An arbitrary host or a plan endpoint is refused. */
export function assistantSocketUrl(value: string = base): string {
  const raw = value.trim()
  if (!raw) throw new Error(msg('助手地址不能为空'))
  const parsed = new URL(raw, window.location.origin)
  if (parsed.origin !== window.location.origin) throw new Error(msg('助手只能使用控制台同源地址'))
  if (parsed.pathname !== base) throw new Error(msg('助手地址必须是 {{0}}', base))
  parsed.protocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:'
  return parsed.toString()
}

export class AssistantRuntime implements AssistantRuntimeLike {
  constructor(
    private readonly transport: PlatformMcpTransport = createPlatformMcpTransport(),
    private readonly socketFactory: AssistantSocketFactory = (url: string) => new WebSocket(url),
  ) {}

  async status(signal?: AbortSignal): Promise<AssistantRuntimeStatus> {
    const answer = await this.transport<Partial<AssistantRuntimeStatus>>({ url: base, method: 'GET', signal })
    return {
      available: answer?.available === true,
      mode: answer?.mode === 'llm' ? 'llm' : 'unavailable',
      planner: typeof answer?.planner === 'string' ? answer.planner : '',
      ...(typeof answer?.provider === 'string' && answer.provider ? { provider: answer.provider } : {}),
      ...(typeof answer?.model === 'string' && answer.model ? { model: answer.model } : {}),
      endpoint: typeof answer?.endpoint === 'string' ? answer.endpoint : '',
      resourceSession: answer?.resourceSession === true,
      credentialToModel: answer?.credentialToModel === true,
      humanConfirmation: answer?.humanConfirmation === true,
    }
  }

  connect(handlers: AssistantSessionHandlers): AssistantSession {
    return createAssistantSession(this.socketFactory, handlers)
  }
}

export function createAssistantSession(socketFactory: AssistantSocketFactory, handlers: AssistantSessionHandlers): AssistantSession {
  let socket: WebSocket | null = null
  let closed = false
  let started = false
  let turnActive = false
  let startTools: PlatformMcpTool[] = []
  let pendingPrompt: { text: string; context: PlatformMcpPageContext } | null = null

  const replyTo =
    (next: WebSocket, id: string): AssistantToolReply =>
    (result, isError) => {
      if (closed || socket !== next || next.readyState !== 1) return
      next.send(JSON.stringify({ type: 'result', id, result, isError }))
    }

  const send = (next: WebSocket, payload: unknown) => {
    if (closed || socket !== next || next.readyState !== 1) return
    next.send(JSON.stringify(payload))
  }

  const connect = () => {
    if (closed || socket) return
    let next: WebSocket
    try {
      next = socketFactory(assistantSocketUrl())
    } catch (error) {
      turnActive = false
      pendingPrompt = null
      handlers.onError(error instanceof Error ? error.message : msg('助手连接失败'))
      return
    }
    socket = next

    next.onopen = () => {
      if (closed || socket !== next) return
      started = true
      send(next, { type: 'start', tools: assistantTools(startTools) })
      const prompt = pendingPrompt
      pendingPrompt = null
      if (prompt) sendPromptNow(next, prompt)
    }

    next.onmessage = (event) => {
      if (closed || socket !== next || typeof event.data !== 'string') return
      let parsed: unknown
      try {
        parsed = JSON.parse(event.data) as unknown
      } catch {
        return
      }
      if (!isRecord(parsed)) return
      if (parsed.type === 'tool') {
        if (typeof parsed.id !== 'string' || typeof parsed.name !== 'string') return
        const call: AssistantToolRequest = {
          id: parsed.id,
          name: parsed.name,
          arguments: isRecord(parsed.arguments) ? parsed.arguments : {},
        }
        void Promise.resolve(handlers.onTool(call, replyTo(next, call.id))).catch((error) => {
          if (closed || socket !== next) return
          handlers.onError(error instanceof Error ? error.message : msg('助手工具调用失败'))
        })
        return
      }
      if (parsed.type === 'message' && typeof parsed.text === 'string') {
        handlers.onMessage(parsed.text)
        return
      }
      if (parsed.type === 'done') {
        turnActive = false
        handlers.onDone()
        return
      }
      if (parsed.type === 'error') {
        turnActive = false
        handlers.onError(typeof parsed.text === 'string' ? parsed.text : msg('助手返回错误'))
      }
    }

    next.onerror = () => {
      // The close event that follows reports the failure to the drawer.
    }

    next.onclose = () => {
      if (socket === next) socket = null
      started = false
      pendingPrompt = null
      if (closed) return
      if (turnActive) {
        turnActive = false
        handlers.onError(msg('助手连接已中断'))
      } else {
        handlers.onClose?.()
      }
    }
  }

  const sendPromptNow = (next: WebSocket, prompt: { text: string; context: PlatformMcpPageContext }) => {
    send(next, { type: 'prompt', text: prompt.text, context: promptContext(prompt.context) })
  }

  return {
    sendPrompt(text, context, tools) {
      if (closed) return
      turnActive = true
      pendingPrompt = { text, context }
      if (!socket) {
        startTools = tools
        connect()
        return
      }
      if (socket.readyState === 1 && started) {
        const prompt = pendingPrompt
        pendingPrompt = null
        if (prompt) sendPromptNow(socket, prompt)
      }
    },
    close() {
      if (closed) return
      closed = true
      turnActive = false
      pendingPrompt = null
      startTools = []
      const current = socket
      socket = null
      current?.close()
    },
  }
}

function assistantTools(tools: PlatformMcpTool[]) {
  return tools.map((tool) => ({
    name: tool.name,
    description: tool.description ?? '',
    inputSchema: tool.inputSchema ?? { type: 'object', properties: {} },
  }))
}

function promptContext(context: PlatformMcpPageContext): PlatformMcpPageContext {
  const route = context.route?.replace(/[?#].*$/, '')
  return { ...context, ...(route === undefined ? {} : { route }) }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}
