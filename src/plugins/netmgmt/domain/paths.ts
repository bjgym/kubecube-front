import { msg } from '@/shell/i18n/messages'
import { formatPorts, formatWorkload } from './format'
import type { DiagnosisSeed, GraphEdge, GraphResponse, WorkloadPair, WorkloadRef } from './types'

export type NetworkPath = GraphEdge | WorkloadPair
export type PathKind = 'allowed' | 'denied' | 'published'
export const pathLabels = {
  get allowed() {
    return msg('允许')
  },
  get denied() {
    return msg('拒绝')
  },
  get published() {
    return msg('发布路径')
  },
} as const

export function nodeId(ref: WorkloadRef): string {
  return `${ref.kind}/${ref.namespace}/${ref.name}`
}

export function pathId(path: NetworkPath) {
  return `${nodeId(path.src)}>${nodeId(path.dst)}`
}

export function pathKind(path: NetworkPath): PathKind {
  if (!('ports' in path)) return 'denied'
  return path.published ? 'published' : 'allowed'
}

export function pathSource(path: NetworkPath) {
  return pathKind(path) === 'published' ? msg('Ingress / Route 入口') : formatWorkload(path.src)
}

export function pathPorts(path: NetworkPath) {
  return 'ports' in path ? formatPorts(path.ports) : msg('未推导出允许端口')
}

function matchesPort(path: NetworkPath, term: string) {
  if (!('ports' in path)) return false
  if (!/^\d+$/.test(term)) return pathPorts(path).toLowerCase().includes(term)
  const port = Number(term)
  if (port < 1 || port > 65535) return false
  return path.ports.some((p) => p.allPorts || p.ports?.some((r) => port >= r.from && port <= (r.to ?? r.from)))
}

/** Pre-fill a port only for a path with one unambiguous, numerical destination port. */
export function pathDiagnosis(path: NetworkPath): DiagnosisSeed | undefined {
  if (pathKind(path) === 'published') return undefined
  const seed: DiagnosisSeed = { from: path.src, to: path.dst }
  if ('ports' in path && path.ports.length === 1) {
    const { protocol, allPorts, ports } = path.ports[0]
    if (['TCP', 'UDP', 'SCTP'].includes(protocol)) seed.protocol = protocol
    if (!allPorts && ports?.length === 1 && (!ports[0].to || ports[0].to === ports[0].from)) seed.port = String(ports[0].from)
  }
  return seed
}

/** Focus and search apply to both views. Keep isolated matching nodes discoverable too. */
export function filterGraph(graph: GraphResponse, kind: PathKind | 'all', keyword: string, focus: string): GraphResponse {
  const terms = keyword.toLowerCase().trim().split(/\s+/).filter(Boolean)
  if (kind === 'all' && !terms.length && !focus) return graph

  const visible = new Set<string>()
  const match = (path: NetworkPath) => {
    if (kind !== 'all' && pathKind(path) !== kind) return false
    const src = nodeId(path.src)
    const dst = nodeId(path.dst)
    if (focus && focus !== src && focus !== dst) return false
    if (terms.length) {
      const haystack = [src, dst, pathSource(path)].join(' ').toLowerCase()
      if (!terms.every((term) => haystack.includes(term) || matchesPort(path, term))) return false
    }
    visible.add(src)
    visible.add(dst)
    return true
  }
  const edges = graph.edges.filter(match)
  const denied = graph.denied?.filter(match)
  const nodes = graph.nodes.filter(({ workload }) => {
    const id = nodeId(workload)
    return visible.has(id) || id === focus || (!focus && kind === 'all' && terms.every((term) => id.toLowerCase().includes(term)))
  })
  return { ...graph, nodes, edges, denied }
}
