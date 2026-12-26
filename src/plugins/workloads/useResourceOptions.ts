import { useQuery } from '@tanstack/react-query'
import { getResourceConfig } from '@/config/resources'
import { useScopeState } from '@/shell/scope-service'
import { readResourcePages } from '@/domain/resource-pages'
import type { ResourceDefinition } from '@/api/resource'

export function useResourceOptions(key: string, enabled = true, definition?: ResourceDefinition) {
  const scope = useScopeState()
  const config = definition ?? getResourceConfig(key)
  const namespace = config?.namespaced ? scope.namespace : undefined
  return useQuery({
    queryKey: ['resource-options', key, scope.cluster, namespace],
    queryFn: ({ signal }) => readResourcePages(config!, { cluster: scope.cluster, namespace }, signal),
    enabled: enabled && Boolean(scope.cluster && config && (!config.namespaced || namespace)),
    staleTime: 15_000,
    retry: false,
  })
}
