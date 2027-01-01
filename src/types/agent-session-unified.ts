import type { KubeMetadata } from './api'
import type { AgentGroupRef, AgentTargetObject, AgentTool } from './agent'

/**
 * The three-level resource MCP session contract.
 *
 * The field names mirror the Go types in
 * `KubeCube/pkg/apis/app/v1/session_scope_types.go` and
 * `agentsession_types.go`: `scope`, `selection`, `capabilities`,
 * `environmentCapabilities`, `approval`, `permissions`, `sandbox` and `ttl`.
 * A legacy session keeps `groupRef`; a new session names `scope` instead.
 */
export type AgentSessionScopeLevel = 'Tenant' | 'Project' | 'ResourceGroup'

export interface AgentSessionScopeRef {
  name: string
  uid?: string
  cluster?: string
  namespace?: string
}

export interface AgentSessionScope {
  kind: AgentSessionScopeLevel
  ref: AgentSessionScopeRef
}

export type AgentSessionSelectionMode = 'All' | 'Explicit' | 'Dynamic'

export interface AgentSessionSelection {
  mode?: AgentSessionSelectionMode
  resources?: AgentTargetObject[]
  kinds?: string[]
  matchLabels?: Record<string, string>
}

export type AgentSessionCapability = 'kubernetes' | 'environment' | 'helm' | 'sandbox' | 'database' | 'network' | 'pipeline'

export type AgentEnvironmentCapability =
  | 'status'
  | 'access'
  | 'file_read'
  | 'file_write'
  | 'shell'
  | 'process'
  | 'browser'
  | 'middleware_status'
  | 'middleware_query'
  | 'middleware_mount'
  | 'reset'
  | 'delete'
  | 'expose_port'

export type AgentSessionApprovalAction = 'Auto' | 'Manual' | 'ChangeRequest' | 'Deny'

export type AgentSessionApprovalOperation =
  | 'get'
  | 'list'
  | 'events'
  | 'logs'
  | 'yaml'
  | 'apply'
  | 'create'
  | 'update'
  | 'delete'
  | 'exec'
  | 'scale'
  | 'restart'
  | 'set_image'
  | 'render'
  | 'validate'
  | 'chart_versions'
  | 'install'
  | 'upgrade'
  | 'rollback'
  | 'uninstall'
  | 'reset'
  | 'mount_middleware'
  | 'file_read'
  | 'file_write'
  | 'shell'
  | 'browser'

export interface AgentSessionKindRule {
  kind: string
  operations?: AgentSessionApprovalOperation[]
  action: AgentSessionApprovalAction
}

export interface AgentSessionResourceRule {
  uid: string
  apiVersion?: string
  kind?: string
  namespace?: string
  name?: string
  cluster?: string
  operations?: AgentSessionApprovalOperation[]
  action: AgentSessionApprovalAction
}

export interface AgentSessionApproval {
  defaultAction?: AgentSessionApprovalAction
  /** Overrides the decision window of every modification request this session submits. */
  decisionTimeout?: string
  kindRules?: AgentSessionKindRule[]
  resourceRules?: AgentSessionResourceRule[]
}

/** One resource type's operation switches in the session's own allowlist. */
export interface SessionKindPermission {
  group: string
  kind: string
  operations: string[]
}

/** One object-level operation grant or restriction inside the session's range. */
export interface SessionObjectPermission {
  cluster: string
  target: AgentTargetObject
  operations: string[]
}

/**
 * The session's own operation switches, extra object grants and restrictions.
 *
 * `operations` is a pointer on the server so an omitted list keeps the legacy
 * behaviour while an explicit empty list denies every operation. The object
 * lists add operations outside the original range and remove operations from
 * it; an object restriction wins when both name the same operation.
 */
export interface SessionPermissions {
  operations?: SessionKindPermission[]
  additions?: SessionObjectPermission[]
  restrictions?: SessionObjectPermission[]
}

export interface AgentSessionUnifiedSandbox {
  enabled?: boolean
  ttl?: string
  quotaCap?: Record<string, string>
}

/** Gateway names are scoped by AgentEnv. They are never resource-tool grants. */
export interface AgentEnvGateway {
  scope: 'user' | 'ci' | 'env'
  environmentID?: string
  tools: string[]
}

export interface AgentSessionUnifiedSpec {
  owner: { user: string; client?: string }
  scope?: AgentSessionScope
  /** Legacy compatibility field; a new session writes `scope`. */
  groupRef?: AgentGroupRef
  selection?: AgentSessionSelection
  capabilities?: AgentSessionCapability[]
  environmentCapabilities?: AgentEnvironmentCapability[]
  agentEnvGateway?: AgentEnvGateway
  tools?: AgentTool[]
  approval?: AgentSessionApproval
  permissions?: SessionPermissions
  sandbox?: AgentSessionUnifiedSandbox
  ttl?: string
}

export interface AgentSessionUnifiedStatus {
  phase?: 'Pending' | 'Ready' | 'Expired' | 'Revoked'
  expiresAt?: string
  sandboxExpiresAt?: string
  sandboxNamespace?: string
  sandboxNamespaceUID?: string
  tokenJTI?: string
  lastUsedAt?: string
  actions?: number
  conditions?: Array<{ type?: string; status?: string; reason?: string; message?: string }>
}

export interface AgentSessionUnified {
  apiVersion?: string
  kind?: string
  metadata: KubeMetadata
  spec: AgentSessionUnifiedSpec
  status?: AgentSessionUnifiedStatus
}

export interface AgentSessionListParams {
  scope?: AgentSessionScopeLevel
  tenant?: string
  project?: string
  cluster?: string
  namespace?: string
  owner?: string
  phase?: string
}

/**
 * Null explicitly resets a session-level approval value so it inherits again.
 *
 * A merge patch keeps an omitted field, so clearing the session default action
 * or its decision window has to say so with `null` rather than by dropping it.
 */
type AgentSessionWriteApproval = Omit<AgentSessionApproval, 'decisionTimeout' | 'defaultAction'> & {
  decisionTimeout?: string | null
  defaultAction?: AgentSessionApprovalAction | null
}

/** Null explicitly resets the TTL. Omission preserves it on a patch or rebuild. */
type AgentSessionWriteSpec = Omit<AgentSessionUnifiedSpec, 'ttl' | 'approval'> & {
  ttl?: string | null
  approval?: AgentSessionWriteApproval | null
}

export interface AgentSessionCreateInput {
  replicaUIDs?: string[]
  name: string
  namespace?: string
  cluster?: string
  spec: AgentSessionWriteSpec
  recreate?: boolean
}

export interface AgentSessionPatchInput {
  namespace: string
  name: string
  cluster?: string
  spec: AgentSessionWriteSpec
}

export type AgentSessionPreviewOutcome = 'Allowed' | 'ApprovalRequired' | 'ChangeRequired' | 'PermissionRequired' | 'Denied'

/** One factor the backend used to reach a preview row; displayed verbatim. */
export interface AgentSessionPreviewFactor {
  label: string
  value: string
}

export interface AgentSessionPreviewItem {
  label: string
  outcome: AgentSessionPreviewOutcome
  reason?: string
  factors?: AgentSessionPreviewFactor[]
}

/**
 * One structured per-operation verdict from the server's preview.
 *
 * The operation is the approval-operation identifier the session permission
 * switch names, or an environment native tool name for a finer runtime
 * operation. `action` is the session or administrative approval action the
 * server resolved; absent means there is no approval decision to show.
 */
export interface AgentSessionPreviewPermission {
  group: string
  /** Optional API version echoed by the server for a qualified resource type. */
  apiVersion?: string
  kind: string
  operation: string
  outcome: AgentSessionPreviewOutcome
  reason?: string
  uid?: string
  name?: string
  action?: AgentSessionApprovalAction
}

/**
 * The server-generated effective permission preview.
 *
 * The console renders these rows as they arrive; it never derives the outcome
 * from its own copy of the policy. `items` is the grouping the wizard shows in
 * its fourth step.
 */
export interface SandboxReplica {
  source: { name: string; kind: string; uid: string; namespace: string }
  notes?: string[]
  version: string
  blocked?: string
}
export interface SandboxResource {
  apiVersion: string
  kind: string
  metadata: { name: string; namespace: string; uid: string; resourceVersion: string }
  status?: unknown
}
export interface SandboxWorkspace {
  replicas: SandboxReplica[]
  workspace: { resources: SandboxResource[] | null; changes: import('./agent').SandboxEdit[] | null; versions: string[] | null }
  manual: boolean
  history: Array<{ name: string; phase: string; time: string; results: string }> | null
  validation?: { keys: string[]; digest: string; validatedAt: string; job: string } | null
  smokeTests?: Array<{ name: string; phase: string; jobName: string }>
}
export interface AgentSessionPreview {
  replicas?: SandboxReplica[]
  selection?: AgentSessionSelection
  configuredTools?: AgentTool[]
  items: AgentSessionPreviewItem[]
  permissions?: AgentSessionPreviewPermission[]
  agentEnvGateway?: AgentEnvGateway
  ttl?: string
  scope?: string
  tools?: AgentTool[]
  truncated?: boolean
}

export type AgentDeploymentEnvironment = 'dev' | 'staging' | 'prod'

export interface AgentChangeApprovalPolicySpec {
  finalApprovers?: Partial<Record<AgentDeploymentEnvironment, string[]>>
  requiredApprovers?: Partial<Record<AgentDeploymentEnvironment, number>>
}

/**
 * The platform's singleton change-order approval policy
 * (`KubeCube/pkg/apis/app/v1/changeapprovalpolicy_types.go`). It governs
 * ChangeRequest quorum only.
 */
export interface AgentChangeApprovalPolicy {
  apiVersion?: string
  kind?: string
  metadata: KubeMetadata
  spec: AgentChangeApprovalPolicySpec
}

export const CHANGE_APPROVAL_POLICY_NAME = 'platform'

export const DEFAULT_CHANGE_APPROVER_COUNTS: Record<AgentDeploymentEnvironment, number> = {
  dev: 0,
  staging: 1,
  prod: 2,
}

export const MAX_CHANGE_APPROVERS = 5
