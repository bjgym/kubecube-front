import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { AgentEnvApi } from '../domain/api'
import type { AgentEnvContext } from '../domain/context'
import type { WorkspaceRevision, WorkspaceRevisionList } from '../domain/types'
import { WorkspacePanel } from './WorkspacePanel'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const scope = { cluster: 'member-1', namespace: 'space-a', tenant: 'tenant-a', project: 'project-a' }
const revision: WorkspaceRevision = {
  workspace_id: 'ws-1',
  revision_id: 'rev-old',
  trigger_kind: 'manual',
  sha256: 'a'.repeat(64),
  size_bytes: 2048,
  created_at: '2026-12-30T10:00:00Z',
}
const enabledListing: WorkspaceRevisionList = {
  items: [revision],
  enabled: true,
  archive_status: 'clean',
  export_available: true,
}

function mountPanel(
  api: Partial<AgentEnvApi>,
  props: Partial<{ envId: string; running: boolean; onRetryArchive: () => Promise<boolean> }> = {},
) {
  const full = {
    base: '/api/v1/agentenv',
    getWorkspaceRevisions: vi.fn().mockResolvedValue(enabledListing),
    createWorkspaceRevision: vi.fn(),
    restoreWorkspace: vi.fn(),
    ...api,
  } as unknown as AgentEnvApi
  const context: AgentEnvContext = { api: full, scope }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const view = render(
    <QueryClientProvider client={client}>
      <WorkspacePanel
        context={context}
        envId={props.envId ?? 'env-1'}
        name="demo"
        running={props.running ?? true}
        onRetryArchive={props.onRetryArchive}
      />
    </QueryClientProvider>,
  )
  return { view, api: full, context, client }
}

it('loads restore points, creates one and only restores after confirmation', async () => {
  let listing = enabledListing
  const created: WorkspaceRevision = { ...revision, revision_id: 'rev-new', created_at: '2026-12-30T11:00:00Z' }
  const createWorkspaceRevision = vi.fn(async () => {
    listing = { ...listing, items: [created, ...listing.items] }
    return created
  })
  const restoreWorkspace = vi.fn(async (_envId: string, revisionId: string) => ({
    revision_id: revisionId,
    backup: { ...revision, revision_id: 'rev-backup', trigger_kind: 'pre_reset' },
  }))
  const getWorkspaceRevisions = vi.fn(async () => listing)
  mountPanel({ getWorkspaceRevisions, createWorkspaceRevision, restoreWorkspace })

  await screen.findByText('rev-old')
  expect(screen.getByText('归档状态')).toBeTruthy()
  expect(screen.getAllByText('已就绪').length).toBeGreaterThan(0)
  expect(screen.getByText(/最多保留最近 5 个恢复点/)).toBeTruthy()
  expect(screen.getByText('手动保存')).toBeTruthy()
  expect(createWorkspaceRevision).not.toHaveBeenCalled()
  expect(restoreWorkspace).not.toHaveBeenCalled()

  fireEvent.click(screen.getByRole('button', { name: '创建恢复点' }))
  await waitFor(() => expect(createWorkspaceRevision).toHaveBeenCalledWith('env-1'))
  await screen.findByText('rev-new')

  const row = screen.getByText('rev-old').closest('tr')!
  fireEvent.click(within(row).getByRole('button', { name: '原地恢复' }))
  expect((await screen.findAllByText(/原地恢复工作区到 rev-old/)).length).toBeGreaterThan(0)
  expect(screen.getByText(/恢复前会自动创建前置保护点并停止云端 IDE/)).toBeTruthy()
  expect(restoreWorkspace).not.toHaveBeenCalled()
  const dialog = screen.getAllByRole('dialog').at(-1)!
  fireEvent.click(within(dialog).getByRole('button', { name: '确认原地恢复' }))
  await waitFor(() => expect(restoreWorkspace).toHaveBeenCalledWith('env-1', 'rev-old'))
})

it('shows the no-S3 warning and export link while disabling create and restore actions', async () => {
  const listing: WorkspaceRevisionList = {
    items: [revision],
    enabled: false,
    archive_status: 'none',
    export_available: true,
    warning: '当前集群未启用对象存储归档，停用后工作区 PVC 将被释放，请提前下载。',
  }
  const createWorkspaceRevision = vi.fn()
  const restoreWorkspace = vi.fn()
  mountPanel({
    getWorkspaceRevisions: vi.fn().mockResolvedValue(listing),
    createWorkspaceRevision,
    restoreWorkspace,
  })

  await screen.findByText(listing.warning!)
  const link = screen.getByRole('link', { name: '导出工作区' })
  expect(link.getAttribute('href')).toBe('/api/v1/agentenv/v1/environments/env-1/workspace/export.tar.gz')
  expect(link.getAttribute('download')).toBe('workspace.tar.gz')
  expect((screen.getByRole('button', { name: '创建恢复点' }) as HTMLButtonElement).disabled).toBe(true)
  expect((screen.getByRole('button', { name: '原地恢复' }) as HTMLButtonElement).disabled).toBe(true)
  expect(createWorkspaceRevision).not.toHaveBeenCalled()
  expect(restoreWorkspace).not.toHaveBeenCalled()
})

it('shows the archive-failed rescue window and confirms a manual retry before calling the parent', async () => {
  const hold = '2030-01-01T00:00:00Z'
  const listing: WorkspaceRevisionList = {
    items: [],
    enabled: true,
    archive_status: 'archive_failed',
    archive_hold_until: hold,
    export_available: true,
  }
  const onRetryArchive = vi.fn().mockResolvedValue(true)
  const createWorkspaceRevision = vi.fn()
  const restoreWorkspace = vi.fn()
  mountPanel({ getWorkspaceRevisions: vi.fn().mockResolvedValue(listing), createWorkspaceRevision, restoreWorkspace }, { onRetryArchive })

  await screen.findByText('归档失败，原工作区卷已保留')
  expect(screen.getByText(/2 小时急救窗口/)).toBeTruthy()
  const emergency = screen.getByRole('link', { name: '急救下载' })
  expect(emergency.getAttribute('href')).toBe('/api/v1/agentenv/v1/environments/env-1/workspace/export.tar.gz')
  expect(onRetryArchive).not.toHaveBeenCalled()
  expect(createWorkspaceRevision).not.toHaveBeenCalled()
  expect(restoreWorkspace).not.toHaveBeenCalled()

  fireEvent.click(screen.getByRole('button', { name: /重\s*试/ }))
  expect((await screen.findAllByText('重试归档并释放环境 demo？')).length).toBeGreaterThan(0)
  expect(onRetryArchive).not.toHaveBeenCalled()
  const dialog = screen.getByRole('dialog')
  fireEvent.click(within(dialog).getByRole('button', { name: /重\s*试/ }))
  await waitFor(() => expect(onRetryArchive).toHaveBeenCalledTimes(1))
})

it('keeps data visible on load failure, retries, and switches environments cleanly', async () => {
  const getWorkspaceRevisions = vi
    .fn()
    .mockRejectedValueOnce(new Error('read failed'))
    .mockImplementation(async (envId: string) => ({
      ...enabledListing,
      items: [{ ...revision, revision_id: `rev-${envId}` }],
    }))
  const { view, context, client } = mountPanel({ getWorkspaceRevisions })
  await screen.findByText('工作区恢复点读取失败')
  expect((screen.getByRole('button', { name: '创建恢复点' }) as HTMLButtonElement).disabled).toBe(true)
  expect(screen.getByText('read failed')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: /重\s*试/ }))
  await screen.findByText('rev-env-1')
  fireEvent.click(screen.getByRole('button', { name: '原地恢复' }))
  await screen.findByText(/原地恢复工作区到 rev-env-1/)

  view.rerender(
    <QueryClientProvider client={client}>
      <WorkspacePanel context={context} envId="env-2" name="second" />
    </QueryClientProvider>,
  )
  await screen.findByText('rev-env-2')
  expect(screen.queryByText('rev-env-1')).toBeNull()
  expect(screen.queryByText(/原地恢复工作区到 rev-env-1/)).toBeNull()
})

it('keeps stale rows visible without accepting writes while loading or after a failed refresh', async () => {
  const getWorkspaceRevisions = vi.fn().mockResolvedValueOnce(enabledListing).mockRejectedValueOnce(new Error('offline'))
  mountPanel({ getWorkspaceRevisions })
  expect((screen.getByRole('button', { name: '创建恢复点' }) as HTMLButtonElement).disabled).toBe(true)
  await screen.findByText('rev-old')
  fireEvent.click(screen.getByRole('button', { name: /刷\s*新/ }))
  await screen.findByText('offline')
  expect(screen.getByText('rev-old')).toBeTruthy()
  expect((screen.getByRole('button', { name: '原地恢复' }) as HTMLButtonElement).disabled).toBe(true)
  expect((screen.getByRole('button', { name: '创建恢复点' }) as HTMLButtonElement).disabled).toBe(true)
})

it('blocks competing changes and reloads the protection point and IDE state on restore failure', async () => {
  const backup = { ...revision, revision_id: 'rev-protection', trigger_kind: 'pre_reset' }
  const getWorkspaceRevisions = vi
    .fn()
    .mockResolvedValueOnce(enabledListing)
    .mockResolvedValue({ ...enabledListing, items: [backup] })
  let fail!: (error: Error) => void
  const restoreWorkspace = vi.fn(
    () =>
      new Promise<never>((_, reject) => {
        fail = reject
      }),
  )
  const { client } = mountPanel({ getWorkspaceRevisions, restoreWorkspace })
  const ideKey = ['agentenv', 'ide', 'env-1']
  client.setQueryData(ideKey, { status: 'running' })
  await screen.findByText('rev-old')
  fireEvent.click(screen.getByRole('button', { name: '原地恢复' }))
  fireEvent.click(await screen.findByRole('button', { name: '确认原地恢复' }))
  await waitFor(() => expect(restoreWorkspace).toHaveBeenCalledWith('env-1', 'rev-old'))
  await waitFor(() => expect((screen.getByRole('button', { name: '创建恢复点' }) as HTMLButtonElement).disabled).toBe(true))
  fail(new Error('restore interrupted'))
  await screen.findByText('rev-protection')
  expect(screen.getByText('恢复前保护点')).toBeTruthy()
  expect(screen.getByText('工作区操作失败')).toBeTruthy()
  expect(screen.queryByText('rev-old')).toBeNull()
  expect(client.getQueryState(ideKey)?.isInvalidated).toBe(true)
})

it('does not promise PVC deletion for a workspace without a server warning', async () => {
  mountPanel({ getWorkspaceRevisions: vi.fn().mockResolvedValue({ ...enabledListing, enabled: false, warning: '' }) })
  await screen.findByText('rev-old')
  expect(screen.queryByText(/PVC 将被释放/)).toBeNull()
  expect(screen.getByRole('link', { name: '导出工作区' })).toBeTruthy()
})
