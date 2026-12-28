import { msg } from '@/shell/i18n/messages'
export interface PlatformMcpRequestConfig {
  url: string
  method?: 'GET' | 'POST'
  data?: unknown
  headers?: Record<string, string>
  signal?: AbortSignal
}

export type PlatformMcpTransport = <T>(config: PlatformMcpRequestConfig) => Promise<T>

export interface PlatformMcpTransportOptions {
  /** Called once on a 401 so the shell can drop a dead session. */
  onUnauthorized?: () => void
}

/**
 * Same-origin JSON transport for the platform MCP surface and its personal
 * centre API.
 *
 * The console JWT is an HttpOnly `Authorization` cookie; this transport
 * deliberately sets no `Authorization` header and never reads a credential
 * from storage. That keeps the platform calls in assistant mode and prevents a
 * resource session token from being attached to this surface.
 */
export function createPlatformMcpTransport(options: PlatformMcpTransportOptions = {}): PlatformMcpTransport {
  return async <T>(config: PlatformMcpRequestConfig): Promise<T> => {
    const headers: Record<string, string> = { Accept: 'application/json', ...(config.headers ?? {}) }
    let body: string | undefined
    if (config.data !== undefined) {
      headers['Content-Type'] = 'application/json'
      body = JSON.stringify(config.data)
    }
    const response = await fetch(config.url, {
      method: config.method ?? 'GET',
      credentials: 'same-origin',
      headers,
      ...(body === undefined ? {} : { body }),
      signal: config.signal,
    })
    const text = await response.text()
    let parsed: unknown
    if (text) {
      try {
        parsed = JSON.parse(text) as unknown
      } catch {
        parsed = text
      }
    }
    if (!response.ok) {
      if (response.status === 401) {
        options.onUnauthorized?.()
        throw new Error(msg('登录状态已失效，请重新登录'))
      }
      throw new Error(responseMessage(parsed, response.status))
    }
    return parsed as T
  }
}

function responseMessage(parsed: unknown, status: number): string {
  if (typeof parsed === 'string' && parsed.trim()) {
    return /^\s*</.test(parsed) ? msg('服务返回了异常响应（HTTP {{0}}）', status) : parsed
  }
  const record = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {}
  if (typeof record.message === 'string' && record.message) return record.message
  if (typeof record.error === 'string' && record.error) return record.error
  return msg('请求失败（HTTP {{0}}）', status)
}
