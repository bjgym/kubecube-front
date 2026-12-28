import { msg } from '@/shell/i18n/messages'
import { parse } from 'yaml'
import type { KubeResource } from '@/types/api'
type ContextEntry = { name: string; context?: { cluster?: string; namespace?: string } }
type ServerEntry = { name: string; cluster?: { server?: string } }
export function kubeTarget(input: string) {
  let value
  try {
    value = parse(input)
  } catch {
    throw new Error(msg('KubeConfig 解析失败，请检查 YAML 格式'))
  }
  if (
    !input.trim() ||
    value?.kind !== 'Config' ||
    value.apiVersion !== 'v1' ||
    !Array.isArray(value.contexts) ||
    !Array.isArray(value.clusters)
  )
    throw new Error(msg('请选择有效的 KubeConfig，需要 v1 Config、集群与上下文'))
  const active = value['current-context']
  const selected = value.contexts.find((item: ContextEntry) => item?.name === active)?.context
  const address = value.clusters.find((item: ServerEntry) => item?.name === selected?.cluster)?.cluster?.server
  if (!active || !selected?.cluster || typeof address !== 'string' || !/^https?:\/\//i.test(address) || !URL.canParse(address))
    throw new Error(msg('请核对当前上下文及其集群服务地址'))
  const endpoint = new URL(address)
  return {
    active: String(active),
    cluster: String(selected.cluster),
    endpoint: endpoint.origin,
    namespace: String(selected.namespace || ''),
  }
}
export function labelPatch(before: Record<string, string>, after: Record<string, string>) {
  return {
    ...Object.fromEntries(
      Object.keys(before)
        .filter((k) => !Object.hasOwn(after, k))
        .map((k) => [k, null]),
    ),
    ...after,
  }
}
export function nodeInputError(input: string, taints = false) {
  const seen = new Map<string, number>()
  for (const [i, raw] of input.split('\n').entries()) {
    const line = raw.trim()
    if (!line) continue
    const parts = line.split(':')
    const [key, ...values] = parts[0]!.split('=')
    const effect = parts[1]?.trim() || 'NoSchedule'
    if (!key?.trim() || values.length > 1 || (!taints && parts.length !== 1) || parts.length > 2)
      return msg('第') + ' ' + (i + 1) + (' ' + msg('行格式错误'))
    if (taints && !['NoSchedule', 'PreferNoSchedule', 'NoExecute'].includes(effect))
      return msg('第') + ' ' + (i + 1) + (' ' + msg('行的调度效果无效'))
    const id = key.trim() + (taints ? ':' + effect : '')
    if (seen.has(id)) return msg('第') + ' ' + seen.get(id) + msg('、') + (i + 1) + (' ' + msg('行重复 ·') + ' ') + id
    seen.set(id, i + 1)
  }
  return ''
}
export function drainPlan(pods: KubeResource[], node: string) {
  const targets: KubeResource[] = [],
    skipped: KubeResource[] = []
  for (const pod of pods) {
    const ns = pod.metadata.namespace
    const meta = pod.metadata as { ownerReferences?: { kind: string }[]; annotations?: Record<string, string> }
    const skip =
      !ns ||
      pod.spec?.nodeName !== node ||
      ['kube-system', 'kube-public'].includes(ns) ||
      meta.ownerReferences?.some((r) => r.kind === 'DaemonSet') ||
      meta.annotations?.['kubernetes.io/config.mirror'] !== undefined
    ;(skip ? skipped : targets).push(pod)
  }
  return { targets, skipped }
}
export async function evictTargets(targets: KubeResource[], evict: (pod: KubeResource) => Promise<unknown>) {
  const failures: { pod: KubeResource; error: unknown }[] = []
  for (const pod of targets) {
    try {
      await evict(pod)
    } catch (error) {
      failures.push({ pod, error })
    }
  }
  return { failures, success: targets.length - failures.length }
}
