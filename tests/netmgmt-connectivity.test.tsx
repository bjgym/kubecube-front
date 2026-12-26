import { fireEvent, cleanup, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ExplainView } from '@/plugins/netmgmt/ExplainView'
import { createApi } from '@/plugins/netmgmt/domain/api'
import { buildGraphOption, graphStats, nodeId } from '@/plugins/netmgmt/domain/graph-option'
import { normalizeExplain, normalizeGraph } from '@/plugins/netmgmt/domain/normalize'
import { filterGraph, pathDiagnosis } from '@/plugins/netmgmt/domain/paths'
import { diagnosisFailure, diagnosisForm, diagnosisSummary, prepareDiagnosis } from '@/plugins/netmgmt/domain/diagnosis'

const web = { kind: 'Deployment', namespace: 'shop', name: 'web' }
const db = { kind: 'StatefulSet', namespace: 'shop', name: 'db' }
const entry = { kind: 'IngressController', namespace: 'ingress-controller-ns', name: 'ingress-controller' }
const graph = normalizeGraph({
  nodes: [web, db].map((workload) => ({ workload, replicas: 1 })),
  edges: [
    { src: entry, dst: web, published: 'ingress-controller', ports: [{ protocol: 'TCP', ports: [{ from: 443 }] }] },
    { src: web, dst: db, ports: [{ protocol: 'TCP', ports: [{ from: 5432 }] }] },
  ],
  denied: [{ src: db, dst: web }],
})

afterEach(cleanup)

describe('network paths', () => {
  it('gives every published edge a source in the chart without counting it as a workload', () => {
    const option = buildGraphOption(graph)
    const [series] = option.series as Array<{ data: Array<{ id: string }>; links: Array<{ source: string; target: string }> }>
    expect(series.links).toContainEqual(expect.objectContaining({ source: nodeId(entry), target: nodeId(web) }))
    const nodes = series.data.map((n) => n.id)
    for (const link of series.links) {
      expect(nodes).toContain(link.source)
      expect(nodes).toContain(link.target)
    }
    expect(graphStats(graph).nodeCount).toBe(2)
  })
  it('preserves endpoints on denied paths and distinguishes published routes from real sources', () => {
    const denied = filterGraph(graph, 'denied', 'db web', nodeId(db))
    expect(denied.nodes.map((n) => n.workload)).toEqual([web, db])
    expect(denied.edges).toEqual([])
    expect(pathDiagnosis(denied.denied![0])).toEqual({ from: db, to: web })
    expect(pathDiagnosis(graph.edges[0])).toBeUndefined()
    expect(pathDiagnosis(graph.edges[1])).toEqual({ from: web, to: db, port: '5432', protocol: 'TCP' })
    const allowed = filterGraph(graph, 'all', 'tcp 5432', nodeId(web))
    expect(allowed.edges).toEqual([graph.edges[1]])
    expect(allowed.denied).toEqual([])
  })

  it('validates a single named or numeric port and translates unknown results and missing endpoints', () => {
    const form = diagnosisForm('shop', { from: web, to: db })
    for (const port of ['0', '65536', '80-90', '*', '-bad']) expect(prepareDiagnosis({ ...form, port })).toHaveProperty('error')
    expect(prepareDiagnosis({ ...form, port: ' db-port ' })).toMatchObject({ query: { port: 'db-port' } })
    expect(diagnosisSummary(normalizeExplain({ verdict: 'unknown', summary: 'ambiguous-replicas' }))).toContain('副本')
    expect(diagnosisFailure({ reason: 'NOT_FOUND' }).title).toContain('Pod')
    expect(diagnosisFailure({ reason: 'IMPACT_UNAVAILABLE' }).message).toContain('服务')
  })

  it('requires a port, hides outdated results and diagnoses the edited path with the right scope', async () => {
    const api = createApi({ cluster: 'pivot', apiBase: '/api/v1/netmgmt' })
    api.listWorkloads = vi.fn().mockResolvedValue([])
    api.graph = vi.fn().mockResolvedValue(graph)
    const policy = { namespace: 'shop', name: 'allow-db' }
    const explain = vi.fn().mockResolvedValue(
      normalizeExplain({
        from: web,
        to: db,
        port: '5432',
        protocol: 'TCP',
        verdict: 'allowed',
        summary: 'engine-verdict',
        verdictBasis: 'visible-standard-policies',
        confidence: 'partial',
        destinationPolicies: [policy],
      }),
    )
    api.explain = explain
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
    const inspect = vi.fn()
    const onResult = vi.fn()
    render(
      <QueryClientProvider client={client}>
        <ExplainView
          api={api}
          cluster="pivot"
          selectedNamespace="shop"
          seed={{ from: web, to: db }}
          onInspect={inspect}
          onSubmitted={vi.fn()}
          onResult={onResult}
        />
      </QueryClientProvider>,
    )
    const submit = () => fireEvent.click(screen.getByRole('button', { name: /诊断$/ }))
    submit()
    expect(explain).not.toHaveBeenCalled()
    expect(screen.getByText('请输入目标端口号或命名端口。')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('目标端口'), { target: { value: '5432' } })
    submit()
    await screen.findByTestId('explain-result')
    expect(onResult).toHaveBeenCalledWith(expect.objectContaining({ from: web, to: db, verdict: 'allowed' }))
    expect(explain.mock.calls[0][1]).toEqual({
      scope: 'namespace',
      namespace: 'shop',
      from: nodeId(web),
      to: nodeId(db),
      port: '5432',
      protocol: 'TCP',
    })
    expect(screen.queryByText(/engine-verdict|visible-standard-policies|partial/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'shop/allow-db' }))
    expect(inspect).toHaveBeenCalledWith(policy)
    fireEvent.click(screen.getByText('手动输入类型和命名空间'))
    fireEvent.change(screen.getByLabelText('目标命名空间'), { target: { value: 'auth' } })
    expect(screen.queryByTestId('explain-result')).toBeNull()
    submit()
    await waitFor(() => expect(explain).toHaveBeenCalledTimes(2))
    expect(explain.mock.calls[1][1]).toEqual({
      scope: 'cluster',
      from: nodeId(web),
      to: 'StatefulSet/auth/db',
      port: '5432',
      protocol: 'TCP',
    })
  })
})
