import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TaskArtifacts } from './TaskArtifacts'
import { AgentEnvApi, ApiError } from '../domain/api'
import type { E2ERun, TaskArtifact } from '../domain/types'
import { RunsView } from '../views/RunsView'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const scope = { cluster: 'vm', namespace: 'sandbox', tenant: 'tenant', project: 'project' }
const run: E2ERun = {
  env_id: 'env-one',
  id: 'run-one',
  status: 'passed',
  trigger_user: 'user',
  mode: 'e2e',
  cli_name: 'codex',
  prompt_or_command: '',
  log_summary: '',
  created_at: '2026-01-01T00:00:00Z',
  artifacts: [
    { name: 'local.txt', size: 1 },
    { name: 'report.png', size: 3 },
    { name: 'expired.png', size: 1 },
  ],
}
const artifact: TaskArtifact = {
  artifact_id: 'art-one',
  run_id: run.id,
  env_id: run.env_id,
  state: 'delivered',
  kind: 'deliverable',
  filename: 'report.png',
  size_bytes: 3,
  sha256: 'a'.repeat(64),
  content_type: 'image/png',
  created_by: 'user',
  created_at: run.created_at,
  expires_at: '2099-01-01T00:00:00Z',
}
const expired: TaskArtifact = { ...artifact, artifact_id: 'art-two', state: 'expired', filename: 'expired.png' }

function renderPanel(api: AgentEnvApi, deleted = false, currentUser = run.trigger_user, selected = run) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const context = { api, scope, currentUser }
  return render(
    <QueryClientProvider client={client}>
      {deleted ? (
        <RunsView context={context} selectedEnvId={run.env_id} onSelectEnvironment={vi.fn()} />
      ) : (
        <TaskArtifacts context={context} envId={selected.env_id} run={selected} />
      )}
    </QueryClientProvider>,
  )
}

describe('AgentEnv task artifact delivery', () => {
  it('sends the original 6 MiB file with a verified SHA-256 and same-origin archive URLs', async () => {
    const api = new AgentEnvApi('/api/v1/agentenv/')
    const file = new File([new Uint8Array(6 * 1024 * 1024).fill(88)], '对账 #1.csv', { type: 'text/csv' })
    const sha256 = '5ebd71a8172a73728aab79df41890d0062eaefb2f092ad87c322e37ec17f3c87'
    const reply = { ...artifact, filename: file.name, size_bytes: file.size, kind: 'input_attachment', sha256 }
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json(reply, { status: 201 }))
      .mockResolvedValueOnce(Response.json({ ...reply, sha256: '0'.repeat(64) }))
      .mockResolvedValueOnce(Response.json({ items: [reply], total: 1 }))
    await expect(api.uploadTaskArtifact(run.env_id, run.id, 'input_attachment', file)).resolves.toEqual(reply)
    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/v1/agentenv/v1/environments/env-one/artifacts:upload?run_id=run-one&filename=%E5%AF%B9%E8%B4%A6+%231.csv&kind=input_attachment',
      expect.objectContaining({
        method: 'POST',
        credentials: 'same-origin',
        body: file,
        headers: expect.objectContaining({ 'Content-Type': 'text/csv', 'X-Artifact-SHA256': sha256 }),
      }),
    )
    expect(fetchSpy.mock.calls[0][1]?.body).toBe(file)
    await expect(api.uploadTaskArtifact(run.env_id, run.id, 'input_attachment', file)).rejects.toThrow('回执')
    await api.listTaskArtifacts('env-1', 'id +1')
    expect(fetchSpy.mock.calls[2][0]).toBe('/api/v1/agentenv/v1/environments/env-1/artifacts?run_id=id+%2B1')
    expect(api.taskArtifactUrl('id+1')).toBe('/api/v1/agentenv/v1/artifacts/id%2B1/download')
  })

  it('distinguishes local and archived files and never falls back for expired or revoked artifacts', async () => {
    const api = new AgentEnvApi('/api/v1/agentenv')
    const list = vi
      .spyOn(api, 'listTaskArtifacts')
      .mockResolvedValueOnce({ items: [artifact, expired], total: 2 })
      .mockRejectedValueOnce(new ApiError(403, 'DENIED', 'denied'))
    renderPanel(api)
    await screen.findByText('已过期')
    expect(list).toHaveBeenCalledWith(run.env_id, run.id, expect.objectContaining({ signal: expect.anything() }))
    expect(screen.getByText('仅本地')).toBeTruthy()
    expect(screen.getByRole('link', { name: '下载产物' }).getAttribute('href')).toContain('/runs/run-one/artifacts/local.txt')
    expect(screen.getByRole('link', { name: '下载归档' }).getAttribute('href')).toContain('/artifacts/art-one/download')
    expect(screen.queryAllByRole('img', { name: /\.png$/ })).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: '刷新归档' }))
    await screen.findByText('当前账号无权访问这项归档')
    expect(screen.queryAllByRole('link')).toHaveLength(0)
  })

  it('preserves authorized Run links without auto-fetching files when storage is unavailable', async () => {
    const api = new AgentEnvApi('/api/v1/agentenv')
    vi.spyOn(api, 'listTaskArtifacts').mockRejectedValue(new ApiError(503, 'ARCHIVE_UNAVAILABLE', 'unavailable'))
    renderPanel(api)
    await screen.findByText('归档列表加载失败')
    expect(screen.getAllByRole('link', { name: '下载产物' })).toHaveLength(3)
    expect(screen.queryByText('仅本地')).toBeNull()
    expect(screen.queryAllByRole('img', { name: /\.png$/ })).toHaveLength(0)
  })

  it('only allows the Run initiator to upload', async () => {
    const api = new AgentEnvApi('/api/v1/agentenv')
    vi.spyOn(api, 'listTaskArtifacts').mockResolvedValue({ items: [artifact], total: 1 })
    renderPanel(api, false, 'other-user')
    await screen.findByText('已交付')
    expect(screen.queryByLabelText('选择归档文件')).toBeNull()
  })

  it('binds verification downloads to the exact evidence receipt and forbids manual or local replacements', async () => {
    const api = new AgentEnvApi('/api/v1/agentenv')
    const report = { ...artifact, kind: 'e2e_evidence' as const }
    const receipts = [
      report,
      { ...report, artifact_id: 'mismatch', filename: 'trace.zip', sha256: 'f'.repeat(64) },
      { ...report, artifact_id: 'expired', filename: 'before.png', state: 'expired' as const },
      { ...report, artifact_id: 'unrelated', filename: 'after.png' },
    ]
    vi.spyOn(api, 'listTaskArtifacts')
      .mockResolvedValueOnce({ items: receipts, total: receipts.length })
      .mockRejectedValueOnce(new ApiError(503, 'ARCHIVE_UNAVAILABLE', 'unavailable'))
    const evidence = { pod: 'code-pod', session_id: 'qa-session', name: report.filename, size: report.size_bytes, sha256: report.sha256 }
    renderPanel(api, false, run.trigger_user, {
      ...run,
      mode: 'verify_readonly_source',
      status: 'unarchived',
      artifacts: [
        { ...evidence, artifact_id: report.artifact_id },
        { ...evidence, artifact_id: 'mismatch', name: 'trace.zip' },
        { ...evidence, artifact_id: 'expired', name: 'before.png' },
        { ...evidence, artifact_id: 'different', name: 'after.png' },
        { ...evidence, name: 'missing.png' },
      ],
    })
    await screen.findByText('证据已归档')
    for (const status of ['回执不一致', '已过期', '归档不可用', '未归档']) expect(screen.getByText(status)).toBeTruthy()
    expect(screen.queryByLabelText('选择归档文件')).toBeNull()
    expect(screen.getAllByRole('link')).toHaveLength(1)
    expect(screen.getByRole('link').getAttribute('href')).toContain('/artifacts/art-one/download')
    expect(screen.queryAllByRole('img', { name: /\.png$/ })).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: '刷新归档' }))
    await screen.findByText('归档列表加载失败')
    expect(screen.queryAllByRole('link')).toHaveLength(0)
  })

  it('keeps the selected file on failure and checks the archive list again after an explicit retry', async () => {
    const api = new AgentEnvApi('/api/v1/agentenv')
    const file = new File(['abc'], artifact.filename)
    const list = vi
      .spyOn(api, 'listTaskArtifacts')
      .mockResolvedValueOnce({ items: [], total: 0 })
      .mockResolvedValue({ items: [artifact], total: 1 })
    let rejectUpload!: (reason: Error) => void
    const upload = vi
      .spyOn(api, 'uploadTaskArtifact')
      .mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            rejectUpload = reject
          }),
      )
      .mockResolvedValueOnce(artifact)
    renderPanel(api)
    await screen.findAllByText('仅本地')
    fireEvent.change(screen.getByLabelText('选择归档文件'), { target: { files: [file] } })
    fireEvent.click(screen.getByRole('button', { name: '上传归档' }))
    await screen.findByText('归档中')
    rejectUpload(new ApiError(503, 'UNAVAILABLE', 'unavailable'))
    await screen.findByText('归档失败')
    expect(upload).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: '重试上传' }))
    await screen.findByRole('link', { name: '下载归档' })
    expect(upload).toHaveBeenCalledTimes(2)
    for (const call of upload.mock.calls) expect(call.slice(0, 4)).toEqual([run.env_id, run.id, 'deliverable', file])
    expect(list).toHaveBeenCalledTimes(2)
    expect(screen.queryByText('归档失败')).toBeNull()
  })

  it('lists authorized archives of a deleted environment without requesting live runs or enabling uploads', async () => {
    const api = new AgentEnvApi('/api/v1/agentenv')
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      if (String(url).endsWith('/environments/env-one/artifacts')) return Response.json({ items: [artifact, expired], total: 2 })
      return Response.json({ items: [{ id: run.env_id, name: 'retired', status: 'deleted' }], total: 1 })
    })
    renderPanel(api, true)
    await screen.findByText('环境归档')
    await waitFor(() => expect(screen.getAllByRole('link')).toHaveLength(1))
    expect(fetchSpy.mock.calls.map(([url]) => url)).toEqual([
      expect.stringContaining('include_deleted=true'),
      '/api/v1/agentenv/v1/environments/env-one/artifacts',
    ])
    expect(screen.queryByLabelText('选择归档文件')).toBeNull()
    expect(screen.getByRole('button', { name: '下发 E2E 任务' }).hasAttribute('disabled')).toBe(true)
  })
})
