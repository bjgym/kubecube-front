import { describe, expect, it } from 'vitest'
import { statusLabel } from '@/domain/status-label'

describe('statusLabel', () => {
  it('translates common Kubernetes and service status words', () => {
    expect(statusLabel('Running')).toBe('运行中')
    expect(statusLabel('Active')).toBe('正常')
    expect(statusLabel('success')).toBe('成功')
    expect(statusLabel('Bound')).toBe('已绑定')
  })

  it('translates known pod diagnostics and leaves unknown words alone', () => {
    expect(statusLabel('CrashLoopBackOff')).toBe('异常重启')
    expect(statusLabel('SomeFutureCondition')).toBe('SomeFutureCondition')
    expect(statusLabel(undefined)).toBe('—')
  })
})
