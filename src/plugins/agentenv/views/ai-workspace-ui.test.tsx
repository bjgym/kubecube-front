import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ConfigProvider } from 'antd'
import { afterEach, expect, it, vi } from 'vitest'
import type { AgentEnvApi } from '../domain/api'
import type { AgentEnvContext } from '../domain/context'
import type { EnvironmentInstance, WorkspaceRevisionList } from '../domain/types'
import { EnvironmentsView } from './EnvironmentsView'
import { AIEnvironmentWorkbench } from '../components/AIEnvironmentWorkbench'

const aiMocks = vi.hoisted(() => ({
  listAIEnvironments: vi.fn(),
  retryAIEnvironment: vi.fn(),
  deleteAIEnvironment: vi.fn(),
  renewAIEnvironment: vi.fn(),
  stopAIEnvironment: vi.fn(),
  createAIEnvironment: vi.fn(),
  getAIEnvironmentOptions: vi.fn(),
  getAIEnvironmentTask: vi.fn(),
  listAIEnvironmentTasks: vi.fn(),
  startAIEnvironmentTask: vi.fn(),
}))

vi.mock('@/api/agent-environment', () => ({
  AI_ENVIRONMENT_STATE_LABEL: {},
  AI_ENVIRONMENT_STATE_TONE: {},
  listAIEnvironments: aiMocks.listAIEnvironments,
  retryAIEnvironment: aiMocks.retryAIEnvironment,
  deleteAIEnvironment: aiMocks.deleteAIEnvironment,
  renewAIEnvironment: aiMocks.renewAIEnvironment,
  stopAIEnvironment: aiMocks.stopAIEnvironment,
  createAIEnvironment: aiMocks.createAIEnvironment,
  getAIEnvironmentOptions: aiMocks.getAIEnvironmentOptions,
  getAIEnvironmentTask: aiMocks.getAIEnvironmentTask,
  listAIEnvironmentTasks: aiMocks.listAIEnvironmentTasks,
  startAIEnvironmentTask: aiMocks.startAIEnvironmentTask,
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const scope = { cluster: 'member-1', namespace: 'space-a', namespaces: ['space-a'], tenant: 'tenant-a', project: 'project-a' }
const listing: WorkspaceRevisionList = {
  items: [],
  enabled: true,
  archive_status: 'archive_failed',
  archive_hold_until: '2030-01-01T00:00:00Z',
  export_available: true,
}
const record = {
  id: 'ai-1',
  name: 'ai-demo',
  cluster: 'member-1',
  namespace: 'space-a',
  environment_id: 'env-ai',
  owner_user: 'alice',
  state: 'failed' as const,
  failure_reason: '工作区归档失败，原卷仍保留，请立即下载或重试停用。',
  archive_status: 'archive_failed',
  archive_hold_until: '2030-01-01T00:00:00Z',
  created_at: '2026-12-30T00:00:00Z',
  updated_at: '2026-12-30T00:00:00Z',
}

const runtime: EnvironmentInstance = {
  id: record.environment_id,
  name: 'dedicated-runtime',
  namespace: scope.namespace,
  cluster: scope.cluster,
  tenant: scope.tenant,
  project: scope.project,
  owner_user: record.owner_user,
  isolation_mode: 'dedicated_ns',
  status: 'failed',
  runtime_enabled: true,
  workspace_layout: 'managed_v1',
  archive_status: 'archive_failed',
  archive_hold_until: record.archive_hold_until,
  exposed_endpoints: [],
  resource_refs: [],
  expires_at: record.archive_hold_until,
  created_at: record.created_at,
  updated_at: record.updated_at,
}

function workspaceApi(items: EnvironmentInstance[] = []) {
  return {
    base: '/api/v1/agentenv',
    listEnvironments: vi.fn().mockResolvedValue({ items, total: items.length }),
    deleteEnvironment: vi.fn(),
    getWorkspaceRevisions: vi.fn().mockResolvedValue(listing),
  } as unknown as AgentEnvApi
}

function renderList(api: AgentEnvApi) {
  return render(
    withClient(
      <EnvironmentsView
        context={{ api, scope }}
        selectedEnvId=""
        onSelectEnvironment={vi.fn()}
        onOpenCredentials={vi.fn()}
        onOpenRuns={vi.fn()}
      />,
    ),
  )
}

function withClient(node: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return (
    <ConfigProvider theme={{ token: { motion: false } }}>
      <QueryClientProvider client={client}>{node}</QueryClientProvider>
    </ConfigProvider>
  )
}

it('links the AI environment list to archive-failed rescue actions and retry', async () => {
  aiMocks.listAIEnvironments.mockResolvedValue([record])
  aiMocks.stopAIEnvironment.mockResolvedValue({ ...record, state: 'stopped', environment_id: undefined })
  const api = workspaceApi([runtime])
  renderList(api)

  await screen.findByText('ai-demo')
  expect(screen.getByRole('button', { name: 'ai-demo 更多操作' })).toBeTruthy()
  expect(screen.queryByText('dedicated-runtime')).toBeNull()
  expect(screen.getByText('归档失败')).toBeTruthy()
  const emergency = screen.getByRole('link', { name: '急救下载' })
  expect(emergency.getAttribute('href')).toBe('/api/v1/agentenv/v1/environments/env-ai/workspace/export.tar.gz')
  expect(api.getWorkspaceRevisions).not.toHaveBeenCalled()
  expect(aiMocks.retryAIEnvironment).not.toHaveBeenCalled()
  expect(aiMocks.deleteAIEnvironment).not.toHaveBeenCalled()

  fireEvent.click(screen.getByRole('button', { name: '工作区版本' }))
  expect(await screen.findByText('归档失败，原工作区卷已保留')).toBeTruthy()
  await waitFor(() => expect(api.getWorkspaceRevisions).toHaveBeenCalledWith('env-ai', expect.anything()))

  const panel = screen.getByTestId('agentenv-workspace-panel')
  fireEvent.click(within(panel).getByRole('button', { name: /重\s*试/ }))
  const confirm = await screen.findByText('重试归档并释放环境 ai-demo？')
  expect(aiMocks.stopAIEnvironment).not.toHaveBeenCalled()
  fireEvent.click(within(confirm.closest('[role="dialog"]')!).getByRole('button', { name: /重\s*试/ }))
  await waitFor(() => expect(aiMocks.stopAIEnvironment).toHaveBeenCalledWith('ai-1'))
  await waitFor(() => expect(screen.queryByTestId('agentenv-workspace-panel')).toBeNull())
  expect(aiMocks.retryAIEnvironment).not.toHaveBeenCalled()
  expect(aiMocks.deleteAIEnvironment).not.toHaveBeenCalled()
  expect(api.deleteEnvironment).not.toHaveBeenCalled()
})

it('retains rescue downloads without direct release when the AI list is unavailable', async () => {
  aiMocks.listAIEnvironments.mockRejectedValue(new Error('temporarily unavailable'))
  const api = workspaceApi([runtime])
  renderList(api)

  const row = within((await screen.findByText(runtime.name)).closest('tr')!)
  expect(row.getByRole('link', { name: '急救下载' }).getAttribute('href')).toBe(
    '/api/v1/agentenv/v1/environments/env-ai/workspace/export.tar.gz',
  )
  const retry = row.getByRole('button', { name: '重试' }) as HTMLButtonElement
  expect(retry.disabled).toBe(true)
  fireEvent.click(retry)
  fireEvent.click(row.getByRole('button', { name: '工作区版本' }))
  const panel = within(await screen.findByTestId('agentenv-workspace-panel'))
  expect(await panel.findByRole('link', { name: '急救下载' })).toBeTruthy()
  expect(panel.queryByRole('button', { name: /重\s*试/ })).toBeNull()
  expect(api.deleteEnvironment).not.toHaveBeenCalled()
  expect(aiMocks.stopAIEnvironment).not.toHaveBeenCalled()
})

it('rechecks runtime ownership if an AI record appears while release confirmation is open', async () => {
  aiMocks.listAIEnvironments.mockResolvedValueOnce([]).mockResolvedValue([record])
  const api = workspaceApi([runtime])
  renderList(api)

  const row = within((await screen.findByText(runtime.name)).closest('tr')!)
  const refresh = screen.getByRole('button', { name: /刷\s*新/ })
  fireEvent.click(row.getByRole('button', { name: '重试' }))
  const dialog = await screen.findByRole('dialog')
  fireEvent.click(refresh)
  await screen.findByText(record.name)
  fireEvent.click(within(dialog).getByRole('button', { name: /重\s*试/ }))
  await screen.findByText('无法确认运行时归属，请刷新后重试')
  expect(api.deleteEnvironment).not.toHaveBeenCalled()
  expect(aiMocks.stopAIEnvironment).not.toHaveBeenCalled()
})

it('shows the reusable workspace panel in the AI workbench detail', async () => {
  aiMocks.listAIEnvironmentTasks.mockResolvedValue([])
  const api = workspaceApi()
  const ready = { ...record, state: 'ready' as const, failure_reason: undefined, archive_status: 'clean' }
  const context: AgentEnvContext = { api, scope }
  render(withClient(<AIEnvironmentWorkbench context={context} record={ready} onClose={vi.fn()} />))

  expect(await screen.findByText('工作区版本')).toBeTruthy()
  await waitFor(() => expect(api.getWorkspaceRevisions).toHaveBeenCalledWith('env-ai', expect.anything()))
})

it('shows a download before stopping an AI workspace without object storage', async () => {
  aiMocks.listAIEnvironments.mockResolvedValue([{ ...record, state: 'ready', failure_reason: undefined, archive_status: 'none' }])
  const api = workspaceApi()
  const warning = '停用或到期后工作区 PVC 将被释放，请提前下载。'
  vi.mocked(api.getWorkspaceRevisions).mockResolvedValue({
    items: [],
    enabled: false,
    archive_status: 'none',
    export_available: true,
    warning,
  })
  renderList(api)
  fireEvent.click(await screen.findByRole('button', { name: 'ai-demo 更多操作' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: '停用' }))
  const dialog = await screen.findByRole('dialog')
  expect(await within(dialog).findByText(warning)).toBeTruthy()
  const link = within(dialog).getByRole('link', { name: '导出工作区' })
  expect(link.getAttribute('href')).toBe('/api/v1/agentenv/v1/environments/env-ai/workspace/export.tar.gz')
  expect(link.getAttribute('download')).toBe('workspace.tar.gz')
  expect(aiMocks.stopAIEnvironment).not.toHaveBeenCalled()
})

it('closes a failed stop confirmation after reporting the error and exposes the retained workspace', async () => {
  const ready = { ...record, state: 'ready', failure_reason: undefined, archive_status: 'clean' }
  aiMocks.listAIEnvironments.mockResolvedValueOnce([ready]).mockResolvedValue([record])
  let failStop!: (error: Error) => void
  const pending = new Promise<never>((_, reject) => {
    failStop = reject
  })
  aiMocks.stopAIEnvironment.mockReturnValueOnce(pending)
  const api = workspaceApi()
  vi.mocked(api.getWorkspaceRevisions).mockResolvedValue({ ...listing, archive_status: 'clean' })
  renderList(api)
  fireEvent.click(await screen.findByRole('button', { name: 'ai-demo 更多操作' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: '停用' }))
  const dialog = await screen.findByRole('dialog')
  fireEvent.click(within(dialog).getByRole('button', { name: '确认停用' }))
  await waitFor(() => expect(aiMocks.stopAIEnvironment).toHaveBeenCalledTimes(1))
  expect(screen.getByRole('dialog')).toBe(dialog)
  failStop(new Error('归档服务暂不可用'))
  await screen.findByText('归档服务暂不可用')
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(await screen.findByRole('link', { name: '急救下载' })).toBeTruthy()
  expect(screen.getByRole('button', { name: '重试归档' })).toBeTruthy()
  expect(aiMocks.retryAIEnvironment).not.toHaveBeenCalled()
  expect(aiMocks.deleteAIEnvironment).not.toHaveBeenCalled()
})

it('retries a failed archive from the row through stop and preserves the restart action for a stopped record', async () => {
  const stopped = { ...record, state: 'stopped', environment_id: undefined, archive_status: 'archived' }
  aiMocks.listAIEnvironments.mockResolvedValueOnce([record]).mockResolvedValue([stopped])
  aiMocks.stopAIEnvironment.mockResolvedValue(stopped)
  const api = workspaceApi()
  renderList(api)
  fireEvent.click(await screen.findByRole('button', { name: '重试归档' }))
  const dialog = await screen.findByRole('dialog')
  expect(await within(dialog).findByRole('link', { name: '急救下载' })).toBeTruthy()
  expect(aiMocks.stopAIEnvironment).not.toHaveBeenCalled()
  fireEvent.click(within(dialog).getByRole('button', { name: '确认停用' }))
  await screen.findByRole('button', { name: '重新启动' })
  expect(aiMocks.stopAIEnvironment).toHaveBeenCalledWith('ai-1')
  expect(aiMocks.retryAIEnvironment).not.toHaveBeenCalled()
})
