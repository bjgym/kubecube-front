import type { KubeResource } from '@/types/api'

function record(value: unknown): Record<string, any> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, any>) : {}
}

export type RoleIdentity = 'platform' | 'tenant' | 'project'

/**
 * The level a role belongs to.
 *
 * The Vue console read `labels['kubecube.io/role']`, then `labels.scope`, then
 * `spec.scope`, then `spec.identity`, then the role-detail payload, and a role
 * that declared none of them fell into the current identity's own list. The
 * React page read only three of those and defaulted to `platform`, so a role
 * carrying a declaration it did not know about appeared on the platform tab --
 * where editing and deleting it acts on the wrong level.
 */
export function roleIdentity(
  role: KubeResource,
  detail: Record<string, any> | undefined,
  hints: { name: string; identity: RoleIdentity; fallback?: RoleIdentity },
): RoleIdentity {
  return declaredIdentity(role, detail, hints.name) ?? hints.fallback ?? hints.identity
}

/** The level the role declares about itself, or undefined when it declares none. */
export function declaredIdentity(role: KubeResource, detail: Record<string, any> | undefined, name: string): RoleIdentity | undefined {
  const labels = record(record(role.metadata).labels)
  const spec = record(role.spec)
  const candidates = [labels['kubecube.io/role'], labels.scope, spec.scope, spec.identity, record(detail?.items).scope]
  for (const candidate of candidates) {
    const value = String(candidate || '').trim()
    if (value === 'platform' || value === 'tenant' || value === 'project') return value
  }
  // A role named `<identity>-admin` belongs to that identity; the aggregated
  // default admin roles carry no declaration, and their name is all they have.
  const named = name.match(/^([a-z]+)-admin$/)
  if (named && (named[1] === 'platform' || named[1] === 'tenant' || named[1] === 'project')) {
    return named[1] as RoleIdentity
  }
  return undefined
}

/**
 * True when a role should appear on the page for `identity`.
 *
 * A role that declares its level appears on that one page only. A role that
 * declares nothing appears on the page the API returned it for -- it is that
 * page's own data, and refusing to show it would make the role unreachable.
 */
export function belongsToIdentity(
  role: KubeResource,
  detail: Record<string, any> | undefined,
  hints: { name: string; identity: RoleIdentity },
): boolean {
  const declared = declaredIdentity(role, detail, hints.name)
  if (!declared) return true
  return declared === hints.identity
}

/** Built-in roles come from the API, or from the aggregation rule the platform writes. */
export function roleBuiltIn(role: KubeResource, detail: Record<string, any> | undefined): boolean {
  return Boolean(detail?.builtin || record(role.spec).builtIn || record(role).aggregationRule)
}
