import type { PageRole, RoleIdentities } from '@/types/api'
import { hasAnyRole, managerRoles } from './access'

export type FeatureKey = 'monitoring' | 'logseer' | 'audit' | 'netmgmt' | 'agentenv' | 'mcp'

export interface PagePolicy {
  roles?: PageRole[]
  feature?: FeatureKey
  requireAuditEnabled?: boolean
  requiresManager?: boolean
}

export interface FeatureAccess {
  monitoring: boolean
  logseer: boolean
  audit: boolean
  netmgmt: boolean
  agentenv: boolean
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
export interface PolicyEntry {
  prefix: string
  policy: PagePolicy
  match?: RegExp
}

export const baselinePolicies: Array<PolicyEntry> = [
  { prefix: '/control/helm/repositories', policy: { roles: ['platformAdmin'] } },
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
  // /platform/tenant/member is a redirect to /platform/member now, but the
  // guard runs before that redirect commits. Keep its former audience here so
  // a project administrator never sees a 403 flash on the way.
  { prefix: '/platform/tenant/member', policy: { roles: ['platformAdmin', 'tenantAdmin', 'projectAdmin'] } },
  { prefix: '/platform/tenant/', policy: { roles: ['platformAdmin', 'tenantAdmin'] } },
  { prefix: '/platform/member', policy: { roles: ['platformAdmin', 'tenantAdmin', 'projectAdmin'] } },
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
  { prefix: '/control/baseline', policy: { feature: 'agentenv' } },
  // The platform tool source is system-wide: only platform administrators may
  // enter it, while ordinary users keep read access to tools through templates.
  { prefix: '/control/agentenv/tool-source', policy: { feature: 'agentenv', roles: ['platformAdmin'] } },
  { prefix: '/control/agentenv', policy: { feature: 'agentenv' } },
  // The MCP application centre is owner-accessible: a session owner must be
  // able to consent to or reject the modification requests their own session
  // submitted, so authentication and the MCP feature are the only gates here.
  // The server still decides which queues and records each identity can read
  // and act on; the tabs a role cannot use are hidden inside the console.
  { prefix: '/control/agent', policy: { feature: 'mcp' } },
]

export function policyForPath(path: string): PagePolicy {
  return baselinePolicies.find((entry) => path.startsWith(entry.prefix) && (!entry.match || entry.match.test(path)))?.policy || {}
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
