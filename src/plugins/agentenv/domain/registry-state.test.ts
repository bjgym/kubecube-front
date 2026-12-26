import { it, expect } from 'vitest'
import { registryState } from './registry-state'
import type { BuiltinRegistryStatus } from './types'

it('never claims readiness when the deployment cannot be verified', () => {
  const pending = { builtin_enabled: true, ready: false } as BuiltinRegistryStatus
  expect(registryState()).toBe('状态未知')
  expect(registryState({ ...pending, builtin_enabled: false })).toBe('未启用')
  expect(registryState(pending)).toBe('启用中')
  expect(registryState({ ...pending, ready: true })).toBe('已就绪')
  expect(registryState({ ...pending, failure: 'ProgressDeadlineExceeded' })).toBe('启用失败')
  expect(registryState({ ...pending, ready: true }, true)).toBe('查询失败')
})
