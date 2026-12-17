import type { AgentApi } from '@/api/agent'
import type { AgentList, AgentPermission, ResourceGroup } from '@/types/agent'

/** The workspace the centre acts on: the selected cluster and namespace, plus
 * the lists the create dialogs offer. They come from ScopeService so an operator
 * creates groups where they are actually working. */
export interface AgentScope {
  cluster: string
  namespace: string
  /** True when the operator chose 全部空间; namespace is then empty. */
  allNamespaces: boolean
  clusters: Array<{ value: string; label: string; disabled?: boolean; title?: string }>
  namespaces: string[]
}

/** A namespace cannot contain underscores, so this cannot collide with one. */
const ALL_NAMESPACES_KEY = '__all__'

/**
 * Whether the scope covers every namespace of the current selection.
 *
 * `namespace` is empty in this state because ScopeService keeps the sentinel in
 * the URL. Reads can aggregate the selected namespaces; writes cannot, because
 * a resource group or authorization has to name the one namespace it belongs to.
 */
export function agentListsAllNamespaces(scope: AgentScope): boolean {
  return scope.allNamespaces && !scope.namespace
}

/**
 * The query key for resource groups in one scope.
 *
 * The all-spaces key carries the namespace list because the aggregate changes
 * when the scope loads another namespace; a single-namespace key keeps the
 * shape the views have always used.
 */
export function agentGroupsQueryKey(scope: AgentScope): unknown[] {
  if (agentListsAllNamespaces(scope)) {
    return ['agent', 'groups', scope.cluster, ALL_NAMESPACES_KEY, scope.namespaces]
  }
  return ['agent', 'groups', scope.cluster, scope.namespace]
}

/**
 * Resource groups in the current scope.
 *
 * Under 全部空间 the list is the union of each namespace's list in the current
 * scope. The console does not ask the API for an unscoped list:
 * that query is authorized at the platform level and would not answer every
 * tenant or project manager who can read each of their spaces.
 */
export async function listGroupsForScope(api: AgentApi, scope: AgentScope): Promise<AgentList<ResourceGroup>> {
  if (!agentListsAllNamespaces(scope)) {
    return api.listResourceGroups(scope.namespace, scope.cluster)
  }
  const pages = await Promise.all(scope.namespaces.map((namespace) => api.listResourceGroups(namespace, scope.cluster)))
  return {
    items: pages.flatMap((page) => page.items),
    total: pages.reduce((total, page) => total + page.total, 0),
  }
}

export function agentPermissionsQueryKey(scope: AgentScope): unknown[] {
  if (agentListsAllNamespaces(scope)) {
    return ['agent', 'permissions', scope.cluster, ALL_NAMESPACES_KEY, scope.namespaces]
  }
  return ['agent', 'permissions', scope.namespace]
}

/** Authorizations in the current scope, aggregated the same way as groups. */
export async function listPermissionsForScope(api: AgentApi, scope: AgentScope): Promise<AgentList<AgentPermission>> {
  if (!agentListsAllNamespaces(scope)) {
    return api.listAgentPermissions(scope.namespace)
  }
  const pages = await Promise.all(scope.namespaces.map((namespace) => api.listAgentPermissions(namespace)))
  return {
    items: pages.flatMap((page) => page.items),
    total: pages.reduce((total, page) => total + page.total, 0),
  }
}
