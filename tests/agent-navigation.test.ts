import { describe, expect, it } from 'vitest'
import {
  AGENT_TAB_OPTIONS,
  agentDefaultTab,
  agentGroupFromSearch,
  agentSearchWith,
  agentTabFromSearch,
  agentTabsFor,
  agentTabNeedsWorkspace,
} from '@/domain/agent-navigation'
import { agentConsolePath, agentGroupDetailPath, agentSessionsPath } from '@/plugins/agent/paths'

const platformAdmin = { platformAdmin: true }
const tenantAdmin = { tenantAdmin: true }
const projectAdmin = { projectAdmin: true }
const reviewer = { reviewer: true }

describe('agent tabs by identity', () => {
  it('gives every manager all five tabs', () => {
    for (const identities of [platformAdmin, tenantAdmin, projectAdmin]) {
      expect(agentTabsFor(identities)).toEqual(AGENT_TAB_OPTIONS.map((option) => option.value))
    }
  })

  it('gives a reviewer-only account the request queue and lands on it', () => {
    expect(agentTabsFor(reviewer)).toEqual(['requests'])
    expect(agentDefaultTab(reviewer)).toBe('requests')
    expect(agentTabFromSearch('', reviewer)).toBe('requests')
    // A bookmark naming a manager tab cannot pull the reviewer onto a view its
    // role cannot read.
    expect(agentTabFromSearch('?tab=groups', reviewer)).toBe('requests')
  })

  it('keeps a reviewer who is also a manager on the manager default', () => {
    const both = { ...reviewer, platformAdmin: true }
    expect(agentTabsFor(both)).toHaveLength(5)
    expect(agentDefaultTab(both)).toBe('groups')
  })

  it('accepts an allowed tab from the URL and ignores an unknown one', () => {
    expect(agentTabFromSearch('?tab=permissions&tenant=t', platformAdmin)).toBe('permissions')
    expect(agentTabFromSearch('?tab=unknown', platformAdmin)).toBe('groups')
    expect(agentTabFromSearch('', platformAdmin)).toBe('groups')
  })

  it('says which tabs need a workspace', () => {
    expect(agentTabNeedsWorkspace('groups')).toBe(true)
    expect(agentTabNeedsWorkspace('sessions')).toBe(true)
    expect(agentTabNeedsWorkspace('permissions')).toBe(true)
    expect(agentTabNeedsWorkspace('changes')).toBe(false)
    expect(agentTabNeedsWorkspace('requests')).toBe(false)
  })
})

describe('agent URL state', () => {
  it('rewrites named keys while keeping the scope and the rest of the query', () => {
    const search = '?tenant=digital-retail&project=test001&cluster=pivot-cluster&namespace=test-gym&keyword=web'
    expect(agentSearchWith(search, { tab: 'sessions', group: 'cube-dev' })).toBe(
      '?tenant=digital-retail&project=test001&cluster=pivot-cluster&namespace=test-gym&keyword=web&tab=sessions&group=cube-dev',
    )
    expect(agentSearchWith(search, { group: null })).not.toContain('group=')
    expect(agentSearchWith('', { tab: 'groups' })).toBe('?tab=groups')
    expect(agentSearchWith('?tab=groups', { tab: null })).toBe('')
  })

  it('reads the selected group from the query', () => {
    expect(agentGroupFromSearch('?tab=sessions&group=cube-dev&cluster=pivot-cluster')).toBe('cube-dev')
    expect(agentGroupFromSearch('?tab=sessions')).toBe('')
  })

  it('builds console and detail paths without losing the scope query', () => {
    const scope = '?tenant=digital-retail&project=test001&cluster=pivot-cluster&namespace=test-gym'
    expect(agentConsolePath(scope, { tab: 'requests' })).toBe(
      '/control/agent?tenant=digital-retail&project=test001&cluster=pivot-cluster&namespace=test-gym&tab=requests',
    )
    expect(agentSessionsPath(scope, 'cube-dev')).toContain('/control/agent?')
    expect(agentSessionsPath(scope, 'cube-dev')).toContain('tab=sessions')
    expect(agentSessionsPath(scope, 'cube-dev')).toContain('group=cube-dev')
    expect(agentGroupDetailPath('test-gym', 'cube-dev', scope)).toBe(
      '/control/agent/resource-groups/test-gym/cube-dev?tenant=digital-retail&project=test001&cluster=pivot-cluster&namespace=test-gym',
    )
  })
})
