import { describe, expect, it } from 'vitest'
import {
  canDeclareMember,
  environmentLabel,
  groupConditionDetail,
  groupConditionHealthy,
  groupConditionMessage,
  groupConditionReasonLabel,
  groupConditionStatusLabel,
  groupConditionTypeLabel,
  groupConditions,
  groupHasFailure,
  groupIsEmpty,
  groupModeLabel,
  groupOverview,
  groupPhaseLabel,
  groupStatus,
  groupSubtitle,
} from '@/domain/agent-group'
import type { AgentResourceGroupPhase, ResourceGroup } from '@/types/agent'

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
      '模板策略',
      '手动添加',
      '自动纳入',
      '标签丢失告警',
    ])
    expect(facts.find((fact) => fact.label === '资源组')?.value).toBe('online-shop / shop-agents')
    expect(facts.find((fact) => fact.label === '环境')?.value).toBe('生产')
    expect(facts.find((fact) => fact.label === '手动添加')?.value).toBe('2')
    expect(facts.find((fact) => fact.label === '自动纳入')?.value).toBe('5')
    expect(facts.find((fact) => fact.label === '模板策略')?.value).toBe('不限')
  })

  it('shows a dash rather than omitting what the controller has not written', () => {
    const facts = groupOverview(group({ status: undefined }))
    expect(facts.find((fact) => fact.label === '组 UID')?.value).toBe('—')
    expect(facts.find((fact) => fact.label === '环境')?.value).toBe('—')
    expect(facts.find((fact) => fact.label === '手动添加')?.value).toBe('0')
  })

  it('labels the environment and the mode in the console words', () => {
    expect(environmentLabel('prod')).toBe('生产')
    expect(environmentLabel('staging')).toBe('预发')
    expect(environmentLabel('dev')).toBe('开发')
    expect(environmentLabel('edge-zone')).toBe('edge-zone')
    expect(environmentLabel(undefined)).toBe('—')
    expect(groupModeLabel('sandbox')).toBe('沙箱')
    expect(groupModeLabel(undefined)).toBe('读取与申请')
    expect(groupModeLabel('readonly', true)).toBe('只读')
    const restrictedFacts = groupOverview(group({ spec: { cluster: 'pivot-cluster', agent: { defaultMode: 'readonly' } } }), true)
    expect(restrictedFacts.find((fact) => fact.label === '默认会话模式')?.value).toBe('只读')
  })

  it('labels the phase', () => {
    expect(groupPhaseLabel('Ready')).toBe('就绪')
    expect(groupPhaseLabel('Degraded')).toBe('降级')
    expect(groupPhaseLabel(undefined)).toBe('未知')
  })

  it('treats a group with no declared or derived members as empty', () => {
    expect(groupIsEmpty(group())).toBe(false)
    expect(groupIsEmpty(group({ status: { phase: 'Pending', members: { declared: 0, derived: 0, unlabelledWarnings: 0 } } }))).toBe(true)
    expect(groupIsEmpty(group({ status: { phase: 'Ready', members: { declared: 0, derived: 2, unlabelledWarnings: 0 } } }))).toBe(false)
  })

  it('normalizes one status model for the list and detail header', () => {
    expect(groupStatus(group())).toEqual({ phase: 'Ready', label: '就绪', tone: 'success' })
    expect(groupStatus(group({ status: { phase: 'Pending', members: { declared: 0, derived: 0 } } }))).toEqual({
      phase: 'Empty',
      label: '空组',
      tone: 'warning',
    })
    expect(groupStatus(group({ status: { phase: 'Pending', members: { declared: 1, derived: 0 } } }))).toEqual({
      phase: 'Pending',
      label: '等待中',
      tone: 'warning',
    })
    expect(groupStatus(group({ status: { phase: 'Degraded', members: { declared: 1, derived: 0 } } }))).toEqual({
      phase: 'Degraded',
      label: '降级',
      tone: 'danger',
    })
  })

  it('defaults a non-empty group without a phase and keeps a future phase visible', () => {
    expect(groupStatus(group({ status: { members: { declared: 1, derived: 0 } } }))).toEqual({
      phase: 'Pending',
      label: '等待中',
      tone: 'warning',
    })
    expect(
      groupStatus(group({ status: { phase: 'FuturePhase' as AgentResourceGroupPhase, members: { declared: 1, derived: 0 } } })),
    ).toEqual({ phase: 'Unknown', label: 'FuturePhase', tone: 'neutral' })
  })

  it('does not repeat the object name as a subtitle', () => {
    expect(groupSubtitle(group({ spec: { cluster: 'pivot-cluster', displayName: '在线商城' } }))).toBe('在线商城')
    // The API copies the object name into displayName when nobody gave a title;
    // printing that again under the name would duplicate the row.
    expect(groupSubtitle(group({ spec: { cluster: 'pivot-cluster', displayName: 'shop-agents' } }))).toBe('')
    expect(
      groupSubtitle(
        group({
          metadata: { name: 'cube-dev', namespace: 'test-gym' },
          spec: { cluster: 'pivot-cluster', displayName: 'cube-dev', description: 'cube-dev' },
        }),
      ),
    ).toBe('')
    expect(
      groupSubtitle(
        group({
          metadata: { name: 'cube-dev', namespace: 'test-gym' },
          spec: { cluster: 'pivot-cluster', displayName: 'cube-dev', description: '开发验证组' },
        }),
      ),
    ).toBe('开发验证组')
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

  it("reads a Pending group's reason in the console language", () => {
    const condition = {
      type: 'Ready',
      status: 'False',
      reason: 'NoMembers',
      message: 'nothing has been declared into this group yet, so its members reach nothing',
    }
    expect(groupConditionMessage(condition)).toContain('还没有成员')
    expect(groupConditionMessage(condition)).toContain('添加成员')
    expect(groupConditionMessage(condition)).not.toContain('nothing has been declared')
  })

  it('keeps the controller identifier beside the console word', () => {
    expect(groupConditionTypeLabel('Ready')).toBe('就绪（Ready）')
    expect(groupConditionReasonLabel('NoMembers')).toBe('尚无成员（NoMembers）')
    expect(groupConditionTypeLabel('FutureCondition')).toBe('FutureCondition')
    expect(groupConditionReasonLabel('')).toBe('—')
  })

  it('marks a stripped-membership finding as abnormal rather than success', () => {
    const stripped = { type: 'MembershipStripped', status: 'True', reason: 'MemberLostLabel' }
    const allLabelled = { type: 'MembershipStripped', status: 'False', reason: 'AllMembersLabelled' }
    expect(groupConditionHealthy(stripped)).toBe(false)
    expect(groupConditionStatusLabel(stripped)).toBe('异常')
    expect(groupConditionHealthy(allLabelled)).toBe(true)
    expect(groupConditionStatusLabel(allLabelled)).toBe('正常')
    expect(groupConditionStatusLabel({ type: 'Ready', status: 'False' })).toBe('异常')
    expect(groupConditionHealthy({ type: 'FutureCondition', status: 'True' })).toBeUndefined()
    expect(groupConditionStatusLabel({ type: 'FutureCondition', status: 'True' })).toBe('True')
  })

  it('keeps the controller detail that names the objects to inspect', () => {
    const lost = {
      type: 'MembershipStripped',
      status: 'True',
      reason: 'MemberLostLabel',
      message: '1 declared member(s) no longer carry the label: Deployment demo/web',
    }
    expect(groupConditionMessage(lost)).toContain('丢失了本组标签')
    expect(groupConditionDetail(lost)).toBe(lost.message)
    expect(groupConditionDetail({ type: 'Ready', status: 'False', reason: 'NoMembers', message: 'nothing yet' })).toBe('')
  })

  it('falls back to the controller message for a reason the console does not know', () => {
    const future = { type: 'Ready', status: 'False', reason: 'FutureReason', message: 'something new happened' }
    expect(groupConditionMessage(future)).toBe('something new happened')
  })
})
