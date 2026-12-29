import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState, type ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentApi } from '@/api/agent'
import { ApiError } from '@/api/http'
import { ModificationPoliciesView } from '@/plugins/agent/views/ModificationPoliciesView'
import { ModificationRequestsView } from '@/plugins/agent/views/ModificationRequestsView'
import type {
  AgentApprovalRecord,
  AgentConsentRecord,
  AgentModificationDefaultApprovalRecord,
  AgentModificationExecution,
  AgentModificationPolicy,
  AgentModificationRequestPhase,
  AgentModificationRequest,
  AgentModificationRequestView,
  AgentModificationTechnical,
  AgentObjectRef,
} from '@/types/agent'

const at = '2026-12-19T10:00:00Z'

function modificationRequest(overrides: {
  name?: string
  phase: AgentModificationRequestPhase
  required?: number
  approvals?: AgentApprovalRecord[]
  consent?: AgentConsentRecord
  defaultApproval?: AgentModificationDefaultApprovalRecord
  execution?: AgentModificationExecution
  message?: string
  policies?: AgentObjectRef[]
}): AgentModificationRequest {
  const name = overrides.name || 'mr-owner'
  return {
    metadata: { name, namespace: 'test-gym', uid: `${name}-uid`, creationTimestamp: at },
    spec: {
      sessionRef: { namespace: 'test-gym', name: 'sess-modify', uid: 'sess-uid' },
      groupRef: { name: 'cube-dev', namespace: 'test-gym', cluster: 'pivot-cluster', uid: 'group-uid' },
      target: {
        cluster: 'pivot-cluster',
        apiVersion: 'apps/v1',
        kind: 'Deployment',
        namespace: 'test-gym',
        name: 'web',
        uid: 'deploy-uid',
        resourceVersion: '42',
      },
      operation: { tool: 'request_scale_workload', version: 'v1', replicas: 2 },
      preview: {
        summary: '将 test-gym/Deployment web 的副本数从 1 调整为 2',
        impact: '预计新增 1 个 Pod',
        changes: [{ field: 'spec.replicas', from: '1', to: '2' }],
      },
      reason: '大促前扩容',
      requestDigest: 'sha256:9f86d081884c7d659a2feaa0c55ad015',
      idempotencyKey: 'e2e-scale-1',
      argsDigest: 'sha256:args',
      requestedTimeout: '10m',
    },
    status: {
      phase: overrides.phase,
      owner: 'admin',
      environment: 'prod',
      requiredAuthorityApprovers: overrides.required ?? 2,
      decisionDeadline: '2026-12-19T10:10:00Z',
      approvals: overrides.approvals || [],
      consent: overrides.consent,
      defaultApproval: overrides.defaultApproval,
      execution: overrides.execution,
      message: overrides.message,
      policies: overrides.policies,
    },
  }
}

function ownerPendingView(name = 'mr-owner'): AgentModificationRequestView {
  return {
    request: modificationRequest({ name, phase: 'PendingUser', required: 1 }),
    access: 'decide',
    decidable: true,
    tenant: 'digital-retail',
    project: 'test001',
    remainingApprovals: 1,
    willExecute: true,
    actions: ['consent', 'reject', 'cancel'],
    canCancel: true,
  }
}

function authorityPendingView(name = 'mr-owner'): AgentModificationRequestView {
  return {
    request: modificationRequest({
      name,
      phase: 'PendingAuthority',
      approvals: [{ user: 'admin', at, digest: 'sha256:9f86d081884c7d659a2feaa0c55ad015' }],
      consent: { user: 'admin', decision: 'approve', at, digest: 'sha256:9f86d081884c7d659a2feaa0c55ad015' },
    }),
    access: 'decide',
    decidable: true,
    tenant: 'digital-retail',
    project: 'test001',
    remainingApprovals: 1,
    willExecute: true,
    actions: ['approve', 'reject', 'cancel'],
    canCancel: true,
  }
}

function appliedView(name = 'mr-owner'): AgentModificationRequestView {
  return {
    request: modificationRequest({
      name,
      phase: 'Applied',
      approvals: [
        { user: 'admin', at, digest: 'sha256:9f86d081884c7d659a2feaa0c55ad015' },
        { user: 'live-tenant-admin', at, digest: 'sha256:9f86d081884c7d659a2feaa0c55ad015' },
      ],
      execution: {
        attemptUID: 'attempt-uid',
        executor: 'live-tenant-admin',
        outcome: 'Applied',
        memberRequestUID: 'member-request-uid',
        message: 'member write by live-tenant-admin was accepted by Kubernetes',
      },
    }),
    access: 'readonly',
    decidable: false,
    tenant: 'digital-retail',
    project: 'test001',
    remainingApprovals: 0,
    willExecute: false,
    actions: [],
    canCancel: false,
  }
}

function readOnlyView(): AgentModificationRequestView {
  return {
    request: modificationRequest({
      name: 'mr-foreign',
      phase: 'PendingAuthority',
      approvals: [{ user: 'tenant-admin', at }],
    }),
    access: 'readonly',
    decidable: false,
    why: 'platform administrators are read-only for tenant-targeted modification requests',
    tenant: 'other-tenant',
    project: 'other-project',
    remainingApprovals: 1,
    willExecute: false,
    actions: [],
    canCancel: false,
  }
}

function rejectedView(name: string): AgentModificationRequestView {
  return {
    request: modificationRequest({
      name,
      phase: 'Rejected',
      message: '变更窗口不合适',
      consent: { user: 'admin', decision: 'reject', at, message: '变更窗口不合适' },
    }),
    access: 'readonly',
    decidable: false,
    tenant: 'digital-retail',
    project: 'test001',
    remainingApprovals: 0,
    willExecute: false,
    actions: [],
    canCancel: false,
  }
}

function defaultApprovedView(name: string, phase: AgentModificationRequestPhase): AgentModificationRequestView {
  const execution = {
    attemptUID: `attempt-${name}`,
    executor: 'admin',
    startedAt: at,
    ...(phase === 'Applied' ? { outcome: 'Applied' as const, finishedAt: at } : {}),
    ...(phase === 'Failed' ? { outcome: 'Failed' as const, finishedAt: at, message: 'Kubernetes 拒绝了写入' } : {}),
    ...(phase === 'Unknown' ? { outcome: 'Unknown' as const, finishedAt: at, message: '写入结果未知' } : {}),
    ...(phase === 'Executing' ? { message: '默认审批通过，正在执行一次绑定写入' } : {}),
  }
  return {
    request: modificationRequest({
      name,
      phase,
      required: 0,
      policies: [
        { namespace: 'test-gym', name: 'sess-modify', uid: 'sess-uid' },
        { namespace: 'kubecube-system', name: 'map-platform-guard', uid: 'map-platform-guard-uid' },
      ],
      defaultApproval: {
        policy: {
          namespace: 'test-gym',
          name: 'sess-modify',
          uid: 'sess-uid',
        },
        tool: 'request_scale_workload',
        owner: 'admin',
        at,
        digest: 'sha256:9f86d081884c7d659a2feaa0c55ad015',
        message: 'default-approved by session policy test-gym/sess-modify; executing once as admin',
      },
      execution,
    }),
    access: 'readonly',
    decidable: false,
    tenant: 'digital-retail',
    project: 'test001',
    remainingApprovals: 0,
    willExecute: false,
    actions: [],
    canCancel: false,
  }
}

function technical(): AgentModificationTechnical {
  return {
    requestId: 'mr-owner',
    target: ownerPendingView().request.spec.target,
    snapshot: {
      before: 'apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: web\nspec:\n  replicas: 1',
      diff: '--- before\n+++ after\n@@\n-  replicas: 1\n+  replicas: 2',
    },
    note: '只读快照，不是执行输入。',
  }
}

function createModificationApi(initialViews: AgentModificationRequestView[]) {
  const views = initialViews.map((entry) => ({ ...entry, request: structuredClone(entry.request) }))
  const find = (namespace: string, name: string) => {
    const view = views.find((entry) => entry.request.metadata.namespace === namespace && entry.request.metadata.name === name)
    if (!view) throw new ApiError('not found', 404)
    return view
  }
  const api = {
    listModificationRequests: vi.fn(async (params: { phase?: string } = {}) => {
      const items = views.filter((entry) => !params.phase || entry.request.status?.phase === params.phase)
      return { items: items.map((entry) => structuredClone(entry)), total: items.length }
    }),
    getModificationRequest: vi.fn(async (namespace: string, name: string) => structuredClone(find(namespace, name))),
    getModificationRequestTechnical: vi.fn(async () => technical()),
    consentModificationRequest: vi.fn(
      async (namespace: string, name: string, decision: 'approve' | 'reject', _reason?: string, options?: { escalate: true }) => {
        const view = find(namespace, name)
        if (view.request.status?.phase !== 'PendingUser') throw new ApiError('phase changed', 409)
        if (decision === 'reject') {
          const rejected = rejectedView(name)
          rejected.request.spec = view.request.spec
          views.splice(views.indexOf(view), 1, rejected)
          return structuredClone(rejected)
        }
        const approved = options?.escalate ? authorityPendingView(name) : appliedView(name)
        if (options?.escalate) {
          approved.actions = ['cancel']
          approved.willExecute = false
          approved.decidable = false
          approved.request.status = { ...approved.request.status, escalation: { reason: 'OwnerRequested', at } }
        }
        approved.request.spec = view.request.spec
        views.splice(views.indexOf(view), 1, approved)
        return structuredClone(approved)
      },
    ),
    approveModificationRequest: vi.fn(async (namespace: string, name: string) => {
      const view = find(namespace, name)
      if (view.request.status?.phase !== 'PendingAuthority') throw new ApiError('phase changed', 409)
      const applied = appliedView(name)
      applied.request.spec = view.request.spec
      views.splice(views.indexOf(view), 1, applied)
      return structuredClone(applied)
    }),
    rejectModificationRequest: vi.fn(async (namespace: string, name: string, reason?: string) => {
      const view = find(namespace, name)
      if (view.request.status?.phase !== 'PendingAuthority') throw new ApiError('phase changed', 409)
      const rejected = rejectedView(name)
      rejected.request.spec = view.request.spec
      rejected.request.status = { ...rejected.request.status, message: reason }
      views.splice(views.indexOf(view), 1, rejected)
      return structuredClone(rejected)
    }),
    cancelModificationRequest: vi.fn(async (namespace: string, name: string, reason?: string) => {
      const view = find(namespace, name)
      const cancelled: AgentModificationRequestView = {
        ...view,
        request: { ...view.request, status: { ...view.request.status, phase: 'Cancelled', message: reason } },
        access: 'readonly',
        decidable: false,
        remainingApprovals: 0,
        willExecute: false,
        actions: [],
        canCancel: false,
      }
      views.splice(views.indexOf(view), 1, cancelled)
      return structuredClone(cancelled)
    }),
  }
  return api
}

function queryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, refetchOnWindowFocus: false },
      mutations: { retry: false },
    },
  })
}

function withClient(client: QueryClient, node: ReactNode) {
  return <QueryClientProvider client={client}>{node}</QueryClientProvider>
}

function Harness({ api, initialSearch = '' }: { api: AgentApi; initialSearch?: string }) {
  const [search, setSearch] = useState(initialSearch)
  const handleRequest = (request: { namespace: string; name: string } | null) => {
    const params = new URLSearchParams(search.replace(/^\?/, ''))
    params.set('tab', 'approvals')
    params.set('approval', 'modification')
    if (request) params.set('request', `${request.namespace}/${request.name}`)
    else params.delete('request')
    setSearch(`?${params.toString()}`)
  }
  return (
    <>
      <div data-test="search">{search}</div>
      <ModificationRequestsView api={api} search={search} onRequestChange={handleRequest} />
    </>
  )
}

function button(name: string): HTMLButtonElement {
  const element = document.querySelector(`[data-test="${name}"]`)
  if (!(element instanceof HTMLButtonElement)) throw new Error(`Missing button ${name}`)
  return element
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('modification request queue', () => {
  it('executes immediately when the owner consents with live operation access', async () => {
    const api = createModificationApi([ownerPendingView()])
    render(withClient(queryClient(), <Harness api={api as unknown as AgentApi} />))

    expect(await screen.findByText('web')).toBeTruthy()
    expect(screen.queryByText('将 test-gym/Deployment web 的副本数从 1 调整为 2')).toBeNull()
    expect(document.body.textContent).not.toContain('spec.replicas：1 → 2')
    expect(screen.getByText('待所有者同意')).toBeTruthy()
    expect(screen.getByText('审批 0 / 1')).toBeTruthy()
    expect(document.querySelector('[data-test="consent-modification-mr-owner"]')).toBeTruthy()
    expect(document.querySelector('[data-test="approve-modification-mr-owner"]')).toBeNull()

    fireEvent.click(button('consent-modification-mr-owner'))
    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toContain('确认所有者同意')
    expect(dialog.textContent).toContain('test-gym/Deployment web')
    expect(dialog.textContent).toContain('立即以你的身份对目标执行一次')
    expect(api.consentModificationRequest).not.toHaveBeenCalled()

    fireEvent.click(within(dialog).getByRole('button', { name: '确认同意并执行' }))
    await waitFor(() => expect(api.consentModificationRequest).toHaveBeenCalledWith('test-gym', 'mr-owner', 'approve'))
    await waitFor(() => expect(screen.getByText('已执行一次')).toBeTruthy())
    expect(api.approveModificationRequest).not.toHaveBeenCalled()
  })

  it('requires the owner to choose escalation when the permission is missing', async () => {
    const view = ownerPendingView()
    view.actions = ['escalate', 'reject', 'cancel']
    view.willExecute = false
    const api = createModificationApi([view])
    render(withClient(queryClient(), <Harness api={api as unknown as AgentApi} />))

    await screen.findByText('待所有者同意')
    expect(document.querySelector('[data-test="consent-modification-mr-owner"]')).toBeNull()
    fireEvent.click(button('escalate-modification-mr-owner'))
    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toContain('转交时不会修改资源')
    expect(api.consentModificationRequest).not.toHaveBeenCalled()
    fireEvent.click(button('confirm-modification-escalate'))
    await waitFor(() =>
      expect(api.consentModificationRequest).toHaveBeenCalledWith('test-gym', 'mr-owner', 'approve', undefined, { escalate: true }),
    )
    await waitFor(() => expect(document.querySelector('[data-test="escalate-modification-mr-owner"]')).toBeNull())
    expect(api.approveModificationRequest).not.toHaveBeenCalled()
    expect(screen.getAllByText('待管理员审批').length).toBeGreaterThan(0)
  })

  it('requires an owner rejection reason and sends it through the consent ledger', async () => {
    const api = createModificationApi([ownerPendingView()])
    render(withClient(queryClient(), <Harness api={api as unknown as AgentApi} />))

    expect(await screen.findByText('待所有者同意')).toBeTruthy()
    fireEvent.click(button('reject-modification-mr-owner'))
    const dialog = await screen.findByRole('dialog')
    const confirm = button('confirm-modification-reject')
    expect(confirm.disabled).toBe(true)
    fireEvent.change(within(dialog).getByLabelText('拒绝理由'), { target: { value: '变更窗口不合适' } })
    await waitFor(() => expect(button('confirm-modification-reject').disabled).toBe(false))
    fireEvent.click(button('confirm-modification-reject'))

    await waitFor(() => expect(api.consentModificationRequest).toHaveBeenCalledWith('test-gym', 'mr-owner', 'reject', '变更窗口不合适'))
    expect(api.rejectModificationRequest).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.getAllByText('已拒绝').length).toBeGreaterThan(0))
  })

  it('warns that final approval executes immediately and records the single authority decision', async () => {
    const api = createModificationApi([authorityPendingView()])
    render(withClient(queryClient(), <Harness api={api as unknown as AgentApi} />))

    expect(await screen.findByText('待管理员审批')).toBeTruthy()
    expect(button('approve-modification-mr-owner').textContent).toContain('批准并执行')
    fireEvent.click(button('approve-modification-mr-owner'))
    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toContain('确认最终审批并立即执行')
    expect(dialog.textContent).toContain('立即以你的身份对目标执行一次已绑定的 Kubernetes 写入')
    expect(api.approveModificationRequest).not.toHaveBeenCalled()
    fireEvent.click(button('confirm-modification-approve'))

    await waitFor(() => expect(api.approveModificationRequest).toHaveBeenCalledWith('test-gym', 'mr-owner'))
    await waitFor(() => expect(screen.getByText('已执行一次')).toBeTruthy())
    expect(screen.getAllByText(/live-tenant-admin/).length).toBeGreaterThan(0)
    expect(document.querySelector('[data-test="approve-modification-mr-owner"]')).toBeNull()
  })

  it('keeps a read-only row free of decision actions and states why', async () => {
    const api = createModificationApi([readOnlyView()])
    render(withClient(queryClient(), <Harness api={api as unknown as AgentApi} />))

    expect(await screen.findByText('只读可见')).toBeTruthy()
    expect(screen.getByText(/平台管理员对租户目标的修改申请只读/)).toBeTruthy()
    expect(document.querySelector('[data-test="consent-modification-mr-foreign"]')).toBeNull()
    expect(document.querySelector('[data-test="approve-modification-mr-foreign"]')).toBeNull()
    expect(document.querySelector('[data-test="reject-modification-mr-foreign"]')).toBeNull()
    expect(document.querySelector('[data-test="cancel-modification-mr-foreign"]')).toBeNull()

    fireEvent.click(button('open-modification-request-mr-foreign'))
    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toContain('当前身份在该申请上的权限')
    expect(dialog.textContent).toContain('平台管理员对租户目标的修改申请只读，不能参与审批')
    expect(document.querySelector('[data-test="consent-modification-in-detail"]')).toBeNull()
    expect(document.querySelector('[data-test="approve-modification-in-detail"]')).toBeNull()
  })

  it('opens a deep-linked request, lazily loads the technical YAML/diff and updates the URL on close', async () => {
    const api = createModificationApi([ownerPendingView()])
    render(
      withClient(
        queryClient(),
        <Harness api={api as unknown as AgentApi} initialSearch="?tab=approvals&approval=modification&request=test-gym%2Fmr-owner" />,
      ),
    )

    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByText('将 test-gym/Deployment web 的副本数从 1 调整为 2')).toBeTruthy()
    expect(dialog.textContent).toContain('spec.replicas：1 → 2')
    expect(api.getModificationRequestTechnical).not.toHaveBeenCalled()

    fireEvent.click(screen.getByText(/技术详情：提交时对象 YAML 与差异/))
    await waitFor(() => expect(api.getModificationRequestTechnical).toHaveBeenCalledWith('test-gym', 'mr-owner'))
    expect(await screen.findByText(/apiVersion: apps\/v1/)).toBeTruthy()
    expect(document.querySelector('[data-test="modification-technical-diff"]')?.textContent).toContain('+  replicas: 2')

    fireEvent.click(within(dialog).getByRole('button', { name: /关\s*闭/ }))
    await waitFor(() => expect(document.querySelector('[data-test="search"]')?.textContent).not.toContain('request='))
  })

  it('reads a deep-linked request directly when the list does not contain it', async () => {
    const api = createModificationApi([])
    api.getModificationRequest.mockResolvedValueOnce(authorityPendingView('mr-deep'))
    render(
      withClient(
        queryClient(),
        <Harness api={api as unknown as AgentApi} initialSearch="?tab=approvals&approval=modification&request=test-gym%2Fmr-deep" />,
      ),
    )

    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByText('将 test-gym/Deployment web 的副本数从 1 调整为 2')).toBeTruthy()
    expect(api.getModificationRequest).toHaveBeenCalledWith('test-gym', 'mr-deep')
  })

  it('reports a forbidden or missing deep-linked request without inventing a row', async () => {
    const api = createModificationApi([])
    api.getModificationRequest.mockRejectedValueOnce(new ApiError('forbidden', 403))
    render(
      withClient(
        queryClient(),
        <Harness api={api as unknown as AgentApi} initialSearch="?tab=approvals&approval=modification&request=test-gym%2Fmr-hidden" />,
      ),
    )
    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByText('无法查看该修改申请')).toBeTruthy()
    expect(dialog.textContent).toContain('当前身份无权查看该申请')
  })
})

describe('default-approved modification requests', () => {
  it('renders the default-approval badge and details without approval counters or human actions', async () => {
    const api = createModificationApi([defaultApprovedView('mr-default-exec', 'Executing')])
    render(withClient(queryClient(), <Harness api={api as unknown as AgentApi} />))

    expect(await screen.findByText('web')).toBeTruthy()
    expect(screen.queryByText('将 test-gym/Deployment web 的副本数从 1 调整为 2')).toBeNull()
    const row = button('open-modification-request-mr-default-exec').closest('tr')
    expect(row).toBeTruthy()
    expect(row!.textContent).toContain('执行中')
    expect(row!.textContent).toContain('默认审批通过')
    expect(row!.textContent).not.toContain('会话策略')
    expect(row!.textContent).not.toContain('test-gym/sess-modify')
    expect(row!.textContent).not.toContain('UID sess-uid')
    expect(row!.textContent).not.toContain('执行人 admin')
    expect(row!.textContent).not.toContain('map-session')
    // No misleading quorum counter and no human action for an auto-approved row.
    expect(row!.textContent).not.toMatch(/审批 \d+ \/ \d+/)
    expect(document.body.textContent).not.toMatch(/审批 \d+ \/ \d+/)
    expect(row!.querySelector('[data-test="default-approval-tag-mr-default-exec"]')).toBeTruthy()
    for (const action of ['consent', 'approve', 'reject', 'cancel']) {
      expect(row!.querySelector(`[data-test="${action}-modification-mr-default-exec"]`)).toBeNull()
    }
    // Auto-approved rows are not "current read-only" rows.
    expect(screen.queryByText('以下修改申请当前只读')).toBeNull()

    fireEvent.click(button('open-modification-request-mr-default-exec'))
    const dialog = await screen.findByRole('dialog')
    const detail = dialog.querySelector('[data-test="modification-request-detail"]') as HTMLElement
    expect(detail).toBeTruthy()
    const approval = detail.querySelector('[data-test="modification-default-approval"]')
    expect(approval).toBeTruthy()
    expect(approval!.textContent).toContain('默认审批通过，无需人工审批')
    expect(approval!.textContent).toContain('会话策略')
    expect(approval!.textContent).toContain('test-gym/sess-modify')
    expect(approval!.textContent).toContain('sess-uid')
    expect(approval!.textContent).toContain('调整工作负载副本数')
    expect(approval!.textContent).toContain('admin')
    expect(approval!.textContent).toContain('会话所有者')
    expect(approval!.textContent).toContain('已由会话策略 test-gym/sess-modify 默认审批通过；以所有者 admin 身份执行一次绑定写入')
    expect(detail.textContent).toContain('正在执行')
    expect(detail.textContent).toContain('默认审批')
    expect(detail.textContent).toContain('会话策略 test-gym/sess-modify（UID sess-uid）')
    expect(detail.textContent).toContain('管理员策略 kubecube-system/map-platform-guard')
    expect(detail.textContent).not.toContain('审批进度')
    expect(screen.queryByText('当前身份在该申请上的权限')).toBeNull()
    for (const testid of [
      'consent-modification-in-detail',
      'approve-modification-in-detail',
      'reject-modification-in-detail',
      'cancel-modification-in-detail',
      'confirm-modification-consent',
      'confirm-modification-approve',
      'confirm-modification-reject',
      'confirm-modification-cancel',
    ]) {
      expect(dialog.querySelector(`[data-test="${testid}"]`)).toBeNull()
    }
  })

  it('keeps terminal default-approved rows read-only with phase labels and no action buttons', async () => {
    const api = createModificationApi([
      defaultApprovedView('mr-default-applied', 'Applied'),
      defaultApprovedView('mr-default-failed', 'Failed'),
      defaultApprovedView('mr-default-unknown', 'Unknown'),
    ])
    render(withClient(queryClient(), <Harness api={api as unknown as AgentApi} />))

    expect(await screen.findByText('已执行')).toBeTruthy()
    expect(screen.getByText('执行失败')).toBeTruthy()
    expect(screen.getByText('执行结果未知')).toBeTruthy()
    expect(screen.getAllByText('默认审批通过').length).toBeGreaterThanOrEqual(3)
    expect(document.body.textContent).not.toMatch(/审批 \d+ \/ \d+/)
    expect(screen.queryByText('以下修改申请当前只读')).toBeNull()
    for (const name of ['mr-default-applied', 'mr-default-failed', 'mr-default-unknown']) {
      const row = button(`open-modification-request-${name}`).closest('tr')
      expect(row).toBeTruthy()
      expect(row!.querySelector(`[data-test="open-modification-request-${name}"]`)).toBeTruthy()
      for (const action of ['consent', 'approve', 'reject', 'cancel']) {
        expect(row!.querySelector(`[data-test="${action}-modification-${name}"]`)).toBeNull()
      }
    }

    fireEvent.click(button('open-modification-request-mr-default-applied'))
    const dialog = await screen.findByRole('dialog')
    const detail = dialog.querySelector('[data-test="modification-request-detail"]') as HTMLElement
    expect(detail.textContent).toContain('已执行一次')
    expect(detail.textContent).toContain('默认审批通过，无需人工审批')
    expect(detail.textContent).toContain('会话策略 test-gym/sess-modify')
    expect(detail.textContent).not.toContain('审批进度')
    expect(dialog.querySelector('[data-test="approve-modification-in-detail"]')).toBeNull()
    expect(dialog.querySelector('[data-test="consent-modification-in-detail"]')).toBeNull()
    expect(dialog.querySelector('[data-test="reject-modification-in-detail"]')).toBeNull()
    expect(dialog.querySelector('[data-test="cancel-modification-in-detail"]')).toBeNull()
  })
})

function policy(name: string, overrides: Partial<AgentModificationPolicy> = {}): AgentModificationPolicy {
  return {
    metadata: { name, namespace: 'kubecube-system', uid: `${name}-uid`, creationTimestamp: at },
    spec: { scope: 'platform', defaultAction: 'Manual' },
    ...overrides,
  }
}

function policyApi(initial: AgentModificationPolicy[]) {
  const policies = initial.map((entry) => structuredClone(entry))
  return {
    listModificationPolicies: vi.fn(async () => ({ items: policies.map((entry) => structuredClone(entry)), total: policies.length })),
    createModificationPolicy: vi.fn(async (spec: AgentModificationPolicy['spec']) => {
      const created: AgentModificationPolicy = {
        metadata: { name: 'map-created', namespace: 'kubecube-system', uid: 'created-uid', creationTimestamp: at },
        spec,
      }
      policies.push(created)
      return structuredClone(created)
    }),
    updateModificationPolicy: vi.fn(async (name: string, spec: AgentModificationPolicy['spec']) => {
      const index = policies.findIndex((entry) => entry.metadata.name === name)
      if (index < 0) throw new ApiError('not found', 404)
      policies[index] = { ...policies[index], spec }
      return structuredClone(policies[index])
    }),
    deleteModificationPolicy: vi.fn(async (name: string) => {
      const index = policies.findIndex((entry) => entry.metadata.name === name)
      if (index < 0) throw new ApiError('not found', 404)
      policies.splice(index, 1)
      return { deleted: true, name }
    }),
  }
}

function openSelectAndCollect(select: Element): string[] {
  fireEvent.mouseDown(select.querySelector('.ant-select-selector') || select)
  return Array.from(document.querySelectorAll('.ant-select-item-option-content')).map((node) => node.textContent || '')
}

describe('modification approval policies', () => {
  // A legacy session-scoped policy object must never appear in the guardrail
  // table; the backend rejects creating one now, and the view defensively
  // filters an old response.
  const legacySessionPolicy = () =>
    policy('map-session-abc', {
      spec: {
        scope: 'session',
        owner: 'alice',
        sessionRef: { namespace: 'test-gym', name: 'sess-a', uid: 'sess-uid' },
        defaultAction: 'Manual',
        defaultApprovedMembers: [
          {
            cluster: 'pivot-cluster',
            namespace: 'test-gym',
            kind: 'Deployment',
            name: 'web',
            uid: 'deploy-uid',
            tools: ['request_scale_workload'],
          },
        ],
      } as unknown as AgentModificationPolicy['spec'],
    })

  it('lists only manageable guardrails, filters session policies and creates a tenant policy without owner identity', async () => {
    const api = policyApi([
      policy('map-platform-guard', { spec: { scope: 'platform', defaultAction: 'Manual', decisionTimeout: '1h' } }),
      policy('map-tenant-retail', {
        spec: {
          scope: 'tenant',
          tenant: 'digital-retail',
          defaultAction: 'Manual',
          allowedTools: ['request_scale_workload', 'request_restart_workload'],
        },
      }),
      legacySessionPolicy(),
    ])
    render(
      withClient(
        queryClient(),
        <ModificationPoliciesView
          api={api as unknown as AgentApi}
          identities={{ tenantAdmin: true }}
          tenant="digital-retail"
          project="online-business"
        />,
      ),
    )

    expect(await screen.findByText('租户 · digital-retail')).toBeTruthy()
    expect(screen.getByText('调整工作负载副本数')).toBeTruthy()
    // Session policies belong to the session editor; a tenant admin does not
    // see platform guardrails or session policies in this table.
    expect(screen.queryByText('会话 · sess-a')).toBeNull()
    expect(screen.queryByText('map-session-abc')).toBeNull()
    expect(screen.queryByText('平台')).toBeNull()

    fireEvent.click(button('create-modification-policy'))
    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toContain('新建审批策略')
    // A tenant admin only manages the tenant scope; the fixed scope select
    // displays that guardrail and carries no session/owner option.
    expect(dialog.textContent).toContain('租户策略')
    expect(dialog.textContent).not.toContain('会话策略')
    expect(within(dialog).queryByLabelText(/所有者用户名/)).toBeNull()
    fireEvent.change(within(dialog).getByLabelText(/租户名称/), { target: { value: 'test-retail' } })
    fireEvent.click(within(dialog).getByText('立即拒绝', { exact: true }))
    fireEvent.change(within(dialog).getByLabelText(/决策时限/), { target: { value: '10m' } })
    fireEvent.click(button('save-modification-policy'))

    await waitFor(() =>
      expect(api.createModificationPolicy).toHaveBeenCalledWith({
        scope: 'tenant',
        tenant: 'test-retail',
        defaultAction: 'Reject',
        decisionTimeout: '10m',
      }),
    )
  })

  it('offers every administrator guardrail scope and creates a project policy with no owner or approval members', async () => {
    const api = policyApi([legacySessionPolicy()])
    render(
      withClient(
        queryClient(),
        <ModificationPoliciesView
          api={api as unknown as AgentApi}
          identities={{ platformAdmin: true, tenantAdmin: true, projectAdmin: true }}
          tenant="digital-retail"
          project="test001"
        />,
      ),
    )
    await waitFor(() => expect(api.listModificationPolicies).toHaveBeenCalled())
    fireEvent.click(button('create-modification-policy'))
    const dialog = await screen.findByRole('dialog')
    const scopeSelect = dialog.querySelector('.ant-select')!
    const scopeOptions = openSelectAndCollect(scopeSelect)
    expect(scopeOptions).toEqual(['租户策略', '项目策略', '平台策略'])
    expect(scopeOptions.join(' ')).not.toContain('会话')
    expect(scopeOptions.join(' ')).not.toContain('所有者')
    const projectOption = Array.from(document.querySelectorAll('.ant-select-item-option')).find((node) => node.textContent === '项目策略')
    if (!(projectOption instanceof HTMLElement)) throw new Error('missing project scope option')
    fireEvent.click(projectOption)
    fireEvent.change(within(dialog).getByLabelText(/项目名称/), { target: { value: 'test001' } })
    fireEvent.click(button('save-modification-policy'))

    await waitFor(() =>
      expect(api.createModificationPolicy).toHaveBeenCalledWith({
        scope: 'project',
        project: 'test001',
        defaultAction: 'Manual',
      }),
    )
    expect(vi.mocked(api.createModificationPolicy).mock.calls[0]![0]).not.toHaveProperty('owner')
    expect(vi.mocked(api.createModificationPolicy).mock.calls[0]![0]).not.toHaveProperty('defaultApprovedMembers')
  })

  it('creates a platform guardrail without an identity or owner field', async () => {
    const api = policyApi([])
    render(
      withClient(
        queryClient(),
        <ModificationPoliciesView api={api as unknown as AgentApi} identities={{ platformAdmin: true }} tenant="digital-retail" />,
      ),
    )
    await waitFor(() => expect(api.listModificationPolicies).toHaveBeenCalled())
    fireEvent.click(button('create-modification-policy'))
    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toContain('平台保护策略')
    expect(within(dialog).queryByLabelText(/租户名称|项目名称|所有者用户名/)).toBeNull()
    fireEvent.click(button('save-modification-policy'))
    await waitFor(() =>
      expect(api.createModificationPolicy).toHaveBeenCalledWith({
        scope: 'platform',
        defaultAction: 'Manual',
      }),
    )
  })

  it('guards an identity with no administrator scope and shows no policy rows', async () => {
    const api = policyApi([policy('map-platform-guard', { spec: { scope: 'platform', defaultAction: 'Manual' } }), legacySessionPolicy()])
    render(withClient(queryClient(), <ModificationPoliciesView api={api as unknown as AgentApi} identities={{}} tenant="digital-retail" />))
    expect(await screen.findByText('当前身份没有可管理的会话审批策略')).toBeTruthy()
    expect(document.querySelector('[data-test="modification-policies-no-scope"]')).toBeTruthy()
    expect(document.querySelector('[data-test="create-modification-policy"]')).toBeNull()
    expect(screen.queryByText('平台')).toBeNull()
    expect(screen.queryByText('会话 · sess-a')).toBeNull()
  })

  it('edits an existing administrator policy and deletes it only after naming it in the confirmation', async () => {
    const api = policyApi([
      policy('map-tenant-retail', {
        spec: {
          scope: 'tenant',
          tenant: 'digital-retail',
          defaultAction: 'Manual',
          decisionTimeout: '15m',
          allowedTools: ['request_scale_workload'],
        },
      }),
    ])
    render(
      withClient(
        queryClient(),
        <ModificationPoliciesView
          api={api as unknown as AgentApi}
          identities={{ tenantAdmin: true }}
          tenant="digital-retail"
          project="online-business"
        />,
      ),
    )

    expect(await screen.findByText('租户 · digital-retail')).toBeTruthy()
    fireEvent.click(button('edit-modification-policy-map-tenant-retail'))
    const editor = await screen.findByRole('dialog')
    expect(editor.textContent).toContain('编辑审批策略')
    fireEvent.change(within(editor).getByLabelText(/决策时限/), { target: { value: '5m' } })
    fireEvent.click(button('save-modification-policy'))
    await waitFor(() =>
      expect(api.updateModificationPolicy).toHaveBeenCalledWith('map-tenant-retail', {
        scope: 'tenant',
        tenant: 'digital-retail',
        defaultAction: 'Manual',
        decisionTimeout: '5m',
        allowedTools: ['request_scale_workload'],
      }),
    )

    fireEvent.click(button('delete-modification-policy-map-tenant-retail'))
    const confirmation = await screen.findByText(/删除会话审批策略 租户 · digital-retail/)
    expect(confirmation.closest('.ant-popover')?.textContent).toContain('map-tenant-retail')
    fireEvent.click(screen.getByRole('button', { name: '确认删除' }))
    await waitFor(() => expect(api.deleteModificationPolicy).toHaveBeenCalledWith('map-tenant-retail'))
  })
})
