import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentApi } from '@/api/agent'
import { ChangeApprovalPolicyView } from '@/plugins/agent/views/ChangeApprovalPolicyView'
import type { AgentChangeApprovalCounts, AgentChangeApprovalPolicyView } from '@/types/agent'

function queryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, refetchOnWindowFocus: false },
      mutations: { retry: false },
    },
  })
}

function apiWith(view: Omit<AgentChangeApprovalPolicyView, 'editable'> & { editable?: boolean }, editable = view.editable ?? true) {
  const saved = { ...view.effective }
  return {
    getChangeApprovalPolicy: vi.fn(async () => structuredClone({ ...view, editable })),
    updateChangeApprovalPolicy: vi.fn(async (counts: AgentChangeApprovalCounts) => {
      Object.assign(saved, counts)
      return {
        policy: {
          metadata: { name: 'platform', namespace: 'kubecube-system', uid: 'policy-uid' },
          spec: { requiredApprovers: { ...saved } },
        },
        effective: { ...saved },
        editable: true,
      }
    }),
  }
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('platform change approval policy view', () => {
  it('shows the effective change-order thresholds and saves only those counts', async () => {
    const api = apiWith({ effective: { dev: 0, staging: 1, prod: 2 } })
    render(
      <QueryClientProvider client={queryClient()}>
        <ChangeApprovalPolicyView api={api as unknown as AgentApi} />
      </QueryClientProvider>,
    )

    expect(await screen.findByText('平台级只管理变更单审批')).toBeTruthy()
    const dev = (await screen.findByLabelText('开发环境审批人数')) as HTMLInputElement
    const staging = screen.getByLabelText('预发环境审批人数') as HTMLInputElement
    const prod = screen.getByLabelText('生产环境审批人数') as HTMLInputElement
    expect(dev.value).toBe('0')
    expect(staging.value).toBe('1')
    expect(prod.value).toBe('2')

    fireEvent.change(prod, { target: { value: '3' } })
    fireEvent.click(screen.getByRole('button', { name: /保存审批策略/ }))
    await waitFor(() => expect(api.updateChangeApprovalPolicy).toHaveBeenCalledWith({ dev: 0, staging: 1, prod: 3 }))
  })

  it('keeps the policy read-only for an identity the server says cannot edit it', async () => {
    const api = apiWith({ effective: { dev: 1, staging: 2, prod: 3 }, editable: false }, false)
    render(
      <QueryClientProvider client={queryClient()}>
        <ChangeApprovalPolicyView api={api as unknown as AgentApi} identities={{ tenantAdmin: true }} />
      </QueryClientProvider>,
    )

    expect(await screen.findByText('平台审批策略仅平台管理员可修改')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /保存审批策略/ })).toBeNull()
    expect(((await screen.findByLabelText('生产环境审批人数')) as HTMLInputElement).value).toBe('3')
  })
})
