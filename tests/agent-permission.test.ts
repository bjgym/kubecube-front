import { describe, expect, it } from 'vitest'
import { baselinePermissionForGroup, isBaselinePermission, isPausedBaseline, sessionGrantsForSession } from '@/domain/agent-permission'
import type { AgentPermission, AgentSession, ResourceGroup } from '@/types/agent'

const group: ResourceGroup = {
  metadata: { name: 'shop-web', namespace: 'online-shop', uid: 'group-uid' },
  spec: { cluster: 'production-shanghai' },
  status: { groupUID: 'group-uid' },
}

const session: AgentSession = {
  metadata: { name: 'sess-a', namespace: 'online-shop', uid: 'session-a-uid' },
  spec: {
    owner: { user: 'admin' },
    groupRef: { name: 'shop-web', uid: 'group-uid', cluster: 'production-shanghai', namespace: 'online-shop' },
  },
}

function permission(name: string, overrides: Partial<AgentPermission['spec']> = {}, patch: Partial<AgentPermission> = {}): AgentPermission {
  return {
    metadata: { name, namespace: 'online-shop', uid: `uid-${name}` },
    spec: { cluster: 'production-shanghai', effect: 'Allow', source: 'Manual', ...overrides },
    status: { phase: 'Active' },
    ...patch,
  }
}

describe('agent authorization ownership', () => {
  it('selects the group baseline by group UID and ignores other groups', () => {
    const baseline = permission(
      'baseline-shop-web',
      { source: 'Baseline', groupRef: session.spec.groupRef },
      { status: { phase: 'Active' } },
    )
    const other = permission(
      'baseline-other',
      { source: 'Baseline', groupRef: { ...session.spec.groupRef, name: 'other', uid: 'other-uid' } },
      { status: { phase: 'Active' } },
    )

    expect(
      baselinePermissionForGroup(
        [permission('session-grant', { sessionRef: { name: 'sess-a', namespace: 'online-shop', uid: 'session-a-uid' } }), baseline, other],
        group,
      ),
    ).toBe(baseline)
    expect(isBaselinePermission(baseline)).toBe(true)
    expect(isBaselinePermission(permission('manual-grant'))).toBe(false)
  })

  it('reads a paused baseline from its annotation', () => {
    const baseline = permission(
      'baseline-shop-web',
      { source: 'Baseline', groupRef: session.spec.groupRef },
      {
        metadata: {
          name: 'baseline-shop-web',
          namespace: 'online-shop',
          annotations: { 'kubecube.io/agent-baseline-paused': 'true' },
        },
      },
    )
    expect(isPausedBaseline(baseline)).toBe(true)
  })

  it('selects only the extra grants that name the session, never the baseline or another session', () => {
    const baseline = permission(
      'baseline-shop-web',
      { source: 'Baseline', groupRef: session.spec.groupRef },
      { status: { phase: 'Active' } },
    )
    const mine = permission('perm-a', { sessionRef: { name: 'sess-a', namespace: 'online-shop', uid: 'session-a-uid' } })
    const other = permission('perm-b', { sessionRef: { name: 'sess-b', namespace: 'online-shop', uid: 'session-b-uid' } })
    const legacyMine = permission('perm-legacy', { sessionRef: { name: 'sess-a', namespace: 'online-shop' } })

    expect(sessionGrantsForSession([baseline, mine, other, legacyMine], session).map((item) => item.metadata.name)).toEqual([
      'perm-a',
      'perm-legacy',
    ])
  })
})
