import { msg } from '@/shell/i18n/messages'
/**
 * The words an operator reads when a pre-check says an action is unavailable.
 *
 * The messages name the namespace and the authorization item the backend will
 * actually check, so an operator can tell an administrator exactly what to
 * grant instead of forwarding a bare 403.
 */

export function groupCreateDenied(namespace: string): string {
  return msg(
    '当前账号没有在命名空间 {{0}} 创建资源组的权限（resourcegroups）。请联系平台管理员或该空间的管理员授予权限。',
    namespace || '—',
  )
}

export function sessionCreateDenied(namespace: string): string {
  return msg('当前账号没有在命名空间 {{0}} 创建会话的权限（agentsessions）。请联系平台管理员或该空间的管理员授予权限。', namespace || '—')
}

export function permissionCreateDenied(namespace: string): string {
  return msg(
    '当前账号没有在命名空间 {{0}} 创建授权的权限（agentpermissions）。请联系平台管理员或该空间的管理员授予权限。',
    namespace || '—',
  )
}

export function memberReleaseDenied(namespace: string): string {
  return msg(
    '当前账号没有在命名空间 {{0}} 移除成员的权限（resourcegroups/members 的 delete 权限）。请联系平台管理员或该空间的管理员授予权限。',
    namespace || '—',
  )
}

export function accessCheckFailedMessage(action: string): string {
  return msg('无法确认{{0}}的权限；仍可尝试，服务端会再次校验。', action)
}
