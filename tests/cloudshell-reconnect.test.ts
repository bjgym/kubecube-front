import { describe, expect, it } from 'vitest'
import {
  SHELL_HEARTBEAT_MS,
  SHELL_RETRIES,
  SHELL_RETRY_DELAY_MS,
  SHELL_STATUS_LABEL,
  shellDisconnectedNotice,
  shellExitFrame,
  shellHeartbeatFrame,
  shellRetry,
  statusAfterReconnect,
} from '@/plugins/cloudshell/reconnect'

describe('cloud shell reconnect policy', () => {
  it('retries a dropped socket a bounded number of times', () => {
    expect(shellRetry(false, 0)).toEqual({ action: 'retry', status: 'reconnecting', attempt: 1 })
    expect(shellRetry(false, 1)).toEqual({ action: 'retry', status: 'reconnecting', attempt: 2 })
    expect(shellRetry(false, 2)).toEqual({ action: 'retry', status: 'reconnecting', attempt: 3 })
  })

  it('gives up after the last attempt instead of retrying forever', () => {
    expect(shellRetry(false, SHELL_RETRIES)).toEqual({ action: 'stop', status: 'error', attempt: SHELL_RETRIES })
  })

  it('does not reconnect a drawer that is being closed on purpose', () => {
    expect(shellRetry(true, 0)).toEqual({ action: 'stop', status: 'connected', attempt: 0 })
  })

  it('keeps the four states the status tag renders', () => {
    expect(Object.keys(SHELL_STATUS_LABEL)).toEqual(['connecting', 'connected', 'reconnecting', 'error'])
    expect(SHELL_STATUS_LABEL.reconnecting).toBe('重新连接中')
    expect(statusAfterReconnect()).toBe('connecting')
  })

  it('keeps the gateway alive well inside its idle timeout', () => {
    expect(SHELL_HEARTBEAT_MS).toBe(9 * 60 * 1000)
    expect(SHELL_RETRY_DELAY_MS).toBe(2000)
    expect(shellHeartbeatFrame()).toBe('ping')
  })

  it('sends the shell an exit before closing the socket, and says so when it fails', () => {
    expect(shellExitFrame()).toBe(JSON.stringify({ Op: 'stdin', Data: 'exit \r' }))
    expect(shellDisconnectedNotice()).toContain('重新连接')
  })
})
