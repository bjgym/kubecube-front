import { describe, expect, it } from 'vitest'
import { agentGuideState, agentGuideSteps } from '@/domain/agent-guide'
import type { ResourceGroup } from '@/types/agent'

function group(name: string, phase: 'Ready' | 'Pending' | 'Degraded'): ResourceGroup {
  return {
    metadata: { name, namespace: 'online-shop' },
    spec: { cluster: 'pivot-cluster' },
    status: { phase },
  } as ResourceGroup
}

describe('resource group setup guide', () => {
  it.each([false, true])('keeps the guide focused on groups (restricted: %s)', (restricted) => {
    const steps = agentGuideSteps(restricted)
    expect(steps.map((step) => step.title)).toEqual(['建资源组', '添加成员', '检查状态'])
    expect(steps[1]?.description).toContain(restricted ? '不能绑定环境锚点' : '环境锚点、Kubernetes 资源')
    expect(steps.some((step) => /会话|审批/.test(step.description))).toBe(false)
  })

  it('starts with creating a resource group when the workspace has none', () => {
    const state = agentGuideState([])
    expect(state.current).toBe(0)
    expect(state.action).toEqual({ type: 'create', label: '新建资源组' })
    expect(state.summary).toContain('还没有资源组')
  })

  it('offers to add members when no group is ready', () => {
    const state = agentGuideState([group('shop-web', 'Pending'), group('shop-admin', 'Degraded')])
    expect(state.current).toBe(1)
    expect(state.action.type).toBe('open')
    if (state.action.type === 'open') {
      expect(state.action.group.metadata.name).toBe('shop-web')
      expect(state.action.label).toContain('添加成员')
    }
    expect(state.summary).toContain('还没有一个就绪')
  })

  it('opens the ready group to check its members and reports the remaining groups', () => {
    const state = agentGuideState([group('shop-web', 'Ready'), group('shop-api', 'Pending')])
    expect(state.current).toBe(2)
    expect(state.action.type).toBe('open')
    if (state.action.type === 'open') {
      expect(state.action.group.metadata.name).toBe('shop-web')
      expect(state.action.label).toBe('查看组成员')
    }
    expect(state.summary).toContain('已就绪')
    expect(state.summary).toContain('1 个尚未就绪')
  })

  it('prefers the first ready group even when it is not the first row', () => {
    const state = agentGuideState([group('shop-api', 'Pending'), group('shop-web', 'Ready')])
    expect(state.current).toBe(2)
    if (state.action.type === 'open') expect(state.action.group.metadata.name).toBe('shop-web')
  })
})

describe('namespace-grain setup guide', () => {
  it('accounts for environment restrictions while guiding group setup', () => {
    const empty = agentGuideState([], { restricted: true })
    expect(empty.current).toBe(0)
    expect(empty.action).toEqual({ type: 'create', label: '新建资源组' })
    expect(empty.summary).toContain('还没有资源组')

    const pending = agentGuideState([group('vendor-portal', 'Pending')], { restricted: true })
    expect(pending.current).toBe(1)
    expect(pending.action.label).toContain('添加成员')
    expect(pending.summary).toContain('不能绑定环境锚点')

    const ready = agentGuideState([group('vendor-portal', 'Ready')], { restricted: true })
    expect(ready.current).toBe(2)
    expect(ready.action).toMatchObject({ type: 'open', label: '查看组成员' })
    expect(ready.summary).toContain('已就绪')
    for (const state of [empty, pending, ready]) expect(state.summary).not.toMatch(/会话|授权|审批/)
  })
})
