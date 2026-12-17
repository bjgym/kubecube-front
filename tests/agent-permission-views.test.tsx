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
      listPermissionOptions: vi.fn().mockResolvedValue({
        group: 'shop-web',
        namespace: 'online-shop',
        cluster: 'production-shanghai',
        kinds: [{ apiVersion: 'apps/v1', kind: 'Deployment' }],
        objects: [{ apiVersion: 'apps/v1', kind: 'Deployment', namespace: 'online-shop', name: 'shop-web', uid: 'deployment-shop-web' }],
        labels: [{ key: 'app', value: 'shop-web' }],
        annotations: [],
        count: 1,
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

  it('picks a kind, label, annotation and exact object for a manual grant', async () => {
    const api = {
      listAgentPermissions: vi.fn().mockResolvedValue({ items: [], total: 0 }),
      listPermissionOptions: vi.fn().mockResolvedValue({
        group: 'shop-web',
        namespace: 'online-shop',
        cluster: 'production-shanghai',
        kinds: [{ apiVersion: 'apps/v1', kind: 'Deployment' }],
        objects: [
          {
            apiVersion: 'apps/v1',
            kind: 'Deployment',
            namespace: 'online-shop',
            name: 'shop-web',
            uid: 'deployment-shop-web',
          },
        ],
        labels: [{ key: 'app', value: 'shop-web' }],
        annotations: [{ key: 'owner', value: 'alice' }],
        count: 1,
      }),
      createAgentPermission: vi.fn().mockResolvedValue({}),
    } as unknown as AgentApi

    render(
      withClient(
        <SessionPermissionsDialog
          api={api}
          group={group}
          cluster="production-shanghai"
          scopeNamespaces={['online-shop', 'shop-staging']}
          session={session}
          onClose={() => {}}
        />,
      ),
    )

    fireEvent.click(document.querySelector('[data-test="create-session-permission"]')!)
    const addDialog = (await screen.findByText('追加授权 · sess-a')).closest('.ant-modal') as HTMLElement
    fireEvent.change(within(addDialog).getByPlaceholderText('如 perm-shop-readonly'), { target: { value: 'perm-picked' } })
    fireEvent.click(within(addDialog).getByText('高级范围：对象、类型、标签与排除'))
    await waitFor(() =>
      expect(api.listPermissionOptions).toHaveBeenCalledWith('online-shop', 'shop-web', {
        cluster: 'production-shanghai',
        namespaces: ['online-shop'],
        kinds: [],
      }),
    )

    const pick = async (field: string, label: string) => {
      const select = await waitFor(
        () => {
          const element = document.querySelector(`[data-test="${field}"]`)
          if (!(element instanceof HTMLElement)) throw new Error(`missing ${field}`)
          return element
        },
        { timeout: 5000 },
      )
      fireEvent.mouseDown(select.querySelector('.ant-select-selector') || select)
      const option = await waitFor(
        () => {
          const match = Array.from(document.querySelectorAll('.ant-select-item-option')).find((node) => node.textContent === label)
          if (!(match instanceof HTMLElement)) throw new Error(`missing option ${label}`)
          return match
        },
        { timeout: 5000 },
      )
      fireEvent.click(option)
    }

    await pick('permission-kinds', '无状态应用（Deployment · apps/v1）')
    await pick('permission-labels', 'app=shop-web')
    await pick('permission-annotations', 'owner=alice')
    await pick('permission-objects', 'shop-web（无状态应用 · online-shop）')
    fireEvent.click(within(addDialog).getByRole('button', { name: /创\s*建/ }))

    await waitFor(() => expect(api.createAgentPermission).toHaveBeenCalledTimes(1))
    expect(vi.mocked(api.createAgentPermission).mock.calls[0]![0]).toMatchObject({
      namespace: 'online-shop',
      name: 'perm-picked',
      namespaces: ['online-shop'],
      kinds: ['apps/v1/Deployment'],
      matchLabels: { app: 'shop-web' },
      matchAnnotations: { owner: 'alice' },
      objects: [
        {
          namespace: 'online-shop',
          apiVersion: 'apps/v1',
          kind: 'Deployment',
          name: 'shop-web',
          uid: 'deployment-shop-web',
        },
      ],
    })
  })
})
