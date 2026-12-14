import { describe, expect, it } from 'vitest'
import { accountIssue, loginTypeLabel, passwordIssue, userEnabled, userField, userStateKnown } from '@/plugins/platform-org/user-row'
import type { KubeResource } from '@/types/api'

function user(spec: Record<string, unknown> = {}, status: Record<string, unknown> = {}): KubeResource {
  return { metadata: { name: 'zhang.wei' }, spec, status } as KubeResource
}

describe('user row derivations', () => {
  it('reads a field from spec, then status, then the object itself', () => {
    expect(userField(user({ email: 'a@example.com' }), 'email')).toBe('a@example.com')
    expect(userField(user({}, { lastLoginTime: '2026-12-01T00:00:00Z' }), 'lastLoginTime')).toBe('2026-12-01T00:00:00Z')
    expect(userField(user({ lastLogin: 'stale' }, { lastLoginTime: 'fresh' }), 'lastLogin')).toBe('stale')
    expect(userField({ metadata: { name: 'x' }, kind: 'User' } as KubeResource, 'kind')).toBe('User')
    expect(userField(user(), 'missing')).toBe('')
  })

  it('treats a missing state as enabled and a forbidden one as disabled', () => {
    expect(userEnabled(user())).toBe(true)
    expect(userEnabled(user({ state: 'active' })).valueOf()).toBe(true)
    expect(userEnabled(user({ state: 'forbidden' })).valueOf()).toBe(false)
    expect(userEnabled(user({ state: 'Disabled' })).valueOf()).toBe(false)
  })

  it('distinguishes an unknown state from a known one', () => {
    expect(userStateKnown(user())).toBe(true)
    expect(userStateKnown(user({ state: 'active' }))).toBe(true)
    expect(userStateKnown(user({ state: 'forbidden' }))).toBe(true)
    expect(userStateKnown(user({ state: 'weird' }))).toBe(false)
  })

  it('labels the login types the platform writes', () => {
    expect(loginTypeLabel('normal')).toBe('本地')
    expect(loginTypeLabel('')).toBe('本地')
    expect(loginTypeLabel('oidc')).toBe('OpenID')
    expect(loginTypeLabel('ldap')).toBe('LDAP')
    expect(loginTypeLabel('oauth')).toBe('OAuth')
    expect(loginTypeLabel('custom')).toBe('custom')
  })

  it('enforces the password rules the platform documents', () => {
    expect(passwordIssue('short')).toBe('密码需为 8–20 位')
    expect(passwordIssue('a'.repeat(21))).toBe('密码需为 8–20 位')
    expect(passwordIssue('abcdefgh')).toBe('密码至少包含字母、数字、特殊字符中的两类')
    expect(passwordIssue('abcd 1234')).toBe('密码不能包含空格或中文字符')
    expect(passwordIssue('abcd1234')).toBeNull()
    expect(passwordIssue('Abcd123!')).toBeNull()
  })

  it('enforces the account rules', () => {
    expect(accountIssue('')).toBe('请输入登录账号')
    expect(accountIssue('a')).toBe('登录账号需为 2–64 位')
    expect(accountIssue('-name')).toBe('账号只能包含字母、数字、中划线、下划线和点，且不能以分隔符开头或结尾')
    expect(accountIssue('zhang.wei')).toBeNull()
    expect(accountIssue('zhang-wei_01')).toBeNull()
  })
})
