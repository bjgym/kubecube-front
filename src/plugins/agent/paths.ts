import { agentSearchWith } from '@/domain/agent-navigation'

export const AGENT_PATH = '/control/agent'

/** The URL of a resource group's own page, keeping the current query (scope included). */
export function agentGroupDetailPath(namespace: string, name: string, search: string): string {
  return `${AGENT_PATH}/resource-groups/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}${search}`
}

/** The agent centre's URL with the given query keys changed and the rest preserved. */
export function agentConsolePath(search: string, updates: Record<string, string | null | undefined>): string {
  return `${AGENT_PATH}${agentSearchWith(search, updates)}`
}
