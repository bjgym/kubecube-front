import { msg } from '@/shell/i18n/messages'
import type { ContainerForm, WorkloadPodForm, ProbeForm } from './workload'

export interface GuideIssue {
  message: string
  target: string
  panel?: string
}

const portValid = (n: number) => Number.isInteger(n) && n > 0 && n <= 65535
export function probeIssue(probe: ProbeForm, readiness: boolean) {
  if (!probe.enabled) return
  if (probe.method === 'exec' && !probe.command.split('\n')[0]?.trim()) return msg('命令的第一行不能为空')
  if (probe.method !== 'exec' && !portValid(probe.port)) return msg('端口必须为 1–65535 的整数')
  if (probe.method === 'httpGet' && !probe.path.startsWith('/')) return msg('HTTP 路径应以 / 开头')
  if (
    ![probe.periodSeconds, probe.timeoutSeconds, probe.successThreshold, probe.failureThreshold].every(
      (n) => Number.isInteger(n) && n >= 1,
    ) ||
    !Number.isInteger(probe.initialDelaySeconds) ||
    probe.initialDelaySeconds < 0
  )
    return msg('初始延迟为非负整数，间隔、超时和阈值为正整数')
  if (!readiness && probe.successThreshold !== 1) return msg('存活和启动探针的成功阈值只能为 1')
}

export function workloadIssue(key: string, containers: ContainerForm[], pod: WorkloadPodForm): GuideIssue | undefined {
  if (!containers.some((c) => c.kind === 'normal'))
    return { target: 'add-container', message: msg('至少需要一个业务容器，Init 容器只负责初始化') }
  const volumes = [...pod.volumes, ...pod.volumeClaimTemplates].map((v) => v.name)
  for (const [index, c] of containers.entries()) {
    const label = c.name || msg('容器') + ' ' + (index + 1)
    const fail = (message: string, field: string, advanced = false) => ({
      message: label + ' · ' + message,
      target: field + '-' + index,
      panel: advanced ? String(index) : undefined,
    })
    if (!/^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/.test(c.name) || c.name.length > 63)
      return fail(msg('请填写合法的容器名称（小写字母、数字和连字符）'), 'container')
    if (containers.findIndex((item) => item.name === c.name) !== index) return fail(msg('容器名称重复'), 'container')
    if (!c.image.trim() || /\s/.test(c.image)) return fail(msg('请输入不含空格的镜像地址'), 'image')
    for (const [i, p] of c.ports.entries()) {
      if (!portValid(p.port) || (p.name && c.ports.findIndex((v) => v.name === p.name) !== i))
        return fail(msg('端口第') + ' ' + (i + 1) + (' ' + msg('行需填写 1–65535 且名称不能重复')), 'port-' + i, true)
    }
    for (const [i, e] of c.env.entries()) {
      if (
        !e.name ||
        c.env.findIndex((v) => v.name === e.name) !== i ||
        (e.source !== 'value' && !e.refKey.trim()) ||
        (['configMapKeyRef', 'secretKeyRef'].includes(e.source) && !e.refName.trim())
      )
        return fail(msg('环境变量第') + ' ' + (i + 1) + (' ' + msg('行名称重复或引用不完整')), 'env-' + i, true)
    }
    for (const [i, m] of c.mounts.entries()) {
      if (!m.volumeName || !volumes.includes(m.volumeName) || !m.mountPath.startsWith('/'))
        return fail(msg('挂载第') + ' ' + (i + 1) + (' ' + msg('行请选择已定义卷并填写绝对路径')), 'mount-' + i, true)
    }
    for (const kind of ['liveness', 'startup', 'readiness'] as const) {
      const issue = probeIssue(c[kind], kind === 'readiness')
      if (issue) return fail(kind + ' · ' + issue, kind, true)
    }
  }
  const setting = (message: string, target: string) => ({ message, target, panel: 'pod' })
  for (const [i, v] of pod.volumes.entries()) {
    if (!v.name || volumes.indexOf(v.name) !== i || (!['emptyDir', 'other'].includes(v.type) && !v.source))
      return setting(msg('存储卷第') + ' ' + (i + 1) + (' ' + msg('行名称重复或来源不完整')), 'volume-' + i)
  }
  for (const [i, v] of pod.volumeClaimTemplates.entries()) {
    if (!v.name || volumes.indexOf(v.name) !== i + pod.volumes.length || !v.storage)
      return setting(msg('存储卷模板名称不可重复，容量不能为空'), 'claim-' + i)
  }
  for (const [i, t] of pod.tolerations.entries())
    if (!t.key && t.operator !== 'Exists')
      return setting(msg('容忍第') + ' ' + (i + 1) + (' ' + msg('行若匹配全部键请切换 Exists')), 'toleration-' + i)
  for (const [i, row] of pod.nodeSelector.entries())
    if (!row.key || pod.nodeSelector.findIndex((item) => item.key === row.key) !== i)
      return setting(msg('节点选择器的键为空或重复'), 'node-' + i)
  for (const field of ['nodeAffinity', 'podAffinity', 'podAntiAffinity'] as const) {
    for (const [i, term] of pod[field].entries()) {
      if (
        (field !== 'nodeAffinity' && !term.topologyKey) ||
        (term.weight !== undefined && (!Number.isInteger(term.weight) || term.weight < 1 || term.weight > 100)) ||
        (!term.raw && !term.expressions.length) ||
        term.expressions.some(
          (e) =>
            !e.key ||
            (['In', 'NotIn'].includes(e.operator) && !e.value.trim()) ||
            (['Gt', 'Lt'].includes(e.operator) && !/^-?\d+$/.test(e.value)),
        )
      )
        return setting(msg('亲和性第') + ' ' + (i + 1) + (' ' + msg('组需补全标签键、值、拓扑键和权重')), field + '-' + i)
    }
  }
  if (
    key === 'deployments' &&
    pod.strategyType === 'RollingUpdate' &&
    (![pod.maxUnavailable, pod.maxSurge].every((s) => /^\d+%?$/.test(s)) ||
      [pod.maxUnavailable, pod.maxSurge].every((s) => parseInt(s, 10) === 0))
  )
    return setting(msg('滚动参数需为非负整数或百分比，不能同时为零'), 'rolling')
}
export function cpuSummary(containers: ContainerForm[], count: number) {
  const cores = containers
    .filter((c) => c.kind === 'normal' && c.cpuRequest)
    .map((c) => (c.cpuRequest.endsWith('m') ? Number(c.cpuRequest.slice(0, -1)) : Number(c.cpuRequest) * 1000))
  if (!cores.length) return msg('未指定业务容器 CPU 请求')
  const total = cores.reduce((sum, n) => sum + n, 0)
  return Number.isFinite(total)
    ? msg('业务容器 CPU 请求合计') + ' ' + total + 'm × ' + count + ' = ' + total * count + 'm'
    : msg('请输入核心数或毫核值，例如 500m')
}
