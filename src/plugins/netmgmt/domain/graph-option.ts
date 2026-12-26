// Pure ECharts option builder for the derived connectivity graph. Kept out of the component
// so node/edge/legend/tooltip mapping is unit-testable without a canvas; the component only
// owns lifecycle (init, resize, dispose).
import type { EChartsOption } from 'echarts'
import { CHART_COLORS } from '@/domain/chart-tokens'
import { formatWorkload } from './format'
import { nodeId, pathId, pathKind, pathSource, pathPorts, pathLabels, type NetworkPath } from './paths'
import type { GraphResponse, WorkloadRef } from './types'

export { nodeId } from './paths'

/**
 * The graph categories cycle the console's chart roles, so a palette change
 * reaches this graph as well as the monitoring charts. The shell's EChart wrapper
 * resolves the references at the canvas boundary.
 */
const PALETTE = [...CHART_COLORS]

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
  if (data.virtual) return 'Ingress / Route 发布入口（根据配置推导）'
  const workload = data.workload as WorkloadRef | undefined
  const replicas = typeof data.replicas === 'number' ? data.replicas : 0
  const hostNetwork = data.hostNetwork === true ? '<br/>hostNetwork 端点' : ''
  return `${escapeHtml(formatWorkload(workload))}<br/>副本：${replicas}${hostNetwork}`
}

/** Build the complete graph option: namespaces are categories, owner workloads are nodes. */
export function buildGraphOption(graph: GraphResponse): EChartsOption {
  const namespaces = [...new Set(graph.nodes.map((n) => n.namespace))].sort()
  const categories = namespaces.map((name) => ({ name }))
  const ambiguous = new Set<string>()
  const names = new Set<string>()
  for (const { workload } of graph.nodes) {
    if (names.has(workload.name)) ambiguous.add(workload.name)
    names.add(workload.name)
  }
  const nodes = graph.nodes.map((node) => {
    const category = namespaces.indexOf(node.namespace)
    return {
      id: nodeId(node.workload),
      name: ambiguous.has(node.workload.name) ? formatWorkload(node.workload) : node.workload.name,
      category,
      symbolSize: Math.min(64, 14 + Math.sqrt(Math.max(node.replicas, 1)) * 7),
      value: node.replicas,
      workload: node.workload,
      replicas: node.replicas,
      hostNetwork: node.hostNetwork === true,
      itemStyle: node.hostNetwork === true ? { borderColor: 'var(--color-danger)', borderWidth: 2 } : undefined,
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
      name: 'Ingress / Route 入口',
      virtual: true,
      symbol: 'diamond',
      symbolSize: 32,
      itemStyle: { color: 'var(--color-info)' },
    })
  }

  const edges = [...graph.edges, ...(graph.denied ?? [])].map((path) => {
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
        curveness: 0.12,
        opacity: 0.72,
      },
    }
  })

  return {
    animation: false,
    color: PALETTE,
    tooltip: {
      confine: true,
      appendToBody: false,
      enterable: false,
      backgroundColor: 'var(--color-surface-raised)',
      borderColor: 'var(--color-line-soft)',
      textStyle: { color: 'var(--color-text)', fontSize: 12 },
      formatter: (params: unknown) => tooltipHtml(params as GraphTooltipData),
    },
    legend: {
      type: 'scroll',
      orient: 'horizontal',
      bottom: 0,
      textStyle: { color: 'var(--color-text-weak)', fontSize: 12 },
      data: categories.map((category) => category.name),
    },
    series: [
      {
        type: 'graph',
        layout: 'force',
        roam: true,
        draggable: true,
        data: [...nodes, ...virtual],
        bottom: 46,
        labelLayout: { hideOverlap: true },
        links: edges,
        categories,
        edgeSymbol: ['none', 'arrow'],
        edgeSymbolSize: [0, 6],
        force: { repulsion: 320, edgeLength: 160, gravity: 0.08, friction: 0.6 },
        label: {
          show: true,
          position: 'bottom',
          distance: 4,
          fontSize: 11,
          color: 'var(--color-text)',
          formatter: '{b}',
          width: 165,
          overflow: 'truncate',
        },
        lineStyle: { color: 'var(--color-text-sub)', width: 1.2, curveness: 0.08, opacity: 0.8 },
        emphasis: { focus: 'adjacency', lineStyle: { width: 2.4, opacity: 1 } },
      },
    ],
  }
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
