import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/http'
import type { AgentEnvApi } from '@/plugins/agentenv/domain/api'
import type { AgentEnvContext } from '@/plugins/agentenv/domain/context'
import { AIEnvironmentsView } from '@/plugins/agentenv/views/AIEnvironmentsView'

const groups = vi.hoisted(() => ({ getResourceGroup: vi.fn(), listResourceGroups: vi.fn() }))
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
  const context: AgentEnvContext = { api: {} as AgentEnvApi, scope, platformAdmin: true, ...overrides }
  render(
    <QueryClientProvider client={client}>
      <AIEnvironmentsView context={context} />
    </QueryClientProvider>,
  )
}

async function openCreateDialog() {
  fireEvent.click(await screen.findByRole('button', { name: '新建 AI 工作环境' }))
  return within(await screen.findByRole('dialog'))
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
    expect(screen.getByText('chat-v1')).toBeTruthy()
    expect(screen.getAllByRole('button', { name: '打开 AI 工作台' })).toHaveLength(1)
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

  it('waits for an explicit namespace and resets the template on a workspace change', async () => {
    api.listAIEnvironments.mockResolvedValue([])
    renderView({ scope: { ...scope, allNamespaces: true, namespaces: ['team-a', 'team-b'] } })
    await openCreateDialog()
    expect(api.getAIEnvironmentOptions).not.toHaveBeenCalled()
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

  it('blocks creation when the workspace has no available models, even with a template default', async () => {
    api.getAIEnvironmentOptions.mockResolvedValue({ ...options, models: [] })
    renderView()
    const dialog = await openCreateDialog()
    expect(await dialog.findByText('当前空间暂无可用模型')).toBeTruthy()
    fireEvent.change(dialog.getByRole('textbox', { name: '环境名称' }), { target: { value: 'without-model' } })
    expect(dialog.getByRole('button', { name: /创\s*建/ }).hasAttribute('disabled')).toBe(true)
    expect(api.createAIEnvironment).not.toHaveBeenCalled()
  })

  it('shows a workspace denial once without reporting a lifetime error or retrying the request', async () => {
    const reason = '请选择本地环境服务配置的集群和空间'
    const cause = new ApiError(reason, 403, { code: 'LOCAL_SCOPE_DENIED', error: reason })
    api.getAIEnvironmentOptions.mockRejectedValue(new Error(reason, { cause }))
    renderView({}, 1)
    const dialog = await openCreateDialog()
    expect(await dialog.findByText('当前空间无法创建 AI 工作环境')).toBeTruthy()
    expect(dialog.getByText(reason)).toBeTruthy()
    expect(dialog.queryByText('无法读取有效期选项')).toBeNull()
    expect(api.getAIEnvironmentOptions).toHaveBeenCalledTimes(1)
    expect(dialog.getByRole('button', { name: /创\s*建/ }).hasAttribute('disabled')).toBe(true)
  })

  it('blocks creation when no template is usable, even if the configured default is listed', async () => {
    api.getAIEnvironmentOptions.mockResolvedValue({
      ...options,
      templates: options.templates.map((template) => ({ ...template, disabled_reason: '需要填写必填参数' })),
    })
    renderView()
    const dialog = await openCreateDialog()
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

  it('never widens an empty workspace into an unscoped list', () => {
    renderView({ scope: { ...scope, namespace: '' } })
    expect(screen.getByText('请先选择命名空间')).toBeTruthy()
    expect(screen.getByRole('button', { name: '新建 AI 工作环境' }).hasAttribute('disabled')).toBe(true)
    expect(api.listAIEnvironments).not.toHaveBeenCalled()
  })

  it('prevents provisioning in a restricted workspace', async () => {
    api.listAIEnvironments.mockResolvedValue([{ ...environment, state: 'stopped' }])
    renderView({ restricted: true })
    expect(screen.getByRole('button', { name: '新建 AI 工作环境' }).hasAttribute('disabled')).toBe(true)
    expect((await screen.findByRole('button', { name: '重新启动' })).hasAttribute('disabled')).toBe(true)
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
    const open = await screen.findByRole('button', { name: '打开 AI 工作台' })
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
    const open = await screen.findByRole('button', { name: '打开 AI 工作台' })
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
    fireEvent.click(await screen.findByRole('button', { name: '打开 AI 工作台' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'AI 工作台' }))
    expect(api.listAIEnvironmentTasks).toHaveBeenCalledWith('ai-1', expect.anything())
    const draft = dialog.getByPlaceholderText(/检查当前环境中可用的开发工具/)
    fireEvent.change(draft, { target: { value: '已有内容' } })
    fireEvent.click(dialog.getByText('检查开发工具'))
    expect((await screen.findAllByText('追加到已有提示词？')).length).toBeGreaterThan(0)
    expect((draft as HTMLTextAreaElement).value).toBe('已有内容')
  })
})
