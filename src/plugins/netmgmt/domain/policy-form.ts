import { msg } from '@/shell/i18n/messages'
// The policy editor model. A NetworkPolicy is authored either in a form (the common shape:
// pod selector, policy types, ingress/egress rules with peers and ports) or, when the current
// object uses selector expressions the form cannot represent, in raw JSON so nothing is
// silently dropped. Everything here is pure and unit-tested.
import { asRecord, asString, asStrings, asStringMap, asArray } from './normalize'
import type { PolicyRef } from './types'

export type LabelEntry = { key: string; value: string }
export type PolicyType = 'Ingress' | 'Egress'
export type PeerType = 'all' | 'namespace' | 'pod' | 'combined' | 'ipblock'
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
  allPorts?: boolean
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

const DNS_LABEL = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/
const KEY_PATTERN = /^[A-Za-z0-9]([-A-Za-z0-9_.]*[A-Za-z0-9])?$/
const IANA_SVC_NAME = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/
const IPV4_CIDR = /^(\d{1,3}\.){3}\d{1,3}\/\d{1,2}$/
const IPV6_CIDR = /^[0-9a-fA-F:]+\/\d{1,3}$/

export function dnsName(value: string) {
  return value.length <= 253 && value.split('.').every((label) => DNS_LABEL.test(label))
}

function validLabelKey(key: string) {
  const parts = key.split('/')
  const name = parts.pop() ?? ''
  return name.length <= 63 && KEY_PATTERN.test(name) && (!parts.length || (parts.length === 1 && dnsName(parts[0])))
}

export function emptyPeer(type: PeerType = 'pod'): PeerDraft {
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
    ingress: [],
    egress: [],
  }
}

export const policyTemplates = [
  {
    key: 'isolate',
    get label() {
      return msg('默认隔离入站')
    },
  },
  {
    key: 'local',
    get label() {
      return msg('同空间互访')
    },
  },
  {
    key: 'specific',
    get label() {
      return msg('指定来源与端口')
    },
  },
  {
    key: 'both',
    get label() {
      return msg('默认隔离双向')
    },
  },
] as const

export function applyTemplate(draft: PolicyDraft, key: (typeof policyTemplates)[number]['key']): PolicyDraft {
  const next: PolicyDraft = { ...draft, policyTypes: key === 'both' ? ['Ingress', 'Egress'] : ['Ingress'], ingress: [], egress: [] }
  if (key === 'local') next.ingress = [emptyRule()]
  if (key === 'specific') {
    next.ingress = [
      {
        peers: [
          {
            ...emptyPeer('combined'),
            namespaceLabels: [{ key: 'kubernetes.io/metadata.name', value: draft.namespace }],
            podLabels: [{ key: 'app', value: '' }],
          },
        ],
        ports: [{ ...emptyPort(), port: '443' }],
      },
    ]
  }
  return next
}

function entriesToMap(entries: LabelEntry[]): Record<string, string> {
  const result: Record<string, string> = {}
  for (const entry of entries) {
    const key = entry.key.trim()
    if (key) {
      result[key] = entry.value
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
  return /^\d+$/.test(trimmed) && Number.isInteger(numeric) && numeric > 0 ? numeric : trimmed
}

function ruleToJson(rule: RuleDraft, direction: RuleDirection): Record<string, unknown> {
  const selectorKey = direction === 'ingress' ? 'from' : 'to'
  const selector = (entries: LabelEntry[]) => (entries.length ? { matchLabels: entriesToMap(entries) } : {})
  const peers = rule.peers.map((peer) => {
    switch (peer.type) {
      case 'namespace':
        return { namespaceSelector: selector(peer.namespaceLabels) }
      case 'pod':
        return { podSelector: selector(peer.podLabels) }
      case 'combined':
        return { namespaceSelector: selector(peer.namespaceLabels), podSelector: selector(peer.podLabels) }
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
        return null
    }
  })
  // An unrestricted rule omits from/to. A [{}] peer is not valid Kubernetes.
  const result: Record<string, unknown> = peers.includes(null) ? {} : { [selectorKey]: peers }
  if (rule.ports.length > 0) {
    result.ports = rule.ports.map((port) => {
      if (port.allPorts) return { protocol: port.protocol }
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
    errors.push(msg('策略名称不能为空。'))
  } else if (!dnsName(name)) {
    errors.push(msg('策略名称应为小写 DNS 子域名，可含数字、点和连字符，最长 253 字符。'))
  }
  if (!draft.namespace.trim()) {
    errors.push(msg('命名空间不能为空。'))
  }
  const selectorErrors = validateLabelEntries(draft.podSelector, msg('Pod 选择器'))
  errors.push(...selectorErrors)
  errors.push(...validateLabelEntries(draft.labels, msg('标签')))
  errors.push(...validateLabelEntries(draft.annotations, msg('注解'), 'annotation'))
  if (draft.policyTypes.length === 0) {
    errors.push(msg('至少选择一种策略类型（Ingress 或 Egress）。'))
  }
  if (draft.ingress.length > 0 && !draft.policyTypes.includes('Ingress')) {
    errors.push(msg('已填写入站规则，但未启用 Ingress 策略类型。'))
  }
  if (draft.egress.length > 0 && !draft.policyTypes.includes('Egress')) {
    errors.push(msg('已填写出站规则，但未启用 Egress 策略类型。'))
  }
  draft.ingress.forEach((rule, index) => {
    errors.push(...validateRule(rule, msg('入站规则 {{0}}', index + 1)))
  })
  draft.egress.forEach((rule, index) => {
    errors.push(...validateRule(rule, msg('出站规则 {{0}}', index + 1)))
  })
  return errors
}

function validateLabelEntries(entries: LabelEntry[], label: string, kind: 'label' | 'annotation' = 'label'): string[] {
  const errors: string[] = []
  const seen = new Set<string>()
  for (const entry of entries) {
    const key = entry.key.trim()
    const value = entry.value
    if (!key && !value) {
      errors.push(msg('{{0}}存在空键值对。', label))
      continue
    }
    if (!key) {
      errors.push(msg('{{0}}的键不能为空（值 {{1}}）。', label, value))
      continue
    }
    if (!validLabelKey(key)) {
      errors.push(msg('{{0}}键「{{1}}」不是合法的标签键。', label, key))
    }
    if (seen.has(key)) {
      errors.push(msg('{{0}}键「{{1}}」重复。', label, key))
    }
    seen.add(key)
    if (kind === 'label' && value && (value.length > 63 || !KEY_PATTERN.test(value))) {
      errors.push(msg('{{0}}「{{1}}」的值需符合标签格式且不超过 63 字符。', label, key))
    }
  }
  return errors
}

export function portProblem(port: string, label = '') {
  const value = port.trim()
  if (!value) return msg('{{0}}不能为空。', label)
  if (/^\d+$/.test(value)) {
    if (Number(value) < 1 || Number(value) > 65535) return msg('{{0}}必须是 1-65535 的数字。', label)
  } else if (!IANA_SVC_NAME.test(value) || value.includes('--') || value.length > 15) {
    return msg('{{0}}必须是端口号或合法的端口名。', label)
  }
  return ''
}

function validateRule(rule: RuleDraft, label: string): string[] {
  const errors: string[] = []
  if (rule.peers.length === 0) {
    errors.push(msg('{{0}}至少需要一个来源/目标。', label))
  }
  if (rule.peers.length > 1 && rule.peers.some((peer) => peer.type === 'all')) {
    errors.push(msg('{{0}}的「不限」已包含所有来源或目标，请移除多余条件。', label))
  }
  rule.peers.forEach((peer, index) => {
    const peerLabel = msg('{{0}}的第 {{1}} 个来源/目标', label, index + 1)
    switch (peer.type) {
      case 'namespace':
      case 'pod':
      case 'combined':
        if (peer.type !== 'pod') errors.push(...validateLabelEntries(peer.namespaceLabels, msg('{{0}}命名空间标签', peerLabel)))
        if (peer.type !== 'namespace') errors.push(...validateLabelEntries(peer.podLabels, msg('{{0}} Pod 标签', peerLabel)))
        break
      case 'ipblock': {
        const cidr = peer.cidr.trim()
        if (!IPV4_CIDR.test(cidr) && !IPV6_CIDR.test(cidr)) {
          errors.push(msg('{{0}}的 IP 段不是合法 CIDR（示例 10.0.0.0/8）。', peerLabel))
        }
        const except = peer.except
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean)
        for (const item of except) {
          if (!IPV4_CIDR.test(item) && !IPV6_CIDR.test(item)) {
            errors.push(msg('{{0}}的 except 段「{{1}}」不是合法 CIDR。', peerLabel, item))
          }
        }
        break
      }
      default:
        break
    }
  })
  rule.ports.forEach((port, index) => {
    if (port.allPorts) return
    const portLabel = msg('{{0}}的第 {{1}} 个端口', label, index + 1)
    const value = port.port.trim()
    const problem = portProblem(value, portLabel)
    if (problem) errors.push(problem)
    if (!value) return
    const numeric = Number(value)
    if (port.endPort.trim()) {
      const end = Number(port.endPort.trim())
      if (!/^\d+$/.test(port.endPort.trim()) || !Number.isInteger(end) || end < 1 || end > 65535) {
        errors.push(msg('{{0}}的结束端口必须是 1-65535 的数字。', portLabel))
      } else if (/^\d+$/.test(value) && end < numeric) {
        errors.push(msg('{{0}}的结束端口不能小于起始端口。', portLabel))
      }
      if (!/^\d+$/.test(value)) {
        errors.push(msg('{{0}}使用端口名时不能设置结束端口。', portLabel))
      }
    }
  })
  return errors
}

/** Bind a pasted document to the selected workspace before deriving the preview target. */
export function parseCandidateJson(
  text: string,
  scope?: { namespace: string; name?: string },
): { candidate: Record<string, unknown>; target: PolicyRef } | { error: string } {
  let value: unknown
  try {
    value = JSON.parse(text) as unknown
  } catch {
    return { error: msg('JSON 解析失败，请检查括号、引号和逗号。') }
  }
  const candidate = asRecord(value)
  if (candidate.apiVersion !== 'networking.k8s.io/v1' || candidate.kind !== 'NetworkPolicy')
    return { error: msg('请使用 networking.k8s.io/v1 的 NetworkPolicy 对象。') }
  const metadata = asRecord(candidate.metadata)
  const name = asString(metadata.name)
  if (!dnsName(name)) return { error: msg('请在 metadata.name 中填写有效的策略名称。') }
  if (scope?.name && name !== scope.name) return { error: msg('编辑时不能更改策略名称，请填写 {{0}}。', scope.name) }
  const namespace = metadata.namespace === undefined ? (scope?.namespace ?? '') : asString(metadata.namespace)
  if (scope && namespace !== scope.namespace)
    return { error: msg('策略必须位于当前命名空间 {{0}}，请检查 metadata.namespace。', scope.namespace) }
  if (!Object.keys(asRecord(candidate.spec)).length) return { error: msg('候选对象缺少 spec。') }
  return { candidate: { ...candidate, metadata: { ...metadata, namespace } }, target: { name, namespace } }
}

/** Keep unsupported selector expressions, metadata and rule shapes in the JSON editor. */
export function draftFromObject(object: Record<string, unknown>, fallbackNamespace: string): DraftParseResult {
  const unsupported = new Set<string>()
  const checkKeys = (record: Record<string, unknown>, keys: string[], path: string) => {
    for (const key of Object.keys(record)) if (!keys.includes(key)) unsupported.add(`${path}.${key}`)
  }
  function entries(value: unknown, path: string) {
    const map = asStringMap(value)
    const record = asRecord(value)
    if (value !== undefined && (value !== record || Object.keys(map ?? {}).length !== Object.keys(record).length)) unsupported.add(path)
    return mapToEntries(map)
  }
  function selector(value: unknown, path: string) {
    const record = asRecord(value)
    if (value !== undefined && value !== record) unsupported.add(path)
    checkKeys(record, ['matchLabels'], path)
    return entries(record.matchLabels, path)
  }
  function list(value: unknown, path: string) {
    if (value !== undefined && !Array.isArray(value)) unsupported.add(path)
    return asArray<unknown>(value)
  }
  function readRule(raw: unknown, direction: RuleDirection, index: number): RuleDraft {
    const path = `${direction}[${index}]`
    const rule = asRecord(raw)
    if (rule !== raw) unsupported.add(path)
    const key = direction === 'ingress' ? 'from' : 'to'
    checkKeys(rule, ['ports', key], path)
    const peers = list(rule[key], path).map((rawPeer, i): PeerDraft => {
      const peer = asRecord(rawPeer)
      const peerPath = `${path}.${key}[${i}]`
      checkKeys(peer, ['ipBlock', 'namespaceSelector', 'podSelector'], peerPath)
      const hasNamespace = 'namespaceSelector' in peer
      const hasPod = 'podSelector' in peer
      if ('ipBlock' in peer) {
        if (hasPod || hasNamespace) unsupported.add(peerPath)
        const block = asRecord(peer.ipBlock)
        checkKeys(block, ['cidr', 'except'], peerPath)
        const except = asStrings(block.except)
        if (list(block.except, peerPath).length !== except.length) unsupported.add(peerPath)
        return { ...emptyPeer('ipblock'), cidr: asString(block.cidr), except: except.join(', ') }
      }
      if (!hasNamespace && !hasPod) unsupported.add(peerPath)
      return {
        ...emptyPeer(hasNamespace ? (hasPod ? 'combined' : 'namespace') : 'pod'),
        namespaceLabels: selector(peer.namespaceSelector, `${peerPath}.namespaceSelector`),
        podLabels: selector(peer.podSelector, `${peerPath}.podSelector`),
      }
    })
    if (!peers.length) peers.push(emptyPeer('all'))
    const ports = list(rule.ports, path).map((rawPort, i): PortDraft => {
      const port = asRecord(rawPort)
      const portPath = `${path}.ports[${i}]`
      checkKeys(port, ['port', 'protocol', 'endPort'], portPath)
      const protocol = port.protocol ?? 'TCP'
      if (
        rawPort !== port ||
        (protocol !== 'TCP' && protocol !== 'UDP' && protocol !== 'SCTP') ||
        ('endPort' in port && (typeof port.endPort !== 'number' || typeof port.port !== 'number')) ||
        (typeof port.port === 'string' && /^\d+$/.test(port.port.trim())) ||
        ('port' in port && typeof port.port !== 'number' && typeof port.port !== 'string')
      )
        unsupported.add(portPath)
      return {
        protocol: protocol as PortDraft['protocol'],
        port: typeof port.port === 'number' ? String(port.port) : asString(port.port),
        endPort: typeof port.endPort === 'number' ? String(port.endPort) : '',
        allPorts: !('port' in port),
      }
    })
    return { peers, ports }
  }
  const metadata = asRecord(object.metadata)
  const spec = asRecord(object.spec)
  checkKeys(object, ['apiVersion', 'kind', 'metadata', 'spec'], msg('对象'))
  checkKeys(spec, ['podSelector', 'ingress', 'egress', 'policyTypes'], 'spec')
  checkKeys(
    metadata,
    [
      'name',
      'namespace',
      'labels',
      'annotations',
      'creationTimestamp',
      'generation',
      'managedFields',
      'resourceVersion',
      'uid',
      'selfLink',
    ],
    'metadata',
  )
  const ingress = list(spec.ingress, 'ingress').map((item, i) => readRule(item, 'ingress', i))
  const egress = list(spec.egress, 'egress').map((item, i) => readRule(item, 'egress', i))
  const policyTypes = asStrings(spec.policyTypes).filter((value): value is PolicyType => value === 'Ingress' || value === 'Egress')
  if (list(spec.policyTypes, 'policyTypes').length !== policyTypes.length) unsupported.add('policyTypes')
  const draft: PolicyDraft = {
    name: asString(metadata.name),
    namespace: asString(metadata.namespace, fallbackNamespace),
    labels: entries(metadata.labels, 'metadata.labels'),
    annotations: entries(metadata.annotations, 'metadata.annotations'),
    podSelector: selector(spec.podSelector, 'spec.podSelector'),
    policyTypes: policyTypes.length ? policyTypes : egress.length ? ['Ingress', 'Egress'] : ['Ingress'],
    ingress,
    egress,
  }
  return { draft, unrepresentable: [...unsupported] }
}
