import { describe, expect, it } from 'vitest'
import {
  canConfigureSessionPolicy,
  defaultApprovalMemberKey,
  defaultApprovalMemberOptions,
  defaultApprovalToolsForKinds,
  findSessionPolicy,
  sessionPolicyContextOf,
  sessionPolicyDraftError,
  sessionPolicyDraftFrom,
  sessionPolicySpecFromDraft,
  type SessionModificationPolicyDraft,
  type SessionPolicyContext,
} from '@/domain/agent-session-policy'
import { modificationDecisionTimeoutError, modificationToolsForKind } from '@/domain/agent-modification'
import type { AgentMemberView, AgentModificationDefaultApprovedMember, AgentModificationPolicy, AgentSession } from '@/types/agent'

const at = '2026-12-19T10:00:00Z'

const session: AgentSession = {
  metadata: { name: 'sess-audit-readonly', namespace: 'online-shop', uid: 'sess-audit-readonly-uid' },
  spec: {
    owner: { user: 'admin' },
    groupRef: { name: 'shop-web', namespace: 'online-shop', cluster: 'production-shanghai', uid: 'group-uid' },
    mode: 'readonly',
  },
}

const context: SessionPolicyContext = {
  owner: 'admin',
  namespace: 'online-shop',
  name: 'sess-audit-readonly',
  uid: 'sess-audit-readonly-uid',
  cluster: 'production-shanghai',
}

function policy(overrides: Partial<AgentModificationPolicy> = {}): AgentModificationPolicy {
  return {
    metadata: { name: 'map-session-seeded', namespace: 'kubecube-system', uid: 'policy-uid', creationTimestamp: at },
    spec: {
      scope: 'session',
      owner: 'admin',
      sessionRef: { namespace: 'online-shop', name: 'sess-audit-readonly', uid: 'sess-audit-readonly-uid' },
      defaultAction: 'Manual',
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
    },
    ...overrides,
  }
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

describe('session policy context and lookup', () => {
  it('builds the binding context from the session metadata and group cluster', () => {
    expect(sessionPolicyContextOf(session, 'production-shanghai')).toEqual(context)
  })

  it('finds the policy by session UID and falls back to namespace/name', () => {
    const seeded = policy()
    const adminPolicy = policy({
      metadata: { ...seeded.metadata, name: 'map-platform', uid: 'platform-uid' },
      spec: { scope: 'platform', defaultAction: 'Manual' },
    })
    expect(findSessionPolicy([adminPolicy, seeded], session, 'admin')).toBe(seeded)
    expect(findSessionPolicy([adminPolicy, seeded], session)).toBe(seeded)

    // A policy that names another owner is not this session's editable policy.
    expect(findSessionPolicy([seeded], session, 'other-user')).toBeUndefined()

    // A reference without the UID still matches the session's namespace/name.
    const byName = policy({
      spec: {
        ...seeded.spec,
        sessionRef: { namespace: 'online-shop', name: 'sess-audit-readonly' },
      },
    })
    expect(findSessionPolicy([byName], session, 'admin')).toBe(byName)

    // Another session's policy does not match.
    const other = policy({
      spec: { ...seeded.spec, sessionRef: { namespace: 'online-shop', name: 'sess-other', uid: 'other-uid' } },
    })
    expect(findSessionPolicy([other], session, 'admin')).toBeUndefined()
  })

  it('lets only the session owner configure a session policy outside restricted grain', () => {
    expect(canConfigureSessionPolicy(session, 'admin')).toBe(true)
    expect(canConfigureSessionPolicy(session, 'ai-assistant')).toBe(false)
    expect(canConfigureSessionPolicy(session, '')).toBe(false)
    expect(canConfigureSessionPolicy(session, 'admin', true)).toBe(false)
  })
})

describe('session policy draft and spec', () => {
  it('reads an existing policy into editable state and defaults an absent one', () => {
    const existing = policy()
    expect(sessionPolicyDraftFrom(existing)).toEqual({
      defaultAction: 'Manual',
      decisionTimeout: '10m',
      allowedTools: ['request_scale_workload', 'request_set_container_image'],
      members: existing.spec.defaultApprovedMembers,
    })
    expect(sessionPolicyDraftFrom()).toEqual({
      defaultAction: 'Manual',
      decisionTimeout: '',
      allowedTools: [],
      members: [],
    })
    expect(
      sessionPolicyDraftFrom(policy({ spec: { ...existing.spec, defaultAction: 'Reject', defaultApprovedMembers: [] } })).defaultAction,
    ).toBe('Reject')
  })

  it('builds a create/update spec with required identity and only non-empty optionals', () => {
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
      context,
    )
    expect(spec).toEqual({
      scope: 'session',
      owner: 'admin',
      sessionRef: { namespace: 'online-shop', name: 'sess-audit-readonly', uid: 'sess-audit-readonly-uid' },
      defaultAction: 'Manual',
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
  })

  it('omits empty optionals so an update clears them instead of keeping old values', () => {
    const cleared = sessionPolicySpecFromDraft(draft({ defaultAction: 'Manual', decisionTimeout: '  ' }), context)
    expect(cleared).toEqual({
      scope: 'session',
      owner: 'admin',
      sessionRef: { namespace: 'online-shop', name: 'sess-audit-readonly', uid: 'sess-audit-readonly-uid' },
      defaultAction: 'Manual',
    })
    expect(cleared).not.toHaveProperty('defaultApprovedMembers')
    expect(cleared).not.toHaveProperty('allowedTools')
    expect(cleared).not.toHaveProperty('decisionTimeout')
    expect(cleared).not.toHaveProperty('tenant')
    expect(cleared).not.toHaveProperty('project')
  })

  it('blocks Reject combined with default-approved members and reports why', () => {
    const error = sessionPolicyDraftError(draft({ defaultAction: 'Reject', members: [deploymentMember] }), context)
    expect(error).toContain('默认处理为立即拒绝时不能同时配置默认审批组员')
    expect(sessionPolicyDraftError(draft({ defaultAction: 'Manual', members: [deploymentMember] }), context)).toBe('')
  })

  it('validates timeout format and bounds client-side', () => {
    expect(sessionPolicyDraftError(draft({ decisionTimeout: '10m' }), context)).toBe('')
    expect(sessionPolicyDraftError(draft({ decisionTimeout: '1m' }), context)).toBe('')
    expect(sessionPolicyDraftError(draft({ decisionTimeout: '1h30m' }), context)).toBe('')
    expect(sessionPolicyDraftError(draft({ decisionTimeout: '30s' }), context)).toContain('1 分钟到 24 小时')
    expect(sessionPolicyDraftError(draft({ decisionTimeout: '25h' }), context)).toContain('1 分钟到 24 小时')
    expect(sessionPolicyDraftError(draft({ decisionTimeout: 'soon' }), context)).toContain('格式')
    expect(modificationDecisionTimeoutError('bad')).toContain('格式')
    expect(modificationDecisionTimeoutError('')).toBe('')
  })

  it('rejects missing session identity, unsupported kinds, empty tools, DaemonSet scale and allowlist violations', () => {
    expect(sessionPolicyDraftError(draft(), { ...context, owner: '' })).toContain('所有者')
    expect(sessionPolicyDraftError(draft(), { ...context, uid: '' })).toContain('UID')
    expect(sessionPolicyDraftError(draft({ members: [{ ...deploymentMember, kind: 'ConfigMap' }] }), context)).toContain('不受支持')
    expect(sessionPolicyDraftError(draft({ members: [{ ...deploymentMember, tools: [] }] }), context)).toContain('至少需要授权一个修改工具')
    expect(
      sessionPolicyDraftError(draft({ members: [{ ...deploymentMember, kind: 'DaemonSet', tools: ['request_scale_workload'] }] }), context),
    ).toContain('不支持工具')
    expect(sessionPolicyDraftError(draft({ allowedTools: ['request_restart_workload'], members: [deploymentMember] }), context)).toContain(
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
        context,
      ),
    ).toContain('重复添加')
    expect(
      sessionPolicyDraftError(
        draft({
          members: Array.from({ length: 33 }, (_, index) => ({ ...deploymentMember, name: `shop-${index}` })),
        }),
        context,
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
  it('offers only declared apps/v1 workloads and excludes members already configured', () => {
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
