import type { RoleIdentities } from '@/types/api'

/**
 * The agent centre's three primary surfaces, and which identity may open each.
 *
 * The five old surfaces were split by object type, so a person had to know that
 * sessions live under a group, that change requests and permission requests are
 * two separate queues, and that a reviewer cannot open the group tabs. The
 * console now keeps one workflow in view: a resource group is the container, an
 * authorization is an extra grant, and approvals is one queue for the two kinds
 * of request. The old tab values are still accepted from bookmarks and map onto
 * these surfaces.
 */
export type AgentTab = 'groups' | 'permissions' | 'approvals'

/** The two request queues a manager can see inside 审批. */
export type AgentApprovalKind = 'permission' | 'change'

export interface AgentTabOption {
  value: AgentTab
  label: string
}

export const AGENT_TAB_OPTIONS: readonly AgentTabOption[] = [
  { value: 'groups', label: '资源组' },
  { value: 'permissions', label: '授权' },
  { value: 'approvals', label: '审批' },
]

const ALL_TABS: AgentTab[] = AGENT_TAB_OPTIONS.map((option) => option.value)

export function isAgentManager(identities: RoleIdentities | undefined): boolean {
  return Boolean(identities?.platformAdmin || identities?.tenantAdmin || identities?.projectAdmin)
}

/** The tabs this identity may open. A reviewer-only account sees its queue. */
export function agentTabsFor(identities: RoleIdentities | undefined): AgentTab[] {
  if (isAgentManager(identities)) return ALL_TABS
  if (identities?.reviewer) return ['approvals']
  // The page policy already refuses an identity with no agent role; keeping the
  // full list here avoids rendering a blank page while the identity is unknown.
  return ALL_TABS
}

/** The tab to open when the URL names none, or names one this identity cannot use. */
export function agentDefaultTab(identities: RoleIdentities | undefined): AgentTab {
  return identities?.reviewer && !isAgentManager(identities) ? 'approvals' : 'groups'
}

/**
 * The active tab from `?tab=`, restricted to what the identity may open.
 *
 * Legacy values from the five-tab console keep working: `sessions` now belongs
 * to a resource group's own page and maps to the group list, while `changes` and
 * `requests` are the two queues inside 审批.
 */
export function agentTabFromSearch(search: string, identities: RoleIdentities | undefined): AgentTab {
  const allowed = agentTabsFor(identities)
  const requested = new URLSearchParams(search.replace(/^\?/, '')).get('tab')
  const translated = requested === 'sessions' ? 'groups' : requested === 'changes' || requested === 'requests' ? 'approvals' : requested
  if (translated && (allowed as string[]).includes(translated)) return translated as AgentTab
  const fallback = agentDefaultTab(identities)
  return allowed.includes(fallback) ? fallback : (allowed[0] ?? 'groups')
}

/** Which approval queue is open inside 审批. */
export function agentApprovalFromSearch(search: string, identities: RoleIdentities | undefined): AgentApprovalKind {
  if (!isAgentManager(identities)) return 'permission'
  const params = new URLSearchParams(search.replace(/^\?/, ''))
  if (params.get('approval') === 'change' || params.get('tab') === 'changes') return 'change'
  return 'permission'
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
 * workspace.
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
  return tab === 'groups' || tab === 'permissions'
}
