// The policy editor model. A NetworkPolicy is authored either in a form (the common shape:
// pod selector, policy types, ingress/egress rules with peers and ports) or, when the current
// object uses selector expressions the form cannot represent, in raw JSON so nothing is
// silently dropped. Everything here is pure and unit-tested.
import { asRecord, asString, asStrings, asStringMap, asArray } from './normalize'
import { formatLabelSelector } from './format'

export type LabelEntry = { key: string; value: string }
export type PolicyType = 'Ingress' | 'Egress'
export type PeerType = 'all' | 'namespace' | 'pod' | 'ipblock'
export type RuleDirection = 'ingress' | 'egress'

export interface PeerDraft {
  type: PeerType
  namespaceLabels: LabelEntry[]
  podLabels: LabelEntry[]
  cidr: string
  except: string
}

export interface PortDraft {
  protocol: 'TCP' | 'UDP' | 'SCTP'
  port: string
  endPort: string
}

export interface RuleDraft {
  peers: PeerDraft[]
  ports: PortDraft[]
}

export interface PolicyDraft {
  name: string
  namespace: string
  labels: LabelEntry[]
  annotations: LabelEntry[]
  podSelector: LabelEntry[]
  policyTypes: PolicyType[]
  ingress: RuleDraft[]
  egress: RuleDraft[]
}

export interface DraftParseResult {
  draft: PolicyDraft
  /** Fields the form cannot represent (selector expressions, unknown rule shapes, ...). */
  unrepresentable: string[]
}

const NAME_PATTERN = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/
const KEY_PATTERN = /^[A-Za-z0-9]([-A-Za-z0-9_.]*[A-Za-z0-9])?$/
const IANA_SVC_NAME = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/
const IPV4_CIDR = /^(\d{1,3}\.){3}\d{1,3}\/\d{1,2}$/
const IPV6_CIDR = /^[0-9a-fA-F:]+\/\d{1,3}$/

export function emptyPeer(type: PeerType = 'all'): PeerDraft {
  return { type, namespaceLabels: [], podLabels: [], cidr: '', except: '' }
}

export function emptyPort(): PortDraft {
  return { protocol: 'TCP', port: '', endPort: '' }
}

export function emptyRule(): RuleDraft {
  return { peers: [emptyPeer()], ports: [] }
}

export function emptyDraft(namespace: string): PolicyDraft {
  return {
    name: '',
    namespace,
    labels: [],
    annotations: [],
    podSelector: [],
    policyTypes: ['Ingress'],
    ingress: [emptyRule()],
    egress: [],
  }
}

function entriesToMap(entries: LabelEntry[]): Record<string, string> {
  const result: Record<string, string> = {}
  for (const entry of entries) {
    const key = entry.key.trim()
    if (key) {
      result[key] = entry.value.trim()
    }
  }
  return result
}

function mapToEntries(map: Record<string, string> | undefined): LabelEntry[] {
  if (!map) {
    return []
  }
  return Object.entries(map)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => ({ key, value }))
}

function portValue(port: string): number | string {
  const trimmed = port.trim()
  const numeric = Number(trimmed)
  return Number.isInteger(numeric) && numeric > 0 ? numeric : trimmed
}

function ruleToJson(rule: RuleDraft, direction: RuleDirection): Record<string, unknown> {
  const selectorKey = direction === 'ingress' ? 'from' : 'to'
  const peers = rule.peers.map((peer) => {
    switch (peer.type) {
      case 'namespace':
        return { namespaceSelector: { matchLabels: entriesToMap(peer.namespaceLabels) } }
      case 'pod':
        return { podSelector: { matchLabels: entriesToMap(peer.podLabels) } }
      case 'ipblock': {
        const ipBlock: Record<string, unknown> = { cidr: peer.cidr.trim() }
        const except = peer.except
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean)
        if (except.length > 0) {
          ipBlock.except = except
        }
        return { ipBlock }
      }
      default:
        return {}
    }
  })
  const result: Record<string, unknown> = { [selectorKey]: peers }
  if (rule.ports.length > 0) {
    result.ports = rule.ports.map((port) => {
      const item: Record<string, unknown> = {
        protocol: port.protocol,
        port: portValue(port.port),
      }
      if (port.endPort.trim()) {
        item.endPort = Number(port.endPort.trim())
      }
      return item
    })
  }
  return result
}

/** Convert the form draft into the NetworkPolicy candidate object posted to /impact. */
export function draftToCandidate(draft: PolicyDraft): Record<string, unknown> {
  const spec: Record<string, unknown> = {
    podSelector: { matchLabels: entriesToMap(draft.podSelector) },
    policyTypes: draft.policyTypes,
  }
  if (draft.ingress.length > 0) {
    spec.ingress = draft.ingress.map((rule) => ruleToJson(rule, 'ingress'))
  }
  if (draft.egress.length > 0) {
    spec.egress = draft.egress.map((rule) => ruleToJson(rule, 'egress'))
  }
  const metadata: Record<string, unknown> = {
    name: draft.name.trim(),
    namespace: draft.namespace.trim(),
  }
  const labels = entriesToMap(draft.labels)
  const annotations = entriesToMap(draft.annotations)
  if (Object.keys(labels).length > 0) {
    metadata.labels = labels
  }
  if (Object.keys(annotations).length > 0) {
    metadata.annotations = annotations
  }
  return {
    apiVersion: 'networking.k8s.io/v1',
    kind: 'NetworkPolicy',
    metadata,
    spec,
  }
}

/** Machine-readable validation errors, each already in Chinese product copy. */
export function validateDraft(draft: PolicyDraft): string[] {
  const errors: string[] = []
  const name = draft.name.trim()
  if (!name) {
    errors.push('策略名称不能为空。')
  } else if (!NAME_PATTERN.test(name) || name.length > 63) {
    errors.push('策略名称必须是小写 DNS-1123 名称（可含数字和连字符，最长 63 字符）。')
  }
  if (!draft.namespace.trim()) {
    errors.push('命名空间不能为空。')
  }
  const selectorErrors = validateLabelEntries(draft.podSelector, 'Pod 选择器')
  errors.push(...selectorErrors)
  errors.push(...validateLabelEntries(draft.labels, '标签'))
  errors.push(...validateLabelEntries(draft.annotations, '注解'))
  if (draft.policyTypes.length === 0) {
    errors.push('至少选择一种策略类型（Ingress 或 Egress）。')
  }
  if (draft.ingress.length > 0 && !draft.policyTypes.includes('Ingress')) {
    errors.push('已填写入站规则，但未启用 Ingress 策略类型。')
  }
  if (draft.egress.length > 0 && !draft.policyTypes.includes('Egress')) {
    errors.push('已填写出站规则，但未启用 Egress 策略类型。')
  }
  draft.ingress.forEach((rule, index) => {
    errors.push(...validateRule(rule, `入站规则 ${index + 1}`))
  })
  draft.egress.forEach((rule, index) => {
    errors.push(...validateRule(rule, `出站规则 ${index + 1}`))
  })
  return errors
}

function validateLabelEntries(entries: LabelEntry[], label: string): string[] {
  const errors: string[] = []
  const seen = new Set<string>()
  for (const entry of entries) {
    const key = entry.key.trim()
    const value = entry.value.trim()
    if (!key && !value) {
      errors.push(`${label}存在空键值对。`)
      continue
    }
    if (!key) {
      errors.push(`${label}的键不能为空（值 ${value}）。`)
      continue
    }
    if (!KEY_PATTERN.test(key)) {
      errors.push(`${label}键「${key}」不是合法的标签键。`)
    }
    if (seen.has(key)) {
      errors.push(`${label}键「${key}」重复。`)
    }
    seen.add(key)
    if (value.length > 63) {
      errors.push(`${label}值「${value}」超过 63 字符。`)
    }
  }
  return errors
}

function validateRule(rule: RuleDraft, label: string): string[] {
  const errors: string[] = []
  if (rule.peers.length === 0) {
    errors.push(`${label}至少需要一个来源/目标。`)
  }
  rule.peers.forEach((peer, index) => {
    const peerLabel = `${label}的第 ${index + 1} 个来源/目标`
    switch (peer.type) {
      case 'namespace':
        if (Object.keys(entriesToMap(peer.namespaceLabels)).length === 0) {
          errors.push(`${peerLabel}选择了命名空间但未填写标签，请改为「全部」或补充标签。`)
        }
        errors.push(...validateLabelEntries(peer.namespaceLabels, `${peerLabel}标签`))
        break
      case 'pod':
        if (Object.keys(entriesToMap(peer.podLabels)).length === 0) {
          errors.push(`${peerLabel}选择了 Pod 但未填写标签，请改为「全部」或补充标签。`)
        }
        errors.push(...validateLabelEntries(peer.podLabels, `${peerLabel}标签`))
        break
      case 'ipblock': {
        const cidr = peer.cidr.trim()
        if (!IPV4_CIDR.test(cidr) && !IPV6_CIDR.test(cidr)) {
          errors.push(`${peerLabel}的 IP 段不是合法 CIDR（示例 10.0.0.0/8）。`)
        }
        const except = peer.except
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean)
        for (const item of except) {
          if (!IPV4_CIDR.test(item) && !IPV6_CIDR.test(item)) {
            errors.push(`${peerLabel}的 except 段「${item}」不是合法 CIDR。`)
          }
        }
        break
      }
      default:
        break
    }
  })
  rule.ports.forEach((port, index) => {
    const portLabel = `${label}的第 ${index + 1} 个端口`
    const value = port.port.trim()
    if (!value) {
      errors.push(`${portLabel}不能为空。`)
      return
    }
    const numeric = Number(value)
    if (/^\d+$/.test(value)) {
      if (!Number.isInteger(numeric) || numeric < 1 || numeric > 65535) {
        errors.push(`${portLabel}必须是 1-65535 的数字。`)
      }
    } else if (!IANA_SVC_NAME.test(value) || value.length > 15) {
      errors.push(`${portLabel}必须是把端口号或合法的端口名。`)
    }
    if (port.endPort.trim()) {
      const end = Number(port.endPort.trim())
      if (!/^\d+$/.test(port.endPort.trim()) || !Number.isInteger(end) || end < 1 || end > 65535) {
        errors.push(`${portLabel}的结束端口必须是 1-65535 的数字。`)
      } else if (/^\d+$/.test(value) && end < numeric) {
        errors.push(`${portLabel}的结束端口不能小于起始端口。`)
      }
      if (!/^\d+$/.test(value)) {
        errors.push(`${portLabel}使用端口名时不能设置结束端口。`)
      }
    }
  })
  return errors
}

/** Parse a raw candidate JSON document from the advanced editor mode. */
export function parseCandidateJson(text: string): { candidate: Record<string, unknown> } | { error: string } {
  let value: unknown
  try {
    value = JSON.parse(text) as unknown
  } catch {
    return { error: 'JSON 解析失败，请检查括号、引号和逗号。' }
  }
  const candidate = asRecord(value)
  if (asString(candidate.apiVersion) !== 'networking.k8s.io/v1') {
    return { error: '候选对象的 apiVersion 必须为 networking.k8s.io/v1。' }
  }
  if (asString(candidate.kind) !== 'NetworkPolicy') {
    return { error: '候选对象的 kind 必须为 NetworkPolicy。' }
  }
  const metadata = asRecord(candidate.metadata)
  if (!asString(metadata.name).trim()) {
    return { error: '候选对象缺少 metadata.name。' }
  }
  if (!asRecord(candidate.spec) || Object.keys(asRecord(candidate.spec)).length === 0) {
    return { error: '候选对象缺少 spec。' }
  }
  return { candidate }
}

const PEER_KEYS = ['podSelector', 'namespaceSelector', 'ipBlock'] as const

/** Convert a current NetworkPolicy object into the form draft, flagging what it cannot hold. */
export function draftFromObject(object: Record<string, unknown>, fallbackNamespace: string): DraftParseResult {
  const unrepresentable: string[] = []
  const metadata = asRecord(object.metadata)
  const spec = asRecord(object.spec)
  const podSelector = asRecord(spec.podSelector)
  if (asArray<unknown>(podSelector.matchExpressions).length > 0) {
    unrepresentable.push('spec.podSelector.matchExpressions')
  }
  const ingress: RuleDraft[] = []
  const egress: RuleDraft[] = []
  const readRules = (raw: unknown, direction: RuleDirection, target: RuleDraft[]): void => {
    asArray<unknown>(raw).forEach((ruleValue, index) => {
      const rule = asRecord(ruleValue)
      const rest = Object.keys(rule).filter((key) => key !== 'ports' && key !== (direction === 'ingress' ? 'from' : 'to'))
      if (rest.length > 0) {
        unrepresentable.push(`${direction === 'ingress' ? 'ingress' : 'egress'}[${index}].${rest.join(',')}`)
      }
      const peers: PeerDraft[] = []
      const rawPeers = asArray<unknown>(rule[direction === 'ingress' ? 'from' : 'to'])
      if (rawPeers.length === 0) {
        // An omitted peer list allows every source/target.
        peers.push(emptyPeer('all'))
      }
      rawPeers.forEach((peerValue) => {
        const peer = asRecord(peerValue)
        const peerKeys = Object.keys(peer)
        if (peerKeys.length === 0) {
          peers.push(emptyPeer('all'))
          return
        }
        if (peerKeys.length !== 1 || !PEER_KEYS.includes(peerKeys[0] as (typeof PEER_KEYS)[number])) {
          unrepresentable.push(`${direction}[${index}] 的来源/目标形状`)
          return
        }
        if (peerKeys[0] === 'ipBlock') {
          const ipBlock = asRecord(peer.ipBlock)
          peers.push({
            ...emptyPeer('ipblock'),
            cidr: asString(ipBlock.cidr),
            except: asStrings(ipBlock.except).join(', '),
          })
          return
        }
        const selector = asRecord(peer[peerKeys[0]])
        if (asArray<unknown>(selector.matchExpressions).length > 0) {
          unrepresentable.push(`${direction}[${index}].${peerKeys[0]}.matchExpressions`)
        }
        const labels = mapToEntries(asStringMap(selector.matchLabels))
        // An empty selector (`podSelector: {}` / `namespaceSelector: {}`) selects everything;
        // map it to the "all" peer so the round-trip stays semantically identical.
        if (labels.length === 0) {
          peers.push(emptyPeer('all'))
          return
        }
        peers.push({
          ...emptyPeer(peerKeys[0] === 'podSelector' ? 'pod' : 'namespace'),
          ...(peerKeys[0] === 'podSelector' ? { podLabels: labels } : { namespaceLabels: labels }),
        })
      })
      const ports: PortDraft[] = asArray<unknown>(rule.ports).map((portValue) => {
        const port = asRecord(portValue)
        const rawPort = port.port
        return {
          protocol: (['TCP', 'UDP', 'SCTP'] as const).includes(port.protocol as 'TCP') ? (port.protocol as 'TCP') : 'TCP',
          port: typeof rawPort === 'number' ? String(rawPort) : asString(rawPort),
          endPort: typeof port.endPort === 'number' ? String(port.endPort) : '',
        }
      })
      if (ports.length === 0) {
        target.push({ peers, ports: [] })
      } else {
        target.push({ peers, ports })
      }
    })
  }
  readRules(spec.ingress, 'ingress', ingress)
  readRules(spec.egress, 'egress', egress)
  const policyTypes = asStrings(spec.policyTypes).filter((item): item is PolicyType => item === 'Ingress' || item === 'Egress')
  return {
    draft: {
      name: asString(metadata.name),
      namespace: asString(metadata.namespace, fallbackNamespace),
      labels: mapToEntries(asStringMap(metadata.labels)),
      annotations: mapToEntries(asStringMap(metadata.annotations)),
      podSelector: mapToEntries(asStringMap(podSelector.matchLabels)),
      policyTypes: policyTypes.length > 0 ? policyTypes : ['Ingress'],
      ingress,
      egress,
    },
    unrepresentable,
  }
}

/** Human-readable summary of the draft, used in the editor header. */
export function describeDraft(draft: PolicyDraft): string {
  const selector = formatLabelSelector(entriesToMap(draft.podSelector))
  return `Pod 选择器：${selector} · ${draft.policyTypes.join(' / ') || '未声明'}`
}
