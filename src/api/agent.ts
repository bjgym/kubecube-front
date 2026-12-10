import { request } from './http'
import type {
  AgentChangeRequest,
  AgentList,
  AgentMemberRef,
  AgentPermission,
  AgentPermissionRequestView,
  AgentPermissionResolved,
  AgentReceipt,
  AgentSession,
  AgentSessionMode,
  AgentTool,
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
}

export interface SessionInput {
  name: string
  mode: AgentSessionMode
  client?: string
  ttl?: string
}

export interface AgentPermissionInput {
  name: string
  namespace: string
  cluster: string
  group?: { name: string; uid: string; cluster: string; namespace: string }
  namespaces: string[]
  kinds?: string[]
  matchLabels?: Record<string, string>
  objects?: Array<{ namespace?: string; apiVersion?: string; kind?: string; name?: string }>
  tools?: AgentTool[]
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
      agent: {
        ...(input.defaultMode ? { defaultMode: input.defaultMode } : {}),
        ...(input.maxSessionTTL ? { maxSessionTTL: input.maxSessionTTL } : {}),
      },
    },
  }
}

function permissionBody(input: AgentPermissionInput): AgentPermission {
  return {
    apiVersion: 'app.kubecube.io/v1',
    kind: 'AgentPermission',
    metadata: { name: input.name, namespace: input.namespace },
    spec: {
      cluster: input.cluster,
      ...(input.group ? { groupRef: input.group } : {}),
      namespaces: input.namespaces,
      target: {
        ...(input.kinds?.length ? { kinds: input.kinds } : {}),
        ...(input.matchLabels && Object.keys(input.matchLabels).length ? { matchLabels: input.matchLabels } : {}),
        ...(input.objects?.length ? { objects: input.objects } : {}),
      },
      tools: input.tools || [],
      effect: input.effect || 'Allow',
      ...(input.ttl ? { ttl: input.ttl } : {}),
      source: 'Manual',
    },
  }
}

export const agentApi = {
  // Resource groups and their declared members.
  async listResourceGroups(namespace?: string): Promise<AgentList<ResourceGroup>> {
    return toAgentList<ResourceGroup>(await request({ url: `${base}/resourcegroups`, params: namespace ? { namespace } : undefined }))
  },
  createResourceGroup: (input: ResourceGroupInput) =>
    request<ResourceGroup>({
      url: `${base}/resourcegroups`,
      method: 'POST',
      params: { namespace: input.namespace },
      data: groupBody(input),
    }),
  getResourceGroup: (namespace: string, name: string) =>
    request<ResourceGroup>({
      url: `${base}/resourcegroups/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}`,
    }),
  patchResourceGroup: (namespace: string, name: string, patch: Record<string, unknown>) =>
    request<ResourceGroup>({
      url: `${base}/resourcegroups/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}`,
      method: 'PATCH',
      data: patch,
    }),
  deleteResourceGroup: (namespace: string, name: string) =>
    request<unknown>({
      url: `${base}/resourcegroups/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}`,
      method: 'DELETE',
    }),
  declareMember: (namespace: string, group: string, member: AgentMemberRef & { namespace?: string }) =>
    request<unknown>({
      url: `${base}/resourcegroups/${encodeURIComponent(namespace)}/${encodeURIComponent(group)}/members`,
      method: 'POST',
      data: { apiVersion: member.apiVersion, kind: member.kind, name: member.name },
    }),
  releaseMember: (namespace: string, group: string, kind: string, name: string, apiVersion: string) =>
    request<unknown>({
      url: `${base}/resourcegroups/${encodeURIComponent(namespace)}/${encodeURIComponent(group)}/members/${encodeURIComponent(kind)}/${encodeURIComponent(name)}`,
      method: 'DELETE',
      params: { apiVersion },
    }),

  // Sessions and the one token each may carry.
  async listSessions(namespace: string, group: string): Promise<AgentList<AgentSession>> {
    return toAgentList<AgentSession>(
      await request({
        url: `${base}/resourcegroups/${encodeURIComponent(namespace)}/${encodeURIComponent(group)}/sessions`,
      }),
    )
  },
  /** A create answers 202 and the session's phase is the controller's to write. */
  createSession: async (namespace: string, group: string, input: SessionInput): Promise<AgentSession> => {
    const payload = await request<unknown>({
      url: `${base}/resourcegroups/${encodeURIComponent(namespace)}/${encodeURIComponent(group)}/sessions`,
      method: 'POST',
      data: {
        apiVersion: 'app.kubecube.io/v1',
        kind: 'AgentSession',
        metadata: { name: input.name, namespace },
        spec: {
          ...(input.client ? { owner: { client: input.client } } : {}),
          mode: input.mode,
          ...(input.ttl ? { sandbox: { ttl: input.ttl } } : {}),
        },
      },
    })
    return (recordOf(payload).session as AgentSession | undefined) || (payload as AgentSession)
  },
  getSession: (namespace: string, name: string) =>
    request<AgentSession>({ url: `${base}/agentsessions/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}` }),
  revokeSession: (namespace: string, name: string) =>
    request<AgentSession>({
      url: `${base}/agentsessions/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}`,
      method: 'DELETE',
    }),
  /** Only a Ready session gets a token; the string is answered once and never stored. */
  async issueSessionToken(namespace: string, name: string): Promise<{ token: string; session: AgentSession }> {
    const payload = await request<unknown>({
      url: `${base}/agentsessions/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}/token`,
      method: 'POST',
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
    const data = recordOf(payload)
    return {
      objects: Math.max(0, Number(data.objects) || 0),
      namespaces: Math.max(0, Number(data.namespaces) || 0),
      truncated: Boolean(data.truncated),
      sample: previewSample(data.sample),
      absorbedBy: String(data.absorbedBy || '') || undefined,
    }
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
    const data = recordOf(payload)
    return {
      objects: Math.max(0, Number(data.objects) || 0),
      namespaces: Math.max(0, Number(data.namespaces) || 0),
      truncated: Boolean(data.truncated),
      sample: previewSample(data.sample),
    }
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
}

/** The console-facing type of the human API client (shared by the plugin views). */
export type AgentApi = typeof agentApi
