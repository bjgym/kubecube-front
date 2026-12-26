import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { AuditHistory } from './AuditHistory'
import type { AgentEnvContext } from '../domain/context'

afterEach(cleanup)
function mount(platformAdmin: boolean) {
  const listAuditLogs = vi.fn().mockResolvedValue({ items: [], total: 0, nextBefore: '501' })
  const context = { currentUser: 'admin', platformAdmin, api: { listAuditLogs } } as unknown as AgentEnvContext
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AuditHistory context={context} updatedAt={1777000000000} revision="rev-2" entity="settings/tool-source" />
    </QueryClientProvider>,
  )
  return listAuditLogs
}
it('restricts history to platform admins and does not request it in the background', () => {
  expect(mount(false)).not.toHaveBeenCalled()
  expect(screen.queryByText('查看审计')).toBeNull()
})
it('filters the saved entity, moves back and forth and resets the cursor when selecting a UTC day', async () => {
  const list = mount(true)
  expect(screen.getByRole('status').textContent).toContain('rev-2')
  expect(list).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('查看审计'))
  await waitFor(() => expect(list.mock.calls[0]?.[2]).toEqual({ q: 'settings/tool-source' }))
  const click = async (label: string) => {
    const target = screen.getByText(label).closest('button')!
    await waitFor(() => expect(target.disabled).toBe(false))
    fireEvent.click(target)
  }
  await click('下一页')
  await waitFor(() => expect(list.mock.calls.at(-1)?.[2].before).toBe('501'))
  await click('上一页')
  await waitFor(() => expect(list.mock.calls.at(-1)?.[2].before).toBeUndefined())
  await click('下一页')
  fireEvent.change(screen.getByLabelText('审计日期（UTC）'), { target: { value: '2026-12-31' } })
  fireEvent.change(screen.getByLabelText('审计关键词'), { target: { value: ' settings/general ' } })
  await click('查询或刷新')
  await waitFor(() =>
    expect(list.mock.calls.at(-1)?.[2]).toEqual({
      q: 'settings/general',
      from: '2026-12-31T00:00:00.000Z',
      until: '2027-01-01T00:00:00.000Z',
    }),
  )
})
