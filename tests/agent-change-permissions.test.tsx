import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentApi } from '@/api/agent'
import { ChangeRequestsView } from '@/plugins/agent/views/ChangeRequestsView'
import { PermissionsView } from '@/plugins/agent/views/PermissionsView'
import type { AgentScope } from '@/plugins/agent/AgentConsole'
import type { AgentChangeRequest, AgentChangeRequestPhase, AgentPermission, AgentReceipt, ResourceGroup } from '@/types/agent'

vi.mock('@/plugins/agent/use-access', () => ({
  useAgentAccess: vi.fn(() => ({ data: true, isFetching: false, refetch: vi.fn() })),
}))

function queryClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
}

function withClient(client: QueryClient, node: ReactNode) {
  return <QueryClientProvider client={client}>{node}</QueryClientProvider>
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function receipt(phase: string): AgentReceipt {
  return { requestId: 'change-1', kind: 'ChangeRequest', phase, nextAction: 'done' }
}

function change(name: string, phase: AgentChangeRequestPhase, requiredApprovers = 1): AgentChangeRequest {
  return {
    metadata: { name, namespace: 'team-a', uid: `uid-${name}` },
    spec: {
      groupRef: { name: 'shop-group', uid: 'group-uid', cluster: 'member-1', namespace: 'team-a' },
      sessionRef: { name: 'session-1', namespace: 'team-a', uid: 'session-uid' },
      summary: '调整商城配置',
      changeSet: { namespace: 'sandbox-1', configMapRef: 'change-set-1', digest: 'sha256:0123456789abcdef' },
    },
    status: { phase, requiredApprovers, approvals: [] },
  }
}

function changeApi(items: AgentChangeRequest[], overrides: Partial<AgentApi> = {}) {
  return {
    listChangeRequests: vi.fn().mockResolvedValue({ items, total: items.length }),
    approveChangeRequest: vi.fn().mockResolvedValue(receipt('Pending')),
    rejectChangeRequest: vi.fn().mockResolvedValue(receipt('Rejected')),
    landChangeRequest: vi.fn().mockResolvedValue(receipt('Applied')),
    cancelChangeRequest: vi.fn().mockResolvedValue(receipt('Cancelled')),
    ...overrides,
  } as AgentApi
}

function action(name: string) {
  const element = document.querySelector(`[data-test="${name}"]`)
  if (!element) throw new Error(`Missing action ${name}`)
  return element as HTMLButtonElement
}

function selectRoot(name: string) {
  const element = document.querySelector(`[data-test="${name}"]`)
  if (!element) throw new Error(`Missing select ${name}`)
  return element.closest('.ant-select') || element
}

async function choose(name: string, optionText: string) {
  const selector = selectRoot(name).querySelector('.ant-select-content') || selectRoot(name)
  fireEvent.mouseDown(selector)
  await waitFor(() => expect(selectRoot(name).className).toContain('ant-select-open'))
  let option: Element | undefined
  await waitFor(() => {
    option = Array.from(document.querySelectorAll('.ant-select-item-option')).find(
      (entry) =>
        entry.textContent?.includes(optionText) && !entry.closest('.ant-select-dropdown')?.classList.contains('ant-select-dropdown-hidden'),
    )
    expect(option).toBeTruthy()
  })
  fireEvent.click(option!)
}

const scopeA: AgentScope = {
  cluster: 'cluster-a',
  namespace: 'ns-a',
  allNamespaces: false,
  clusters: [
    { value: 'cluster-a', label: 'cluster-a' },
    { value: 'cluster-old', label: 'cluster-old' },
  ],
  namespaces: ['ns-a', 'stale-ns'],
}

const scopeB: AgentScope = {
  cluster: 'cluster-b',
  namespace: 'ns-b',
  allNamespaces: false,
  clusters: [
    { value: 'cluster-b', label: 'cluster-b' },
    { value: 'cluster-old', label: 'cluster-old' },
  ],
  namespaces: ['ns-b'],
}

function group(name: string, namespace: string, cluster: string): ResourceGroup {
  return {
    metadata: { name, namespace, uid: `uid-${name}` },
    spec: { cluster, displayName: `${name} display` },
    status: { groupUID: `uid-${name}` },
  }
}

function permission(name: string, namespace: string, cluster: string): AgentPermission {
  return {
    metadata: { name, namespace, uid: `uid-${namespace}-${name}` },
    spec: {
      cluster,
      namespaces: [namespace],
      tools: ['get_resource'],
      effect: 'Allow',
      source: 'Manual',
    },
    status: { phase: 'Active' },
  }
}

function permissionApi(overrides: Partial<AgentApi> = {}) {
  return {
    listAgentPermissions: vi.fn().mockResolvedValue({ items: [], total: 0 }),
    listResourceGroups: vi.fn((namespace?: string) =>
      Promise.resolve({
        items: [group(namespace === 'ns-b' ? 'group-b' : 'group-a', namespace || '', namespace === 'ns-b' ? 'cluster-b' : 'cluster-a')],
        total: 1,
      }),
    ),
    createAgentPermission: vi.fn().mockResolvedValue({}),
    ...overrides,
  } as AgentApi
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('change request decisions', () => {
  it('confirms the exact change before recording an approval', async () => {
    const api = changeApi([change('change-pending', 'Pending')])
    render(withClient(queryClient(), <ChangeRequestsView api={api} />))

    expect(await screen.findByText('change-pending')).toBeTruthy()
    fireEvent.click(action('approve-change-pending'))
    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toContain('审批通过变更单 change-pending')
    expect(dialog.textContent).toContain('不会应用资源')
    expect(dialog.textContent).toContain('shop-group')
    expect(api.approveChangeRequest).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('button', { name: '确认审批' }))
    await waitFor(() => expect(api.approveChangeRequest).toHaveBeenCalledWith('team-a', 'change-pending'))
  })

  it('confirms external landing without promising a production write and prevents duplicate submissions', async () => {
    const pending = deferred<AgentReceipt>()
    const landChangeRequest = vi.fn(() => pending.promise)
    const api = changeApi([change('change-accepted', 'Accepted')], { landChangeRequest })
    const client = queryClient()
    render(withClient(client, <ChangeRequestsView api={api} />))

    expect(await screen.findByText('change-accepted')).toBeTruthy()
    fireEvent.click(action('land-change-accepted'))
    const title = await screen.findByText('确认变更单 change-accepted 已在外部通道落地？')
    const confirmation = title.closest('.ant-popover') as HTMLElement
    expect(confirmation.textContent).toContain('只把变更单记录为 Applied')
    expect(confirmation.textContent).toContain('不会应用资源或写入生产集群')
    expect(confirmation.textContent).toContain('member-1')
    expect(confirmation.textContent).toContain('shop-group')
    expect(confirmation.textContent).toContain('sha256:0123456789abcdef')

    const confirmLanding = within(confirmation).getByRole('button', { name: '确认已落地' })
    fireEvent.click(confirmLanding)
    fireEvent.click(confirmLanding)
    await waitFor(() => expect(action('land-change-accepted').disabled).toBe(true))
    expect(landChangeRequest).toHaveBeenCalledTimes(1)
    expect(landChangeRequest).toHaveBeenCalledWith('team-a', 'change-accepted')

    await act(async () => pending.resolve(receipt('Applied')))
  })

  it('requires and sends a rejection reason, names the object and disables repeat confirmation', async () => {
    const pending = deferred<AgentReceipt>()
    const rejectChangeRequest = vi.fn(() => pending.promise)
    const api = changeApi([change('change-pending', 'Pending')], { rejectChangeRequest })
    const client = queryClient()
    render(withClient(client, <ChangeRequestsView api={api} />))

    expect(await screen.findByText('change-pending')).toBeTruthy()
    fireEvent.click(action('reject-change-pending'))
    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toContain('驳回变更单 change-pending')
    expect(dialog.textContent).toContain('member-1')
    expect(dialog.textContent).toContain('shop-group')
    expect(dialog.textContent).toContain('sha256:0123456789abcdef')
    const confirm = within(dialog).getByRole('button', { name: '确认驳回' }) as HTMLButtonElement
    expect(confirm.disabled).toBe(true)

    fireEvent.change(within(dialog).getByLabelText('驳回理由'), { target: { value: '  证据已过期，请重新验证  ' } })
    await waitFor(() => expect(confirm.disabled).toBe(false))
    fireEvent.click(confirm)
    await waitFor(() => expect(confirm.disabled).toBe(true))
    fireEvent.click(confirm)
    expect(rejectChangeRequest).toHaveBeenCalledTimes(1)
    expect(rejectChangeRequest).toHaveBeenCalledWith('team-a', 'change-pending', '证据已过期，请重新验证')

    await act(async () => pending.resolve(receipt('Rejected')))
  })

  it('shows reject and cancel only while pending, confirms cancellation and preserves a zero approval requirement', async () => {
    const cancelChangeRequest = vi.fn().mockResolvedValue(receipt('Cancelled'))
    const api = changeApi(
      [change('change-pending', 'Pending', 0), change('change-accepted', 'Accepted'), change('change-rejected', 'Rejected')],
      { cancelChangeRequest },
    )
    const client = queryClient()
    render(withClient(client, <ChangeRequestsView api={api} />))

    expect(await screen.findByText('change-pending')).toBeTruthy()
    expect(screen.getByText('0 / 0')).toBeTruthy()
    expect(document.body.textContent).not.toContain('需双人在 prod 环境')
    expect(document.querySelector('[data-test="reject-change-pending"]')).toBeTruthy()
    expect(document.querySelector('[data-test="cancel-change-pending"]')).toBeTruthy()
    expect(document.querySelector('[data-test="land-change-pending"]')).toBeNull()
    expect(document.querySelector('[data-test="approve-change-accepted"]')).toBeNull()
    expect(document.querySelector('[data-test="reject-change-accepted"]')).toBeNull()
    expect(document.querySelector('[data-test="cancel-change-accepted"]')).toBeNull()
    expect(document.querySelector('[data-test="land-change-accepted"]')).toBeTruthy()
    expect(document.querySelector('[data-test="reject-change-rejected"]')).toBeNull()
    expect(document.querySelector('[data-test="cancel-change-rejected"]')).toBeNull()
    expect(document.querySelector('[data-test="land-change-rejected"]')).toBeNull()

    fireEvent.click(action('cancel-change-pending'))
    const title = await screen.findByText('取消变更单 change-pending？')
    const confirmation = title.closest('.ant-popover') as HTMLElement
    expect(confirmation.textContent).toContain('Cancelled')
    expect(confirmation.textContent).toContain('change-pending')
    fireEvent.click(within(confirmation).getByRole('button', { name: '确认取消' }))
    await waitFor(() => expect(cancelChangeRequest).toHaveBeenCalledWith('team-a', 'change-pending'))
  })
})

describe('permission scope and drafts', () => {
  it('passes the namespace to the list API and keys each scope query separately', async () => {
    const api = permissionApi()
    const client = queryClient()
    const page = (scope: AgentScope) => withClient(client, <PermissionsView api={api} scope={scope} />)
    const rendered = render(page(scopeA))

    await waitFor(() => expect(api.listAgentPermissions).toHaveBeenCalledWith('ns-a'))
    expect(client.getQueryState(['agent', 'permissions', 'ns-a'])).toBeDefined()
    rendered.rerender(page(scopeB))
    await waitFor(() => expect(api.listAgentPermissions).toHaveBeenCalledWith('ns-b'))
    expect(client.getQueryState(['agent', 'permissions', 'ns-b'])).toBeDefined()
  })

  it('aggregates authorizations across every space and disables creation until one is selected', async () => {
    const api = permissionApi({
      listAgentPermissions: vi.fn((namespace?: string) =>
        Promise.resolve({
          items: namespace ? [permission(`perm-${namespace}`, namespace, 'cluster-a')] : [],
          total: namespace ? 1 : 0,
        }),
      ),
    })
    const allScope: AgentScope = {
      ...scopeA,
      namespace: '',
      allNamespaces: true,
      namespaces: ['ns-a', 'ns-b'],
    }
    render(withClient(queryClient(), <PermissionsView api={api} scope={allScope} />))

    expect(await screen.findByText('perm-ns-a')).toBeTruthy()
    expect(await screen.findByText('perm-ns-b')).toBeTruthy()
    expect(api.listAgentPermissions).toHaveBeenCalledWith('ns-a')
    expect(api.listAgentPermissions).toHaveBeenCalledWith('ns-b')
    expect((screen.getByRole('button', { name: '新建授权' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText('集群 / 命名空间')).toBeTruthy()
    expect(document.body.textContent).toContain('当前显示当前范围全部空间的授权')
  })

  it('resets every draft field on scope changes and reopening, then submits only the new scope', async () => {
    const api = permissionApi()
    const client = queryClient()
    const page = (scope: AgentScope) => withClient(client, <PermissionsView api={api} scope={scope} />)
    const rendered = render(page(scopeA))
    fireEvent.click(action('create-permission'))
    await screen.findByRole('dialog')

    fireEvent.change(screen.getByPlaceholderText('如 perm-shop-readonly'), { target: { value: 'perm-old' } })
    await choose('permission-group', 'group-a')
    await choose('permission-cluster', 'cluster-old')
    fireEvent.change(screen.getByPlaceholderText('如 online-shop, shop-staging'), { target: { value: 'stale-ns' } })
    fireEvent.change(screen.getByPlaceholderText('如 apps/v1/Deployment, v1/ConfigMap'), { target: { value: 'Secret' } })
    await choose('permission-effect', '拒绝：')
    await choose('permission-ttl', '2 小时')
    fireEvent.change(screen.getByPlaceholderText('如 app=shop-web'), { target: { value: 'app=old' } })
    fireEvent.change(screen.getByPlaceholderText('如 get_resource, get_events'), { target: { value: 'get_logs' } })

    rendered.rerender(page(scopeB))
    await waitFor(() => expect((screen.getByPlaceholderText('如 online-shop, shop-staging') as HTMLInputElement).value).toBe('ns-b'))
    expect((screen.getByPlaceholderText('如 perm-shop-readonly') as HTMLInputElement).value).toBe('')
    expect((screen.getByPlaceholderText('如 apps/v1/Deployment, v1/ConfigMap') as HTMLInputElement).value).toBe('')
    expect((screen.getByPlaceholderText('如 app=shop-web') as HTMLTextAreaElement).value).toBe('')
    expect((screen.getByPlaceholderText('如 get_resource, get_events') as HTMLInputElement).value).toBe('get_resource, get_events')
    expect(selectRoot('permission-cluster').textContent).toContain('cluster-b')
    expect(selectRoot('permission-group').textContent).toContain('选择资源组')
    expect(selectRoot('permission-group').textContent).not.toContain('group-a')
    expect(selectRoot('permission-effect').textContent).toContain('允许：')
    expect(selectRoot('permission-ttl').textContent).toContain('不限制')

    fireEvent.change(screen.getByPlaceholderText('如 perm-shop-readonly'), { target: { value: 'perm-new' } })
    await choose('permission-group', 'group-b')
    const dialog = screen.getByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: /创\s*建/ }))
    await waitFor(() => expect(api.createAgentPermission).toHaveBeenCalledTimes(1))
    const input = vi.mocked(api.createAgentPermission).mock.calls[0]![0]
    expect(input).toMatchObject({
      namespace: 'ns-b',
      name: 'perm-new',
      cluster: 'cluster-b',
      group: { name: 'group-b', uid: 'uid-group-b', cluster: 'cluster-b', namespace: 'ns-b' },
      namespaces: ['ns-b'],
      tools: ['get_resource', 'get_events'],
      effect: 'Allow',
      matchLabels: {},
    })
    expect(input).not.toHaveProperty('kinds')
    expect(input).not.toHaveProperty('ttl')
    expect(screen.queryByText('创建拒绝规则')).toBeNull()

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    fireEvent.click(action('create-permission'))
    const reopened = await screen.findByRole('dialog')
    expect((within(reopened).getByPlaceholderText('如 perm-shop-readonly') as HTMLInputElement).value).toBe('')
    expect((within(reopened).getByPlaceholderText('如 online-shop, shop-staging') as HTMLInputElement).value).toBe('ns-b')
    expect(selectRoot('permission-group').textContent).toContain('选择资源组')
  })
})
