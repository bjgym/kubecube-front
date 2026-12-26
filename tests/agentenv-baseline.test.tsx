import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AgentEnvApi, ApiError } from '@/plugins/agentenv/domain/api'
import type { AgentEnvContext } from '@/plugins/agentenv/domain/context'
import type { ApplicationBlueprint, EnvironmentInstance, PipelineRun, ProjectPreset, ProjectRepo } from '@/plugins/agentenv/domain/types'
import { AppEnvironmentsView } from '@/plugins/agentenv/views/AppEnvironmentsView'
import { ApplicationsView } from '@/plugins/agentenv/views/ApplicationsView'
import { CredentialsView, mcpReadTools } from '@/plugins/agentenv/views/CredentialsView'
import { LLMConfigView } from '@/plugins/agentenv/views/LLMConfigView'
import { ProjectsView } from '@/plugins/agentenv/views/ProjectsView'

vi.setConfig({ testTimeout: 15_000 })

const scope = { cluster: 'member-1', namespace: 'space-a', tenant: 'tenant-a', project: 'project-a' }

const presets: ProjectPreset[] = [
  {
    type: 'java',
    display_name: 'Java',
    description: 'Maven or Gradle application.',
    stages: [{ id: 'git_clone', name: 'Clone source', kind: 'git', enabled: true, image: 'alpine/git:2.45.2' }],
    deploy_spec: { container_port: 8080, dockerfile_mode: 'auto', dockerfile_path: 'Dockerfile' },
  },
  {
    type: 'web_spa',
    display_name: 'Web SPA',
    description: 'Static frontend served by Nginx.',
    stages: [
      { id: 'build', name: 'Build', kind: 'build', enabled: true, image: 'node:20-alpine' },
      { id: 'package_push', name: 'Build and push image', kind: 'image_build', enabled: true },
    ],
    deploy_spec: {
      container_port: 80,
      dockerfile_mode: 'auto',
      dockerfile_path: 'Dockerfile',
      spa_api_proxy_rules: [{ path_prefix: '/api', target_service: 'gateway', target_port: 8080 }],
    },
  },
]

const project: ProjectRepo = {
  id: 7,
  name: 'portal-web',
  display_name: 'Portal Web',
  tenant: 'tenant-a',
  project: 'project-a',
  repo_url: 'https://git.example.com/portal.git',
  default_branch: 'main',
  project_type: 'web_spa',
  stages: presets[1]!.stages,
  deploy_spec: presets[1]!.deploy_spec,
  created_by: 'alice',
  created_at: '2026-12-06T00:00:00Z',
  updated_at: '2026-12-06T00:00:00Z',
}

const application: ApplicationBlueprint = {
  id: 3,
  name: 'mall',
  display_name: '商城',
  tenant: 'tenant-a',
  project: 'project-a',
  isolation_default: 'dedicated_ns',
  default_ttl_minutes: 240,
  projects: [
    {
      project_id: 7,
      service_name: 'portal-web',
      default_branch: 'main',
      replicas: 1,
      deploy_order: 10,
      env_mappings: {},
    },
  ],
  middleware_presets: [{ alias: 'redis', mode: 'dedicated', template_name: 'redis' }],
  bootstrap_hooks: {},
  ingress_routes: [{ path: '/', service_name: 'portal-web', port: 80 }],
  companion_runtime: { default_enabled: false, browser_enabled: true },
  created_by: 'alice',
  created_at: '2026-12-06T00:00:00Z',
  updated_at: '2026-12-06T00:00:00Z',
}

const environment: EnvironmentInstance = {
  id: 'env-3',
  name: 'mall-preview',
  app_id: 3,
  tenant: 'tenant-a',
  project: 'project-a',
  cluster: 'member-1',
  namespace: 'space-a',
  isolation_mode: 'dedicated_ns',
  owner_user: 'alice',
  status: 'running',
  runtime_enabled: false,
  app_services: [
    {
      name: 'portal-web',
      service_name: 'portal-web',
      project_id: 7,
      branch: 'feat/coupon',
      port: 80,
      replicas: 1,
      deploy_order: 10,
      status: 'ready',
      image_ref: '127.0.0.1:30500/shop/portal-web:abc',
    },
  ],
  branch_overrides: { 'portal-web': 'feat/coupon' },
  exposed_endpoints: [
    {
      type: 'app',
      service_name: 'portal-web',
      resource_name: 'env-3-portal-web',
      gateway_type: 'nodeport',
      path: '/',
      port: 31001,
      node_port: 31001,
      urls: ['http://192.0.2.21:31001', 'http://192.0.2.22:31001'],
    },
  ],
  resource_refs: [],
  expires_at: '2026-12-06T06:00:00Z',
  created_at: '2026-12-06T00:00:00Z',
  updated_at: '2026-12-06T00:00:00Z',
}

const run: PipelineRun = {
  id: 'prun-1',
  env_id: 'env-3',
  app_id: 3,
  scope: 'app_full',
  trigger_source: 'console',
  trigger_actor: 'alice',
  status: 'running',
  stages_status: [
    {
      id: 'build:portal-web',
      name: 'portal-web build',
      service_name: 'portal-web',
      branch: 'feat/coupon',
      status: 'running',
    },
  ],
  created_at: '2026-12-06T00:00:00Z',
}

function contextWith(api: Partial<AgentEnvApi>): AgentEnvContext {
  return { api: api as AgentEnvApi, scope, platformAdmin: true }
}

function withQueryClient(node: Parameters<typeof QueryClientProvider>[0]['children']) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return <QueryClientProvider client={client}>{node}</QueryClientProvider>
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('baseline views', () => {
  it('preserves Chat and Codex Responses support when adding a native Anthropic route', async () => {
    const provider = {
      id: 15,
      name: 'Chat gateway',
      scope: 'platform',
      protocol: 'openai',
      base_url: 'https://gateway.example/v1',
      wire_api: 'openai-chat',
      models: [{ id: 'custom', display_name: 'Custom' }],
      allowed_models: ['custom'],
      default_model: 'custom',
      enabled: true,
    }
    const empty = vi.fn().mockResolvedValue({ items: [], total: 0 })
    const api = {
      listEnvironments: empty,
      listLLMProviders: vi.fn().mockResolvedValue({ items: [provider], total: 1 }),
      updateLLMProvider: vi.fn().mockResolvedValue(provider),
    }
    render(withQueryClient(<LLMConfigView context={contextWith(api)} selectedEnvId="" onSelectEnvironment={vi.fn()} />))
    fireEvent.click(await screen.findByRole('button', { name: /编\s*辑/ }))
    const toggle = await screen.findByRole('switch', { name: '兼容 Responses' })
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(toggle)
    fireEvent.click(screen.getByRole('button', { name: '添加兼容路由' }))
    fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }))
    await waitFor(() =>
      expect(api.updateLLMProvider).toHaveBeenCalledWith(
        provider.id,
        expect.objectContaining({
          wire_api: 'openai-chat',
          routes: [
            expect.objectContaining({ client_protocol: 'anthropic', upstream_protocol: 'anthropic', wire_api: 'anthropic-messages' }),
          ],
          models: [expect.objectContaining({ id: 'custom', supports_responses: true })],
        }),
      ),
    )
  })

  it('uses the versioned baseline REST paths for presets, environments, pipeline logs and registry status', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => new Response(JSON.stringify({ items: [], total: 0 }), { status: 200 }))
    const api = new AgentEnvApi('/api/v1/agentenv')

    await api.listProjectPresets()
    await api.listApplications('tenant-a', 'project-a')
    await api.listAppEnvironments({ cluster: 'member-1', tenant: 'tenant-a' })
    await api.rebuildAppEnvironmentService('env/a', 'portal-web', 'feat/coupon')
    await api.getPipelineRunLogs('run/a', 'build:portal-web', 300)
    await api.getRegistryStatus()

    expect(fetchSpy.mock.calls.map(([url]) => String(url))).toEqual(
      expect.arrayContaining([
        '/api/v1/agentenv/v1/projects/presets',
        '/api/v1/agentenv/v1/applications?tenant=tenant-a&project=project-a',
        '/api/v1/agentenv/v1/app-environments?cluster=member-1&tenant=tenant-a',
        '/api/v1/agentenv/v1/app-environments/env%2Fa/rebuild',
        '/api/v1/agentenv/v1/pipeline-runs/run%2Fa/logs?stage=build%3Aportal-web&tail=300',
        '/api/v1/agentenv/v1/registries/status',
      ]),
    )
  })

  it('edits project presets, adds custom script stages, and previews SPA Nginx proxies', async () => {
    const api = {
      listProjects: vi.fn().mockResolvedValue({ items: [project], total: 1 }),
      listProjectPresets: vi.fn().mockResolvedValue({ items: presets, total: 2 }),
      listIntegrationCredentials: vi.fn().mockResolvedValue({ items: [], total: 0 }),
    }
    render(withQueryClient(<ProjectsView context={contextWith(api)} />))

    expect(await screen.findByText('Portal Web')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '编辑' }))
    await screen.findByText('编辑项目：portal-web')
    expect(await screen.findByTestId('baseline-project-dockerfile-preview')).toBeTruthy()
    expect(screen.getByTestId('baseline-project-nginx-preview').textContent).toContain('proxy_pass http://gateway:8080')
    fireEvent.click(screen.getByRole('button', { name: '添加自定义脚本' }))
    await waitFor(() => expect(screen.getAllByText('自定义脚本').length).toBeGreaterThan(0))
  })

  it('keeps the project visible and reports the 409 conflict when deletion is rejected', async () => {
    const api = {
      listProjects: vi.fn().mockResolvedValue({ items: [project], total: 1 }),
      listProjectPresets: vi.fn().mockResolvedValue({ items: presets, total: 2 }),
      listIntegrationCredentials: vi.fn().mockResolvedValue({ items: [], total: 0 }),
      deleteProject: vi.fn().mockRejectedValue(new ApiError(409, 'CONFLICT', 'project is still referenced')),
    }
    render(withQueryClient(<ProjectsView context={contextWith(api)} />))

    await screen.findByText('Portal Web')
    fireEvent.click(screen.getByRole('button', { name: '删除' }))
    await waitFor(() => expect(screen.getAllByRole('button', { name: /删.*除/ }).length).toBeGreaterThan(1))
    fireEvent.click(screen.getAllByRole('button', { name: /删.*除/ }).at(-1)!)
    expect(await screen.findByText('该项目仍被应用编排引用，请先移除引用后再删除。')).toBeTruthy()
    expect(screen.getByText('Portal Web')).toBeTruthy()
  })

  it('edits a multi-service application blueprint with middleware, ingress and companion runtime', async () => {
    const api = {
      listApplications: vi.fn().mockResolvedValue({ items: [{ ...application, image_registry_instance_id: 12 }], total: 1 }),
      listProjects: vi.fn().mockResolvedValue({ items: [project], total: 1 }),
      listMiddlewareTemplates: vi.fn().mockResolvedValue({
        items: [
          { id: 1, name: 'redis', type: 'cache', version: '7', defaults: {}, form_schema: [] },
          { id: 2, name: 'nexus', type: 'artifact_repository', version: '1', defaults: {}, form_schema: [] },
          { id: 3, name: 'registry', type: 'image_registry', version: '1', defaults: {}, form_schema: [] },
        ],
        total: 3,
      }),
      listMiddlewareInstances: vi.fn().mockResolvedValue({
        items: [
          {
            id: 12,
            name: 'shared-registry',
            template_id: 3,
            template_name: 'registry',
            cluster: 'member-1',
            namespace: 'space-shared',
            status: 'running',
            shareable: true,
            spec: {},
            resource_refs: [],
            created_at: '',
            updated_at: '',
          },
          {
            id: 13,
            name: 'private-registry',
            template_id: 3,
            template_name: 'registry',
            cluster: 'member-1',
            namespace: 'space-shared',
            status: 'running',
            shareable: false,
            spec: {},
            resource_refs: [],
            created_at: '',
            updated_at: '',
          },
        ],
        total: 2,
      }),
    }
    render(withQueryClient(<ApplicationsView context={contextWith(api)} />))

    expect(await screen.findByText('商城')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '编辑' }))
    await screen.findByText('编辑应用编排：mall')
    expect(screen.getByLabelText('默认开启伴生运行时')).toBeTruthy()
    expect(screen.getByText('流水线仓库')).toBeTruthy()
    expect(screen.getByText('制品库')).toBeTruthy()
    expect(screen.getByText('镜像库')).toBeTruthy()
    expect(await screen.findByText('shared-registry（space-shared）')).toBeTruthy()
    expect(screen.queryByText('private-registry（space-shared）')).toBeNull()
    expect(screen.getAllByDisplayValue('portal-web').length).toBeGreaterThan(0)
    expect(screen.getByDisplayValue('/')).toBeTruthy()
  })

  it('creates an app environment and opens pipeline logs from the detail drawer', async () => {
    const api = {
      listApplications: vi.fn().mockResolvedValue({ items: [application], total: 1 }),
      listAppEnvironments: vi.fn().mockResolvedValue({ items: [environment], total: 1 }),
      getAppEnvironment: vi.fn().mockResolvedValue(environment),
      listPipelineRuns: vi.fn().mockResolvedValue({ items: [run], total: 1 }),
      getPipelineRunLogs: vi.fn().mockResolvedValue({
        run_id: 'prun-1',
        status: 'running',
        tail: 300,
        logs: { 'build:portal-web': '==> git-clone <==\nremote: Enumerating objects done' },
        stages_status: run.stages_status,
      }),
      createAppEnvironment: vi.fn(),
      deleteAppEnvironment: vi.fn(),
      rebuildAppEnvironmentService: vi.fn(),
      startAppEnvironmentRuntime: vi.fn(),
      stopAppEnvironmentRuntime: vi.fn(),
    }
    render(withQueryClient(<AppEnvironmentsView context={contextWith(api)} />))

    expect(await screen.findByText('mall-preview')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '一键创建' }))
    await screen.findByText('一键创建应用环境')
    expect(screen.getByLabelText(/portal-web/)).toBeTruthy()
    expect(await screen.findByLabelText('访问域名')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('环境名称'), { target: { value: 'demo-preview' } })
    await waitFor(() => expect(screen.getByDisplayValue('demo-preview.member-1')).toBeTruthy())
    fireEvent.click(screen.getByText('NodePort'))
    expect(await screen.findByLabelText('NodePort 起始端口')).toBeTruthy()
    fireEvent.click(screen.getByText('Ingress 域名'))
    expect(await screen.findByLabelText('访问域名')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /取.*消/ }))

    fireEvent.click(screen.getByText('mall-preview'))
    expect(await screen.findByTestId('baseline-environment-detail')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '查看日志' }))
    await waitFor(() => expect(api.getPipelineRunLogs).toHaveBeenCalledWith('prun-1', 'build:portal-web', 300, expect.any(Object)))
    expect(await screen.findByText(/Enumerating objects done/)).toBeTruthy()
    expect((await screen.findAllByText('http://192.0.2.22:31001')).length).toBeGreaterThan(0)
    expect(screen.queryByText('http://192.0.2.21:31001')).toBeNull()
  })

  it('submits the edited mesh.com ingress host prefix', async () => {
    const api = {
      listApplications: vi.fn().mockResolvedValue({ items: [application], total: 1 }),
      listAppEnvironments: vi.fn().mockResolvedValue({ items: [environment], total: 1 }),
      createAppEnvironment: vi.fn().mockResolvedValue({ environment, run }),
      getAppEnvironment: vi.fn().mockResolvedValue(environment),
      listPipelineRuns: vi.fn().mockResolvedValue({ items: [], total: 0 }),
    }
    render(withQueryClient(<AppEnvironmentsView context={contextWith(api)} />))

    await screen.findByText('mall-preview')
    fireEvent.click(await screen.findByRole('button', { name: '一键创建' }))
    await screen.findByRole('dialog')
    fireEvent.change(await screen.findByLabelText('环境名称'), { target: { value: 'demo-preview' } })
    await waitFor(() => expect(screen.getByDisplayValue('demo-preview.member-1')).toBeTruthy())
    fireEvent.change(screen.getByLabelText('访问域名'), { target: { value: 'demo.custom-cluster' } })
    const form = screen.getByRole('dialog').querySelector('form')
    expect(form).toBeTruthy()
    fireEvent.submit(form!)

    await waitFor(() =>
      expect(api.createAppEnvironment).toHaveBeenCalledWith(
        expect.objectContaining({
          gateway_type: 'ingress',
          ingress_host: 'demo.custom-cluster.mesh.com',
        }),
      ),
    )
  })

  it('creates Git and registry credentials and enables the built-in registry', async () => {
    let registry = {
      default_mode: 'credential',
      builtin_enabled: false,
      ready: false,
      push_endpoint: 'registry.kubecube-system.svc.cluster.local:5000',
      pull_endpoint: '127.0.0.1:30500',
      node_port: 30500,
      namespace: 'kubecube-system',
    }
    const api = {
      listEnvironments: vi.fn().mockResolvedValue({ items: [], total: 0 }),
      listLLMProviders: vi.fn().mockResolvedValue({ items: [], total: 0 }),
      listIntegrationCredentials: vi.fn().mockResolvedValue({ items: [], total: 0 }),
      listMCPSessions: vi.fn().mockResolvedValue({ items: [], total: 0 }),
      listEnvLLMKeys: vi.fn().mockResolvedValue({ items: [], total: 0 }),
      listMCPGatewayTokens: vi.fn().mockResolvedValue({ items: [], total: 0 }),
      getRegistryStatus: vi.fn().mockImplementation(() => Promise.resolve(registry)),
      enableBuiltinRegistry: vi.fn().mockImplementation(() => {
        registry = { ...registry, builtin_enabled: true, ready: true }
        return Promise.resolve(registry)
      }),
    }
    render(withQueryClient(<CredentialsView context={contextWith(api)} selectedEnvId="" onSelectEnvironment={vi.fn()} />))

    expect(await screen.findByText('MCP 网关访问令牌（PAT）')).toBeTruthy()
    expect(screen.queryByRole('tab', { name: '模型与虚拟 Key' })).toBeNull()
    expect(api.listLLMProviders).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('tab', { name: '集成凭据' }))
    fireEvent.click(screen.getByRole('button', { name: '新增 Git HTTPS' }))
    expect(await screen.findByLabelText('用户名')).toBeTruthy()
    expect(screen.getByLabelText('Token / 密码')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    fireEvent.click(screen.getByRole('button', { name: '新增镜像仓' }))
    expect(await screen.findByLabelText('Registry 地址')).toBeTruthy()
    expect(screen.getByLabelText('项目前缀 / Namespace')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    fireEvent.click(screen.getByRole('tab', { name: '内置镜像仓' }))
    expect(await screen.findByText('registry.kubecube-system.svc.cluster.local:5000')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '一键启用内置镜像仓' }))
    await waitFor(() => expect(api.enableBuiltinRegistry).toHaveBeenCalledTimes(1))
    expect(await screen.findByText('就绪')).toBeTruthy()
  })

  it('keeps single-environment MCP failures visible and confirms revocation', async () => {
    const expectedReadOnlyTools = [
      'env_describe',
      'env_endpoints',
      'process_list',
      'service_logs',
      'file_list',
      'file_read',
      'browser_snapshot',
      'browser_screenshot',
      'browser_console',
      'browser_network',
      'middleware_status',
    ]
    const api = {
      listEnvironments: vi.fn().mockResolvedValue({ items: [environment], total: 1 }),
      listLLMProviders: vi.fn().mockResolvedValue({ items: [], total: 0 }),
      listIntegrationCredentials: vi.fn().mockResolvedValue({ items: [], total: 0 }),
      listMCPSessions: vi.fn().mockResolvedValue({
        items: [
          {
            id: 'mcps-1',
            env_id: environment.id,
            owner_user: 'alice',
            client_name: 'claude-code',
            allowed_tools: mcpReadTools,
            status: 'active',
            expires_at: '2026-12-06T08:00:00Z',
            created_at: '2026-12-06T06:00:00Z',
          },
        ],
        total: 1,
      }),
      listEnvLLMKeys: vi.fn().mockResolvedValue({ items: [], total: 0 }),
      listMCPGatewayTokens: vi.fn().mockResolvedValue({ items: [], total: 0 }),
      getRegistryStatus: vi.fn().mockResolvedValue({ builtin_enabled: false, ready: false }),
      createMCPSession: vi.fn().mockRejectedValue(new ApiError(503, 'MCP_DISABLED', 'MCP 服务尚未启用')),
      revokeMCPSession: vi.fn().mockResolvedValue(undefined),
    }
    render(withQueryClient(<CredentialsView context={contextWith(api)} selectedEnvId={environment.id} onSelectEnvironment={vi.fn()} />))

    const issue = (await screen.findByRole('button', { name: '签发 MCP Token' })) as HTMLButtonElement
    await waitFor(() => expect(issue.disabled).toBe(false))
    fireEvent.click(issue)
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: '确认签发' }))
    await waitFor(() =>
      expect(api.createMCPSession).toHaveBeenCalledWith(environment.id, expect.objectContaining({ allowed_tools: expectedReadOnlyTools })),
    )
    expect(vi.mocked(api.createMCPSession).mock.calls[0]?.[1].allowed_tools).not.toContain('shell_exec')
    expect(vi.mocked(api.createMCPSession).mock.calls[0]?.[1].allowed_tools).not.toContain('env_reset')
    expect(await screen.findByText('MCP 服务尚未启用')).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: /取\s*消/ }))

    fireEvent.click(await screen.findByRole('button', { name: /吊\s*销/ }))
    expect(api.revokeMCPSession).not.toHaveBeenCalled()
    fireEvent.click(await screen.findByRole('button', { name: '确认吊销' }))
    await waitFor(() => expect(api.revokeMCPSession).toHaveBeenCalledWith(environment.id, 'mcps-1'))
  })

  it('blocks a cleared whitelist and confirms explicit full access', async () => {
    const api = {
      listEnvironments: vi.fn().mockResolvedValue({ items: [environment], total: 1 }),
      listLLMProviders: vi.fn().mockResolvedValue({ items: [], total: 0 }),
      listIntegrationCredentials: vi.fn().mockResolvedValue({ items: [], total: 0 }),
      listMCPSessions: vi.fn().mockResolvedValue({ items: [], total: 0 }),
      listEnvLLMKeys: vi.fn().mockResolvedValue({ items: [], total: 0 }),
      listMCPGatewayTokens: vi.fn().mockResolvedValue({ items: [], total: 0 }),
      getRegistryStatus: vi.fn().mockResolvedValue({ builtin_enabled: false, ready: false }),
      createMCPSession: vi.fn().mockResolvedValue({
        id: 'mcps-full',
        env_id: environment.id,
        owner_user: 'alice',
        allowed_tools: [],
        status: 'active',
        expires_at: '2026-12-06T08:00:00Z',
        created_at: '2026-12-06T06:00:00Z',
        token: 'plaintext',
      }),
    }
    render(withQueryClient(<CredentialsView context={contextWith(api)} selectedEnvId={environment.id} onSelectEnvironment={vi.fn()} />))

    const issue = (await screen.findByRole('button', { name: '签发 MCP Token' })) as HTMLButtonElement
    await waitFor(() => expect(issue.disabled).toBe(false))
    fireEvent.click(issue)
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Clear' }))
    fireEvent.click(within(dialog).getByRole('button', { name: '确认签发' }))
    expect(await screen.findByText('请选择至少一个工具或明确授权全部工具')).toBeTruthy()
    expect(api.createMCPSession).not.toHaveBeenCalled()
    fireEvent.mouseDown(within(dialog).getByRole('combobox'))
    fireEvent.click(await screen.findByText('全部工具（包括写入、重置与删除）'))
    fireEvent.click(within(dialog).getByRole('button', { name: '确认签发' }))
    expect((await screen.findAllByText('签发拥有全部工具权限的令牌？')).length).toBeGreaterThan(0)
    expect(api.createMCPSession).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '仍要签发' }))
    await waitFor(() => expect(api.createMCPSession).toHaveBeenCalledWith(environment.id, expect.objectContaining({ allowed_tools: [] })))
  })
})
