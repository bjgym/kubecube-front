// Wire types of the netmgmt HTTP API, v1. They mirror the Go JSON contract one-for-one:
// pkg/api/dto.go (lists, error envelope), pkg/policy/types.go and pkg/policy/results.go
// (coverage, graph, exposure, explain, impact), pkg/api/types.go (writeState/deletionState,
// inventory, capabilities) and pkg/k8sapi/resources.go (optional policy APIs).
//
// The UI depends only on `reason` strings for branching; enums below are the stable values
// the backend emits. Every list is `{total, items}` and every analysis response embeds a
// `coverage` object (implementation plan §4).

/** The analysis scope. Namespace scope is read-only; every write preview is cluster scope. */
export type Scope = 'namespace' | 'cluster'

/** How complete the workload-pair coverage is. same-namespace-only never allows a write. */
export type PairScope = 'cluster' | 'same-namespace-only'

/** Owner-level workload identity; a pod name is never a workload identity. */
export interface WorkloadRef {
  kind: string
  namespace: string
  name: string
}

export interface WorkloadItem {
  workload: WorkloadRef
  pods: {
    name: string
    labels: Record<string, string>
    hostNetwork: boolean
    containerPorts: { name?: string; port: number; protocol: string }[]
  }[]
}

/** A path can start with just one endpoint from a policy or exposure row. */
export interface DiagnosisSeed {
  from?: WorkloadRef
  to?: WorkloadRef
  port?: string
  protocol?: string
}

export interface PortRange {
  from: number
  to?: number
}

export interface ConnectivityPorts {
  protocol: string
  allPorts: boolean
  ports?: PortRange[]
}

export interface GraphNode {
  workload: WorkloadRef
  namespace: string
  kind: string
  replicas: number
  hostNetwork?: boolean
}

export interface GraphEdge {
  src: WorkloadRef
  dst: WorkloadRef
  ports: ConnectivityPorts[]
  /** Always true in v1: edges are derived from configuration, no traffic was observed. */
  derived: boolean
  published?: string
}

export interface WorkloadPair {
  src: WorkloadRef
  dst: WorkloadRef
}

export interface GraphResult {
  scope: Scope
  pairScope: PairScope
  nodes: GraphNode[]
  edges: GraphEdge[]
  denied?: WorkloadPair[]
}

export interface ExposureEntry {
  entireCluster: boolean
  namespaceLabel?: Record<string, string>
  podLabel?: Record<string, string>
  ports?: ConnectivityPorts[]
}

export interface WorkloadExposure {
  workload: WorkloadRef
  ingressProtected: boolean
  egressProtected: boolean
  ingressExposure: ExposureEntry[]
  egressExposure: ExposureEntry[]
  ingressUnknown?: boolean
  egressUnknown?: boolean
  hostNetwork?: boolean
}

export interface ExposureResult {
  scope: Scope
  pairScope: PairScope
  items: WorkloadExposure[]
  unknown?: WorkloadRef[]
}

export type Verdict = 'allowed' | 'denied' | 'unknown'

export interface PolicyRef {
  namespace: string
  name: string
}

export interface ReplicaCounts {
  from: number
  to: number
}

export interface DirectionVerdict {
  verdict: Verdict
  basis: 'unisolated' | 'allowed-by-rule' | 'no-matching-rule' | 'unknown'
}

/** Endpoint assessments are optional on older servers. No rule attribution is implied. */
export interface ExplainResult {
  sourceEgress?: DirectionVerdict
  destinationIngress?: DirectionVerdict
  verdict: Verdict
  from: WorkloadRef
  to: WorkloadRef
  port: string
  protocol: string
  replicas: ReplicaCounts
  sourcePolicies: PolicyRef[]
  destinationPolicies: PolicyRef[]
  summary: string
  verdictBasis: string
  confidence: string
  clusterCoverage: CoverageStatus
}

export interface ConnectionChange {
  src: WorkloadRef
  dst: WorkloadRef
  before?: ConnectivityPorts[]
  after?: ConnectivityPorts[]
  srcNewOrRemoved?: boolean
  dstNewOrRemoved?: boolean
}

export interface IntraWorkloadChange {
  workload: WorkloadRef
  before?: ConnectivityPorts[]
  after?: ConnectivityPorts[]
}

export interface ExternalCIDRChange {
  workload: WorkloadRef
  direction: string
  cidrs: string[]
  protocol: string
  beforePorts: PortRange[]
  afterPorts: PortRange[]
  hostNetwork: boolean
}

export interface ExternalCIDRDiff {
  added: ExternalCIDRChange[]
  removed: ExternalCIDRChange[]
  changed: ExternalCIDRChange[]
}

/** The connectivity delta of a candidate policy, never a traffic observation. */
export interface ImpactDiff {
  added: ConnectionChange[]
  removed: ConnectionChange[]
  changed: ConnectionChange[]
  intraWorkload: IntraWorkloadChange[]
  externalCidrs: ExternalCIDRDiff
}

export type CoverageStatus = 'complete' | 'incomplete' | 'unknown'

export type APIState = 'absent' | 'registered-empty' | 'present' | 'unreadable' | 'unsupported' | 'unknown'

export interface APIStateEntry {
  resource: string
  state: APIState
  detail?: string
}

export type ProfileState = 'verified' | 'attested' | 'unknown' | 'unsupported'

export interface PolicyProfile {
  name: string
  state: ProfileState
  evidence: string[]
}

export type HostNetworkState = 'none' | 'present' | 'unknown'

export interface EndpointModel {
  source: string
  mixed: boolean
  hostNetwork: HostNetworkState
}

export interface EngineWarning {
  code: string
  severity: string
}

export type IntraWorkload = 'modeled' | 'not-applicable' | 'unknown'

/** Attached to every analysis response; writeEligible is computed server-side only. */
export interface Coverage {
  status: CoverageStatus
  scope: Scope
  pairScope: PairScope
  supportedPolicyKinds: string[]
  unsupportedPolicyKinds: string[]
  apiStates: APIStateEntry[]
  policyProfile: PolicyProfile
  endpointModel: EndpointModel
  missingInputs: string[]
  engineWarnings: EngineWarning[]
  intraWorkload: IntraWorkload
  derived: boolean
  writeEligible: boolean
}

export type MutatingWebhookState = 'clear' | 'unverified' | 'blocked'
export type WriteGate = 'clear' | 'blocked'

export interface Admission {
  mutatingWebhookState: MutatingWebhookState
  writeGate: WriteGate
}

/** The eight digests a real write echoes back; the server never trusts them, only compares. */
export interface PreviewDigests {
  candidateDigest: string
  effectiveCandidateDigest: string
  commitObjectDigest: string
  semanticInputDigest: string
  impactDigest: string
  targetUID: string
  targetResourceVersion: string
  targetObjectDigest: string
}

/** Flat response of POST /v1/clusters/{cluster}/impact (implementation plan §8.2). */
export interface ImpactResponse extends PreviewDigests {
  commitObject: Record<string, unknown> | null
  targetObject: Record<string, unknown> | null
  impact: ImpactDiff
  admission: Admission
  coverage: Coverage
}

export type Operation = 'create' | 'update' | 'delete'

export interface ImpactRequest {
  scope: 'cluster'
  operation: Operation
  target: { namespace: string; name: string }
  editorTargetUID: string
  editorTargetResourceVersion: string
  candidate: Record<string, unknown> | null
}

export type WriteState = 'not-written' | 'written' | 'written-with-difference' | 'unknown'
export type DeletionState = 'not-applicable' | 'deletion-accepted' | 'deleted' | 'unknown'

export interface WriteTarget {
  cluster: string
  namespace: string
  name: string
  uid: string
  resourceVersion: string
}

/** Machine-readable write outcome of §8.4; the UI never infers it from the HTTP status. */
export interface WriteResponse {
  writeState: WriteState
  deletionState: DeletionState
  target: WriteTarget
  writeResultUID: string
  writeResultResourceVersion: string
  details: Record<string, unknown>
}

export interface WriteRequest {
  scope: 'cluster'
  candidate: Record<string, unknown> | null
  preview: PreviewDigests
}

export interface DeleteRequest {
  scope: 'cluster'
  preview: PreviewDigests
}

export interface ClusterInfo {
  name: string
  displayName: string
  isMemberCluster: boolean
}

export interface NamespaceInfo {
  name: string
  labels?: Record<string, string>
}

export interface RuleSummary {
  podSelector: string
  policyTypes: string[]
  ingressRuleCount: number
  egressRuleCount: number
}

export interface PolicyListItem {
  spec?: Record<string, unknown>
  namespace: string
  name: string
  uid: string
  resourceVersion: string
  ruleSummary: RuleSummary
}

/** GET single policy: the raw current object plus the editor identity/version. */
export interface PolicyDetail {
  object: Record<string, unknown>
  targetUID: string
  targetResourceVersion: string
}

export type ResourceState = 'present' | 'absent' | 'unknown'

export interface CalicoPolicyItem {
  name: string
  ruleCount?: number
}

export interface CalicoList {
  total: number
  items: CalicoPolicyItem[]
  /** present: listed by the caller; absent: CRD not installed; unknown: unreadable. */
  resourceState: ResourceState
}

export type CapabilityState = 'allowed' | 'denied' | 'unknown'

export interface CapabilityCheck {
  group: string
  resource: string
  verb: string
  namespace?: string
  name?: string
  state: CapabilityState
  detail?: string
}

export interface Capabilities {
  checks: CapabilityCheck[]
  apiStates: APIStateEntry[]
}

export interface ListResponse<T> {
  total: number
  items: T[]
}

/** Analysis responses are flat result fields plus coverage (confirmed API shape). */
export interface GraphResponse extends GraphResult {
  coverage: Coverage
}

export interface ExposureResponse extends ExposureResult {
  coverage: Coverage
}

export interface ExplainResponse extends ExplainResult {
  coverage: Coverage
}

/** The uniform error envelope: code === HTTP status, reason is stable machine text. */
export interface ErrorEnvelope {
  code: number
  reason: string
  message: string
  details?: Record<string, unknown>
}
