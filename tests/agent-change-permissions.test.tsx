import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentApi } from '@/api/agent'
import { ChangeRequestsView } from '@/plugins/agent/views/ChangeRequestsView'
import type { AgentChangeRequest, AgentChangeRequestPhase, AgentReceipt } from '@/types/agent'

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

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('change request decisions', () => {
  it('filters on the server approval hint without treating missing hints as permission', async () => {
    const api = changeApi([
      { ...change('can-vote', 'Pending'), canApprove: true },
      { ...change('read-only', 'Pending'), canApprove: false },
      change('legacy', 'Pending'),
    ])
    render(withClient(queryClient(), <ChangeRequestsView api={api} />))
    expect(await screen.findByText('can-vote')).toBeTruthy()
    expect(action('approve-read-only').disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: '待我处理' }))
    expect(screen.queryByText('read-only')).toBeNull()
    expect(screen.queryByText('legacy')).toBeNull()
    expect(screen.getByText('can-vote')).toBeTruthy()
    expect(api.approveChangeRequest).not.toHaveBeenCalled()
  })
  it('loads the sealed formal diff before a single final approval and never offers a second landing', async () => {
    const pending = change('sealed', 'Pending')
    pending.spec.source = 'Sandbox'
    pending.spec.changeSet.sandboxUID = 'copy'
    pending.spec.evidence = { changeRef: { name: 'frozen', namespace: 'kubecube-system', uid: 'frozen-uid' } }
    pending.canApprove = true
    const details = deferred<AgentChangeRequest>()
    const api = changeApi([pending], { getChangeRequest: vi.fn(() => details.promise) })
    render(withClient(queryClient(), <ChangeRequestsView api={api} />))
    await screen.findByText('sealed')
    fireEvent.click(action('approve-sealed'))
    const dialog = await screen.findByRole('dialog')
    expect(action('approve-in-detail').disabled).toBe(true)
    await act(async () =>
      details.resolve({
        ...pending,
        changes: [
          {
            key: 'ConfigMap/shop',
            target: { operation: 'update', namespace: 'team-a', cluster: 'member-1' },
            fields: [{ path: '/data/TIMEOUT', before: '1', after: '2' }],
          },
        ],
      }),
    )
    await within(dialog).findByText('/data/TIMEOUT')
    fireEvent.click(within(dialog).getByRole('button', { name: '批准并执行' }))
    await waitFor(() => expect(api.approveChangeRequest).toHaveBeenCalledTimes(1))
    expect(api.landChangeRequest).not.toHaveBeenCalled()
  })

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
