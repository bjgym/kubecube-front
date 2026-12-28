import { msg } from '@/shell/i18n/messages'
import type { ExternalAccessPort, PodLogDetails } from '@/api/resource'
import type { KubeResource } from '@/types/api'
import { mergeNewerLogs, mergeOlderLogs, newerPodLogQuery, olderPodLogQuery } from '@/utils/pod-log'

export type PortEdit = Partial<Pick<ExternalAccessPort, 'externalPort'>> & { enabled?: boolean }
export function externalPortKey(port: Pick<ExternalAccessPort, 'protocol' | 'servicePort'>) {
  return port.protocol + ':' + port.servicePort
}
export function planExternalPorts(source: ExternalAccessPort[], edits: Record<string, PortEdit>, writable: boolean) {
  const ports = source.map((port) => {
    const change = edits[externalPortKey(port)]
    return {
      ...port,
      enabled: change?.enabled ?? Boolean(port.externalPort),
      externalPort: change && Object.hasOwn(change, 'externalPort') ? change.externalPort : port.externalPort,
    }
  })
  const issues = ports.map((p, i) => {
    if (!p.enabled) return ''
    const value = Number(p.externalPort)
    if (!Number.isInteger(value) || value < 1 || value > 65535) return msg('外部端口必须是 1–65535 的整数')
    if (value === 80 || value === 443) return msg('80、443 为保留端口，请选择其他值')
    if (ports.some((q, j) => j !== i && q.enabled && q.externalPort === value)) return msg('外部端口重复，请修改映射')
    if (!['TCP', 'UDP'].includes(p.protocol)) return msg('仅支持 TCP 与 UDP')
    return ''
  })
  const removed = source.filter((p, i) => p.externalPort && (!ports[i]!.enabled || ports[i]!.externalPort !== p.externalPort))
  const changed = source.some((p, i) => Number(p.externalPort || 0) !== Number(ports[i]!.enabled ? ports[i]!.externalPort : 0))
  return { ports, issues, removed, canSave: writable && changed && !issues.some(Boolean) }
}
export function externalPortError(error: unknown) {
  const detail = error instanceof Error ? error.message : String(error)
  const status =
    (error as { status?: number } | undefined)?.status ?? (error as { response?: { status?: number } } | undefined)?.response?.status
  const reason =
    status === 403 || /forbidden|403|无权|权限/i.test(detail)
      ? msg('没有配置外部访问的权限，请核对服务及网关权限')
      : /reserved|保留/i.test(detail)
        ? msg('端口为系统保留值')
        : /valid range|outside.*range|port is invalid|范围/i.test(detail)
          ? msg('端口超出当前集群允许的范围')
          : /duplicate|dump external ports/i.test(detail)
            ? msg('存在重复端口')
            : /in use|already allocated|port conflict|占用/i.test(detail)
              ? msg('端口已被占用，请选择其他端口')
              : /configmap|dependency|unavailable|timeout|超时/i.test(detail)
                ? msg('网关配置或依赖不可用，请核实后重新读取')
                : msg('外部访问请求未完成，请重新读取确认当前配置')
  return reason + msg('。') + detail
}

export type LogWindow = PodLogDetails & { first?: PodLogDetails['selection']; last?: PodLogDetails['selection'] }
export function logRequest(direction: 'older' | 'newer', container: string, window: LogWindow, previous: boolean) {
  if (direction === 'newer') return newerPodLogQuery(container, window.last ?? window.selection, 500, previous)
  const reference = window.first ?? window.selection
  return { ...olderPodLogQuery(container, reference, 500, previous), offsetTo: reference.offsetFrom }
}
export function appendLogPage(current: LogWindow | undefined, page: PodLogDetails, direction: 'older' | 'newer'): LogWindow {
  if (!current) return page
  const older = direction === 'older'
  return {
    ...page,
    first: older ? page.selection : (current.first ?? current.selection),
    last: !older && page.logs?.length ? page.selection : (current.last ?? current.selection),
    logs: older ? mergeOlderLogs(current.logs || [], page.logs || []) : mergeNewerLogs(current.logs || [], page.logs || []),
  }
}

function records(input: unknown): Array<Record<string, any>> {
  return Array.isArray(input) ? input : []
}
export function findContainer(pod: KubeResource | undefined, name: string, kind?: string | null) {
  const init = kind === 'Init' || (!kind && !records(pod?.spec?.containers).some((row) => row.name === name))
  return {
    kind: init ? 'Init' : '业务',
    container: records(pod?.spec?.[init ? 'initContainers' : 'containers']).find((row) => row.name === name),
    status: records(pod?.status?.[init ? 'initContainerStatuses' : 'containerStatuses']).find((row) => row.name === name),
  }
}
export function containerImports(container: Record<string, any> | undefined) {
  return records(container?.envFrom).map((item) => {
    const secret = !!item.secretRef
    const ref = item.secretRef ?? item.configMapRef
    return {
      kind: secret ? 'Secret' : 'ConfigMap',
      resource: secret ? 'secrets' : 'configmaps',
      name: String(ref?.name || ''),
      optional: !!ref?.optional,
      prefix: String(item.prefix || ''),
    }
  })
}
export function commandPreview(container: Record<string, any> | undefined) {
  return (
    ['command', 'args']
      .filter((key) => Array.isArray(container?.[key]) && container[key].length)
      .map((key) => key + ' = ' + JSON.stringify(container![key]))
      .join('\n') || msg('使用镜像默认 Entrypoint / Cmd')
  )
}
export function conditionHelp(type: string) {
  return (
    (
      {
        Available: msg('可用副本是否达到最低要求'),
        Progressing: msg('正在推进版本更新或已完成'),
        ReplicaFailure: msg('控制器创建或删除副本时出现异常'),
        Ready: msg('容器已就绪并可接收流量'),
        Initialized: msg('初始化容器是否已完成'),
        ContainersReady: msg('业务容器是否全部就绪'),
        PodScheduled: msg('是否已分配节点'),
        Failed: msg('任务失败'),
        Complete: msg('任务已完成'),
      } as Record<string, string>
    )[type] || msg('由资源控制器报告，请结合原因和消息判断')
  )
}
