import { msg } from '@/shell/i18n/messages'
import type { ClusterInfo } from '@/types/api'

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
  if (onboardingStuck(cluster, now)) return msg('接入停滞')
  return (
    (
      {
        normal: msg('正常'),
        abnormal: msg('异常'),
        processing: msg('接入中'),
        deleting: msg('删除中'),
        initFailed: msg('初始化失败'),
        reconnectedFailed: msg('重连失败'),
      } as Record<string, string>
    )[cluster.status || ''] ||
    cluster.status ||
    msg('未知')
  )
}

/** The tone the badge takes, which is why `接入停滞` is not reported as `processing`. */
export function clusterStatusTone(cluster: ClusterInfo, now: number = Date.now()): string {
  if (onboardingStuck(cluster, now)) return 'abnormal'
  if (cluster.status === 'initFailed' || cluster.status === 'reconnectedFailed') return 'abnormal'
  return cluster.status || ''
}
