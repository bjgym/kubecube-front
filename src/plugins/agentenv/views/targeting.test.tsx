import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { vi, expect, it, afterEach } from 'vitest'
import { RunsView } from '../views/RunsView'
import { LLMConfigView } from './LLMConfigView'
import { MiddlewareInstancesView } from './MiddlewareView'
import { MaskedPrivateKey } from '../components/AccessGuide'
import { AgentEnvApi } from '../domain/api'
import { effectiveExpiry, providerAvailable, wireAllowed, runActive } from '../domain/targets'
import { readOnlyTool, toolLabel } from '../domain/access'
import type { LLMProvider } from '../domain/types'
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
const scope = { cluster: 'a', namespace: 'n', tenant: 'foo', project: 'project' }
function mount(selected: string, items: unknown[], ready = false) {
  const api = {
    listEnvironments: vi.fn().mockResolvedValue({ items }),
    listRuns: vi.fn().mockResolvedValue({ items: [] }),
    getEnvironmentStatus: vi.fn().mockResolvedValue({ runtime: { ready, envd_ok: ready } }),
    listLLMProviders: vi.fn().mockResolvedValue({ items: [] }),
    getRunCapabilities: vi.fn().mockResolvedValue({
      environment_id: selected,
      checked_at: '2026-12-26T01:00:00Z',
      tools: [
        { name: 'claude', installed: false, models: [], model_status: 'protocol_unavailable', protocol: '' },
        { name: 'codex', installed: true, models: ['permitted'], model_status: 'configured', protocol: 'openai-responses' },
      ],
    }),
    startRun: vi.fn(),
  }
  const onSelectEnvironment = vi.fn()
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RunsView
        context={{ api: api as unknown as AgentEnvApi, scope }}
        selectedEnvId={selected}
        onSelectEnvironment={onSelectEnvironment}
      />
    </QueryClientProvider>,
  )
  return { api, onSelectEnvironment }
}
it('loads cross-environment usage before deleting a provider and blocks referenced keys', async () => {
  const api = {
    listEnvironments: vi.fn().mockResolvedValue({ items: [] }),
    listLLMProviders: vi.fn().mockResolvedValue({
      items: [
        { id: 9, name: 'my-provider', scope: 'platform', enabled: true, protocol: 'openai', wire_api: 'openai-chat', allowed_models: [] },
      ],
    }),
    getLLMProviderUsage: vi.fn().mockResolvedValue({ templates: 3, keys: 6, active_keys: 4 }),
    deleteLLMProvider: vi.fn(),
  }
  render(
    <QueryClientProvider client={new QueryClient()}>
      <LLMConfigView
        context={{ api: api as unknown as AgentEnvApi, scope, platformAdmin: true }}
        selectedEnvId=""
        onSelectEnvironment={vi.fn()}
      />
    </QueryClientProvider>,
  )
  fireEvent.click(await screen.findByRole('button', { name: /删\s*除/ }))
  await screen.findByText(/关联模板 3 个.*虚拟 Key 6 个.*有效 4 个/)
  const confirm = screen.getByRole('button', { name: '确认删除' }) as HTMLButtonElement
  expect(confirm.disabled).toBe(true)
  expect(api.getLLMProviderUsage).toHaveBeenCalledWith(9, expect.anything())
  expect(api.deleteLLMProvider).not.toHaveBeenCalled()
})
it('does not redirect a missing deep link to a same-name environment', async () => {
  const { api, onSelectEnvironment } = mount('old', [{ name: 'shop', id: 'new', status: 'running' }])
  await screen.findByText(/无法使用环境 old/)
  expect(onSelectEnvironment).not.toHaveBeenCalled()
  expect(api.listRuns).not.toHaveBeenCalled()
  expect((screen.getByRole('button', { name: /下发 E2E/ }) as HTMLButtonElement).disabled).toBe(true)
})
it('requires a ready runtime and rejects whitespace-only runs', async () => {
  const { api } = mount('env', [{ name: 'shop', id: 'env', status: 'running' }], true)
  const open = screen.getByRole('button', { name: /下发 E2E/ }) as HTMLButtonElement
  await waitFor(() => expect(open.disabled).toBe(false))
  fireEvent.click(open)
  await screen.findByText(/默认模型 permitted/)
  fireEvent.change(await screen.findByLabelText('执行提示词'), { target: { value: '   ' } })
  fireEvent.click(screen.getByRole('button', { name: '立即执行' }))
  await screen.findByText('请输入执行提示词')
  expect(api.startRun).not.toHaveBeenCalled()
})
it('keeps SSH line breaks and hides private key text until requested', () => {
  render(<MaskedPrivateKey value={'a\nb'} />)
  const area = screen.getByRole('textbox') as HTMLTextAreaElement
  expect(area.value).toBe('a\nb')
  expect(area.style.color).toBe('transparent')
  fireEvent.click(screen.getByText(/显示 10/))
  expect(area.style.color).toBe('')
})
it('limits key expiry, tenant and protocol options and stops completed runs', () => {
  const now = Date.parse('2026-01-01T00:00:00Z')
  expect(effectiveExpiry(120, '2026-01-01T00:30:00Z', now).getTime()).toBe(now + 30 * 60000)
  const provider = { enabled: true, scope: 'tenant', tenant: 'a' } as LLMProvider
  expect(providerAvailable(provider, 'b')).toBe(false)
  expect(providerAvailable({ ...provider, enabled: false }, 'a')).toBe(false)
  expect(providerAvailable(provider, 'a')).toBe(true)
  expect(wireAllowed('openai', 'anthropic-messages')).toBe(false)
  expect(runActive({ status: 'passed' })).toBe(false)
  expect(runActive({ status: 'running' })).toBe(true)
  expect(readOnlyTool('pipeline_run_logs')).toBe(true)
  expect(readOnlyTool('shell_exec')).toBe(false)
  expect(toolLabel('middleware_reset_seed')).toContain('重置')
})
it('scopes credentials and tool catalogue requests', async () => {
  const fetch = vi.fn().mockImplementation(async () => new Response('{"items":[]}'))
  vi.stubGlobal('fetch', fetch)
  const api = new AgentEnvApi('/api/v1/agentenv')
  await api.listIntegrationCredentials(undefined, 'alpha')
  await api.listIntegrationCredentials(undefined, 'beta')
  await api.listGatewayTools('ci')
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    '/api/v1/agentenv/v1/credentials?tenant=alpha',
    '/api/v1/agentenv/v1/credentials?tenant=beta',
    '/api/v1/agentenv/v1/mcp-gateway/tools?scope_type=ci',
  ])
})

it('routes visible app bindings to the matching environment and blocks uninstall while in use', async () => {
  const api = {
    listMiddlewareInstances: vi.fn().mockResolvedValue({
      items: [{ id: 12, name: 'cache', cluster: 'a', namespace: 'n', spec: {}, status: 'running', shareable: true, resource_refs: [] }],
    }),
    getMiddlewareUsage: vi.fn().mockResolvedValue({
      total: 2,
      items: [{ id: 'app1', name: 'consumer', alias: 'cache', cluster: 'a', namespace: 'n', mode: 'app_baseline' }],
    }),
    deleteMiddlewareInstance: vi.fn(),
  }
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MiddlewareInstancesView context={{ api: api as unknown as AgentEnvApi, scope }} />
    </QueryClientProvider>,
  )
  fireEvent.click(await screen.findByRole('button', { name: /卸\s*载/ }))
  const link = await screen.findByRole('link', { name: /consumer/ })
  expect(link.getAttribute('href')).toContain('/control/baseline/environments?cluster=a&namespace=n&envId=app1')
  await screen.findByText(/另有 1 个不可见绑定/)
  expect((screen.getAllByRole('button', { name: /^卸\s*载$/ }).at(-1) as HTMLButtonElement).disabled).toBe(true)
  expect(api.deleteMiddlewareInstance).not.toHaveBeenCalled()
})

it('prevents an out-of-scope model from starting and keeps the prompt after authorization changes', async () => {
  const { api } = mount('e1', [{ name: 'environment', id: 'e1', status: 'running' }], true)
  const open = screen.getByRole('button', { name: /下发 E2E/ }) as HTMLButtonElement
  await waitFor(() => expect(open.disabled).toBe(false))
  fireEvent.click(open)
  await screen.findByText(/默认模型 permitted/)
  expect(api.getRunCapabilities).toHaveBeenCalledWith('e1', expect.anything())
  const prompt = screen.getByLabelText('执行提示词') as HTMLTextAreaElement
  fireEvent.change(prompt, { target: { value: 'do work' } })
  const model = screen.getByLabelText('模型（可选）')
  fireEvent.change(model, { target: { value: 'other' } })
  await screen.findByText(/所填模型与该 CLI 环境授权不匹配/)
  const confirm = screen.getByRole('button', { name: '立即执行' }) as HTMLButtonElement
  expect(confirm.disabled).toBe(true)
  expect(api.startRun).not.toHaveBeenCalled()
  fireEvent.change(model, { target: { value: 'permitted' } })
  api.startRun.mockRejectedValueOnce(new Error('已撤销授权'))
  await waitFor(() => expect(confirm.disabled).toBe(false))
  fireEvent.click(confirm)
  await screen.findByText('已撤销授权')
  expect(prompt.value).toBe('do work')
  expect(api.startRun).toHaveBeenCalledWith('e1', expect.objectContaining({ cli_name: 'codex', env: { AGENTENV_MODEL: 'permitted' } }))
})
