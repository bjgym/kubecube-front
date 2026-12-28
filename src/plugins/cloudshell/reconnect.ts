import { msg } from '@/shell/i18n/messages'
/**
 * The Cloud Shell session lifecycle the Vue console implemented.
 *
 * Three behaviours made a terminal usable across a flaky network, and the
 * rewrite dropped all three: a bounded automatic reconnect, a keep-alive so the
 * gateway does not expire an idle session, and a polite `exit` before the socket
 * closes so the shell is not left as a zombie process.
 */

/** A dropped socket is retried this many times before the session gives up. */
export const SHELL_RETRIES = 3

/** The delay between retries. */
export const SHELL_RETRY_DELAY_MS = 2000

/** SockJS wants a frame well inside the gateway's idle timeout. */
export const SHELL_HEARTBEAT_MS = 9 * 60 * 1000

export type ShellStatus = 'connecting' | 'connected' | 'reconnecting' | 'error'

export const SHELL_STATUS_LABEL: Record<ShellStatus, string> = {
  get connecting() {
    return msg('连接中')
  },
  get connected() {
    return msg('已连接')
  },
  get reconnecting() {
    return msg('重新连接中')
  },
  get error() {
    return msg('连接失败')
  },
}

export interface ShellRetryDecision {
  /** Keep retrying (and say so) or give up. */
  action: 'retry' | 'stop'
  /** The status to show while deciding. */
  status: ShellStatus
  /** The retry this decision schedules, or the number that just exhausted. */
  attempt: number
}

/**
 * What to do after a socket closes.
 *
 * A close while the drawer is being torn down is not a failure and must not
 * schedule a retry; otherwise closing the drawer would reconnect it.
 */
export function shellRetry(clientClosing: boolean, attempt: number): ShellRetryDecision {
  if (clientClosing) return { action: 'stop', status: 'connected', attempt }
  if (attempt >= SHELL_RETRIES) return { action: 'stop', status: 'error', attempt }
  return { action: 'retry', status: 'reconnecting', attempt: attempt + 1 }
}

/** The frame the gateway expects as a keep-alive; the Vue console sent a bare string. */
export function shellHeartbeatFrame(): string {
  return 'ping'
}

/** The frame that politely ends the shell before the socket is closed. */
export function shellExitFrame(): string {
  return JSON.stringify({ Op: 'stdin', Data: 'exit \r' })
}

/** The status shown while a reconnect is in flight. */
export function statusAfterReconnect(): ShellStatus {
  return 'connecting'
}

/** The line written into the terminal once the retries are exhausted. */
export function shellDisconnectedNotice(): string {
  return '\r\n' + msg('连接已断开，请点击“重新连接”。')
}
