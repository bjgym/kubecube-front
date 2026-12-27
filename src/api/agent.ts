import { request } from './http'
import type {
  AgentChangeApprovalCounts,
  AgentChangeApprovalPolicyView,
  AgentChangeRequest,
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

export function toAgentList<T>(payload: unknown): AgentList<T> {
  if (Array.isArray(payload)) return { items: payload as T[], total: payload.length }
  const data = recordOf(payload)
  const items = Array.isArray(data.items) ? (data.items as T[]) : []
  const total = Number(data.total)
  return { items, total: Number.isFinite(total) ? total : items.length }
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
  ttl?: string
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
  getResourceGroup: (namespace: string, name: string, cluster?: string) =>
    request<ResourceGroup>({
      url: `${base}/resourcegroups/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}`,
      params: agentParams(undefined, cluster),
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
  async listAgentPermissions(namespace?: string): Promise<AgentList<AgentPermission>> {
    return toAgentList<AgentPermission>(await request({ url: `${base}/agentpermissions`, params: namespace ? { namespace } : undefined }))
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
  /**
   * The requests this caller has a relation to.
   *
   * It takes no namespace: the backend asks "what may this caller decide?" and
   * answers with a per-row verdict, so a platform administrator who can see a
   * tenant's queue without deciding it is a normal answer rather than a 403 that
   * refuses the whole page. `namespace` stays available as a narrowing filter for
   * a console that already knows where it is looking.
   */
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
  approvePermissionRequest: (namespace: string, name: string) =>
    request<AgentReceipt>({
      url: `${base}/permissionrequests/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}/approve`,
      method: 'POST',
      data: {},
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
  consentModificationRequest: (namespace: string, name: string, decision: 'approve' | 'reject', message?: string) =>
    request<AgentModificationRequestView>({
      url: `${base}/modificationrequests/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}/consent`,
      method: 'POST',
      data: message ? { decision, message } : { decision },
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

  // Platform-level change-order approval policy. The surface only exposes the
  // platform singleton; tenant/project modification guardrails are not a
  // console-managed setting.
  getChangeApprovalPolicy: () =>
    request<AgentChangeApprovalPolicyView>({
      url: `${base}/changeapprovalpolicy`,
      silent: true,
    }),
  updateChangeApprovalPolicy: (counts: AgentChangeApprovalCounts) =>
    request<AgentChangeApprovalPolicyView>({
      url: `${base}/changeapprovalpolicy`,
      method: 'PUT',
      data: { spec: { requiredApprovers: counts } },
      silent: true,
    }),
}

/** The console-facing type of the human API client (shared by the plugin views). */
export type AgentApi = typeof agentApi
