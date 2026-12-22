import { describe, expect, it } from 'vitest'
import {
  buildMemberTree,
  canRelease,
  DECLARE_MEMBER_HINT,
  DECLARE_MEMBER_PERMISSION,
  filterMemberRows,
  memberDeclarationDenied,
  memberCandidateByKey,
  memberCandidateKey,
  memberCandidateLabel,
  memberCandidateMatches,
  memberCandidateOptions,
  memberFromForm,
  memberRefsFromSelection,
  MEMBER_API_VERSION_BY_KIND,
  MEMBER_API_VERSIONS,
  MEMBER_KINDS,
  MEMBER_OBJECT_EXPLANATION,
  releaseMessage,
  sortMemberCandidates,
  validateMemberName,
} from '@/domain/agent-member'

const anchor = (overrides: Partial<{ name: string; environmentName?: string; templateName?: string }> = {}) => ({
  apiVersion: 'app.kubecube.io/v1',
  kind: 'AgentEnvironment',
  name: 'env-shop-web-prod',
  namespace: 'online-shop',
  ...overrides,
})

describe('member name validation', () => {
  it('accepts the names Kubernetes itself accepts', () => {
    expect(validateMemberName('env-shop-web-prod')).toBeNull()
    expect(validateMemberName('env-shop.v2')).toBeNull()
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
    expect(memberFromForm({ apiVersion: 'app.kubecube.io/v1', kind: 'AgentEnvironment', name: ' env-shop-web-prod ' })).toEqual({
      apiVersion: 'app.kubecube.io/v1',
      kind: 'AgentEnvironment',
      name: 'env-shop-web-prod',
    })
  })

  it('returns nothing while the form is incomplete', () => {
    expect(memberFromForm({ apiVersion: '', kind: 'AgentEnvironment', name: 'env-shop-web-prod' })).toBeNull()
    expect(memberFromForm({ apiVersion: 'app.kubecube.io/v1', kind: '', name: 'env-shop-web-prod' })).toBeNull()
    expect(memberFromForm({ apiVersion: 'app.kubecube.io/v1', kind: 'AgentEnvironment', name: 'Env-Shop' })).toBeNull()
  })

  it('offers environment anchors and the usual Kubernetes resource kinds', () => {
    expect(MEMBER_API_VERSIONS).toEqual(['app.kubecube.io/v1', 'apps/v1', 'v1', 'batch/v1', 'networking.k8s.io/v1'])
    expect(MEMBER_KINDS).toEqual(['AgentEnvironment', 'Deployment', 'StatefulSet', 'ConfigMap', 'Service'])
    expect(MEMBER_API_VERSION_BY_KIND).toEqual({
      AgentEnvironment: 'app.kubecube.io/v1',
      Deployment: 'apps/v1',
      StatefulSet: 'apps/v1',
      ConfigMap: 'v1',
      Service: 'v1',
    })
    expect(DECLARE_MEMBER_HINT).toContain('多个')
    expect(DECLARE_MEMBER_HINT).toContain('Kubernetes 资源')
    expect(MEMBER_OBJECT_EXPLANATION).toContain('环境锚点')
    expect(MEMBER_OBJECT_EXPLANATION).toContain('自定义资源')
    expect(MEMBER_OBJECT_EXPLANATION).toContain('多个')
    expect(MEMBER_OBJECT_EXPLANATION).toContain('不会创建对象')
  })
})

describe('member selection', () => {
  const candidates = [
    anchor({ name: 'env-shop-web-canary', environmentName: '在线商城金丝雀环境' }),
    anchor({ name: 'env-order-preview', environmentName: '订单预览环境' }),
  ]

  it('resolves candidate keys and typed IDs into unique declarations and reports invalid IDs', () => {
    const result = memberRefsFromSelection(
      ['AgentEnvironment/env-shop-web-canary', ' env-order-preview ', 'env-shop-web-canary', 'Bad_Name'],
      candidates,
      { apiVersion: 'app.kubecube.io/v1', kind: 'AgentEnvironment' },
    )
    expect(result.members).toEqual([
      { apiVersion: 'app.kubecube.io/v1', kind: 'AgentEnvironment', name: 'env-shop-web-canary' },
      { apiVersion: 'app.kubecube.io/v1', kind: 'AgentEnvironment', name: 'env-order-preview' },
    ])
    expect(result.problems).toEqual(['Bad_Name：对象名称只能包含小写字母、数字、- 和 .，并以字母或数字开头结尾'])
  })

  it('resolves ordinary Kubernetes and custom resource candidates in one batch', () => {
    const mixed = [
      anchor({ name: 'env-order-preview', environmentName: '订单预览环境' }),
      { apiVersion: 'apps/v1', kind: 'Deployment', name: 'order-service', namespace: 'online-shop' },
      { apiVersion: 'logging.kubecube.io/v1', kind: 'LogConfig', name: 'shop-stdout', namespace: 'online-shop' },
      { apiVersion: 'v1', kind: 'ConfigMap', name: 'shop-web-config', namespace: 'online-shop' },
    ]
    const result = memberRefsFromSelection(
      ['Deployment/order-service', 'LogConfig/shop-stdout', 'shop-web-config', 'env-order-preview'],
      mixed,
      { apiVersion: 'v1', kind: 'ConfigMap' },
    )
    expect(result.members).toEqual([
      { apiVersion: 'apps/v1', kind: 'Deployment', name: 'order-service' },
      { apiVersion: 'logging.kubecube.io/v1', kind: 'LogConfig', name: 'shop-stdout' },
      { apiVersion: 'v1', kind: 'ConfigMap', name: 'shop-web-config' },
      { apiVersion: 'v1', kind: 'ConfigMap', name: 'env-order-preview' },
    ])
    expect(result.problems).toEqual([])
  })

  it('asks for at least one ID and a complete type when nothing resolvable is selected', () => {
    expect(memberRefsFromSelection([], candidates, { apiVersion: 'app.kubecube.io/v1', kind: 'AgentEnvironment' }).problems).toEqual([
      '请选择或输入至少一个对象名称',
    ])
    expect(memberRefsFromSelection(['env-order-preview'], candidates, { apiVersion: '', kind: 'AgentEnvironment' }).problems).toEqual([
      '请填写完整的 API 版本、资源类型与对象名称',
    ])
  })
})

describe('member release', () => {
  it('allows releasing any declared member and never a derived one', () => {
    expect(canRelease('declared', 'AgentEnvironment')).toBe(true)
    expect(canRelease('derived', 'AgentEnvironment')).toBe(false)
    expect(canRelease('declared', 'Deployment')).toBe(true)
    expect(canRelease('derived', 'Deployment')).toBe(false)
  })

  it('says what releasing does and does not do', () => {
    const message = releaseMessage('AgentEnvironment', 'env-shop-web-prod')
    expect(message).toContain('AgentEnvironment/env-shop-web-prod')
    expect(message).toContain('不会被删除')
    expect(message).toContain('对 AI 暂不可见')
    expect(message).toContain('重新绑定')

    const ordinary = releaseMessage('Deployment', 'web')
    expect(ordinary).toContain('Deployment/web')
    expect(ordinary).toContain('对象本身不会被删除')
  })
})

describe('member candidates', () => {
  const candidates = [
    anchor({ name: 'env-shop-web-canary', environmentName: '在线商城金丝雀环境', templateName: 'runtime-v1' }),
    anchor({ name: 'env-order-preview', environmentName: '订单预览环境', templateName: 'runtime-v1' }),
    anchor({ name: 'env-shop-web-prod', templateName: 'runtime-v1' }),
  ]

  it('keys a candidate by kind and name, labels it by environment name and finds it back by key', () => {
    const canary = candidates[0]!
    expect(memberCandidateKey(canary)).toBe('AgentEnvironment/env-shop-web-canary')
    expect(memberCandidateLabel(canary)).toBe('环境锚点 / 在线商城金丝雀环境')
    expect(memberCandidateLabel(candidates[2]!)).toBe('环境锚点 / env-shop-web-prod')
    expect(memberCandidateByKey(candidates, 'AgentEnvironment/env-shop-web-canary')).toEqual(canary)
    expect(memberCandidateByKey(candidates, 'AgentEnvironment/missing')).toBeUndefined()
    const widget = { apiVersion: 'example.com/v1', kind: 'Widget', name: 'cart', namespace: 'online-shop' }
    expect(memberCandidateLabel(widget)).toBe('Widget / cart')
    expect(memberCandidateKey(widget)).toBe('Widget/cart')
  })

  it('sorts anchors by name and keeps a kind outside the list after them', () => {
    const sorted = sortMemberCandidates([...candidates, { apiVersion: 'v1', kind: 'Widget', name: 'alpha', namespace: 'online-shop' }])
    expect(sorted.map(memberCandidateKey)).toEqual([
      'AgentEnvironment/env-order-preview',
      'AgentEnvironment/env-shop-web-canary',
      'AgentEnvironment/env-shop-web-prod',
      'Widget/alpha',
    ])
    // The input order is not changed in place.
    expect(candidates[0]?.name).toBe('env-shop-web-canary')
  })

  it('turns sorted candidates into AutoComplete options with unique keys', () => {
    expect(memberCandidateOptions(candidates)).toEqual([
      { value: 'AgentEnvironment/env-order-preview', label: '环境锚点 / 订单预览环境' },
      { value: 'AgentEnvironment/env-shop-web-canary', label: '环境锚点 / 在线商城金丝雀环境' },
      { value: 'AgentEnvironment/env-shop-web-prod', label: '环境锚点 / env-shop-web-prod' },
    ])
  })

  it('matches kind, name, environment name, API version and Kind/name while requiring every typed token', () => {
    const canary = candidates[0]!
    expect(memberCandidateMatches(canary, '')).toBe(true)
    expect(memberCandidateMatches(canary, '在线商城')).toBe(true)
    expect(memberCandidateMatches(canary, 'canary')).toBe(true)
    expect(memberCandidateMatches(canary, 'order')).toBe(false)
    expect(memberCandidateMatches(canary, 'app.kubecube.io/v1')).toBe(true)
    expect(memberCandidateMatches(canary, 'AgentEnvironment/env-shop-web-canary')).toBe(true)
    expect(memberCandidateMatches(canary, '在线 金丝雀')).toBe(true)
    expect(memberCandidateMatches(canary, 'deploy shop')).toBe(false)
  })

  it('filters the member table by kind, name, environment name, owner or class words', () => {
    const rows = [
      {
        kind: 'AgentEnvironment',
        name: 'env-shop-web-prod',
        environmentName: '在线商城生产环境',
        class: 'declared' as const,
        derivedFrom: '',
      },
      {
        kind: 'Deployment',
        name: 'shop-web',
        class: 'derived' as const,
        derivedFrom: 'AgentEnvironment/env-shop-web-prod',
      },
    ]
    expect(filterMemberRows(rows, '')).toEqual(rows)
    expect(filterMemberRows(rows, '在线商城').map((row) => row.name)).toEqual(['env-shop-web-prod'])
    expect(filterMemberRows(rows, 'deploy shop').map((row) => row.name)).toEqual(['shop-web'])
    expect(filterMemberRows(rows, '自动').map((row) => row.name)).toEqual(['shop-web'])
    expect(filterMemberRows(rows, 'env-shop').map((row) => row.name)).toEqual(['env-shop-web-prod', 'shop-web'])
    expect(filterMemberRows(rows, 'missing')).toEqual([])
  })
})

describe('member tree', () => {
  it('folds derived members under the declared member whose scope reached them', () => {
    const declared = [
      { ...anchor(), class: 'declared' as const },
      { ...anchor({ name: 'env-order-preview' }), class: 'declared' as const },
    ]
    const derived = [
      {
        apiVersion: 'apps/v1',
        kind: 'Deployment',
        name: 'shop-web',
        class: 'derived' as const,
        derivedFrom: 'AgentEnvironment/env-shop-web-prod',
      },
      {
        apiVersion: 'v1',
        kind: 'ConfigMap',
        name: 'shop-config',
        class: 'derived' as const,
        derivedFrom: 'AgentEnvironment/env-shop-web-prod',
      },
      {
        apiVersion: 'apps/v1',
        kind: 'ReplicaSet',
        name: 'shop-web-7f9d4b86c5',
        class: 'derived' as const,
        derivedFrom: 'Deployment/shop-web',
      },
      {
        apiVersion: 'v1',
        kind: 'Pod',
        name: 'shop-web-7f9d4b86c5-lhzz6',
        class: 'derived' as const,
        derivedFrom: 'ReplicaSet/shop-web-7f9d4b86c5',
      },
    ]

    const tree = buildMemberTree(declared, derived)
    expect(tree.map((row) => row.name)).toEqual(['env-shop-web-prod', 'env-order-preview'])
    expect(tree[0]?.children?.map((row) => row.name)).toEqual([
      'shop-web',
      'shop-config',
      'shop-web-7f9d4b86c5',
      'shop-web-7f9d4b86c5-lhzz6',
    ])
    expect(tree[1]?.children).toBeUndefined()
    expect(tree[0]?.children?.[0]?.children).toBeUndefined()
    expect(declared[0]).not.toHaveProperty('children')
  })

  it('leaves derived members without a declared root out of the folded tree but still searchable', () => {
    const declared = [
      {
        apiVersion: 'app.kubecube.io/v1',
        kind: 'AgentEnvironment',
        name: 'env-shop-web-prod',
        class: 'declared' as const,
      },
    ]
    const derived = [
      {
        apiVersion: 'apps/v1',
        kind: 'Deployment',
        name: 'shop-web',
        class: 'derived' as const,
        derivedFrom: 'AgentEnvironment/env-shop-web-prod',
      },
      {
        apiVersion: 'v1',
        kind: 'ConfigMap',
        name: 'orphan-config',
        class: 'derived' as const,
        derivedFrom: 'ConfigMap/not-declared',
      },
    ]

    const tree = buildMemberTree(declared, derived)
    expect(tree.map((row) => row.name)).toEqual(['env-shop-web-prod'])
    expect(tree[0]?.children?.map((row) => row.name)).toEqual(['shop-web'])
    expect(tree.flatMap((row) => row.children || []).map((row) => row.name)).not.toContain('orphan-config')
    expect(filterMemberRows([...declared, ...derived], 'orphan').map((row) => row.name)).toEqual(['orphan-config'])
  })

  it('does not loop when derived ownership cycles and leaves the cycle searchable', () => {
    const declared = [
      {
        apiVersion: 'app.kubecube.io/v1',
        kind: 'AgentEnvironment',
        name: 'env-shop-web-prod',
        class: 'declared' as const,
      },
    ]
    const derived = [
      {
        apiVersion: 'apps/v1',
        kind: 'Deployment',
        name: 'cycle-a',
        class: 'derived' as const,
        derivedFrom: 'Deployment/cycle-b',
      },
      {
        apiVersion: 'apps/v1',
        kind: 'Deployment',
        name: 'cycle-b',
        class: 'derived' as const,
        derivedFrom: 'Deployment/cycle-a',
      },
    ]

    const tree = buildMemberTree(declared, derived)
    expect(tree.map((row) => row.name)).toEqual(['env-shop-web-prod'])
    expect(tree[0]?.children).toBeUndefined()
    expect(filterMemberRows([...declared, ...derived], 'cycle').map((row) => row.name)).toEqual(['cycle-a', 'cycle-b'])
  })
})

describe('member declaration permission', () => {
  it('names the auth item and the namespace a denied operator has to ask about', () => {
    const message = memberDeclarationDenied('test-gym')
    expect(message).toContain('test-gym')
    expect(message).toContain(DECLARE_MEMBER_PERMISSION)
    expect(message).toContain('平台管理员')
    expect(message).toContain('添加资源组成员')
  })
})
