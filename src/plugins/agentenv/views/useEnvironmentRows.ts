import { queryOptions, useQueries, useQueryClient } from '@tanstack/react-query'
import { listAIEnvironments, type AIEnvironmentRecord } from '@/api/agent-environment'
import { aiEnvironmentQueryKey } from '@/domain/agent-environment'
import type { AgentEnvContext } from '../domain/context'
import { environmentListRequest } from '../domain/helpers'
import type { EnvironmentInstance } from '../domain/types'

export type EnvironmentRow = EnvironmentInstance | (AIEnvironmentRecord & { runtime?: EnvironmentInstance })

export function matchesEnvironmentId(row: EnvironmentRow, id: string) {
  return row.id === id || ('state' in row && row.environment_id === id)
}

export function useEnvironmentRows(context: AgentEnvContext, namespaces: string[], allNamespaces: boolean, includeDeleted: boolean) {
  const { cluster } = context.scope
  const client = useQueryClient()
  // Only the explicit platform-wide switch may omit the namespace. The workspace
  // selector's "all" still refers to its own accessible set of namespaces.
  const clusterWide = Boolean(context.platformAdmin && allNamespaces)
  const targets = !cluster ? [] : clusterWide ? [''] : namespaces
  const aiPages = useQueries({
    queries: targets.map((namespace) =>
      queryOptions({
        queryKey: aiEnvironmentQueryKey(cluster, namespace),
        queryFn: async ({ queryKey, signal }) => {
          const records = await listAIEnvironments({ cluster, namespace }, signal)
          // Provisioning can attach a new runtime after the initial list refresh.
          const previous = client.getQueryData<AIEnvironmentRecord[]>(queryKey)
          if (
            previous?.some((item) => item.state === 'preparing' && records.find((record) => record.id === item.id)?.state !== 'preparing')
          ) {
            void client.invalidateQueries({ queryKey: ['agentenv', 'environments', { cluster, namespace: namespace || undefined }] })
          }
          return records
        },
        retry: false,
        staleTime: 0,
        refetchInterval: ({ state }) => (state.data?.some((item) => item.state === 'preparing') ? 3000 : false),
      }),
    ),
  })
  const runtimePages = useQueries({
    queries: targets.map((namespace) => {
      const { filter, enabled } = environmentListRequest(
        { ...context.scope, namespace },
        { platformAdmin: context.platformAdmin, includeAllNamespaces: clusterWide, omitTenancyWhenAllNamespaces: true, includeDeleted },
      )
      return queryOptions({
        queryKey: ['agentenv', 'environments', filter],
        queryFn: ({ signal }) => context.api.listEnvironments(filter, { signal }),
        enabled,
        staleTime: 0,
        refetchInterval: ({ state }) =>
          state.data?.items.some((env) => ['pending', 'provisioning', 'seeding', 'resetting'].includes(env.status)) ? 5000 : false,
      })
    }),
  })

  // A stopped workspace has no runtime. A renewal keeps the workspace ID but
  // replaces environment_id. Names and placement namespaces are not unique.
  const instances = new Map<string, EnvironmentInstance>()
  const unverifiedRuntimes = new Set<string>()
  runtimePages.forEach((page, index) => {
    const ai = aiPages[index]
    if (ai.isLoading) return
    for (const runtime of page.data?.items ?? []) {
      instances.set(runtime.id, runtime)
      // Direct deletion bypasses the AI lifecycle. Keep details available on a partial failure.
      if (runtime.isolation_mode === 'dedicated_ns' && (ai.isFetching || ai.isError)) unverifiedRuntimes.add(runtime.id)
    }
  })
  const aiRecords = aiPages.flatMap((page) => page.data ?? [])
  const rows: EnvironmentRow[] = aiRecords.map((record) => {
    const runtime = record.environment_id ? instances.get(record.environment_id) : undefined
    if (runtime) instances.delete(runtime.id)
    return { ...record, runtime }
  })
  rows.push(...instances.values())
  rows.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))

  const pages = targets.flatMap((namespace, index) => [
    { namespace, source: 'runtime', query: runtimePages[index] },
    { namespace, source: 'ai', query: aiPages[index] },
  ])
  return {
    rows,
    aiRecords,
    unverifiedRuntimes,
    namespaceRequired: !targets.length,
    failures: pages.filter(({ query }) => query.error),
    isFetching: pages.some(({ query }) => query.isFetching),
    isLoading: pages.some(({ query }) => query.isLoading),
    refresh: () => pages.forEach(({ query }) => void query.refetch()),
  }
}
