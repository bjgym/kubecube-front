import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AgentEnvApi } from '../domain/api'
import type { AgentEnvContext } from '../domain/context'
import { IDE_PRESET_MAX_BYTES, type IdePreset } from '../domain/ide-presets'
import { IdePresetsPanel } from './IdePresetsPanel'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const scope = { cluster: 'member-1', namespace: 'space-a', tenant: 'tenant-a', project: 'project-a' }
const oldDigest = 'a'.repeat(64)
const newDigest = 'b'.repeat(64)
const existing: IdePreset = { language: 'go', arch: 'amd64', version: '1.0.0', sha256: oldDigest, size: 123 }

function renderPanel() {
  const api = new AgentEnvApi('/api/v1/agentenv')
  const context: AgentEnvContext = { api, scope, platformAdmin: true }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <IdePresetsPanel context={context} />
    </QueryClientProvider>,
  )
}

function selectFile(file: File) {
  fireEvent.change(screen.getByLabelText('选择离线预设包文件'), { target: { files: [file] } })
}

describe('IdePresetsPanel', () => {
  it('lists versions, architectures and digests and refreshes on demand', async () => {
    const javaPreset: IdePreset = { language: 'java', arch: 'arm64', version: '2.0.0', sha256: newDigest, size: 2048 }
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json({ items: [existing] }))
      .mockResolvedValueOnce(Response.json({ items: [existing, javaPreset] }))
    renderPanel()

    expect(await screen.findByText('1.0.0')).toBeTruthy()
    const table = screen.getByRole('table')
    expect(within(table).getByText('go')).toBeTruthy()
    expect(within(table).getByText('amd64')).toBeTruthy()
    expect(within(table).getByText(oldDigest)).toBeTruthy()
    expect(within(table).getByText('123 B')).toBeTruthy()
    expect(screen.getByText(/每个语言与架构仅保留一个版本/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /刷\s*新/ }))
    await screen.findByText('2.0.0')
    expect(within(screen.getByRole('table')).getByText('java')).toBeTruthy()
    expect(within(screen.getByRole('table')).getByText('arm64')).toBeTruthy()
    expect(fetchSpy).toHaveBeenCalledTimes(2)
    expect(fetchSpy.mock.calls[0][0]).toBe('/api/v1/agentenv/v1/tool-source/ide-presets')
  })

  it('requires confirmation before replacing the same language and architecture', async () => {
    const updated: IdePreset = { ...existing, version: '1.1.0', sha256: newDigest, size: 456 }
    let listCalls = 0
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      if (init?.method === 'PUT') return Response.json(updated)
      listCalls += 1
      return Response.json({ items: listCalls === 1 ? [existing] : [updated] })
    })
    renderPanel()
    await screen.findByText('1.0.0')

    const file = new File(['go-tar'], 'go-amd64.tar.gz', { type: 'application/gzip' })
    selectFile(file)
    fireEvent.change(screen.getByLabelText('SHA-256 摘要'), { target: { value: newDigest } })
    fireEvent.click(screen.getByRole('button', { name: '导入预设包' }))

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/已有版本 1\.0\.0/)).toBeTruthy()
    expect(within(dialog).getByText(`现有摘要：${oldDigest}`)).toBeTruthy()
    expect(within(dialog).getByText(`待导入摘要：${newDigest}`)).toBeTruthy()
    expect(fetchSpy.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false)

    fireEvent.click(within(dialog).getByRole('button', { name: '确认替换并导入' }))
    await screen.findByText('1.1.0')
    const put = fetchSpy.mock.calls.find(([, init]) => init?.method === 'PUT')
    expect(put?.[0]).toBe('/api/v1/agentenv/v1/tool-source/ide-presets/go/amd64.tar.gz')
    expect(put?.[1]).toEqual(
      expect.objectContaining({
        method: 'PUT',
        credentials: 'same-origin',
        body: file,
        headers: expect.objectContaining({
          'Content-Type': 'application/octet-stream',
          'X-AgentEnv-SHA256': newDigest,
        }),
      }),
    )
    expect(listCalls).toBe(2)
    expect(await screen.findByText(`已导入 go / amd64 预设包 1.1.0`)).toBeTruthy()
  })

  it('imports a new language without replacement confirmation', async () => {
    const created: IdePreset = { language: 'python', arch: 'amd64', version: '3.12.0', sha256: newDigest, size: 300 }
    let listCalls = 0
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      if (init?.method === 'PUT') return Response.json(created)
      listCalls += 1
      return Response.json({ items: listCalls === 1 ? [existing] : [existing, created] })
    })
    renderPanel()
    await screen.findByText('1.0.0')

    fireEvent.mouseDown(screen.getByLabelText('语言'))
    fireEvent.click(await screen.findByText('python'))
    selectFile(new File(['python-tar'], 'python-amd64.tar.gz'))
    fireEvent.change(screen.getByLabelText('SHA-256 摘要'), { target: { value: newDigest } })
    fireEvent.click(screen.getByRole('button', { name: '导入预设包' }))

    await waitFor(() => expect(fetchSpy.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(true))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(fetchSpy.mock.calls.find(([, init]) => init?.method === 'PUT')?.[0]).toBe(
      '/api/v1/agentenv/v1/tool-source/ide-presets/python/amd64.tar.gz',
    )
  })

  it('shows field, size and backend errors and keeps the request unfired until valid', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      if (init?.method === 'PUT') return Response.json({ code: 'BAD_DIGEST', error: 'server rejected digest' }, { status: 400 })
      return Response.json({ items: [] })
    })
    renderPanel()
    await screen.findByText('暂无离线 IDE 预设包')

    selectFile(new File(['go-tar'], 'go-amd64.tar.gz'))
    fireEvent.change(screen.getByLabelText('SHA-256 摘要'), { target: { value: 'A'.repeat(64) } })
    fireEvent.click(screen.getByRole('button', { name: '导入预设包' }))
    expect(await screen.findByText('请输入 64 位小写十六进制 SHA-256 摘要')).toBeTruthy()
    expect(fetchSpy.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false)

    const huge = new File(['x'], 'huge.tar.gz')
    Object.defineProperty(huge, 'size', { value: IDE_PRESET_MAX_BYTES + 1 })
    selectFile(huge)
    expect(await screen.findByText('离线预设包不能超过 512 MiB')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('SHA-256 摘要'), { target: { value: newDigest } })
    fireEvent.click(screen.getByRole('button', { name: '导入预设包' }))
    expect(fetchSpy.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false)

    selectFile(new File(['go-tar'], 'go-amd64.tar.gz'))
    fireEvent.click(screen.getByRole('button', { name: '导入预设包' }))
    expect(await screen.findByText('server rejected digest')).toBeTruthy()
    expect(fetchSpy.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(1)
  })

  it('reports list failures and retries through the refresh action', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json({ code: 'UNAVAILABLE', error: 'preset store offline' }, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ items: [existing] }))
    renderPanel()

    expect(await screen.findByText('离线预设包读取失败')).toBeTruthy()
    expect(screen.getByText('preset store offline')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /重\s*试/ }))
    expect(await screen.findByText('1.0.0')).toBeTruthy()
    expect(fetchSpy).toHaveBeenCalledTimes(2)
  })
})
