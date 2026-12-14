import { describe, expect, it } from 'vitest'
import {
  canDeclareMember,
  environmentLabel,
  groupConditions,
  groupHasFailure,
  groupModeLabel,
  groupOverview,
  groupPhaseLabel,
} from '@/domain/agent-group'
import type { ResourceGroup } from '@/types/agent'

const group = (overrides: Partial<ResourceGroup> = {}): ResourceGroup =>
  ({
    metadata: { name: 'shop-agents', namespace: 'online-shop' },
    spec: { cluster: 'pivot-cluster', agent: { defaultMode: 'sandbox', maxSessionTTL: '8h' } },
    status: { phase: 'Ready', groupUID: 'uid-1', environment: 'prod', members: { declared: 2, derived: 5, unlabelledWarnings: 1 } },
    ...overrides,
  }) as ResourceGroup

describe('group overview', () => {
  it('states every fact the Vue detail page listed', () => {
    const facts = groupOverview(group())
    expect(facts.map((fact) => fact.label)).toEqual([
      '资源组',
      '集群',
      '环境',
      '组 UID',
      '默认会话模式',
      '会话最长有效期',
      '声明成员',
      '派生成员',
      '标签丢失告警',
    ])
    expect(facts.find((fact) => fact.label === '资源组')?.value).toBe('online-shop / shop-agents')
    expect(facts.find((fact) => fact.label === '环境')?.value).toBe('生产')
    expect(facts.find((fact) => fact.label === '声明成员')?.value).toBe('2')
    expect(facts.find((fact) => fact.label === '派生成员')?.value).toBe('5')
  })

  it('shows a dash rather than omitting what the controller has not written', () => {
    const facts = groupOverview(group({ status: undefined }))
    expect(facts.find((fact) => fact.label === '组 UID')?.value).toBe('—')
    expect(facts.find((fact) => fact.label === '环境')?.value).toBe('—')
    expect(facts.find((fact) => fact.label === '声明成员')?.value).toBe('0')
  })

  it('labels the environment and the mode in the console words', () => {
    expect(environmentLabel('prod')).toBe('生产')
    expect(environmentLabel('staging')).toBe('预发')
    expect(environmentLabel('dev')).toBe('开发')
    expect(environmentLabel('edge-zone')).toBe('edge-zone')
    expect(environmentLabel(undefined)).toBe('—')
    expect(groupModeLabel('sandbox')).toBe('沙箱')
    expect(groupModeLabel(undefined)).toBe('只读')
  })

  it('labels the phase', () => {
    expect(groupPhaseLabel('Ready')).toBe('就绪')
    expect(groupPhaseLabel('Degraded')).toBe('降级')
    expect(groupPhaseLabel(undefined)).toBe('未知')
  })
})

describe('declaring members', () => {
  it('needs the group UID the controller writes, and says why when it is missing', () => {
    expect(canDeclareMember(group()).allowed).toBe(true)
    const pending = group({ status: { phase: 'Pending' } })
    expect(canDeclareMember(pending).allowed).toBe(false)
    expect(canDeclareMember(pending).reason).toContain('组 UID')
  })
})

describe('conditions', () => {
  it('lists conditions and spots a failing readiness', () => {
    const ready = group({ status: { conditions: [{ type: 'Ready', status: 'True', reason: 'Reconciled' }] } })
    expect(groupConditions(ready)).toHaveLength(1)
    expect(groupHasFailure(ready)).toBe(false)
    const degraded = group({ status: { conditions: [{ type: 'Ready', status: 'False', reason: 'OwnerMissing' }] } })
    expect(groupHasFailure(degraded)).toBe(true)
    expect(groupConditions(group({ status: undefined }))).toEqual([])
  })
})
