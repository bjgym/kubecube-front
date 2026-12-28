import { msg } from '@/shell/i18n/messages'
import type { KubeResource } from '@/types/api'

function record(value: unknown): Record<string, any> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, any>) : {}
}

export type JobPhase = 'Completed' | 'Failed' | 'Running'

/**
 * The phase a Job's status describes.
 *
 * `status.succeeded` alone marks a failed Job as running: a Job whose Pods
 * never started has `failed > 0` and no `succeeded`, and one that hit its
 * backoff limit carries a `Failed` condition. Both are read before the
 * fallback, so a failed job no longer looks like an active one.
 */
export function jobPhase(job: KubeResource): JobPhase {
  const status = record(job.status)
  const conditions = Array.isArray(status.conditions) ? (status.conditions as Record<string, any>[]) : []
  if (conditions.some((condition) => String(condition.type) === 'Failed' && String(condition.status) === 'True')) return 'Failed'
  if (conditions.some((condition) => String(condition.type) === 'Complete' && String(condition.status) === 'True')) return 'Completed'
  // A Job can have succeeded Pods and still be running -- parallel completions
  // finish one at a time. It is only complete when the object says so or when
  // the succeeded count already meets the target.
  const succeeded = Number(status.succeeded || 0)
  const target = Number(record(job.spec).completions || 0)
  if (succeeded >= (target || 1) && (target || !status.active)) return 'Completed'
  if (!status.active && Number(status.failed || 0) > 0 && !succeeded) return 'Failed'
  return 'Running'
}

export function replicaProgress(resource: KubeResource, daemon = false) {
  const spec = record(resource.spec),
    status = record(resource.status)
  const desired = daemon ? status.desiredNumberScheduled : (spec.replicas ?? status.replicas)
  const ready = daemon ? status.numberReady : (status.readyReplicas ?? status.availableReplicas)
  const current = daemon ? status.currentNumberScheduled : status.replicas
  const state =
    desired == null || (daemon && ready == null)
      ? msg('待确认')
      : desired === 0
        ? msg('已缩至零')
        : ready === desired
          ? msg('运行正常')
          : msg('副本未就绪')
  return { ready: ready ?? (daemon ? '—' : 0), desired: desired ?? '—', current, state }
}
export function replicaLabel(resource: KubeResource, daemon = false) {
  const progress = replicaProgress(resource, daemon)
  return `${progress.state} · ${progress.ready}/${progress.desired}${progress.current != null ? ' ' + msg('· 当前') + ' ' + progress.current : ''}`
}

export interface Fact {
  key: string
  label: string
  value: string
}

function quantity(value: unknown): number {
  const match = String(value ?? '')
    .trim()
    .match(/^(\d+\.?\d*|\.\d+)([a-zA-Z]*)$/)
  if (!match) return 0
  const number = Number(match[1])
  const unit = match[2] || ''
  if (unit === 'm') return number / 1000
  if (unit === 'Gi') return number
  if (unit === 'Mi') return number / 1024
  if (unit === 'Ti') return number * 1024
  return number
}

function text(value: unknown): string {
  if (value === undefined || value === null) return ''
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value)
  return ''
}

/**
 * The key facts a detail page shows for a workload.
 *
 * The Vue console derived these per kind -- desired/ready replicas, update
 * strategy, selector, QoS class, job activity, last schedule -- and the React
 * detail page showed six metadata fields instead. Every value here comes from
 * the object the page already loaded.
 */
export function workloadFacts(resource: KubeResource, key: string): Fact[] {
  const spec = record(resource.spec)
  const status = record(resource.status)
  const selector = record(spec.selector)
  const matchLabels = record(selector.matchLabels)
  const selectorText = Object.entries(matchLabels)
    .map(([label, value]) => `${label}=${value}`)
    .join(', ')
  const facts: Fact[] = []

  if (key === 'deployments' || key === 'statefulsets' || key === 'daemonsets') {
    const { ready, desired, current } = replicaProgress(resource, key === 'daemonsets')
    const available = text(status.availableReplicas ?? status.numberAvailable)
    facts.push({ key: 'replicas', label: msg('就绪 / 期望副本'), value: `${ready} / ${desired}` })
    if (current != null)
      facts.push({ key: 'current', label: key === 'daemonsets' ? msg('当前节点') : msg('当前副本'), value: String(current) })
    if (available) facts.push({ key: 'available', label: msg('可用副本'), value: available })
    const strategy = record(spec.strategy || spec.updateStrategy)
    if (strategy.type)
      facts.push({
        key: 'strategy',
        label: msg('更新策略'),
        value: String(strategy.type),
      })
    if (selectorText) facts.push({ key: 'selector', label: msg('选择器'), value: selectorText })
  }

  if (key === 'jobs') {
    facts.push({ key: 'job', label: msg('任务状态'), value: jobPhase(resource) })
    facts.push({
      key: 'succeeded',
      label: msg('完成 / 目标'),
      value: `${text(status.succeeded) || '0'} / ${text(spec.completions) || '—'}`,
    })
    facts.push({
      key: 'failed',
      label: msg('失败'),
      value: `${text(status.failed) || '0'}${Number(spec.backoffLimit ?? 0) ? msg('（重试上限 {{0}}）', spec.backoffLimit) : ''}`,
    })
    const active = text(status.active)
    if (active) facts.push({ key: 'active', label: msg('执行中'), value: active })
  }

  if (key === 'cronjobs') {
    facts.push({ key: 'schedule', label: msg('调度规则'), value: text(spec.schedule) || '—' })
    facts.push({ key: 'suspend', label: msg('暂停'), value: spec.suspend ? msg('是') : msg('否') })
    if (status.lastScheduleTime) facts.push({ key: 'last', label: msg('最近调度'), value: String(status.lastScheduleTime) })
    if (status.lastSuccessfulTime) facts.push({ key: 'success', label: msg('最近成功'), value: String(status.lastSuccessfulTime) })
  }

  if (key === 'pods') {
    const qos = text(status.qosClass)
    if (qos) facts.push({ key: 'qos', label: 'QoS', value: qos })
    if (spec.nodeName || status.nodeName) facts.push({ key: 'node', label: msg('节点'), value: String(spec.nodeName || status.nodeName) })
    if (status.podIP) facts.push({ key: 'ip', label: 'Pod IP', value: String(status.podIP) })
    if (status.phase) facts.push({ key: 'phase', label: msg('阶段'), value: String(status.phase) })
  }

  return facts
}

/** The facts a Service detail page shows, all of them already on the object. */
export function serviceFacts(resource: KubeResource): Fact[] {
  const spec = record(resource.spec)
  const selector = Object.entries(record(spec.selector))
    .map(([label, value]) => `${label}=${value}`)
    .join(', ')
  return [
    { key: 'type', label: msg('服务类型'), value: text(spec.type) || 'ClusterIP' },
    { key: 'clusterIP', label: 'ClusterIP', value: text(spec.clusterIP) || '—' },
    ...(selector ? [{ key: 'selector', label: msg('选择器'), value: selector }] : []),
  ]
}

/** The facts a PVC detail page shows. */
export function pvcFacts(resource: KubeResource): Fact[] {
  const spec = record(resource.spec)
  const status = record(resource.status)
  const phases = Array.isArray(status.accessModes) ? status.accessModes.map(String).join(', ') : ''
  return [
    { key: 'volume', label: msg('绑定 PV'), value: text(spec.volumeName) || '—' },
    { key: 'requested', label: msg('申请容量'), value: text(record(spec.resources).requests?.storage) || '—' },
    { key: 'capacity', label: msg('实际容量'), value: text(record(status.capacity).storage) || msg('待确认') },
    { key: 'phase', label: msg('状态'), value: text(status.phase) || '—' },
    { key: 'accessMode', label: msg('访问模式'), value: spec.accessModes?.join(msg('、')) || '—' },
    ...(phases ? [{ key: 'resolvedModes', label: msg('卷模式'), value: `${text(status.volumeMode) || 'Filesystem'} · ${phases}` }] : []),
  ]
}

/** Config objects show how much they hold, not a running state. */
export function configFacts(resource: KubeResource, key: string): Fact[] {
  const root = record(resource)
  const immutability = root.immutable
  if (key === 'configmaps') {
    const keys = Object.keys(record(root.data))
    return [
      { key: 'keys', label: msg('键数量'), value: String(keys.length) },
      { key: 'immutable', label: msg('不可变'), value: immutability ? msg('是') : msg('否') },
    ]
  }
  if (key === 'secrets') {
    const type = text(root.type)
    const keys = Object.keys(record(root.data))
    return [
      { key: 'type', label: msg('类型'), value: type || 'Opaque' },
      { key: 'keys', label: msg('键数量'), value: String(keys.length) },
      ...(immutability ? [{ key: 'immutable', label: msg('不可变'), value: msg('是') }] : []),
    ]
  }
  return []
}

/** An Ingress's class, host/path counts and TLS entries. */
export function ingressFacts(resource: KubeResource): Fact[] {
  const spec = record(resource.spec)
  const rules = Array.isArray(spec.rules) ? (spec.rules as Record<string, any>[]) : []
  const hosts = rules.map((rule) => text(rule.host)).filter(Boolean)
  const paths = rules.reduce((sum, rule) => sum + (Array.isArray(record(rule.http).paths) ? record(rule.http).paths.length : 0), 0)
  const tls = Array.isArray(spec.tls) ? spec.tls.length : 0
  return [
    { key: 'class', label: 'Ingress Class', value: text(spec.ingressClassName) || '—' },
    { key: 'hosts', label: msg('域名'), value: hosts.length ? hosts.join(', ') : '—' },
    { key: 'paths', label: msg('路径数量'), value: String(paths) },
    { key: 'tls', label: msg('TLS 条目'), value: String(tls) },
  ]
}

/**
 * The Pods a Service selects, matched by its own selector.
 *
 * The detail page tried the ownerReference branch first and returned as soon as
 * a UID existed -- but a Service has no controller, so it always looked empty.
 * The selector is what a Service actually means.
 */
export function podsForService(service: KubeResource, pods: KubeResource[]): KubeResource[] {
  // A Service's selector is a flat label map, not a `matchLabels` wrapper like
  // a workload's.
  const selector = record(record(service.spec).selector)
  if (!Object.keys(selector).length) return []
  return pods.filter((pod) => {
    const labels = record(pod.metadata.labels)
    return Object.entries(selector).every(([key, value]) => labels[key] === value)
  })
}

/** Container resources: request and limit, in the unit the page shows. */
export function containerResources(container: Record<string, any>): string {
  const requests = record(record(container.resources).requests)
  const limits = record(record(container.resources).limits)
  const cpu = `${text(requests.cpu) || '—'} / ${text(limits.cpu) || '—'}`
  const memory = `${text(requests.memory) || '—'} / ${text(limits.memory) || '—'}`
  return msg('CPU {{0}} · 内存 {{1}}', cpu, memory)
}

export { quantity as quantityValue }
