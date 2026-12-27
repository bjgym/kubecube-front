import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEnvApi } from '@/plugins/agentenv/domain/api'
import type { AgentEnvContext } from '@/plugins/agentenv/domain/context'
import { AIEnvironmentsView } from '@/plugins/agentenv/views/AIEnvironmentsView'

const groups = vi.hoisted(() => ({ getResourceGroup: vi.fn(), listResourceGroups: vi.fn() }))
const api = vi.hoisted(() => ({
  listAIEnvironments: vi.fn(),
  getAIEnvironmentOptions: vi.fn(),
  createAIEnvironment: vi.fn(),
  listAIEnvironmentTasks: vi.fn(),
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
const environment = {
  ...workspace,
  id: 'ai-1',
  name: 'ai-dev',
  environment_id: 'runtime-1',
  owner_user: 'alice',
  state: 'ready',
  created_at: '2026-12-23T00:00:00Z',
  updated_at: '2026-12-23T00:00:00Z',
}

function renderView(overrides: Partial<AgentEnvContext> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const context: AgentEnvContext = { api: {} as AgentEnvApi, scope, platformAdmin: true, ...overrides }
  render(
    <QueryClientProvider client={client}>
      <AIEnvironmentsView context={context} />
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  api.listAIEnvironments.mockResolvedValue([environment])
  api.getAIEnvironmentOptions.mockResolvedValue({ defaultTTLSeconds: 7200, maxTTLSeconds: 604800, unlimitedAllowed: true })
  api.listAIEnvironmentTasks.mockResolvedValue([])
})

afterEach(() => {
  cleanup()
  vi.resetAllMocks()
})

describe('AI working environments in the agent environment console', () => {
  it('lists multiple independent records in the current namespace without querying resource groups', async () => {
    api.listAIEnvironments.mockResolvedValue([
      environment,
      { ...environment, id: 'ai-2', name: 'ai-docs', environment_id: undefined, state: 'stopped' },
    ])
    renderView()
    expect(await screen.findByText('ai-dev')).toBeTruthy()
    expect(screen.getByText('ai-docs')).toBeTruthy()
    expect(screen.getAllByRole('button', { name: '打开 AI 工作台' })).toHaveLength(1)
    expect(api.listAIEnvironments).toHaveBeenCalledWith(workspace, expect.anything())
    expect(groups.listResourceGroups).not.toHaveBeenCalled()
    expect(groups.getResourceGroup).not.toHaveBeenCalled()
  })

  it('creates the first environment using only the workspace, name and duration', async () => {
    api.listAIEnvironments.mockResolvedValueOnce([])
    api.createAIEnvironment.mockResolvedValue(environment)
    renderView()
    fireEvent.click(await screen.findByRole('button', { name: '新建 AI 工作环境' }))
    const dialog = within(await screen.findByRole('dialog'))
    expect(await dialog.findByText('2 小时')).toBeTruthy()
    expect(api.getAIEnvironmentOptions).toHaveBeenCalledWith(workspace, expect.anything())
    expect(dialog.queryByText(/资源组|目标应用|只读分析|试用副本/)).toBeNull()
    const input = dialog.getByRole('textbox', { name: '环境名称' })
    const submit = dialog.getByRole('button', { name: /创\s*建/ })
    fireEvent.change(input, { target: { value: 'Invalid name' } })
    expect(submit.hasAttribute('disabled')).toBe(true)
    fireEvent.change(input, { target: { value: ' ai-dev ' } })
    fireEvent.click(submit)
    await waitFor(() => expect(api.createAIEnvironment).toHaveBeenCalledWith({ ...workspace, name: 'ai-dev', ttlSeconds: 7200 }))
    expect(await screen.findByText('ai-dev')).toBeTruthy()
    expect(groups.listResourceGroups).not.toHaveBeenCalled()
    expect(groups.getResourceGroup).not.toHaveBeenCalled()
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
