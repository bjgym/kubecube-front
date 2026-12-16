import type { ClusterInfo, NamespaceInfo } from '@/types/api'
import { clusterStatusLabel } from '@/domain/cluster-status'

/**
 * One option in a target picker.
 *
 * `disabled` keeps an otherwise permitted target in the list while making it
 * unselectable; `title` carries why. Permission-filtered targets never reach
 * this helper at all: they stay out of the options, not greyed in them.
 */
export interface TargetOption {
  value: string
  label: string
  disabled?: boolean
  title?: string
}

/**
 * A cluster whose status is known and not `normal` is unavailable as a target,
 * but the operator can still see it: hiding it would make an abnormal cluster
 * look like one that does not exist, and the operator has permission to know it
 * is there.
 */
export function clusterTargetUnavailable(cluster: ClusterInfo): boolean {
  return Boolean(cluster.status && cluster.status !== 'normal')
}

export function clusterTargetOption(cluster: ClusterInfo, label: string, now: number = Date.now()): TargetOption {
  if (!clusterTargetUnavailable(cluster)) return { value: cluster.clusterName, label }
  const status = clusterStatusLabel(cluster, now)
  return {
    value: cluster.clusterName,
    label: `${label}（${status}）`,
    disabled: true,
    title: cluster.statusReason ? `集群当前为「${status}」：${cluster.statusReason}` : `集群当前为「${status}」，暂不可选`,
  }
}

/**
 * A namespace in a terminating phase is still listed by the API and still
 * belongs to the workspace; it stays visible as a target, greyed and unable to
 * be selected. A namespace with no reported phase is treated as usable.
 */
export function namespaceTargetOption(namespace: NamespaceInfo, label: string = namespace.metadata.name): TargetOption {
  const phase = namespace.status?.phase
  if (!phase || phase === 'Active') return { value: namespace.metadata.name, label }
  const status = phase === 'Terminating' ? '终止中' : phase
  return {
    value: namespace.metadata.name,
    label: `${label}（${status}）`,
    disabled: true,
    title: `命名空间当前为「${status}」，暂不可选`,
  }
}
