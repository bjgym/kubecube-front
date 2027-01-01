import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentEnvApi } from '../domain/api'
import type { AgentEnvContext } from '../domain/context'
import type { EnvironmentIDE, WorkspaceCacheCleanupResult, WorkspaceUsage } from '../domain/types'
import { CloudIDEControl } from './CloudIDEControl'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const scope = { cluster: 'member-1', namespace: 'space-a', tenant: 'tenant-a', project: 'project-a' }
const baseIDE: EnvironmentIDE = {
  provider: 'vscode',
  status: 'stopped',
  resource_profile: 'standard',
  available_profiles: [
    { name: 'light', label: '轻量 (1C / 1.5Gi)' },
    { name: 'standard', label: '标准 (2C / 3Gi)' },
    { name: 'enhanced', label: '增强 (3C / 4Gi)' },
  ],
  idle_timeout_minutes: 60,
  proxy_path: '/api/v1/agentenv/v1/environments/env-1/ide/vscode/proxy/',
  same_origin_allowed: true,
  supported_providers: ['vscode'],
  workspace_layout: 'managed_v1',
  workspace_persisted: true,
  qa_locked: false,
  workspace_busy: false,
}

const usage: WorkspaceUsage = {
  total_bytes: 10 * 1024 ** 3,
  used_bytes: 3 * 1024 ** 3,
  available_bytes: 7 * 1024 ** 3,
  workspace_bytes: 500 * 1024 ** 2,
  mise_bytes: 800 * 1024 ** 2,
  vscode_bytes: 200 * 1024 ** 2,
  cleanable_bytes: 300 * 1024 ** 2,
  caches: [
    { key: 'pip', label: 'pip 缓存', path: '/home/agent/.cache/pip', size_bytes: 200 * 1024 ** 2, in_use: false },
    { key: 'npm', label: 'npm 缓存', path: '/home/agent/.npm/_cacache', size_bytes: 100 * 1024 ** 2, in_use: true },
  ],
}

function mount(apiOverrides: Partial<AgentEnvApi> = {}) {
  const getEnvironmentIDE = vi.fn().mockResolvedValue(baseIDE)
  const getWorkspaceUsage = vi.fn().mockResolvedValue(usage)
  const cleanupWorkspaceCache = vi.fn().mockResolvedValue({
    freed_bytes: 2048,
    cleaned_keys: ['pip'],
    skipped_keys: ['npm'],
    usage,
  } satisfies WorkspaceCacheCleanupResult)
  const startEnvironmentIDE = vi.fn().mockResolvedValue({ ...baseIDE, status: 'running', resource_profile: 'light' })
  const stopEnvironmentIDE = vi.fn().mockResolvedValue({ ...baseIDE, status: 'stopped' })
  const api = {
    getEnvironmentIDE,
    getWorkspaceUsage,
    cleanupWorkspaceCache,
    startEnvironmentIDE,
    stopEnvironmentIDE,
    ...apiOverrides,
  } as unknown as AgentEnvApi
  const context: AgentEnvContext = { api, scope }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const view = render(
    <QueryClientProvider client={client}>
      <CloudIDEControl context={context} envId="env-1" name="demo" />
    </QueryClientProvider>,
  )
  return { view, api, context, client, getEnvironmentIDE, getWorkspaceUsage, cleanupWorkspaceCache, startEnvironmentIDE }
}

async function openPopover() {
  const trigger = screen.getByRole('button', { name: '云端 IDE' })
  await waitFor(() => expect(trigger.hasAttribute('disabled')).toBe(false))
  fireEvent.click(trigger)
  await screen.findByText('资源规格')
}

async function chooseProfile(label: string, current: string) {
  const select = screen.getByTestId('agentenv-cloud-ide-profile-env-1')
  const combobox = within(select).queryByRole('combobox') ?? select.querySelector('[role="combobox"]') ?? select
  fireEvent.mouseDown(combobox)
  const options = await screen.findAllByText(label)
  const option = options.find((node) => node.closest('.ant-select-item-option')) ?? options[options.length - 1]
  fireEvent.click(option)
  expect(current).toBeTruthy()
}

describe('CloudIDEControl profiles, diagnostics and storage', () => {
  it('selects a profile before start and switches profiles only after confirmation', async () => {
    const fixture = mount()
    await openPopover()
    await chooseProfile('轻量 (1C / 1.5Gi)', 'standard')
    fireEvent.click(screen.getByRole('button', { name: '启动 VS Code' }))
    await waitFor(() => expect(fixture.startEnvironmentIDE).toHaveBeenCalledWith('env-1', 'light'))

    cleanup()
    vi.restoreAllMocks()
    const running = mount({ getEnvironmentIDE: vi.fn().mockResolvedValue({ ...baseIDE, status: 'running' }) })
    await openPopover()
    await chooseProfile('增强 (3C / 4Gi)', 'standard')
    expect(await screen.findByText('切换规格仅重建云端 IDE 容器，Runtime 与工作区文件、扩展保持无损')).toBeTruthy()
    expect(running.startEnvironmentIDE).not.toHaveBeenCalled()
    const dialog = screen.getAllByRole('dialog').at(-1)!
    fireEvent.click(within(dialog).getByRole('button', { name: '确认切换' }))
    await waitFor(() => expect(running.startEnvironmentIDE).toHaveBeenCalledWith('env-1', 'enhanced'))
  })

  it('shows scheduling diagnostics as a warning alert', async () => {
    mount({
      getEnvironmentIDE: vi.fn().mockResolvedValue({
        ...baseIDE,
        status: 'starting',
        scheduling_diagnostic: '同节点可分配资源不足（insufficient cpu），Runtime 保持运行不受影响，可切换轻量档或释放节点资源后重试',
      }),
    })
    await openPopover()
    expect(await screen.findByText(/同节点可分配资源不足/)).toBeTruthy()
  })

  it('shows workspace storage sections and confirms cache cleanup', async () => {
    const fixture = mount()
    await openPopover()
    await screen.findByText('源码 workspace')
    expect(screen.getByText('工具链 mise')).toBeTruthy()
    expect(screen.getByText('IDE 配置与扩展 vscode')).toBeTruthy()
    expect(screen.getByText('可清理包缓存')).toBeTruthy()
    expect(fixture.getWorkspaceUsage).toHaveBeenCalledWith('env-1', expect.objectContaining({ signal: expect.anything() }))
    fireEvent.click(screen.getByRole('button', { name: '清理包缓存' }))
    expect((await screen.findAllByText('清理可清理的包缓存？')).length).toBeGreaterThan(0)
    expect(fixture.cleanupWorkspaceCache).not.toHaveBeenCalled()
    const dialog = screen.getAllByRole('dialog').at(-1)!
    fireEvent.click(within(dialog).getByRole('button', { name: '确认清理' }))
    await waitFor(() => expect(fixture.cleanupWorkspaceCache).toHaveBeenCalledWith('env-1', []))
    expect(await screen.findByText(/已释放/)).toBeTruthy()
    expect(await screen.findByText(/以下缓存正在使用，已跳过：npm/)).toBeTruthy()
  })
  it('uses disabledReason without requesting the IDE endpoint and shows the reason tooltip', async () => {
    const getEnvironmentIDE = vi.fn()
    const api = { getEnvironmentIDE } as unknown as AgentEnvApi
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <CloudIDEControl
          context={{ api, scope }}
          envId="env-stopped"
          name="stopped"
          disabledReason="环境已停用，请先点击「重新启动」后打开云端 IDE。"
        />
      </QueryClientProvider>,
    )
    const trigger = screen.getByTestId('agentenv-cloud-ide-env-stopped')
    const button = within(trigger).getByRole('button', { name: '云端 IDE' })
    expect(button.hasAttribute('disabled')).toBe(true)
    expect(getEnvironmentIDE).not.toHaveBeenCalled()
    fireEvent.mouseEnter(trigger)
    expect(await screen.findByText('环境已停用，请先点击「重新启动」后打开云端 IDE。')).toBeTruthy()
  })
})
