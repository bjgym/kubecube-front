import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { vi, expect, it, afterEach } from 'vitest'
import { CredentialsView } from './CredentialsView'
import { AgentEnvApi } from '../domain/api'
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
it('locks deletion when a hidden project or an upstream uses the credential', async () => {
  const api = {
    listIntegrationCredentials: vi
      .fn()
      .mockResolvedValue({ items: [{ id: 11, name: 'cred1', scope: 'tenant', tenant: 'tenant-a', type: 'git_https' }] }),
    getIntegrationCredentialUsage: vi
      .fn()
      .mockResolvedValue({ project_count: 2, upstream_count: 1, projects: [], upstreams: ['my-upstream'], compatible_templates: ['tpl'] }),
    listEnvironments: vi.fn().mockResolvedValue({ items: [] }),
    listMCPGatewayTokens: vi.fn().mockResolvedValue({ items: [] }),
    deleteIntegrationCredential: vi.fn(),
  }
  const scope = { tenant: 'tenant-a', cluster: 'c', namespace: 'ns', project: 'p' }
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <CredentialsView
        context={{ api: api as unknown as AgentEnvApi, currentUser: 'alice', tenantAdmin: true, scope }}
        selectedEnvId=""
        onSelectEnvironment={vi.fn()}
      />
    </QueryClientProvider>,
  )
  fireEvent.click(await screen.findByText('集成凭据'))
  fireEvent.click(await screen.findByRole('button', { name: /删\s*除/ }))
  const modal = within(await screen.findByRole('dialog'))
  await modal.findByText(/工程 2 个.*无可见引用/)
  expect(modal.getByText(/MCP 网关上游 1 个.*my-upstream/)).toBeTruthy()
  expect(api.getIntegrationCredentialUsage).toHaveBeenCalledWith(11, 'tenant-a', expect.anything())
  expect((modal.getByRole('button', { name: /删\s*除/ }) as HTMLButtonElement).disabled).toBe(true)
  expect(api.deleteIntegrationCredential).not.toHaveBeenCalled()
})
it('scopes status requests to the chosen cluster, namespace and environment without forwarding arbitrary endpoints', async () => {
  const fetch = vi.fn().mockImplementation(async () => new Response('{}'))
  vi.stubGlobal('fetch', fetch)
  const api = new AgentEnvApi('/a')
  await api.listGitSecretNames('c', 'space')
  await api.checkGitSecret('c', 'space', 'git-main')
  await api.checkNetworkHealth(12)
  await api.getRunCapabilities('env-id')
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    '/a/v1/git-secrets?cluster=c&namespace=space',
    '/a/v1/git-secrets?cluster=c&namespace=space&name=git-main',
    '/a/v1/networks/12/health',
    '/a/v1/environments/env-id/run-capabilities',
  ])
  expect(fetch.mock.calls[2][1].body).toBe('{}')
})
