import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentEnvApi } from '../domain/api'
import type { AgentEnvContext } from '../domain/context'
import { RUNTIME_PROCESS_REFRESH_MS } from '../domain/runtime-processes'
import type { EnvironmentIDE, RuntimeProcessLogs, RuntimeProcessList } from '../domain/types'
import { CloudIDEControl } from './CloudIDEControl'
import { RuntimeProcessesModal } from './RuntimeProcessesModal'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

const scope = { cluster: 'member-1', namespace: 'space-a', tenant: 'tenant-a', project: 'project-a' }
const stoppedIDE: EnvironmentIDE = {
  provider: 'vscode',
  status: 'stopped',
  resource_profile: 'standard',
  idle_timeout_minutes: 60,
  proxy_path: '/api/v1/agentenv/v1/environments/env-1/ide/vscode/proxy/',
  same_origin_allowed: true,
  supported_providers: ['vscode'],
  workspace_layout: 'managed_v1',
  workspace_persisted: true,
  qa_locked: false,
  workspace_busy: false,
}

function createApi(
  options: {
    ide?: EnvironmentIDE
    processes?: (envId: string) => Promise<RuntimeProcessList>
    logs?: (envId: string, processId: string) => Promise<RuntimeProcessLogs>
  } = {},
) {
  const getEnvironmentIDE = vi.fn().mockResolvedValue(options.ide ?? stoppedIDE)
  const getEnvironmentProcesses = vi.fn(
    options.processes ??
      (async (envId: string) =>
        envId === 'env-1'
          ? {
              items: [
                { id: 'p1', name: 'agent-runtime', pid: 101, status: 'running' },
                { id: 'p2', name: 'vscode-server', pid: 202, status: 'sleeping' },
              ],
            }
          : { items: [{ id: 'p3', name: 'worker-two', pid: 303, status: 'idle' }] }),
  )
  const getEnvironmentProcessLogs = vi.fn(
    options.logs ??
      (async (envId: string, processId: string) => {
        if (envId === 'env-1' && processId === 'p1') return { id: processId, lines: ['line-one', '<img src=x onerror=alert(1)>'] }
        if (envId === 'env-1' && processId === 'p2') return { id: processId, lines: ['line-two'] }
        return { id: processId, lines: ['env-two-log'] }
      }),
  )
  const api = { getEnvironmentIDE, getEnvironmentProcesses, getEnvironmentProcessLogs } as unknown as AgentEnvApi
  const context: AgentEnvContext = { api, scope }
  return { api, context, getEnvironmentProcesses, getEnvironmentProcessLogs }
}

async function openRuntimeProcesses(context: AgentEnvContext, envId = 'env-1', name = 'demo') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const view = render(
    <QueryClientProvider client={client}>
      <CloudIDEControl context={context} envId={envId} name={name} />
    </QueryClientProvider>,
  )
  const ide = screen.getByRole('button', { name: '云端 IDE' })
  await waitFor(() => expect(ide.hasAttribute('disabled')).toBe(false))
  fireEvent.click(ide)
  const runtime = await screen.findByRole('button', { name: /Runtime 进程/ })
  fireEvent.click(runtime)
  return view
}

describe('Cloud IDE runtime processes', () => {
  it('opens managed processes from a stopped IDE and renders plain-text logs, selection and environment switches', async () => {
    const { context, getEnvironmentProcesses, getEnvironmentProcessLogs } = createApi()
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
    const view = render(
      <QueryClientProvider client={client}>
        <CloudIDEControl context={context} envId="env-1" name="demo" />
      </QueryClientProvider>,
    )
    const ide = screen.getByRole('button', { name: '云端 IDE' })
    await waitFor(() => expect(ide.hasAttribute('disabled')).toBe(false))
    expect(getEnvironmentProcesses).not.toHaveBeenCalled()
    expect(getEnvironmentProcessLogs).not.toHaveBeenCalled()

    fireEvent.click(ide)
    fireEvent.click(await screen.findByRole('button', { name: /Runtime 进程/ }))
    await screen.findByText('agent-runtime')
    expect(screen.getByText('PID 101')).toBeTruthy()
    expect(screen.getByText('running')).toBeTruthy()
    const pre = await screen.findByTestId('runtime-process-logs')
    await waitFor(() => expect(pre.textContent).toContain('line-one'))
    expect(pre.textContent).toContain('<img src=x onerror=alert(1)>')
    expect(pre.querySelector('img')).toBeNull()
    expect(getEnvironmentProcesses).toHaveBeenCalledWith('env-1', expect.objectContaining({ signal: expect.anything() }))
    expect(getEnvironmentProcessLogs).toHaveBeenCalledWith('env-1', 'p1', expect.objectContaining({ signal: expect.anything() }))

    fireEvent.click(screen.getByRole('button', { name: /vscode-server/ }))
    await waitFor(() => expect(screen.getByTestId('runtime-process-logs').textContent).toContain('line-two'))
    expect(screen.getByTestId('runtime-process-logs').textContent).not.toContain('line-one')
    expect(getEnvironmentProcessLogs).toHaveBeenCalledWith('env-1', 'p2', expect.anything())

    view.rerender(
      <QueryClientProvider client={client}>
        <CloudIDEControl context={context} envId="env-2" name="second" />
      </QueryClientProvider>,
    )
    await screen.findByText('worker-two')
    expect(screen.queryByText('agent-runtime')).toBeNull()
    await waitFor(() => expect(screen.getByTestId('runtime-process-logs').textContent).toContain('env-two-log'))
    expect(getEnvironmentProcesses).toHaveBeenCalledWith('env-2', expect.objectContaining({ signal: expect.anything() }))
    expect(getEnvironmentProcessLogs).toHaveBeenCalledWith('env-2', 'p3', expect.objectContaining({ signal: expect.anything() }))

    fireEvent.click(screen.getByRole('button', { name: /关\s*闭/ }))
  })

  it('shows empty states when no managed process or logs exist', async () => {
    const { context, getEnvironmentProcessLogs } = createApi({
      processes: async () => ({ items: [] }),
    })
    await openRuntimeProcesses(context)
    await screen.findByText('暂无托管进程')
    expect(screen.getByText('请选择进程查看最新日志')).toBeTruthy()
    expect(getEnvironmentProcessLogs).not.toHaveBeenCalled()
  })

  it('keeps no-log empty state distinct from failures', async () => {
    const { context } = createApi({
      logs: async (_envId, processId) => ({ id: processId, lines: [] }),
    })
    await openRuntimeProcesses(context)
    await screen.findByText('暂无日志')
    expect(screen.queryByText('日志加载失败')).toBeNull()
  })

  it('reports process loading failures and recovers on retry', async () => {
    const getEnvironmentProcesses = vi
      .fn()
      .mockRejectedValueOnce(new Error('list boom'))
      .mockResolvedValueOnce({ items: [{ id: 'p1', name: 'recovered-process', pid: 404, status: 'running' }] })
    const getEnvironmentProcessLogs = vi.fn().mockResolvedValue({ id: 'p1', lines: ['recovered-log'] })
    const api = {
      getEnvironmentIDE: vi.fn().mockResolvedValue(stoppedIDE),
      getEnvironmentProcesses,
      getEnvironmentProcessLogs,
    } as unknown as AgentEnvApi
    await openRuntimeProcesses({ api, scope })
    await screen.findByText('进程列表加载失败')
    expect(screen.getByText('list boom')).toBeTruthy()
    expect(getEnvironmentProcessLogs).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /重\s*试/ }))
    await screen.findByText('recovered-process')
    await screen.findByText('recovered-log')
    expect(getEnvironmentProcesses).toHaveBeenCalledTimes(2)
    expect(getEnvironmentProcessLogs).toHaveBeenCalledTimes(1)
  })

  it('reports log loading failures and recovers on retry', async () => {
    const getEnvironmentProcesses = vi.fn().mockResolvedValue({ items: [{ id: 'p1', name: 'agent-runtime', pid: 101, status: 'running' }] })
    const getEnvironmentProcessLogs = vi
      .fn()
      .mockRejectedValueOnce(new Error('logs boom'))
      .mockResolvedValueOnce({ id: 'p1', lines: ['recovered-log'] })
    const api = {
      getEnvironmentIDE: vi.fn().mockResolvedValue(stoppedIDE),
      getEnvironmentProcesses,
      getEnvironmentProcessLogs,
    } as unknown as AgentEnvApi
    await openRuntimeProcesses({ api, scope })
    await screen.findByText('日志加载失败')
    expect(screen.getByText('logs boom')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /重\s*试/ }))
    await waitFor(() => expect(screen.getByTestId('runtime-process-logs').textContent).toContain('recovered-log'))
    expect(getEnvironmentProcessLogs).toHaveBeenCalledTimes(2)
  })

  it('polls only while the process panel is open and stops after close and unmount', async () => {
    vi.useFakeTimers()
    const { context, getEnvironmentProcesses, getEnvironmentProcessLogs } = createApi()
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const panel = (open: boolean) => (
      <QueryClientProvider client={client}>
        <RuntimeProcessesModal context={context} envId="env-1" name="demo" open={open} onClose={vi.fn()} />
      </QueryClientProvider>
    )
    const flush = async (ms = 0) => {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ms)
      })
    }

    const view = render(panel(false))
    await flush(RUNTIME_PROCESS_REFRESH_MS * 4)
    expect(getEnvironmentProcesses).not.toHaveBeenCalled()
    expect(getEnvironmentProcessLogs).not.toHaveBeenCalled()

    view.rerender(panel(true))
    await flush()
    expect(getEnvironmentProcesses).toHaveBeenCalledTimes(1)
    expect(getEnvironmentProcessLogs).toHaveBeenCalledTimes(1)
    await flush(RUNTIME_PROCESS_REFRESH_MS)
    expect(getEnvironmentProcesses).toHaveBeenCalledTimes(2)
    expect(getEnvironmentProcessLogs).toHaveBeenCalledTimes(2)

    view.rerender(panel(false))
    await flush()
    const closedProcessCalls = getEnvironmentProcesses.mock.calls.length
    const closedLogCalls = getEnvironmentProcessLogs.mock.calls.length
    await flush(RUNTIME_PROCESS_REFRESH_MS * 5)
    expect(getEnvironmentProcesses).toHaveBeenCalledTimes(closedProcessCalls)
    expect(getEnvironmentProcessLogs).toHaveBeenCalledTimes(closedLogCalls)

    view.rerender(panel(true))
    await flush()
    expect(getEnvironmentProcesses.mock.calls.length).toBeGreaterThan(closedProcessCalls)
    const openProcessCalls = getEnvironmentProcesses.mock.calls.length
    const openLogCalls = getEnvironmentProcessLogs.mock.calls.length
    view.unmount()
    await flush(RUNTIME_PROCESS_REFRESH_MS * 5)
    expect(getEnvironmentProcesses).toHaveBeenCalledTimes(openProcessCalls)
    expect(getEnvironmentProcessLogs).toHaveBeenCalledTimes(openLogCalls)
  })
})
