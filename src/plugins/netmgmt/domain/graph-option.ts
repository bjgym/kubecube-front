import { msg } from '@/shell/i18n/messages'
// Keep graph geometry and node, edge and tooltip mapping testable without a canvas.
import type { EChartsOption } from 'echarts'
import { chartColor } from '@/domain/chart-tokens'
import { fontFamily } from '@/shell/token-values'
import { formatWorkload } from './format'
import { nodeId, pathId, pathKind, pathSource, pathPorts, pathLabels, type NetworkPath } from './paths'
import type { GraphResponse, WorkloadRef } from './types'

export { nodeId } from './paths'

// Page the chart only. All directions and port variants for a peer stay together.
export function focusedPage(graph: GraphResponse, focus: string, page: number, size: number) {
  if (!focus) return { graph, total: 0, current: 1 }
  const peers = new Set<string>()
  for (const path of [...graph.edges, ...(graph.denied ?? [])]) {
    for (const id of [nodeId(path.src), nodeId(path.dst)]) if (id !== focus) peers.add(id)
  }
  if (peers.size <= size) return { graph, total: peers.size, current: 1 }
  const current = Math.min(page, Math.ceil(peers.size / size))
  const ids = new Set([...peers].slice((current - 1) * size, current * size))
  ids.add(focus)
  const included = (path: NetworkPath) => ids.has(nodeId(path.src)) && ids.has(nodeId(path.dst))
  return {
    graph: {
      ...graph,
      nodes: graph.nodes.filter((node) => ids.has(nodeId(node.workload))),
      edges: graph.edges.filter(included),
      denied: graph.denied?.filter(included),
    },
    total: peers.size,
    current,
  }
}

// Separate the two greens in the shared palette, especially on graphs with only two namespaces.
export function namespaceColors(graph: GraphResponse) {
  const names = [...new Set(graph.nodes.map((node) => node.namespace))].sort()
  return new Map(names.map((name, i) => [name, chartColor([2, 4, 1, 3, 0, 5][i % 6])]))
}

// ECharts scales the extrema of the supplied coordinates into the inset rectangle.
// Reserve the half-label at each edge, even when the graph is inside a narrow cluster panel.
export function graphLayout(count: number, width: number) {
  const compact = width < 460
  const ring = count >= 3 && count <= Math.min(10, Math.floor(width / 82))
  const columns = ring ? Math.ceil(count / 2) : Math.min(count, Math.max(2, Math.floor(width / 152)))
  const rows = Math.ceil(count / Math.max(1, columns))
  const cell = width / Math.max(1, columns)
  const inset = count === 1 ? width / 2 - 1 : Math.max(Math.min(cell / 2, 116), count === 2 ? width / 4 : width * 0.13)
  const gap = columns > 1 ? (width - 2 * inset) / (columns - 1) : width
  const labelWidth = Math.max(32, Math.floor(Math.min(232, gap, 2 * inset)) - 16)
  const height = ring ? (count <= 6 ? 316 : 386) : Math.max(140, rows * (rows > 5 ? 86 : 108))
  const positions = Array.from({ length: count }, (_, i) => {
    if (ring) {
      const angle = ((i + 0.5) * 2 * Math.PI) / count
      return { x: Math.sin(angle), y: -Math.cos(angle) }
    }
    const row = Math.floor(i / columns)
    const offset = row === rows - 1 ? (columns * rows - count) / 2 : 0
    const x = (i % columns) + offset
    return { x: row % 2 ? columns - 1 - x : x, y: row }
  })
  // Project both axes in pixels. A non-uniform view transform would squash circles and arrows.
  function project(axis: 'x' | 'y', extent: number) {
    const values = positions.map((point) => point[axis])
    const min = Math.min(...values)
    const range = Math.max(...values) - min
    return values.map((value) => (range ? ((value - min) * extent) / range : extent / 2))
  }
  const verticalInset = 50
  const xs = project('x', width - inset * 2)
  const ys = project('y', height - verticalInset * 2)
  const points = positions.map((_, i) => ({ x: xs[i], y: ys[i], label: { position: ys[i] < 1 ? ('top' as const) : ('bottom' as const) } }))
  return { height, inset, verticalInset, points, labelWidth, compact }
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

interface GraphTooltipData {
  dataType?: string
  data?: Record<string, unknown>
}

function tooltipHtml(params: GraphTooltipData): string {
  const data = params.data ?? {}
  if (params.dataType === 'edge') {
    const path = data.path as NetworkPath
    return `${escapeHtml(pathSource(path))} → ${escapeHtml(formatWorkload(path.dst))}<br/>${pathLabels[pathKind(path)]} · ${escapeHtml(pathPorts(path))}`
  }
  if (data.virtual) return msg('Ingress / Route 发布入口（根据配置推导）')
  const workload = data.workload as WorkloadRef | undefined
  const replicas = typeof data.replicas === 'number' ? data.replicas : 0
  const hostNetwork = data.hostNetwork === true ? msg('<br/>hostNetwork 端点') : ''
  return msg('{{0}}<br/>副本：{{1}}{{2}}', escapeHtml(formatWorkload(workload)), replicas, hostNetwork)
}

/** Build the complete graph option: namespaces are categories, owner workloads are nodes. */
export function buildGraphOption(graph: GraphResponse): EChartsOption {
  return buildTopology(graph, 900, namespaceColors(graph), '').option
}

// Use the shortest label that distinguishes peers, even across kinds in the same namespace.
export function workloadLabels(nodes: GraphResponse['nodes']) {
  const counts = new Map<string, number>()
  for (const { workload } of nodes) {
    for (const key of [workload.name, workload.namespace + '/' + workload.name]) {
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
  }
  return (workload: WorkloadRef) => {
    if (counts.get(workload.name) === 1) return workload.name
    const qualified = workload.namespace + '/' + workload.name
    return counts.get(qualified) === 1 ? qualified : formatWorkload(workload)
  }
}

export function buildTopology(graph: GraphResponse, width: number, colors: Map<string, string>, focus: string, showAll = false) {
  const namespaces = [...new Set(graph.nodes.map((n) => n.namespace))].sort()
  const categories = namespaces.map((name) => ({ name, itemStyle: { color: colors.get(name) } }))
  const label = workloadLabels(graph.nodes)
  const nodes = graph.nodes.map((node) => {
    const category = namespaces.indexOf(node.namespace)
    return {
      id: nodeId(node.workload),
      name: label(node.workload),
      category,
      symbolSize: Math.min(38, 16 + Math.sqrt(Math.max(node.replicas, 1)) * 6),
      value: node.replicas,
      workload: node.workload,
      replicas: node.replicas,
      hostNetwork: node.hostNetwork === true,
      itemStyle: {
        borderColor: node.hostNetwork
          ? 'var(--color-danger)'
          : nodeId(node.workload) === focus
            ? 'var(--color-text)'
            : 'var(--color-surface)',
        borderWidth: nodeId(node.workload) === focus ? 3 : 2,
      },
    }
  })

  // The API sends publication edges without real workload nodes for their virtual source.
  // ECharts silently drops links if either endpoint id is absent.
  const ids = new Set(nodes.map((node) => node.id))
  const virtual = []
  for (const edge of graph.edges) {
    const id = nodeId(edge.src)
    if (!edge.published || ids.has(id)) continue
    ids.add(id)
    virtual.push({
      id,
      name: msg('Ingress / Route 入口'),
      virtual: true,
      symbol: 'diamond',
      symbolSize: 32,
      itemStyle: { color: 'var(--color-info)' },
    })
  }

  const data = [...nodes, ...virtual]
  const entrance = virtual[0]?.id
  // A single entrance at the corner of a phone grid sends arrows through
  // intervening nodes. Give it a column opposite its published targets.
  const fanOut =
    width < 460 &&
    virtual.length === 1 &&
    nodes.length >= 2 &&
    nodes.length <= 8 &&
    !graph.denied?.length &&
    graph.edges.every((edge) => edge.published && nodeId(edge.src) === entrance)
  const center = data.length >= 5 && data.length <= 9 ? data.findIndex((item) => item.id === focus) : -1
  const layout = graphLayout(fanOut ? 2 : data.length - (center >= 0 ? 1 : 0), width)
  // Budget for the ellipsis and the width of a 12px monospace glyph. Otherwise
  // ECharts can truncate the suffix a second time on a narrow canvas.
  const capacity = Math.max(2, Math.floor((layout.labelWidth - 14) / 7.3))
  if (fanOut) {
    const spacing = 72
    const span = (nodes.length - 1) * spacing
    layout.height = span + 2 * layout.verticalInset
    layout.points = nodes.map((_, i) => ({
      x: width - 2 * layout.inset,
      y: i * spacing,
      label: { position: i * spacing < span / 2 ? 'top' : 'bottom' },
    }))
    layout.points.push({ x: 0, y: span / 2, label: { position: 'bottom' } })
  } else if (center >= 0) {
    layout.points.splice(center, 0, {
      x: width / 2 - layout.inset,
      y: layout.height / 2 - layout.verticalInset,
      label: { position: 'bottom' },
    })
  }
  const paths = [...graph.edges, ...(graph.denied ?? [])]
  // Keep nodes interactive even when the full set of links exceeds the chart budget.
  const overLinkLimit = paths.length > 500
  // A tall grid can have hundreds of lines spanning off-screen rows even when
  // only one or two peers matched the search. Keep the full list below it.
  const lineBudget = layout.height > 620 ? 40 : Math.max(40, data.length * 4)
  const dense = !focus && paths.length > lineBudget
  const hideLinks = overLinkLimit || (dense && !showAll)
  const roam = !layout.compact && layout.height <= 620
  const edges = (hideLinks ? [] : paths).map((path) => {
    const kind = pathKind(path)
    return {
      id: pathId(path),
      source: nodeId(path.src),
      target: nodeId(path.dst),
      path,
      lineStyle: {
        color: kind === 'denied' ? 'var(--color-danger)' : kind === 'published' ? 'var(--color-info)' : 'var(--color-online)',
        type: kind === 'denied' ? ('dashed' as const) : ('solid' as const),
        width: 1.4,
        curveness: fanOut ? 0 : Math.min(layout.compact ? 0.08 : 0.12, 74 / Math.max(width, layout.height)),
        opacity: paths.length > data.length * 3 ? 0.4 : 0.75,
      },
    }
  })

  const option: EChartsOption = {
    animation: false,
    backgroundColor: 'var(--color-surface)',
    tooltip: {
      confine: true,
      appendToBody: false,
      enterable: false,
      extraCssText: 'max-width:calc(100% - 12px);box-sizing:border-box;white-space:normal;overflow-wrap:anywhere',
      backgroundColor: 'var(--color-surface-raised)',
      borderColor: 'var(--color-line-soft)',
      textStyle: { color: 'var(--color-text)', fontSize: 12 },
      formatter: (params: unknown) => tooltipHtml(params as GraphTooltipData),
    },
    series: [
      {
        type: 'graph',
        layout: 'none',
        preserveAspect: 'contain',
        roam,
        scaleLimit: { min: 0.65, max: 4 },
        draggable: roam,
        data: data.map((node, i) => {
          const point = layout.points[i]
          if ('virtual' in node && fanOut) {
            return { ...node, ...point, label: { position: 'left' as const, width: 28, formatter: msg('发布 入口') } }
          }
          if ('virtual' in node && layout.labelWidth < 150) {
            return { ...node, ...point, label: { ...point.label, formatter: msg('发布入口') } }
          }
          if (node.name.length <= capacity || 'virtual' in node) return { ...node, ...point }
          // Preserve the identifying suffix of workloads with a shared prefix.
          const tail = Math.max(1, Math.floor(capacity * 0.45))
          const short = node.name.slice(0, capacity - tail) + '…' + node.name.slice(-tail)
          return { ...node, ...point, label: { ...point.label, formatter: () => short } }
        }),
        left: layout.inset,
        right: layout.inset,
        top: layout.verticalInset,
        bottom: layout.verticalInset,
        labelLayout: { hideOverlap: true },
        links: edges,
        categories,
        edgeSymbol: ['none', 'arrow'],
        edgeSymbolSize: [0, 6],
        label: {
          show: true,
          position: 'bottom',
          distance: 4,
          fontSize: 12,
          fontFamily: fontFamily('font-num'),
          textBorderColor: 'var(--color-surface)',
          textBorderWidth: 4,
          color: 'var(--color-text)',
          formatter: '{b}',
          width: layout.labelWidth,
          overflow: 'truncate',
        },
        lineStyle: { color: 'var(--color-text-sub)', width: 1.2, curveness: 0.08, opacity: 0.8 },
        emphasis: { focus: 'adjacency', lineStyle: { width: 2.6, opacity: 1 } },
        blur: { lineStyle: { opacity: 0.07 } },
      },
    ],
  }
  return { option, height: layout.height, dense, overLinkLimit, roam }
}

export interface GraphStats {
  nodeCount: number
  edgeCount: number
  publishedCount: number
  deniedCount: number
  namespaceCount: number
}

export function graphStats(graph: GraphResponse): GraphStats {
  const namespaces = new Set(graph.nodes.map((node) => node.namespace))
  return {
    nodeCount: graph.nodes.length,
    edgeCount: graph.edges.length,
    publishedCount: graph.edges.filter((edge) => edge.published).length,
    deniedCount: graph.denied?.length ?? 0,
    namespaceCount: namespaces.size,
  }
}
