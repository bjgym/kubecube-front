import type { KubeMetadata } from './api'
import type { AgentGroupRef, AgentSessionModificationApproval, AgentTargetObject, AgentTool } from './agent'

/**
 * The three-level resource MCP session contract.
 *
 * The field names mirror the Go types in
 * `KubeCube/pkg/apis/app/v1/session_scope_types.go` and
 * `agentsession_types.go`: `scope`, `selection`, `capabilities`,
 * `environmentCapabilities`, `approval`, `sandbox` and `ttl`. A legacy session
 * keeps `groupRef`; a new session names `scope` instead.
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
  mode?: 'readonly' | 'sandbox'
  selection?: AgentSessionSelection
  capabilities?: AgentSessionCapability[]
  environmentCapabilities?: AgentEnvironmentCapability[]
  agentEnvGateway?: AgentEnvGateway
  tools?: AgentTool[]
  approval?: AgentSessionApproval
  sandbox?: AgentSessionUnifiedSandbox
  ttl?: string
  /** Legacy owner policy embedded on group sessions. */
  modificationApproval?: AgentSessionModificationApproval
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
  approval?: AgentSessionWriteApproval
}

export interface AgentSessionCreateInput {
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
 * The server-generated effective permission preview.
 *
 * The console renders these rows as they arrive; it never derives the outcome
 * from its own copy of the policy. `items` is the grouping the wizard shows in
 * its fourth step.
 */
export interface AgentSessionPreview {
  items: AgentSessionPreviewItem[]
  agentEnvGateway?: AgentEnvGateway
  ttl?: string
  scope?: string
  tools?: AgentTool[]
  truncated?: boolean
}

export type AgentDeploymentEnvironment = 'dev' | 'staging' | 'prod'

export interface AgentChangeApprovalPolicySpec {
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
