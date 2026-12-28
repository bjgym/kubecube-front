import { AxiosHeaders } from 'axios'
import { describe, expect, it } from 'vitest'
import { mockAdapter } from '@/api/mock/adapter'

async function inventory(params: Record<string, unknown>): Promise<string[]> {
  const response = await mockAdapter({
    url: '/api/v1/cube/clusters/subnamespaces',
    method: 'GET',
    params,
    data: undefined,
    headers: new AxiosHeaders(),
  } as never)
  const data = response.data as { items: Array<{ namespace: string }> }
  return data.items.map((item) => item.namespace)
}

describe('mock subnamespace inventory', () => {
  it('filters by the requested cluster and tenant', async () => {
    expect(await inventory({ cluster: 'production-shanghai', tenant: 'digital-retail' })).toEqual(['online-shop', 'member-center'])
    expect(await inventory({ cluster: 'staging-hangzhou', tenant: 'data-ai' })).toEqual(['data-platform'])
  })

  it('accepts a pipe-separated tenant list and keeps unowned namespaces out of a tenant query', async () => {
    expect(await inventory({ tenant: 'digital-retail|data-ai' })).toEqual(['online-shop', 'member-center', 'data-platform', 'shop-staging'])
  })
})
