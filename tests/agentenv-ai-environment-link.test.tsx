import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentEnvApi } from '@/plugins/agentenv/domain/api'
import type { AgentEnvContext } from '@/plugins/agentenv/domain/context'
import { AIEnvironmentsView } from '@/plugins/agentenv/views/AIEnvironmentsView'
import { agentEnvGroupLinkQuery } from '@/domain/agent-environment'

// The view reads its data through the module-level agent API, so the tests
// replace that module rather than a passed-in object: a deep link has to be
// proved against the call the shipped page actually makes.
const api = vi.hoisted(() => ({
  getResourceGroup: vi.fn(),
  listResourceGroups: vi.fn(),
  listAIEnvironments: vi.fn(),
  listAIEnvironmentTasks: vi.fn(),
}))

vi.mock('@/api/agent', () => ({ agentApi: api }))
vi.mock('@/api/agent-environment', () => ({
  listAIEnvironments: (...args: unknown[]) => api.listAIEnvironments(...args),
  listAIEnvironmentTasks: (...args: unknown[]) => api.listAIEnvironmentTasks(...args),
  stopAIEnvironment: vi.fn(),
  retryAIEnvironment: vi.fn(),
  renewAIEnvironment: vi.fn(),
  deleteAIEnvironment: vi.fn(),
}))

vi.setConfig({ testTimeout: 15_000 })

const link = { cluster: 'pivot-cluster', namespace: 'agentenv-workloads', name: 'ae-ai-verify' }

// The workspace is deliberately a different namespace from the group: a deep
// link must still read exactly the group it names, and it must not touch the
// scope-wide listing.
const scope = { cluster: 'pivot-cluster', namespace: 'agentenv-workloads', tenant: 'tenant-a', project: 'project-a' }

const group = {
  metadata: { name: 'ae-ai-verify', namespace: 'agentenv-workloads', uid: 'uid-real' },
  spec: { cluster: 'pivot-cluster', displayName: '验证用应用' },
  status: { phase: 'Ready', groupUID: 'uid-real' },
}

function record(state: string, overrides: Record<string, unknown> = {}) {
  return {
    group_uid: 'uid-real',
    group_cluster: 'pivot-cluster',
    group_namespace: 'agentenv-workloads',
    group_name: 'ae-ai-verify',
    preset: 'analyze',
    owner_user: 'alice',
    state,
    created_at: '2026-12-23T00:00:00Z',
    updated_at: '2026-12-23T00:00:00Z',
    ...overrides,
  }
}

function withQueryClient(node: Parameters<typeof QueryClientProvider>[0]['children']) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return <QueryClientProvider client={client}>{node}</QueryClientProvider>
}

function context(): AgentEnvContext {
  return { api: {} as AgentEnvApi, scope, platformAdmin: true }
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

/** Resets the module-level stubs for one test. */
function stub(options: { group?: () => Promise<unknown>; environments?: () => Promise<unknown>; listGroups?: () => Promise<unknown> }) {
  api.getResourceGroup.mockReset().mockImplementation(options.group ?? (async () => group))
  api.listResourceGroups.mockReset().mockImplementation(options.listGroups ?? (async () => ({ items: [group], total: 1 })))
  api.listAIEnvironments.mockReset().mockImplementation(options.environments ?? (async () => [{ ...record('ready') }]))
  api.listAIEnvironmentTasks.mockReset().mockResolvedValue([])
}

describe('AI working environment deep link from a resource group', () => {
  it('reads exactly the linked group with the current account and uses the server UID', async () => {
    stub({ group: async () => group })
    render(withQueryClient(<AIEnvironmentsView context={context()} search={`?${agentEnvGroupLinkQuery(link)}`} />))

    expect(await screen.findByText('验证用应用')).toBeTruthy()
    expect(api.getResourceGroup).toHaveBeenCalledTimes(1)
    expect(api.getResourceGroup).toHaveBeenCalledWith(link.namespace, link.name, link.cluster, expect.anything())
    // One group, read with the server's UID: no cross-tenant listing and no
    // second group query.
    expect(api.listResourceGroups).not.toHaveBeenCalled()
    expect(api.listAIEnvironments).toHaveBeenCalledWith('uid-real', expect.anything())
  })

  it('never trusts a UID carried in the URL', async () => {
    stub({ group: async () => group })
    render(
      withQueryClient(
        <AIEnvironmentsView context={context()} search={`?${agentEnvGroupLinkQuery(link)}&uid=forged-uid&group_uid=forged-uid`} />,
      ),
    )
    expect(await screen.findByText('验证用应用')).toBeTruthy()
    expect(api.listAIEnvironments).toHaveBeenCalledTimes(1)
    expect(api.listAIEnvironments).toHaveBeenCalledWith('uid-real', expect.anything())
    expect(api.listAIEnvironments).not.toHaveBeenCalledWith('forged-uid', expect.anything())
  })

  it('states a refusal when the account may not read the linked group and offers the way back', async () => {
    const onOpenGroup = vi.fn()
    stub({
      group: async () => {
        throw new Error('这个应用不存在或你无权查看')
      },
    })
    render(
      withQueryClient(<AIEnvironmentsView context={context()} search={`?${agentEnvGroupLinkQuery(link)}`} onOpenGroup={onOpenGroup} />),
    )

    expect(await screen.findByText('无法打开该应用的 AI 工作环境')).toBeTruthy()
    expect(screen.getByText(/这个应用不存在或你无权查看/)).toBeTruthy()
    // Nothing is listed and no environment is read when the group read fails.
    expect(api.listResourceGroups).not.toHaveBeenCalled()
    expect(api.listAIEnvironments).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /返回应用详情/ }))
    expect(onOpenGroup).toHaveBeenCalledWith(link)
  })

  it('refuses an answer for a different group instead of acting on it', async () => {
    stub({ group: async () => ({ ...group, metadata: { ...group.metadata, namespace: 'other-space', name: 'other-group' } }) })
    render(withQueryClient(<AIEnvironmentsView context={context()} search={`?${agentEnvGroupLinkQuery(link)}`} />))

    expect(await screen.findByText('无法打开该应用的 AI 工作环境')).toBeTruthy()
    expect(screen.getByText(/不一致/)).toBeTruthy()
    expect(api.listAIEnvironments).not.toHaveBeenCalled()
  })

  it('keeps the scope-wide list behaviour when no group is named', async () => {
    stub({ environments: async () => [] })
    render(withQueryClient(<AIEnvironmentsView context={context()} />))

    await waitFor(() => expect(api.listResourceGroups).toHaveBeenCalled())
    expect(api.listResourceGroups).toHaveBeenCalledWith('agentenv-workloads', 'pivot-cluster')
    expect(api.getResourceGroup).not.toHaveBeenCalled()
    expect(await screen.findByText('未创建')).toBeTruthy()
  })

  it('keeps successful namespaces visible and retries only the failing one', async () => {
    stub({ environments: async () => [] })
    api.listResourceGroups.mockRejectedValueOnce(new Error('denied'))
    render(
      withQueryClient(
        <AIEnvironmentsView
          context={{ ...context(), scope: { ...scope, allNamespaces: true, namespaces: ['denied', 'agentenv-workloads'] } }}
        />,
      ),
    )
    expect(await screen.findByText('未创建')).toBeTruthy()
    fireEvent.click(await screen.findByRole('button', { name: '重试此空间' }))
    await waitFor(() => expect(api.listResourceGroups).toHaveBeenCalledTimes(3))
    expect(api.listResourceGroups).toHaveBeenLastCalledWith('denied', 'pivot-cluster')
  })
  it('offers the workbench only for a ready environment, through the same server UID', async () => {
    stub({})
    render(withQueryClient(<AIEnvironmentsView context={context()} search={`?${agentEnvGroupLinkQuery(link)}`} />))

    fireEvent.click(await screen.findByRole('button', { name: /打开 AI 工作台/ }))
    expect(await screen.findByText('AI 工作台')).toBeTruthy()
    expect(api.listAIEnvironmentTasks).toHaveBeenCalledWith('uid-real', expect.anything())
    expect(screen.queryByText('修改配置并验证')).toBeNull()
    const draft = screen.getByPlaceholderText(/看看这个应用/)
    fireEvent.change(draft, { target: { value: '已有内容' } })
    fireEvent.click(screen.getByText('找出最近的报错'))
    expect((await screen.findAllByText('追加到已有提示词？')).length).toBeGreaterThan(0)
    expect((draft as HTMLTextAreaElement).value).toBe('已有内容')
  })
})
