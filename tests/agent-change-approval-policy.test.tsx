import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentApi } from '@/api/agent'
import { ChangeApprovalPolicyView } from '@/plugins/agent/views/ChangeApprovalPolicyView'

vi.mock('@/api/auth', () => ({ userApi: { list: async () => ({ items: [{ metadata: { name: 'alice' } }] }) } }))
async function renderPolicy(platformAdmin: boolean) {
  const policy = { metadata: { name: 'platform' }, spec: { requiredApprovers: { dev: 0, staging: 1, prod: 3 } } }
  const api = {
    listChangeApprovalPolicies: vi.fn(async () => ({ items: [policy] })),
    updateChangeApprovalPolicy: vi.fn(async () => policy),
  }
  const { container } = render(
    <QueryClientProvider client={new QueryClient()}>
      <ChangeApprovalPolicyView api={api as unknown as AgentApi} identities={{ platformAdmin, tenantAdmin: true }} />
    </QueryClientProvider>,
  )
  const prod = screen.getByLabelText<HTMLInputElement>('生产环境最终审批人')
  await waitFor(() => expect(api.listChangeApprovalPolicies).toHaveBeenCalled())
  const save = container.querySelector<HTMLButtonElement>('[data-test="save-change-approval-policy"]')!
  return { api, prod, save }
}

afterEach(cleanup)

describe('platform change approval policy view', () => {
  it('discards unsaved edits without writing the platform policy', async () => {
    const { api, prod, save } = await renderPolicy(true)
    const reset = screen.getByRole<HTMLButtonElement>('button', { name: '恢复为当前生效值' })
    expect(reset.disabled).toBe(true)
    const select = async () => {
      await waitFor(() => expect(prod.disabled).toBe(false))
      fireEvent.keyDown(prod, { key: 'ArrowDown', which: 40, keyCode: 40 })
      fireEvent.click(await screen.findByText('alice', { selector: '.ant-select-item-option-content' }))
      await waitFor(() => expect(reset.disabled).toBe(false))
    }
    await select()
    fireEvent.click(reset)
    expect(reset.disabled).toBe(true)
    expect(api.updateChangeApprovalPolicy).not.toHaveBeenCalled()
    await select()
    fireEvent.click(save)
    await waitFor(() =>
      expect(api.updateChangeApprovalPolicy).toHaveBeenCalledWith('platform', {
        requiredApprovers: { dev: 0, staging: 1, prod: 3 },
        finalApprovers: { prod: ['alice'] },
      }),
    )
  })

  it('keeps the policy read-only for tenant administrators', async () => {
    const { prod, save } = await renderPolicy(false)
    expect(prod.disabled).toBe(true)
    expect(save.disabled).toBe(true)
    expect(screen.queryByText('恢复为当前生效值')).toBeNull()
  })
})
