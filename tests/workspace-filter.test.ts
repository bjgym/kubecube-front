import { describe, expect, it } from 'vitest'
import { clusterOptions, filterWorkspaces, matchesWorkspace, quotaPair } from '@/domain/workspace-filter'
import type { KubeResource } from '@/types/api'

const spaces = [
  { name: 'online-shop', cluster: 'production-shanghai', clusterLabel: '上海生产' },
  { name: 'shop-staging', cluster: 'staging-hangzhou', clusterLabel: '杭州预发' },
  { name: 'data-platform', cluster: 'production-shanghai', clusterLabel: '上海生产' },
]

describe('workspace filter', () => {
  it('matches the space name, the cluster or the cluster display name', () => {
    expect(matchesWorkspace(spaces[0]!, { keyword: 'shop', cluster: '' })).toBe(true)
    expect(matchesWorkspace(spaces[0]!, { keyword: 'shanghai', cluster: '' })).toBe(true)
    expect(matchesWorkspace(spaces[0]!, { keyword: '上海', cluster: '' })).toBe(true)
    expect(matchesWorkspace(spaces[0]!, { keyword: 'beijing', cluster: '' })).toBe(false)
  })

  it('narrows to one cluster', () => {
    expect(filterWorkspaces(spaces, { keyword: '', cluster: 'production-shanghai' }).map((item) => item.name)).toEqual([
      'online-shop',
      'data-platform',
    ])
  })

  it('treats an empty filter as no filter', () => {
    expect(filterWorkspaces(spaces, { keyword: '  ', cluster: ' ' })).toHaveLength(3)
  })

  it('offers one option per cluster with its display label', () => {
    expect(clusterOptions(spaces)).toEqual([
      { value: 'production-shanghai', label: '上海生产' },
      { value: 'staging-hangzhou', label: '杭州预发' },
    ])
  })
})

describe('quota pair', () => {
  it('returns null for a limit the quota does not set', () => {
    expect(quotaPair(undefined, 'requests.cpu')).toBeNull()
    const quota = {
      metadata: { name: 'q' },
      spec: { hard: { 'requests.cpu': '8' } },
      status: { used: { 'requests.cpu': '3' } },
    } as KubeResource
    expect(quotaPair(quota, 'requests.cpu')).toEqual({ used: 3, hard: 8 })
    expect(quotaPair(quota, 'requests.memory')).toBeNull()
  })
})
