import type { KubeMetadata } from './api'

/**
 * The MCP application-centre types. They mirror the five app.kubecube.io
 * objects the plan freezes in M0, so the console reads the same field names the
 * API writes: `spec` is what a person asked for, `status` is what the
 * controllers observed.
 */

export type AgentSessionMode = 'readonly' | 'sandbox'
export type AgentSessionPhase = 'Pending' | 'Ready' | 'Expired' | 'Revoked'
export type AgentPermissionPhase = 'Pending' | 'Active' | 'Expired' | 'Revoked'
export type AgentPermissionEffect = 'Allow' | 'Deny'
export type AgentPermissionSource = 'Baseline' | 'Manual' | 'Request'
export type AgentPermissionOperation =
  'get' | 'list' | 'events' | 'logs' | 'exec' | 'apply' | 'delete' | 'render' | 'validate' | 'chart_versions'
export type AgentPermissionExecution = 'direct' | 'sandbox' | 'change-request'
export type AgentPermissionRequestPhase = 'Pending' | 'Approved' | 'Rejected' | 'Expired' | 'Cancelled'
export type AgentChangeRequestPhase = 'Pending' | 'Accepted' | 'Rejected' | 'Applied' | 'Cancelled'
export type AgentEvidenceResult = 'passed' | 'failed' | 'not-run'
export type AgentEnvironment = 'prod' | 'staging' | 'dev'
export type AgentResourceGroupPhase = 'Pending' | 'Ready' | 'Degraded'

/** One of the tools a session may carry. */
export type AgentTool =
  | 'list_group_resources'
  | 'list_permissions'
  | 'describe_group'
  | 'request_permission'
  | 'get_request'
  | 'list_requests'
  | 'await_request'
  | 'cancel_request'
  | 'get_resource'
  | 'list_resources'
  | 'get_events'
  | 'get_logs'
  | 'render_member'
  | 'validate_change'
  | 'list_chart_versions'
  | 'resource_apply'
  | 'resource_delete'
  | 'pod_exec'
  | 'sandbox_apply'
  | 'sandbox_rollback'
  | 'run_smoke_test'
  | 'destroy_sandbox'
  | 'propose_change'
  | 'request_scale_workload'
  | 'request_set_container_image'
  | 'request_restart_workload'
  | 'request_delete_workload'
  | 'request_create_deployment'
  | 'agent_environment'
  | 'helm_list_releases'
  | 'helm_get_release'
  | 'helm_release_history'
  | 'helm_release_values'
  | 'helm_render_release'
  | 'helm_release_diff'
  | 'helm_install'
  | 'helm_upgrade'
  | 'helm_rollback'
  | 'helm_uninstall'
  | 'env_describe'
  | 'env_endpoints'
  | 'env_reset'
  | 'env_delete'
  | 'env_expose'
  | 'shell_exec'
  | 'process_start'
  | 'process_list'
  | 'process_stop'
  | 'service_logs'
  | 'file_list'
  | 'file_read'
  | 'file_write'
  | 'browser_navigate'
  | 'browser_click'
  | 'browser_type'
  | 'browser_snapshot'
  | 'browser_screenshot'
  | 'browser_console'
  | 'browser_network'
  | 'browser_eval'
  | 'browser_targets'
  | 'browser_switch'
  | 'browser_downloads'
  | 'browser_cancel_download'
  | 'browser_upload'
  | 'middleware_status'
  | 'middleware_query'
  | 'middleware_reset_seed'
  | 'middleware_mount'
  | 'app_create'
  | 'app_delete'
  | 'app_env_create'
  | 'app_env_delete'
  | 'app_env_get'
  | 'app_env_list'
  | 'app_env_rebuild'
  | 'app_env_runtime_start'
  | 'app_env_runtime_stop'
  | 'app_get'
  | 'app_list'
  | 'app_update'
  | 'env_create'
  | 'env_get'
  | 'env_list'
  | 'middleware_attach'
  | 'middleware_catalog_list'
  | 'middleware_create'
  | 'middleware_detach'
  | 'middleware_list'
  | 'pipeline_run_cancel'
  | 'pipeline_run_get'
  | 'pipeline_run_logs'
  | 'project_create'
  | 'project_delete'
  | 'project_get'
  | 'project_list'
  | 'project_update'

/** The group-reading tools an AgentPermission may narrow. */
export const agentReadTools: AgentTool[] = [
  'get_resource',
  'list_resources',
  'get_events',
  'get_logs',
  'render_member',
  'validate_change',
  'list_chart_versions',
]

export interface AgentObjectRef {
  namespace: string
  name: string
  uid?: string
}

export interface AgentGroupRef {
  name: string
  uid: string
  cluster: string
  namespace: string
}

export interface AgentTargetObject {
  namespace?: string
  apiVersion?: string
  kind?: string
  name?: string
  uid?: string
}

export interface AgentPermissionTarget {
  kinds?: string[]
  matchLabels?: Record<string, string>
  matchAnnotations?: Record<string, string>
  objects?: AgentTargetObject[]
  excludeKinds?: string[]
  excludeObjects?: AgentTargetObject[]
}

export interface AgentExecConstraint {
  containers?: string[]
  commands?: string[]
  timeout?: string
  interactive?: boolean
}

export interface AgentPermissionConstraints {
  exec?: AgentExecConstraint
}

export interface AgentPermissionResolved {
  /** Objects a scoped authorization matches right now. Zero for a baseline. */
  objects: number
  /** The group's member count: a baseline's reach is a member snapshot, not a
   * live match, so it is reported apart from `objects`. */
  members?: number
  namespaces: number
  truncated: boolean
  /** Where the walk stopped when `truncated`, so the count reads as "at least". */
  scanLimit?: number
  sample?: string[]
  /** What the scope permits, stated as data rather than left to the reader. */
  tools?: string[]
  operations?: string[]
  execution?: AgentPermissionExecution
  kinds?: string[]
  matchLabels?: Record<string, string>
  matchAnnotations?: Record<string, string>
  ttl?: string
  source?: string
  /** The request an authorization was produced from, when one produced it. */
  request?: string
  /** The count split by kind, so a wide scope is visible as wide. */
  byKind?: Record<string, number>
  /**
   * The wider authorization that already covers this scope, when one does.
   *
   * The backend has always answered it; the console dropped it, which left the
   * reviewer deciding about a scope without seeing that a wider grant already
   * covers it.
   */
  absorbedBy?: string
}

export interface AgentApprovalRecord {
  user: string
  at: string
  /** Digest of the modification request content this approval covers. */
  digest?: string
}

export interface AgentMemberRef {
  apiVersion: string
  kind: string
  name: string
}

/**
 * One row of a group's member list (GET .../members).
 *
 * `derivedFrom` is the answer to "why is this object in here" for a row nobody
 * declared: it names the owner the membership walk reached it through. A
 * declared row leaves it empty — who brought that one in is a human act the
 * list does not have to explain.
 */
export interface AgentMemberView extends AgentMemberRef {
  class: 'declared' | 'derived'
  namespace?: string
  /** Object UID when the API supplies it, for UID-bound session rules. */
  uid?: string
  derivedFrom?: string
  /** The environment display name an anchor reports, when the anchor carries one. */
  environmentName?: string
  /** The environment template an anchor reports, for template-policy readers. */
  templateName?: string
}

/** The member list a group answers with: the rows and the counts beside them. */
export interface AgentMemberList {
  group: string
  namespace: string
  groupUID: string
  declared: AgentMemberView[]
  derived: AgentMemberView[]
  conflicts?: unknown[]
  counts: { declared: number; derived: number }
}

/**
 * One namespaced object in a group's namespace that a person could declare
 * next.
 *
 * The candidate list is a discovery aid, not stored membership: the picker
 * uses it to fill a declaration, and an object disappears from the list once
 * it is declared or reached through a declared member's owner chain. Any
 * top-level namespaced Kubernetes or custom resource is eligible; an
 * AgentEnvironment anchor carries the optional environment display and
 * template names.
 */
export interface AgentMemberCandidate extends AgentMemberRef {
  namespace?: string
  environmentName?: string
  templateName?: string
}

/** The candidate list a group answers with for its add-member picker. */
export interface AgentMemberCandidateList {
  group: string
  namespace: string
  cluster?: string
  groupUID?: string
  candidates: AgentMemberCandidate[]
  count?: number
}

/** One namespaced type an authorization editor can offer as a target kind. */
export interface AgentPermissionOptionKind {
  apiVersion: string
  kind: string
}

/**
 * One object an authorization can name exactly.
 *
 * The UID is present when the cluster supplied one. Selecting this object fills
 * the namespace, type, name and UID together so a delete-and-recreate does not
 * inherit the grant.
 */
export interface AgentPermissionOptionObject {
  apiVersion: string
  kind: string
  namespace?: string
  name: string
  uid?: string
}

/** One label or annotation key=value pair observed on the selectable objects. */
export interface AgentPermissionOptionPair {
  key: string
  value: string
}

/** The bounded picker data for one authorization editor. */
export interface AgentPermissionOptions {
  group?: string
  namespace?: string
  cluster?: string
  groupUID?: string
  kinds?: AgentPermissionOptionKind[]
  objects?: AgentPermissionOptionObject[]
  labels?: AgentPermissionOptionPair[]
  annotations?: AgentPermissionOptionPair[]
  count?: number
  /** True when the object list stopped at the server's bound. */
  truncated?: boolean
  /** True when the label or annotation hint list stopped at its bound. */
  selectorsTruncated?: boolean
}

export interface AgentGroupMemberSummary {
  declared?: number
  derived?: number
  unlabelledWarnings?: number
}

export interface AgentCondition {
  type: string
  status: string
  reason?: string
  message?: string
  lastTransitionTime?: string
}

export interface AgentReadPolicy {
  allowMembers?: boolean
  contents?: string[]
}

export interface AgentOperationLimit {
  operation: string
  action: 'Auto' | 'Manual' | 'ChangeRequest' | 'Deny'
}

export interface AgentEnvironmentPolicy {
  allowedCapabilities?: string[]
  deniedCapabilities?: string[]
}

export interface AgentHelmReleaseBinding {
  cluster: string
  namespace: string
  name: string
  uid?: string
  chartVersion?: string
  revision?: number
  resources?: AgentTargetObject[]
}

export interface ResourceGroupSpec {
  displayName?: string
  description?: string
  cluster: string
  scope?: { allowedKinds?: string[]; deniedKinds?: string[]; allowedObjects?: AgentTargetObject[]; deniedObjects?: AgentTargetObject[] }
  templatePolicy?: AgentTemplatePolicy
  readPolicy?: AgentReadPolicy
  operationLimits?: AgentOperationLimit[]
  environmentPolicy?: AgentEnvironmentPolicy
  helmBindings?: AgentHelmReleaseBinding[]
  agent?: { defaultMode?: AgentSessionMode; maxSessionTTL?: string; sandboxQuotaCap?: Record<string, string> }
}

/**
 * A group's narrowing of the templates its environments may use.
 *
 * Template definitions live in agentenv; the group only states the names it
 * accepts. An empty allow list admits every name outside the deny list, and a
 * deny always wins.
 */
export interface AgentTemplatePolicy {
  allowedEnvironmentTemplates?: string[]
  deniedEnvironmentTemplates?: string[]
  allowedMiddlewareTemplates?: string[]
  deniedMiddlewareTemplates?: string[]
}

export interface ResourceGroupStatus {
  phase?: AgentResourceGroupPhase
  groupUID?: string
  environment?: AgentEnvironment
  members?: AgentGroupMemberSummary
  conditions?: AgentCondition[]
  observedGeneration?: number
}

export interface ResourceGroup {
  apiVersion?: string
  kind?: string
  metadata: KubeMetadata
  spec: ResourceGroupSpec
  status?: ResourceGroupStatus
  /** The human API does not list members in v1; the mock carries the declared
   * ones so the detail page can render what the controller observed. */
  members?: AgentMemberRef[]
}

export interface AgentSessionSpec {
  owner: { user: string; client?: string }
  groupRef: AgentGroupRef
  tools?: AgentTool[]
  ttl?: string
  sandbox?: { enabled?: boolean; ttl?: string; quotaCap?: Record<string, string> }
  approval?: import('./agent-session-unified').AgentSessionApproval
}

export interface AgentSessionStatus {
  phase?: AgentSessionPhase
  expiresAt?: string
  sandboxNamespace?: string
  sandboxNamespaceUID?: string
  tokenJTI?: string
  lastUsedAt?: string
  actions?: number
  conditions?: AgentCondition[]
}

export interface AgentSession {
  apiVersion?: string
  kind?: string
  metadata: KubeMetadata
  spec: AgentSessionSpec
  status?: AgentSessionStatus
}

export interface AgentPermissionSpec {
  cluster: string
  groupRef?: AgentGroupRef
  sessionRef?: AgentObjectRef
  namespaces?: string[]
  target?: AgentPermissionTarget
  tools?: AgentTool[]
  operations?: AgentPermissionOperation[]
  execution?: AgentPermissionExecution
  constraints?: AgentPermissionConstraints
  effect: AgentPermissionEffect
  ttl?: string
  source: AgentPermissionSource
}

/** One allowed egress destination for a sandbox network policy. */
export interface AgentSandboxEgressRule {
  groupNamespace?: boolean
  cidr?: string
  ports?: number[]
  protocols?: Array<'TCP' | 'UDP' | 'SCTP'>
}

export interface AgentSandboxNetworkPolicySpec {
  cluster?: string
  groupRef?: AgentGroupRef
  sessionRef?: AgentObjectRef
  dnsAllowed?: boolean
  allowAllEgress?: boolean
  egress?: AgentSandboxEgressRule[]
}

export interface AgentSandboxNetworkPolicy {
  apiVersion?: string
  kind?: string
  metadata: KubeMetadata
  spec: AgentSandboxNetworkPolicySpec
}

export interface AgentPermissionStatus {
  phase?: AgentPermissionPhase
  resolved?: AgentPermissionResolved
  absorbedBy?: string
  absorbedCount?: number
  conditions?: AgentCondition[]
}

export interface AgentPermission {
  apiVersion?: string
  kind?: string
  metadata: KubeMetadata
  spec: AgentPermissionSpec
  status?: AgentPermissionStatus
}

export interface AgentPermissionRequestSpec {
  sessionRef: AgentObjectRef
  namespaces?: string[]
  target?: AgentPermissionTarget
  tools?: AgentTool[]
  reason: string
  ttl?: string
  idempotencyKey?: string
}

export interface AgentPermissionRequestStatus {
  phase?: AgentPermissionRequestPhase
  requester?: string
  approvals?: AgentApprovalRecord[]
  requiredApprovers?: number
  grantRef?: AgentObjectRef
  message?: string
}

export interface AgentPermissionRequest {
  apiVersion?: string
  kind?: string
  metadata: KubeMetadata
  spec: AgentPermissionRequestSpec
  status?: AgentPermissionRequestStatus
  /** The detail endpoint carries the scope preview beside the object (§4.5). */
  resolved?: AgentPermissionResolved
}

/** How the caller stands in relation to one request. */
export type AgentRequestAccess = 'none' | 'readonly' | 'decide'

export type AgentModificationRequestPhase =
  'PendingUser' | 'PendingAuthority' | 'Executing' | 'Applied' | 'Rejected' | 'TimedOut' | 'Cancelled' | 'Failed' | 'Unknown'

export type AgentModificationExecutionOutcome = 'Applied' | 'Failed' | 'Unknown'

export type AgentConsentDecision = 'approve' | 'reject'

export interface AgentModificationTarget {
  cluster: string
  apiVersion: string
  kind: string
  namespace: string
  name: string
  uid: string
  resourceVersion: string
}

export interface AgentModificationOperation {
  tool: string
  version: string
  replicas?: number
  container?: string
  image?: string
}

export interface AgentModificationFieldChange {
  field: string
  from: string
  to: string
}

export interface AgentModificationPreview {
  summary: string
  changes?: AgentModificationFieldChange[]
  impact?: string
  snapshotRef?: AgentObjectRef
}

export interface AgentModificationRequestSpec {
  sessionRef: AgentObjectRef
  groupRef: AgentGroupRef
  target: AgentModificationTarget
  operation: AgentModificationOperation
  preview: AgentModificationPreview
  reason: string
  requestDigest: string
  requestedTimeout?: string
  idempotencyKey: string
  argsDigest: string
}

export interface AgentConsentRecord {
  user: string
  decision: AgentConsentDecision
  at: string
  digest?: string
  message?: string
}

export interface AgentEscalationRecord {
  reason: string
  at: string
}

export interface AgentModificationExecution {
  attemptUID: string
  executor: string
  startedAt?: string
  finishedAt?: string
  outcome?: AgentModificationExecutionOutcome
  memberRequestUID?: string
  message?: string
}

/**
 * A session's standing default approval that let one request skip owner consent
 * and authority approval. `policy` is the AgentSession carrying the embedded
 * policy, not a standalone policy object; the owner is the executor of the
 * single member write.
 */
export interface AgentModificationDefaultApprovalRecord {
  policy: AgentObjectRef
  tool: AgentTool
  owner: string
  at: string
  digest?: string
  message?: string
}

export interface AgentModificationRequestStatus {
  phase?: AgentModificationRequestPhase
  owner?: string
  environment?: AgentEnvironment
  requiredAuthorityApprovers?: number
  decisionDeadline?: string
  consent?: AgentConsentRecord
  approvals?: AgentApprovalRecord[]
  /** Set instead of consent/approvals when a session policy pre-approved the request. */
  defaultApproval?: AgentModificationDefaultApprovalRecord
  escalation?: AgentEscalationRecord
  policies?: AgentObjectRef[]
  rejectedByPolicy?: AgentObjectRef
  execution?: AgentModificationExecution
  message?: string
  conditions?: AgentCondition[]
  observedGeneration?: number
}

export interface AgentModificationRequest {
  apiVersion?: string
  kind?: string
  metadata: KubeMetadata
  spec: AgentModificationRequestSpec
  status?: AgentModificationRequestStatus
}

/**
 * One modification request as the server says the caller may act on it.
 *
 * `actions` is the exact set the backend will accept from this caller right
 * now. The console renders only these and never derives authority or quorum
 * from roles, approvals or counters of its own.
 */
export interface AgentModificationRequestView {
  request: AgentModificationRequest
  access: AgentRequestAccess
  tenant?: string
  project?: string
  decidable: boolean
  why?: string
  remainingApprovals: number
  willExecute: boolean
  actions?: string[]
  canCancel: boolean
}

export interface AgentModificationSnapshot {
  before: string
  diff: string
  truncated?: boolean
}

export interface AgentModificationTechnical {
  requestId: string
  target: AgentModificationTarget
  snapshot: AgentModificationSnapshot
  note?: string
}

export type AgentModificationPolicyScope = 'tenant' | 'project' | 'platform'
export type AgentModificationPolicyDefaultAction = 'Manual' | 'Reject' | 'Auto'

export interface AgentModificationPolicySpec {
  kindRules?: import('./agent-session-unified').AgentSessionKindRule[]
  resourceRules?: import('./agent-session-unified').AgentSessionResourceRule[]
  scope: AgentModificationPolicyScope
  tenant?: string
  project?: string
  defaultAction?: AgentModificationPolicyDefaultAction
  decisionTimeout?: string
  allowedTools?: AgentTool[]
}

export interface AgentModificationPolicy {
  apiVersion?: string
  kind?: string
  metadata: KubeMetadata
  spec: AgentModificationPolicySpec
}

/**
 * One request as the caller sees it.
 *
 * The backend answers this rather than the bare object because the console must
 * not re-derive "may I decide this?" from its own copy of the rule: the answer
 * travels with the row, along with the tenant it belongs to and the reason a
 * weaker answer was given (`why`). A read-only row renders no buttons; a
 * decidable one does.
 */
export interface AgentPermissionRequestView {
  request: AgentPermissionRequest
  access: AgentRequestAccess
  decidable: boolean
  /** The server checks the owner's current read access before offering an action. */
  decisionAction: 'approve' | 'escalate' | 'review' | 'none'
  escalated: boolean
  tenant?: string
  why?: string
}

export interface AgentChangeSet {
  namespace: string
  configMapRef: string
  digest: string
  sandboxUID?: string
}

export interface SandboxEdit {
  key: string
  target: { cluster: string; namespace: string; operation: string; resourceVersion?: string }
  fields: Array<{ path: string; before: unknown; after: unknown }>
}
export interface AgentEvidence {
  changeRef?: AgentObjectRef
  checks?: Array<{ name: string; message: string; source: string; digest: string }>
  digest?: string
  sandboxUID?: string
  dryRun?: AgentEvidenceResult
  policy?: AgentEvidenceResult
  quota?: { delta?: Record<string, string>; remaining?: Record<string, string> }
  smokeTest?: AgentEvidenceResult
}

export interface AgentChangeRequestSpec {
  source?: 'Sandbox' | 'Helm' | 'Manual' | 'Session'
  environment?: string
  groupRef: AgentGroupRef
  sessionRef: AgentObjectRef
  summary?: string
  changeSet: AgentChangeSet
  evidence?: AgentEvidence
  idempotencyKey?: string
}

export interface AgentChangeRequestStatus {
  conditions?: Array<{ reason: string; message: string }>
  approvalSnapshot?: { finalApprovers?: string[] }
  phase?: AgentChangeRequestPhase
  requester?: string
  approvals?: AgentApprovalRecord[]
  requiredApprovers?: number
  landedBy?: string
  message?: string
}

export interface AgentChangeRequest {
  changes?: SandboxEdit[]
  /** Optional caller-specific hint from the list endpoint. */
  canApprove?: boolean
  apiVersion?: string
  kind?: string
  metadata: KubeMetadata
  spec: AgentChangeRequestSpec
  status?: AgentChangeRequestStatus
}

/**
 * The unified receipt every asynchronous tool and every human approve/land call
 * answers with (§4.4). A console shows the awaiting state from it rather than
 * re-deriving one from the object.
 */
export interface AgentReceipt {
  requestId: string
  kind: 'PermissionRequest' | 'ChangeRequest' | 'ModificationRequest' | 'SmokeTest' | string
  phase: string
  waitingOn?: string[]
  nextAction?: 'await' | 'done' | string
  expiresAt?: string
  retryAfterSeconds?: number
  message?: string
  links?: { console?: string }
}

/** The platform's list shape for the agent API: a bare page cannot say if it is truncated. */
export interface AgentList<T> {
  items: T[]
  total: number
}
