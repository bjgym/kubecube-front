import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { AgentEnvApi } from '../domain/api'
import type { AgentEnvContext } from '../domain/context'
import type { EnvironmentInstance, WorkspaceRevisionList } from '../domain/types'
import { EnvironmentResetDialog } from '../components/EnvironmentResetDialog'
import { EnvironmentsView } from './EnvironmentsView'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

vi.mock('@/api/agent-environment', () => ({ listAIEnvironments: vi.fn().mockResolvedValue([]) }))

const scope = { cluster: 'member-1', namespace: 'space-a', namespaces: ['space-a'], tenant: 'tenant-a', project: 'project-a' }
const environment: EnvironmentInstance = {
  id: 'env-archived',
  name: 'archived-env',
  namespace: 'space-a',
  cluster: 'member-1',
  tenant: 'tenant-a',
  project: 'project-a',
  isolation_mode: 'space_shared',
  owner_user: 'alice',
  status: 'failed',
  runtime_enabled: true,
  workspace_layout: 'managed_v1',
  archive_status: 'archive_failed',
  archive_hold_until: '2030-01-01T00:00:00Z',
  exposed_endpoints: [],
  resource_refs: [],
  expires_at: '2030-01-01T00:00:00Z',
  created_at: '2026-12-30T00:00:00Z',
  updated_at: '2026-12-30T00:00:00Z',
}
const preview = {
  revision: 'preview-1',
  ide_available: false,
  ide_active: false,
  repositories: [{ directory: '.', changes: ' M a.go' }],
  seed_aliases: [],
  browser_enabled: false,
  hooks: [],
  reset_script: '',
}

function withClient(node: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return <QueryClientProvider client={client}>{node}</QueryClientProvider>
}

it('links the reset dialog to workspace archive status, export and restore points', async () => {
  const warning = '当前集群未启用对象存储归档，停用后工作区 PVC 将被释放，请提前下载。'
  const listing: WorkspaceRevisionList = {
    items: [],
    enabled: false,
    archive_status: 'none',
    export_available: true,
    warning,
  }
  const api = {
    base: '/api/v1/agentenv',
    previewReset: vi.fn().mockResolvedValue(preview),
    resetEnvironment: vi.fn(),
    deleteEnvironment: vi.fn(),
    getWorkspaceRevisions: vi.fn().mockResolvedValue(listing),
  } as unknown as AgentEnvApi
  const context: AgentEnvContext = { api, scope }
  const onClose = vi.fn()
  render(
    withClient(
      <EnvironmentResetDialog
        env={{ ...environment, archive_status: 'none', archive_hold_until: undefined }}
        context={context}
        onClose={onClose}
      />,
    ),
  )

  await screen.findByText(warning)
  const exportLink = screen.getByRole('link', { name: '导出工作区' })
  expect(exportLink.getAttribute('href')).toBe('/api/v1/agentenv/v1/environments/env-archived/workspace/export.tar.gz')
  expect(screen.getByText(/不会自动创建或恢复工作区恢复点/)).toBeTruthy()
  fireEvent.click(screen.getByRole('checkbox', { name: /重置 Git 工作区/ }))
  await waitFor(() => expect((screen.getByRole('button', { name: '执行重置' }) as HTMLButtonElement).disabled).toBe(false))
  expect(api.resetEnvironment).not.toHaveBeenCalled()
  expect(api.deleteEnvironment).not.toHaveBeenCalled()

  fireEvent.click(screen.getByRole('button', { name: '工作区恢复点' }))
  expect(await screen.findByText('暂无恢复点')).toBeTruthy()
  expect(api.getWorkspaceRevisions).toHaveBeenCalled()
})

it('blocks reset while the workspace is archive_failed and shows the rescue deadline', async () => {
  const listing: WorkspaceRevisionList = {
    items: [],
    enabled: true,
    archive_status: 'archive_failed',
    archive_hold_until: '2030-01-01T00:00:00Z',
    export_available: true,
  }
  const api = {
    base: '/api/v1/agentenv',
    previewReset: vi.fn().mockResolvedValue(preview),
    resetEnvironment: vi.fn(),
    deleteEnvironment: vi.fn(),
    getWorkspaceRevisions: vi.fn().mockResolvedValue(listing),
  } as unknown as AgentEnvApi
  render(withClient(<EnvironmentResetDialog env={environment} context={{ api, scope }} onClose={vi.fn()} />))

  await screen.findByText(/当前工作区状态为「归档失败」/)
  await screen.findByRole('checkbox', { name: /重置 Git 工作区/ })
  fireEvent.click(screen.getByRole('checkbox', { name: /重置 Git 工作区/ }))
  expect((screen.getByRole('button', { name: '执行重置' }) as HTMLButtonElement).disabled).toBe(true)
  expect(api.resetEnvironment).not.toHaveBeenCalled()
  expect(api.deleteEnvironment).not.toHaveBeenCalled()
})

it('exposes archive-failed rescue actions in the environment list and fetches the shared panel only on demand', async () => {
  const listing: WorkspaceRevisionList = {
    items: [],
    enabled: true,
    archive_status: 'archive_failed',
    archive_hold_until: '2030-01-01T00:00:00Z',
    export_available: true,
  }
  const api = {
    base: '/api/v1/agentenv',
    listEnvironments: vi.fn().mockResolvedValue({ items: [environment], total: 1 }),
    getEnvironmentIDE: vi.fn().mockResolvedValue({
      provider: 'vscode',
      supported_providers: ['vscode'],
      status: 'stopped',
      workspace_layout: 'managed_v1',
      workspace_persisted: true,
      same_origin_allowed: true,
      qa_locked: false,
      workspace_busy: false,
    }),
    getWorkspaceRevisions: vi.fn().mockResolvedValue(listing),
    deleteEnvironment: vi.fn().mockResolvedValue(undefined),
  } as unknown as AgentEnvApi
  const context: AgentEnvContext = { api, scope }
  render(
    withClient(
      <EnvironmentsView
        context={context}
        selectedEnvId=""
        onSelectEnvironment={vi.fn()}
        onOpenCredentials={vi.fn()}
        onOpenRuns={vi.fn()}
      />,
    ),
  )

  await screen.findByText('archived-env')
  expect(screen.getByText('归档失败')).toBeTruthy()
  const emergency = screen.getByRole('link', { name: '急救下载' })
  expect(emergency.getAttribute('href')).toBe('/api/v1/agentenv/v1/environments/env-archived/workspace/export.tar.gz')
  expect(api.getWorkspaceRevisions).not.toHaveBeenCalled()
  expect(api.deleteEnvironment).not.toHaveBeenCalled()

  fireEvent.click(screen.getByRole('button', { name: '工作区版本' }))
  expect(await screen.findByText('归档失败，原工作区卷已保留')).toBeTruthy()
  await waitFor(() => expect(api.getWorkspaceRevisions).toHaveBeenCalledWith('env-archived', expect.anything()))
  expect(api.deleteEnvironment).not.toHaveBeenCalled()

  const row = screen.getByText('archived-env').closest('tr')!
  fireEvent.click(within(row).getByRole('button', { name: '重试' }))
  const dialogs = await screen.findAllByRole('dialog')
  const confirm = dialogs.at(-1)!
  expect((await within(confirm).findAllByText(/重试归档并释放环境 archived-env/)).length).toBeGreaterThan(0)
  expect(api.deleteEnvironment).not.toHaveBeenCalled()
  fireEvent.click(within(confirm).getByRole('button', { name: /重\s*试/ }))
  await waitFor(() => expect(api.deleteEnvironment).toHaveBeenCalledWith('env-archived'))
})

it('offers a backup before releasing a managed environment without object storage', async () => {
  const warning = '停用或到期后工作区 PVC 将被释放，请提前下载。'
  const api = {
    listEnvironments: vi.fn().mockResolvedValue({ items: [{ ...environment, status: 'running', archive_status: 'none' }], total: 1 }),
    getWorkspaceRevisions: vi
      .fn()
      .mockResolvedValue({ items: [], enabled: false, archive_status: 'none', warning, export_available: true }),
    deleteEnvironment: vi.fn(),
  } as unknown as AgentEnvApi
  render(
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
  fireEvent.click(await screen.findByRole('button', { name: 'archived-env 更多操作' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: '销毁' }))
  const dialog = await screen.findByRole('dialog')
  await within(dialog).findByText(warning)
  expect(within(dialog).getByRole('link', { name: '导出工作区' }).getAttribute('download')).toBe('workspace.tar.gz')
  expect(api.deleteEnvironment).not.toHaveBeenCalled()
})

it('checks managed archive state before reset and requires fresh choices after a workspace write', async () => {
  const api = {
    previewReset: vi.fn().mockResolvedValue(preview),
    getWorkspaceRevisions: vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ items: [], enabled: true, archive_status: 'clean', export_available: true }),
    createWorkspaceRevision: vi.fn().mockResolvedValue({ revision_id: 'rev-new' }),
    resetEnvironment: vi.fn(),
  } as unknown as AgentEnvApi
  render(
    withClient(
      <EnvironmentResetDialog
        env={{ ...environment, status: 'running', archive_status: 'clean' }}
        context={{ api, scope }}
        onClose={vi.fn()}
      />,
    ),
  )
  await screen.findByText('工作区状态读取失败')
  const check = await screen.findByRole('checkbox', { name: /重置 Git 工作区/ })
  const reset = screen.getByRole('button', { name: '执行重置' }) as HTMLButtonElement
  fireEvent.click(check)
  expect(reset.disabled).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: /重\s*试/ }))
  await waitFor(() => expect(reset.disabled).toBe(false))
  fireEvent.click(screen.getByRole('button', { name: '工作区恢复点' }))
  await screen.findByText('暂无恢复点')
  fireEvent.click(screen.getByRole('button', { name: '创建恢复点' }))
  await waitFor(() => expect(api.createWorkspaceRevision).toHaveBeenCalledWith(environment.id))
  await waitFor(() => expect(api.previewReset).toHaveBeenCalledTimes(2))
  await waitFor(() => expect((check as HTMLInputElement).checked).toBe(false))
  expect(reset.disabled).toBe(true)
  expect(api.resetEnvironment).not.toHaveBeenCalled()
})
