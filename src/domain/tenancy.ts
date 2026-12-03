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

export function workspaceNamespace(labels: Record<string, string> = {}): boolean {
  return labels[NAMESPACE_LEVEL_LABEL] !== 'sandbox'
}

export function namespaceTenant(labels: Record<string, string> = {}): string {
  return labels[NAMESPACE_TENANT_LABEL] || ''
}

export function namespaceProject(labels: Record<string, string> = {}): string {
  const owner = labels[NAMESPACE_OWNER_LABEL] || ''
  return owner.startsWith(PROJECT_OWNER_PREFIX) ? owner.slice(PROJECT_OWNER_PREFIX.length) : ''
}
