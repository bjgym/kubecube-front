import { msg } from '@/shell/i18n/messages'
// Defensive wire normalisation. The API contract is fixed, but the UI must never crash or
// silently turn an unknown fact into a safe one: every unknown enum value is clamped to its
// most conservative state (coverage unknown, write ineligible), and every nil Go slice
// (marshalled as null) becomes an empty array for rendering.
import type {
  APIState,
  APIStateEntry,
  Capabilities,
  CalicoList,
  CapabilityCheck,
  ClusterInfo,
  ConnectionChange,
  ConnectivityPorts,
  Coverage,
  CoverageStatus,
  DeleteRequest,
  DirectionVerdict,
  EngineWarning,
  ExplainResponse,
  ExposureEntry,
  ExposureResponse,
  ExternalCIDRChange,
  ExternalCIDRDiff,
  GraphEdge,
  GraphNode,
  GraphResponse,
  ImpactDiff,
  ImpactResponse,
  IntraWorkload,
  IntraWorkloadChange,
  ListResponse,
  NamespaceInfo,
  PairScope,
  PolicyDetail,
  PolicyListItem,
  PolicyRef,
  PortRange,
  PreviewDigests,
  ResourceState,
  Scope,
  Verdict,
  WorkloadExposure,
  WorkloadItem,
  WorkloadPair,
  WorkloadRef,
  WriteRequest,
  WriteResponse,
  WriteState,
  DeletionState,
} from './types'

export function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

export function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

export function asNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

export function asBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback
}

export function asArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : []
}

export function asStrings(value: unknown): string[] {
  return asArray<unknown>(value).filter((item): item is string => typeof item === 'string')
}

export function asStringMap(value: unknown): Record<string, string> | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return undefined
  }
  const entries = Object.entries(value as Record<string, unknown>).filter(
    (entry): entry is [string, string] => typeof entry[1] === 'string',
  )
  return entries.length > 0 ? Object.fromEntries(entries) : undefined
}

export function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback
}

const SCOPES: readonly Scope[] = ['namespace', 'cluster']
const PAIR_SCOPES: readonly PairScope[] = ['cluster', 'same-namespace-only']
const COVERAGE_STATUSES: readonly CoverageStatus[] = ['complete', 'incomplete', 'unknown']
const API_STATES: readonly APIState[] = ['absent', 'registered-empty', 'present', 'unreadable', 'unsupported', 'unknown']
const PROFILE_STATES = ['verified', 'attested', 'unknown', 'unsupported'] as const
const INTRA_WORKLOAD: readonly IntraWorkload[] = ['modeled', 'not-applicable', 'unknown']
const HOST_NETWORK = ['none', 'present', 'unknown'] as const

export function normalizeWorkloadRef(raw: unknown): WorkloadRef {
  const value = asRecord(raw)
  return {
    kind: asString(value.kind, msg('未知')),
    namespace: asString(value.namespace),
    // An empty name marks an unusable identity so callers can drop the row; display code
    // substitutes its own fallback.
    name: asString(value.name),
  }
}

function normalizePortRange(raw: unknown): PortRange | null {
  const value = asRecord(raw)
  const from = asNumber(value.from, -1)
  if (from < 0) {
    return null
  }
  const to = typeof value.to === 'number' && value.to > from ? value.to : undefined
  return to === undefined ? { from } : { from, to }
}

export function normalizePorts(raw: unknown): ConnectivityPorts[] {
  return asArray<unknown>(raw).flatMap((item) => {
    const value = asRecord(item)
    const protocol = asString(value.protocol, 'TCP')
    if (!protocol) {
      return []
    }
    const ports = asArray<unknown>(value.ports)
      .map(normalizePortRange)
      .filter((port): port is PortRange => port !== null)
    return [{ protocol, allPorts: asBoolean(value.allPorts, false), ports }]
  })
}

function normalizeWorkloadPair(raw: unknown): WorkloadPair | null {
  const value = asRecord(raw)
  if (!value.src || !value.dst) {
    return null
  }
  return { src: normalizeWorkloadRef(value.src), dst: normalizeWorkloadRef(value.dst) }
}

function normalizeGraphNode(raw: unknown): GraphNode | null {
  const value = asRecord(raw)
  const workload = normalizeWorkloadRef(value.workload)
  if (!workload.name) {
    return null
  }
  return {
    workload,
    namespace: asString(value.namespace, workload.namespace),
    kind: asString(value.kind, workload.kind),
    replicas: asNumber(value.replicas),
    hostNetwork: asBoolean(value.hostNetwork, false) || undefined,
  }
}

function normalizeGraphEdge(raw: unknown): GraphEdge | null {
  const value = asRecord(raw)
  const src = normalizeWorkloadRef(value.src)
  const dst = normalizeWorkloadRef(value.dst)
  if (!src.name || !dst.name) {
    return null
  }
  return {
    src,
    dst,
    ports: normalizePorts(value.ports),
    derived: asBoolean(value.derived, true),
    published: asString(value.published) || undefined,
  }
}

export function normalizeCoverage(raw: unknown): Coverage {
  const value = asRecord(raw)
  const profile = asRecord(value.policyProfile)
  const endpoint = asRecord(value.endpointModel)
  const apiStates: APIStateEntry[] = asArray<unknown>(value.apiStates).flatMap((item) => {
    const entry = asRecord(item)
    const resource = asString(entry.resource)
    if (!resource) {
      return []
    }
    return [
      {
        resource,
        state: oneOf(entry.state, API_STATES, 'unknown'),
        detail: asString(entry.detail) || undefined,
      },
    ]
  })
  const engineWarnings: EngineWarning[] = asArray<unknown>(value.engineWarnings).flatMap((item) => {
    const warning = asRecord(item)
    const code = asString(warning.code)
    if (!code) {
      return []
    }
    // Anything that is not explicitly classified as info blocks a write; keep that clamp.
    const severity = asString(warning.severity, 'blocking') === 'info' ? 'info' : 'blocking'
    return [{ code, severity }]
  })
  const profileState = oneOf(profile.state, PROFILE_STATES, 'unknown')
  const coverage: Coverage = {
    status: oneOf(value.status, COVERAGE_STATUSES, 'unknown'),
    scope: oneOf(value.scope, SCOPES, 'namespace'),
    pairScope: oneOf(value.pairScope, PAIR_SCOPES, 'same-namespace-only'),
    supportedPolicyKinds: asStrings(value.supportedPolicyKinds),
    unsupportedPolicyKinds: asStrings(value.unsupportedPolicyKinds),
    apiStates,
    policyProfile: {
      name: asString(profile.name, msg('未声明')),
      state: profileState,
      evidence: asStrings(profile.evidence),
    },
    endpointModel: {
      source: asString(endpoint.source, 'unknown'),
      mixed: asBoolean(endpoint.mixed, true),
      hostNetwork: oneOf(endpoint.hostNetwork, HOST_NETWORK, 'unknown'),
    },
    missingInputs: asStrings(value.missingInputs),
    engineWarnings,
    intraWorkload: oneOf(value.intraWorkload, INTRA_WORKLOAD, 'unknown'),
    derived: asBoolean(value.derived, false),
    writeEligible: asBoolean(value.writeEligible, false),
  }
  if (coverage.supportedPolicyKinds.length === 0) {
    coverage.supportedPolicyKinds = ['NetworkPolicy']
  }
  return coverage
}

export function normalizeGraph(raw: unknown): GraphResponse {
  const value = asRecord(raw)
  const nodes = asArray<unknown>(value.nodes)
    .map(normalizeGraphNode)
    .filter((node): node is GraphNode => node !== null)
  const edges = asArray<unknown>(value.edges)
    .map(normalizeGraphEdge)
    .filter((edge): edge is GraphEdge => edge !== null)
  const denied = asArray<unknown>(value.denied)
    .map(normalizeWorkloadPair)
    .filter((pair): pair is WorkloadPair => pair !== null)
  return {
    scope: oneOf(value.scope, SCOPES, 'namespace'),
    pairScope: oneOf(value.pairScope, PAIR_SCOPES, 'same-namespace-only'),
    nodes,
    edges,
    denied,
    coverage: normalizeCoverage(value.coverage),
  }
}

function normalizeExposureEntry(raw: unknown): ExposureEntry {
  const value = asRecord(raw)
  return {
    entireCluster: asBoolean(value.entireCluster, false),
    namespaceLabel: value.namespaceLabel ? asStringMap(value.namespaceLabel) : undefined,
    podLabel: value.podLabel ? asStringMap(value.podLabel) : undefined,
    ports: normalizePorts(value.ports),
  }
}

export function normalizeExposure(raw: unknown): ExposureResponse {
  const value = asRecord(raw)
  const items: WorkloadExposure[] = asArray<unknown>(value.items).map((item) => {
    const entry = asRecord(item)
    return {
      workload: normalizeWorkloadRef(entry.workload),
      ingressProtected: asBoolean(entry.ingressProtected, false),
      egressProtected: asBoolean(entry.egressProtected, false),
      ingressExposure: asArray<unknown>(entry.ingressExposure).map(normalizeExposureEntry),
      egressExposure: asArray<unknown>(entry.egressExposure).map(normalizeExposureEntry),
      ingressUnknown: entry.ingressUnknown === true,
      egressUnknown: entry.egressUnknown === true,
      hostNetwork: asBoolean(entry.hostNetwork, false) || undefined,
    }
  })
  const unknown = asArray<unknown>(value.unknown).map(normalizeWorkloadRef)
  return {
    scope: oneOf(value.scope, SCOPES, 'namespace'),
    pairScope: oneOf(value.pairScope, PAIR_SCOPES, 'same-namespace-only'),
    items,
    unknown,
    coverage: normalizeCoverage(value.coverage),
  }
}

function normalizePolicyRefs(raw: unknown): PolicyRef[] {
  return asArray<unknown>(raw).flatMap((item) => {
    const value = asRecord(item)
    const name = asString(value.name)
    if (!name) {
      return []
    }
    return [{ namespace: asString(value.namespace), name }]
  })
}

const VERDICTS: readonly Verdict[] = ['allowed', 'denied', 'unknown']

function endpointVerdict(raw: unknown): DirectionVerdict {
  const { verdict, basis } = asRecord(raw)
  if (verdict === 'allowed' && (basis === 'unisolated' || basis === 'allowed-by-rule')) return { verdict, basis }
  if (verdict === 'denied' && basis === 'no-matching-rule') return { verdict, basis }
  return { verdict: 'unknown', basis: 'unknown' }
}

export function normalizeExplain(raw: unknown): ExplainResponse {
  const value = asRecord(raw)
  const replicas = asRecord(value.replicas)
  return {
    verdict: oneOf(value.verdict, VERDICTS, 'unknown'),
    sourceEgress: endpointVerdict(value.sourceEgress),
    destinationIngress: endpointVerdict(value.destinationIngress),
    from: normalizeWorkloadRef(value.from),
    to: normalizeWorkloadRef(value.to),
    port: asString(value.port),
    protocol: asString(value.protocol),
    replicas: { from: asNumber(replicas.from), to: asNumber(replicas.to) },
    sourcePolicies: normalizePolicyRefs(value.sourcePolicies),
    destinationPolicies: normalizePolicyRefs(value.destinationPolicies),
    summary: asString(value.summary),
    verdictBasis: asString(value.verdictBasis),
    confidence: asString(value.confidence),
    clusterCoverage: oneOf(value.clusterCoverage, COVERAGE_STATUSES, 'unknown'),
    coverage: normalizeCoverage(value.coverage),
  }
}

function normalizeConnectionChanges(raw: unknown): ConnectionChange[] {
  return asArray<unknown>(raw).map((item) => {
    const value = asRecord(item)
    return {
      src: normalizeWorkloadRef(value.src),
      dst: normalizeWorkloadRef(value.dst),
      before: normalizePorts(value.before),
      after: normalizePorts(value.after),
      srcNewOrRemoved: asBoolean(value.srcNewOrRemoved, false) || undefined,
      dstNewOrRemoved: asBoolean(value.dstNewOrRemoved, false) || undefined,
    }
  })
}

function normalizeIntraWorkload(raw: unknown): IntraWorkloadChange[] {
  return asArray<unknown>(raw).map((item) => {
    const value = asRecord(item)
    return {
      workload: normalizeWorkloadRef(value.workload),
      before: normalizePorts(value.before),
      after: normalizePorts(value.after),
    }
  })
}

function normalizePortRanges(raw: unknown): PortRange[] {
  return asArray<unknown>(raw)
    .map(normalizePortRange)
    .filter((port): port is PortRange => port !== null)
}

function normalizeExternalCIDRChanges(raw: unknown): ExternalCIDRChange[] {
  return asArray<unknown>(raw).map((item) => {
    const value = asRecord(item)
    return {
      workload: normalizeWorkloadRef(value.workload),
      direction: asString(value.direction),
      cidrs: asStrings(value.cidrs),
      protocol: asString(value.protocol),
      beforePorts: normalizePortRanges(value.beforePorts),
      afterPorts: normalizePortRanges(value.afterPorts),
      hostNetwork: asBoolean(value.hostNetwork, false),
    }
  })
}

export function normalizeExternalCIDRDiff(raw: unknown): ExternalCIDRDiff {
  const value = asRecord(raw)
  return {
    added: normalizeExternalCIDRChanges(value.added),
    removed: normalizeExternalCIDRChanges(value.removed),
    changed: normalizeExternalCIDRChanges(value.changed),
  }
}

export function normalizeImpactDiff(raw: unknown): ImpactDiff {
  const value = asRecord(raw)
  return {
    added: normalizeConnectionChanges(value.added),
    removed: normalizeConnectionChanges(value.removed),
    changed: normalizeConnectionChanges(value.changed),
    intraWorkload: normalizeIntraWorkload(value.intraWorkload),
    externalCidrs: normalizeExternalCIDRDiff(value.externalCidrs),
  }
}

export function normalizePreviewDigests(raw: unknown): PreviewDigests {
  const value = asRecord(raw)
  return {
    candidateDigest: asString(value.candidateDigest),
    effectiveCandidateDigest: asString(value.effectiveCandidateDigest),
    commitObjectDigest: asString(value.commitObjectDigest),
    semanticInputDigest: asString(value.semanticInputDigest),
    impactDigest: asString(value.impactDigest),
    targetUID: asString(value.targetUID),
    targetResourceVersion: asString(value.targetResourceVersion),
    targetObjectDigest: asString(value.targetObjectDigest),
  }
}

export function normalizeImpact(raw: unknown): ImpactResponse {
  const value = asRecord(raw)
  const admission = asRecord(value.admission)
  return {
    ...normalizePreviewDigests(value),
    commitObject: isRecordOrNull(value.commitObject),
    targetObject: isRecordOrNull(value.targetObject),
    impact: normalizeImpactDiff(value.impact),
    admission: {
      mutatingWebhookState: oneOf(admission.mutatingWebhookState, ['clear', 'unverified', 'blocked'] as const, 'blocked'),
      writeGate: oneOf(admission.writeGate, ['clear', 'blocked'] as const, 'blocked'),
    },
    coverage: normalizeCoverage(value.coverage),
  }
}

function isRecordOrNull(value: unknown): Record<string, unknown> | null {
  if (value === null || value === undefined) {
    return null
  }
  return typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

/** The subset of an impact response a write echoes back; the server recomputes all of it. */
export function previewFromImpact(impact: PreviewDigests): PreviewDigests {
  return {
    candidateDigest: impact.candidateDigest,
    effectiveCandidateDigest: impact.effectiveCandidateDigest,
    commitObjectDigest: impact.commitObjectDigest,
    semanticInputDigest: impact.semanticInputDigest,
    impactDigest: impact.impactDigest,
    targetUID: impact.targetUID,
    targetResourceVersion: impact.targetResourceVersion,
    targetObjectDigest: impact.targetObjectDigest,
  }
}

export function toWriteRequest(operation: 'create' | 'update', candidate: Record<string, unknown>, preview: PreviewDigests): WriteRequest {
  void operation
  return { scope: 'cluster', candidate, preview: previewFromImpact(preview) }
}

export function toDeleteRequest(preview: PreviewDigests): DeleteRequest {
  return { scope: 'cluster', preview: previewFromImpact(preview) }
}

export function normalizeList<T>(raw: unknown, normalizeItem: (item: unknown) => T | null): ListResponse<T> {
  const value = asRecord(raw)
  const items = asArray<unknown>(value.items)
    .map(normalizeItem)
    .filter((item): item is T => item !== null)
  const total = asNumber(value.total, items.length)
  return { total, items }
}

const RESOURCE_STATES: readonly ResourceState[] = ['present', 'absent', 'unknown']

export function normalizeCalicoList(raw: unknown): CalicoList {
  const value = asRecord(raw)
  const items = asArray<unknown>(value.items).flatMap((item) => {
    const entry = asRecord(item)
    const name = asString(entry.name)
    if (!name) {
      return []
    }
    return [{ name, ruleCount: typeof entry.ruleCount === 'number' ? entry.ruleCount : undefined }]
  })
  return {
    total: asNumber(value.total, items.length),
    items,
    resourceState: oneOf(value.resourceState, RESOURCE_STATES, 'unknown'),
  }
}

export function normalizeClusters(raw: unknown): ClusterInfo[] {
  return normalizeList<ClusterInfo>(raw, (item) => {
    const value = asRecord(item)
    const name = asString(value.name)
    if (!name) {
      return null
    }
    return {
      name,
      displayName: asString(value.displayName, name),
      isMemberCluster: asBoolean(value.isMemberCluster, false),
    }
  }).items
}

export function normalizeNamespaces(raw: unknown): NamespaceInfo[] {
  return normalizeList<NamespaceInfo>(raw, (item) => {
    // Tolerate a bare string list as well as {name, labels} objects.
    if (typeof item === 'string') {
      return { name: item }
    }
    const value = asRecord(item)
    const name = asString(value.name)
    if (!name) {
      return null
    }
    return { name, labels: asStringMap(value.labels) }
  }).items
}

// Selectors generated from a truncated inventory could match unrelated pods.
export function normalizeWorkloads(raw: unknown, namespace?: string): WorkloadItem[] {
  const { items, total } = asRecord(raw)
  const invalid = new Error(msg('工作负载列表不完整，请刷新后重试。'))
  if (items === null && total === 0) return []
  if (!Array.isArray(items) || total !== items.length) throw invalid
  const seen = new Set<string>()
  return items.map((item: unknown) => {
    const row = asRecord(item)
    const workload = normalizeWorkloadRef(row.workload)
    if (
      !workload.name ||
      !workload.namespace ||
      !asString(asRecord(row.workload).kind) ||
      (namespace && workload.namespace !== namespace) ||
      !Array.isArray(row.pods) ||
      !row.pods.length
    )
      throw invalid
    const pods = row.pods.map((pod: unknown) => {
      const record = asRecord(pod)
      const name = asString(record.name)
      const key = workload.namespace + '/' + name
      const labels = asStringMap(record.labels) ?? {}
      if (
        !name ||
        seen.has(key) ||
        typeof record.hostNetwork !== 'boolean' ||
        (record.labels != null &&
          (record.labels !== asRecord(record.labels) || Object.keys(labels).length !== Object.keys(record.labels).length))
      )
        throw invalid
      seen.add(key)
      const containerPorts = asArray<unknown>(record.containerPorts).map((item) => {
        const port = asRecord(item)
        return { name: asString(port.name) || undefined, port: asNumber(port.port), protocol: asString(port.protocol, 'TCP') }
      })
      return { name, labels, hostNetwork: record.hostNetwork, containerPorts }
    })
    return { workload, pods }
  })
}

export function normalizePolicies(raw: unknown): PolicyListItem[] {
  return normalizeList<PolicyListItem>(raw, (item) => {
    const value = asRecord(item)
    const name = asString(value.name)
    if (!name) {
      return null
    }
    const summary = asRecord(value.ruleSummary)
    return {
      namespace: asString(value.namespace),
      name,
      uid: asString(value.uid),
      resourceVersion: asString(value.resourceVersion),
      spec: asRecord(value.spec).podSelector != null ? asRecord(value.spec) : undefined,
      ruleSummary: {
        podSelector: asString(summary.podSelector),
        policyTypes: asStrings(summary.policyTypes),
        ingressRuleCount: asNumber(summary.ingressRuleCount),
        egressRuleCount: asNumber(summary.egressRuleCount),
      },
    }
  }).items
}

export function normalizePolicyDetail(raw: unknown): PolicyDetail {
  const value = asRecord(raw)
  return {
    object: asRecord(value.object),
    targetUID: asString(value.targetUID),
    targetResourceVersion: asString(value.targetResourceVersion),
  }
}

export function normalizeCapabilities(raw: unknown): Capabilities {
  const value = asRecord(raw)
  const checks: CapabilityCheck[] = asArray<unknown>(value.checks).flatMap((item) => {
    const entry = asRecord(item)
    const resource = asString(entry.resource)
    if (!resource) {
      return []
    }
    return [
      {
        group: asString(entry.group),
        resource,
        verb: asString(entry.verb),
        namespace: asString(entry.namespace) || undefined,
        name: asString(entry.name) || undefined,
        state: oneOf(entry.state, ['allowed', 'denied', 'unknown'] as const, 'unknown'),
        detail: asString(entry.detail) || undefined,
      },
    ]
  })
  const apiStates: APIStateEntry[] = asArray<unknown>(value.apiStates).flatMap((item) => {
    const entry = asRecord(item)
    const resource = asString(entry.resource)
    if (!resource) {
      return []
    }
    return [{ resource, state: oneOf(entry.state, API_STATES, 'unknown'), detail: asString(entry.detail) || undefined }]
  })
  return { checks, apiStates }
}

const WRITE_STATES: readonly WriteState[] = ['not-written', 'written', 'written-with-difference', 'unknown']
const DELETION_STATES: readonly DeletionState[] = ['not-applicable', 'deletion-accepted', 'deleted', 'unknown']

export function normalizeWriteResponse(raw: unknown): WriteResponse {
  const value = asRecord(raw)
  const target = asRecord(value.target)
  return {
    writeState: oneOf(value.writeState, WRITE_STATES, 'unknown'),
    deletionState: oneOf(value.deletionState, DELETION_STATES, 'unknown'),
    target: {
      cluster: asString(target.cluster),
      namespace: asString(target.namespace),
      name: asString(target.name),
      uid: asString(target.uid),
      resourceVersion: asString(target.resourceVersion),
    },
    writeResultUID: asString(value.writeResultUID),
    writeResultResourceVersion: asString(value.writeResultResourceVersion),
    details: asRecord(value.details),
  }
}

/** Analysis responses are flat; this rejects a payload that carries no result fields at all. */
export function assertAnalysisShape(raw: unknown, fields: string[]): void {
  const value = asRecord(raw)
  const present = fields.some((field) => field in value)
  if (!present) {
    throw new Error(msg('分析响应缺少必要字段'))
  }
}
