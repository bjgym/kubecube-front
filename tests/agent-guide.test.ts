import { describe, expect, it } from 'vitest'
import { agentGuideState } from '@/domain/agent-guide'
import type { ResourceGroup } from '@/types/agent'

function group(name: string, phase: 'Ready' | 'Pending' | 'Degraded'): ResourceGroup {
  return {
    metadata: { name, namespace: 'online-shop' },
    spec: { cluster: 'pivot-cluster' },
    status: { phase },
  } as ResourceGroup
}

describe('agent setup guide', () => {
  it('starts with creating a resource group when the workspace has none', () => {
    const state = agentGuideState([])
    expect(state.current).toBe(0)
    expect(state.action).toEqual({ type: 'create', label: '新建资源组' })
    expect(state.summary).toContain('还没有资源组')
  })

  it('points at a group that still needs members before offering sessions', () => {
    const state = agentGuideState([group('shop-web', 'Pending'), group('shop-admin', 'Degraded')])
    expect(state.current).toBe(1)
    expect(state.action.type).toBe('open')
    if (state.action.type === 'open') {
      expect(state.action.group.metadata.name).toBe('shop-web')
      expect(state.action.label).toContain('添加成员')
    }
    expect(state.summary).toContain('还没有一个就绪')
  })

  it('moves to creating a session once a ready group exists and mentions waiting groups', () => {
    const state = agentGuideState([group('shop-web', 'Ready'), group('shop-api', 'Pending')])
    expect(state.current).toBe(2)
    expect(state.action.type).toBe('open')
    if (state.action.type === 'open') {
      expect(state.action.group.metadata.name).toBe('shop-web')
      expect(state.action.label).toContain('创建会话')
    }
    expect(state.summary).toContain('已就绪')
    expect(state.summary).toContain('仍需添加成员')
  })

  it('prefers the first ready group even when it is not the first row', () => {
    const state = agentGuideState([group('shop-api', 'Pending'), group('shop-web', 'Ready')])
    expect(state.current).toBe(2)
    if (state.action.type === 'open') expect(state.action.group.metadata.name).toBe('shop-web')
  })
})
