import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentApi } from '@/api/agent'
import { GroupDefaultScope } from '@/plugins/agent/views/GroupDefaultScope'
import { SessionPermissionsDialog } from '@/plugins/agent/views/SessionPermissions'
import type { AgentPermission, AgentSession, ResourceGroup } from '@/types/agent'

vi.mock('@/plugins/agent/use-access', () => ({
  useAgentAccess: vi.fn(() => ({ data: true, isFetching: false, refetch: vi.fn() })),
}))

const group: ResourceGroup = {
  metadata: { name: 'shop-web', namespace: 'online-shop', uid: 'group-uid' },
  spec: { cluster: 'production-shanghai' },
  status: { groupUID: 'group-uid' },
}

const session: AgentSession = {
  metadata: { name: 'sess-a', namespace: 'online-shop', uid: 'session-a-uid' },
  spec: {
    owner: { user: 'admin' },
    groupRef: { name: 'shop-web', uid: 'group-uid', cluster: 'production-shanghai', namespace: 'online-shop' },
    mode: 'sandbox',
  },
}

function permission(name: string, overrides: Partial<AgentPermission['spec']> = {}, patch: Partial<AgentPermission> = {}): AgentPermission {
  return {
    metadata: { name, namespace: 'online-shop', uid: `uid-${name}` },
    spec: { cluster: 'production-shanghai', effect: 'Allow', source: 'Manual', ...overrides },
    status: { phase: 'Active' },
    ...patch,
  }
}

function baseline(annotations: Record<string, string> = {}): AgentPermission {
  return permission(
    'baseline-shop-web',
    { source: 'Baseline', groupRef: session.spec.groupRef },
    {
      metadata: { name: 'baseline-shop-web', namespace: 'online-shop', uid: 'baseline-uid', annotations },
      status: { phase: 'Active' },
    },
  )
}

function withClient(node: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return <QueryClientProvider client={client}>{node}</QueryClientProvider>
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('group default read scope', () => {
  it('pauses and restores the baseline from the group page', async () => {
    let items = [baseline()]
    const api = {
      listAgentPermissions: vi.fn(() => Promise.resolve({ items: [...items], total: items.length })),
      revokeAgentPermission: vi.fn(() => {
        items = [baseline({ 'kubecube.io/agent-baseline-paused': 'true' })]
        return Promise.resolve(items[0])
      }),
      restoreAgentPermission: vi.fn(() => {
        items = [baseline()]
        return Promise.resolve(items[0])
      }),
    } as unknown as AgentApi

    render(withClient(<GroupDefaultScope api={api} group={group} />))

    expect(await screen.findByText('已启用')).toBeTruthy()
    fireEvent.click(document.querySelector('[data-test="pause-group-default"]')!)
    const pauseConfirm = (await screen.findByText('暂停组默认读取？')).closest('.ant-popover') as HTMLElement
    fireEvent.click(within(pauseConfirm).getByRole('button', { name: /暂\s*停/ }))
    await waitFor(() => expect(api.revokeAgentPermission).toHaveBeenCalledWith('online-shop', 'baseline-shop-web'))
    expect(await screen.findByText('已暂停')).toBeTruthy()

    fireEvent.click(document.querySelector('[data-test="restore-group-default"]')!)
    const restoreConfirm = (await screen.findByText('恢复组默认读取？')).closest('.ant-popover') as HTMLElement
    fireEvent.click(within(restoreConfirm).getByRole('button', { name: /恢\s*复/ }))
    await waitFor(() => expect(api.restoreAgentPermission).toHaveBeenCalledWith('online-shop', 'baseline-shop-web'))
    expect(await screen.findByText('已启用')).toBeTruthy()
  })
})

describe('session extra authorizations', () => {
  it('shows only this session grants and creates a manual grant bound to it', async () => {
    const api = {
      listAgentPermissions: vi.fn().mockResolvedValue({
        items: [
          baseline(),
          permission('perm-a', { sessionRef: { name: 'sess-a', namespace: 'online-shop', uid: 'session-a-uid' } }),
          permission('perm-b', { sessionRef: { name: 'sess-b', namespace: 'online-shop', uid: 'session-b-uid' } }),
        ],
        total: 3,
      }),
      createAgentPermission: vi.fn().mockResolvedValue({}),
    } as unknown as AgentApi

    render(
      withClient(<SessionPermissionsDialog api={api} group={group} cluster="production-shanghai" session={session} onClose={() => {}} />),
    )

    expect(await screen.findByText('perm-a')).toBeTruthy()
    expect(screen.queryByText('perm-b')).toBeNull()
    expect(screen.queryByText('baseline-shop-web')).toBeNull()

    fireEvent.click(document.querySelector('[data-test="create-session-permission"]')!)
    const nameInput = await screen.findByPlaceholderText('如 perm-shop-readonly')
    fireEvent.change(nameInput, { target: { value: 'perm-new' } })
    const addDialog = (await screen.findByText('追加授权 · sess-a')).closest('.ant-modal') as HTMLElement
    fireEvent.click(within(addDialog).getByRole('button', { name: /创\s*建/ }))

    await waitFor(() => expect(api.createAgentPermission).toHaveBeenCalledTimes(1))
    expect(vi.mocked(api.createAgentPermission).mock.calls[0]![0]).toMatchObject({
      namespace: 'online-shop',
      name: 'perm-new',
      cluster: 'production-shanghai',
      session: { name: 'sess-a', namespace: 'online-shop', uid: 'session-a-uid' },
      scope: 'session',
      namespaces: ['online-shop'],
      operations: ['get', 'list', 'events', 'logs'],
      effect: 'Allow',
      matchLabels: {},
    })
  })
})
