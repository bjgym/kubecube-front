import { msg } from '@/shell/i18n/messages'
import { createPlatformMcpTransport, type PlatformMcpTransport } from './transport'
import type {
  PlatformMcpNavigation,
  PlatformMcpNavigationResource,
  PlatformMcpPageContext,
  PlatformMcpTool,
  PlatformMcpToolOutcome,
  PlatformMcpToolResult,
} from './types'

export const PLATFORM_MCP_ENDPOINT = '/mcp/platform'
export const PLATFORM_MCP_PAGE_CONTEXT_HEADER = 'X-KubeCube-Page-Context'

const protocolVersion = '2025-06-18'

interface JsonRpcResponse<T> {
  jsonrpc?: string
  id?: number
  result?: T
  error?: { code: number; message: string }
}

export interface PlatformMcpClientOptions {
  pageContext: () => PlatformMcpPageContext
  endpoint?: string
  transport?: PlatformMcpTransport
}

/**
 * The browser's platform MCP client.
 *
 * The console JWT rides in the same-origin `Authorization` cookie; this client
 * never reads a token from storage, never sends a resource session token and
 * never talks to the resource MCP endpoint. Keeping the credential implicit is
 * what makes every call an `assistant` call on the server.
 */
export class PlatformMcpClient {
  private readonly endpoint: string
  private readonly transport: PlatformMcpTransport
  private nextId = 1
  private initialized: Promise<void> | null = null

  constructor(private readonly options: PlatformMcpClientOptions) {
    this.endpoint = platformMcpEndpoint(options.endpoint)
    this.transport = options.transport ?? createPlatformMcpTransport()
  }

  initialize(): Promise<void> {
    if (!this.initialized) {
      const promise = this.rpc('initialize', {
        protocolVersion,
        capabilities: {},
        clientInfo: { name: 'kubecube-console', version: '1' },
      }).then(() => undefined)
      this.initialized = promise
      void promise.catch(() => {
        if (this.initialized === promise) this.initialized = null
      })
    }
    return this.initialized
  }

  async listTools(): Promise<PlatformMcpTool[]> {
    const result = await this.rpc<{ tools?: PlatformMcpTool[] }>('tools/list')
    return Array.isArray(result?.tools) ? result.tools : []
  }

  async callTool(name: string, args: Record<string, unknown> = {}): Promise<PlatformMcpToolOutcome> {
    return (await this.callToolWithResult(name, args)).outcome
  }

  /** Keeps the raw MCP result so the assistant runtime can relay it unchanged. */
  async callToolWithResult(
    name: string,
    args: Record<string, unknown> = {},
  ): Promise<{ result: PlatformMcpToolResult; outcome: PlatformMcpToolOutcome }> {
    const response = await this.rpc<PlatformMcpToolResult>('tools/call', { name, arguments: args })
    const result = response ?? { content: [] }
    return { result, outcome: parseToolCallResult(name, args, result) }
  }

  private async rpc<T>(method: string, params?: unknown): Promise<T> {
    const id = this.nextId
    this.nextId += 1
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      [PLATFORM_MCP_PAGE_CONTEXT_HEADER]: JSON.stringify(this.options.pageContext()),
    }
    const response = await this.transport<JsonRpcResponse<T>>({
      url: this.endpoint,
      method: 'POST',
      data: {
        jsonrpc: '2.0',
        id,
        method,
        ...(params === undefined ? {} : { params }),
      },
      headers,
    })
    if (!response) throw new Error(msg('平台 MCP 返回了空响应'))
    if (response.error) throw new Error(response.error.message || msg('平台 MCP 返回错误 {{0}}', response.error.code))
    return response.result as T
  }
}

/**
 * Normalises the endpoint to the same-origin platform MCP route. An arbitrary
 * `/mcp` or another host is refused: the platform surface is deliberately not
 * interchangeable with the resource MCP.
 */
export function platformMcpEndpoint(value: string = PLATFORM_MCP_ENDPOINT): string {
  const raw = value.trim()
  if (!raw) throw new Error(msg('平台 MCP 地址不能为空'))
  const parsed = new URL(raw, window.location.origin)
  if (parsed.origin !== window.location.origin) throw new Error(msg('平台 MCP 只能使用控制台同源地址'))
  if (parsed.pathname !== PLATFORM_MCP_ENDPOINT) {
    throw new Error(msg('平台 MCP 地址必须是 {{0}}，不能使用资源 MCP 地址', PLATFORM_MCP_ENDPOINT))
  }
  return `${parsed.pathname}${parsed.search}`
}

export function parseToolCallResult(
  tool: string,
  args: Record<string, unknown>,
  result: PlatformMcpToolResult | undefined,
): PlatformMcpToolOutcome {
  const content = Array.isArray(result?.content) ? result.content : []
  const text = content.map((part) => (typeof part?.text === 'string' ? part.text : '')).join('')
  const structured = asRecord(result?.structuredContent)
  const meta = asRecord(result?._meta)
  const navigation = parseNavigation(structured.navigation) ?? parseNavigation(meta['kubecube.io/navigation'])

  if (result?.isError) {
    const payload = asRecord(parseJson(text))
    const code = typeof payload.code === 'number' ? payload.code : undefined
    const message = typeof payload.message === 'string' && payload.message ? payload.message : text || msg('平台拒绝了该工具调用')
    return {
      ok: false,
      tool,
      arguments: args,
      error: { code, message, data: payload.data },
      navigation,
      text,
    }
  }

  const value = 'result' in structured ? structured.result : parseJson(text)
  return { ok: true, tool, arguments: args, result: value, navigation, text }
}

function parseNavigation(value: unknown): PlatformMcpNavigation | undefined {
  const record = asRecord(value)
  if (typeof record.path !== 'string' || !isInternalConsolePath(record.path)) return undefined
  const navigation: PlatformMcpNavigation = { path: record.path }
  if (typeof record.label === 'string' && record.label) navigation.label = record.label
  const resource = asRecord(record.resource)
  const parsedResource: PlatformMcpNavigationResource = {}
  if (typeof resource.kind === 'string' && resource.kind) parsedResource.kind = resource.kind
  if (typeof resource.namespace === 'string' && resource.namespace) parsedResource.namespace = resource.namespace
  if (typeof resource.name === 'string' && resource.name) parsedResource.name = resource.name
  if (typeof resource.cluster === 'string' && resource.cluster) parsedResource.cluster = resource.cluster
  if (Object.keys(parsedResource).length) navigation.resource = parsedResource
  if (isRecord(record.prefill)) navigation.prefill = record.prefill
  return navigation
}

function isInternalConsolePath(path: string): boolean {
  if (!path.startsWith('/') || path.startsWith('//')) return false
  if (path.includes('..') || path.includes('\\')) return false
  return path.startsWith('/control/') || path.startsWith('/platform/') || path.startsWith('/settings/')
}

function parseJson(text: string): unknown {
  if (!text) return ''
  try {
    return JSON.parse(text) as unknown
  } catch {
    return text
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}
