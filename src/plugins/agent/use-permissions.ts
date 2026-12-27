import { useQuery } from '@tanstack/react-query'
import type { AgentApi } from '@/api/agent'

/** Summaries and editors share one namespace's authorization records. */
export function agentPermissionsQueryKey(namespace: string) {
  return ['agent', 'permissions', namespace] as const
}

export function useAgentPermissions(api: AgentApi, namespace: string, enabled = true, options?: { silent?: boolean }) {
  return useQuery({
    queryKey: agentPermissionsQueryKey(namespace),
    queryFn: () => api.listAgentPermissions(namespace, options),
    enabled: enabled && Boolean(namespace),
  })
}
