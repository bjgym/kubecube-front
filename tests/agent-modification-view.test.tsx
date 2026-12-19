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
  AgentModificationExecution,
  AgentModificationPolicy,
  AgentModificationRequestPhase,
  AgentModificationRequest,
  AgentModificationRequestView,
  AgentModificationTechnical,
} from '@/types/agent'

const at = '2026-12-19T10:00:00Z'

function modificationRequest(overrides: {
  name?: string
  phase: AgentModificationRequestPhase
  required?: number
  approvals?: AgentApprovalRecord[]
  consent?: AgentConsentRecord
  execution?: AgentModificationExecution
  message?: string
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
      execution: overrides.execution,
      message: overrides.message,
    },
  }
}

function ownerPendingView(name = 'mr-owner'): AgentModificationRequestView {
  return {
    request: modificationRequest({ name, phase: 'PendingUser' }),
    access: 'decide',
    decidable: true,
    tenant: 'digital-retail',
    project: 'test001',
    remainingApprovals: 2,
    willExecute: false,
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
    consentModificationRequest: vi.fn(async (namespace: string, name: string, decision: 'approve' | 'reject', _reason?: string) => {
      const view = find(namespace, name)
      if (view.request.status?.phase !== 'PendingUser') throw new ApiError('phase changed', 409)
      if (decision === 'reject') {
        const rejected = rejectedView(name)
        rejected.request.spec = view.request.spec
        views.splice(views.indexOf(view), 1, rejected)
        return structuredClone(rejected)
      }
      const approved = authorityPendingView(name)
      approved.request.spec = view.request.spec
      views.splice(views.indexOf(view), 1, approved)
      return structuredClone(approved)
    }),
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
  it('renders the primary typed change and server actions, then records owner consent', async () => {
    const api = createModificationApi([ownerPendingView()])
    render(withClient(queryClient(), <Harness api={api as unknown as AgentApi} />))

    expect(await screen.findByText('将 test-gym/Deployment web 的副本数从 1 调整为 2')).toBeTruthy()
    expect(document.body.textContent).toContain('spec.replicas：1 → 2')
    expect(screen.getByText('待所有者同意')).toBeTruthy()
    expect(screen.getByText('审批 0 / 2')).toBeTruthy()
    expect(document.querySelector('[data-test="consent-modification-mr-owner"]')).toBeTruthy()
    expect(document.querySelector('[data-test="approve-modification-mr-owner"]')).toBeNull()

    fireEvent.click(button('consent-modification-mr-owner'))
    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toContain('确认所有者同意')
    expect(dialog.textContent).toContain('test-gym/Deployment web')
    expect(dialog.textContent).toContain('不会执行 Kubernetes 写入')
    expect(api.consentModificationRequest).not.toHaveBeenCalled()

    fireEvent.click(within(dialog).getByRole('button', { name: '确认同意' }))
    await waitFor(() => expect(api.consentModificationRequest).toHaveBeenCalledWith('test-gym', 'mr-owner', 'approve'))
    await waitFor(() => expect(document.querySelector('[data-test="approve-modification-mr-owner"]')).toBeTruthy())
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

function policy(name: string, overrides: Partial<AgentModificationPolicy> = {}): AgentModificationPolicy {
  return {
    metadata: { name, namespace: 'kubecube-system', uid: `${name}-uid`, creationTimestamp: at },
    spec: { scope: 'owner', owner: 'alice', defaultAction: 'Manual' },
    ...overrides,
  }
}

function policyApi(initial: AgentModificationPolicy[]) {
  const policies = initial.map((entry) => structuredClone(entry))
  return {
    listModificationPolicies: vi.fn(async () => ({ items: policies.map((entry) => structuredClone(entry)), total: policies.length })),
    createModificationPolicy: vi.fn(async (spec: AgentModificationPolicy['spec']) => {
      const created: AgentModificationPolicy = {
        metadata: { name: 'map-owner-created', namespace: 'kubecube-system', uid: 'created-uid', creationTimestamp: at },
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

describe('modification approval policies', () => {
  it('lists restrictive policies and creates the owner policy with a timeout and default reject', async () => {
    const api = policyApi([
      policy('map-platform-a', { spec: { scope: 'platform', defaultAction: 'Manual', decisionTimeout: '1h' } }),
      policy('map-owner-alice', {
        spec: {
          scope: 'owner',
          owner: 'alice',
          defaultAction: 'Manual',
          allowedTools: ['request_scale_workload', 'request_restart_workload'],
        },
      }),
    ])
    render(
      withClient(
        queryClient(),
        <ModificationPoliciesView
          api={api as unknown as AgentApi}
          identities={{}}
          currentUser="alice"
          tenant="digital-retail"
          project="test001"
        />,
      ),
    )

    expect(await screen.findByText('会话所有者 · alice')).toBeTruthy()
    expect(screen.getByText('平台')).toBeTruthy()
    expect(screen.getByText('调整工作负载副本数')).toBeTruthy()
    fireEvent.click(button('create-modification-policy'))
    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toContain('新建修改策略')
    const ownerInput = within(dialog).getByLabelText(/所有者用户名/) as HTMLInputElement
    expect(ownerInput.disabled).toBe(true)
    expect(ownerInput.value).toBe('alice')
    fireEvent.click(within(dialog).getByText('立即拒绝', { exact: true }))
    fireEvent.change(within(dialog).getByLabelText(/决策时限/), { target: { value: '10m' } })
    fireEvent.click(button('save-modification-policy'))

    await waitFor(() =>
      expect(api.createModificationPolicy).toHaveBeenCalledWith({
        scope: 'owner',
        owner: 'alice',
        defaultAction: 'Reject',
        decisionTimeout: '10m',
      }),
    )
    // Ant Design's modal leave animation does not finish in jsdom; the save
    // handler is the observable contract at this layer.
  })

  it('edits an existing policy and deletes it only after naming it in the confirmation', async () => {
    const api = policyApi([
      policy('map-owner-alice', {
        spec: {
          scope: 'owner',
          owner: 'alice',
          defaultAction: 'Manual',
          decisionTimeout: '15m',
          allowedTools: ['request_scale_workload'],
        },
      }),
    ])
    render(withClient(queryClient(), <ModificationPoliciesView api={api as unknown as AgentApi} identities={{}} currentUser="alice" />))

    expect(await screen.findByText('会话所有者 · alice')).toBeTruthy()
    fireEvent.click(button('edit-modification-policy-map-owner-alice'))
    const editor = await screen.findByRole('dialog')
    expect(editor.textContent).toContain('编辑修改策略')
    fireEvent.change(within(editor).getByLabelText(/决策时限/), { target: { value: '5m' } })
    fireEvent.click(button('save-modification-policy'))
    await waitFor(() =>
      expect(api.updateModificationPolicy).toHaveBeenCalledWith('map-owner-alice', {
        scope: 'owner',
        owner: 'alice',
        defaultAction: 'Manual',
        decisionTimeout: '5m',
        allowedTools: ['request_scale_workload'],
      }),
    )

    fireEvent.click(button('delete-modification-policy-map-owner-alice'))
    const confirmation = await screen.findByText(/删除策略 会话所有者 · alice/)
    expect(confirmation.closest('.ant-popover')?.textContent).toContain('map-owner-alice')
    fireEvent.click(screen.getByRole('button', { name: '确认删除' }))
    await waitFor(() => expect(api.deleteModificationPolicy).toHaveBeenCalledWith('map-owner-alice'))
  })
})
