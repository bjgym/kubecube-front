export interface ListResponse<T> {
  items: T[]
  total?: number
  metadata?: { continue?: string; resourceVersion?: string }
}

export interface SelectOption {
  label: string
  value: string
  description?: string
  disabled?: boolean
}

export interface UserAccount {
  AccountId: string
  AccountDisplayName: string
}

export interface RoleIdentities {
  platformAdmin?: boolean
  tenantAdmin?: boolean
  projectAdmin?: boolean
  reviewer?: boolean
  [key: string]: unknown
}

export type ManagerRole = 'platformAdmin' | 'tenantAdmin' | 'projectAdmin'

/**
 * A role the page policy may name.
 *
 * A reviewer is deliberately not a manager role: it opens the request centre and
 * nothing else, so widening `managerRoles` to include it would hand a reviewer the
 * platform's administrator pages as a side effect.
 */
export type PageRole = ManagerRole | 'reviewer'

export interface ClusterInfo {
  clusterName: string
  registrationUID?: string
  clusterDisplayName?: string
  clusterDescription?: string
  isMemberCluster: boolean
  usedCpu?: number
  totalCpu?: number
  usedMem?: number
  totalMem?: number
  /** Total nodes the platform can read; a namespace-grain member cannot list nodes. */
  nodeCount?: number
  /** Nodes whose Ready condition is True; paired with nodeCount as 正常/总数. */
  nodeReadyCount?: number
  /** Total namespaces the platform can read; a namespace-grain member cannot list them cluster-wide. */
  namespaceCount?: number
  /**
   * Namespaces onboarded as spaces (ownership level `space`). For a
   * namespace-grain member it is the one managed namespace; its cluster-wide
   * total is not observable and stays `—`.
   */
  managedNamespaceCount?: number
  status?: 'normal' | 'abnormal' | 'processing' | 'deleting' | string
  annotations?: Record<string, string>
  /** How this cluster joined the platform, from `cluster.kubecube.io/onboard-mode`. */
  onboardMode?: OnboardMode
  /** What kind of credential the pivot holds for this cluster. */
  credentialKind?: CredentialKind
  /** The platform's own explanation of the current status, when it has one. */
  statusReason?: string
  /** Whether this pivot can still onboard a cluster by pushing into it. */
  pushOnboardAvailable?: boolean
  networkType?: string
  kubeApiServer?: string
  harborAddr?: string
  ingressDomainSuffix?: string
  isWritable?: boolean
  /**
   * What this cluster's own discovery answered, carried on the heartbeat and
   * persisted by the pivot: the server version and the API surface it serves.
   * A snapshot, not a promise — `collectedAt` says when, `source` says from
   * where (`discovery` or `cached`), and a profile whose heartbeats stopped
   * is exactly as stale as the state the heartbeats cover.
   */
  capabilityProfile?: {
    serverVersion?: { major?: string; minor?: string; gitVersion?: string }
    collectedAt?: string
    source?: string
  }
  /** Facts about the profile a reader needs to trust it correctly. */
  capabilityNotes?: string[]
  /**
   * The membership grain. `cluster` (and the empty value every record
   * predating the field carries) owns the whole cluster; `namespace` owns
   * exactly one namespace of a cluster the platform does not manage.
   */
  accessScope?: AccessScope
  /** The one namespace a namespace-grain member owns. */
  managedNamespace?: string
  /**
   * How far capability verification has gone for a namespace-grain member:
   * `recorded` lists it, `observed` proves the credential's reads, and
   * `operational` means the ns-mode agent is deployed and reporting. Empty
   * for cluster-grain members.
   */
  verifiedLevel?: 'recorded' | 'observed' | 'operational' | ''
  [key: string]: unknown
}

/** What a membership owns. `` is the historical default (cluster scope). */
export type AccessScope = 'cluster' | 'namespace' | ''

/**
 * How a cluster came to be one of this platform's.
 *
 * `push` is the platform installing its own resources into the cluster: it takes
 * that cluster's administrator kubeconfig, and the pivot keeps it. `register` is
 * the cluster's warden registering itself: the pivot keeps a ServiceAccount token
 * minted inside the cluster, and nothing is pushed from this side. `` is a record
 * written before the annotation existed, and the console reports it as unknown
 * rather than guessing which credential it holds.
 */
export type OnboardMode = 'push' | 'register' | ''

/** `admin` is the cluster's own administrator kubeconfig; `serviceaccount` is a revocable token. */
export type CredentialKind = 'admin' | 'serviceaccount' | ''

/** What `/api/v1/cube/clusters/capabilities` answers. */
export interface OnboardCapabilities {
  pushAvailable: boolean
  defaultMode: OnboardMode
  /** Whether this pivot accepts namespace-grain members. Always true; the preflight verifies each credential. */
  namespaceGrainAvailable: boolean
}

/** The body of a namespace-grain onboarding: one namespace of a cluster the platform does not manage. */
export interface NamespaceOnboardRequest {
  clusterName: string
  clusterDisplayName?: string
  description?: string
  managedNamespace: string
  /** base64 of the kubeconfig text, which must hold full rights inside the managed namespace. */
  kubeConfig: string
}

export interface NamespaceInfo {
  metadata: KubeMetadata
  cluster?: string
  status?: { phase?: string }
  [key: string]: unknown
}

export interface KubeMetadata {
  name: string
  namespace?: string
  uid?: string
  creationTimestamp?: string
  labels?: Record<string, string>
  annotations?: Record<string, string>
  resourceVersion?: string
  [key: string]: unknown
}

export interface KubeResource<TSpec = Record<string, unknown>, TStatus = Record<string, unknown>> {
  apiVersion?: string
  kind?: string
  metadata: KubeMetadata
  spec?: TSpec
  status?: TStatus
  data?: Record<string, string>
  [key: string]: unknown
}

export interface PaginationQuery {
  pageNum: number
  pageSize: number
  selector?: string
  fieldSelector?: string
  sortName?: string
  sortOrder?: 'asc' | 'desc'
  sortFunc?: 'time' | 'string'
}

export interface ApiErrorBody {
  message?: string
  reason?: string
  code?: number
}

/**
 * A one-command onboarding, as the pivot issues it.
 *
 * `token` is shown once: the pivot keeps only its digest, so a console that loses
 * it has to ask for another. `command` is the whole line the operator pastes, built
 * by the pivot so the quoting is one implementation's problem rather than the
 * console's — a cluster name with a quote in it and an address with a port both have
 * to survive one round trip.
 */
export interface OnboardCommand {
  token: string
  clusterName: string
  expiresAt: string
  pivotApi: string
  consoleOrigin: string
  command: string
}
