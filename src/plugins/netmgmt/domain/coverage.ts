import { msg } from '@/shell/i18n/messages'
// Coverage reading and write-gate explanation (implementation plan §4.3). The server computes
// `writeEligible`; this module only explains why a write is unavailable so the operator sees
// the same facts the server used, and clamps a missing fact to the conservative side.
import type { Admission, APIStateEntry, Coverage, CoverageStatus } from './types'

export type TagTone = 'success' | 'warning' | 'danger' | 'info'

export function coverageLabel(status: CoverageStatus): string {
  switch (status) {
    case 'complete':
      return msg('覆盖完整')
    case 'incomplete':
      return msg('覆盖不完整')
    default:
      return msg('覆盖未知')
  }
}

export function coverageTone(status: CoverageStatus): TagTone {
  switch (status) {
    case 'complete':
      return 'success'
    case 'incomplete':
      return 'warning'
    default:
      return 'danger'
  }
}

export function apiStateLabel(state: APIStateEntry['state']): string {
  switch (state) {
    case 'absent':
      return msg('未安装')
    case 'registered-empty':
      return msg('已安装（无对象）')
    case 'present':
      return msg('存在对象')
    case 'unreadable':
      return msg('不可读')
    case 'unsupported':
      return msg('不支持')
    default:
      return msg('未知')
  }
}

/** unreadable/unsupported/unknown all block writes; present objects block too. */
export function apiStateBlocksWrite(state: APIStateEntry['state']): boolean {
  return state === 'unreadable' || state === 'unsupported' || state === 'unknown'
}

export function badApiStates(coverage: Coverage): APIStateEntry[] {
  return coverage.apiStates.filter((entry) => apiStateBlocksWrite(entry.state))
}

export function blockingWarnings(coverage: Coverage): { code: string; severity: string }[] {
  return coverage.engineWarnings.filter((warning) => warning.severity !== 'info')
}

/**
 * Every reason the current coverage/admission does not allow a real write, in operator
 * language. An empty array means the local facts are consistent with writeEligible=true; the
 * final authority is still `coverage.writeEligible` from the server.
 */
export function writeBlockReasons(coverage: Coverage, admission?: Admission): string[] {
  const reasons: string[] = []
  if (coverage.scope !== 'cluster') {
    reasons.push(msg('命名空间模式的覆盖永远不可写入，请先取得集群级完整分析。'))
  }
  if (coverage.status !== 'complete') {
    reasons.push(msg('覆盖状态为「{{0}}」，只允许只读查看。', coverageLabel(coverage.status)))
  }
  if (coverage.pairScope !== 'cluster') {
    reasons.push(msg('工作负载对覆盖只到同命名空间，无法得出集群级结论。'))
  }
  if (coverage.unsupportedPolicyKinds.length > 0) {
    reasons.push(msg('存在未建模的策略类型：{{0}}。', coverage.unsupportedPolicyKinds.join(msg('、'))))
  }
  const unreadable = badApiStates(coverage)
  if (unreadable.length > 0) {
    reasons.push(
      msg(
        '可选策略 API 状态不可判定：{{0}}。',
        unreadable.map((entry) => `${entry.resource}(${apiStateLabel(entry.state)})`).join(msg('、')),
      ),
    )
  }
  if (coverage.policyProfile.state !== 'verified') {
    reasons.push(msg('写入配置档状态为「{{0}}」，验证通过后才可提交。', profileStateLabel(coverage.policyProfile.state)))
  }
  if (coverage.endpointModel.source !== 'pods') {
    reasons.push(msg('端点模型来源不是实际 Pod，无法用于写入判定。'))
  }
  if (coverage.endpointModel.mixed) {
    reasons.push(msg('端点模型混合了多种来源，无法用于写入判定。'))
  }
  if (coverage.endpointModel.hostNetwork === 'unknown') {
    reasons.push(msg('hostNetwork 端点状态未知，禁写。'))
  }
  if (coverage.missingInputs.length > 0) {
    reasons.push(msg('缺少分析输入：{{0}}。', coverage.missingInputs.join(msg('、'))))
  }
  if (blockingWarnings(coverage).length > 0) {
    reasons.push(
      msg(
        '存在阻断级引擎告警：{{0}}。',
        blockingWarnings(coverage)
          .map((warning) => warning.code)
          .join(msg('、')),
      ),
    )
  }
  if (coverage.intraWorkload === 'unknown') {
    reasons.push(msg('同一工作负载内副本关系无法确认。'))
  }
  if (!coverage.derived) {
    reasons.push(msg('结果不是由配置推导生成，不能用于写入。'))
  }
  if (admission) {
    if (admission.mutatingWebhookState !== 'clear') {
      reasons.push(msg('存在可能改写 NetworkPolicy 的 mutating webhook，写入已禁用。'))
    }
    if (admission.writeGate !== 'clear') {
      reasons.push(msg('准入门禁未通过，写入已禁用。'))
    }
  }
  if (!coverage.writeEligible && reasons.length === 0) {
    reasons.push(msg('服务端判定当前结果不具备写入资格。'))
  }
  return reasons
}

export function profileStateLabel(state: Coverage['policyProfile']['state']) {
  return { verified: msg('已验证'), attested: msg('已声明'), unsupported: msg('不支持'), unknown: msg('待确认') }[state]
}

export function coverageSummary(coverage: Coverage): string {
  return (coverage.pairScope === 'cluster' ? msg('集群范围') : msg('仅同一命名空间')) + (' ' + msg('· 按配置推导，未观测真实流量'))
}

/** The distinct coverage facts worth listing verbatim in the details dialog. */
export function coverageFacts(coverage: Coverage): { label: string; value: string }[] {
  return [
    { label: msg('覆盖状态'), value: coverageLabel(coverage.status) },
    { label: msg('分析作用域'), value: coverage.scope === 'cluster' ? msg('集群') : msg('命名空间') },
    { label: msg('对端覆盖'), value: coverage.pairScope === 'cluster' ? msg('集群内') : msg('仅同一命名空间') },

    {
      label: msg('端点模型'),
      value: `${coverage.endpointModel.source}${coverage.endpointModel.mixed ? msg('（混合）') : ''} · hostNetwork: ${coverage.endpointModel.hostNetwork}`,
    },
    {
      label: msg('同一工作负载内'),
      value: { modeled: msg('已建模'), 'not-applicable': msg('不适用'), unknown: msg('未知') }[coverage.intraWorkload],
    },
    { label: msg('支持策略类型'), value: coverage.supportedPolicyKinds.join(msg('、')) || '—' },
    { label: msg('未建模策略类型'), value: coverage.unsupportedPolicyKinds.join(msg('、')) || '—' },
    { label: msg('缺失输入'), value: coverage.missingInputs.join(msg('、')) || '—' },
    { label: msg('结果来源'), value: coverage.derived ? msg('按配置推导（未观测流量）') : msg('非推导结果') },
  ]
}
