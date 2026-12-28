import { msg } from '@/shell/i18n/messages'
import { asArray, asRecord, asStrings } from './normalize'
import { nodeId } from './paths'
import {
  draftFromObject,
  draftToCandidate,
  emptyDraft,
  emptyPeer,
  portProblem,
  type RuleDraft,
  validateDraft,
  type LabelEntry,
  type PolicyDraft,
  type PortDraft,
  type RuleDirection,
} from './policy-form'
import { compileSelector, policyDirections, readPolicy } from './policy-reader'
import type { DiagnosisSeed, PolicyDetail, PolicyListItem, WorkloadItem, WorkloadRef } from './types'

export interface WizardValues {
  from?: WorkloadRef
  to?: WorkloadRef
  direction: RuleDirection
  isolate: boolean
  protocol: PortDraft['protocol']
  port: string
  name?: string
  replace?: string
}

export function startWizard(seed?: DiagnosisSeed, direction: RuleDirection = 'ingress'): WizardValues {
  return {
    from: seed?.from,
    to: seed?.to,
    direction,
    isolate: false,
    protocol: seed?.protocol === 'UDP' || seed?.protocol === 'SCTP' ? seed.protocol : 'TCP',
    port: seed?.port ?? '',
  }
}

const volatileLabels = new Set([
  'pod-template-hash',
  'controller-revision-hash',
  'statefulset.kubernetes.io/pod-name',
  'apps.kubernetes.io/pod-index',
  'batch.kubernetes.io/controller-uid',
  'controller-uid',
  'pod-template-generation',
])
const priority = ['app.kubernetes.io/name', 'app', 'app.kubernetes.io/instance', 'app.kubernetes.io/component', 'component']
function rank(key: string) {
  const index = priority.indexOf(key)
  return index < 0 ? priority.length : index
}

// Select every current replica of this workload and no other Pod in its namespace.
// Never fall back to an empty selector or to a single member of a rolling update.
export function selectWorkload(ref: WorkloadRef | undefined, items: WorkloadItem[]) {
  if (!ref) return { error: msg('请选择工作负载。') }
  const own = items.find((item) => nodeId(item.workload) === nodeId(ref))
  if (!own?.pods.length)
    return {
      error:
        ref.kind === 'Deployment' || ref.kind === 'CronJob'
          ? msg('请按当前 Pod 的直接属主选择对应的 {{0}}，并核对实际副本。', ref.kind === 'Deployment' ? 'ReplicaSet' : 'Job')
          : msg('未找到可选的 Pod，请刷新或检查副本。'),
    }
  if (own.pods.some((pod) => pod.hostNetwork)) return { error: msg('包含主机网络 Pod，无法用向导确定作用范围。') }
  const shared = Object.entries(own.pods[0].labels)
    .filter(([key, value]) => key && !volatileLabels.has(key) && own.pods.every((pod) => pod.labels[key] === value))
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
  let others = items.filter((item) => item !== own && item.workload.namespace === ref.namespace).flatMap((item) => item.pods)
  const labels: LabelEntry[] = []
  for (const [key, value] of shared) {
    const matching = others.filter((pod) => pod.labels[key] === value)
    if (matching.length && matching.length === others.length && rank(key) === priority.length) continue
    labels.push({ key, value })
    if (!matching.length) return { item: own, labels }
    others = matching
  }
  return { error: msg('没有能单独选中全部副本的共同标签，请检查 Pod 标签或使用表单模式。') }
}

export function wizardPlan(namespace: string, values: WizardValues, items: WorkloadItem[]) {
  const { from, to, direction, protocol, isolate } = values
  const input = values.port.trim()
  const port = /^\d+$/.test(input) && !portProblem(input) ? String(Number(input)) : input
  const ingress = direction === 'ingress'
  const subject = selectWorkload(ingress ? to : from, items)
  const peer = isolate ? undefined : selectWorkload(ingress ? from : to, items)
  const errors: string[] = []
  if (subject.error) errors.push((ingress ? msg('目标工作负载') : msg('来源工作负载')) + ' · ' + subject.error)
  if (peer?.error) errors.push((ingress ? msg('来源工作负载') : msg('目标工作负载')) + ' · ' + peer.error)
  if (subject.item && subject.item.workload.namespace !== namespace) errors.push(msg('受限制的工作负载必须位于当前命名空间。'))
  if (isolate && !ingress) errors.push(msg('入站隔离仅适用于目标工作负载。'))
  const problem = !isolate && portProblem(port, msg('目标端口'))
  if (problem) errors.push(problem)
  const name = isolate ? 'isolate-' + (to?.name ?? '') : ['allow', from?.name, 'to', to?.name, protocol.toLowerCase(), port].join('-')
  const draft: PolicyDraft = {
    ...emptyDraft(namespace),
    name: values.name ?? (subject.item && (isolate || peer?.item) ? name.slice(0, 253).replace(/[.-]+$/, '') : ''),
    policyTypes: [ingress ? 'Ingress' : 'Egress'],
    podSelector: subject.labels ?? [],
  }
  if (peer?.item) {
    const other = peer.item.workload.namespace
    const selector = emptyPeer(other === namespace ? 'pod' : 'combined')
    selector.podLabels = peer.labels
    if (other !== namespace) selector.namespaceLabels = [{ key: 'kubernetes.io/metadata.name', value: other }]
    draft[direction] = [{ peers: [selector], ports: [{ protocol, port, endPort: '' }] }]
  }
  const seed = !isolate && from && to ? { from, to, protocol, port } : undefined
  return { draft, errors, subject, peer, seed }
}

export type WizardPlan = ReturnType<typeof wizardPlan>

// A blank authoring session may start in either expert mode. Once a path is
// being built, converting a missing selector into {} would select every Pod.
export function canTransferWizard(values: WizardValues, plan: WizardPlan, inventoryReady: boolean) {
  if (values.replace) return false
  const untouched =
    !values.from &&
    !values.to &&
    !values.isolate &&
    values.direction === 'ingress' &&
    values.protocol === 'TCP' &&
    !values.port &&
    !values.name
  return untouched || (inventoryReady && !plan.errors.length)
}

export function existingRestrictions(plan: WizardPlan, direction: RuleDirection, policies?: PolicyListItem[]) {
  const subject = plan.subject.item
  if (!subject || !policies || policies.some((p) => !p.spec)) return undefined
  const covered = new Set<string>()
  const overlapping = policies.filter((policy) => {
    const spec = policy.spec!
    if (
      policy.namespace !== subject.workload.namespace ||
      !policyDirections(asStrings(spec.policyTypes), asArray(spec.egress).length)[direction]
    )
      return false
    const match = compileSelector(spec.podSelector)
    const pods = subject.pods.filter((pod) => match(pod.labels))
    for (const pod of pods) covered.add(pod.name)
    return pods.length > 0
  })
  return { policies: overlapping, first: subject.pods.length - covered.size }
}

export interface Replacement {
  key: string
  policy: PolicyListItem
  index: number
  label: string
}

function sameLabels(a: LabelEntry[], b: LabelEntry[]) {
  return a.length === b.length && a.every(({ key, value }) => b.some((entry) => key === entry.key && value === entry.value))
}

// Both rules have one peer and port. Compare typed fields after the form reader
// applies the default TCP protocol, independent of object and label key order.
function sameRule(left: RuleDraft, right: RuleDraft) {
  const peer = left.peers[0]
  const other = right.peers[0]
  return (
    peer.type === other.type &&
    sameLabels(peer.podLabels, other.podLabels) &&
    sameLabels(peer.namespaceLabels, other.namespaceLabels) &&
    left.ports[0].protocol === right.ports[0].protocol &&
    left.ports[0].port === right.ports[0].port
  )
}

// Only offer a single, explicit peer and port with an identical protected selector.
// Keep unrelated rules (including expressions) as raw objects during the update.
function replaceable(spec: Record<string, unknown>, direction: RuleDirection, index: number, draft: PolicyDraft) {
  const rule = asArray<unknown>(spec[direction])[index]
  const { draft: previous, unrepresentable } = draftFromObject(
    { metadata: { name: 'original' }, spec: { podSelector: spec.podSelector, policyTypes: draft.policyTypes, [direction]: [rule] } },
    draft.namespace,
  )
  if (unrepresentable.length || validateDraft(previous).length || !sameLabels(previous.podSelector, draft.podSelector)) return false
  const old = previous[direction][0]
  const peer = old.peers[0]
  if (old.peers.length !== 1 || !peer.podLabels.length || old.ports.length !== 1 || old.ports[0].allPorts || old.ports[0].endPort)
    return false
  if (peer.type === 'combined' && (peer.namespaceLabels.length !== 1 || peer.namespaceLabels[0].key !== 'kubernetes.io/metadata.name'))
    return false
  const next = draft[direction][0]
  return next && !sameRule(old, next) ? old : null
}

export function replacementOptions(plan: WizardPlan, direction: RuleDirection, policies: PolicyListItem[]): Replacement[] {
  if (plan.errors.length || !plan.seed) return []
  const result: Replacement[] = []
  for (const policy of policies) {
    const { spec, uid, resourceVersion, name, namespace } = policy
    if (!spec || !uid || !resourceVersion || namespace !== plan.draft.namespace) continue
    const active = readPolicy({ spec })[direction]
    if (!active.active) continue
    active.rules.forEach((rule, index) => {
      if (!replaceable(spec, direction, index, plan.draft)) return
      const key = JSON.stringify([namespace, name, uid, resourceVersion, direction, index])
      result.push({
        key,
        policy,
        index,
        label:
          name +
          ' · ' +
          (direction === 'ingress' ? msg('入站规则 {{0}}', index + 1) : msg('出站规则 {{0}}', index + 1)) +
          ' · ' +
          rule.peers[0] +
          ' · ' +
          rule.ports[0],
      })
    })
  }
  return result
}

export function replaceRule(plan: WizardPlan, direction: RuleDirection, selection?: Replacement, detail?: PolicyDetail) {
  if (!selection || !detail || plan.errors.length) return null
  const { policy, index } = selection
  const { object, targetUID, targetResourceVersion } = detail
  const metadata = asRecord(object.metadata)
  const spec = asRecord(object.spec)
  if (
    targetUID !== policy.uid ||
    targetResourceVersion !== policy.resourceVersion ||
    metadata.name !== policy.name ||
    metadata.namespace !== policy.namespace ||
    metadata.namespace !== plan.draft.namespace ||
    !policy.spec ||
    !readPolicy({ spec })[direction].active
  )
    return null
  const current = replaceable(spec, direction, index, plan.draft)
  const selected = replaceable(policy.spec, direction, index, plan.draft)
  if (!current || !selected || !sameRule(current, selected)) return null
  const original = asArray<unknown>(spec[direction])
  const rule = asArray<unknown>(asRecord(draftToCandidate(plan.draft).spec)[direction])[0]
  return { ...object, spec: { ...spec, [direction]: original.map((current, i) => (i === index ? rule : current)) } }
}
