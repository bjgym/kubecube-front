import { describe, expect, it } from 'vitest'
import { buildTopology, focusedPage, graphLayout, namespaceColors, workloadLabels } from '@/plugins/netmgmt/domain/graph-option'
import { normalizeGraph } from '@/plugins/netmgmt/domain/normalize'
import { filterGraph, nodeId } from '@/plugins/netmgmt/domain/paths'

describe('connectivity topology', () => {
  it('disambiguates names by namespace and then by workload kind', () => {
    const api = { kind: 'Deployment', namespace: 'shop', name: 'api' }
    const workloads = [api, { ...api, kind: 'Pod' }, { ...api, namespace: 'billing' }, { ...api, name: 'web' }]
    const graph = normalizeGraph({ nodes: workloads.map((workload) => ({ workload, replicas: 1 })) })
    expect(workloads.map(workloadLabels(graph.nodes))).toEqual(['Deployment shop/api', 'Pod shop/api', 'billing/api', 'web'])
  })

  it.each([196, 266, 480, 850, 1060])('keeps initial nodes and labels inside a %i px panel', (width) => {
    for (const count of [1, 2, 3, 5, 6, 10, 11, 18, 62]) {
      const layout = graphLayout(count, width)
      expect(graphLayout(count, width)).toEqual(layout)
      expect(layout.inset * 2).toBeLessThan(width)
      expect(layout.labelWidth).toBeLessThan(layout.inset * 2)
      for (const point of layout.points) {
        expect(point.x + layout.inset).toBeGreaterThanOrEqual(layout.labelWidth / 2)
        expect(point.x + layout.inset).toBeLessThanOrEqual(width - layout.labelWidth / 2)
        expect(point.y + layout.verticalInset).toBeGreaterThanOrEqual(48)
        expect(point.y + layout.verticalInset).toBeLessThanOrEqual(layout.height - 48)
      }
    }
  })

  it('fits a single ellipsis and the identifying suffix in narrow node labels', () => {
    const names = ['mesh-env-manager-node', 'mesh-env-manager-pods']
    const nodes = names.map((name) => ({ workload: { namespace: 'mesh', kind: 'StatefulSet', name }, replicas: 1 }))
    const graph = normalizeGraph({ nodes })
    const width = 196
    const { option } = buildTopology(graph, width, namespaceColors(graph), '')
    const [series] = option.series as { data: { label: { formatter: () => string } }[] }[]
    const labels = series.data.map((node) => node.label.formatter())
    expect(labels).toEqual(['mesh-…node', 'mesh-…pods'])
    for (const label of labels) expect((label.length - 1) * 7.3 + 14).toBeLessThanOrEqual(graphLayout(2, width).labelWidth)
  })

  it.each([196, 266])('keeps published targets out of each other’s paths at %i px', (width) => {
    const src = { namespace: 'system', kind: 'IngressController', name: 'entry' }
    const peers = Array.from({ length: 5 }, (_, i) => ({ namespace: 'shop', kind: 'Deployment', name: 'web-' + i }))
    const graph = normalizeGraph({
      nodes: peers.map((workload) => ({ workload, replicas: 1 })),
      edges: peers.map((dst) => ({ src, dst, published: 'ingress-controller', ports: [] })),
    })
    const { option } = buildTopology(graph, width, namespaceColors(graph), '')
    const [series] = option.series as { data: { x: number; y: number; virtual?: boolean }[]; links: unknown[] }[]
    const entry = series.data.find((node) => node.virtual)!
    const targets = series.data.filter((node) => !node.virtual)
    expect(series.links).toHaveLength(5)
    expect(new Set(targets.map((node) => node.x)).size).toBe(1)
    expect(new Set(targets.map((node) => node.y)).size).toBe(5)
    expect(entry.x).toBeLessThan(targets[0].x)
    expect(entry.y).toBe(targets[2].y)
  })

  it('keeps nodes accessible above the link limit and draws only the focused paths', () => {
    const workloads = Array.from({ length: 24 }, (_, i) => ({ namespace: 'shop', kind: 'Deployment', name: 'worker-' + i }))
    const edges = workloads.flatMap((src) => workloads.filter((dst) => src !== dst).map((dst) => ({ src, dst, ports: [] })))
    const graph = normalizeGraph({ nodes: workloads.map((workload) => ({ workload, replicas: 1 })), edges })
    const colors = namespaceColors(graph)
    const overview = buildTopology(graph, 266, colors, '', true)
    expect(overview.overLinkLimit).toBe(true)
    expect(overview.option.series).toMatchObject([{ data: workloads.map(() => expect.anything()), links: [] }])
    expect(graph.edges).toHaveLength(552)
    const focus = nodeId(workloads[0])
    const focused = filterGraph(graph, 'all', '', focus)
    const detail = buildTopology(focused, 266, colors, focus)
    expect(detail.overLinkLimit).toBe(false)
    expect(detail.option.series).toMatchObject([{ links: Array.from({ length: 46 }, () => expect.anything()) }])
    const pages = Array.from({ length: 6 }, (_, i) => focusedPage(focused, focus, i + 1, 4))
    expect(pages[0].total).toBe(23)
    expect(pages[0].graph.nodes).toHaveLength(5)
    expect(new Set(pages.flatMap((page) => page.graph.edges))).toEqual(new Set(focused.edges))
    expect(pages.at(-1)!.graph.edges).toHaveLength(6)
    expect(focusedPage(focused, focus, 6, 8).current).toBe(3)
    expect(focused.edges).toHaveLength(46)
  })

  it('collapses long cross-row links on a scrolling phone canvas without dropping search results', () => {
    const peers = Array.from({ length: 28 }, (_, i) => ({ namespace: 'shop', kind: 'Deployment', name: 'app-' + i }))
    const edges = peers.slice(1).flatMap((dst) => [
      { src: peers[0], dst, ports: [] },
      { src: dst, dst: peers[0], ports: [] },
    ])
    const graph = normalizeGraph({ nodes: peers.map((workload) => ({ workload, replicas: 1 })), edges })
    const colors = namespaceColors(graph)
    const phone = buildTopology(graph, 266, colors, '')
    expect(phone.height).toBeGreaterThan(620)
    expect(phone.dense).toBe(true)
    expect(phone.option.series).toMatchObject([{ links: [] }])
    expect(buildTopology(graph, 266, colors, '', true).option.series).toMatchObject([{ links: edges.map(() => expect.anything()) }])
    expect(buildTopology(graph, 1060, colors, '').dense).toBe(false)
  })

  it('keeps namespace colours after filtering, and separates dense chart visibility from path data', () => {
    const workloads = Array.from({ length: 8 }, (_, i) => ({ namespace: 'space-' + i, kind: 'Deployment', name: 'worker' }))
    const edges = workloads.flatMap((src) => workloads.filter((dst) => src !== dst).map((dst) => ({ src, dst, ports: [] })))
    const graph = normalizeGraph({ nodes: workloads.map((workload) => ({ workload, replicas: 1 })), edges })
    const colors = namespaceColors(graph)
    const overview = buildTopology(graph, 266, colors, '')
    expect(overview.option.series).toMatchObject([{ layout: 'none', roam: false, links: [] }])
    expect(graph.edges).toHaveLength(56)
    const full = buildTopology(graph, 266, colors, '', true)
    expect(full.option.series).toMatchObject([{ links: edges.map(() => expect.anything()) }])
    const focus = nodeId(workloads[5])
    const filtered = filterGraph(graph, 'all', 'space-6', focus)
    const detail = buildTopology(filtered, 1060, colors, focus)
    expect(detail.option.series).toMatchObject([
      {
        categories: ['space-5', 'space-6'].map((name) => ({ name, itemStyle: { color: colors.get(name) } })),
        links: [expect.anything(), expect.anything()],
      },
    ])
  })
})
