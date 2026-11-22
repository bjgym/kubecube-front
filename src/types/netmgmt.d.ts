// The v1 Web Component contract of kubecube-netmgmt. The console never imports the
// component bundle at build time; these types describe only the same-origin manifest,
// element context and CustomEvents exchanged with it.
//
// See doc/netmgmt-v1-implementation-plan-zh_CN.md §9.1 and §9.3 in the workspace root.

export interface NetmgmtManifest {
  contractVersion: string
  bundleVersion: string
  entry: string
}

export interface KubeCubeNetmgmtContext {
  contractVersion: 'v1'
  /** Target cluster identifier; the element never binds to a second cluster. */
  cluster: string
  /** Optional namespace scope; absent means the cluster-scope view. */
  namespace?: string
  locale: string
  brand?: string
  /** Same-origin API base, /api/v1/netmgmt. */
  apiBase: string
}

export interface NetmgmtReadyDetail {
  contractVersion: 'v1'
  bundleVersion: string
}

export interface NetmgmtNavigateDetail {
  path: string
  query?: Record<string, string>
}

export interface NetmgmtErrorDetail {
  reason: string
  message: string
}

export interface KubeCubeNetmgmtElement extends HTMLElement {
  readonly bundleVersion: string
  context: KubeCubeNetmgmtContext | null
}
