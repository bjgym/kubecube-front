import { afterEach, expect, it, vi } from 'vitest'
import { deleteAIEnvironment, listAIEnvironments, retryAIEnvironment, stopAIEnvironment } from '@/api/agent-environment'
import { http } from '@/api/http'
import { AgentEnvApi } from './api'
import { supportsWorkspaceRevisions, workspaceActionError, workspaceExportUrl, workspaceMutationBlockedReason } from './workspace'
import type { WorkspaceRevisionList } from './types'

afterEach(() => vi.restoreAllMocks())

it('uses the existing API base for revision, restore and export requests', async () => {
  const api = new AgentEnvApi('/api/v1/agentenv/')
  const signal = new AbortController().signal
  const listing: WorkspaceRevisionList = {
    items: [
      {
        workspace_id: 'ws-1',
        revision_id: 'rev-1',
        trigger_kind: 'manual',
        sha256: 'a'.repeat(64),
        size_bytes: 42,
        created_at: '2026-12-30T00:00:00Z',
      },
    ],
    enabled: true,
    archive_status: 'clean',
    export_available: true,
  }
  const revision = listing.items[0]!
  const fetch = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(Response.json(listing))
    .mockResolvedValueOnce(Response.json(revision, { status: 201 }))
    .mockResolvedValueOnce(Response.json({ revision_id: 'rev-1', backup: { ...revision, trigger_kind: 'pre_reset' } }))

  await expect(api.getWorkspaceRevisions('env/1', { signal })).resolves.toEqual(listing)
  await expect(api.createWorkspaceRevision('env/1')).resolves.toEqual(revision)
  await expect(api.restoreWorkspace('env/1', 'rev-1')).resolves.toMatchObject({ revision_id: 'rev-1' })

  expect(fetch).toHaveBeenNthCalledWith(
    1,
    '/api/v1/agentenv/v1/environments/env%2F1/workspace/revisions',
    expect.objectContaining({ method: 'GET', credentials: 'same-origin', signal }),
  )
  expect(fetch).toHaveBeenNthCalledWith(
    2,
    '/api/v1/agentenv/v1/environments/env%2F1/workspace/revisions',
    expect.objectContaining({ method: 'POST', credentials: 'same-origin' }),
  )
  expect(fetch).toHaveBeenNthCalledWith(
    3,
    '/api/v1/agentenv/v1/environments/env%2F1/workspace/restore',
    expect.objectContaining({
      method: 'POST',
      credentials: 'same-origin',
      body: JSON.stringify({ revision_id: 'rev-1' }),
    }),
  )
  expect(api.workspaceExportUrl('env/1')).toBe('/api/v1/agentenv/v1/environments/env%2F1/workspace/export.tar.gz')
  expect(workspaceExportUrl({ base: '/api/v1/agentenv' } as AgentEnvApi, 'env/1')).toBe(
    '/api/v1/agentenv/v1/environments/env%2F1/workspace/export.tar.gz',
  )
  expect(supportsWorkspaceRevisions(api)).toBe(true)
  expect(supportsWorkspaceRevisions({} as AgentEnvApi)).toBe(false)
})

it('maps archive states and mutation blockers without inventing success', () => {
  const listing: WorkspaceRevisionList = {
    items: [],
    enabled: false,
    archive_status: 'none',
    export_available: true,
  }
  expect(workspaceMutationBlockedReason(listing, true)).toContain('未启用工作区归档')
  expect(workspaceMutationBlockedReason({ ...listing, enabled: true, archive_status: 'archiving' }, true)).toContain('正在归档')
  expect(workspaceMutationBlockedReason({ ...listing, enabled: true, archive_status: 'archive_failed' }, true)).toContain('归档失败')
  expect(workspaceMutationBlockedReason({ ...listing, enabled: true, archive_status: 'archived' }, true)).toContain('已归档')
  expect(workspaceMutationBlockedReason({ ...listing, enabled: true, archive_status: 'clean' }, false)).toContain('环境运行中')
  expect(workspaceMutationBlockedReason({ ...listing, enabled: true, archive_status: 'clean' }, true)).toBe('')
  expect(workspaceActionError(new Error('plain failure'))).toBe('plain failure')
})

it('allows synchronous AI workspace archiving to outlast the default API timeout only on release paths', async () => {
  const request = vi.spyOn(http, 'request').mockResolvedValue({ data: {} })
  await stopAIEnvironment('ai-1')
  await retryAIEnvironment('ai-1')
  await deleteAIEnvironment('ai-1')
  await listAIEnvironments({ cluster: 'member-1', namespace: 'test' })
  expect(request.mock.calls.map(([config]) => config.timeout)).toEqual([3600000, 3600000, 3600000, undefined])
})
