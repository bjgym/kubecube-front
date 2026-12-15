import { describe, expect, it } from 'vitest'
import {
  formFingerprint,
  isDirty,
  LEAVE_CONFIRM_TITLE,
  LEAVE_DISCARD,
  LEAVE_KEEP_EDITING,
  LEAVE_PROMPT,
  shouldBlockLeave,
} from '@/domain/leave-guard'

describe('leave guard', () => {
  it('blocks only a dirty form', () => {
    expect(shouldBlockLeave(true)).toBe(true)
    expect(shouldBlockLeave(false)).toBe(false)
  })

  it('compares the opened model with the current one', () => {
    const initial = formFingerprint({ name: 'shop-web', replicas: 2 })
    expect(isDirty(initial, { name: 'shop-web', replicas: 2 })).toBe(false)
    expect(isDirty(initial, { name: 'shop-web', replicas: 3 })).toBe(true)
    expect(isDirty('', { name: 'shop-web' })).toBe(true)
  })

  it('states what leaving will do', () => {
    expect(LEAVE_PROMPT).toContain('未保存')
    expect(LEAVE_PROMPT).toContain('离开')
    expect(LEAVE_CONFIRM_TITLE).toBe('未保存的修改')
    expect(LEAVE_KEEP_EDITING).toBe('继续编辑')
    expect(LEAVE_DISCARD).toBe('放弃修改')
  })

  it('survives a model that cannot be serialized', () => {
    const circular: Record<string, unknown> = {}
    circular.self = circular
    expect(formFingerprint(circular)).toBe('')
  })
})
