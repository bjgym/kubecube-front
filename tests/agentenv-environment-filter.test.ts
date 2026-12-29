import { afterEach, describe, expect, it, vi } from 'vitest'
import { AgentEnvApi } from '@/plugins/agentenv/domain/api'
import { environmentListRequest } from '@/plugins/agentenv/domain/helpers'

const scope = {
  cluster: 'production-shanghai',
  namespace: 'online-shop',
  tenant: 'digital-retail',
  project: 'online-business',
}

describe('agentenv environment list parameters', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('keeps the selected namespace for a non-platform administrator even with the include-all switch on', async () => {
    const request = environmentListRequest(scope, {
      platformAdmin: false,
      includeAllNamespaces: true,
      omitTenancyWhenAllNamespaces: true,
    })
    expect(request.enabled).toBe(true)
    expect(request.filter).toMatchObject({
      cluster: 'production-shanghai',
      namespace: 'online-shop',
      tenant: 'digital-retail',
      project: 'online-business',
    })

    const fetchMock = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ items: [], total: 0 }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    await new AgentEnvApi('/api/v1/agentenv').listEnvironments(request.filter)

    const url = new URL(String(fetchMock.mock.calls[0][0]), 'https://console.example')
    expect(url.pathname).toBe('/api/v1/agentenv/v1/environments')
    expect(url.searchParams.get('cluster')).toBe('production-shanghai')
    // A pooled runtime lives outside its owner's workspace.
    expect(url.searchParams.get('source_namespace')).toBe('online-shop')
    expect(url.searchParams.has('namespace')).toBe(false)
    expect(url.searchParams.get('tenant')).toBe('digital-retail')
    expect(url.searchParams.get('project')).toBe('online-business')
  })

  it('does not enable a non-platform list before a namespace is selected', () => {
    const request = environmentListRequest({ ...scope, namespace: '' }, { platformAdmin: false, includeAllNamespaces: true })
    expect(request.enabled).toBe(false)
  })

  it('keeps the platform administrator all-namespace environment listing', () => {
    const request = environmentListRequest(scope, {
      platformAdmin: true,
      includeAllNamespaces: true,
      omitTenancyWhenAllNamespaces: true,
    })
    expect(request.enabled).toBe(true)
    expect(request.filter.namespace).toBeUndefined()
    expect(request.filter.tenant).toBeUndefined()
    expect(request.filter.project).toBeUndefined()
  })

  it('keeps the platform administrator runs and credentials listing with tenancy filters', () => {
    const request = environmentListRequest(scope, { platformAdmin: true, includeAllNamespaces: true })
    expect(request.enabled).toBe(true)
    expect(request.filter.namespace).toBeUndefined()
    expect(request.filter.tenant).toBe('digital-retail')
    expect(request.filter.project).toBe('online-business')
  })
})
