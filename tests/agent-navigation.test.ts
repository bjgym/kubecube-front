import { describe, expect, it } from 'vitest'
import {
  AGENT_TAB_OPTIONS,
  agentApprovalFromSearch,
  agentApprovalKindsFor,
  agentDefaultTab,
  agentGrainUnsupportedTab,
  agentGroupFromSearch,
  agentRequestFromSearch,
  agentRequestQuery,
  agentSearchWith,
  agentTabFromSearch,
  agentTabsFor,
  agentTabNeedsCluster,
} from '@/domain/agent-navigation'
import { agentConsolePath, agentGroupDetailPath } from '@/plugins/agent/paths'

const platformAdmin = { platformAdmin: true }
const tenantAdmin = { tenantAdmin: true }
const projectAdmin = { projectAdmin: true }
const reviewer = { reviewer: true }
const owner = {}

describe('agent tabs by identity', () => {
  it('gives every manager the two surfaces', () => {
    for (const identities of [platformAdmin, tenantAdmin, projectAdmin]) {
      expect(agentTabsFor(identities)).toEqual(AGENT_TAB_OPTIONS.map((option) => option.value))
      expect(agentTabsFor(identities)).toEqual(['groups', 'approvals'])
    }
  })

  it('gives a reviewer-only account the approval queue and lands on it', () => {
    expect(agentTabsFor(reviewer)).toEqual(['approvals'])
    expect(agentDefaultTab(reviewer)).toBe('approvals')
    expect(agentTabFromSearch('', reviewer)).toBe('approvals')
    // A bookmark naming a manager tab cannot pull the reviewer onto a view its
    // role cannot read.
    expect(agentTabFromSearch('?tab=groups', reviewer)).toBe('approvals')
  })

  it('gives an ordinary session owner the approval surface and its modification panes', () => {
    expect(agentTabsFor(owner)).toEqual(['approvals'])
    expect(agentDefaultTab(owner)).toBe('approvals')
    expect(agentTabFromSearch('', owner)).toBe('approvals')
    expect(agentTabFromSearch('?tab=groups', owner)).toBe('approvals')
    expect(agentTabFromSearch('?tab=approvals', owner)).toBe('approvals')
    expect(agentApprovalKindsFor(owner)).toEqual(['modification', 'policy'])
    expect(agentApprovalFromSearch('', owner)).toBe('modification')
    expect(agentApprovalFromSearch('?tab=approvals&approval=policy', owner)).toBe('policy')
    // Queues reserved to managers and reviewers are not reachable by a plain owner.
    expect(agentApprovalFromSearch('?tab=approvals&approval=permission', owner)).toBe('modification')
    expect(agentApprovalFromSearch('?tab=approvals&approval=change', owner)).toBe('modification')
    expect(agentApprovalFromSearch('?tab=changes', owner)).toBe('modification')
  })

  it('keeps a reviewer who is also a manager on the manager default', () => {
    const both = { ...reviewer, platformAdmin: true }
    expect(agentTabsFor(both)).toHaveLength(2)
    expect(agentDefaultTab(both)).toBe('groups')
    expect(agentApprovalKindsFor(both)).toEqual(['permission', 'change', 'modification', 'policy'])
  })

  it('accepts an allowed tab from the URL and ignores an unknown one', () => {
    expect(agentTabFromSearch('?tab=permissions&tenant=t', platformAdmin)).toBe('groups')
    expect(agentTabFromSearch('?tab=approvals', platformAdmin)).toBe('approvals')
    expect(agentTabFromSearch('?tab=unknown', platformAdmin)).toBe('groups')
    expect(agentTabFromSearch('', platformAdmin)).toBe('groups')
  })

  it('maps the removed tabs onto the surfaces that now own their content', () => {
    expect(agentTabFromSearch('?tab=permissions', platformAdmin)).toBe('groups')
    expect(agentTabFromSearch('?tab=sessions&group=cube-dev', platformAdmin)).toBe('groups')
    expect(agentTabFromSearch('?tab=changes', platformAdmin)).toBe('approvals')
    expect(agentTabFromSearch('?tab=requests', platformAdmin)).toBe('approvals')
  })

  it('says which tabs need a cluster', () => {
    expect(agentTabNeedsCluster('groups')).toBe(true)
    expect(agentTabNeedsCluster('approvals')).toBe(false)
  })

  it('keeps only the group surface in a namespace-grain workspace', () => {
    expect(agentTabsFor(platformAdmin, { restricted: true })).toEqual(['groups'])
    expect(agentDefaultTab(platformAdmin, { restricted: true })).toBe('groups')
    expect(agentTabFromSearch('?tab=permissions', platformAdmin, { restricted: true })).toBe('groups')
    expect(agentTabFromSearch('?tab=approvals', platformAdmin, { restricted: true })).toBe('groups')
    // A session bookmark still lands on the group list, which grain has.
    expect(agentTabFromSearch('?tab=sessions', platformAdmin, { restricted: true })).toBe('groups')
  })
})

describe('unsupported grain tabs', () => {
  it('names only the approval tab a grain URL still requests', () => {
    expect(agentGrainUnsupportedTab('?tab=permissions&cluster=vendor-suzhou&namespace=vendor-prod')).toBeNull()
    expect(agentGrainUnsupportedTab('?tab=approvals&approval=change')).toBe('approvals')
    // Old request/change paths redirect onto the 审批 tab, so they name it too.
    expect(agentGrainUnsupportedTab('?tab=requests')).toBe('approvals')
    expect(agentGrainUnsupportedTab('?tab=changes')).toBe('approvals')
    expect(agentGrainUnsupportedTab('?tab=groups')).toBeNull()
    expect(agentGrainUnsupportedTab('?tab=sessions&group=cube-dev')).toBeNull()
    expect(agentGrainUnsupportedTab('')).toBeNull()
  })
})

describe('approval queue selection', () => {
  it('defaults to permission requests and opens the change queue from the URL', () => {
    expect(agentApprovalFromSearch('', platformAdmin)).toBe('permission')
    expect(agentApprovalFromSearch('?tab=approvals', platformAdmin)).toBe('permission')
    expect(agentApprovalFromSearch('?tab=approvals&approval=permission', platformAdmin)).toBe('permission')
    expect(agentApprovalFromSearch('?tab=approvals&approval=change', platformAdmin)).toBe('change')
    expect(agentApprovalFromSearch('?tab=approvals&approval=modification', platformAdmin)).toBe('modification')
    expect(agentApprovalFromSearch('?tab=approvals&approval=policy', platformAdmin)).toBe('policy')
    expect(agentApprovalKindsFor(platformAdmin)).toEqual(['permission', 'change', 'modification', 'policy'])
  })

  it('keeps old bookmarks pointing at the queue they named', () => {
    expect(agentApprovalFromSearch('?tab=changes', platformAdmin)).toBe('change')
    expect(agentApprovalFromSearch('?tab=requests', platformAdmin)).toBe('permission')
  })

  it('never opens the change queue for a reviewer-only account', () => {
    expect(agentApprovalFromSearch('?tab=approvals&approval=change', reviewer)).toBe('permission')
    expect(agentApprovalFromSearch('?tab=changes', reviewer)).toBe('permission')
    expect(agentApprovalKindsFor(reviewer)).toEqual(['permission'])
    // A reviewer holds no modification decision role, so those panes are not offered.
    expect(agentApprovalFromSearch('?tab=approvals&approval=modification', reviewer)).toBe('permission')
    expect(agentApprovalFromSearch('?tab=approvals&approval=policy', reviewer)).toBe('permission')
  })
})

describe('agent URL state', () => {
  it('rewrites named keys while keeping the scope and the rest of the query', () => {
    const search = '?tenant=digital-retail&project=test001&cluster=pivot-cluster&namespace=test-gym&keyword=web'
    expect(agentSearchWith(search, { tab: 'approvals', approval: 'change' })).toBe(
      '?tenant=digital-retail&project=test001&cluster=pivot-cluster&namespace=test-gym&keyword=web&tab=approvals&approval=change',
    )
    expect(agentSearchWith(search, { approval: null })).not.toContain('approval=')
    expect(agentSearchWith('', { tab: 'groups' })).toBe('?tab=groups')
    expect(agentSearchWith('?tab=groups', { tab: null })).toBe('')
  })

  it('reads the selected group from the query', () => {
    expect(agentGroupFromSearch('?tab=sessions&group=cube-dev&cluster=pivot-cluster')).toBe('cube-dev')
    expect(agentGroupFromSearch('?tab=sessions')).toBe('')
  })

  it('parses and writes a stable request deep link', () => {
    expect(agentRequestFromSearch('?tab=approvals&approval=modification&request=test-gym/mr-abc')).toEqual({
      namespace: 'test-gym',
      name: 'mr-abc',
    })
    expect(agentRequestFromSearch('?request=test-gym%2Fmr-abc')).toEqual({ namespace: 'test-gym', name: 'mr-abc' })
    expect(agentRequestFromSearch('?request=missing-slash')).toBeNull()
    expect(agentRequestFromSearch('?request=/leading')).toBeNull()
    expect(agentRequestFromSearch('?request=trailing/')).toBeNull()
    expect(agentRequestFromSearch('')).toBeNull()
    expect(agentRequestQuery('test-gym', 'mr-abc')).toBe('test-gym/mr-abc')
  })

  it('builds console and detail paths without losing the scope query', () => {
    const scope = '?tenant=digital-retail&project=test001&cluster=pivot-cluster&namespace=test-gym'
    expect(agentConsolePath(scope, { tab: 'approvals', approval: 'change' })).toBe(
      '/control/agent?tenant=digital-retail&project=test001&cluster=pivot-cluster&namespace=test-gym&tab=approvals&approval=change',
    )
    expect(agentGroupDetailPath('test-gym', 'cube-dev', scope)).toBe(
      '/control/agent/resource-groups/test-gym/cube-dev?tenant=digital-retail&project=test001&cluster=pivot-cluster&namespace=test-gym',
    )
  })
})
