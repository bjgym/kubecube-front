import { msg } from '@/shell/i18n/messages'
import { workloadQueryValue, type ExplainQueryParams } from './api'
import { classifyFailure } from './reasons'
import type { DiagnosisSeed, ExplainResponse, WorkloadRef } from './types'

export type DiagnosisForm = Required<DiagnosisSeed>

export const protocols = ['TCP', 'UDP', 'SCTP']
export function diagnosisForm(namespace: string, seed?: DiagnosisSeed): DiagnosisForm {
  const empty = { namespace, kind: 'Deployment', name: '' }
  return {
    from: seed?.from ?? empty,
    to: seed?.to ?? empty,
    port: seed?.port ?? '',
    protocol: seed?.protocol && protocols.includes(seed.protocol) ? seed.protocol : 'TCP',
  }
}

/** Both the request and the parent view use the same normalized path. */
export function prepareDiagnosis(form: DiagnosisForm): { error: string } | { query: ExplainQueryParams; values: DiagnosisForm } {
  const clean = (ref: WorkloadRef) => ({ ...ref, name: ref.name.trim(), namespace: ref.namespace.trim() })
  const from = clean(form.from),
    to = clean(form.to),
    port = form.port.trim()
  for (const [label, workload] of [
    [msg('来源'), from],
    [msg('目标'), to],
  ] as const) {
    if (!workload.namespace) return { error: msg('{{0}}命名空间不能为空。', label) }
    if (!workload.name) return { error: msg('{{0}}工作负载名称不能为空。', label) }
    if (/[\s/]/.test(workload.namespace + workload.name)) return { error: msg('{{0}}命名空间和工作负载名称不能包含空格或斜杠。', label) }
  }
  if (!port) return { error: msg('请输入目标端口号或命名端口。') }
  if (/^\d+$/.test(port)) {
    if (Number(port) < 1 || Number(port) > 65535) return { error: msg('目标端口号必须在 1–65535 之间。') }
  } else if (port.length > 15 || !/[a-z]/.test(port) || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(port)) {
    return { error: msg('请输入单个端口号，或不超过 15 位、由小写字母、数字和连字符组成的命名端口。') }
  }
  const values = { ...form, from, to, port }
  return {
    values,
    query: {
      ...(from.namespace === to.namespace ? { scope: 'namespace', namespace: from.namespace } : { scope: 'cluster' }),
      from: workloadQueryValue(from.kind, from.namespace, from.name),
      to: workloadQueryValue(to.kind, to.namespace, to.name),
      port,
      protocol: form.protocol,
    },
  }
}

const unknownReasons: Record<string, string> = {
  get 'unsupported-protocol'() {
    return msg('当前仅支持 TCP、UDP 和 SCTP，请重新选择协议。')
  },
  get 'ambiguous-replicas'() {
    return msg('同一工作负载的副本标签或端口不一致，请检查滚动更新状态及各副本配置。')
  },
  get 'host-network-unknown'() {
    return msg('路径涉及使用宿主机网络的 Pod，请核对集群网络插件的实际处理方式。')
  },
  get 'named-port-unresolved'() {
    return msg('目标 Pod 无法解析这个命名端口，请检查容器端口名称或改用端口号。')
  },
  get 'incomplete-input'() {
    return msg('缺少分析所需的资源，请查看覆盖详情并核对资源读取权限。')
  },
  get 'engine-failure'() {
    return msg('分析引擎未完成求值，请重试并检查网络管理服务状态。')
  },
  get 'missing-namespace'() {
    return msg('缺少命名空间信息，请核对两端所属空间和读取权限。')
  },
  get 'unsupported-policies'() {
    return msg('存在标准 NetworkPolicy 以外的策略，请查看覆盖详情并核对网络插件策略。')
  },
  get 'same-workload-unknown'() {
    return msg('同一工作负载需要两个可比较的副本，请核对运行中的 Pod 数量。')
  },
}

export function diagnosisSummary(result: ExplainResponse) {
  if (result.verdict === 'allowed')
    return msg('当前可见的标准网络策略允许这条路径。若实际访问失败，请继续核对服务端口、后端 Pod 和网络插件。')
  if (result.verdict === 'denied')
    return msg('当前可见的标准网络策略未放行这条路径。请核对来源的出站规则和目标的入站规则，检查对端标签及端口。')
  return unknownReasons[result.summary] ?? msg('现有信息不足以判断是否允许，请核对两个端点和分析覆盖范围。')
}

export function diagnosisFailure(error: unknown) {
  const failure = classifyFailure(error)
  if (failure.kind === 'not-found')
    return { ...failure, title: msg('未找到匹配的 Pod'), message: msg('请核对两端的命名空间、工作负载名称、类型和实际副本数。') }
  if (failure.kind === 'unavailable')
    return { ...failure, message: msg('请确认两端有匹配的 Pod，检查名称、标签选择器和网络管理服务状态后重试。') }
  if (failure.kind === 'scope-unsupported')
    return { ...failure, message: msg('请核对两个工作负载所属的命名空间，跨空间诊断需要集群范围的读取权限。') }
  return failure
}
