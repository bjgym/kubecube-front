import type { KubeResource } from '@/types/api'
import { record } from '../shared'

// The member page's own derivations live here, away from the React component,
// so the rules that decide what a member is — and which RoleBinding belongs to
// one — can be tested without rendering a page.

export type MemberScope = 'tenant' | 'project'

export interface BindingPayload {
  apiVersion: 'rbac.authorization.k8s.io/v1'
  kind: 'RoleBinding'
  metadata: {
    name: string
    namespace: string
    labels: Record<string, string>
    annotations: Record<string, string>
  }
  roleRef: { apiGroup: string; kind: string; name: string }
  subjects: Array<{ kind: string; name: string }>
}

export interface MemberRow {
  id: string
  user: string
  displayName: string
  role: string
  scopeType: MemberScope
  scopeName: string
  tenant: string
  project: string
  namespace: string
  /** The account is globally disabled, not disabled inside this one scope. */
  enabled: boolean
  /** The RoleBinding the platform materialized for this row, when it is known. */
  bindingName: string
}

export function name(resource?: KubeResource): string {
  // The users endpoint has historically answered with a flat `name` instead of
  // `metadata.name`; the user management page's helper already accepts both.
  // Member management asked only for metadata.name, so on that shape every
  // account became "" — member rows, the add dialog's labels and the account
  // lookups all lost the username.
  return resource?.metadata?.name || String(record(resource).name || '')
}

export function displayName(resource: KubeResource): string {
  return String(record(resource.spec).displayName || name(resource))
}

export interface UserOption {
  label: string
  value: string
}

/**
 * The account choices shared by the member page and the quick start wizard.
 * Building the options here keeps both surfaces reading the flat `/user` shape
 * the same way instead of handing the Select an empty value.
 */
export function userOptions(users: KubeResource[]): UserOption[] {
  return users.map((user) => {
    const value = name(user)
    return { label: `${displayName(user)} (${value})`, value }
  })
}

export function projectTenant(project: KubeResource): string {
  return String(project.metadata.labels?.['kubecube.io/tenant'] || record(project.spec).tenant || '')
}

export function tenantNamespace(resource: KubeResource): string {
  return String(record(resource.spec).namespace || `kubecube-tenant-${name(resource)}`)
}

export function projectNamespace(resource: KubeResource): string {
  return String(record(resource.spec).namespace || `kubecube-project-${name(resource)}`)
}

/**
 * userEnabled reads the account state the user page already writes.
 *
 * An account is enabled unless the platform marked it forbidden; a platform
 * that never wrote the field is enabled, which is what an empty state means.
 */
export function userEnabled(user: KubeResource): boolean {
  const state = String(record(user.spec).state || '').toLowerCase()
  return state === '' || state === 'normal' || state === 'active' || state === 'enabled'
}

/** scopeNamespace is the namespace the platform keeps a scope's bindings in. */
export function scopeNamespace(input: { scopeType: MemberScope; tenant?: KubeResource; project?: KubeResource }): string {
  if (input.scopeType === 'tenant') return input.tenant ? tenantNamespace(input.tenant) : ''
  return input.project ? projectNamespace(input.project) : ''
}

/**
 * memberRows turns the accounts' scopeBindings into one row per binding.
 *
 * The bindings are the fact: a role lives on a binding, so an account holding
 * two roles in one project is two rows, and 修改角色 means one of them.
 */
export function memberRows(input: {
  users: KubeResource[]
  tenants: KubeResource[]
  projects: KubeResource[]
  scopeType: MemberScope
  scopeName: string
}): MemberRow[] {
  const { users, tenants, projects, scopeType, scopeName } = input
  if (!scopeName) return []

  const scopeResource =
    scopeType === 'tenant' ? tenants.find((tenant) => name(tenant) === scopeName) : projects.find((project) => name(project) === scopeName)
  const namespace = scopeResource ? (scopeType === 'tenant' ? tenantNamespace(scopeResource) : projectNamespace(scopeResource)) : ''
  const tenant = scopeType === 'tenant' ? scopeName : scopeResource ? projectTenant(scopeResource) : ''
  const project = scopeType === 'project' ? scopeName : ''

  const rows = users.flatMap((user) => {
    const bindings = record(user.spec).scopeBindings
    if (!Array.isArray(bindings)) return []
    return bindings.flatMap((raw): MemberRow[] => {
      const binding = record(raw)
      if (binding.scopeType !== scopeType || binding.scopeName !== scopeName || !binding.role) return []
      const role = String(binding.role)
      return [
        {
          id: `${name(user)}-${scopeType}-${scopeName}-${role}`,
          user: name(user),
          displayName: displayName(user),
          role,
          scopeType,
          scopeName,
          tenant,
          project,
          namespace,
          enabled: userEnabled(user),
          bindingName: '',
        },
      ]
    })
  })

  return rows.sort((a, b) => a.user.localeCompare(b.user) || a.role.localeCompare(b.role))
}

/**
 * findBindingName picks the RoleBinding that carries one member's role.
 *
 * The console must not guess this name. The platform materializes bindings
 * itself, under a name it derives from the user, the role and the namespace,
 * so a console-invented `{user}-in-{namespace}` may match nothing and a delete
 * by that name would report success while changing nothing. Reading the name
 * back from the cluster is what makes 移除 and 修改角色 true operations.
 *
 * Bindings the platform did not label as its own are still accepted when no
 * labelled candidate exists, because older releases wrote them unlabelled.
 */
export function findBindingName(bindings: KubeResource[], user: string, role: string): string {
  let unlabelled = ''
  for (const binding of bindings) {
    const subjects = Array.isArray(record(binding).subjects) ? (record(binding).subjects as unknown[]) : []
    const subject = record(subjects[0])
    if (subject.kind !== 'User' || subject.name !== user) continue
    if (record(record(binding).roleRef).name !== role) continue
    const candidate = name(binding)
    if (!candidate) continue
    if (record(binding.metadata?.labels)['kubecube.io/rbac'] === 'true') return candidate
    if (!unlabelled) unlabelled = candidate
  }
  return unlabelled
}

/** bindingFor is the payload that grants one account one role in one scope. */
export function bindingFor(user: string, role: string, tenant: string, project: string, namespace: string): BindingPayload {
  const labels = {
    'kubecube.io/rbac': 'true',
    'kubecube.io/tenant': tenant,
    ...(project ? { 'kubecube.io/project': project } : {}),
  }
  return {
    apiVersion: 'rbac.authorization.k8s.io/v1',
    kind: 'RoleBinding',
    metadata: {
      name: `${user}-in-${namespace}`,
      namespace,
      labels,
      annotations: { 'kubecube.io/sync': 'true' },
    },
    roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'ClusterRole', name: role },
    subjects: [{ kind: 'User', name: user }],
  }
}
