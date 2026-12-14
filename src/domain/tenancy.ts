export const NAMESPACE_OWNER_LABEL = 'kubecube.io/namespace-owner'
export const NAMESPACE_TENANT_LABEL = 'kubecube.io/namespace-tenant'
export const NAMESPACE_LEVEL_LABEL = 'kubecube.io/namespace-level'

const PROJECT_OWNER_PREFIX = 'project-'

// Namespaces are selected through the ownership labels the platform writes:
// the owner covers the project's own namespace and its spaces, and the tenant
// key covers everything under the tenant when only a tenant is chosen.
export function namespaceLabelSelector(tenant?: string, project?: string): string {
  const selectors: string[] = []
  if (tenant) selectors.push(`${NAMESPACE_TENANT_LABEL}=${tenant}`)
  if (project) selectors.push(`${NAMESPACE_OWNER_LABEL}=${PROJECT_OWNER_PREFIX}${project}`)
  return selectors.join(',')
}

/**
 * workspaceNamespace reports whether a namespace is somewhere a workload or a
 * workload-hosting object can live: a space, or a namespace the platform does
 * not own as a tree node.
 *
 * The tree's middle nodes — a tenant's own namespace (level `tenant`) and the
 * project's own (level `project`) — are kept out: the member cluster's
 * structural-workload webhook refuses workloads there, a resource group created
 * there is refused by its own admission webhook, and a sandbox session's quota
 * chain cannot hang off them. The level decides, never the name, which is why
 * an unlabelled namespace stays true: the platform does not own it as a node,
 * and a hand-built namespace is still somewhere to work.
 */
export function workspaceNamespace(labels: Record<string, string> = {}): boolean {
  return (
    labels[NAMESPACE_LEVEL_LABEL] !== 'tenant' && labels[NAMESPACE_LEVEL_LABEL] !== 'project' && labels[NAMESPACE_LEVEL_LABEL] !== 'sandbox'
  )
}

export function namespaceTenant(labels: Record<string, string> = {}): string {
  return labels[NAMESPACE_TENANT_LABEL] || ''
}

export function namespaceProject(labels: Record<string, string> = {}): string {
  const owner = labels[NAMESPACE_OWNER_LABEL] || ''
  return owner.startsWith(PROJECT_OWNER_PREFIX) ? owner.slice(PROJECT_OWNER_PREFIX.length) : ''
}
