import { useQuery } from '@tanstack/react-query'
import { canAccessResource, type ResourceAccessVerb } from '@/api/auth'
import { useAuthState } from '@/shell/auth-service'

/** The API group the agent CRDs live in; RBAC rules for them name this group. */
export const AGENT_API_GROUP = 'app.kubecube.io'

export interface AgentAccessCheck {
  cluster?: string
  namespace?: string
  resource: string
  subresource?: string
  verb: ResourceAccessVerb
  enabled?: boolean
}

/**
 * Asks the authorization gate whether the signed-in account may perform one
 * operation. The result is not treated as a verdict on failure: a query that
 * errored leaves the action available for the server to decide, while an
 * explicit `false` is what disables it and names the missing permission.
 */
export function useAgentAccess(input: AgentAccessCheck) {
  const user = useAuthState().user?.AccountId || ''
  const enabled = (input.enabled ?? true) && Boolean(user && input.cluster && input.namespace && input.resource)
  return useQuery({
    queryKey: ['agent', 'access', user, input.cluster || '', input.namespace || '', input.verb, input.resource, input.subresource || ''],
    queryFn: () =>
      canAccessResource({
        user,
        cluster: input.cluster || '',
        namespace: input.namespace || '',
        verb: input.verb,
        resource: input.resource,
        subresource: input.subresource,
        apiGroup: AGENT_API_GROUP,
      }),
    enabled,
    // Permissions can change while the page is open; re-check instead of
    // keeping the tab's first answer forever.
    staleTime: 0,
  })
}
