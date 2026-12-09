import type { ManagerRole, PageRole, RoleIdentities } from '@/types/api'

export const managerRoles: ManagerRole[] = ['platformAdmin', 'tenantAdmin', 'projectAdmin']

export function hasAnyRole(identities: RoleIdentities | undefined, roles?: readonly PageRole[]): boolean {
  if (!roles?.length) return true
  return Boolean(identities && roles.some((role) => identities[role] === true))
}

export function platformLanding(identities: RoleIdentities | undefined): string {
  if (identities?.platformAdmin) return '/platform/user/list'
  if (identities?.tenantAdmin) return '/platform/tenant/tenant'
  return '/platform/role/platform'
}

// The resource console home follows the capabilities of the installation. The
// dashboard is monitoring-backed; without it, workloads are the useful landing.
export function controlLanding(monitoring: boolean): string {
  return monitoring ? '/control/dashboard' : '/control/deployments/list'
}
