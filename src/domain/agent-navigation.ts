import type { RoleIdentities } from '@/types/api'

/**
 * The agent centre's five surfaces, and which identity may open each.
 *
 * A reviewer is bound to the request queue and nothing else: the built-in role
 * carries `permissionrequests` and no resource-group, session or authorization
 * read, so opening the page on a group tab would present a 403 before the queue
 * the reviewer came for. A manager sees all five.
 */
export type AgentTab = 'groups' | 'sessions' | 'permissions' | 'changes' | 'requests'

export interface AgentTabOption {
  value: AgentTab
  label: string
}

export const AGENT_TAB_OPTIONS: readonly AgentTabOption[] = [
  { value: 'groups', label: '资源组' },
  { value: 'sessions', label: '会话' },
  { value: 'permissions', label: '授权' },
  { value: 'changes', label: '变更单' },
  { value: 'requests', label: '请求中心' },
]

const ALL_TABS: AgentTab[] = AGENT_TAB_OPTIONS.map((option) => option.value)

export function isAgentManager(identities: RoleIdentities | undefined): boolean {
  return Boolean(identities?.platformAdmin || identities?.tenantAdmin || identities?.projectAdmin)
}

/** The tabs this identity may open. A reviewer-only account sees its queue. */
export function agentTabsFor(identities: RoleIdentities | undefined): AgentTab[] {
  if (isAgentManager(identities)) return ALL_TABS
  if (identities?.reviewer) return ['requests']
  // The page policy already refuses an identity with no agent role; keeping the
  // full list here avoids rendering a blank page while the identity is unknown.
  return ALL_TABS
}

/** The tab to open when the URL names none, or names one this identity cannot use. */
export function agentDefaultTab(identities: RoleIdentities | undefined): AgentTab {
  return identities?.reviewer && !isAgentManager(identities) ? 'requests' : 'groups'
}

/** The active tab from `?tab=`, restricted to what the identity may open. */
export function agentTabFromSearch(search: string, identities: RoleIdentities | undefined): AgentTab {
  const allowed = agentTabsFor(identities)
  const requested = new URLSearchParams(search.replace(/^\?/, '')).get('tab')
  if (requested && (allowed as string[]).includes(requested)) return requested as AgentTab
  const fallback = agentDefaultTab(identities)
  return allowed.includes(fallback) ? fallback : (allowed[0] ?? 'groups')
}

/** The selected resource group from `?group=`. */
export function agentGroupFromSearch(search: string): string {
  return new URLSearchParams(search.replace(/^\?/, '')).get('group') || ''
}

/**
 * Rewrites named query keys while keeping the rest of the query intact.
 *
 * The four scope keys are part of the query, so a tab switch builds on the
 * current search rather than replacing it: changing a tab must not drop the
 * workspace, and selecting a group must not drop the tab.
 */
export function agentSearchWith(search: string, updates: Record<string, string | null | undefined>): string {
  const params = new URLSearchParams(search.replace(/^\?/, ''))
  for (const [key, value] of Object.entries(updates)) {
    if (value === null || value === undefined || value === '') params.delete(key)
    else params.set(key, value)
  }
  const next = params.toString()
  return next ? `?${next}` : ''
}

/** Whether a tab needs a cluster and namespace selected in the workspace. */
export function agentTabNeedsWorkspace(tab: AgentTab): boolean {
  return tab === 'groups' || tab === 'sessions' || tab === 'permissions'
}
