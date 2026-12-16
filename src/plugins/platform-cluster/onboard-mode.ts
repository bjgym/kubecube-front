import type { ClusterInfo, CredentialKind, OnboardCapabilities, OnboardMode } from '@/types/api'

/** The paths a cluster can take into the platform. */
export type OnboardPath = 'push' | 'register' | 'namespace'

const MODE_LABEL: Record<OnboardPath, string> = {
  push: '平台推送',
  register: '成员自注册',
  namespace: '命名空间接入',
}

const MODE_HINT: Record<OnboardPath, string> = {
  push: '平台把 warden 等组件安装进目标集群，需要该集群的管理员 KubeConfig',
  register: '在目标集群执行安装命令，由该集群的 warden 主动注册，平台不收管理员凭据',
  namespace: '只接入你的一个命名空间：凭据只需该命名空间内的权限，平台不管理其余部分',
}

const CREDENTIAL_LABEL: Record<Exclude<CredentialKind, ''>, string> = {
  admin: '集群管理员 KubeConfig',
  serviceaccount: '受限 ServiceAccount',
}

/**
 * A cluster's onboarding mode as the console reports it.
 *
 * The backend stamps `cluster.kubecube.io/onboard-mode` when it creates the
 * Cluster object, and `/clusters/info` projects it. A record written before the
 * annotation existed carries none, and the console must say unknown: filling the
 * gap with either path would claim something about the credential the pivot holds
 * that nobody verified.
 */
export function onboardPath(value: OnboardMode | undefined): OnboardPath | '' {
  return value === 'push' || value === 'register' ? value : ''
}

export function onboardPathLabel(value: OnboardMode | OnboardPath | undefined): string {
  const path = value === 'namespace' ? value : onboardPath(value)
  return path ? MODE_LABEL[path] : '未记录'
}

export function onboardPathHint(path: OnboardPath): string {
  return MODE_HINT[path]
}

/** The grain a record carries: a namespace-grain member owns one namespace only. */
export function clusterAccessScope(cluster: ClusterInfo | undefined): 'cluster' | 'namespace' {
  return cluster?.accessScope === 'namespace' ? 'namespace' : 'cluster'
}

export const CLUSTER_NODE_COUNT_HINT = '正常节点数 / 节点总数；命名空间粒度成员无法读取集群节点，显示 —'
export const CLUSTER_SPACE_COUNT_HINT = '纳管空间数 / 空间总数；命名空间粒度成员只能统计被管辖命名空间，总数显示 —'
export const CLUSTER_RESTRICTED_LABEL = '受限'
export const CLUSTER_RESTRICTED_HINT = '命名空间粒度成员：仅管理被管辖命名空间，节点和集群级空间总数不可读，控制台操作仅限平台管理员'

/**
 * 命名空间粒度成员是受限成员：即使状态显示正常，也只代表心跳和能力上报正常，
 * 不代表平台拥有整个集群。列表与详情用“受限”标记把它和完整集群区分开。
 */
export function clusterIsRestricted(cluster: ClusterInfo | undefined): boolean {
  return clusterAccessScope(cluster) === 'namespace'
}

/**
 * 节点列：正常节点数量 / 节点总数。
 *
 * 只有能看见整个集群的成员才有这两个数：命名空间粒度成员凭据只在一个命名空间内
 * 有效，节点是集群级资源，平台不能也不应拿管理员凭据去补这个数字，所以显示 —。
 * 非 normal 状态还没有采集存活数据，同样显示 —，避免把“未采集”读成 0/0 个节点。
 */
export function clusterNodeCountLabel(cluster: ClusterInfo): string {
  if (clusterAccessScope(cluster) === 'namespace') return '—'
  if (cluster.status && cluster.status !== 'normal') return '—'
  if (typeof cluster.nodeReadyCount !== 'number' || typeof cluster.nodeCount !== 'number') return '—'
  return `${cluster.nodeReadyCount}/${cluster.nodeCount}`
}

/**
 * 空间列：纳管空间数量 / 空间总数。
 *
 * “纳管空间”是 ownership level 为 space 的命名空间。命名空间粒度成员只有自己的
 * 被管辖命名空间：纳管数能确定（1），但集群级空间总数读不到，显示 1/—。
 */
export function clusterSpaceCountLabel(cluster: ClusterInfo): string {
  if (clusterAccessScope(cluster) === 'namespace') {
    if (cluster.status && cluster.status !== 'normal') return '—'
    return typeof cluster.managedNamespaceCount === 'number' ? `${cluster.managedNamespaceCount}/—` : '—'
  }
  if (cluster.status && cluster.status !== 'normal') return '—'
  if (typeof cluster.managedNamespaceCount !== 'number' || typeof cluster.namespaceCount !== 'number') return '—'
  return `${cluster.managedNamespaceCount}/${cluster.namespaceCount}`
}

export function credentialLabel(kind: CredentialKind | undefined): string {
  return kind === 'admin' || kind === 'serviceaccount' ? CREDENTIAL_LABEL[kind] : '未记录'
}

/**
 * The path a cluster took, read off the list response. `annotations` is the
 * fallback rather than the primary source so a console talking to a backend that
 * predates the field still resolves the mode it wrote itself.
 */
export function clusterOnboardMode(cluster: ClusterInfo): OnboardMode {
  const direct = cluster.onboardMode
  if (direct === 'push' || direct === 'register') return direct
  const annotation = cluster.annotations?.['cluster.kubecube.io/onboard-mode']
  return annotation === 'push' || annotation === 'register' ? annotation : ''
}

export function clusterCredentialKind(cluster: ClusterInfo): CredentialKind {
  if (cluster.credentialKind === 'admin' || cluster.credentialKind === 'serviceaccount') return cluster.credentialKind
  const mode = clusterOnboardMode(cluster)
  if (mode === 'push') return 'admin'
  if (mode === 'register') return 'serviceaccount'
  return ''
}

/**
 * How long a cluster may stay in `processing` before the console calls it stuck.
 *
 * The push path's own bound is a five-minute bootstrap job plus the time the
 * reconciler needs to requeue, and the register path waits on a warden the
 * operator is installing. Both are far inside ten minutes, so a cluster older
 * than that which never reported a heartbeat is not "still onboarding" — it is
 * onboarding that stopped, and the status alone cannot say so because the scout
 * only writes `abnormal` over a state it has already seen as `normal`.
 */
export const ONBOARDING_STUCK_AFTER_MS = 10 * 60 * 1000

export function onboardingStuck(cluster: ClusterInfo, now: number = Date.now()): boolean {
  if (cluster.status !== 'processing') return false
  const created = cluster.createTime
  if (typeof created !== 'string' || !created) return false
  const createdMs = Date.parse(created)
  if (Number.isNaN(createdMs)) return false
  return now - createdMs > ONBOARDING_STUCK_AFTER_MS
}

/**
 * The status as the list shows it: `processing` is split into the state that is
 * still moving and the state that has stopped, because they call for different
 * actions and the raw status cannot tell them apart.
 */
export function clusterStatusLabel(cluster: ClusterInfo, now: number = Date.now()): string {
  if (onboardingStuck(cluster, now)) return '接入停滞'
  return (
    ({ normal: '正常', abnormal: '异常', processing: '接入中', deleting: '删除中' } as Record<string, string>)[cluster.status || ''] ||
    cluster.status ||
    '未知'
  )
}

/** The tone the badge takes, which is why `接入停滞` is not reported as `processing`. */
export function clusterStatusTone(cluster: ClusterInfo, now: number = Date.now()): string {
  if (onboardingStuck(cluster, now)) return 'abnormal'
  return cluster.status || ''
}

/**
 * Why the cluster's list entry may still offer a different path than it did.
 *
 * A register-mode pivot refuses a push before it reads the body, so the dialog
 * must not collect a kubeconfig there. `pushOnboardAvailable` on the response is
 * what the platform said about itself when it answered; when the list carries none
 * — an older backend — the capabilities call is what the page falls back to.
 */
export function canPushOnboard(cluster: ClusterInfo | undefined, capabilities: OnboardCapabilities | undefined): boolean {
  if (typeof cluster?.pushOnboardAvailable === 'boolean') return cluster.pushOnboardAvailable
  return capabilities?.pushAvailable ?? true
}

/**
 * What the console may offer for a cluster's record.
 *
 * Removal is offered for a member cluster only, and never while a change is
 * already in flight: the pivot's own cluster is not the console's to remove, and
 * a `deleting` one already has a removal running that a second click would race.
 *
 * The dialog that follows is a guide rather than a call, because what has to happen
 * first is on the other side: a pushed cluster has the platform's own warden
 * installed in it, and a registered one has a release the operator installed. The
 * console cannot uninstall either.
 */
export interface ClusterActions {
  canRemove: boolean
  canEdit: boolean
  removeGuidance: 'push' | 'register' | 'unknown'
  /** A retry applies to the failed/stalled states, not to a healthy cluster. */
  canRetry: boolean
}

export function clusterActions(cluster: ClusterInfo): ClusterActions {
  const mode = onboardPath(clusterOnboardMode(cluster))
  const busy = cluster.status === 'processing' || cluster.status === 'deleting'
  const removable = cluster.isMemberCluster && !busy
  // Retryable: the failed states plus a stalled takeover. A healthy cluster
  // has nothing to retry, and a deleting one is answered server-side.
  const canRetry = cluster.isMemberCluster && (cluster.status === 'abnormal' || cluster.status === 'processing')
  return {
    canRemove: removable,
    canEdit: !busy,
    removeGuidance: mode === 'push' || mode === 'register' ? mode : 'unknown',
    canRetry,
  }
}
