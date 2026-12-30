import { afterEach, expect, it, vi } from 'vitest'
import { AgentEnvApi } from './api'

afterEach(() => vi.restoreAllMocks())

it('requests managed processes and tailed logs through the existing same-origin API base', async () => {
  const api = new AgentEnvApi('/api/v1/agentenv/')
  const signal = new AbortController().signal
  const processes = {
    items: [{ id: 'p/1', name: 'agent-runtime', pid: 101, status: 'running' }],
  }
  const logs = { id: 'p/1', lines: ['ready', '<b>plain</b>'] }
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json(processes)).mockResolvedValueOnce(Response.json(logs))

  await expect(api.getEnvironmentProcesses('env/1', { signal })).resolves.toEqual(processes)
  await expect(api.getEnvironmentProcessLogs('env/1', 'p/1', { signal })).resolves.toEqual(logs)

  expect(fetch).toHaveBeenNthCalledWith(
    1,
    '/api/v1/agentenv/v1/environments/env%2F1/processes',
    expect.objectContaining({ method: 'GET', credentials: 'same-origin', signal }),
  )
  expect(fetch).toHaveBeenNthCalledWith(
    2,
    '/api/v1/agentenv/v1/environments/env%2F1/processes/p%2F1/logs?tail=200',
    expect.objectContaining({ method: 'GET', credentials: 'same-origin', signal }),
  )
})
