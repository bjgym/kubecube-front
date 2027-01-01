import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/http'
import type { AgentEnvApi } from '@/plugins/agentenv/domain/api'
import type { AgentEnvContext } from '@/plugins/agentenv/domain/context'
import { EnvironmentsView } from '@/plugins/agentenv/views/EnvironmentsView'

const groups = vi.hoisted(() => ({ getResourceGroup: vi.fn(), listResourceGroups: vi.fn() }))
const listEnvironments = vi.fn()
const api = vi.hoisted(() => ({
  listAIEnvironments: vi.fn(),
  getAIEnvironmentOptions: vi.fn(),
  createAIEnvironment: vi.fn(),
  listAIEnvironmentTasks: vi.fn(),
  getAIEnvironmentTask: vi.fn(),
  stopAIEnvironment: vi.fn(),
  retryAIEnvironment: vi.fn(),
  renewAIEnvironment: vi.fn(),
  deleteAIEnvironment: vi.fn(),
}))

vi.mock('@/api/agent', () => ({ agentApi: groups }))
vi.mock('@/api/agent-environment', () => api)

vi.setConfig({ testTimeout: 15_000 })

const workspace = { cluster: 'pivot-cluster', namespace: 'agentenv-workloads' }
const scope = { ...workspace, tenant: 'tenant-a', project: 'project-a' }
const options = {
  defaultTTLSeconds: 7200,
  maxTTLSeconds: 604800,
  unlimitedAllowed: true,
  defaultTemplateId: 7,
  models: [
    { provider_id: 42, provider_name: '团队接入', model: 'chat-v1' },
    { provider_id: 42, provider_name: '团队接入', model: 'code-v2' },
    { provider_id: 41, provider_name: '平台接入', model: 'chat-v1' },
  ],
  templates: [
    {
      id: 9,
      name: 'browser-tools',
      runtime_image: 'runtime:browser',
      default_ttl_minutes: 240,
      browser_enabled: true,
      llm_provider_id: 42,
      llm_model: 'code-v2',
      model_hint: '来自运行时模板',
    },
    {
      id: 7,
      name: 'builtin-agent-runtime',
      runtime_image: 'runtime:test',
      default_ttl_minutes: 120,
      browser_enabled: false,
      llm_provider_id: 41,
      llm_model: 'chat-v1',
      model_hint: '来自平台配置',
    },
  ],
}
const environment = {
  ...workspace,
  id: 'ai-1',
  name: 'ai-dev',
  template_id: 7,
  template_name: 'builtin-agent-runtime',
  llm_provider_id: 41,
  llm_model: 'chat-v1',
  environment_id: 'runtime-1',
  owner_user: 'alice',
  state: 'ready',
  created_at: '2026-12-23T00:00:00Z',
  updated_at: '2026-12-23T00:00:00Z',
}

function renderView(overrides: Partial<AgentEnvContext> = {}, retries = 0) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: retries, retryDelay: 0 }, mutations: { retry: false } } })
  const context: AgentEnvContext = { api: { listEnvironments } as unknown as AgentEnvApi, scope, platformAdmin: true, ...overrides }
  render(
    <QueryClientProvider client={client}>
      <EnvironmentsView context={context} selectedEnvId="" onSelectEnvironment={vi.fn()} onOpenCredentials={vi.fn()} onOpenRuns={vi.fn()} />
    </QueryClientProvider>,
  )
}

async function openCreateDialog() {
  fireEvent.click(screen.getByRole('button', { name: '新建工作环境' }))
  return within(await screen.findByRole('dialog', { name: '新建工作环境' }))
}

function expectSelectedMode(dialog: ReturnType<typeof within>, label: string) {
  expect((dialog.getByRole('radio', { name: label }) as HTMLInputElement).checked).toBe(true)
}

function selectField(field: string) {
  const root = document.getElementById(`ai-environment-${field}`)?.closest('.ant-select')
  if (!(root instanceof HTMLElement)) throw new Error(`Missing ${field} selector`)
  return root
}

async function choose(field: string, label: string) {
  const root = selectField(field)
  fireEvent.mouseDown(root.querySelector('.ant-select-selector') || root)
  const option = await waitFor(() => {
    const item = Array.from(
      document.querySelectorAll('.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option'),
    ).find((node) => node.textContent?.includes(label))
    if (!item) throw new Error(`Missing ${label} option`)
    return item
  })
  fireEvent.click(option)
}

beforeEach(() => {
  listEnvironments.mockResolvedValue({ items: [], total: 0 })
  api.listAIEnvironments.mockResolvedValue([environment])
  api.getAIEnvironmentOptions.mockResolvedValue(options)
  api.listAIEnvironmentTasks.mockResolvedValue([])
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.resetAllMocks()
})

describe('AI working environments in the agent environment console', () => {
  it('merges only the linked runtime, keeps its details and supports both IDs in search', async () => {
    const runtime = {
      ...workspace,
      namespace: 'isolated-pool-1',
      id: 'runtime-1',
      name: 'ai-dev',
      status: 'running',
      isolation_mode: 'dedicated_ns',
    }
    listEnvironments.mockResolvedValue({ items: [runtime, { ...runtime, id: 'unrelated' }], total: 2 })
    renderView()
    const open = await screen.findByRole('button', { name: 'AI 工作台' })
    const merged = within(open.closest('tr')!)
    expect(merged.getByText(workspace.namespace)).toBeTruthy()
    expect(merged.getByRole('button', { name: 'ai-dev' }).getAttribute('data-env-id')).toBe('runtime-1')
    expect(screen.getAllByText('ai-dev')).toHaveLength(2)
    const filter = screen.getByPlaceholderText('按名称或 ID 过滤环境')
    for (const id of ['runtime-1', 'ai-1']) {
      fireEvent.change(filter, { target: { value: id } })
      expect(screen.getAllByText('ai-dev')).toHaveLength(1)
      expect(screen.getByRole('button', { name: 'AI 工作台' })).toBeTruthy()
    }
    fireEvent.change(filter, { target: { value: 'unrelated' } })
    expect(screen.getByRole('button', { name: 'ai-dev' }).getAttribute('data-env-id')).toBe('unrelated')
    expect(screen.queryByRole('button', { name: 'AI 工作台' })).toBeNull()
  })

  it('keeps a dedicated runtime visible without offering direct deletion until AI ownership is known', async () => {
    const runtime = { ...workspace, id: 'runtime-1', name: 'ai-dev', status: 'running', isolation_mode: 'dedicated_ns' }
    listEnvironments.mockResolvedValue({ items: [runtime], total: 1 })
    api.listAIEnvironments.mockRejectedValueOnce(new Error('temporarily unavailable'))
    renderView()
    fireEvent.click(await screen.findByRole('button', { name: 'ai-dev 更多操作' }))
    expect((await screen.findByRole('menuitem', { name: '销毁' })).getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: '重试此空间' }))
    expect(await screen.findByRole('button', { name: 'AI 工作台' })).toBeTruthy()
    expect(screen.getAllByText('ai-dev')).toHaveLength(1)
  })

  it('uses cluster-wide listing for both sources only on explicit admin selection', async () => {
    renderView()
    await screen.findByText('ai-dev')
    expect(listEnvironments).toHaveBeenCalledWith(expect.objectContaining(scope), expect.anything())
    fireEvent.click(screen.getByRole('checkbox', { name: '当前集群全部空间、租户及项目' }))
    await waitFor(() =>
      expect(api.listAIEnvironments).toHaveBeenLastCalledWith({ cluster: scope.cluster, namespace: '' }, expect.anything()),
    )
    expect(listEnvironments).toHaveBeenLastCalledWith(
      expect.objectContaining({ cluster: scope.cluster, namespace: undefined, tenant: undefined, project: undefined }),
      expect.anything(),
    )
  })

  it('lists multiple independent records in the current namespace without querying resource groups', async () => {
    api.listAIEnvironments.mockResolvedValue([
      environment,
      {
        ...environment,
        id: 'ai-2',
        name: 'ai-docs',
        environment_id: undefined,
        state: 'stopped',
        llm_provider_id: undefined,
        llm_model: undefined,
      },
    ])
    renderView()
    expect(await screen.findByText('ai-dev')).toBeTruthy()
    expect(screen.getByText('ai-docs')).toBeTruthy()
    expect(screen.getByText('builtin-agent-runtime · chat-v1')).toBeTruthy()
    expect(screen.getAllByRole('button', { name: 'AI 工作台' })).toHaveLength(1)
    expect(api.listAIEnvironments).toHaveBeenCalledWith(workspace, expect.anything())
    expect(groups.listResourceGroups).not.toHaveBeenCalled()
    expect(groups.getResourceGroup).not.toHaveBeenCalled()
  })

  it('creates with the configured default runtime template even when it is not the first option', async () => {
    api.listAIEnvironments.mockResolvedValueOnce([])
    api.createAIEnvironment.mockResolvedValue(environment)
    renderView()
    const dialog = await openCreateDialog()
    await waitFor(() => expect(selectField('template').textContent).toContain('builtin-agent-runtime'))
    expect(selectField('model').textContent).toContain('chat-v1 · 平台接入')
    expect(dialog.getByText('来自平台配置')).toBeTruthy()
    expect(selectField('ttl').textContent).toContain('2 小时')
    expect(api.getAIEnvironmentOptions).toHaveBeenCalledWith(workspace, expect.anything())
    expect(dialog.queryByText(/资源组|目标应用|只读分析|试用副本/)).toBeNull()
    const input = dialog.getByRole('textbox', { name: '环境名称' })
    const submit = dialog.getByRole('button', { name: /创\s*建/ })
    fireEvent.change(input, { target: { value: 'Invalid name' } })
    expect(submit.hasAttribute('disabled')).toBe(true)
    fireEvent.change(input, { target: { value: ' ai-dev ' } })
    fireEvent.click(submit)
    await waitFor(() =>
      expect(api.createAIEnvironment).toHaveBeenCalledWith({
        ...workspace,
        name: 'ai-dev',
        templateId: 7,
        ttlSeconds: 7200,
        llmProviderId: 41,
        llmModel: 'chat-v1',
      }),
    )
    expect(await screen.findByText('ai-dev')).toBeTruthy()
    expect(groups.listResourceGroups).not.toHaveBeenCalled()
    expect(groups.getResourceGroup).not.toHaveBeenCalled()
  })

  it('uses the template lifetime until the user explicitly picks another duration', async () => {
    api.createAIEnvironment.mockResolvedValue(environment)
    renderView()
    const dialog = await openCreateDialog()
    await waitFor(() => expect(selectField('template').textContent).toContain('builtin-agent-runtime'))
    await choose('model', 'chat-v1 · 团队接入')
    expect(dialog.getByText('手动选择')).toBeTruthy()
    await choose('template', 'browser-tools')
    expect(selectField('model').textContent).toContain('code-v2 · 团队接入')
    expect(dialog.getByText('来自运行时模板')).toBeTruthy()
    await waitFor(() => expect(selectField('ttl').textContent).toContain('4 小时'))
    await choose('ttl', '8 小时')
    await choose('template', 'builtin-agent-runtime')
    expect(selectField('ttl').textContent).toContain('8 小时')
    await choose('template', 'browser-tools')
    fireEvent.change(dialog.getByRole('textbox', { name: '环境名称' }), { target: { value: 'browser-dev' } })
    fireEvent.click(dialog.getByRole('button', { name: /创\s*建/ }))
    await waitFor(() =>
      expect(api.createAIEnvironment).toHaveBeenCalledWith({
        ...workspace,
        name: 'browser-dev',
        templateId: 9,
        ttlSeconds: 28800,
        llmProviderId: 42,
        llmModel: 'code-v2',
      }),
    )
  })

  it('probes the first namespace and resets the template on a workspace change', async () => {
    api.listAIEnvironments.mockResolvedValue([])
    renderView({ scope: { ...scope, allNamespaces: true, namespaces: ['team-a', 'team-b'] } })
    await openCreateDialog()
    await waitFor(() => expect(api.getAIEnvironmentOptions).toHaveBeenCalledWith({ ...workspace, namespace: 'team-a' }, expect.anything()))
    await choose('namespace', 'team-b')
    await waitFor(() => expect(selectField('template').textContent).toContain('builtin-agent-runtime'))
    expect(api.getAIEnvironmentOptions).toHaveBeenCalledWith({ ...workspace, namespace: 'team-b' }, expect.anything())
    await choose('template', 'browser-tools')
    expect(selectField('template').textContent).toContain('browser-tools')
    await choose('model', 'chat-v1 · 团队接入')
    await choose('namespace', 'team-a')
    await waitFor(() => expect(selectField('template').textContent).toContain('builtin-agent-runtime'))
    expect(selectField('model').textContent).toContain('chat-v1 · 平台接入')
    expect(api.getAIEnvironmentOptions).toHaveBeenLastCalledWith({ ...workspace, namespace: 'team-a' }, expect.anything())
    expect(selectField('ttl').textContent).toContain('2 小时')
  })

  it('requires a manual provider and model when the template default is unavailable', async () => {
    api.getAIEnvironmentOptions.mockResolvedValue({
      ...options,
      templates: options.templates.map((template) => ({
        ...template,
        llm_provider_id: undefined,
        llm_model: undefined,
        model_required: true,
        model_hint: '模板指定的模型不可用，请重新选择。',
      })),
    })
    api.createAIEnvironment.mockResolvedValue(environment)
    renderView()
    const dialog = await openCreateDialog()
    expect(await dialog.findByText('模板指定的模型不可用，请重新选择。')).toBeTruthy()
    fireEvent.change(dialog.getByRole('textbox', { name: '环境名称' }), { target: { value: 'manual-model' } })
    const submit = dialog.getByRole('button', { name: /创\s*建/ })
    expect(submit.hasAttribute('disabled')).toBe(true)
    await choose('model', 'chat-v1 · 团队接入')
    expect(dialog.getByText('手动选择')).toBeTruthy()
    expect(dialog.queryByText('模板指定的模型不可用，请重新选择。')).toBeNull()
    fireEvent.click(submit)
    await waitFor(() =>
      expect(api.createAIEnvironment).toHaveBeenCalledWith({
        ...workspace,
        name: 'manual-model',
        templateId: 7,
        ttlSeconds: 7200,
        llmProviderId: 42,
        llmModel: 'chat-v1',
      }),
    )
  })

  it('falls back to custom configuration when the workspace has no available models', async () => {
    api.getAIEnvironmentOptions.mockResolvedValue({ ...options, models: [] })
    renderView()
    const dialog = await openCreateDialog()
    expect(await dialog.findByText('当前空间未开通托管工作区隔离池（或暂无可用默认模型），已自动切换为自定义配置。')).toBeTruthy()
    expectSelectedMode(dialog, '自定义配置')
    expect(dialog.getByText('完整配置资源组、隔离方式、多 Git 仓库、中间件与凭据密钥')).toBeTruthy()
    fireEvent.click(dialog.getByText('快速创建（推荐）'))
    expect(await dialog.findByText('当前空间暂无可用模型')).toBeTruthy()
    fireEvent.change(dialog.getByRole('textbox', { name: '环境名称' }), { target: { value: 'without-model' } })
    expect(dialog.getByRole('button', { name: /创\s*建/ }).hasAttribute('disabled')).toBe(true)
    expect(api.createAIEnvironment).not.toHaveBeenCalled()
  })

  it('auto-switches to custom configuration with a gentle alert on 403 LOCAL_SCOPE_DENIED and probes once', async () => {
    const reason = '请选择本地环境服务配置的集群和空间'
    const cause = new ApiError(reason, 403, { code: 'LOCAL_SCOPE_DENIED', error: reason })
    api.getAIEnvironmentOptions.mockRejectedValue(new Error(reason, { cause }))
    renderView({}, 1)
    const dialog = await openCreateDialog()
    expect(await dialog.findByText('当前空间未开通托管工作区隔离池（或暂无可用默认模型），已自动切换为自定义配置。')).toBeTruthy()
    expectSelectedMode(dialog, '自定义配置')
    expect(dialog.getByText('完整配置资源组、隔离方式、多 Git 仓库、中间件与凭据密钥')).toBeTruthy()
    expect(dialog.queryByText('无法读取有效期选项')).toBeNull()
    expect(api.getAIEnvironmentOptions).toHaveBeenCalledTimes(1)
    expect(dialog.queryByText(reason)).toBeNull()
  })

  it('falls back to custom configuration when no template is usable', async () => {
    api.getAIEnvironmentOptions.mockResolvedValue({
      ...options,
      templates: options.templates.map((template) => ({ ...template, disabled_reason: '需要填写必填参数' })),
    })
    renderView()
    const dialog = await openCreateDialog()
    expect(await dialog.findByText('当前空间未开通托管工作区隔离池（或暂无可用默认模型），已自动切换为自定义配置。')).toBeTruthy()
    expectSelectedMode(dialog, '自定义配置')
    fireEvent.click(dialog.getByText('快速创建（推荐）'))
    expect(await dialog.findByText('暂无可用的运行时模板')).toBeTruthy()
    fireEvent.change(dialog.getByRole('textbox', { name: '环境名称' }), { target: { value: 'valid-name' } })
    expect(dialog.getByRole('button', { name: /创\s*建/ }).hasAttribute('disabled')).toBe(true)
    expect(api.createAIEnvironment).not.toHaveBeenCalled()
  })

  it('keeps successful namespaces visible and retries just the failing namespace', async () => {
    api.listAIEnvironments.mockRejectedValueOnce(new Error('denied'))
    renderView({ scope: { ...scope, allNamespaces: true, namespaces: ['denied', scope.namespace] } })
    expect(await screen.findByText('ai-dev')).toBeTruthy()
    fireEvent.click(await screen.findByRole('button', { name: '重试此空间' }))
    await waitFor(() => expect(api.listAIEnvironments).toHaveBeenCalledTimes(3))
    expect(api.listAIEnvironments).toHaveBeenLastCalledWith({ ...workspace, namespace: 'denied' }, expect.anything())
  })

  it('never widens an empty workspace into an unscoped list', async () => {
    renderView({ scope: { ...scope, namespace: '' } })
    expect(screen.getByText('请先选择命名空间')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '新建工作环境' }))
    const dialog = within(await screen.findByRole('dialog', { name: '新建工作环境' }))
    expectSelectedMode(dialog, '自定义配置')
    expect(api.getAIEnvironmentOptions).not.toHaveBeenCalled()
    expect(api.listAIEnvironments).not.toHaveBeenCalled()
    expect(listEnvironments).not.toHaveBeenCalled()
  })

  it('prevents provisioning in a restricted workspace', async () => {
    api.listAIEnvironments.mockResolvedValue([{ ...environment, state: 'stopped' }])
    renderView({ restricted: true })
    expect(screen.getByRole('button', { name: '新建工作环境' }).hasAttribute('disabled')).toBe(true)
    expect((await screen.findByRole('button', { name: '重新启动' })).hasAttribute('disabled')).toBe(true)
    expect(screen.getByRole('button', { name: '云端 IDE' }).hasAttribute('disabled')).toBe(true)
  })

  it('follows the newest live task on reopen, retries a failed detail request and stops polling after completion', async () => {
    const live = { id: 'run-2', created_at: environment.created_at, prompt_or_command: '查看工具版本', status: 'running' }
    const done = { ...live, status: 'passed', log_summary: '版本检查完成' }
    api.listAIEnvironmentTasks.mockResolvedValue([live])
    api.getAIEnvironmentTask
      .mockRejectedValueOnce(new Error('暂时无法获取最新任务状态'))
      .mockResolvedValueOnce({ ...live, log_summary: '正在检查版本' })
      .mockResolvedValue(done)
    renderView()
    const open = await screen.findByRole('button', { name: 'AI 工作台' })
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    fireEvent.click(open)
    const dialog = within(await screen.findByRole('dialog', { name: 'AI 工作台' }))
    const warning = within((await dialog.findByText('任务状态读取失败')).closest('[role="alert"]') as HTMLElement)
    expect(warning.getByText('暂时无法获取最新任务状态')).toBeTruthy()
    expect(api.getAIEnvironmentTask).toHaveBeenCalledWith('ai-1', 'run-2', expect.anything())
    expect(api.getAIEnvironmentTask).toHaveBeenCalledTimes(1)
    fireEvent.click(warning.getByRole('button', { name: /重\s*试/ }))
    expect(await dialog.findByText('正在检查版本')).toBeTruthy()
    expect(dialog.queryByText('任务状态读取失败')).toBeNull()
    await act(() => vi.advanceTimersByTimeAsync(2000))
    expect(await dialog.findByText('版本检查完成')).toBeTruthy()
    expect(dialog.getByText(/run-2 · 已完成/)).toBeTruthy()
    await act(() => vi.advanceTimersByTimeAsync(12_000))
    expect(api.getAIEnvironmentTask).toHaveBeenCalledTimes(3)
    expect(api.listAIEnvironmentTasks).toHaveBeenCalledTimes(1)
  })

  it('automatically retries an initial detail failure and never fetches completed history in a loop', async () => {
    const live = { id: 'run-2', created_at: environment.created_at, prompt_or_command: '查看目录', status: 'queued' }
    const completed = { ...live, id: 'run-3', status: 'passed', log_summary: '历史结果' }
    api.listAIEnvironmentTasks.mockResolvedValue([completed, live, { ...live, id: 'run-1', status: 'running' }])
    api.getAIEnvironmentTask.mockRejectedValueOnce(new Error('连接中断')).mockResolvedValue(live)
    renderView()
    const open = await screen.findByRole('button', { name: 'AI 工作台' })
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    fireEvent.click(open)
    const dialog = within(await screen.findByRole('dialog', { name: 'AI 工作台' }))
    expect(await dialog.findByText('连接中断')).toBeTruthy()
    await act(() => vi.advanceTimersByTimeAsync(5000))
    await waitFor(() => expect(dialog.queryByText('连接中断')).toBeNull())
    expect(api.getAIEnvironmentTask).toHaveBeenCalledTimes(2)
    expect(api.getAIEnvironmentTask).toHaveBeenLastCalledWith('ai-1', 'run-2', expect.anything())
    await choose('task', 'run-3')
    expect(await dialog.findByText('历史结果')).toBeTruthy()
    await act(() => vi.advanceTimersByTimeAsync(12_000))
    expect(api.getAIEnvironmentTask).toHaveBeenCalledTimes(2)
  })

  it('opens workbench tasks by the stable AI environment ID and protects an existing prompt', async () => {
    renderView()
    fireEvent.click(await screen.findByRole('button', { name: 'AI 工作台' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'AI 工作台' }))
    expect(api.listAIEnvironmentTasks).toHaveBeenCalledWith('ai-1', expect.anything())
    const draft = dialog.getByPlaceholderText(/检查当前环境中可用的开发工具/)
    fireEvent.change(draft, { target: { value: '已有内容' } })
    fireEvent.click(dialog.getByText('检查开发工具'))
    expect((await screen.findAllByText('追加到已有提示词？')).length).toBeGreaterThan(0)
    expect((draft as HTMLTextAreaElement).value).toBe('已有内容')
  })
  it('defaults to quick create when the managed pool probe succeeds', async () => {
    renderView()
    const dialog = await openCreateDialog()
    await waitFor(() => expect(selectField('template').textContent).toContain('builtin-agent-runtime'))
    expectSelectedMode(dialog, '快速创建（推荐）')
    expect(dialog.getByText('内置 AI 工作台 + 伴生 VS Code + 自动托管工作区，支持随时停用与重启')).toBeTruthy()
    expect(dialog.queryByText('当前空间未开通托管工作区隔离池（或暂无可用默认模型），已自动切换为自定义配置。')).toBeNull()
  })

  it('filters rows by AI workbench, IDE availability and custom sandbox', async () => {
    const runtime = {
      ...workspace,
      id: 'runtime-1',
      name: 'ai-dev',
      status: 'running',
      isolation_mode: 'dedicated_ns',
      workspace_layout: 'managed_v1',
    }
    const customManaged = {
      ...workspace,
      id: 'env-managed',
      name: 'custom-managed',
      status: 'running',
      isolation_mode: 'space_shared',
      workspace_layout: 'managed_v1',
    }
    const customEphemeral = {
      ...workspace,
      id: 'env-ephemeral',
      name: 'custom-ephemeral',
      status: 'running',
      isolation_mode: 'space_shared',
      workspace_layout: 'ephemeral',
    }
    const customPending = {
      ...workspace,
      id: 'env-pending',
      name: 'custom-pending',
      status: 'pending',
      isolation_mode: 'space_shared',
      workspace_layout: 'managed_v1',
    }
    listEnvironments.mockResolvedValue({
      items: [runtime, customManaged, customEphemeral, customPending],
      total: 4,
    })
    api.listAIEnvironments.mockResolvedValue([
      environment,
      { ...environment, id: 'ai-2', name: 'ai-idle', environment_id: undefined, state: 'stopped' },
    ])
    renderView()
    await screen.findByText('ai-dev')
    expect(screen.getByText('custom-managed')).toBeTruthy()
    expect(screen.getAllByText('托管 · 可停启').length).toBeGreaterThan(0)
    expect(screen.getAllByText('自定义沙箱').length).toBeGreaterThan(0)

    const filters = screen.getByTestId('agentenv-environment-filters')
    fireEvent.click(within(filters).getByText('含 AI 工作台'))
    expect(screen.getByText('ai-dev')).toBeTruthy()
    expect(screen.getByText('ai-idle')).toBeTruthy()
    expect(screen.queryByText('custom-managed')).toBeNull()
    expect(screen.queryByText('custom-ephemeral')).toBeNull()

    fireEvent.click(within(filters).getByText('自定义沙箱'))
    expect(screen.getByText('custom-managed')).toBeTruthy()
    expect(screen.getByText('custom-ephemeral')).toBeTruthy()
    expect(screen.getByText('custom-pending')).toBeTruthy()
    expect(screen.queryByText('ai-dev')).toBeNull()
    expect(screen.queryByText('ai-idle')).toBeNull()

    fireEvent.click(within(filters).getByText('IDE 可用'))
    expect(screen.getByText('ai-dev')).toBeTruthy()
    expect(screen.getByText('custom-managed')).toBeTruthy()
    expect(screen.queryByText('ai-idle')).toBeNull()
    expect(screen.queryByText('custom-ephemeral')).toBeNull()
    expect(screen.queryByText('custom-pending')).toBeNull()

    fireEvent.click(within(filters).getByText('全部'))
    for (const name of ['ai-dev', 'ai-idle', 'custom-managed', 'custom-ephemeral', 'custom-pending']) {
      expect(screen.getByText(name)).toBeTruthy()
    }
  })

  it('keeps connect, stop and remove in the single more menu with named confirmations', async () => {
    const runtime = {
      ...workspace,
      id: 'runtime-1',
      name: 'ai-dev',
      status: 'running',
      isolation_mode: 'dedicated_ns',
      workspace_layout: 'managed_v1',
    }
    listEnvironments.mockResolvedValue({ items: [runtime], total: 1 })
    renderView()
    const row = within((await screen.findByText('ai-dev')).closest('tr')!)
    fireEvent.click(row.getByRole('button', { name: 'ai-dev 更多操作' }))
    expect(await screen.findByRole('menuitem', { name: '接入外部 Agent' })).toBeTruthy()
    expect(screen.getByTestId('environment-connect-ai-ai-1')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '接入 AI' })).toBeNull()
    fireEvent.click(await screen.findByRole('menuitem', { name: '停用' }))
    const stopDialog = await screen.findByRole('dialog')
    expect(stopDialog.textContent).toContain('停用 AI 工作环境？')
    expect(stopDialog.textContent).toContain('agentenv-workloads/ai-dev')
  })

  it('keeps AI environment removal in the single more menu with a named confirmation', async () => {
    renderView()
    const row = within((await screen.findByText('ai-dev')).closest('tr')!)
    fireEvent.click(row.getByRole('button', { name: 'ai-dev 更多操作' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: '移除' }))
    const removeDialog = await screen.findByRole('dialog')
    expect(removeDialog.textContent).toContain('移除 AI 工作环境')
    expect(removeDialog.textContent).toContain('agentenv-workloads/ai-dev')
  })

  it('moves custom sandbox connect and destroy into the single more menu with a named confirmation', async () => {
    const custom = {
      ...workspace,
      id: 'env-custom',
      name: 'custom-env',
      status: 'running',
      isolation_mode: 'space_shared',
      workspace_layout: 'managed_v1',
    }
    listEnvironments.mockResolvedValue({ items: [custom], total: 1 })
    api.listAIEnvironments.mockResolvedValue([])
    renderView()
    await screen.findByText('custom-env')
    const customRow = within(screen.getByText('custom-env').closest('tr')!)
    fireEvent.click(customRow.getByRole('button', { name: 'custom-env 更多操作' }))
    expect(await screen.findByRole('menuitem', { name: '接入外部 Agent' })).toBeTruthy()
    expect(screen.getByTestId('environment-connect-ai-env-custom')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '接入 AI' })).toBeNull()
    fireEvent.click(await screen.findByRole('menuitem', { name: '销毁' }))
    const destroyDialog = await screen.findByRole('dialog')
    expect(destroyDialog.textContent).toContain('销毁环境 custom-env？')
    expect(destroyDialog.textContent).toContain('env-custom')
  })
})
