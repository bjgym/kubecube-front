import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { monitorApi } from '@/api/observability'
import { DashboardPanels } from '@/plugins/monitoring/DashboardPanels'
import { ContentWidthContext } from '@/shell/use-media-query'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function show(panels: unknown[]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  const dashboard = { spec: { rows: [{ name: '资源', panels }] } }
  vi.spyOn(monitorApi, 'query').mockResolvedValue({ data: { result: [{ metric: { pod: 'web-1' }, value: [1, '5'] }] } })
  render(
    <QueryClientProvider client={client}>
      <ContentWidthContext.Provider value={294}>
        <DashboardPanels
          contextKind="component"
          cluster="pivot"
          namespace="monitoring"
          componentSource={{ dashboard, retry: vi.fn() }}
          contextValues={{}}
          rangeMinutes={60}
          refreshMs={0}
        />
      </ContentWidthContext.Provider>
    </QueryClientProvider>,
  )
}

const target = (query: string) => ({ prometheus: { query, legend: query, instant: true } })

it('collapses long panel lists without hiding charts and keeps panel visibility editable', async () => {
  show(Array.from({ length: 7 }, (_, i) => ({ singleStat: { title: '指标 ' + i, targets: [target('query-' + i)] } })))
  await screen.findByText('query-0')
  const summary = screen.getByText(/已显示 7 \/ 7/)
  expect(summary.closest('details')?.open).toBe(false)
  fireEvent.click(summary)
  const toggle = screen.getByRole('button', { name: '指标 0' })
  fireEvent.click(toggle)
  expect(toggle.getAttribute('aria-pressed')).toBe('false')
  expect(screen.queryByText('query-0')).toBeNull()
  expect(screen.getByText(/已显示 6 \/ 7/)).toBeTruthy()
  fireEvent.click(toggle)
  expect(await screen.findByText('query-0')).toBeTruthy()
})

it('keeps compact table aliases, values and drill-down links and exposes each query timestamp', async () => {
  show([
    {
      table: {
        title: '配额',
        targets: [target('usage'), target('limit')],
        styles: [
          { alias: 'Pod', pattern: 'pod', link: true, linkUrl: '/control/pods/$__cell/monitor' },
          { alias: '已使用', pattern: 'Value #A' },
          { alias: '上限', pattern: 'Value #B' },
        ],
      },
    },
  ])
  const link = await screen.findByRole('link', { name: 'web-1' })
  expect(link.getAttribute('href')).toBe('/control/pods/web-1/monitor')
  const values = within(link.closest('dl')!)
  expect(values.getAllByRole('term').map((item) => item.textContent)).toEqual(['Pod', '已使用', '上限'])
  expect(values.getAllByRole('definition').map((item) => item.textContent)).toEqual(['web-1', '5 个', '5 个'])
  const summary = screen.getByText(/^上次成功/, { selector: 'summary' })
  fireEvent.click(summary)
  expect(screen.getByText(/usage · 上次成功/)).toBeTruthy()
  expect(screen.getByText(/limit · 上次成功/)).toBeTruthy()
})
