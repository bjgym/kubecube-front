// Pure ECharts option builder for the derived connectivity graph. Kept out of the component
// so node/edge/legend/tooltip mapping is unit-testable without a canvas; the component only
// owns lifecycle (init, resize, dispose).
import type { EChartsOption } from 'echarts'
import { CHART_COLORS } from '@/domain/chart-tokens'
import { formatPorts, formatWorkload } from './format'
import type { ConnectivityPorts, GraphResponse, WorkloadRef } from './types'

/** Stable graph node id: owner identity, never a pod name. */
export function nodeId(ref: WorkloadRef): string {
  return `${ref.kind}/${ref.namespace}/${ref.name}`
}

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
    const src = escapeHtml(formatWorkload(data.src as WorkloadRef | undefined))
    const dst = escapeHtml(formatWorkload(data.dst as WorkloadRef | undefined))
    const ports = escapeHtml(formatPorts(data.ports as ConnectivityPorts[] | undefined))
    const published = typeof data.published === 'string' && data.published ? `<br/>发布路径：${escapeHtml(data.published)}` : ''
    return `${src} → ${dst}<br/>允许端口：${ports}${published}<br/><span style="color:var(--color-text-sub)">由配置推导</span>`
  }
  const workload = data.workload as WorkloadRef | undefined
  const replicas = typeof data.replicas === 'number' ? data.replicas : 0
  const hostNetwork = data.hostNetwork === true ? '<br/>hostNetwork 端点' : ''
  return `${escapeHtml(formatWorkload(workload))}<br/>副本：${replicas}${hostNetwork}`
}

/** Build the complete graph option: namespaces are categories, owner workloads are nodes. */
export function buildGraphOption(graph: GraphResponse): EChartsOption {
  const namespaces: string[] = []
  for (const node of graph.nodes) {
    if (!namespaces.includes(node.namespace)) {
      namespaces.push(node.namespace)
    }
  }
  namespaces.sort((left, right) => left.localeCompare(right))
  const categories = namespaces.map((namespace) => ({ name: namespace }))

  const nodes = graph.nodes.map((node) => {
    const category = namespaces.indexOf(node.namespace)
    return {
      id: nodeId(node.workload),
      name: `${node.kind} ${node.workload.name}`,
      category,
      symbolSize: Math.min(64, 14 + Math.sqrt(Math.max(node.replicas, 1)) * 7),
      value: node.replicas,
      workload: node.workload,
      replicas: node.replicas,
      hostNetwork: node.hostNetwork === true,
      itemStyle: node.hostNetwork === true ? { borderColor: 'var(--color-danger)', borderWidth: 2 } : undefined,
    }
  })

  const edges = graph.edges.map((edge) => ({
    source: nodeId(edge.src),
    target: nodeId(edge.dst),
    src: edge.src,
    dst: edge.dst,
    ports: edge.ports,
    published: edge.published,
    lineStyle: { color: 'var(--color-text-sub)', width: 1.2, curveness: 0.08, opacity: 0.8 },
  }))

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
        focusNodeAdjacency: false,
        data: nodes,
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
          formatter: (params: unknown) => {
            const data = (params as { data?: Record<string, unknown> }).data ?? {}
            const workload = data.workload as WorkloadRef | undefined
            return workload ? workload.name : String((params as { name?: string }).name ?? '')
          },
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
  deniedCount: number
  namespaceCount: number
}

export function graphStats(graph: GraphResponse): GraphStats {
  const namespaces = new Set(graph.nodes.map((node) => node.namespace))
  return {
    nodeCount: graph.nodes.length,
    edgeCount: graph.edges.length,
    deniedCount: graph.denied?.length ?? 0,
    namespaceCount: namespaces.size,
  }
}
