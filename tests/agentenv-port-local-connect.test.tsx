import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EnvironmentInspector } from '@/plugins/agentenv/components/EnvironmentInspector'
import type { AgentEnvApi } from '@/plugins/agentenv/domain/api'
import { endpointPrimaryUrl, normalizeEndpointUrl } from '@/plugins/agentenv/domain/baseline'
import type { AgentEnvContext } from '@/plugins/agentenv/domain/context'
import type { EnvironmentInstance, EnvironmentStatus, EnvironmentTemplate, MCPGatewayToken } from '@/plugins/agentenv/domain/types'

vi.setConfig({ testTimeout: 15000 })

const scope = { cluster: 'member-1', namespace: 'space-a', tenant: 'tenant-a', project: 'project-a' }

const template: EnvironmentTemplate = {
  id: 7,
  name: 'runtime-template',
  runtime_image: 'runtime:latest',
  runtime_resources: {},
  agent_cli_config: {},
  env_schema: [],
  browser_enabled: false,
  middleware_presets: [],
  git_config: { repo_url: '' },
  bootstrap_hooks: {},
  network_policy_spec: { mode: 'standard' },
  default_ttl_minutes: 240,
}

const environment: EnvironmentInstance = {
  id: 'env-1',
  name: 'env-demo',
  template_id: 7,
  tenant: 'tenant-a',
  project: 'project-a',
  cluster: 'member-1',
  namespace: 'space-a',
  isolation_mode: 'space_shared',
  owner_user: 'alice',
  status: 'running',
  runtime_enabled: true,
  exposed_endpoints: [],
  resource_refs: [],
  expires_at: '2026-12-03T00:00:00Z',
  created_at: '2026-12-02T00:00:00Z',
  updated_at: '2026-12-02T00:00:00Z',
}

const status: EnvironmentStatus = {
  environment,
  runtime: { pod_name: 'env-demo-runtime', ready: true, envd_ok: true, cdp_ready: true },
  middlewares: [],
}

function contextWith(api: Partial<AgentEnvApi>): AgentEnvContext {
  return { api: api as AgentEnvApi, scope }
}

function withQueryClient(node: Parameters<typeof QueryClientProvider>[0]['children']) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return <QueryClientProvider client={client}>{node}</QueryClientProvider>
}

function baseApi(overrides: Partial<AgentEnvApi> = {}) {
  return {
    getEnvironmentStatus: vi.fn().mockResolvedValue(status),
    getEnvTemplate: vi.fn().mockResolvedValue(template),
    exposeEnvironment: vi.fn(),
    ...overrides,
  } as unknown as AgentEnvApi
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('AgentEnv port exposure and local agent connect', () => {
  it('normalizes bare host:port URLs and matches the current console host', () => {
    expect(normalizeEndpointUrl('172.20.0.37:31991')).toBe('http://172.20.0.37:31991')
    expect(normalizeEndpointUrl('https://preview.example.com')).toBe('https://preview.example.com')
    expect(
      endpointPrimaryUrl(
        {
          gateway_type: 'nodeport',
          addresses: ['172.20.0.37:31991', '172.20.0.36:31991'],
          internal_host: 'env-1-port-8000.ns.svc.cluster.local:8000',
        },
        '172.20.0.37',
      ),
    ).toBe('http://172.20.0.37:31991')
  })

  it('rejects reserved runtime ports in the expose form', async () => {
    const api = baseApi()
    render(withQueryClient(<EnvironmentInspector open env={environment} context={contextWith(api)} onClose={vi.fn()} />))
    await screen.findByText('Runtime 与 Browser Sidecar')
    const portInput = screen.getByPlaceholderText('5173')
    const submit = screen.getByRole('button', { name: /开通端口/ })

    fireEvent.change(portInput, { target: { value: '6080' } })
    fireEvent.click(submit)
    expect(await screen.findByText(/端口 6080 为平台保留端口/)).toBeTruthy()

    fireEvent.change(portInput, { target: { value: '28000' } })
    fireEvent.click(submit)
    expect(await screen.findByText(/端口 28000 为平台保留端口/)).toBeTruthy()
    expect(api.exposeEnvironment).not.toHaveBeenCalled()
  })

  it('renders gateway and target dual badges with primary and other node addresses', async () => {
    const host = window.location.hostname || 'localhost'
    const exposedEnvironment: EnvironmentInstance = {
      ...environment,
      exposed_endpoints: [
        {
          id: 'ep-1',
          target_type: 'runtime_port',
          target: '8000',
          gateway_type: 'nodeport',
          addresses: [`${host}:31001`, '172.20.0.36:31001'],
          internal_host: 'env-1-port-8000.space-a.svc.cluster.local:8000',
          bridge_port: 28000,
          node_port: 31001,
        },
        {
          id: 'ep-2',
          target_type: 'runtime_port',
          target: '5173',
          gateway_type: 'nodeport',
          addresses: [`${host}:31002`, '172.20.0.36:31002'],
          node_port: 31002,
        },
      ],
    }
    const api = baseApi({
      getEnvironmentStatus: vi.fn().mockResolvedValue({
        ...status,
        environment: exposedEnvironment,
        endpoints: [
          { id: 'ep-1', gateway_ready: true, bridge_ready: true, target_state: 'loopback_only' },
          { id: 'ep-2', gateway_ready: true, target_state: 'not_listening' },
        ],
      }),
    })
    render(withQueryClient(<EnvironmentInspector open env={exposedEnvironment} context={contextWith(api)} onClose={vi.fn()} />))

    expect((await screen.findAllByText('网关就绪')).length).toBe(2)
    expect(screen.getByText('服务就绪 (127.0.0.1 已桥接)')).toBeTruthy()
    expect(screen.getByText('端口未监听')).toBeTruthy()
    expect(screen.getAllByText('其他节点 (1)').length).toBeGreaterThan(0)

    const openLink = screen.getAllByRole('link', { name: /新标签页打开/ })[0] as HTMLAnchorElement
    expect(openLink.href).toBe(`http://${host}:31001/`)
    expect(openLink.target).toBe('_blank')
    expect(openLink.rel).toContain('noopener')
  })

  it('issues an env_external PAT with allow_expose disabled and switches client tabs', async () => {
    const issued: MCPGatewayToken<'env_external'> = {
      id: 'agt-ext-1',
      name: 'local-env-demo',
      token_prefix: 'agw_prefix',
      scope_type: 'env_external',
      owner_user: 'alice',
      env_id: 'env-1',
      allowed_tools: [],
      status: 'active',
      expires_at: '2026-12-03T00:00:00Z',
      created_at: '2026-12-02T00:00:00Z',
      token: 'agw_plaintext_local',
      gateway_endpoint: 'https://console.example/api/v1/agentenv/mcp/gateway',
      client_configs: {
        antigravity: { mcpServers: { agentenv: { type: 'http', url: 'https://console.example/api/v1/agentenv/mcp/gateway' } } },
        codex: '[mcp_servers.agentenv]\nurl = "https://console.example/api/v1/agentenv/mcp/gateway"',
        dsh: "plugins:\n  '@deepseek-ai/dsh-mcp-client':\n    url: https://console.example/api/v1/agentenv/mcp/gateway",
        claude: 'claude mcp add --transport http agentenv https://console.example/api/v1/agentenv/mcp/gateway',
      },
    }
    const api = baseApi({
      createMCPGatewayToken: vi.fn().mockResolvedValue(issued),
      gatewayCACertUrl: vi.fn(() => '/api/v1/agentenv/v1/mcp-gateway/ca.crt'),
    })
    render(withQueryClient(<EnvironmentInspector open env={environment} context={contextWith(api)} onClose={vi.fn()} />))
    await screen.findByText('Runtime 与 Browser Sidecar')

    fireEvent.click(screen.getByRole('button', { name: '本地 Agent 接入' }))
    const nameInput = (await screen.findByLabelText('令牌名称')) as HTMLInputElement
    expect(nameInput.value).toBe('local-env-demo')
    const allowExpose = screen.getByRole('checkbox', { name: '允许开通/撤销外部预览端口' }) as HTMLInputElement
    expect(allowExpose.checked).toBe(false)

    fireEvent.click(screen.getByRole('button', { name: /签发令牌/ }))
    await waitFor(() =>
      expect(api.createMCPGatewayToken).toHaveBeenCalledWith({
        name: 'local-env-demo',
        scope_type: 'env_external',
        env_id: 'env-1',
        ttl_minutes: 1440,
        allow_expose: false,
      }),
    )

    expect(await screen.findByText('仅显示一次，请立即复制保存')).toBeTruthy()
    expect(await screen.findByText('agw_plaintext_local')).toBeTruthy()
    expect(screen.getByRole('button', { name: /下载 CA 证书/ })).toBeTruthy()
    expect(screen.getByText(/NODE_EXTRA_CA_CERTS/)).toBeTruthy()
    expect(screen.getByText(/curl --fail-with-body/)).toBeTruthy()
    expect(await screen.findByText(/"mcpServers"/)).toBeTruthy()

    fireEvent.click(screen.getByRole('tab', { name: 'Codex CLI' }))
    await waitFor(() => expect(screen.getByRole('tab', { name: 'Codex CLI' }).getAttribute('aria-selected')).toBe('true'))
    expect(await screen.findByText(/\[mcp_servers\.agentenv\]/)).toBeTruthy()

    fireEvent.click(screen.getByRole('tab', { name: 'dsh' }))
    await waitFor(() => expect(screen.getByRole('tab', { name: 'dsh' }).getAttribute('aria-selected')).toBe('true'))
    expect(await screen.findByText(/@deepseek-ai\/dsh-mcp-client/)).toBeTruthy()

    fireEvent.click(screen.getByRole('tab', { name: 'Claude Code' }))
    await waitFor(() => expect(screen.getByRole('tab', { name: 'Claude Code' }).getAttribute('aria-selected')).toBe('true'))
    expect(await screen.findByText(/claude mcp add --transport http/)).toBeTruthy()
    const activePanel = screen.getByRole('tabpanel')
    expect(within(activePanel).getByRole('button', { name: /复制配置/ })).toBeTruthy()
  })
})
