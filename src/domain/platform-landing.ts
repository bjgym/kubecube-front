import { msg } from '@/shell/i18n/messages'
import type { RoleIdentities } from '@/types/api'

/**
 * Where the platform home sends each manager.
 *
 * The Vue platform home computed a landing page from the identity it had just
 * loaded and redirected there, so a platform administrator arrived at the user
 * list, a tenant administrator at their tenants, and a project administrator at
 * their projects. The React home is a card directory for everyone: a manager has
 * to read five cards and pick the one their role allows, and three of the five
 * are refused when they click them.
 */

export interface PlatformLanding {
  path: string
  /** The capability the landing page is for, so the page can say why. */
  reason: string
}

/**
 * The first page this identity can actually use.
 *
 * The order is the platform's own: a platform administrator manages accounts
 * first, a tenant administrator manages tenants, a project administrator
 * manages projects, and a reviewer has no platform page at all. An unknown
 * identity lands on the directory rather than a page it cannot open.
 */
export function platformLanding(roles: RoleIdentities): PlatformLanding | null {
  if (roles.platformAdmin) return { path: '/platform/user/list', reason: msg('平台管理员：先管理平台账号') }
  if (roles.tenantAdmin) return { path: '/platform/tenant/tenant', reason: msg('租户管理员：先管理租户与项目') }
  if (roles.projectAdmin) return { path: '/platform/tenant/project', reason: msg('项目管理员：先管理所属项目') }
  // A reviewer sees the permission-request queue, which lives in the
  // application centre, not on a platform page; it is the one identity that is
  // sent elsewhere on purpose.
  if (roles.reviewer) return { path: '/control/agent/approvals', reason: msg('审批人：先处理权限申请') }
  return null
}

/** The cards a home page offers, filtered to what this identity can open. */
export function availableLinks<T extends { path: string; roles?: Array<keyof RoleIdentities> }>(links: T[], roles: RoleIdentities): T[] {
  return links.filter((link) => !link.roles?.length || link.roles.some((role) => roles[role]))
}
