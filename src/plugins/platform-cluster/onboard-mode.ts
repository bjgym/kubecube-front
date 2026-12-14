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
