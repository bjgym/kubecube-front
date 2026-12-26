// The endpoint and the workspace the Live suite runs against.
//
// A live install is expected to provide one reachable cluster with a workspace
// (a space under a tenant and a project), the tenant/project it belongs to and
// the admin credentials. The defaults are the install the suite has been run
// against; another install overrides them with KUBECUBE_LIVE_* variables
// instead of needing a different test tree. Tests that need a second cluster
// read `memberCluster` and skip when it is unset.
export const userName = process.env.KUBECUBE_LIVE_USER || 'admin'
export const password = process.env.KUBECUBE_LIVE_PASSWORD || ''

// Match Kubernetes nodeInfo.architecture. Keep the original ARM64 install as the default.
export const expectedArchitecture = process.env.KUBECUBE_LIVE_ARCH || 'arm64'
export const controlCluster = process.env.KUBECUBE_LIVE_CLUSTER || 'pivot-cluster'
export const tenantName = process.env.KUBECUBE_LIVE_TENANT || 'digital-retail'
export const projectName = process.env.KUBECUBE_LIVE_PROJECT || 'test001'
export const workspace = process.env.KUBECUBE_LIVE_NAMESPACE || 'test-gym'

// A second, normal cluster-grain member cluster for the cross-cluster tests.
// Empty means the install has none, and those tests skip rather than fail on
// fixture absence. A namespace-grain member has no project workspace, so it
// cannot satisfy them.
export const memberCluster = process.env.KUBECUBE_LIVE_MEMBER_CLUSTER || ''
export const memberNamespace = process.env.KUBECUBE_LIVE_MEMBER_NAMESPACE || ''

// A second workspace in the control cluster for the scope-transaction test.
export const alternateWorkspace = process.env.KUBECUBE_LIVE_ALTERNATE_NAMESPACE || ''

export const scope = `tenant=${tenantName}&project=${projectName}&cluster=${controlCluster}&namespace=${workspace}`

/** The cube proxy base for reading one cluster's Kubernetes API. */
export function proxyBase(cluster = controlCluster): string {
  return `/api/v1/cube/proxy/clusters/${cluster}`
}

/** A Kubernetes API path under a namespace on one cluster. */
export function namespaceApi(cluster: string, namespace: string, api = 'api/v1'): string {
  return `${proxyBase(cluster)}/${api}/namespaces/${namespace}`
}
