import { describe, expect, it } from 'vitest'
import {
  canRelease,
  DECLARE_MEMBER_PERMISSION,
  memberDeclarationDenied,
  memberFromForm,
  MEMBER_API_VERSION_BY_KIND,
  MEMBER_API_VERSIONS,
  MEMBER_KINDS,
  MEMBER_OBJECT_EXPLANATION,
  releaseMessage,
  validateMemberName,
} from '@/domain/agent-member'

describe('member name validation', () => {
  it('accepts the names Kubernetes itself accepts', () => {
    expect(validateMemberName('shop-web')).toBeNull()
    expect(validateMemberName('shop-web.v2')).toBeNull()
    expect(validateMemberName('a1')).toBeNull()
  })

  it('rejects an empty, upper-case or over-long name', () => {
    expect(validateMemberName('')).toContain('请输入')
    expect(validateMemberName('   ')).toContain('请输入')
    expect(validateMemberName('Shop-Web')).toContain('小写字母')
    expect(validateMemberName('shop_web')).toContain('小写字母')
    expect(validateMemberName('shop-')).toContain('开头结尾')
    expect(validateMemberName('a'.repeat(254))).toContain('253')
  })
})

describe('member form', () => {
  it('builds the reference the API takes once the form is valid', () => {
    expect(memberFromForm({ apiVersion: 'apps/v1', kind: 'Deployment', name: ' shop-web ' })).toEqual({
      apiVersion: 'apps/v1',
      kind: 'Deployment',
      name: 'shop-web',
    })
  })

  it('returns nothing while the form is incomplete', () => {
    expect(memberFromForm({ apiVersion: '', kind: 'Deployment', name: 'shop-web' })).toBeNull()
    expect(memberFromForm({ apiVersion: 'apps/v1', kind: '', name: 'shop-web' })).toBeNull()
    expect(memberFromForm({ apiVersion: 'apps/v1', kind: 'Deployment', name: 'Shop-Web' })).toBeNull()
  })

  it('offers the four api versions and kinds the console documented', () => {
    expect(MEMBER_API_VERSIONS).toEqual(['apps/v1', 'v1', 'batch/v1', 'networking.k8s.io/v1'])
    expect(MEMBER_KINDS).toEqual(['Deployment', 'StatefulSet', 'ConfigMap', 'Service'])
    expect(MEMBER_API_VERSION_BY_KIND).toEqual({
      Deployment: 'apps/v1',
      StatefulSet: 'apps/v1',
      ConfigMap: 'v1',
      Service: 'v1',
    })
    expect(MEMBER_OBJECT_EXPLANATION).toContain('Kubernetes 资源')
    expect(MEMBER_OBJECT_EXPLANATION).toContain('不会新建对象')
  })
})

describe('member release', () => {
  it('refuses a member nobody declared', () => {
    expect(canRelease('declared')).toBe(true)
    expect(canRelease('derived')).toBe(false)
  })

  it('says what releasing does and does not do', () => {
    const message = releaseMessage('Deployment', 'shop-web')
    expect(message).toContain('Deployment/shop-web')
    expect(message).toContain('不会被删除')
  })
})

describe('member declaration permission', () => {
  it('names the auth item and the namespace a denied operator has to ask about', () => {
    const message = memberDeclarationDenied('test-gym')
    expect(message).toContain('test-gym')
    expect(message).toContain(DECLARE_MEMBER_PERMISSION)
    expect(message).toContain('平台管理员')
  })
})
