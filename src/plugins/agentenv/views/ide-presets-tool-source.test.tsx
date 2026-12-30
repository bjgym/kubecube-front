import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AgentEnvApi } from '../domain/api'
import type { AgentEnvContext } from '../domain/context'
import { ToolSourceView } from './ToolSourceView'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const scope = { cluster: 'member-1', namespace: 'space-a', tenant: 'tenant-a', project: 'project-a' }

function withQueryClient(node: Parameters<typeof QueryClientProvider>[0]['children']) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return <QueryClientProvider client={client}>{node}</QueryClientProvider>
}

function adminApi() {
  return Object.assign(new AgentEnvApi('/api/v1/agentenv'), {
    listToolSourceTools: vi.fn().mockResolvedValue({ items: [], total: 0 }),
    getToolSourceStatus: vi.fn().mockResolvedValue({
      revision: 'rev-1',
      total_bytes: 1000,
      used_bytes: 0,
      allow_on_demand: true,
      mode: 'online',
    }),
    getToolSourceSettings: vi.fn().mockResolvedValue({ revision: '1', allow_on_demand: true, upstreams: [] }),
    listToolSourceJobs: vi.fn().mockResolvedValue({ items: [], total: 0 }),
  })
}

describe('ToolSourceView IDE presets access', () => {
  it('shows the IDE presets tab only to platform administrators and loads it on demand', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      Response.json({
        items: [{ language: 'node', arch: 'amd64', version: '22.0.0', sha256: 'c'.repeat(64), size: 100 }],
      }),
    )
    const context: AgentEnvContext = { api: adminApi(), scope, platformAdmin: true }
    render(withQueryClient(<ToolSourceView context={context} />))

    const tab = await screen.findByRole('tab', { name: 'IDE 预设包' })
    expect(fetchSpy).not.toHaveBeenCalled()
    fireEvent.click(tab)
    expect(await screen.findByText('22.0.0')).toBeTruthy()
    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/v1/agentenv/v1/tool-source/ide-presets',
      expect.objectContaining({ method: 'GET', credentials: 'same-origin' }),
    )
  })

  it('hides the IDE presets tab from ordinary users', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const context: AgentEnvContext = {
      api: { listToolSourceTools: vi.fn().mockResolvedValue({ items: [], total: 0 }) } as unknown as AgentEnvApi,
      scope,
      platformAdmin: false,
    }
    render(withQueryClient(<ToolSourceView context={context} />))
    await screen.findByText('已就绪工具目录')
    expect(screen.queryByRole('tab', { name: 'IDE 预设包' })).toBeNull()
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})
