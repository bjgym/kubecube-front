import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { resourceApi } from '@/api/resource'
import { createApi } from '@/plugins/netmgmt/domain/api'
import { normalizeCoverage } from '@/plugins/netmgmt/domain/normalize'
import { CoverageBanner } from '@/plugins/netmgmt/components/CoverageBanner'
import { PoliciesView } from '@/plugins/netmgmt/PoliciesView'
import { PolicyReader } from '@/plugins/netmgmt/components/PolicyReader'
import { ContentWidthContext } from '@/shell/use-media-query'

const object = {
  metadata: { name: 'allow-web', namespace: 'shop' },
  spec: { podSelector: { matchLabels: { app: 'web' } }, ingress: [{ ports: [{ port: 443 }] }] },
}
function show(child: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  render(<QueryClientProvider client={client}>{child}</QueryClientProvider>)
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('optional policy coverage', () => {
  const resource = 'globalnetworkpolicies.crd.projectcalico.org'
  const absent = { resource: 'clusternetworkpolicies.crd.projectcalico.org', state: 'absent' }
  it.each([
    [[absent, { resource, state: 'registered-empty' }], '未检测到对象'],
    [[absent], '未检测到对象'],
    [[absent, { resource, state: 'present' }], resource],
    [[absent, { resource, state: 'unreadable' }], '未确认'],
    [[{ resource, state: 'unknown' }], '未确认'],
    [[], '未确认'],
  ] as const)('distinguishes confirmed empty extension lists from missing evidence (%#)', (apiStates, expected) => {
    const coverage = normalizeCoverage({ apiStates, policyProfile: { name: 'calico', state: 'verified' } })
    show(<CoverageBanner coverage={coverage} />)
    expect(screen.getByTestId('coverage-banner').textContent).toContain('扩展策略 · ' + expected)
  })
})

describe('policy inventory and selected Pods', () => {
  it('keeps successful namespaces visible, retries only failures, and retains actions in compact layout', async () => {
    const api = createApi({ cluster: 'pivot', apiBase: '/api/v1/netmgmt' })
    api.listNamespaces = vi.fn().mockResolvedValue([{ name: 'shop' }, { name: 'other' }])
    let fail = true
    const list = vi.fn(async (_cluster: string, namespace: string) => {
      if (namespace === 'other' && fail) throw new Error('failed')
      return [
        {
          name: namespace + '-policy',
          namespace,
          uid: namespace,
          resourceVersion: '1',
          ruleSummary: {
            podSelector: 'app=' + namespace,
            policyTypes: [namespace === 'shop' ? 'Ingress' : 'Egress'],
            ingressRuleCount: 0,
            egressRuleCount: 0,
          },
        },
      ]
    })
    api.listPolicies = list
    api.listWorkloads = vi.fn().mockResolvedValue([])
    const inspect = vi.fn(),
      edit = vi.fn()
    show(
      <ContentWidthContext.Provider value={340}>
        <PoliciesView
          api={api}
          cluster="pivot"
          tab="policies"
          selectedNamespace=""
          onDiagnose={vi.fn()}
          onInspect={inspect}
          onOpenEditor={edit}
        />
      </ContentWidthContext.Provider>,
    )
    expect(await screen.findByText('shop-policy')).toBeTruthy()
    expect(screen.queryByText('新建策略')).toBeNull()
    fail = false
    fireEvent.click(await screen.findByText('重试失败项'))
    await screen.findByText('共 2 条')
    expect(list.mock.calls.map((call) => call[1])).toEqual(['shop', 'other', 'other'])
    fireEvent.mouseDown(screen.getByLabelText('策略方向'))
    fireEvent.click(await screen.findByText('含入站'))
    expect(screen.queryByText('other-policy')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '查看规则' }))
    expect(inspect).toHaveBeenCalledWith({ name: 'shop-policy', namespace: 'shop' })
    fireEvent.click(screen.getByRole('button', { name: '编辑并预览' }))
    expect(edit).toHaveBeenCalledWith(expect.objectContaining({ mode: 'update', namespace: 'shop', name: 'shop-policy' }))
    fireEvent.mouseDown(screen.getByLabelText('策略方向'))
    fireEvent.click(await screen.findByText('全部方向'))
    fireEvent.change(screen.getByLabelText('搜索策略'), { target: { value: 'app=other' } })
    expect(screen.queryByText('shop-policy')).toBeNull()
    expect(screen.getByText('other-policy')).toBeTruthy()
  })
  it('distinguishes denied reads from zero matched Pods and fetches policies only for actual matches', async () => {
    const list = vi.spyOn(resourceApi, 'list').mockRejectedValueOnce(new Error('forbidden')).mockResolvedValue({ items: [] })
    show(<PolicyReader object={object} cluster="pivot" namespace="shop" />)
    await screen.findByText('无法读取 Pod，匹配情况未知')
    expect(screen.queryByText(/当前没有 Pod/)).toBeNull()
    fireEvent.click(screen.getByText('刷新匹配'))
    await screen.findByText(/当前没有 Pod/)
    expect(list.mock.calls.map((call) => call[0].plural)).toEqual(['pods', 'pods'])
  })
  it('follows paginated namespace reads and seeds diagnosis with the selected controller', async () => {
    const owner = { controller: true, kind: 'ReplicaSet', name: 'web-v2' }
    const pod = { metadata: { name: 'web-a', namespace: 'shop', labels: { app: 'web' }, ownerReferences: [owner] } }
    const other = { metadata: { name: 'extra', namespace: 'shop' }, spec: { podSelector: {} } }
    const list = vi
      .spyOn(resourceApi, 'list')
      .mockResolvedValueOnce({ items: [{ metadata: { name: 'db', namespace: 'shop' } }], total: 2 })
      .mockResolvedValueOnce({ items: [pod], total: 2 })
      .mockResolvedValueOnce({ items: [object, other], total: 2 })
    const inspect = vi.fn(),
      diagnose = vi.fn()
    show(<PolicyReader object={object} cluster="pivot" namespace="shop" onInspect={inspect} onDiagnose={diagnose} />)
    fireEvent.click(await screen.findByText('extra'))
    expect(inspect).toHaveBeenCalledWith(other.metadata)
    fireEvent.click(screen.getByText('诊断入站'))
    expect(diagnose).toHaveBeenCalledWith({ to: { kind: 'ReplicaSet', name: 'web-v2', namespace: 'shop' } })
    expect(list.mock.calls.map(([def, ctx, params]) => [def.plural, def.namespaced, ctx.namespace, params?.pageNum])).toEqual([
      ['pods', true, 'shop', 1],
      ['pods', true, 'shop', 2],
      ['networkpolicies', true, 'shop', 1],
    ])
  })
})
