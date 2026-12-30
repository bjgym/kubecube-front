import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EnvironmentInspector } from '@/plugins/agentenv/components/EnvironmentInspector'
import { AgentEnvApi } from '@/plugins/agentenv/domain/api'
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
  vi.unstubAllGlobals()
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

  const base = 'https://console.example/api/v1/agentenv'
  const endpoint = `${base}/mcp/gateway`
  const skill = 'agentenv-remote-delegate'
  const claude = `claude mcp add --transport http agentenv ${endpoint} --header "Authorization: Bearer agw_plaintext_local"`
  const issued: MCPGatewayToken<'env_external'> = {
    id: 'agt-ext-1',
    name: 'local-env-demo',
    token_prefix: 'agw_prefix',
    scope_type: 'env_external',
    owner_user: 'alice',
    env_id: 'env-1',
    allowed_tools: ['env_describe', 'file_write', 'process_start', 'browser_snapshot'],
    status: 'active',
    expires_at: '2026-12-03T00:00:00Z',
    created_at: '2026-12-02T00:00:00Z',
    token: 'agw_plaintext_local',
    gateway_endpoint: endpoint,
    ca_cert_url: `${base}/v1/mcp-gateway/ca.crt`,
    skill_download_url: `${base}/v1/mcp-gateway/skills/${skill}.zip`,
    client_configs: {
      antigravity: { mcpServers: { agentenv: { type: 'http', url: endpoint } } },
      codex: `[mcp_servers.agentenv]\nurl = "${endpoint}"\nbearer_token_env_var = "AGENTENV_GATEWAY_TOKEN"`,
      dsh: `plugins:\n  '@deepseek-ai/dsh-mcp-client':\n    url: ${endpoint}`,
      claude,
    },
  }

  async function issueToken(env = environment, token = issued) {
    const api = baseApi({
      getEnvironmentStatus: vi.fn().mockResolvedValue({ ...status, environment: env }),
      createMCPGatewayToken: vi.fn().mockResolvedValue(token),
      gatewayCACertUrl: vi.fn(() => '/api/v1/agentenv/v1/mcp-gateway/ca.crt'),
      gatewaySkillZipUrl: vi.fn(() => `/api/v1/agentenv/v1/mcp-gateway/skills/${skill}.zip`),
    })
    render(withQueryClient(<EnvironmentInspector open env={env} context={contextWith(api)} onClose={vi.fn()} />))
    await screen.findByText('Runtime 与 Browser Sidecar')
    fireEvent.click(screen.getByRole('button', { name: '本地 Agent 接入' }))
    const nameInput = (await screen.findByLabelText('令牌名称')) as HTMLInputElement
    expect(nameInput.value).toBe('local-env-demo')
    const allowExpose = screen.getByRole('checkbox', { name: '允许开通/撤销外部预览端口' }) as HTMLInputElement
    expect(allowExpose.checked).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: /签发令牌/ }))
    await screen.findByText('仅显示一次，请立即复制保存')
    return api
  }

  it('issues an env_external PAT without expose rights and defaults to Skill delegation with token-free prompts', async () => {
    const api = await issueToken()
    expect(api.createMCPGatewayToken).toHaveBeenCalledWith({
      name: 'local-env-demo',
      scope_type: 'env_external',
      env_id: 'env-1',
      ttl_minutes: 1440,
      allow_expose: false,
    })
    expect(screen.getByText('agw_plaintext_local')).toBeTruthy()
    const setup = screen.getByText('chmod 600 ~/.config/kubecube/agentenv.env', { exact: false }).textContent
    expect(setup).toContain("cat > ~/.config/kubecube/agentenv.env <<'EOF'")
    expect(setup).toContain('export AGENTENV_GATEWAY_URL=')
    expect(setup).toContain('export AGENTENV_GATEWAY_TOKEN=')
    expect(setup).toContain('export AGENTENV_CA_CERT="$HOME/.config/kubecube/ca.crt"')
    expect(screen.getByText(/未绑定平台 LLM/).textContent).toMatch(/仅支持 --cmd.*模式 A/)
    expect(screen.getAllByText('需绑定平台 LLM')).toHaveLength(2)
    expect(screen.getByRole('tab', { name: /模式 B：Skill 异步委派/, selected: true })).toBeTruthy()
    const modeB = within(screen.getByRole('tabpanel', { name: /模式 B/ }))
    const writeText = vi.fn<(value: string) => Promise<void>>().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    const prompts = modeB.getAllByRole('button', { name: /复制提示词/ })
    expect(prompts).toHaveLength(3)
    for (const button of prompts) fireEvent.click(button)
    expect(writeText).toHaveBeenCalledTimes(3)
    for (const [prompt] of writeText.mock.calls) {
      expect(prompt).toContain('source ~/.config/kubecube/agentenv.env')
      expect(prompt).not.toContain('agw_')
    }
    expect(writeText.mock.calls[0][0]).toContain('dsh')
    expect(writeText.mock.calls[1][0]).toContain('codex')
    expect(writeText.mock.calls[2][0]).toContain('Playwright')
  })

  it('installs the Skill into each selected client directory and checks tools with strict TLS', async () => {
    await issueToken()
    const modeB = within(screen.getByRole('tabpanel', { name: /模式 B/ }))
    const install = () => modeB.getByText('curl --cacert "$AGENTENV_CA_CERT"', { exact: false }).textContent
    const command = install()
    expect(command).toContain('source ~/.config/kubecube/agentenv.env')
    expect(command).toContain('--fail-with-body -sSL')
    expect(command).not.toMatch(/ -[a-zA-Z]*f/)
    expect(command).toContain('Authorization: Bearer $AGENTENV_GATEWAY_TOKEN')
    expect(command).not.toContain('agw_')
    expect(command).toContain(issued.skill_download_url)
    expect(modeB.getByText('~/.gemini/config/skills')).toBeTruthy()
    expect(command).toContain(`chmod +x "$HOME/.gemini/config/skills/${skill}/scripts/run-remote.sh"`)
    for (const [client, dir] of [
      ['Codex CLI', '~/.codex/skills'],
      ['dsh', '~/.dsh/skills'],
      ['Claude Code', '~/.claude/skills'],
      ['项目级', '.agents/skills'],
    ]) {
      fireEvent.mouseDown(modeB.getByRole('combobox', { name: '安装位置' }))
      fireEvent.click(await screen.findByText(client, { selector: '.ant-select-item-option-content' }))
      expect(modeB.getByText(dir)).toBeTruthy()
      expect(install()).toContain(`chmod +x "${dir.replace('~', '$HOME')}/${skill}/scripts/run-remote.sh"`)
    }
    fireEvent.click(screen.getByText('连通性检查（排障用）'))
    const check = (await screen.findByText('curl --cacert "$HOME/.config/kubecube/ca.crt" --fail-with-body -sS -X POST', { exact: false }))
      .textContent
    expect(check).toContain('tools/list')
    expect(check).not.toContain('NODE_EXTRA_CA_CERTS')
    expect(check).not.toContain('agw_')
    expect(screen.getByText(/预计返回 4 个工具/)).toBeTruthy()
  })

  it('shows the bound model and client-specific TLS setup under direct MCP tools', async () => {
    await issueToken(
      { ...environment, llm_provider_id: 1, llm_model: 'demo-model' },
      {
        ...issued,
        allowed_tools: [...issued.allowed_tools, 'env_expose', 'env_unexpose'],
      },
    )
    expect(screen.getByText(/已绑定平台 LLM/).textContent).toContain('demo-model')
    expect(screen.queryByText('需绑定平台 LLM')).toBeNull()
    fireEvent.click(screen.getByRole('tab', { name: '模式 A：MCP 直调工具' }))
    const modeA = within(await screen.findByRole('tabpanel', { name: /模式 A/ }))
    expect(modeA.getByRole('tab', { name: 'dsh', selected: true })).toBeTruthy()
    const patch = modeA.getByRole('tabpanel', { name: 'dsh' }).textContent
    expect(patch).toContain('- insert:')
    expect(patch).toContain('transport: streamable-http')
    expect(patch).toContain(endpoint)
    expect(patch).toContain('Bearer agw_plaintext_local')
    const prompt = modeA.getByText(/env_describe/).textContent
    expect(prompt).not.toContain('agw_')
    for (const tool of [...issued.allowed_tools, 'env_expose', 'env_unexpose']) expect(prompt).toContain(tool)

    for (const [client, config] of [
      ['Antigravity', '"mcpServers"'],
      ['Codex CLI', 'bearer_token_env_var = "AGENTENV_GATEWAY_TOKEN"'],
      ['dsh', '@deepseek-ai/dsh-mcp-client'],
      ['Claude Code', claude],
    ]) {
      fireEvent.click(modeA.getByRole('tab', { name: client }))
      const panel = await modeA.findByRole('tabpanel', { name: client })
      expect(panel.textContent).toContain(config)
      expect(panel.textContent).toContain(
        client === 'Codex CLI'
          ? 'source ~/.config/kubecube/agentenv.env && SSL_CERT_FILE="$HOME/.config/kubecube/ca.crt" codex'
          : 'NODE_EXTRA_CA_CERTS="$HOME/.config/kubecube/ca.crt"',
      )
      expect(within(panel).getByRole('button', { name: /复制配置/ })).toBeTruthy()
    }
  })

  it('downloads the issued CA and Skill files with same-origin credentials', async () => {
    await issueToken()
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('data'))
    vi.stubGlobal(
      'URL',
      class extends URL {
        static createObjectURL = () => 'blob:download'
        static revokeObjectURL = vi.fn()
      },
    )
    const files: string[] = []
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      files.push(this.download)
    })
    fireEvent.click(screen.getByRole('button', { name: /下载 CA 证书/ }))
    fireEvent.click(screen.getByRole('button', { name: /下载 Skill 包/ }))
    for (const url of [issued.ca_cert_url, issued.skill_download_url]) {
      expect(fetch).toHaveBeenCalledWith(url, expect.objectContaining({ credentials: 'same-origin' }))
    }
    await waitFor(() => expect(files).toEqual(expect.arrayContaining([`${skill}.zip`, 'ca.crt'])))
  })

  it('uses the console API base and Claude CLI fallback for older token responses', async () => {
    const api = new AgentEnvApi('/api/v1/agentenv/')
    expect(api.gatewaySkillZipUrl('a/b')).toBe('/api/v1/agentenv/v1/mcp-gateway/skills/a%2Fb.zip')
    await issueToken(environment, {
      ...issued,
      skill_download_url: undefined,
      client_configs: { claude: issued.client_configs?.antigravity },
    })
    expect(screen.getByText(/curl --cacert/).textContent).toContain(window.location.origin + api.gatewaySkillZipUrl())
    fireEvent.click(screen.getByRole('tab', { name: '模式 A：MCP 直调工具' }))
    fireEvent.click(await screen.findByRole('tab', { name: 'Claude Code' }))
    expect(await screen.findByText(claude)).toBeTruthy()
    expect(screen.getByText(/env_describe/).textContent).not.toContain('env_expose')
  })
})
