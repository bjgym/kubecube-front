import type { ManagerRole, RoleIdentities } from '@/types/api'
import { hasAnyRole, managerRoles } from './access'

export type FeatureKey = 'monitoring' | 'logseer' | 'audit' | 'netmgmt' | 'mcp'

export interface PagePolicy {
  roles?: ManagerRole[]
  feature?: FeatureKey
  requireAuditEnabled?: boolean
  requiresManager?: boolean
}

export interface FeatureAccess {
  monitoring: boolean
  logseer: boolean
  audit: boolean
  netmgmt: boolean
  mcp: boolean
}

/**
 * The single page-authorization table. Router guards and the sidebar both read
 * this table; do not add role or feature checks to route meta or navigation
 * items. More specific prefixes must come before their parents.
 *
 * An optional `match` narrows an entry to one exact path shape; it exists for
 * /platform/cluster/<cluster>/netmgmt, which belongs to a feature but lives
 * below the generic /platform/cluster/ prefix that must stay ungated.
 */
const policies: Array<{ prefix: string; policy: PagePolicy; match?: RegExp }> = [
  // The netmgmt tab of a cluster is the only cluster sub-page behind a feature.
  {
    prefix: '/platform/cluster/',
    match: /^\/platform\/cluster\/[^/]+\/netmgmt$/,
    policy: { roles: ['platformAdmin'], feature: 'netmgmt' },
  },
  { prefix: '/platform/user/', policy: { roles: ['platformAdmin'] } },
  { prefix: '/platform/quota', policy: { roles: ['platformAdmin'] } },
  { prefix: '/platform/audit', policy: { roles: ['platformAdmin'], feature: 'audit', requireAuditEnabled: true } },
  { prefix: '/platform/monitor/', policy: { feature: 'monitoring', requiresManager: true } },
  { prefix: '/platform/PrometheusRule/', policy: { roles: ['platformAdmin'], feature: 'monitoring' } },
  { prefix: '/platform/AlertmanagerConfig', policy: { roles: ['platformAdmin'], feature: 'monitoring' } },
  { prefix: '/platform/cluster/', policy: { roles: ['platformAdmin'] } },
  { prefix: '/platform/bootstrap', policy: { roles: ['platformAdmin'] } },
  { prefix: '/platform/tenant/project', policy: { roles: ['platformAdmin', 'tenantAdmin', 'projectAdmin'] } },
  { prefix: '/platform/tenant/member', policy: { roles: ['platformAdmin', 'tenantAdmin', 'projectAdmin'] } },
  { prefix: '/platform/tenant/', policy: { roles: ['platformAdmin', 'tenantAdmin'] } },
  { prefix: '/platform/role/', policy: { roles: ['platformAdmin', 'tenantAdmin', 'projectAdmin'] } },
  { prefix: '/platform/nsquota', policy: { roles: ['platformAdmin', 'tenantAdmin', 'projectAdmin'] } },
  // Anything else under /platform is manager-only; the specific entries above
  // decide which manager role may see it.
  { prefix: '/platform/', policy: { requiresManager: true } },
  { prefix: '/control/dashboard', policy: { feature: 'monitoring' } },
  { prefix: '/control/PrometheusRule/', policy: { feature: 'monitoring' } },
  { prefix: '/control/AlertmanagerConfig', policy: { feature: 'monitoring' } },
  { prefix: '/control/lens/', policy: { feature: 'logseer' } },
  { prefix: '/control/logconfigs/', policy: { feature: 'logseer' } },
  // The standalone netmgmt entry is manager-only; ordinary tenant users keep no
  // entry and the backend still filters with SSAR.
  { prefix: '/control/netmgmt', policy: { feature: 'netmgmt', requiresManager: true } },
  // The MCP application centre. It is manager-only for now: a reviewer may need
  // the permissions and requests pages without being a platform/tenant/project
  // administrator, but RoleIdentities cannot express that identity yet, so the
  // guard is the manager check until the backend exposes it. Do not move these
  // checks into route meta: this table is the single authorization source.
  { prefix: '/control/agent/resource-groups', policy: { feature: 'mcp', requiresManager: true } },
  { prefix: '/control/agent/sessions', policy: { feature: 'mcp', requiresManager: true } },
  // Reviewer visibility for /control/agent/permissions depends on RoleIdentities
  // gaining a reviewer role; the feature gate stays here regardless.
  { prefix: '/control/agent/permissions', policy: { feature: 'mcp', requiresManager: true } },
  { prefix: '/control/agent/change-requests', policy: { feature: 'mcp', requiresManager: true } },
  // Reviewer visibility for /control/agent/requests depends on RoleIdentities
  // gaining a reviewer role; the feature gate stays here regardless.
  { prefix: '/control/agent/requests', policy: { feature: 'mcp', requiresManager: true } },
]

export function policyForPath(path: string): PagePolicy {
  return policies.find((entry) => path.startsWith(entry.prefix) && (!entry.match || entry.match.test(path)))?.policy || {}
}

export function canAccessPath(
  path: string,
  identities: RoleIdentities | undefined,
  features: FeatureAccess,
  auditEnabled: boolean,
): boolean {
  const policy = policyForPath(path)
  if (policy.requiresManager && !hasAnyRole(identities, managerRoles)) return false
  if (policy.roles?.length) {
    if (!identities || !policy.roles.some((role) => identities[role] === true)) return false
  }
  if (policy.feature && !features[policy.feature]) return false
  if (policy.requireAuditEnabled && !auditEnabled) return false
  return true
}
