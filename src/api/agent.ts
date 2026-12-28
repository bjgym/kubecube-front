import { msg } from '@/shell/i18n/messages'
import { request } from './http'
import type {
  AgentChangeRequest,
  AgentHelmReleaseBinding,
  AgentList,
  AgentMemberCandidateList,
  AgentMemberRef,
  AgentMemberList,
  AgentModificationPolicy,
  AgentModificationPolicySpec,
  AgentModificationRequestView,
  AgentModificationTechnical,
  AgentPermission,
  AgentPermissionConstraints,
  AgentPermissionExecution,
  AgentPermissionOptions,
  AgentPermissionOperation,
  AgentPermissionRequestView,
  AgentPermissionResolved,
  AgentSandboxNetworkPolicy,
  AgentSandboxNetworkPolicySpec,
  AgentReceipt,
  AgentSession,
  AgentSessionModificationApproval,
  AgentTemplatePolicy,
  AgentSessionMode,
  AgentTool,
  AgentTargetObject,
  ResourceGroup,
} from '@/types/agent'
import type {
  AgentChangeApprovalPolicy,
  AgentChangeApprovalPolicySpec,
  AgentSessionCreateInput,
  AgentSessionListParams,
  AgentSessionPatchInput,
  AgentSessionPreview,
  AgentSessionPreviewItem,
  AgentSessionPreviewOutcome,
  AgentSessionUnified,
  AgentSessionUnifiedSpec,
} from '@/types/agent-session-unified'

/**
 * The human-facing agent API (§4.5).
 *
 * Two shapes need normalising rather than trusting: a list may arrive as the
 * platform's `{items,total}` envelope or as a bare array, and a create answers
 * the created session under `session` with 202. Normalising here keeps every
 * page on one shape and keeps a backend that changes its envelope from breaking
 * a table silently.
 */

const base = '/api/v1/cube'

function recordOf(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

/**
 * The query parameters of one agent request.
 *
 * `namespace` is always the logical member namespace (for example `gym` or
 * `vendor-prod`), and `cluster` is the workspace the request is addressed to.
 * A namespace-grain workspace is addressed by both halves because the platform
 * stores its objects under a namespace derived from the pair. Cluster-grain
 * callers may omit `cluster`, which keeps the legacy request working.
 */
function agentParams(namespace?: string, cluster?: string, extra: Record<string, string> = {}): Record<string, string> | undefined {
  const params: Record<string, string> = { ...extra }
  if (namespace) params.namespace = namespace
  if (cluster) params.cluster = cluster
  return Object.keys(params).length ? params : undefined
}

/**
 * previewSample renders one preview sample as a line a person can read.
 *
 * The backend answers the sample as the objects themselves (namespace,
 * apiVersion, kind, name), because a caller may want to link them; the console
 * shows a line of text. Both spellings are accepted here so a backend that
 * switches between them does not make every preview read "[object Object]".
 */
export function previewSample(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value
    .map((entry) => {
      if (typeof entry === 'string') return entry
      const object = recordOf(entry)
      const name = String(object.name || '')
      if (!name) return ''
      const where = String(object.namespace || '')
      const kind = String(object.kind || '')
      return [where, kind, name].filter(Boolean).join('/')
    })
    .filter(Boolean)
}

/**
 * permissionPreviewOf reads the two halves of a scope preview.
 *
 * One reader for both endpoints: an authorization and a request answer the same
 * shape, and reading them through two copies of the mapping is how one of them
 * ends up without a field the other has.
 */
function permissionPreviewOf(data: Record<string, unknown>): AgentPermissionResolved {
  const count = (value: unknown): number => Math.max(0, Number(value) || 0)
  const strings = (value: unknown): string[] | undefined => {
    if (!Array.isArray(value)) return undefined
    const list = value.map((entry) => String(entry)).filter(Boolean)
    return list.length ? list : undefined
  }
  const pairs = (value: unknown): Record<string, string> | undefined => {
    const input = recordOf(value)
    const keys = Object.keys(input)
    if (!keys.length) return undefined
    return Object.fromEntries(keys.map((key) => [key, String(input[key])]))
  }
  const counts = (value: unknown): Record<string, number> | undefined => {
    const input = recordOf(value)
    const keys = Object.keys(input)
    if (!keys.length) return undefined
    return Object.fromEntries(keys.map((key) => [key, count(input[key])]))
  }

  return {
    objects: count(data.objects),
    members: count(data.members) || undefined,
    namespaces: count(data.namespaces),
    truncated: Boolean(data.truncated),
    scanLimit: count(data.scanLimit) || undefined,
    sample: previewSample(data.sample),
    tools: strings(data.tools),
    kinds: strings(data.kinds),
    matchLabels: pairs(data.matchLabels),
    matchAnnotations: pairs(data.matchAnnotations),
    ttl: String(data.ttl || '') || undefined,
    source: String(data.source || '') || undefined,
    request: String(data.request || '') || undefined,
    byKind: counts(data.byKind),
    absorbedBy: String(data.absorbedBy || '') || undefined,
  }
}

const SESSION_PREVIEW_OUTCOMES: readonly AgentSessionPreviewOutcome[] = [
  'Allowed',
  'ApprovalRequired',
  'ChangeRequired',
  'PermissionRequired',
  'Denied',
]

function sessionPreviewOutcomeOf(value: unknown): AgentSessionPreviewOutcome {
  return SESSION_PREVIEW_OUTCOMES.includes(value as AgentSessionPreviewOutcome) ? (value as AgentSessionPreviewOutcome) : 'Denied'
}

function previewText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed || undefined
}

function previewScopeText(value: unknown): string | undefined {
  if (!value) return undefined
  if (typeof value === 'string') return value.trim() || undefined
  const scope = recordOf(value)
  const kind = previewText(scope.kind)
  const name = previewText(recordOf(scope.ref).name)
  return [kind, name].filter(Boolean).join(' · ') || undefined
}

function previewItemsOfResources(resources: unknown): AgentSessionPreviewItem[] {
  if (!Array.isArray(resources)) return []
  const items: AgentSessionPreviewItem[] = []
  for (const rawResource of resources) {
    const resource = recordOf(rawResource)
    const kind = previewText(resource.kind)
    const name = previewText(resource.name)
    const target = [kind, name].filter(Boolean).join('/') || previewText(resource.namespace) || msg('资源')
    const operations = Array.isArray(resource.operations) ? resource.operations : []
    for (const rawOperation of operations) {
      const operation = recordOf(rawOperation)
      const action = previewText(operation.operation)
      const outcome = sessionPreviewOutcomeOf(operation.outcome)
      const reason = previewText(operation.reason)
      const tool = previewText(operation.tool)
      const grant = previewText(operation.grant)
      const factors = [...(tool ? [{ label: msg('工具'), value: tool }] : []), ...(grant ? [{ label: msg('授权'), value: grant }] : [])]
      items.push({
        label: action ? `${target} · ${action}` : target,
        outcome,
        ...(reason ? { reason } : {}),
        ...(factors.length ? { factors } : {}),
      })
    }
  }
  return items
}

function normalizePreviewItems(rawItems: unknown[]): AgentSessionPreviewItem[] {
  return rawItems
    .map((entry) => {
      if (typeof entry === 'string') {
        return { label: entry, outcome: 'Allowed' as AgentSessionPreviewOutcome }
      }
      const item = recordOf(entry)
      const label = String(item.label || item.summary || item.text || '').trim()
      if (!label) return null
      const factors = Array.isArray(item.factors)
        ? item.factors
            .map((factor) => {
              const value = recordOf(factor)
              const factorLabel = String(value.label || '').trim()
              if (!factorLabel) return null
              return { label: factorLabel, value: String(value.value || '') }
            })
            .filter((factor): factor is { label: string; value: string } => Boolean(factor))
        : undefined
      const reason = String(item.reason || '').trim()
      const entryOutcome = sessionPreviewOutcomeOf(item.outcome)
      return {
        label,
        outcome: entryOutcome,
        ...(reason ? { reason } : {}),
        ...(factors?.length ? { factors } : {}),
      }
    })
    .filter((item): item is AgentSessionPreviewItem => Boolean(item))
}

/**
 * Normalises the server-generated effective permission preview.
 *
 * The console renders these rows verbatim; it never re-derives an outcome from
 * the session draft. The real effective-permissions response carries
 * `resources[].operations[]`; the legacy `items` and bare-array spellings stay
 * accepted so one reader serves every answer the backend has shipped.
 */
export function sessionPreviewOf(payload: unknown): AgentSessionPreview {
  const data = recordOf(payload)
  const gateway = recordOf(data.agentEnvGateway ?? recordOf(data.session).agentEnvGateway)
  const items = Array.isArray(payload)
    ? normalizePreviewItems(payload)
    : Array.isArray(data.items)
      ? normalizePreviewItems(data.items)
      : previewItemsOfResources(data.resources)
  const tools = Array.isArray(data.tools) ? data.tools.map((tool) => String(tool)).filter(Boolean) : undefined
  const ttl = previewText(data.ttl) || previewText(recordOf(data.session).ttl)
  const scope = previewScopeText(data.scope) || previewScopeText(recordOf(data.session).scope)
  return {
    items,
    ...((gateway.scope === 'user' || gateway.scope === 'ci' || gateway.scope === 'env') &&
    Array.isArray(gateway.tools) &&
    gateway.tools.every((tool) => typeof tool === 'string')
      ? {
          agentEnvGateway: {
            scope: gateway.scope,
            tools: gateway.tools,
            ...(previewText(gateway.environmentID) ? { environmentID: previewText(gateway.environmentID) } : {}),
          },
        }
      : {}),
    ...(ttl ? { ttl } : {}),
    ...(scope ? { scope } : {}),
    ...(tools?.length ? { tools: tools as AgentSessionPreview['tools'] } : {}),
    ...(data.truncated !== undefined ? { truncated: Boolean(data.truncated) } : {}),
  }
}

export function toAgentList<T>(payload: unknown): AgentList<T> {
  if (Array.isArray(payload)) return { items: payload as T[], total: payload.length }
  const data = recordOf(payload)
  const items = Array.isArray(data.items) ? (data.items as T[]) : []
  const total = Number(data.total)
  return { items, total: Number.isFinite(total) ? total : items.length }
}

/** One request to associate an existing Helm release with a group. */
export interface AgentHelmBindingInput {
  name: string
  /** Without this the server only renders the binding and answers its digest. */
  confirm?: boolean
  /** The digest the preview answered with; required when `confirm` is true. */
  digest?: string
}

/** The preview (and the confirmed result) of one Helm release association. */
export interface AgentHelmBindingPreview {
  binding: AgentHelmReleaseBinding
  digest: string
}

export interface ResourceGroupInput {
  namespace: string
  name: string
  displayName?: string
  description?: string
  cluster: string
  defaultMode?: AgentSessionMode
  maxSessionTTL?: string
  templatePolicy?: AgentTemplatePolicy
}

export interface SessionInput {
  name: string
  mode: AgentSessionMode
  client?: string
  /** Legacy sandbox TTL, independent of spec.ttl. */
  ttl?: string
  sessionTtl?: string | null
  /**
   * The default-approval policy stored on the session. Sending `{}` is an
   * explicit "no policy", which matters for clone/rebuild retries and clears
   * a copied policy instead of letting the backend inherit it.
   */
  modificationApproval?: AgentSessionModificationApproval
  /**
   * Rebuild one owned terminal session of the same name: delete its record and
   * create a fresh session with a new UID. Only the explicit 重建 action sets it.
   */
  recreate?: boolean
}

export interface AgentPermissionInput {
  name: string
  namespace: string
  cluster: string
  /** The session this extra authorization belongs to. */
  session?: { name: string; namespace: string; uid?: string }
  /** A group-scoped manual grant is written instead of a session grant. */
  scope?: 'session' | 'group'
  group?: { name: string; namespace: string; uid?: string; cluster?: string }
  namespaces: string[]
  kinds?: string[]
  matchLabels?: Record<string, string>
  matchAnnotations?: Record<string, string>
  objects?: AgentTargetObject[]
  excludeKinds?: string[]
  excludeObjects?: AgentTargetObject[]
  tools?: AgentTool[]
  operations?: AgentPermissionOperation[]
  execution?: AgentPermissionExecution
  constraints?: AgentPermissionConstraints
  effect?: 'Allow' | 'Deny'
  ttl?: string
}

function groupBody(input: ResourceGroupInput): ResourceGroup {
  return {
    apiVersion: 'app.kubecube.io/v1',
    kind: 'ResourceGroup',
    metadata: { name: input.name, namespace: input.namespace },
    spec: {
      ...(input.displayName ? { displayName: input.displayName } : {}),
      ...(input.description ? { description: input.description } : {}),
      cluster: input.cluster,
      ...(input.templatePolicy ? { templatePolicy: input.templatePolicy } : {}),
      agent: {
        ...(input.defaultMode ? { defaultMode: input.defaultMode } : {}),
        ...(input.maxSessionTTL ? { maxSessionTTL: input.maxSessionTTL } : {}),
      },
    },
  }
}

export function permissionBody(input: AgentPermissionInput): AgentPermission {
  const groupScoped = input.scope === 'group' && Boolean(input.group)
  return {
    apiVersion: 'app.kubecube.io/v1',
    kind: 'AgentPermission',
    metadata: { name: input.name, namespace: input.namespace },
    spec: {
      cluster: input.cluster,
      ...(groupScoped
        ? {
            groupRef: {
              name: input.group?.name || '',
              namespace: input.group?.namespace || input.namespace,
              uid: input.group?.uid || '',
              cluster: input.group?.cluster || input.cluster,
            },
          }
        : input.session
          ? { sessionRef: input.session }
          : {}),
      namespaces: input.namespaces,
      target: {
        ...(input.kinds?.length ? { kinds: input.kinds } : {}),
        ...(input.matchLabels && Object.keys(input.matchLabels).length ? { matchLabels: input.matchLabels } : {}),
        ...(input.matchAnnotations && Object.keys(input.matchAnnotations).length ? { matchAnnotations: input.matchAnnotations } : {}),
        ...(input.objects?.length ? { objects: input.objects } : {}),
        ...(input.excludeKinds?.length ? { excludeKinds: input.excludeKinds } : {}),
        ...(input.excludeObjects?.length ? { excludeObjects: input.excludeObjects } : {}),
      },
      ...(input.operations?.length ? { operations: input.operations } : { tools: input.tools || [] }),
      ...(input.execution ? { execution: input.execution } : {}),
      ...(input.constraints ? { constraints: input.constraints } : {}),
      effect: input.effect || 'Allow',
      ...(input.ttl ? { ttl: input.ttl } : {}),
      source: 'Manual',
    },
  }
}

export const agentApi = {
  // Resource groups and their declared members.
  async listResourceGroups(namespace?: string, cluster?: string): Promise<AgentList<ResourceGroup>> {
    return toAgentList<ResourceGroup>(await request({ url: `${base}/resourcegroups`, params: agentParams(namespace, cluster) }))
  },
  createResourceGroup: (input: ResourceGroupInput) =>
    request<ResourceGroup>({
      url: `${base}/resourcegroups`,
      method: 'POST',
      params: agentParams(input.namespace, input.cluster),
      data: groupBody(input),
    }),
  getResourceGroup: (namespace: string, name: string, cluster?: string, signal?: AbortSignal) =>
    request<ResourceGroup>({
      url: `${base}/resourcegroups/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}`,
      params: agentParams(undefined, cluster),
      signal,
    }),
  patchResourceGroup: (namespace: string, name: string, patch: Record<string, unknown>, cluster?: string) =>
    request<ResourceGroup>({
      url: `${base}/resourcegroups/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}`,
      method: 'PATCH',
      params: agentParams(undefined, cluster),
      data: patch,
    }),
  deleteResourceGroup: (namespace: string, name: string, cluster?: string) =>
    request<unknown>({
      url: `${base}/resourcegroups/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}`,
      method: 'DELETE',
      params: agentParams(undefined, cluster),
    }),
  /**
   * Associate one existing Helm release with a group.
   *
   * A call without `confirm` renders the binding and answers with the digest of
   * that exact preview; the release is not written. The confirmed call repeats
   * the same route with `confirm: true` and the digest, so a release whose
   * revision changed between preview and confirmation is refused instead of
   * silently bound at its new state.
   */
  bindHelmRelease: (namespace: string, group: string, input: AgentHelmBindingInput, cluster?: string) =>
    request<AgentHelmBindingPreview>({
      url: `${base}/resourcegroups/${encodeURIComponent(namespace)}/${encodeURIComponent(group)}/helm-bindings`,
      method: 'POST',
      params: agentParams(undefined, cluster),
      data: input,
    }),
  declareMember: (namespace: string, group: string, member: AgentMemberRef & { namespace?: string }, cluster?: string) =>
    request<unknown>({
      url: `${base}/resourcegroups/${encodeURIComponent(namespace)}/${encodeURIComponent(group)}/members`,
      method: 'POST',
      params: agentParams(undefined, cluster),
      data: { apiVersion: member.apiVersion, kind: member.kind, name: member.name },
    }),
  releaseMember: (namespace: string, group: string, kind: string, name: string, apiVersion: string, cluster?: string) =>
    request<unknown>({
      url: `${base}/resourcegroups/${encodeURIComponent(namespace)}/${encodeURIComponent(group)}/members/${encodeURIComponent(kind)}/${encodeURIComponent(name)}`,
      method: 'DELETE',
      params: agentParams(undefined, cluster, { apiVersion }),
    }),
  /**
   * The group's member list, by name: what a person declared and what the
   * owner chain reached. The group's status carries counts; this answers
   * "which objects", which is the question a count cannot.
   */
  async listMembers(namespace: string, group: string, cluster?: string): Promise<AgentMemberList> {
    const payload = await request<unknown>({
      url: `${base}/resourcegroups/${encodeURIComponent(namespace)}/${encodeURIComponent(group)}/members`,
      params: agentParams(undefined, cluster),
      silent: true,
    })
    return recordOf(payload) as unknown as AgentMemberList
  },
  /**
   * Objects in the group's namespace a person can declare next.
   *
   * The add-member picker uses this to offer a searchable list, while manual
   * entry remains available for an object outside what the caller can list.
   */
  async listMemberCandidates(namespace: string, group: string, cluster?: string): Promise<AgentMemberCandidateList> {
    const payload = await request<unknown>({
      url: `${base}/resourcegroups/${encodeURIComponent(namespace)}/${encodeURIComponent(group)}/members/candidates`,
      params: agentParams(undefined, cluster),
      silent: true,
    })
    return recordOf(payload) as unknown as AgentMemberCandidateList
  },
  /**
   * The kinds, objects, labels and annotations the manual-authorization editor
   * can offer for the selected namespaces.
   *
   * The server gates the read with the same permission the create call needs
   * and walks the member cluster as the logged-in user. The answer is a hint:
   * manual entry stays available when a kind cannot be listed or an object is
   * not returned.
   */
  async listPermissionOptions(
    namespace: string,
    group: string,
    options: { cluster?: string; namespaces?: string[]; kinds?: string[] } = {},
  ): Promise<AgentPermissionOptions> {
    const extra: Record<string, string> = {}
    if (options.namespaces?.length) extra.namespaces = options.namespaces.join(',')
    if (options.kinds?.length) extra.kinds = options.kinds.join(',')
    const payload = await request<unknown>({
      url: `${base}/resourcegroups/${encodeURIComponent(namespace)}/${encodeURIComponent(group)}/permission-options`,
      params: agentParams(undefined, options.cluster, extra),
      silent: true,
    })
    return recordOf(payload) as unknown as AgentPermissionOptions
  },

  // Sessions and the one token each may carry.
  async listSessions(namespace: string, group: string, cluster?: string): Promise<AgentList<AgentSession>> {
    return toAgentList<AgentSession>(
      await request({
        url: `${base}/resourcegroups/${encodeURIComponent(namespace)}/${encodeURIComponent(group)}/sessions`,
        params: agentParams(undefined, cluster),
      }),
    )
  },
  /** A create answers 202 and the session's phase is the controller's to write. */
  createSession: async (namespace: string, group: string, input: SessionInput, cluster?: string): Promise<AgentSession> => {
    const approval = input.modificationApproval
    const payload = await request<unknown>({
      url: `${base}/resourcegroups/${encodeURIComponent(namespace)}/${encodeURIComponent(group)}/sessions`,
      method: 'POST',
      params: agentParams(undefined, cluster),
      data: {
        apiVersion: 'app.kubecube.io/v1',
        kind: 'AgentSession',
        metadata: { name: input.name, namespace },
        spec: {
          ...(input.client ? { owner: { client: input.client } } : {}),
          mode: input.mode,
          ...(input.sessionTtl !== undefined ? { ttl: input.sessionTtl } : {}),
          ...(input.ttl ? { sandbox: { ttl: input.ttl } } : {}),
          // `undefined` omits the field so a normal create stores no policy (or
          // a rebuild inherits the old session's); `{}` is an explicit clear.
          ...(approval !== undefined ? { modificationApproval: approval } : {}),
        },
        ...(input.recreate ? { recreate: true } : {}),
      },
    })
    return (recordOf(payload).session as AgentSession | undefined) || (payload as AgentSession)
  },
  getSession: (namespace: string, name: string, cluster?: string) =>
    request<AgentSession>({
      url: `${base}/agentsessions/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}`,
      params: agentParams(undefined, cluster),
    }),
  revokeSession: (namespace: string, name: string, cluster?: string) =>
    request<AgentSession>({
      url: `${base}/agentsessions/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}`,
      method: 'DELETE',
      params: agentParams(undefined, cluster),
    }),
  /**
   * Replace the policy embedded on one session. The session owner is the only
   * caller; `{}` clears the embedded policy and restores normal approval.
   */
  async updateSessionModificationApproval(
    namespace: string,
    name: string,
    spec: AgentSessionModificationApproval | null,
    cluster?: string,
  ): Promise<AgentSession> {
    const payload = await request<unknown>({
      url: `${base}/agentsessions/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}/modification-approval`,
      method: 'PUT',
      params: agentParams(undefined, cluster),
      data: { spec: spec ?? {} },
      silent: true,
    })
    return (recordOf(payload).session as AgentSession | undefined) || (payload as AgentSession)
  },
  /** Only a Ready session gets a token; the string is answered once and never stored. */
  async issueSessionToken(namespace: string, name: string, cluster?: string): Promise<{ token: string; session: AgentSession }> {
    const payload = await request<unknown>({
      url: `${base}/agentsessions/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}/token`,
      method: 'POST',
      params: agentParams(undefined, cluster),
    })
    const data = recordOf(payload)
    return { token: String(data.token || ''), session: (data.session as AgentSession | undefined) || (payload as AgentSession) }
  },

  // Authorizations.
  async listAgentPermissions(namespace?: string, options?: { silent?: boolean }): Promise<AgentList<AgentPermission>> {
    return toAgentList<AgentPermission>(
      await request({ url: `${base}/agentpermissions`, params: namespace ? { namespace } : undefined, silent: options?.silent }),
    )
  },
  createAgentPermission: (input: AgentPermissionInput) =>
    request<AgentPermission>({
      url: `${base}/agentpermissions`,
      method: 'POST',
      params: { namespace: input.namespace },
      data: permissionBody(input),
    }),
  /** A YAML-authored authorization is posted as the object it describes. */
  createAgentPermissionObject: (permission: AgentPermission) =>
    request<AgentPermission>({
      url: `${base}/agentpermissions`,
      method: 'POST',
      params: { namespace: permission.metadata.namespace || '' },
      data: permission,
    }),
  getAgentPermission: (namespace: string, name: string) =>
    request<AgentPermission>({
      url: `${base}/agentpermissions/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}`,
    }),
  deleteAgentPermission: (namespace: string, name: string) =>
    request<unknown>({
      url: `${base}/agentpermissions/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}`,
      method: 'DELETE',
    }),
  revokeAgentPermission: (namespace: string, name: string) =>
    request<AgentPermission>({
      url: `${base}/agentpermissions/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}/revoke`,
      method: 'POST',
    }),
  /**
   * Take a pause off a group's baseline.
   *
   * Only the baseline can be paused, and only the baseline can be restored: a
   * scoped authorization is retired by its own phase and by nothing else, so
   * this route answers 400 for one. The phase is left to the controller, which
   * derives it from whether any session still needs the group.
   */
  restoreAgentPermission: (namespace: string, name: string) =>
    request<AgentPermission>({
      url: `${base}/agentpermissions/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}/restore`,
      method: 'POST',
    }),
  /** The group's sandbox network policy, or null when the closed default is in force. */
  async getSandboxNetworkPolicy(namespace: string, group: string, cluster?: string): Promise<AgentSandboxNetworkPolicy | null> {
    const payload = await request<unknown>({
      url: `${base}/resourcegroups/${encodeURIComponent(namespace)}/${encodeURIComponent(group)}/sandbox-network-policy`,
      params: agentParams(undefined, cluster),
    })
    const policy = recordOf(payload).policy
    return policy && typeof policy === 'object' ? (policy as AgentSandboxNetworkPolicy) : null
  },
  async putSandboxNetworkPolicy(
    namespace: string,
    group: string,
    input: AgentSandboxNetworkPolicySpec,
    cluster?: string,
  ): Promise<AgentSandboxNetworkPolicy> {
    const payload = await request<unknown>({
      url: `${base}/resourcegroups/${encodeURIComponent(namespace)}/${encodeURIComponent(group)}/sandbox-network-policy`,
      method: 'PUT',
      params: agentParams(undefined, cluster),
      data: {
        dnsAllowed: Boolean(input.dnsAllowed),
        allowAllEgress: Boolean(input.allowAllEgress),
        egress: input.egress || [],
      },
    })
    return (recordOf(payload).policy || payload) as AgentSandboxNetworkPolicy
  },
  deleteSandboxNetworkPolicy: (namespace: string, group: string, cluster?: string) =>
    request<unknown>({
      url: `${base}/resourcegroups/${encodeURIComponent(namespace)}/${encodeURIComponent(group)}/sandbox-network-policy`,
      method: 'DELETE',
      params: agentParams(undefined, cluster),
    }),
  /** The preview answers the count a reviewer reads; it is never the decision. */
  async resolveAgentPermission(namespace: string, name: string): Promise<AgentPermissionResolved> {
    // A read, like the request-centre's: the view that asked owns the wording of
    // the refusal. Without this the interceptor toasts and the caller toasts the
    // same failure twice, and a refusal this specific ("this authorization was
    // written for a session that has since been recreated") is not a one-line
    // message a toast can carry.
    const payload = await request<unknown>({
      url: `${base}/agentpermissions/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}/resolved`,
      silent: true,
    })
    return permissionPreviewOf(recordOf(payload))
  },

  // Permission requests.
  /** Only the owner's records and explicitly forwarded requests the caller may review. */
  async listPermissionRequests(params: { namespace?: string; phase?: string } = {}): Promise<AgentList<AgentPermissionRequestView>> {
    return toAgentList<AgentPermissionRequestView>(
      await request({
        url: `${base}/permissionrequests`,
        params: { ...(params.namespace ? { namespace: params.namespace } : {}), ...(params.phase ? { phase: params.phase } : {}) },
        silent: true,
      }),
    )
  },
  getPermissionRequest: (namespace: string, name: string) =>
    request<AgentPermissionRequestView>({
      url: `${base}/permissionrequests/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}`,
      silent: true,
    }),
  /** The preview answers the count a reviewer reads; it is never the decision. */
  async resolvePermissionRequest(namespace: string, name: string): Promise<AgentPermissionResolved> {
    const payload = await request<unknown>({
      url: `${base}/permissionrequests/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}/resolved`,
      silent: true,
    })
    return permissionPreviewOf(recordOf(payload))
  },
  approvePermissionRequest: (namespace: string, name: string, options?: { escalate: true }) =>
    request<AgentReceipt>({
      url: `${base}/permissionrequests/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}/approve`,
      method: 'POST',
      data: options?.escalate ? { escalate: true } : {},
    }),
  rejectPermissionRequest: (namespace: string, name: string, message?: string) =>
    request<AgentReceipt>({
      url: `${base}/permissionrequests/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}/reject`,
      method: 'POST',
      data: message ? { message } : {},
    }),

  // Change requests.
  async listChangeRequests(namespace?: string): Promise<AgentList<AgentChangeRequest>> {
    return toAgentList<AgentChangeRequest>(await request({ url: `${base}/changerequests`, params: namespace ? { namespace } : undefined }))
  },
  getChangeRequest: (namespace: string, name: string) =>
    request<AgentChangeRequest>({
      url: `${base}/changerequests/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}`,
    }),
  approveChangeRequest: (namespace: string, name: string) =>
    request<AgentReceipt>({
      url: `${base}/changerequests/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}/approve`,
      method: 'POST',
      data: {},
    }),
  rejectChangeRequest: (namespace: string, name: string, message?: string) =>
    request<AgentReceipt>({
      url: `${base}/changerequests/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}/reject`,
      method: 'POST',
      data: message ? { message } : {},
    }),
  landChangeRequest: (namespace: string, name: string) =>
    request<AgentReceipt>({
      url: `${base}/changerequests/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}/land`,
      method: 'POST',
      data: {},
    }),
  cancelChangeRequest: (namespace: string, name: string) =>
    request<AgentReceipt>({
      url: `${base}/changerequests/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}/cancel`,
      method: 'POST',
      data: {},
    }),

  // Modification requests. Every decision answer is a server-derived view:
  // the console reads `access`, `decidable`, `why`, `remainingApprovals`,
  // `willExecute` and `actions` from it instead of re-deriving authority.
  async listModificationRequests(params: { namespace?: string; phase?: string } = {}): Promise<AgentList<AgentModificationRequestView>> {
    return toAgentList<AgentModificationRequestView>(
      await request({
        url: `${base}/modificationrequests`,
        params: { ...(params.namespace ? { namespace: params.namespace } : {}), ...(params.phase ? { phase: params.phase } : {}) },
        silent: true,
      }),
    )
  },
  getModificationRequest: (namespace: string, name: string) =>
    request<AgentModificationRequestView>({
      url: `${base}/modificationrequests/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}`,
      silent: true,
    }),
  /** Read-only YAML/diff stored at submission; never an execution input. */
  getModificationRequestTechnical: (namespace: string, name: string) =>
    request<AgentModificationTechnical>({
      url: `${base}/modificationrequests/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}/technical`,
      silent: true,
    }),
  consentModificationRequest: (
    namespace: string,
    name: string,
    decision: 'approve' | 'reject',
    message?: string,
    options?: { escalate: true },
  ) =>
    request<AgentModificationRequestView>({
      url: `${base}/modificationrequests/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}/consent`,
      method: 'POST',
      data: { decision, ...(message ? { message } : {}), ...(decision === 'approve' && options?.escalate ? { escalate: true } : {}) },
      silent: true,
    }),
  approveModificationRequest: (namespace: string, name: string) =>
    request<AgentModificationRequestView>({
      url: `${base}/modificationrequests/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}/approve`,
      method: 'POST',
      data: {},
      silent: true,
    }),
  rejectModificationRequest: (namespace: string, name: string, message?: string) =>
    request<AgentModificationRequestView>({
      url: `${base}/modificationrequests/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}/reject`,
      method: 'POST',
      data: message ? { message } : {},
      silent: true,
    }),
  cancelModificationRequest: (namespace: string, name: string, message?: string) =>
    request<AgentModificationRequestView>({
      url: `${base}/modificationrequests/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}/cancel`,
      method: 'POST',
      data: message ? { message } : {},
      silent: true,
    }),

  // Administrator guardrail policies. Listing answers the tenant, project and
  // platform guardrails this caller may manage; session policies are embedded
  // on AgentSession and managed by their owner through the session PUT above.
  async listModificationPolicies(): Promise<AgentList<AgentModificationPolicy>> {
    return toAgentList<AgentModificationPolicy>(await request({ url: `${base}/modificationapprovalpolicies`, silent: true }))
  },
  createModificationPolicy: (spec: AgentModificationPolicySpec) =>
    request<AgentModificationPolicy>({
      url: `${base}/modificationapprovalpolicies`,
      method: 'POST',
      data: { spec },
      silent: true,
    }),
  updateModificationPolicy: (name: string, spec: AgentModificationPolicySpec) =>
    request<AgentModificationPolicy>({
      url: `${base}/modificationapprovalpolicies/${encodeURIComponent(name)}`,
      method: 'PUT',
      data: { spec },
      silent: true,
    }),
  deleteModificationPolicy: (name: string) =>
    request<unknown>({
      url: `${base}/modificationapprovalpolicies/${encodeURIComponent(name)}`,
      method: 'DELETE',
      silent: true,
    }),

  // Three-level resource sessions. The collection route lists and creates any
  // supported scope; the legacy per-group routes above stay available for
  // sessions that still live in a group's page.
  async listAgentSessions(params: AgentSessionListParams = {}): Promise<AgentList<AgentSessionUnified>> {
    const query: Record<string, string> = {}
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null && value !== '') query[key] = String(value)
    }
    return toAgentList<AgentSessionUnified>(
      await request<unknown>({
        url: `${base}/agentsessions`,
        params: Object.keys(query).length ? query : undefined,
        silent: true,
      }),
    )
  },
  async createAgentSession(input: AgentSessionCreateInput): Promise<AgentSessionUnified> {
    const payload = await request<unknown>({
      url: `${base}/agentsessions`,
      method: 'POST',
      params: agentParams(input.namespace, input.cluster),
      data: {
        apiVersion: 'app.kubecube.io/v1',
        kind: 'AgentSession',
        metadata: { name: input.name, ...(input.namespace ? { namespace: input.namespace } : {}) },
        spec: input.spec,
        ...(input.recreate ? { recreate: true } : {}),
      },
    })
    return (recordOf(payload).session as AgentSessionUnified | undefined) || (payload as AgentSessionUnified)
  },
  /**
   * The server's effective-permission preview for a draft session.
   *
   * The console never computes this locally; it sends the same `spec` it would
   * create and renders the answer in step four of the wizard.
   */
  async previewAgentSession(
    spec: AgentSessionUnifiedSpec,
    options: { namespace?: string; cluster?: string } = {},
  ): Promise<AgentSessionPreview> {
    const payload = await request<unknown>({
      url: `${base}/agentsessions/preview`,
      method: 'POST',
      params: agentParams(options.namespace, options.cluster),
      data: { spec },
      silent: true,
    })
    return sessionPreviewOf(payload)
  },
  async patchAgentSession(input: AgentSessionPatchInput): Promise<AgentSessionUnified> {
    const payload = await request<unknown>({
      url: `${base}/agentsessions/${encodeURIComponent(input.namespace)}/${encodeURIComponent(input.name)}`,
      method: 'PATCH',
      params: agentParams(undefined, input.cluster),
      data: { spec: input.spec },
      silent: true,
    })
    return (recordOf(payload).session as AgentSessionUnified | undefined) || (payload as AgentSessionUnified)
  },
  /** The effective permissions of an existing session, generated by the server. */
  async getAgentSessionEffectivePermissions(namespace: string, name: string, cluster?: string): Promise<AgentSessionPreview> {
    const payload = await request<unknown>({
      url: `${base}/agentsessions/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}/effective-permissions`,
      params: agentParams(undefined, cluster),
      silent: true,
    })
    return sessionPreviewOf(payload)
  },

  // Platform change-order approval counts. Only a platform administrator may
  // change them; the console omits the controls for every other identity.
  async listChangeApprovalPolicies(): Promise<AgentList<AgentChangeApprovalPolicy>> {
    return toAgentList<AgentChangeApprovalPolicy>(await request<unknown>({ url: `${base}/changeapprovalpolicies`, silent: true }))
  },
  updateChangeApprovalPolicy: (name: string, spec: AgentChangeApprovalPolicySpec) =>
    request<AgentChangeApprovalPolicy>({
      url: `${base}/changeapprovalpolicies/${encodeURIComponent(name)}`,
      method: 'PUT',
      data: { spec },
      silent: true,
    }),
}

/** The console-facing type of the human API client (shared by the plugin views). */
export type AgentApi = typeof agentApi
