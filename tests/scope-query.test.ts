import { describe, expect, it } from 'vitest'
import { mergeScopeQuery, navigateToScope, pickScopeQuery, withScopeQuery } from '@/router/scope-query'
import type { QueryRecord } from '@/router/scope-query'

const query = { tenant: 'retail', project: 'shop', cluster: 'prod', namespace: 'online', podName: 'web-1' } satisfies QueryRecord

describe('scope query compatibility', () => {
  it('keeps only the four context keys when requested', () => {
    expect(pickScopeQuery(query)).toEqual({ tenant: 'retail', project: 'shop', cluster: 'prod', namespace: 'online' })
  })
  it('inherits context without discarding route-specific query', () => {
    expect(withScopeQuery({ path: '/control/pods/1/log', query: { containerName: 'app' } }, query)).toEqual({
      path: '/control/pods/1/log',
      query: { tenant: 'retail', project: 'shop', cluster: 'prod', namespace: 'online', containerName: 'app' },
    })
  })
  it('supports string navigation while retaining context', () => {
    expect(withScopeQuery('/namespace', query)).toEqual({ path: '/namespace', query: pickScopeQuery(query) })
  })
  it('navigates with one explicit scope target and overrides the clicked namespace', async () => {
    const pushes: unknown[] = []
    const router = { push: async (location: unknown) => pushes.push(location) }
    await navigateToScope(router, '/control/deployments/list', query, { cluster: 'staging', namespace: 'shop-staging' })
    expect(pushes).toEqual([
      {
        path: '/control/deployments/list',
        query: { tenant: 'retail', project: 'shop', cluster: 'staging', namespace: 'shop-staging' },
      },
    ])
  })
  it('replaces the four context keys and keeps the rest of the URL', () => {
    const merged = mergeScopeQuery('tenant=retail&cluster=prod&keyword=shop&container=app', {
      tenant: 'data-ai',
      cluster: 'staging',
      project: '',
      namespace: '',
    })
    expect(merged).toBe('?tenant=data-ai&cluster=staging&keyword=shop&container=app')
  })

  it('drops a context key the new scope leaves empty', () => {
    expect(mergeScopeQuery('tenant=retail&project=shop&namespace=online', { tenant: 'retail', project: '', namespace: '' })).toBe(
      '?tenant=retail',
    )
  })

  it('returns an empty search when nothing is left', () => {
    expect(mergeScopeQuery('tenant=retail', { tenant: '', project: '', cluster: '', namespace: '' })).toBe('')
  })
})
