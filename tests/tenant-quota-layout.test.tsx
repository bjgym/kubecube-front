import type { Context } from '@deepseek-ai/cordis'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { clusterApi } from '@/api/cluster'
import { scopeApi } from '@/api/scope'
import { QuotaManagePage } from '@/plugins/platform-cluster/QuotaManagePage'
import { ContentWidthContext } from '@/shell/use-media-query'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function show(width: number) {
  const ctx = { scope: { controlCluster: 'pivot' } } as unknown as Context
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  vi.spyOn(clusterApi, 'list').mockResolvedValue({ items: [{ clusterName: 'pivot', isMemberCluster: false }] })
  vi.spyOn(scopeApi, 'list').mockResolvedValue({
    items: [{ metadata: { name: 'shop' }, spec: { displayName: '网店' } }, { metadata: { name: 'support' } }],
  })
  vi.spyOn(scopeApi, 'quotas').mockResolvedValue({
    items: [
      {
        metadata: { name: 'pivot.shop' },
        spec: { hard: { 'requests.cpu': '10', 'requests.storage': '50Gi' } },
        status: { used: { 'requests.cpu': '9' } },
      },
    ],
  })
  render(
    <QueryClientProvider client={client}>
      <ContentWidthContext.Provider value={width}>
        <QuotaManagePage ctx={ctx} />
      </ContentWidthContext.Provider>
    </QueryClientProvider>,
  )
}

it.each([224, 294, 1088])('keeps quota usage, ownership and editing visible at content width %i', async (width) => {
  show(width)
  const usage = await screen.findByText('9 / 10 Cores（90%）')
  const configured = within(usage.closest('tr')!)
  expect(configured.getByText(/已接近上限/)).toBeTruthy()
  expect(configured.getByText(/50Gi · 用量尚未上报/)).toBeTruthy()
  expect(configured.getByText('网店')).toBeTruthy()
  expect(configured.getByText('shop')).toBeTruthy()
  expect(configured.getAllByText(/pivot/)).toHaveLength(1)
  expect(screen.getAllByText('support')).toHaveLength(1)
  expect(screen.queryAllByRole('columnheader', { hidden: true })).toHaveLength(width === 1088 ? 6 : 0)
  expect(screen.getByRole('button', { name: '配置配额' })).toBeTruthy()
  fireEvent.click(configured.getByRole('button', { name: '调整配额' }))
  expect(await screen.findByText('调整租户配额')).toBeTruthy()
})
