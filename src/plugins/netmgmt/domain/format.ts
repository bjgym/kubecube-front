import { msg } from '@/shell/i18n/messages'
// Display formatting shared by the views. Pure functions only, so the copy rules are
// unit-testable without mounting a component.
import type { ConnectivityPorts, ExposureEntry, PortRange, WorkloadRef } from './types'

/** Render one port range: `80` or `80-90`. */
export function formatPortRange(range: PortRange): string {
  return range.to !== undefined && range.to !== range.from ? `${range.from}-${range.to}` : String(range.from)
}

/** Render the allowed connectivity of one pair: `TCP 80, 443-445；全部端口`. */
export function formatPorts(ports: ConnectivityPorts[] | undefined): string {
  if (!ports || ports.length === 0) {
    return msg('无')
  }
  const parts = ports.map((entry) => {
    const protocol = entry.protocol === '*' ? msg('全部协议') : entry.protocol || 'TCP'
    if (entry.allPorts) {
      return msg('{{0}} 全部端口', protocol)
    }
    if (!entry.ports?.length) return msg('无')
    return `${protocol} ${entry.ports.map(formatPortRange).join(', ')}`
  })
  return parts.join(msg('；'))
}

/** Render a workload identity as `Kind 命名空间/名称`. */
export function formatWorkload(ref: WorkloadRef | null | undefined): string {
  if (!ref) {
    return msg('未知')
  }
  const kind = ref.kind || msg('工作负载')
  if (!ref.namespace) {
    return `${kind} ${ref.name || msg('未知')}`
  }
  return `${kind} ${ref.namespace}/${ref.name || msg('未知')}`
}

/** Render a label selector map as `k=v, k2=v2`; empty maps are the whole-scope selector. */
export function formatLabelSelector(labels: Record<string, string> | undefined): string {
  if (!labels || Object.keys(labels).length === 0) {
    return msg('全部')
  }
  return Object.entries(labels)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${key}=${value}`)
    .join(', ')
}

/** A digest is only ever displayed shortened; the full value is never needed in the UI. */
export function formatDigest(value: string, length = 16): string {
  if (!value) {
    return '—'
  }
  return value.length <= length ? value : `${value.slice(0, length)}…`
}

/** One-line selector summary for a NetworkPolicy list row. */
export function formatPolicySelector(summary: { podSelector: string; policyTypes: string[] }): string {
  const selector = summary.podSelector || msg('全部 Pod')
  const types = summary.policyTypes.length > 0 ? summary.policyTypes.join(' / ') : msg('未声明')
  return `${selector} · ${types}`
}

/** One exposure direction: who it is open to and on which ports. */
export function formatExposureEntry(entry: ExposureEntry): string {
  let target: string
  if (entry.entireCluster) {
    target = msg('整个集群')
  } else {
    const parts: string[] = []
    if (entry.namespaceLabel) {
      parts.push(msg('命名空间标签 {{0}}', formatLabelSelector(entry.namespaceLabel)))
    }
    if (entry.podLabel) {
      parts.push(msg('Pod 标签 {{0}}', formatLabelSelector(entry.podLabel)))
    }
    target = parts.length > 0 ? parts.join(' / ') : msg('无法解释的来源')
  }
  return `${target} · ${formatPorts(entry.ports)}`
}
