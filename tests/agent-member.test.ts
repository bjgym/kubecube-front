import { describe, expect, it } from 'vitest'
import {
  canRelease,
  DECLARE_MEMBER_PERMISSION,
  filterMemberRows,
  memberDeclarationDenied,
  memberCandidateByKey,
  memberCandidateKey,
  memberCandidateLabel,
  memberCandidateMatches,
  memberCandidateOptions,
  memberFromForm,
  MEMBER_API_VERSION_BY_KIND,
  MEMBER_API_VERSIONS,
  MEMBER_KINDS,
  MEMBER_OBJECT_EXPLANATION,
  releaseMessage,
  sortMemberCandidates,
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

describe('member candidates', () => {
  const candidates = [
    { apiVersion: 'v1', kind: 'ConfigMap', name: 'shop-web-config', namespace: 'online-shop' },
    { apiVersion: 'apps/v1', kind: 'Deployment', name: 'order-service', namespace: 'online-shop' },
    { apiVersion: 'v1', kind: 'Service', name: 'shop-web', namespace: 'online-shop' },
    { apiVersion: 'apps/v1', kind: 'Deployment', name: 'shop-web', namespace: 'online-shop' },
    { apiVersion: 'v1', kind: 'Pod', name: 'shop-web-00-x7d9f', namespace: 'online-shop' },
  ]

  it('keys and labels a candidate by kind and name, and finds it back from the key', () => {
    const deployment = candidates[3]!
    expect(memberCandidateKey(deployment)).toBe('Deployment/shop-web')
    expect(memberCandidateLabel(deployment)).toBe('Deployment / shop-web')
    expect(memberCandidateByKey(candidates, 'Deployment/shop-web')).toEqual(deployment)
    expect(memberCandidateByKey(candidates, 'Deployment/missing')).toBeUndefined()
  })

  it('sorts usual member kinds first and keeps a kind outside the list after them', () => {
    const sorted = sortMemberCandidates([...candidates, { apiVersion: 'v1', kind: 'Widget', name: 'alpha', namespace: 'online-shop' }])
    expect(sorted.map(memberCandidateKey)).toEqual([
      'Deployment/order-service',
      'Deployment/shop-web',
      'ConfigMap/shop-web-config',
      'Service/shop-web',
      'Pod/shop-web-00-x7d9f',
      'Widget/alpha',
    ])
    // The input order is not changed in place.
    expect(candidates[0]?.kind).toBe('ConfigMap')
  })

  it('turns sorted candidates into AutoComplete options with unique keys', () => {
    expect(memberCandidateOptions(candidates).slice(0, 2)).toEqual([
      { value: 'Deployment/order-service', label: 'Deployment / order-service' },
      { value: 'Deployment/shop-web', label: 'Deployment / shop-web' },
    ])
  })

  it('matches kind, name, API version and Kind/name while requiring every typed token', () => {
    const deployment = candidates[3]!
    expect(memberCandidateMatches(deployment, '')).toBe(true)
    expect(memberCandidateMatches(deployment, 'shop')).toBe(true)
    expect(memberCandidateMatches(deployment, 'deploy shop')).toBe(true)
    expect(memberCandidateMatches(deployment, 'apps/v1')).toBe(true)
    expect(memberCandidateMatches(deployment, 'Deployment/shop-web')).toBe(true)
    expect(memberCandidateMatches(deployment, 'config')).toBe(false)
    expect(memberCandidateMatches(deployment, 'shop config')).toBe(false)
  })

  it('filters the member table by kind, name, owner or class words', () => {
    const rows = [
      { kind: 'Deployment', name: 'shop-web', class: 'declared' as const, derivedFrom: '' },
      { kind: 'ReplicaSet', name: 'shop-web-6d8f', class: 'derived' as const, derivedFrom: 'Deployment/shop-web' },
    ]
    expect(filterMemberRows(rows, '')).toEqual(rows)
    expect(filterMemberRows(rows, 'deploy shop').map((row) => row.name)).toEqual(['shop-web', 'shop-web-6d8f'])
    expect(filterMemberRows(rows, '自动').map((row) => row.name)).toEqual(['shop-web-6d8f'])
    expect(filterMemberRows(rows, 'replicaset 6d8f').map((row) => row.name)).toEqual(['shop-web-6d8f'])
    expect(filterMemberRows(rows, 'missing')).toEqual([])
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
