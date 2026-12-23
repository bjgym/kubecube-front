import { request } from './http'
import type { ClusterInfo, ListResponse, NamespaceOnboardRequest, NamespaceInfo, OnboardCapabilities, OnboardCommand } from '@/types/api'

export interface Subnamespace {
  namespace: string
  cluster: string
  clusterName?: string
  project?: string
  tenant?: string
  unmanaged?: boolean
  /**
   * `quotaMissing` is set by the backend for a managed space that holds no
   * ResourceQuota, which onboarding allows. The console reads it so a space
   * without a quota is offered the action that creates one instead of one that
   * patches a quota that is not there.
   */
  quotaMissing?: boolean
  namespaceBody: NamespaceInfo
}

export const clusterApi = {
  list: (params?: Record<string, unknown>) => request<ListResponse<ClusterInfo>>({ url: '/api/v1/cube/clusters/info', params }),
  visible: (params?: Record<string, unknown>) =>
    request<ListResponse<string | ClusterInfo>>({ url: '/api/v1/cube/clusters/namespaces', params }),
  resources: () => request<unknown>({ url: '/api/v1/cube/clusters/resources' }),
  subnamespaces: (params?: Record<string, unknown>) =>
    request<ListResponse<Subnamespace>>({ url: '/api/v1/cube/clusters/subnamespaces', params }),
  /**
   * Which onboarding paths this platform offers. The list response carries the
   * same fact per cluster, but the dialog has to know it before a cluster exists,
   * and on a page where nothing is selected yet.
   */
  capabilities: () => request<OnboardCapabilities>({ url: '/api/v1/cube/clusters/capabilities', silent: true }),
  add: (data: ClusterOnboardRequest) => request<{ message?: string }>({ url: '/api/v1/cube/clusters/add', method: 'POST', data }),
  /**
   * Onboards one namespace of a cluster the platform does not manage. The
   * backend dry-runs the install set with the submitted credential before it
   * accepts, so a refusal here names the missing verbs — not the controller's
   * silent Forbidden loop.
   */
  addNamespaceGrain: (data: NamespaceOnboardRequest) =>
    request<{ message?: string }>({
      url: '/api/v1/cube/clusters/add',
      method: 'POST',
      data: { ...data, accessScope: 'namespace' },
    }),
  /**
   * Manually retries a member's takeover. The controller retries unreachable
   * clusters on its own; this is for the states outside that loop — a deploy
   * that failed on an authorization answer, where re-running with the same
   * record is what the operator wants after fixing the credential.
   */
  retry: (clusterName: string) =>
    request<{ message?: string }>({ url: `/api/v1/cube/clusters/${encodeURIComponent(clusterName)}/retry`, method: 'POST' }),
  /**
   * Removes the cluster record from the platform. The record's finalizer
   * carries the member-side teardown; a stuck record (a member that went dark,
   * a deploy that never finished) releases as soon as that cleanup can run.
   * This is the platform-side step the 移除集群记录 dialog described but could
   * not perform.
   */
  remove: (clusterName: string) =>
    request<{ message?: string }>({ url: `/api/v1/cube/clusters/${encodeURIComponent(clusterName)}`, method: 'DELETE' }),
  onboardNamespace: (data: unknown) => request<void>({ url: '/api/v1/cube/clusters/nsquota/onboard', method: 'POST', data }),
  /**
   * Releases a space from its project: the ownership labels, the bindings warden
   * spread into it and its ResourceQuota go, and everything the namespace holds
   * stays. It is the inverse of `onboardNamespace` and takes the same body.
   */
  offboardNamespace: (data: unknown) => request<void>({ url: '/api/v1/cube/clusters/nsquota/offboard', method: 'POST', data }),
}

/**
 * The body of a push onboarding. `clusterDisplayName` is optional and becomes the
 * `cluster.kubecube.io/cn-name` annotation; without it the cluster is listed under
 * its identifier, which is what `makeMetadataInfo` falls back to.
 *
 * `kubeConfig` is base64 of the file's text, which is what the endpoint decodes.
 */
export interface ClusterOnboardRequest {
  clusterName: string
  clusterDisplayName?: string
  description?: string
  networkType?: string
  harborAddr?: string
  kubeConfig: string
}

export const clusterInstallApi = {
  /**
   * Issues the one command that adds a cluster.
   *
   * It is a POST and it carries the cluster name because the token is bound to it:
   * one token onboards one cluster, so the console has to know the name before it
   * can ask for a command. That is also why the dialog asks for the name first and
   * the button stays disabled until it has one.
   */
  mintCommand: (clusterName: string) =>
    request<OnboardCommand>({ url: '/api/v1/cube/install/token', method: 'POST', data: { clusterName } }),
}

export const namespaceApi = {
  list: (cluster: string, params?: Record<string, unknown>) =>
    request<ListResponse<NamespaceInfo>>({ url: `/api/v1/cube/proxy/clusters/${encodeURIComponent(cluster)}/api/v1/namespaces`, params }),
  get: (cluster: string, name: string, options?: { silent?: boolean }) =>
    request<NamespaceInfo>({
      silent: options?.silent,
      url: `/api/v1/cube/proxy/clusters/${encodeURIComponent(cluster)}/api/v1/namespaces/${encodeURIComponent(name)}`,
    }),
  update: (cluster: string, name: string, data: unknown) =>
    request<NamespaceInfo>({
      url: `/api/v1/cube/proxy/clusters/${encodeURIComponent(cluster)}/api/v1/namespaces/${encodeURIComponent(name)}`,
      method: 'PUT',
      data,
    }),
  createQuota: (data: unknown) => request<void>({ url: '/api/v1/cube/clusters/nsquota', method: 'POST', data }),
}
