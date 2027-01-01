import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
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

it('tests git integration credential connectivity from the credentials table modal', async () => {
  const api = {
    listIntegrationCredentials: vi.fn().mockResolvedValue({
      items: [
        { id: 11, name: 'git-https', scope: 'tenant', tenant: 'tenant-a', type: 'git_https' },
        { id: 12, name: 'git-ssh', scope: 'tenant', tenant: 'tenant-a', type: 'git_ssh' },
        { id: 13, name: 'mesh-token', scope: 'platform', type: 'mesh_token' },
      ],
      total: 3,
    }),
    listEnvironments: vi.fn().mockResolvedValue({ items: [] }),
    listMCPGatewayTokens: vi.fn().mockResolvedValue({ items: [] }),
    testIntegrationCredential: vi.fn().mockResolvedValue({
      ok: true,
      credential_id: 11,
      credential_type: 'git_https',
      repo_url: 'https://git.example/team/app.git',
      host: 'git.example',
      status: 'ok',
      message: 'ls-remote succeeded',
      warning: 'known_hosts is not configured',
      duration_ms: 123,
    }),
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
  const rows = await screen.findAllByRole('row')
  const httpsRow = rows.find((row) => row.textContent?.includes('git-https'))!
  const meshRow = rows.find((row) => row.textContent?.includes('mesh-token'))!
  expect(within(httpsRow).getByRole('button', { name: '测试连通性' })).toBeTruthy()
  expect(within(meshRow).queryByRole('button', { name: '测试连通性' })).toBeNull()
  fireEvent.click(within(httpsRow).getByRole('button', { name: '测试连通性' }))
  const dialog = within(await screen.findByRole('dialog'))
  fireEvent.change(dialog.getByLabelText('Git 仓库地址'), { target: { value: 'https://git.example/team/app.git' } })
  fireEvent.click(dialog.getByRole('button', { name: /测\s*试/ }))
  await waitFor(() => expect(api.testIntegrationCredential).toHaveBeenCalledWith(11, 'https://git.example/team/app.git', 'tenant-a'))
  const alert = await dialog.findByText('ls-remote succeeded')
  expect(alert.closest('.ant-alert')).not.toBeNull()
  expect(dialog.getByText(/known_hosts is not configured/)).toBeTruthy()
  expect(dialog.getByText(/状态：ok/)).toBeTruthy()
  expect(dialog.getByText(/耗时：123 ms/)).toBeTruthy()
})
