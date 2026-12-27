import { describe, expect, it } from 'vitest'
import {
  canConfigureSessionPolicy,
  defaultApprovalMemberKey,
  defaultApprovalMemberOptions,
  defaultApprovalToolsForKinds,
  ownedSessionPolicySources,
  sessionDefaultApprovalCount,
  sessionHasModificationApproval,
  sessionPolicyContextOf,
  sessionPolicyDraftError,
  sessionPolicyDraftFrom,
  sessionPolicyTagLabel,
  sessionPolicySpecFromDraft,
  type SessionModificationPolicyDraft,
  type SessionPolicyContext,
} from '@/domain/agent-session-policy'
import { modificationDecisionTimeoutError, modificationToolsForKind, sessionModificationApprovalIsEmpty } from '@/domain/agent-modification'
import type { AgentMemberView, AgentModificationDefaultApprovedMember, AgentSession, AgentSessionModificationApproval } from '@/types/agent'

const at = '2026-12-19T10:00:00Z'

const embeddedApproval: AgentSessionModificationApproval = {
  defaultAction: 'Manual',
  autoApprovedKinds: [],
  decisionTimeout: '10m',
  allowedTools: ['request_scale_workload', 'request_set_container_image'],
  defaultApprovedMembers: [
    {
      cluster: 'production-shanghai',
      namespace: 'online-shop',
      kind: 'Deployment',
      name: 'shop-web',
      uid: 'deployment-shop-web',
      tools: ['request_scale_workload', 'request_set_container_image'],
    },
  ],
}

const session: AgentSession = {
  metadata: { name: 'sess-audit-readonly', namespace: 'online-shop', uid: 'sess-audit-readonly-uid', creationTimestamp: at },
  spec: {
    owner: { user: 'admin' },
    groupRef: { name: 'shop-web', namespace: 'online-shop', cluster: 'production-shanghai', uid: 'group-uid' },
    mode: 'readonly',
    modificationApproval: embeddedApproval,
  },
}

const context: SessionPolicyContext = {
  owner: 'admin',
  namespace: 'online-shop',
  name: 'sess-audit-readonly',
  uid: 'sess-audit-readonly-uid',
  cluster: 'production-shanghai',
}

const deploymentMember: AgentModificationDefaultApprovedMember = {
  cluster: 'production-shanghai',
  namespace: 'online-shop',
  kind: 'Deployment',
  name: 'shop-web',
  uid: '',
  tools: ['request_scale_workload', 'request_set_container_image'],
}

const draft = (overrides: Partial<SessionModificationPolicyDraft> = {}): SessionModificationPolicyDraft => ({
  defaultAction: 'Manual',
  autoApprovedKinds: [],
  decisionTimeout: '',
  allowedTools: [],
  members: [],
  ...overrides,
})

function memberView(overrides: Partial<AgentMemberView> = {}): AgentMemberView {
  return {
    apiVersion: 'apps/v1',
    kind: 'Deployment',
    name: 'shop-web',
    class: 'declared',
    ...overrides,
  }
}

describe('embedded session policy context and helpers', () => {
  it('builds the session coordinates from session metadata and group cluster', () => {
    expect(sessionPolicyContextOf(session, 'production-shanghai')).toEqual(context)
  })

  it('reads presence and default-approved counts directly from the session', () => {
    expect(sessionHasModificationApproval(session)).toBe(true)
    expect(sessionDefaultApprovalCount(session)).toBe(1)
    expect(sessionHasModificationApproval({ ...session, spec: { ...session.spec, modificationApproval: undefined } })).toBe(false)
    expect(sessionDefaultApprovalCount({ ...session, spec: { ...session.spec, modificationApproval: undefined } })).toBe(0)
    expect(
      sessionHasModificationApproval({ ...session, spec: { ...session.spec, modificationApproval: { decisionTimeout: '10m' } } }),
    ).toBe(true)
  })

  it('normalizes default-only values to absent while keeping an explicit Reject', () => {
    expect(sessionModificationApprovalIsEmpty(undefined)).toBe(true)
    expect(sessionModificationApprovalIsEmpty({})).toBe(true)
    expect(sessionModificationApprovalIsEmpty({ defaultAction: 'Manual' })).toBe(true)
    expect(sessionModificationApprovalIsEmpty({ defaultAction: 'Manual', allowedTools: [], defaultApprovedMembers: [] })).toBe(true)
    expect(sessionModificationApprovalIsEmpty({ defaultAction: 'Reject' })).toBe(false)
    expect(sessionModificationApprovalIsEmpty({ decisionTimeout: '10m' })).toBe(false)
    expect(sessionModificationApprovalIsEmpty({ allowedTools: ['request_scale_workload'] })).toBe(false)
    expect(sessionModificationApprovalIsEmpty({ defaultApprovedMembers: [deploymentMember] })).toBe(false)
  })

  it('labels type switches, concrete grants and advanced-only policies distinctly', () => {
    const withApproval = (modificationApproval: AgentSessionModificationApproval): AgentSession => ({
      ...session,
      spec: { ...session.spec, modificationApproval },
    })
    expect(sessionPolicyTagLabel(withApproval({ autoApprovedKinds: ['Deployment'] }))).toBe('免审批 1 类')
    expect(sessionPolicyTagLabel(withApproval({ defaultApprovedMembers: [deploymentMember] }))).toBe('默认审批 1 项')
    expect(
      sessionPolicyTagLabel(
        withApproval({
          autoApprovedKinds: ['Deployment'],
          defaultApprovedMembers: [{ ...deploymentMember, kind: 'StatefulSet', name: 'shop-db' }],
        }),
      ),
    ).toBe('免审批 1 类 · 指定资源 1 项')
    expect(sessionPolicyTagLabel(withApproval({ decisionTimeout: '10m' }))).toBe('审批策略已配置')
    expect(sessionPolicyTagLabel(withApproval({ allowedTools: ['request_scale_workload'] }))).toBe('审批策略已配置')
    expect(sessionPolicyTagLabel({ ...session, spec: { ...session.spec, modificationApproval: undefined } })).toBeNull()
  })

  it('lets only the session owner configure its embedded policy outside restricted grain', () => {
    expect(canConfigureSessionPolicy(session, 'admin')).toBe(true)
    expect(canConfigureSessionPolicy(session, 'ai-assistant')).toBe(false)
    expect(canConfigureSessionPolicy(session, '')).toBe(false)
    expect(canConfigureSessionPolicy(session, 'admin', true)).toBe(false)
  })

  it('offers only the caller’s own sessions as inheritance sources, terminal records included', () => {
    const other: AgentSession = {
      ...session,
      metadata: { name: 'sess-other', namespace: 'online-shop', uid: 'sess-other-uid', creationTimestamp: at },
      spec: { ...session.spec, owner: { user: 'ai-assistant' } },
    }
    const terminal: AgentSession = {
      ...session,
      metadata: { name: 'sess-old', namespace: 'online-shop', uid: 'sess-old-uid', creationTimestamp: at },
      status: { phase: 'Revoked' },
    }
    expect(ownedSessionPolicySources([session, other, terminal], 'admin').map((entry) => entry.metadata.name)).toEqual([
      'sess-audit-readonly',
      'sess-old',
    ])
    expect(ownedSessionPolicySources([session, other, terminal], '')).toEqual([])
  })
})

describe('session policy draft and embedded spec', () => {
  it('reads an embedded policy into editable state and defaults an absent one', () => {
    expect(sessionPolicyDraftFrom(embeddedApproval)).toEqual({
      defaultAction: 'Manual',
      autoApprovedKinds: [],
      decisionTimeout: '10m',
      allowedTools: ['request_scale_workload', 'request_set_container_image'],
      members: embeddedApproval.defaultApprovedMembers,
    })
    expect(sessionPolicyDraftFrom()).toEqual({
      defaultAction: 'Manual',
      autoApprovedKinds: [],
      decisionTimeout: '',
      allowedTools: [],
      members: [],
    })
    expect(sessionPolicyDraftFrom({ defaultAction: 'Reject' }).defaultAction).toBe('Reject')
  })

  it('copies member and tool arrays so editing an inheritance draft never mutates its source', () => {
    const copy = sessionPolicyDraftFrom(embeddedApproval)
    copy.allowedTools.push('request_delete_workload')
    copy.members[0]!.tools.push('request_delete_workload')
    copy.members[0]!.name = 'changed'
    expect(embeddedApproval.allowedTools).toEqual(['request_scale_workload', 'request_set_container_image'])
    expect(embeddedApproval.defaultApprovedMembers?.[0]?.tools).toEqual(['request_scale_workload', 'request_set_container_image'])
    expect(embeddedApproval.defaultApprovedMembers?.[0]?.name).toBe('shop-web')
  })

  it('builds the embedded spec without any separate policy object identity', () => {
    const spec = sessionPolicySpecFromDraft(
      draft({
        defaultAction: 'Manual',
        decisionTimeout: ' 10m ',
        allowedTools: ['request_scale_workload', 'request_set_container_image'],
        members: [
          { ...deploymentMember, uid: 'deployment-shop-web', tools: ['request_scale_workload'] },
          { ...deploymentMember, name: 'shop-web-new', uid: '', tools: ['request_set_container_image'] },
        ],
      }),
    )
    expect(spec).toEqual({
      decisionTimeout: '10m',
      allowedTools: ['request_scale_workload', 'request_set_container_image'],
      defaultApprovedMembers: [
        {
          cluster: 'production-shanghai',
          namespace: 'online-shop',
          kind: 'Deployment',
          name: 'shop-web',
          uid: 'deployment-shop-web',
          tools: ['request_scale_workload'],
        },
        {
          cluster: 'production-shanghai',
          namespace: 'online-shop',
          kind: 'Deployment',
          name: 'shop-web-new',
          uid: '',
          tools: ['request_set_container_image'],
        },
      ],
    })
    expect(spec).not.toHaveProperty('scope')
    expect(spec).not.toHaveProperty('owner')
    expect(spec).not.toHaveProperty('sessionRef')
    expect(spec).not.toHaveProperty('tenant')
    expect(spec).not.toHaveProperty('project')
  })

  it('sends {} for a cleared/default-only policy and keeps an explicit Reject', () => {
    expect(sessionPolicySpecFromDraft(draft({ defaultAction: 'Manual', decisionTimeout: '  ' }))).toEqual({})
    expect(sessionPolicySpecFromDraft(draft({ defaultAction: 'Reject' }))).toEqual({ defaultAction: 'Reject' })
    expect(sessionPolicySpecFromDraft(draft({ allowedTools: ['request_restart_workload'] }))).toEqual({
      allowedTools: ['request_restart_workload'],
    })
  })

  it('includes resource-type auto approval in the draft spec and rejects incompatible combinations', () => {
    expect(sessionPolicySpecFromDraft(draft({ autoApprovedKinds: ['Deployment'] }))).toEqual({
      autoApprovedKinds: ['Deployment'],
    })
    expect(sessionPolicyDraftError(draft({ autoApprovedKinds: ['Deployment'] }))).toBe('')
    expect(sessionPolicyDraftError(draft({ defaultAction: 'Reject', autoApprovedKinds: ['Deployment'] }))).toContain(
      '不能同时配置默认审批组员或免审批资源类型',
    )
    expect(sessionPolicyDraftError(draft({ autoApprovedKinds: ['Deployment', 'Deployment'] }))).toContain('重复')
    expect(sessionPolicyDraftError(draft({ autoApprovedKinds: ['DaemonSet'], allowedTools: ['request_scale_workload'] }))).toContain(
      '没有可用工具',
    )
    expect(sessionPolicyDraftError(draft({ autoApprovedKinds: ['Deployment'], members: [deploymentMember] }))).toContain('已设为免审批')
    expect(
      sessionDefaultApprovalCount({
        ...session,
        spec: { ...session.spec, modificationApproval: { autoApprovedKinds: ['Deployment', 'DaemonSet'] } },
      }),
    ).toBe(2)
    expect(sessionModificationApprovalIsEmpty({ autoApprovedKinds: ['Deployment'] })).toBe(false)
  })

  it('blocks Reject combined with default-approved members and reports why', () => {
    const error = sessionPolicyDraftError(draft({ defaultAction: 'Reject', members: [deploymentMember] }))
    expect(error).toContain('默认处理为立即拒绝时不能同时配置默认审批组员或免审批资源类型')
    expect(sessionPolicyDraftError(draft({ defaultAction: 'Manual', members: [deploymentMember] }))).toBe('')
  })

  it('validates timeout format and bounds client-side', () => {
    expect(sessionPolicyDraftError(draft({ decisionTimeout: '10m' }))).toBe('')
    expect(sessionPolicyDraftError(draft({ decisionTimeout: '1m' }))).toBe('')
    expect(sessionPolicyDraftError(draft({ decisionTimeout: '1h30m' }))).toBe('')
    expect(sessionPolicyDraftError(draft({ decisionTimeout: '30s' }))).toContain('1 分钟到 24 小时')
    expect(sessionPolicyDraftError(draft({ decisionTimeout: '25h' }))).toContain('1 分钟到 24 小时')
    expect(sessionPolicyDraftError(draft({ decisionTimeout: 'soon' }))).toContain('格式')
    expect(modificationDecisionTimeoutError('bad')).toContain('格式')
    expect(modificationDecisionTimeoutError('')).toBe('')
  })

  it('rejects unsupported kinds, empty tools, DaemonSet scale and allowlist violations', () => {
    expect(sessionPolicyDraftError(draft({ members: [{ ...deploymentMember, kind: 'ConfigMap' }] }))).toContain('不受支持')
    expect(sessionPolicyDraftError(draft({ members: [{ ...deploymentMember, tools: [] }] }))).toContain('至少需要授权一个修改工具')
    expect(
      sessionPolicyDraftError(draft({ members: [{ ...deploymentMember, kind: 'DaemonSet', tools: ['request_scale_workload'] }] })),
    ).toContain('不支持工具')
    expect(sessionPolicyDraftError(draft({ allowedTools: ['request_restart_workload'], members: [deploymentMember] }))).toContain(
      '不在允许的修改工具内',
    )
    expect(
      sessionPolicyDraftError(
        draft({
          members: [
            { ...deploymentMember, name: 'shop-web-1' },
            { ...deploymentMember, name: 'shop-web-1' },
          ],
        }),
      ),
    ).toContain('重复添加')
    expect(
      sessionPolicyDraftError(
        draft({
          members: Array.from({ length: 33 }, (_, index) => ({ ...deploymentMember, name: `shop-${index}` })),
        }),
      ),
    ).toContain('最多配置 32')
  })

  it('maps member kinds to the tools the backend accepts', () => {
    expect(modificationToolsForKind('Deployment')).toEqual([
      'request_scale_workload',
      'request_set_container_image',
      'request_restart_workload',
      'request_delete_workload',
    ])
    expect(modificationToolsForKind('StatefulSet')).toEqual(modificationToolsForKind('Deployment'))
    expect(modificationToolsForKind('DaemonSet')).toEqual([
      'request_set_container_image',
      'request_restart_workload',
      'request_delete_workload',
    ])
    expect(modificationToolsForKind('ConfigMap')).toEqual([])
  })

  it('computes the tools for a multi-member selection and narrows by allowedTools', () => {
    expect(defaultApprovalToolsForKinds([])).toEqual([])
    expect(defaultApprovalToolsForKinds(['Deployment'])).toEqual(modificationToolsForKind('Deployment'))
    expect(defaultApprovalToolsForKinds(['DaemonSet'])).toEqual(modificationToolsForKind('DaemonSet'))
    expect(defaultApprovalToolsForKinds(['Deployment', 'DaemonSet'])).toEqual(modificationToolsForKind('DaemonSet'))
    expect(defaultApprovalToolsForKinds(['Deployment'], ['request_restart_workload', 'request_delete_workload'])).toEqual([
      'request_restart_workload',
      'request_delete_workload',
    ])
    expect(defaultApprovalToolsForKinds(['DaemonSet'], ['request_scale_workload'])).toEqual([])
  })
})

describe('default-approved member options', () => {
  it('offers apps/v1 workload members from declared and derived rows and excludes members already configured', () => {
    const declared = [
      memberView({ kind: 'ConfigMap', name: 'shop-config' }),
      memberView({ kind: 'StatefulSet', name: 'redis-cart' }),
      memberView({ kind: 'DaemonSet', name: 'node-log-collector' }),
      memberView({ kind: 'Deployment', name: 'shop-web' }),
      memberView({ kind: 'Deployment', name: 'shop-web-canary' }),
      memberView({ kind: 'Deployment', name: 'shop-web-api', apiVersion: 'v1' }),
      memberView({ kind: 'Deployment', name: 'shop-web-derived', class: 'derived' }),
    ]
    const options = defaultApprovalMemberOptions(declared, { cluster: 'production-shanghai', namespace: 'online-shop' }, [
      {
        cluster: 'production-shanghai',
        namespace: 'online-shop',
        kind: 'Deployment',
        name: 'shop-web',
        uid: 'deployment-shop-web',
        tools: ['request_scale_workload'],
      },
    ])
    expect(options.map((option) => option.label)).toEqual([
      'Deployment / shop-web-canary',
      'Deployment / shop-web-derived',
      'StatefulSet / redis-cart',
      'DaemonSet / node-log-collector',
    ])
    // A mismatched existing cluster does not exclude the declared member.
    const otherCluster = defaultApprovalMemberOptions(
      [memberView({ kind: 'Deployment', name: 'shop-web' })],
      { cluster: 'production-shanghai', namespace: 'online-shop' },
      [
        {
          cluster: 'other-cluster',
          namespace: 'online-shop',
          kind: 'Deployment',
          name: 'shop-web',
          uid: 'deployment-shop-web',
          tools: ['request_scale_workload'],
        },
      ],
    )
    expect(otherCluster.map((option) => option.key)).toEqual(['production-shanghai/online-shop/Deployment/shop-web'])
  })

  it('uses the group namespace when a declared row omits it and deduplicates rows', () => {
    const options = defaultApprovalMemberOptions(
      [
        memberView({ kind: 'Deployment', name: 'shop-web', namespace: undefined }),
        memberView({ kind: 'Deployment', name: 'shop-web', namespace: 'online-shop' }),
      ],
      { cluster: 'production-shanghai', namespace: 'online-shop' },
    )
    expect(options).toHaveLength(1)
    expect(options[0]).toMatchObject({
      cluster: 'production-shanghai',
      namespace: 'online-shop',
      kind: 'Deployment',
      name: 'shop-web',
      label: 'Deployment / shop-web',
      key: defaultApprovalMemberKey({ cluster: 'production-shanghai', namespace: 'online-shop', kind: 'Deployment', name: 'shop-web' }),
    })
  })
})
