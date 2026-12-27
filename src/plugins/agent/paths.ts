import { agentSearchWith, type AgentTab } from '@/domain/agent-navigation'

export const AGENT_PATH = '/control/agent'
export const AGENT_SESSIONS_PATH = `${AGENT_PATH}/sessions`
export const AGENT_GROUPS_PATH = `${AGENT_PATH}/resource-groups`
export const AGENT_APPROVALS_PATH = `${AGENT_PATH}/approvals`
export const AGENT_POLICIES_PATH = `${AGENT_PATH}/policies`

/** The canonical path of each primary surface in the sidebar submenu. */
export function agentTabPath(tab: AgentTab, search: string, updates: Record<string, string | null | undefined> = {}): string {
  const path =
    tab === 'sessions'
      ? AGENT_SESSIONS_PATH
      : tab === 'groups'
        ? AGENT_GROUPS_PATH
        : tab === 'approvals'
          ? AGENT_APPROVALS_PATH
          : AGENT_POLICIES_PATH
  return `${path}${agentSearchWith(search, { tab: null, ...updates })}`
}

/** The URL of a resource group's own page, keeping the current query (scope included). */
export function agentGroupDetailPath(namespace: string, name: string, search: string): string {
  return `${AGENT_PATH}/resource-groups/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}${search}`
}

/** Group-scoped actions use the sessions page and its namespace-scoped API. */
export function agentGroupSessionsPath(search: string, namespace: string, group: string, cluster?: string): string {
  return agentTabPath('sessions', search, {
    view: 'group',
    namespace,
    group,
    ...(cluster ? { cluster } : {}),
    focus: null,
    session: null,
    sessionUID: null,
  })
}

/** The agent centre's URL with the given query keys changed and the rest preserved. */
export function agentConsolePath(search: string, updates: Record<string, string | null | undefined>): string {
  return `${AGENT_PATH}${agentSearchWith(search, updates)}`
}
