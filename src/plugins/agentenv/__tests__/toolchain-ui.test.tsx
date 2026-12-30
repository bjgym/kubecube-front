import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentEnvApi } from '../domain/api'
import type { AgentEnvContext } from '../domain/context'
import type { EnvironmentInstance, EnvironmentStatus, EnvironmentTemplate } from '../domain/types'
import { EnvironmentInspector } from '../components/EnvironmentInspector'
import { EnvTemplatesView } from '../views/EnvTemplatesView'
import { EnvironmentsView } from '../views/EnvironmentsView'
import { ToolSourceView } from '../views/ToolSourceView'

afterEach(cleanup)

vi.setConfig({ testTimeout: 15000 })

const scope = { cluster: 'member-1', namespace: 'space-a', tenant: 'tenant-a', project: 'project-a' }

function withQueryClient(node: Parameters<typeof QueryClientProvider>[0]['children']) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return <QueryClientProvider client={client}>{node}</QueryClientProvider>
}

const template: EnvironmentTemplate = {
  id: 7,
  name: 'legacy-template',
  runtime_image: 'runtime:legacy',
  runtime_resources: {},
  agent_cli_config: {},
  env_schema: [],
  browser_enabled: true,
  middleware_presets: [],
  git_config: { repo_url: '' },
  bootstrap_hooks: {},
  network_policy_spec: { mode: 'standard' },
  default_ttl_minutes: 240,
}

const environment: EnvironmentInstance = {
  id: 'env-1',
  name: 'env-one',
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
  runtime: { pod_name: 'env-one-runtime', ready: true, envd_ok: true, cdp_ready: true },
  middlewares: [],
}

describe('AgentEnv unified runtime and toolchain UI', () => {
  it('uses runtime defaults for a new template and saves the toolchain preset', async () => {
    const empty = vi.fn().mockResolvedValue({ items: [], total: 0 })
    const api = {
      listEnvTemplates: empty,
      listMiddlewareInstances: empty,
      listMiddlewareTemplates: empty,
      listLLMProviders: empty,
      getRuntimeDefaults: vi.fn().mockResolvedValue({
        runtime_image: 'registry.example/agentenv-runtime:unified',
        toolchain: { enabled: true, tools: { java: '17' } },
      }),
      listToolSourceTools: vi.fn().mockResolvedValue({
        items: [
          {
            tool: 'java',
            version: '17',
            spec: 'java@17',
            os: 'linux',
            arch: 'amd64',
            sha256: 'a'.repeat(64),
            size: 10,
            source: 'corp',
            cached: true,
          },
          {
            tool: 'java',
            version: '17',
            spec: 'java@17',
            os: 'linux',
            arch: 'arm64',
            sha256: 'a'.repeat(64),
            size: 10,
            source: 'corp',
            cached: true,
          },
        ],
        total: 2,
      }),
      createEnvTemplate: vi.fn().mockResolvedValue({}),
    } as unknown as AgentEnvApi

    render(withQueryClient(<EnvTemplatesView context={{ api, scope }} />))
    fireEvent.click(screen.getByRole('button', { name: '新建环境模板' }))
    fireEvent.change(await screen.findByLabelText('模板名称'), { target: { value: 'unified-java' } })
    await waitFor(() =>
      expect((screen.getByLabelText('Runtime 基础镜像') as HTMLInputElement).value).toBe(
        'registry.example/agentenv-runtime:unified',
      ),
    )
    await waitFor(() => expect(screen.getByText('架构 linux/amd64 / linux/arm64')).toBeTruthy(), { timeout: 5000 })
    expect(screen.getByText('已缓存')).toBeTruthy()
    expect(screen.queryByText('同一工具以项目 mise.toml 为准')).toBeNull()
    expect(screen.getByText(/工具预选会写入模板默认值/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '保存模板' }))
    await waitFor(() => expect(api.createEnvTemplate).toHaveBeenCalledTimes(1))
    const payload = vi.mocked(api.createEnvTemplate).mock.calls[0]![0]
    expect(payload.runtime_image).toBe('registry.example/agentenv-runtime:unified')
    expect(payload.toolchain).toEqual({ enabled: true, tools: { java: '17' } })
  })

  it('preserves an existing custom image and toolchain when editing a template', async () => {
    const empty = vi.fn().mockResolvedValue({ items: [], total: 0 })
    const existing: EnvironmentTemplate = {
      ...template,
      runtime_image: 'registry.example/custom-runtime:v9',
      toolchain: { enabled: true, tools: { node: '22' } },
    }
    const api = {
      listEnvTemplates: vi.fn().mockResolvedValue({ items: [existing], total: 1 }),
      listMiddlewareInstances: empty,
      listMiddlewareTemplates: empty,
      listLLMProviders: empty,
      getRuntimeDefaults: vi.fn().mockResolvedValue({
        runtime_image: 'registry.example/agentenv-runtime:unified',
        toolchain: { enabled: true, tools: {} },
      }),
      listToolSourceTools: empty,
      updateEnvTemplate: vi.fn().mockResolvedValue(existing),
    } as unknown as AgentEnvApi
    render(withQueryClient(<EnvTemplatesView context={{ api, scope }} />))
    await screen.findByText('legacy-template')
    fireEvent.click(screen.getByRole('button', { name: /编\s*辑/ }))
    expect((await screen.findByLabelText('Runtime 基础镜像') as HTMLInputElement).value).toBe(
      'registry.example/custom-runtime:v9',
    )
    fireEvent.click(screen.getByRole('button', { name: '保存模板' }))
    await waitFor(() => expect(api.updateEnvTemplate).toHaveBeenCalledTimes(1))
    const payload = vi.mocked(api.updateEnvTemplate).mock.calls[0]![1]
    expect(payload.runtime_image).toBe('registry.example/custom-runtime:v9')
    expect(payload.toolchain).toEqual({ enabled: true, tools: { node: '22' } })
  })

  it('renders every template toolchain state as a Tag with full-value hover tooltips', async () => {
    const longName = 'template-with-a-very-long-name-for-hover-tooltip-verification'
    const longImage = 'registry.example.internal/team/agentenv-runtime-with-a-very-long-image-name:v1.2.3'
    const empty = vi.fn().mockResolvedValue({ items: [], total: 0 })
    const templates: EnvironmentTemplate[] = [
      { ...template, id: 1, name: longName, runtime_image: longImage },
      { ...template, id: 2, name: 'disabled-template', toolchain: { enabled: false, tools: { node: '22' } } },
      { ...template, id: 3, name: 'empty-tools-template', toolchain: { enabled: true, tools: {} } },
      { ...template, id: 4, name: 'multi-tools-template', toolchain: { enabled: true, tools: { node: '22', python: '3.12' } } },
    ]
    const api = {
      listEnvTemplates: vi.fn().mockResolvedValue({ items: templates, total: templates.length }),
      listMiddlewareInstances: empty,
      listMiddlewareTemplates: empty,
      listLLMProviders: empty,
      getRuntimeDefaults: vi.fn().mockResolvedValue({
        runtime_image: 'registry.example/agentenv-runtime:unified',
        toolchain: { enabled: true, tools: {} },
      }),
      listToolSourceTools: empty,
    } as unknown as AgentEnvApi

    render(withQueryClient(<EnvTemplatesView context={{ api, scope }} />))
    await screen.findByText(longName)

    for (const label of ['未配置', '已关闭', '未选择工具', 'node@22', 'python@3.12']) {
      const tag = screen.getByText(label)
      expect(tag.className).toContain('ant-tag')
    }

    const expectTooltip = async (text: string) => {
      await waitFor(() => {
        const tooltips = screen.queryAllByRole('tooltip')
        expect(tooltips.some((tooltip) => tooltip.textContent?.includes(text))).toBe(true)
      })
    }

    fireEvent.mouseEnter(screen.getByText(longName))
    await expectTooltip(longName)
    fireEvent.mouseEnter(screen.getByText(longImage))
    await expectTooltip(longImage)
    fireEvent.mouseEnter(screen.getByText('未配置'))
    await expectTooltip('未配置')
    fireEvent.mouseEnter(screen.getByText('node@22'))
    await expectTooltip('node@22、python@3.12')
  })

  it('guards the tool source view for platform administrators and manages settings and jobs', async () => {
    const adminApi = {
      listToolSourceTools: vi.fn().mockResolvedValue({
        items: [
          {
            tool: 'java',
            version: '21.0.5',
            spec: 'java@21',
            os: 'linux',
            arch: 'amd64',
            sha256: 'b'.repeat(64),
            size: 2048,
            source: 'corp',
            cached: true,
            cache_state: 'cached',
          },
        ],
        total: 1,
      }),
      getToolSourceStatus: vi.fn().mockResolvedValue({
        revision: 'rev-1',
        total_bytes: 1000,
        used_bytes: 400,
        allow_on_demand: true,
        mode: 'online',
        upstreams: [{ id: 'corp', healthy: true, message: 'HTTP 200' }],
      }),
      getToolSourceSettings: vi.fn().mockResolvedValue({
        revision: '1',
        allow_on_demand: true,
        upstreams: [{ id: 'corp', base_url: 'https://tools.example.internal/', credentials_secret: 'tools-read' }],
      }),
      updateToolSourceSettings: vi.fn().mockResolvedValue({
        revision: '2',
        allow_on_demand: false,
        upstreams: [{ id: 'corp', base_url: 'https://tools.example.internal/', credentials_secret: 'tools-read' }],
      }),
      checkToolSourceUpstream: vi.fn().mockResolvedValue({ id: 'corp', healthy: true, message: 'HTTP 200' }),
      listToolSourceJobs: vi.fn().mockResolvedValue({
        items: [
          {
            id: 'job-1',
            operation: 'sync',
            status: 'failed',
            error: 'TOOL_NOT_CACHED',
            created_at: '2026-12-24T00:00:00Z',
          },
        ],
        total: 1,
      }),
      retryToolSourceJob: vi.fn().mockResolvedValue({ id: 'job-1', operation: 'sync', status: 'queued' }),
      createToolSourceJob: vi.fn().mockResolvedValue({ id: 'job-2', operation: 'sync', status: 'queued' }),
    } as unknown as AgentEnvApi
    const context: AgentEnvContext = { api: adminApi, scope, platformAdmin: true }
    render(withQueryClient(<ToolSourceView context={context} />))
    expect(await screen.findByText('java')).toBeTruthy()
    expect(screen.getAllByText(/系统级，共享给所有环境/).length).toBeGreaterThan(0)
    expect(screen.getByText('21.0.5')).toBeTruthy()
    expect(screen.getByText('已缓存')).toBeTruthy()

    fireEvent.click(screen.getByRole('tab', { name: '上游与策略' }))
    await screen.findByDisplayValue('https://tools.example.internal/')
    fireEvent.click(screen.getByRole('button', { name: '保存工具源配置' }))
    await waitFor(() =>
      expect(adminApi.updateToolSourceSettings).toHaveBeenCalledWith({
        revision: '1',
        allow_on_demand: true,
        upstreams: [{ id: 'corp', base_url: 'https://tools.example.internal/', credentials_secret: 'tools-read' }],
      }),
    )
    fireEvent.click(screen.getByRole('button', { name: '测试连通性' }))
    await waitFor(() => expect(adminApi.checkToolSourceUpstream).toHaveBeenCalledWith('corp'))

    fireEvent.click(screen.getByRole('tab', { name: '任务记录' }))
    const jobRow = (await screen.findByText('job-1')).closest('tr')!
    expect(within(jobRow).getByText('TOOL_NOT_CACHED')).toBeTruthy()
    fireEvent.click(within(jobRow).getByRole('button', { name: /重\s*试/ }))
    await waitFor(() => expect(adminApi.retryToolSourceJob).toHaveBeenCalledWith('job-1'))
  })

  it('shows the toolchain failure and retries from the environment detail', async () => {
    const api = {
      getEnvironmentStatus: vi.fn().mockResolvedValue(status),
      getEnvTemplate: vi.fn().mockResolvedValue(template),
      getEnvironmentToolchain: vi.fn().mockResolvedValue({
        state: 'degraded',
        updated_at: '2026-12-24T00:00:00Z',
        tools: [
          {
            tool: 'python',
            requested: '3.12',
            state: 'failed',
            code: 'TOOL_NOT_CACHED',
            message: 'not cached',
            source: 'project',
          },
        ],
      }),
      retryEnvironmentToolchain: vi.fn().mockResolvedValue({ state: 'installing', tools: [] }),
    } as unknown as AgentEnvApi
    render(withQueryClient(<EnvironmentInspector open env={environment} context={{ api, scope }} onClose={vi.fn()} />))
    await screen.findByText('Runtime 与 Browser Sidecar')
    const panel = await screen.findByTestId('agentenv-toolchain-panel')
    expect(within(panel).getAllByText('工具链初始化异常').length).toBeGreaterThan(0)
    expect(within(panel).getByText('python')).toBeTruthy()
    expect(within(panel).getByText('TOOL_NOT_CACHED')).toBeTruthy()
    expect(within(panel).getByText('not cached')).toBeTruthy()
    fireEvent.click(within(panel).getByRole('button', { name: /重\s*试/ }))
    await waitFor(() => expect(api.retryEnvironmentToolchain).toHaveBeenCalledWith('env-1'))
  })

  it('omits the toolchain column from the environment list and exposes runtime identity on hover', async () => {
    const api = {
      listEnvironments: vi.fn().mockResolvedValue({
        items: [
          {
            ...environment,
            id: 'env-degraded',
            name: 'degraded-env',
            runtime_pod_name: 'degraded-env-pod',
            expires_at: '2026-12-03T09:08:07',
            toolchain: { state: 'degraded', tools: [], updated_at: '2026-12-24T00:00:00Z' },
          },
          {
            ...environment,
            id: 'env-pending',
            name: 'pending-query-env',
            expires_at: '2026-12-04T10:09:08',
          },
        ],
        total: 2,
      }),
      getEnvironmentIDE: vi.fn().mockResolvedValue({ workspace_layout: 'ephemeral', workspace_persisted: false }),
      getEnvironmentToolchain: vi.fn(),
    } as unknown as AgentEnvApi
    render(
      withQueryClient(
        <EnvironmentsView
          context={{ api, scope }}
          selectedEnvId=""
          onSelectEnvironment={vi.fn()}
          onOpenCredentials={vi.fn()}
          onOpenRuns={vi.fn()}
        />,
      ),
    )
    expect((await screen.findAllByText('运行中')).length).toBe(2)
    expect(screen.queryByRole('columnheader', { name: '工具链' })).toBeNull()
    expect(screen.queryByText('工具链初始化异常')).toBeNull()
    expect(screen.queryByText('待查询')).toBeNull()

    const degradedCell = screen.getByText('degraded-env').closest('td')!
    expect(degradedCell.getAttribute('title')).toBe('degraded-env-degraded-env-pod')
    expect(degradedCell.textContent).toBe('degraded-env')
    expect(within(degradedCell).queryByText('env-degraded')).toBeNull()
    fireEvent.mouseEnter(degradedCell)
    expect(degradedCell.getAttribute('title')).toBe('degraded-env-degraded-env-pod')
    fireEvent.mouseEnter(within(degradedCell).getByRole('button'))
    await waitFor(() => {
      const tooltips = screen.queryAllByRole('tooltip')
      expect(tooltips.some((tooltip) => tooltip.textContent?.includes('degraded-env-degraded-env-pod'))).toBe(true)
    })

    const pendingCell = screen.getByText('pending-query-env').closest('td')!
    expect(pendingCell.getAttribute('title')).toBe('pending-query-env')
    expect(pendingCell.textContent).toBe('pending-query-env')
    expect(within(pendingCell).queryByText('env-pending')).toBeNull()

    expect(screen.getByText('2026-12-03 09:08:07')).toBeTruthy()
    expect(screen.getByText('2026-12-04 10:09:08')).toBeTruthy()
    expect(api.getEnvironmentToolchain).not.toHaveBeenCalled()

    const row = degradedCell.closest('tr')!
    const actionCell = within(row).getByRole('button', { name: /详\s*情/ }).closest('td')!
    const actionSpace = actionCell.querySelector('.ant-space')
    expect(actionSpace).not.toBeNull()
    expect(actionSpace!.className).not.toContain('ant-space-wrap')
    expect(within(actionCell).getAllByRole('button')).toHaveLength(7)
    expect(within(actionCell).getByRole('button', { name: '云端 IDE' }).hasAttribute('disabled')).toBe(true)
    expect(api.getEnvironmentIDE).toHaveBeenCalledWith('env-degraded', expect.objectContaining({ signal: expect.anything() }))

    const table = screen.getByRole('table')
    expect(Number.parseFloat(table.style.width)).toBeGreaterThanOrEqual(1100)
  })

  it('hides toolchain operations when the environment has no Runtime', async () => {
    const api = {
      getEnvironmentStatus: vi.fn().mockResolvedValue({
        ...status,
        environment: { ...environment, runtime_enabled: false },
      }),
      getEnvTemplate: vi.fn().mockResolvedValue(template),
      getEnvironmentToolchain: vi.fn(),
    } as unknown as AgentEnvApi
    render(withQueryClient(<EnvironmentInspector open env={{ ...environment, runtime_enabled: false }} context={{ api, scope }} onClose={vi.fn()} />))
    await screen.findByText('Runtime 与 Browser Sidecar')
    expect(screen.queryByTestId('agentenv-toolchain-panel')).toBeNull()
    expect(screen.queryByRole('button', { name: '云端 IDE' })).toBeNull()
    expect(api.getEnvironmentToolchain).not.toHaveBeenCalled()
  })


  it('shows only the paged ready catalog for ordinary users', async () => {
    const api = {
      listToolSourceTools:vi.fn().mockResolvedValue({items:[{tool:'node', version:'22.23.5',arch:'arm64',cached:true}],total:21}),
      getToolSourceStatus:vi.fn(),getToolSourceSettings:vi.fn(),listToolSourceJobs:vi.fn()
    } as unknown as AgentEnvApi
    render(withQueryClient(<ToolSourceView context={{ api, scope, platformAdmin: false }} />))
    expect(await screen.findByText('22.23.5')).toBeTruthy()
    expect(screen.getByText('已就绪工具目录')).toBeTruthy()
    expect(screen.queryByText('同步')).toBeNull()
    expect(api.getToolSourceStatus).not.toHaveBeenCalled()
    expect(api.getToolSourceSettings).not.toHaveBeenCalled()
    expect(api.listToolSourceJobs).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('2'))
    await waitFor(()=>expect(api.listToolSourceTools).toHaveBeenCalledWith(expect.objectContaining({page:2,page_size:20}),expect.anything()))
  })
})
