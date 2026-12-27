import type { AgentApi } from '@/api/agent'
import type { AgentList, ResourceGroup } from '@/types/agent'

/** The workspace the centre acts on: the selected cluster and namespace, plus
 * the lists the create dialogs offer. They come from ScopeService so an operator
 * creates groups where they are actually working. */
export interface AgentScope {
  cluster: string
  namespace: string
  /** The selected tenant/project, used only to prefill policy identity fields. */
  tenant?: string
  project?: string
  /** True when the operator chose 全部空间; namespace is then empty. */
  allNamespaces: boolean
  clusters: Array<{ value: string; label: string; disabled?: boolean; title?: string }>
  namespaces: string[]
  /** True in a namespace-grain workspace: readonly resource-group sessions only. */
  restricted?: boolean
  /** Tenant/project choices for the session wizard; current scope may add one. */
  tenants?: Array<{ name: string; uid?: string }>
  projects?: Array<{ name: string; uid?: string }>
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
  const namespaces = agentListsAllNamespaces(scope) ? scope.namespaces : [scope.namespace].filter(Boolean)
  if (!scope.cluster || !namespaces.length) return { items: [], total: 0 }
  // The pivot API can return groups for other clusters sharing this namespace.
  const pages = await Promise.all(
    namespaces.map(async (namespace) => {
      const page = await api.listResourceGroups(namespace, scope.cluster)
      return page.items.filter((group) => group.spec.cluster === scope.cluster && group.metadata.namespace === namespace)
    }),
  )
  const items = pages.flat()
  return { items, total: items.length }
}
