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
import { agentConsolePath, agentGroupDetailPath, agentTabPath } from '@/plugins/agent/paths'

const platformAdmin = { platformAdmin: true }
const tenantAdmin = { tenantAdmin: true }
const projectAdmin = { projectAdmin: true }
const reviewer = { reviewer: true }
const owner = {}

describe('agent tabs by identity', () => {
  it('gives every manager the four surfaces including session management and administrator policies', () => {
    for (const identities of [platformAdmin, tenantAdmin, projectAdmin]) {
      expect(agentTabsFor(identities)).toEqual(AGENT_TAB_OPTIONS.map((option) => option.value))
      expect(agentTabsFor(identities)).toEqual(['sessions', 'groups', 'approvals', 'policies'])
    }
  })

  it('gives a reviewer-only account the permission queue and lands on it', () => {
    expect(agentTabsFor(reviewer)).toEqual(['approvals'])
    expect(agentDefaultTab(reviewer)).toBe('approvals')
    expect(agentTabFromSearch('', reviewer)).toBe('approvals')
    // A bookmark naming a manager tab cannot pull the reviewer onto a view its
    // role cannot read.
    expect(agentTabFromSearch('?tab=groups', reviewer)).toBe('approvals')
    expect(agentTabFromSearch('?tab=policies', reviewer)).toBe('approvals')
    expect(agentApprovalKindsFor(reviewer)).toEqual(['permission', 'modification'])
  })

  it('gives an ordinary session owner sessions, groups and approvals but never administrator policies', () => {
    expect(agentTabsFor(owner)).toEqual(['sessions', 'groups', 'approvals'])
    expect(agentDefaultTab(owner)).toBe('sessions')
    expect(agentTabFromSearch('', owner)).toBe('sessions')
    expect(agentTabFromSearch('?tab=approvals', owner)).toBe('approvals')
    // Owners configure their own sessions without opening administrator policies.
    expect(agentTabFromSearch('?tab=sessions', owner)).toBe('sessions')
    expect(agentTabFromSearch('?tab=groups', owner)).toBe('groups')
    expect(agentTabFromSearch('?tab=policies', owner)).toBe('sessions')
    expect(agentTabFromSearch('?tab=approvals&approval=policy', owner)).toBe('approvals')
    expect(agentApprovalKindsFor(owner)).toEqual(['modification', 'permission'])
    expect(agentApprovalFromSearch('', owner)).toBe('modification')
    expect(agentApprovalFromSearch('?tab=approvals&approval=modification', owner)).toBe('modification')
    expect(agentApprovalFromSearch('?tab=approvals&approval=policy', owner)).toBe('modification')
    expect(agentApprovalFromSearch('?tab=approvals&approval=permission', owner)).toBe('permission')
    expect(agentApprovalFromSearch('?tab=requests', owner)).toBe('permission')
    // Only managers can open change requests.
    expect(agentApprovalFromSearch('?tab=approvals&approval=change', owner)).toBe('modification')
    expect(agentApprovalFromSearch('?tab=changes', owner)).toBe('modification')
  })

  it('keeps a reviewer who is also a manager on the manager default', () => {
    const both = { ...reviewer, platformAdmin: true }
    expect(agentTabsFor(both)).toHaveLength(4)
    expect(agentDefaultTab(both)).toBe('sessions')
    expect(agentApprovalKindsFor(both)).toEqual(['permission', 'change', 'modification'])
  })

  it('accepts an allowed tab from the URL and ignores an unknown one', () => {
    expect(agentTabFromSearch('?tab=permissions&tenant=t', platformAdmin)).toBe('groups')
    expect(agentTabFromSearch('?tab=approvals', platformAdmin)).toBe('approvals')
    expect(agentTabFromSearch('?tab=policies', platformAdmin)).toBe('policies')
    expect(agentTabFromSearch('?tab=sessions', platformAdmin)).toBe('sessions')
    expect(agentTabFromSearch('?tab=unknown', platformAdmin)).toBe('sessions')
    expect(agentTabFromSearch('', platformAdmin)).toBe('sessions')
  })

  it('maps the removed tabs onto the surfaces that now own their content', () => {
    expect(agentTabFromSearch('?tab=permissions', platformAdmin)).toBe('groups')
    expect(agentTabFromSearch('?tab=sessions&group=cube-dev', platformAdmin)).toBe('sessions')
    expect(agentTabFromSearch('?tab=changes', platformAdmin)).toBe('approvals')
    expect(agentTabFromSearch('?tab=requests', platformAdmin)).toBe('approvals')
    // The policy pane left 审批: both an old policy tab value and the old
    // approval=policy bookmark land on the administrator policy surface.
    expect(agentTabFromSearch('?tab=policy', platformAdmin)).toBe('policies')
    expect(agentTabFromSearch('?tab=approvals&approval=policy', platformAdmin)).toBe('policies')
    expect(agentTabFromSearch('?approval=policy', platformAdmin)).toBe('policies')
  })

  it('says which tabs need a cluster', () => {
    expect(agentTabNeedsCluster('groups')).toBe(true)
    expect(agentTabNeedsCluster('sessions')).toBe(false)
    expect(agentTabNeedsCluster('approvals')).toBe(false)
    expect(agentTabNeedsCluster('policies')).toBe(false)
  })

  it('keeps groups and read-only session management separate in a namespace-grain workspace', () => {
    expect(agentTabsFor(platformAdmin, { restricted: true })).toEqual(['sessions', 'groups'])
    expect(agentTabsFor(owner, { restricted: true })).toEqual(['sessions', 'groups'])
    expect(agentTabsFor(reviewer, { restricted: true })).not.toContain('sessions')
    expect(agentDefaultTab(platformAdmin, { restricted: true })).toBe('groups')
    expect(agentTabFromSearch('?tab=permissions', platformAdmin, { restricted: true })).toBe('groups')
    expect(agentTabFromSearch('?tab=approvals', platformAdmin, { restricted: true })).toBe('groups')
    expect(agentTabFromSearch('?tab=policies', platformAdmin, { restricted: true })).toBe('groups')
    expect(agentTabFromSearch('?tab=sessions', platformAdmin, { restricted: true })).toBe('sessions')
    expect(agentGrainUnsupportedTab('?tab=sessions')).toBeNull()
  })
})

describe('unsupported grain tabs', () => {
  it('names the approval and policy tabs a grain URL still requests', () => {
    expect(agentGrainUnsupportedTab('?tab=permissions&cluster=vendor-suzhou&namespace=vendor-prod')).toBeNull()
    expect(agentGrainUnsupportedTab('?tab=approvals&approval=change')).toBe('approvals')
    // Old request/change paths redirect onto the 审批 tab, so they name it too.
    expect(agentGrainUnsupportedTab('?tab=requests')).toBe('approvals')
    expect(agentGrainUnsupportedTab('?tab=changes')).toBe('approvals')
    expect(agentGrainUnsupportedTab('?tab=policies')).toBe('policies')
    expect(agentGrainUnsupportedTab('?tab=policy')).toBe('policies')
    expect(agentGrainUnsupportedTab('?tab=approvals&approval=policy')).toBe('policies')
    expect(agentGrainUnsupportedTab('?approval=policy')).toBe('policies')
    expect(agentGrainUnsupportedTab('?tab=groups')).toBeNull()
    expect(agentGrainUnsupportedTab('?tab=sessions&group=cube-dev')).toBeNull()
    expect(agentGrainUnsupportedTab('')).toBeNull()
  })
})

describe('approval queue selection', () => {
  it('defaults to permission requests and opens the other queues from the URL', () => {
    expect(agentApprovalFromSearch('', platformAdmin)).toBe('permission')
    expect(agentApprovalFromSearch('?tab=approvals', platformAdmin)).toBe('permission')
    expect(agentApprovalFromSearch('?tab=approvals&approval=permission', platformAdmin)).toBe('permission')
    expect(agentApprovalFromSearch('?tab=approvals&approval=change', platformAdmin)).toBe('change')
    expect(agentApprovalFromSearch('?tab=approvals&approval=modification', platformAdmin)).toBe('modification')
    // Policy is no longer an approval pane; an old direct call falls back.
    expect(agentApprovalFromSearch('?tab=approvals&approval=policy', platformAdmin)).toBe('permission')
    expect(agentApprovalKindsFor(platformAdmin)).toEqual(['permission', 'change', 'modification'])
  })

  it('keeps old bookmarks pointing at the queue they named', () => {
    expect(agentApprovalFromSearch('?tab=changes', platformAdmin)).toBe('change')
    expect(agentApprovalFromSearch('?tab=requests', platformAdmin)).toBe('permission')
  })

  it('never opens the change queue for a reviewer-only account', () => {
    expect(agentApprovalFromSearch('?tab=approvals&approval=change', reviewer)).toBe('permission')
    expect(agentApprovalFromSearch('?tab=changes', reviewer)).toBe('permission')
    expect(agentApprovalKindsFor(reviewer)).toEqual(['permission', 'modification'])
    // A reviewer binding elsewhere does not remove access to one's own requests.
    expect(agentApprovalFromSearch('?tab=approvals&approval=modification', reviewer)).toBe('modification')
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
    expect(agentSearchWith('', { tab: 'policies' })).toBe('?tab=policies')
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
    expect(agentTabPath('groups', scope, { group: null })).toBe(
      '/control/agent/resource-groups?tenant=digital-retail&project=test001&cluster=pivot-cluster&namespace=test-gym',
    )
    expect(agentTabPath('sessions', scope)).toBe(
      '/control/agent/sessions?tenant=digital-retail&project=test001&cluster=pivot-cluster&namespace=test-gym',
    )
    expect(agentTabPath('approvals', scope, { approval: 'change' })).toBe(
      '/control/agent/approvals?tenant=digital-retail&project=test001&cluster=pivot-cluster&namespace=test-gym&approval=change',
    )
    // Moving from a legacy tab URL to the sidebar surface drops the old tab key.
    expect(agentTabPath('policies', '?tab=groups&tenant=t')).toBe('/control/agent/policies?tenant=t')
    expect(agentGroupDetailPath('test-gym', 'cube-dev', scope)).toBe(
      '/control/agent/resource-groups/test-gym/cube-dev?tenant=digital-retail&project=test001&cluster=pivot-cluster&namespace=test-gym',
    )
  })
})
