import { describe, expect, it, vi } from 'vitest'
import type { AgentApi } from '@/api/agent'
import { agentGroupsQueryKey, agentListsAllNamespaces, listGroupsForScope, type AgentScope } from '@/plugins/agent/scope'
import type { ResourceGroup } from '@/types/agent'

const selected: AgentScope = {
  cluster: 'production-shanghai',
  namespace: 'online-shop',
  allNamespaces: false,
  clusters: [{ value: 'production-shanghai', label: '生产集群' }],
  namespaces: ['online-shop', 'shop-staging'],
}

const allSpaces: AgentScope = { ...selected, namespace: '', allNamespaces: true }

function group(name: string, namespace: string): ResourceGroup {
  return { metadata: { name, namespace, uid: `uid-${namespace}-${name}` }, spec: { cluster: selected.cluster } }
}

describe('agent scope queries', () => {
  it('treats only an explicit all-spaces scope with no namespace as 全部空间', () => {
    expect(agentListsAllNamespaces(selected)).toBe(false)
    expect(agentListsAllNamespaces(allSpaces)).toBe(true)
    expect(agentListsAllNamespaces({ ...allSpaces, namespace: 'online-shop' })).toBe(false)
  })

  it('queries one namespace directly and keys the list by cluster and namespace', async () => {
    const api = {
      listResourceGroups: vi.fn().mockResolvedValue({ items: [group('shop-web', 'online-shop')], total: 1 }),
    } as unknown as AgentApi

    const result = await listGroupsForScope(api, selected)

    expect(api.listResourceGroups).toHaveBeenCalledTimes(1)
    expect(api.listResourceGroups).toHaveBeenCalledWith('online-shop', 'production-shanghai')
    expect(result.items.map((item) => item.metadata.name)).toEqual(['shop-web'])
    expect(agentGroupsQueryKey(selected)).toEqual(['agent', 'groups', 'production-shanghai', 'online-shop'])
  })

  it('never issues a platform list while the namespace is still loading', async () => {
    const api = { listResourceGroups: vi.fn().mockResolvedValue({ items: [], total: 0 }) } as unknown as AgentApi
    await listGroupsForScope(api, { ...selected, namespace: '' })
    expect(api.listResourceGroups).not.toHaveBeenCalled()
  })

  it('keeps the target cluster and namespace even when the API returns every cluster', async () => {
    const local = group('web', 'online-shop')
    const remote = { ...group('remote', 'online-shop'), spec: { cluster: 'testing' } }
    const api = {
      listResourceGroups: vi.fn().mockResolvedValue({ items: [remote, group('other', 'other-space'), local], total: 3 }),
    } as unknown as AgentApi
    expect(await listGroupsForScope(api, selected)).toEqual({ items: [local], total: 1 })
    expect(await listGroupsForScope(api, allSpaces)).toEqual({ items: [local], total: 1 })
  })

  it('aggregates resource groups across every namespace of the selected cluster', async () => {
    const api = {
      listResourceGroups: vi.fn((namespace?: string) =>
        Promise.resolve({
          items: [group(`group-${namespace}`, namespace || '')],
          total: 1,
        }),
      ),
    } as unknown as AgentApi

    const result = await listGroupsForScope(api, allSpaces)

    expect(api.listResourceGroups).toHaveBeenCalledTimes(2)
    expect(api.listResourceGroups).toHaveBeenNthCalledWith(1, 'online-shop', 'production-shanghai')
    expect(api.listResourceGroups).toHaveBeenNthCalledWith(2, 'shop-staging', 'production-shanghai')
    expect(result.items.map((item) => item.metadata.name)).toEqual(['group-online-shop', 'group-shop-staging'])
    expect(result.total).toBe(2)
    expect(agentGroupsQueryKey(allSpaces)).toEqual(['agent', 'groups', 'production-shanghai', '__all__', ['online-shop', 'shop-staging']])
  })
})
