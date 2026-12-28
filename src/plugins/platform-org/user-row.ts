import { msg } from '@/shell/i18n/messages'
import type { KubeResource } from '@/types/api'
import { record } from '../shared'

// The user page's own derivations live away from the React component so the
// fields a row shows -- and the account state it infers -- can be tested.

export function userName(user: KubeResource): string {
  return user.metadata?.name || String(record(user).name || '')
}

/**
 * userField reads a field the platform may have written to either half of the
 * object. The Vue console looked at `spec` first and then `status`; the React
 * page only looked at `spec`, so `status.lastLoginTime` -- the one the backend
 * actually writes -- rendered as "—" on every real deployment while the mock
 * fixtures kept the old `spec.lastLogin` field working.
 */
export function userField(user: KubeResource, key: string): string {
  const spec = record(user.spec)
  const status = record(user.status)
  const value = spec[key] ?? status[key] ?? record(user)[key]
  return value === undefined || value === null ? '' : String(value)
}

const KNOWN_STATE = new Set(['', 'normal', 'active', 'enabled'])

export function userEnabled(user: KubeResource): boolean {
  return KNOWN_STATE.has(userField(user, 'state').toLowerCase())
}

/** A state the console does not recognise is not "enabled"; it is unknown. */
export function userStateKnown(user: KubeResource): boolean {
  const state = userField(user, 'state').toLowerCase()
  return state === '' ? true : KNOWN_STATE.has(state) || state === 'forbidden' || state === 'disabled'
}

export function isLocalLogin(loginType: string): boolean {
  return !loginType || loginType.toLowerCase() === 'normal'
}

export function loginTypeLabel(loginType: string): string {
  if (isLocalLogin(loginType)) return msg('本地')
  switch (loginType.toLowerCase()) {
    case 'oidc':
    case 'openid':
    case 'openid-connect':
      return 'OpenID'
    case 'ldap':
      return 'LDAP'
    case 'oauth':
    case 'sso':
      return 'OAuth'
    default:
      return loginType
  }
}

/** Password rules the platform enforces: 8-20 characters, two character classes, no space or CJK. */
export function passwordIssue(value: string): string | null {
  if (value.length < 8 || value.length > 20) return msg('密码需为 8–20 位')
  if (/\s/.test(value) || /[\u4E00-\u9FA5]/.test(value)) return msg('密码不能包含空格或中文字符')
  const categories = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((pattern) => pattern.test(value)).length
  if (categories < 2) return msg('密码至少包含字母、数字、特殊字符中的两类')
  return null
}

/** A user account is 2-64 characters, and does not start with a digit or separator. */
export function accountIssue(value: string): string | null {
  if (!value) return msg('请输入登录账号')
  if (value.length < 2 || value.length > 64) return msg('登录账号需为 2–64 位')
  if (!/^[a-z0-9]([-a-z0-9._]*[a-z0-9])?$/i.test(value)) return msg('账号只能包含字母、数字、中划线、下划线和点，且不能以分隔符开头或结尾')
  return null
}
