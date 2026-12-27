import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentApi } from '@/api/agent'
import { RequestsView } from '@/plugins/agent/views/RequestsView'
import type { AgentPermissionRequestPhase, AgentPermissionRequestView, AgentPermissionResolved } from '@/types/agent'

const resolved: AgentPermissionResolved = {
  objects: 2,
  namespaces: 1,
  truncated: false,
  kinds: ['Pod'],
  tools: ['get_resource'],
  sample: ['team-a/pod-a'],
}

function makeView({
  reason = '需要只读排查',
  phase = 'Pending',
  requiredApprovers = 1,
  decidable = true,
  access,
}: {
  reason?: string
  phase?: AgentPermissionRequestPhase
  requiredApprovers?: number
  decidable?: boolean
  access?: AgentPermissionRequestView['access']
} = {}): AgentPermissionRequestView {
  return {
    request: {
      metadata: {
        name: 'request-a',
        namespace: 'team-a',
        uid: 'uid-a',
        resourceVersion: '1',
        creationTimestamp: '2026-12-15T00:00:00Z',
      },
      spec: { sessionRef: { name: 'session-a', namespace: 'team-a' }, namespaces: ['team-a'], reason },
      status: { phase, approvals: [], requiredApprovers },
    },
    access: access ?? (decidable ? 'decide' : 'readonly'),
    decidable,
    decisionAction: decidable ? 'approve' : 'none',
    escalated: false,
    tenant: 'tenant-a',
  }
}

function createApi() {
  return {
    listPermissionRequests: vi.fn().mockResolvedValue({ items: [makeView()], total: 1 }),
    resolvePermissionRequest: vi.fn().mockResolvedValue(resolved),
    approvePermissionRequest: vi.fn().mockResolvedValue({ phase: 'Pending', nextAction: 'await' }),
    rejectPermissionRequest: vi.fn().mockResolvedValue({ phase: 'Rejected' }),
  }
}

type MockApi = ReturnType<typeof createApi>

const clients: QueryClient[] = []

function renderRequests(api: MockApi) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, refetchOnWindowFocus: false },
      mutations: { retry: false },
    },
  })
  clients.push(client)
  return render(
    <QueryClientProvider client={client}>
      <RequestsView api={api as unknown as AgentApi} />
    </QueryClientProvider>,
  )
}

function byData(value: string): HTMLElement {
  const element = document.querySelector(`[data-test="${value}"]`)
  if (!(element instanceof HTMLElement)) throw new Error(`Missing element with data-test=${value}`)
  return element
}

function decisionButton(decision: 'approve' | 'reject' | 'escalate' | 'review'): HTMLButtonElement {
  return byData(`confirm-${decision}-request`) as HTMLButtonElement
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

async function flushQueries() {
  await act(async () => {
    if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(0)
    for (let index = 0; index < 5; index += 1) await Promise.resolve()
  })
}

afterEach(() => {
  cleanup()
  clients.splice(0).forEach((client) => client.clear())
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('permission request usability', () => {
  it('shows preview loading and failure, retries, and only then allows one object-specific approval', async () => {
    const api = createApi()
    const firstPreview = deferred<AgentPermissionResolved>()
    const approval = deferred<{ phase: string; nextAction: string }>()
    api.resolvePermissionRequest.mockImplementationOnce(() => firstPreview.promise).mockResolvedValueOnce(resolved)
    api.approvePermissionRequest.mockImplementation(() => approval.promise)
    renderRequests(api)

    expect(await screen.findByText('request-a')).toBeTruthy()
    fireEvent.click(byData('approve-request-request-a'))

    expect(await screen.findByText('正在加载范围预览，请稍候…')).toBeTruthy()
    expect(decisionButton('approve').disabled).toBe(true)
    expect(screen.getByText('确认同意申请 request-a？')).toBeTruthy()
    expect(api.approvePermissionRequest).not.toHaveBeenCalled()

    await act(async () => {
      firstPreview.reject(new Error('预览服务不可用'))
      await Promise.resolve()
    })
    expect(await screen.findByText('范围预览加载失败')).toBeTruthy()
    expect(screen.getByText('无法确认授权范围时不能同意申请，请重试或先驳回。')).toBeTruthy()
    expect(decisionButton('approve').disabled).toBe(true)

    fireEvent.click(byData('retry-request-preview'))
    await waitFor(() => expect(decisionButton('approve').disabled).toBe(false))
    expect(byData('resolved-preview')).toBeTruthy()

    fireEvent.click(decisionButton('approve'))
    await waitFor(() => expect(api.approvePermissionRequest).toHaveBeenCalledWith('team-a', 'request-a'))
    expect(decisionButton('approve').disabled).toBe(true)
    fireEvent.click(decisionButton('approve'))
    expect(api.approvePermissionRequest).toHaveBeenCalledTimes(1)

    await act(async () => {
      approval.resolve({ phase: 'Pending', nextAction: 'await' })
      await Promise.resolve()
    })
  })

  it('only discloses a read request after explicit consent and never fetches a preview while access is missing', async () => {
    const api = createApi()
    const view = makeView()
    view.decisionAction = 'escalate'
    view.request.status = { approvals: [] }
    view.request.spec.target = { objects: [{ namespace: 'team-a', kind: 'Pod', name: 'pod-a' }] }
    api.listPermissionRequests.mockResolvedValue({ items: [view], total: 1 })
    renderRequests(api)

    expect(await screen.findByText('待确认转交')).toBeTruthy()
    expect(document.querySelector('[data-test="approve-request-request-a"]')).toBeNull()
    fireEvent.click(byData('escalate-request-request-a'))
    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toContain('team-a / Pod / pod-a')
    expect(dialog.textContent).toContain('这条申请目前仅你可见')
    expect(api.resolvePermissionRequest).not.toHaveBeenCalled()
    expect(api.approvePermissionRequest).not.toHaveBeenCalled()

    fireEvent.click(decisionButton('escalate'))
    await waitFor(() => expect(api.approvePermissionRequest).toHaveBeenCalledWith('team-a', 'request-a', { escalate: true }))
    expect(api.approvePermissionRequest).toHaveBeenCalledTimes(1)
  })

  it('shows the owner a single pending notice after forwarding, without fetching object details', async () => {
    const api = createApi()
    const view = { ...makeView({ decidable: false }), escalated: true, why: 'the owner requested a review by an administrator' }
    api.listPermissionRequests.mockResolvedValue({ items: [view], total: 1 })
    renderRequests(api)
    await screen.findByText('已转交管理员')
    fireEvent.click(byData('open-permission-request-request-a'))
    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toContain('已向管理员申请')
    expect(dialog.textContent).not.toContain(view.why)
    expect(api.resolvePermissionRequest).not.toHaveBeenCalled()
  })

  it('does not turn an open approval into a disclosure if access changes during refresh', async () => {
    const api = createApi()
    api.listPermissionRequests
      .mockResolvedValueOnce({ items: [makeView()], total: 1 })
      .mockResolvedValue({ items: [{ ...makeView(), decisionAction: 'escalate' }], total: 1 })
    renderRequests(api)
    await screen.findByText('request-a')
    fireEvent.click(byData('approve-request-request-a'))
    await waitFor(() => expect(decisionButton('approve').disabled).toBe(false))
    await act(async () => {
      await clients[0].invalidateQueries({ queryKey: ['agent', 'permission-requests'] })
    })
    await screen.findByText('你缺少部分读取权限')
    expect(document.querySelector('[data-test="confirm-approve-request"]')).toBeNull()
    expect(document.querySelector('[data-test="confirm-escalate-request"]')).toBeNull()
    expect(api.approvePermissionRequest).not.toHaveBeenCalled()
  })

  it('explains the underlying access check to reviewers while keeping rejection available', async () => {
    const api = createApi()
    api.listPermissionRequests.mockResolvedValue({ items: [{ ...makeView(), decisionAction: 'review', escalated: true }], total: 1 })
    api.resolvePermissionRequest.mockRejectedValue(new Error('拒绝访问'))
    renderRequests(api)
    await screen.findByText('request-a')
    fireEvent.click(byData('open-permission-request-request-a'))
    const dialog = await screen.findByRole('dialog')
    await screen.findByText('范围预览加载失败')
    expect(dialog.textContent).toContain('系统会重新校验所有者的权限')
    fireEvent.click(byData('reject-in-detail'))
    fireEvent.change(within(dialog).getByLabelText('驳回理由'), { target: { value: '缺少权限' } })
    fireEvent.click(decisionButton('reject'))
    await waitFor(() => expect(api.rejectPermissionRequest).toHaveBeenCalledWith('team-a', 'request-a', '缺少权限'))
    expect(api.approvePermissionRequest).not.toHaveBeenCalled()
  })

  it('maps an open detail to the latest namespace/name row and reports disappearance', async () => {
    const api = createApi()
    api.listPermissionRequests
      .mockResolvedValueOnce({ items: [makeView({ reason: '旧申请原因' })], total: 1 })
      .mockResolvedValueOnce({ items: [makeView({ reason: '最新申请原因' })], total: 1 })
      .mockResolvedValueOnce({ items: [], total: 0 })
    renderRequests(api)

    expect(await screen.findByText('旧申请原因')).toBeTruthy()
    fireEvent.click(byData('open-permission-request-request-a'))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('旧申请原因')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '刷新' }))
    expect(await within(dialog).findByText('最新申请原因')).toBeTruthy()
    expect(within(dialog).queryByText('旧申请原因')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '刷新' }))
    expect(await within(dialog).findByText('申请已不在当前列表中')).toBeTruthy()
    expect(within(dialog).queryByText('最新申请原因')).toBeNull()
    expect(within(dialog).getByRole('button', { name: /关\s*闭/ })).toBeTruthy()
  })

  it('requires a rejection reason and disables the decision controls while rejection is pending', async () => {
    const api = createApi()
    const rejection = deferred<{ phase: string }>()
    api.rejectPermissionRequest.mockImplementation(() => rejection.promise)
    renderRequests(api)

    expect(await screen.findByText('request-a')).toBeTruthy()
    fireEvent.click(byData('reject-request-request-a'))
    expect(await screen.findByText('确认驳回申请 request-a？')).toBeTruthy()
    expect(decisionButton('reject').disabled).toBe(true)

    const reason = screen.getByLabelText('驳回理由')
    fireEvent.change(reason, { target: { value: '   ' } })
    expect(decisionButton('reject').disabled).toBe(true)
    expect(api.rejectPermissionRequest).not.toHaveBeenCalled()

    fireEvent.change(reason, { target: { value: '  范围过大，请缩小后重新申请  ' } })
    expect(decisionButton('reject').disabled).toBe(false)
    fireEvent.click(decisionButton('reject'))

    await waitFor(() => expect(api.rejectPermissionRequest).toHaveBeenCalledWith('team-a', 'request-a', '范围过大，请缩小后重新申请'))
    expect(decisionButton('reject').disabled).toBe(true)
    expect((reason as HTMLTextAreaElement).disabled).toBe(true)
    fireEvent.click(decisionButton('reject'))
    expect(api.rejectPermissionRequest).toHaveBeenCalledTimes(1)

    await act(async () => {
      rejection.resolve({ phase: 'Rejected' })
      await Promise.resolve()
    })
  })

  it('keeps old rows visible and shows an error when a refresh fails', async () => {
    const api = createApi()
    api.listPermissionRequests.mockResolvedValueOnce({ items: [makeView()], total: 1 }).mockRejectedValueOnce(new Error('轮询暂时失败'))
    renderRequests(api)

    expect(await screen.findByText('request-a')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '刷新' }))

    expect(await screen.findByText('申请列表加载失败')).toBeTruthy()
    expect(screen.getByText('轮询暂时失败')).toBeTruthy()
    expect(screen.getByText('request-a')).toBeTruthy()
    expect(api.listPermissionRequests).toHaveBeenCalledTimes(2)
  })

  it('stops polling when every request is terminal', async () => {
    vi.useFakeTimers()
    const api = createApi()
    api.listPermissionRequests
      .mockResolvedValueOnce({ items: [makeView()], total: 1 })
      .mockResolvedValue({ items: [makeView({ phase: 'Approved', decidable: false })], total: 1 })
    renderRequests(api)
    await flushQueries()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000)
    })
    await flushQueries()
    expect(api.listPermissionRequests).toHaveBeenCalledTimes(2)
    const state = clients[0]?.getQueryState<{ items: AgentPermissionRequestView[] }>(['agent', 'permission-requests', ''])
    expect(state?.data?.items[0]?.request.status?.phase).toBe('Approved')

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000)
    })
    expect(api.listPermissionRequests).toHaveBeenCalledTimes(2)
  })

  it('bounds polling when a request stays pending', async () => {
    vi.useFakeTimers()
    const api = createApi()
    renderRequests(api)
    await flushQueries()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000 * 20)
    })
    expect(api.listPermissionRequests).toHaveBeenCalledTimes(12)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000)
    })
    expect(api.listPermissionRequests).toHaveBeenCalledTimes(12)
  })

  it('preserves zero required approvers and read-only row behavior', async () => {
    const api = createApi()
    api.listPermissionRequests.mockResolvedValue({
      items: [makeView({ requiredApprovers: 0, decidable: false, access: 'readonly' })],
      total: 1,
    })
    renderRequests(api)

    expect(await screen.findByText('0 / 0')).toBeTruthy()
    expect(screen.getByText('只读可见')).toBeTruthy()
    expect(document.querySelector('[data-test="approve-request-request-a"]')).toBeNull()
    expect(document.querySelector('[data-test="reject-request-request-a"]')).toBeNull()

    fireEvent.click(byData('open-permission-request-request-a'))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('0 / 0')).toBeTruthy()
    expect(within(dialog).queryByRole('button', { name: '同意' })).toBeNull()
    expect(within(dialog).queryByRole('button', { name: '驳回' })).toBeNull()
  })
})
