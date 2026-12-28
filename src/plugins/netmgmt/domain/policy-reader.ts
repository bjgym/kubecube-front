import { msg } from '@/shell/i18n/messages'
import type { KubeResource } from '@/types/api'
import { asArray, asRecord, asString, asStrings } from './normalize'
import type { RuleSummary, WorkloadRef } from './types'

type Labels = Record<string, string>

function selectorConditions(raw: unknown) {
  const selector = asRecord(raw)
  const conditions: { text: string; matches: (labels: Labels) => boolean }[] = []
  const unknown = { text: msg('无法解析的选择条件'), matches: () => false }
  if ((raw != null && raw !== selector) || Object.keys(selector).some((key) => key !== 'matchLabels' && key !== 'matchExpressions'))
    return [unknown]
  const pairs = asRecord(selector.matchLabels)
  if (selector.matchLabels != null && pairs !== selector.matchLabels) return [unknown]
  for (const [key, value] of Object.entries(pairs)) {
    if (!key || typeof value !== 'string') return [unknown]
    conditions.push({ text: `${key}=${value || '""'}`, matches: (labels) => Object.hasOwn(labels, key) && labels[key] === value })
  }

  if (selector.matchExpressions != null && !Array.isArray(selector.matchExpressions)) return [unknown]
  for (const expression of asArray<unknown>(selector.matchExpressions)) {
    const { key, operator, values } = asRecord(expression)
    if (typeof key !== 'string' || !key) return [unknown]
    const options = asStrings(values)
    const list = options.map((value) => value || '""').join(msg('、'))
    switch (operator) {
      case 'In':
      case 'NotIn': {
        if (!Array.isArray(values) || !options.length || values.length !== options.length) return [unknown]
        const includes = (labels: Labels) => Object.hasOwn(labels, key) && options.includes(labels[key])
        conditions.push(
          operator === 'In'
            ? { text: msg('{{0}} 属于（{{1}}）', key, list), matches: includes }
            : { text: msg('（{{0}} 不存在或不属于 {{1}}）', key, list), matches: (labels) => !includes(labels) },
        )
        break
      }
      case 'Exists':
      case 'DoesNotExist': {
        if (values != null && (!Array.isArray(values) || values.length)) return [unknown]
        const present = operator === 'Exists'
        conditions.push({
          text: `${key} ${present ? msg('存在') : msg('不存在')}`,
          matches: (labels) => Object.hasOwn(labels, key) === present,
        })
        break
      }
      default:
        return [unknown]
    }
  }
  return conditions
}

export function describeSelector(raw: unknown): string {
  return selectorConditions(raw)
    .map((c) => c.text)
    .join(' ' + msg('且') + ' ')
}

export function compileSelector(raw: unknown) {
  const conditions = selectorConditions(raw)
  return (labels: Labels) => conditions.every((c) => c.matches(labels))
}

export function matchesSelector(raw: unknown, labels: Labels): boolean {
  return compileSelector(raw)(labels)
}

// Kubernetes defaults to Ingress, adding Egress only for a nonempty egress rule list.
export function policyDirections(policyTypes: string[], egressRuleCount: number) {
  return {
    ingress: !policyTypes.length || policyTypes.includes('Ingress'),
    egress: policyTypes.length ? policyTypes.includes('Egress') : egressRuleCount > 0,
  }
}

// Keep one query per namespace so a failed read can be retried independently.
// A queued query may have lost its observer while other requests were in flight.
export function policyListQueue() {
  const waiting: (() => void)[] = []
  let running = 0
  return async function enqueue<T>(signal: AbortSignal, read: () => Promise<T>) {
    if (running < 4) running++
    else await new Promise<void>((resolve) => waiting.push(resolve))
    try {
      signal.throwIfAborted()
      return await read()
    } finally {
      const next = waiting.shift()
      if (next) next()
      else running--
    }
  }
}

function describePeer(raw: unknown): string {
  const peer = asRecord(raw)
  if (peer.ipBlock) {
    const block = asRecord(peer.ipBlock)
    const except = asStrings(block.except)
    return `${asString(block.cidr, msg('未知网段'))}${except.length ? msg('（排除') + ' ' + except.join(msg('、')) + msg('）') : ''}`
  }
  if (peer.podSelector == null && peer.namespaceSelector == null) return msg('无法解析的对端')
  const namespace = describeSelector(peer.namespaceSelector)
  const scope =
    peer.namespaceSelector == null ? msg('本命名空间') : namespace ? msg('满足「{{0}}」的命名空间', namespace) : msg('所有命名空间')
  const pod = describeSelector(peer.podSelector)
  return pod ? msg('{{0}}中的 Pod「{{1}}」', scope, pod) : msg('{{0}}中的{{1}}', scope, msg('全部 Pod'))
}

function describePort(raw: unknown) {
  const { protocol, port, endPort } = asRecord(raw)
  const range =
    port == null
      ? msg('全部端口')
      : typeof port === 'string'
        ? msg('命名端口 {{0}}', port)
        : endPort != null
          ? `${port}–${endPort}`
          : String(port)
  return `${asString(protocol, 'TCP')} ${range}`
}

function readRules(rules: unknown[], field: 'from' | 'to') {
  return rules.map((raw) => {
    const rule = asRecord(raw)
    const peers = asArray<unknown>(rule[field]).map(describePeer)
    const ports = asArray<unknown>(rule.ports).map(describePort)
    return {
      allPeers: !peers.length,
      allPorts: !ports.length,
      peers: peers.length ? peers : [field === 'from' ? msg('所有来源') : msg('所有目标')],
      ports: ports.length ? ports : [msg('所有协议和端口')],
    }
  })
}

export function readPolicy(object: Record<string, unknown>) {
  const spec = asRecord(object.spec)
  const ingress = asArray<unknown>(spec.ingress)
  const egress = asArray<unknown>(spec.egress)
  const directions = policyDirections(asStrings(spec.policyTypes), egress.length)
  const selector = describeSelector(spec.podSelector)
  return {
    allPods: !selector,
    target: selector || msg('本命名空间中的全部 Pod'),
    ingress: { active: directions.ingress, rules: readRules(ingress, 'from') },
    egress: { active: directions.egress, rules: readRules(egress, 'to') },
  }
}

/** A missing direction, zero rules and one unrestricted rule have different effects. */
export function widePolicySummary(object: Record<string, unknown>) {
  const policy = readPolicy(object)
  const reasons: string[] = []
  if (policy.allPods) reasons.push(msg('当前空间全部 Pod'))
  for (const [label, direction] of [
    [msg('入站'), policy.ingress],
    [msg('出站'), policy.egress],
  ] as const) {
    if (!direction.active) continue
    if (!direction.rules.length) {
      reasons.push(msg('{{0}}无允许规则', label))
      continue
    }
    for (const rule of direction.rules) {
      if (rule.allPeers || rule.allPorts)
        reasons.push(
          label + ' · ' + [rule.allPeers ? rule.peers[0] : null, rule.allPorts ? msg('全部端口') : null].filter(Boolean).join(msg('、')),
        )
    }
  }
  return [...new Set(reasons)]
}

export function summarizePolicy(object: Record<string, unknown>): RuleSummary {
  const spec = asRecord(object.spec)
  return {
    podSelector: describeSelector(spec.podSelector),
    policyTypes: asStrings(spec.policyTypes),
    ingressRuleCount: asArray(spec.ingress).length,
    egressRuleCount: asArray(spec.egress).length,
  }
}

export function podWorkload(pod: KubeResource, namespace: string): WorkloadRef {
  const controller = asArray<unknown>(pod.metadata.ownerReferences)
    .map(asRecord)
    .find((ref) => ref.controller === true)
  return controller?.kind && controller.name
    ? { namespace, kind: String(controller.kind), name: String(controller.name) }
    : { namespace, kind: 'Pod', name: pod.metadata.name }
}

// Match the policy's own targets, never its rule peers. Record the overlap per Pod
// because replicas of one controller need not have identical labels.
export function policyTargets(object: Record<string, unknown>, namespace: string, pods: KubeResource[], others: KubeResource[]) {
  const matches = compileSelector(asRecord(object.spec).podSelector)
  const currentName = asRecord(object.metadata).name
  const policies = others
    .filter((p) => p.metadata.namespace === namespace && p.metadata.name !== currentName && p.spec)
    .map((p) => ({
      name: p.metadata.name,
      directions: policyDirections(asStrings(p.spec?.policyTypes), asArray(p.spec?.egress).length),
      matches: compileSelector(p.spec?.podSelector),
    }))
  return pods
    .filter((pod) => pod.metadata.namespace === namespace && matches(pod.metadata.labels ?? {}))
    .map((pod) => ({
      name: pod.metadata.name,
      labels: pod.metadata.labels ?? {},
      workload: podWorkload(pod, namespace),
      hostNetwork: pod.spec?.hostNetwork === true,
      policies: policies.filter((p) => p.matches(pod.metadata.labels ?? {})),
    }))
}
