import { msg } from '@/shell/i18n/messages'
import type { KubeResource } from '@/types/api'

export function objectIdentity(cluster: string, namespace: string, kind: string, item: KubeResource) {
  return [cluster, item.metadata.namespace || namespace || msg('集群范围'), kind, item.metadata.name].join(' / ')
}

export function podImpact(item: KubeResource, evict = false) {
  const owners = item.metadata.ownerReferences
  const owner = Array.isArray(owners) ? owners.find((entry) => entry.controller) : undefined
  const controller = owner
    ? msg('控制器 {{0}}/{{1}} 将按其策略决定是否补建', owner.kind, owner.name)
    : msg('未发现控制器，终止后可能需要手动重建')
  return (evict ? msg('驱逐请求受 Pod 干扰预算约束，可能被拒绝。') : msg('直接删除不检查 Pod 干扰预算。')) + controller + msg('。')
}

export function restartImpact(item: KubeResource) {
  const strategy = (item.spec?.strategy ?? item.spec?.updateStrategy) as
    { type?: string; rollingUpdate?: { partition?: number } } | undefined
  const kind = strategy?.type || 'RollingUpdate'
  if (kind === 'OnDelete') return msg('OnDelete 仅更新模板。现有 Pod 需手动逐个删除后才会使用新模板。')
  if (kind === 'Recreate') return msg('Recreate 会先停止旧副本再创建新副本，服务可能完全中断。')
  const partition = strategy?.rollingUpdate?.partition
  return (
    msg('RollingUpdate 将逐批替换 Pod，运行中的请求可能中断。') +
    (partition ? msg('仅更新序号不小于 {{0}} 的副本。', partition) : '') +
    msg('可在关联 Pod 中查看进度。')
  )
}

export function validReplicas(count: number | null): count is number {
  return count !== null && Number.isInteger(count) && count >= 0 && count <= 1000
}

export function validateObjectEdit(original: KubeResource, next: KubeResource) {
  if (!next?.metadata?.name || next.metadata.name !== original.metadata.name || next.metadata.namespace !== original.metadata.namespace)
    throw new Error(msg('不能更改原对象的名称或命名空间，如需另建请使用创建入口。'))
  if (next.kind !== original.kind || next.apiVersion !== original.apiVersion) throw new Error(msg('不能更改对象类型或 API 版本。'))
  if (next.metadata.resourceVersion !== original.metadata.resourceVersion || next.metadata.uid !== original.metadata.uid)
    throw new Error(msg('对象标识或版本不一致，请重新读取最新内容。'))
  return next
}

export async function deleteSelected(rows: KubeResource[], remove: (item: KubeResource) => Promise<unknown>) {
  const results = await Promise.allSettled(rows.map(remove))
  return results.flatMap((result, i) =>
    result.status === 'rejected'
      ? [{ item: rows[i]!, error: result.reason instanceof Error ? result.reason.message : String(result.reason) }]
      : [],
  )
}

export function changedLines(before: string, after: string) {
  const left = before.split('\n'),
    right = after.split('\n')
  let start = 0
  while (start < left.length && left[start] === right[start]) start++
  let end = 0
  while (end < Math.min(left.length, right.length) - start && left[left.length - 1 - end] === right[right.length - 1 - end]) end++
  return [
    ...left.slice(start, left.length - end).map((line) => '- ' + line),
    ...right.slice(start, right.length - end).map((line) => '+ ' + line),
  ].join('\n')
}
