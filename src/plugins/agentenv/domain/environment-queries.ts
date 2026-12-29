import type { QueryClient } from '@tanstack/react-query'
import { aiEnvironmentQueryKey } from '@/domain/agent-environment'

// Creating, stopping or renewing a workspace also changes the runtime list.
export async function refreshAIEnvironmentLists(client: QueryClient, cluster: string, namespace: string) {
  await Promise.all([
    client.invalidateQueries({ queryKey: aiEnvironmentQueryKey(cluster, namespace) }),
    client.invalidateQueries({ queryKey: aiEnvironmentQueryKey(cluster, '') }),
    client.invalidateQueries({ queryKey: ['agentenv', 'environments', { cluster }] }),
  ])
}
