import { describe, expect, it } from 'vitest'
import type { AgentHelmReleaseBinding, AgentOperationLimit, AgentReadPolicy, ResourceGroup } from '@/types/agent'
import {
  cleanEnvironmentPolicy,
  cleanOperationLimits,
  cleanReadPolicy,
  groupReadSummary,
  policyPanelWritable,
  readPolicyFields,
} from './GroupAccessPolicy'
import { withoutHelmBinding } from './HelmBindingDialog'
import { baselineStatus } from './GroupDefaultScope'

/**
 * The group policy panel writes three arrays on one object, and each has a
 * shape the group validator refuses when it is wrong: a read class listed
 * twice, the same operation capped twice, a capability on both sides of the
 * environment policy. Every one of those is checked here, because the panel
 * must send a refused patch only when a human typed something the server can
 * explain, never because the form normalized a value into an invalid one.
 */
describe('the group read policy the panel submits', () => {
  it('keeps one entry per class, in the console order, and drops unknown ones', () => {
    expect(cleanReadPolicy({ allowMembers: true, contents: ['logs', 'basic', 'logs', 'not-a-class'] })).toEqual({
      allowMembers: true,
      contents: ['basic', 'logs'],
    })
  })

  it('keeps the empty serializer shape and lets an enabled policy return to system defaults', () => {
    expect(cleanReadPolicy(null)).toEqual({ allowMembers: false, contents: [] })
    expect(cleanReadPolicy({ allowMembers: true, contents: [] }, { allowMembers: true, contents: ['logs'] })).toEqual({
      allowMembers: true,
      contents: [],
    })
    expect(cleanReadPolicy(readPolicyFields(), {})).toEqual({ allowMembers: true, contents: [] })
  })

  it('keeps a disabled rule explicit even when no content was selected', () => {
    // The server treats empty contents as the legacy default, ignoring allowMembers.
    expect(cleanReadPolicy({ allowMembers: false, contents: [] })).toEqual({ allowMembers: false, contents: ['basic', 'events', 'logs'] })
    expect(cleanReadPolicy({ allowMembers: false, contents: ['events'] })).toEqual({ allowMembers: false, contents: ['events'] })
  })
})

describe('group read policy and baseline status', () => {
  const group = (readPolicy?: AgentReadPolicy): ResourceGroup => ({
    metadata: { name: 'shop' },
    spec: { cluster: 'shanghai', readPolicy },
  })

  it('shows and edits the server defaults for absent and empty policies', () => {
    for (const policy of [undefined, {}, { allowMembers: false, contents: [] }, { allowMembers: true, contents: [] }]) {
      expect(groupReadSummary(group(policy))).toBe('基本信息、事件、日志（系统默认）')
      expect(readPolicyFields(policy)).toEqual({ allowMembers: true, contents: ['basic', 'events', 'logs'] })
    }
  })

  it('applies the member switch to explicit read classes', () => {
    expect(groupReadSummary(group({ contents: ['basic'] }))).toBe('不默认读取组成员')
    expect(groupReadSummary(group({ allowMembers: true, contents: ['events', 'yaml'] }))).toBe('事件、完整 YAML')
  })

  it('distinguishes a manual pause from an inactive baseline', () => {
    expect(baselineStatus(undefined)).toBe('随会话生效')
    const baseline = { metadata: { name: 'baseline-shop' }, spec: { cluster: 'shanghai', effect: 'Allow', source: 'Baseline' } } as const
    expect(baselineStatus({ ...baseline, status: { phase: 'Active' } })).toBe('已启用')
    expect(baselineStatus({ ...baseline, status: { phase: 'Revoked' } })).toBe('随会话生效')
    expect(
      baselineStatus({
        ...baseline,
        metadata: { ...baseline.metadata, annotations: { 'kubecube.io/agent-baseline-paused': 'true' } },
        status: { phase: 'Revoked' },
      }),
    ).toBe('已暂停')
  })
})

describe('the operation ceiling the panel submits', () => {
  it('accepts the operations the group type declares and keeps their order', () => {
    const { limits, problem } = cleanOperationLimits([
      { operation: 'delete', action: 'Deny' },
      { operation: 'scale', action: 'Manual' },
    ])
    expect(problem).toBeNull()
    expect(limits).toEqual([
      { operation: 'delete', action: 'Deny' },
      { operation: 'scale', action: 'Manual' },
    ])
  })

  it('drops a row left empty instead of writing an unnamed operation', () => {
    const { limits, problem } = cleanOperationLimits([{ operation: '', action: 'Deny' }])
    expect(problem).toBeNull()
    expect(limits).toEqual([])
  })

  it('refuses one operation capped twice', () => {
    const duplicates: AgentOperationLimit[] = [
      { operation: 'delete', action: 'Deny' },
      { operation: 'delete', action: 'Manual' },
    ]
    const { problem } = cleanOperationLimits(duplicates)
    expect(problem).toContain('删除')
    expect(problem).toContain('重复设置')
  })

  it('refuses an operation the group cannot cap', () => {
    expect(cleanOperationLimits([{ operation: 'explode', action: 'Deny' }]).problem).toContain('不在资源组可限制的操作范围内')
  })
})

describe('the environment ceiling the panel submits', () => {
  it('keeps both lists as distinct entries', () => {
    const { policy, problem } = cleanEnvironmentPolicy({
      allowedCapabilities: ['status', 'file_read'],
      deniedCapabilities: ['shell', 'shell'],
    })
    expect(problem).toBeNull()
    expect(policy).toEqual({ allowedCapabilities: ['status', 'file_read'], deniedCapabilities: ['shell'] })
  })

  it('refuses a capability on both sides, because denial wins there', () => {
    const { problem } = cleanEnvironmentPolicy({ allowedCapabilities: ['shell'], deniedCapabilities: ['shell'] })
    expect(problem).toContain('执行 Shell')
    expect(problem).toContain('不能同时')
  })

  it('leaves an empty allow list meaning "outside the deny list"', () => {
    const { policy, problem } = cleanEnvironmentPolicy({ deniedCapabilities: ['delete'] })
    expect(problem).toBeNull()
    expect(policy.allowedCapabilities).toEqual([])
  })
})

describe('disassociating a Helm release', () => {
  const kept: AgentHelmReleaseBinding = { cluster: 'c1', namespace: 'ns1', name: 'frontend' }
  const removed: AgentHelmReleaseBinding = { cluster: 'c1', namespace: 'ns1', name: 'nginx' }

  it('removes only the named release and keeps the others', () => {
    expect(withoutHelmBinding([kept, removed], removed)).toEqual([kept])
  })

  it('does not match a release in another namespace or cluster', () => {
    expect(withoutHelmBinding([{ ...removed, namespace: 'ns2' }], removed)).toHaveLength(1)
    expect(withoutHelmBinding([{ ...removed, cluster: 'c2' }], removed)).toHaveLength(1)
    expect(withoutHelmBinding(undefined, removed)).toEqual([])
  })
})

describe('whether the policy panel may be written', () => {
  it('is read-only in a namespace-grain workspace and when the check refuses', () => {
    expect(policyPanelWritable({ restricted: true, access: true, checking: false })).toBe(false)
    expect(policyPanelWritable({ restricted: false, access: false, checking: false })).toBe(false)
  })

  it('stays available while the check is loading or failed, so the server decides', () => {
    expect(policyPanelWritable({ restricted: false, access: undefined, checking: false })).toBe(true)
    expect(policyPanelWritable({ restricted: false, access: undefined, checking: true })).toBe(false)
    expect(policyPanelWritable({ restricted: false, access: true, checking: true })).toBe(false)
  })
})
