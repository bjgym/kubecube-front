import { describe, expect, it } from 'vitest'
import {
  AGENT_TAB_OPTIONS,
  agentApprovalFromSearch,
  agentDefaultTab,
  agentGrainUnsupportedTab,
  agentGroupFromSearch,
  agentSearchWith,
  agentTabFromSearch,
  agentTabsFor,
  agentTabNeedsWorkspace,
} from '@/domain/agent-navigation'
import { agentConsolePath, agentGroupDetailPath } from '@/plugins/agent/paths'

const platformAdmin = { platformAdmin: true }
const tenantAdmin = { tenantAdmin: true }
const projectAdmin = { projectAdmin: true }
const reviewer = { reviewer: true }

describe('agent tabs by identity', () => {
  it('gives every manager the three surfaces', () => {
    for (const identities of [platformAdmin, tenantAdmin, projectAdmin]) {
      expect(agentTabsFor(identities)).toEqual(AGENT_TAB_OPTIONS.map((option) => option.value))
      expect(agentTabsFor(identities)).toEqual(['groups', 'permissions', 'approvals'])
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

  it('keeps a reviewer who is also a manager on the manager default', () => {
    const both = { ...reviewer, platformAdmin: true }
    expect(agentTabsFor(both)).toHaveLength(3)
    expect(agentDefaultTab(both)).toBe('groups')
  })

  it('accepts an allowed tab from the URL and ignores an unknown one', () => {
    expect(agentTabFromSearch('?tab=permissions&tenant=t', platformAdmin)).toBe('permissions')
    expect(agentTabFromSearch('?tab=approvals', platformAdmin)).toBe('approvals')
    expect(agentTabFromSearch('?tab=unknown', platformAdmin)).toBe('groups')
    expect(agentTabFromSearch('', platformAdmin)).toBe('groups')
  })

  it('maps the removed tabs onto the surfaces that now own their content', () => {
    expect(agentTabFromSearch('?tab=sessions&group=cube-dev', platformAdmin)).toBe('groups')
    expect(agentTabFromSearch('?tab=changes', platformAdmin)).toBe('approvals')
    expect(agentTabFromSearch('?tab=requests', platformAdmin)).toBe('approvals')
  })

  it('says which tabs need a workspace', () => {
    expect(agentTabNeedsWorkspace('groups')).toBe(true)
    expect(agentTabNeedsWorkspace('permissions')).toBe(true)
    expect(agentTabNeedsWorkspace('approvals')).toBe(false)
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
  it('names the authorization and approval tabs a grain URL still requests', () => {
    expect(agentGrainUnsupportedTab('?tab=permissions&cluster=vendor-suzhou&namespace=vendor-prod')).toBe('permissions')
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
  })

  it('keeps old bookmarks pointing at the queue they named', () => {
    expect(agentApprovalFromSearch('?tab=changes', platformAdmin)).toBe('change')
    expect(agentApprovalFromSearch('?tab=requests', platformAdmin)).toBe('permission')
  })

  it('never opens the change queue for a reviewer-only account', () => {
    expect(agentApprovalFromSearch('?tab=approvals&approval=change', reviewer)).toBe('permission')
    expect(agentApprovalFromSearch('?tab=changes', reviewer)).toBe('permission')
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
