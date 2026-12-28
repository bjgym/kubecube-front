import { msg } from '@/shell/i18n/messages'
import { asArray, asRecord } from './normalize'
import { nodeId } from './paths'
import { compileSelector, policyDirections, readPolicy } from './policy-reader'
import type { DiagnosisSeed, NamespaceInfo, PolicyListItem, WorkloadItem, WorkloadRef } from './types'

export type Direction = 'ingress' | 'egress'
export interface AccessLine {
  direction: Direction
  from: string
  to: string
  ports: string[]
  peerTerms?: string[]
  seed?: DiagnosisSeed
}

export function groupWorkloads(workloads: WorkloadItem[], namespaces: NamespaceInfo[] = []) {
  const byNamespace = new Map<string, WorkloadItem[]>()
  for (const item of workloads) {
    const key = item.workload.namespace
    if (!byNamespace.has(key)) byNamespace.set(key, [])
    byNamespace.get(key)!.push(item)
  }
  const labels = new Map(namespaces.map((ns) => [ns.name, ns.labels]))
  return { byNamespace, labels }
}

type Groups = ReturnType<typeof groupWorkloads>
export function selectPods(items: WorkloadItem[], selector: unknown) {
  const matches = compileSelector(selector)
  return items.flatMap((item) => {
    const pods = item.pods.filter((p) => matches(p.labels))
    return pods.length ? [{ ...item, pods, partial: pods.length !== item.pods.length }] : []
  })
}

function peerWorkloads(peer: Record<string, unknown>, namespace: string, groups: Groups) {
  if (peer.ipBlock || (peer.namespaceSelector == null && peer.podSelector == null)) return []
  if (peer.namespaceSelector == null) return selectPods(groups.byNamespace.get(namespace) ?? [], peer.podSelector)
  // Namespace-scoped inventories cannot prove uniqueness across namespaces.
  if ([...groups.byNamespace.keys()].some((ns) => !groups.labels.has(ns) || !groups.labels.get(ns))) return []
  const valid = compileSelector(peer.namespaceSelector)
  return [...groups.byNamespace].flatMap(([ns, items]) => {
    const labels = groups.labels.get(ns)
    if (!labels || !valid(labels)) return []
    return selectPods(items, peer.podSelector)
  })
}

export function summarizeAccess(item: PolicyListItem, groups: Groups | undefined) {
  const { spec, namespace, ruleSummary } = item
  const target =
    ruleSummary.podSelector === '<invalid selector>' ? msg('选择条件无法解析') : ruleSummary.podSelector || msg('本空间全部 Pod')
  const lines: AccessLine[] = []
  const search = [namespace, item.name, target]
  const noDetails = { item, target, lines, search, matches: undefined }
  if (!spec) return noDetails
  const policy = readPolicy({ spec })
  const matches = groups ? selectPods(groups.byNamespace.get(namespace) ?? [], spec.podSelector) : undefined
  const targets = matches?.map((m) => m.workload) ?? []
  const display = (w: WorkloadRef) => (w.namespace === namespace ? w.name : w.namespace + '/' + w.name)
  search.push(...targets.map(nodeId), policy.target)
  const subject = matches?.length === 1 && !matches[0].partial && Object.keys(asRecord(spec.podSelector)).length ? targets[0] : undefined
  const selected = subject ? display(subject) : target
  for (const direction of ['ingress', 'egress'] as const) {
    const { active, rules } = policy[direction]
    if (!active) continue
    const incoming = direction === 'ingress'
    const raw = asArray<unknown>(spec[direction])
    if (!rules.length) lines.push({ direction, from: incoming ? '' : selected, to: incoming ? selected : '', ports: [] })
    rules.forEach((rule, index) => {
      const entry = asRecord(raw[index])
      const peers = asArray<unknown>(entry[incoming ? 'from' : 'to'])
      const resolved = groups ? peers.flatMap((peer) => peerWorkloads(asRecord(peer), namespace, groups)) : []
      const unique = [...new Map(resolved.map(({ workload: w }) => [nodeId(w), w])).values()]
      const criteria = asRecord(peers[0])
      const other =
        resolved.length === 1 &&
        !resolved[0].partial &&
        peers.length === 1 &&
        Object.keys(asRecord(criteria.podSelector)).length &&
        (criteria.namespaceSelector == null || Object.keys(asRecord(criteria.namespaceSelector)).length)
          ? unique[0]
          : undefined
      const peer = other ? display(other) : rule.peers.join(' ' + msg('或') + ' ')
      const seed: DiagnosisSeed = incoming ? { from: other, to: subject } : { from: subject, to: other }
      const ports = asArray<unknown>(entry.ports)
      const port = asRecord(ports[0])
      if (ports.length === 1 && !port.endPort && port.port != null) {
        seed.port = String(port.port)
        seed.protocol = String(port.protocol ?? 'TCP')
      }
      lines.push({
        direction,
        from: incoming ? peer : selected,
        to: incoming ? selected : peer,
        ports: rule.ports,
        peerTerms: [...rule.peers, ...unique.map(nodeId)],
        seed: subject || other ? seed : undefined,
      })
    })
  }
  return { item, lines, search, target, matches }
}

export function filterAccess(row: ReturnType<typeof summarizeAccess>, keyword: string, direction: Direction | 'all') {
  const { policyTypes, egressRuleCount } = row.item.ruleSummary
  if (direction !== 'all' && !policyDirections(policyTypes, egressRuleCount)[direction]) return []
  if (direction === 'all' && !keyword.trim()) return [row]
  const index = row.search.join(' ').toLowerCase()
  const terms = keyword
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((term) => !index.includes(term))
  if (!row.lines.length) return terms.length ? [] : [row]
  // Match peers and ports on the same rule. Keep the other rules available in the detail view.
  const match = row.lines.findIndex((line) => {
    if (direction !== 'all' && line.direction !== direction) return false
    const fields = [...(line.peerTerms ?? []), ...line.ports].join(' ').toLowerCase()
    return terms.every((term) => {
      if (fields.includes(term)) return true
      if (!/^\d+$/.test(term)) return false
      return line.ports.some((port) => {
        const range = port.match(/ (\d+)–(\d+)$/)
        return range && Number(term) >= Number(range[1]) && Number(term) <= Number(range[2])
      })
    })
  })
  if (match < 0) return []
  if (match === 0) return [row]
  return [{ ...row, lines: [row.lines[match], ...row.lines.slice(0, match), ...row.lines.slice(match + 1)] }]
}

export function policiesForWorkload(item: WorkloadItem, policies: PolicyListItem[]) {
  const ingress: { policy: PolicyListItem; pods: string[] }[] = []
  const egress: typeof ingress = []
  let incomplete = false
  for (const policy of policies) {
    if (policy.namespace !== item.workload.namespace) continue
    if (!policy.spec) {
      incomplete = true
      continue
    }
    const test = compileSelector(policy.spec.podSelector)
    const pods = item.pods.filter((p) => test(p.labels)).map((p) => p.name)
    if (!pods.length) continue
    const dir = policyDirections(policy.ruleSummary.policyTypes, policy.ruleSummary.egressRuleCount)
    if (dir.ingress) ingress.push({ policy, pods })
    if (dir.egress) egress.push({ policy, pods })
  }
  return { ingress, egress, incomplete }
}
