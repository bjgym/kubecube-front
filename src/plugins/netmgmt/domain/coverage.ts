// Coverage reading and write-gate explanation (implementation plan §4.3). The server computes
// `writeEligible`; this module only explains why a write is unavailable so the operator sees
// the same facts the server used, and clamps a missing fact to the conservative side.
import type { Admission, APIStateEntry, Coverage, CoverageStatus } from './types'

export type TagTone = 'success' | 'warning' | 'danger' | 'info'

export function coverageLabel(status: CoverageStatus): string {
  switch (status) {
    case 'complete':
      return '覆盖完整'
    case 'incomplete':
      return '覆盖不完整'
    default:
      return '覆盖未知'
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
      return '未安装'
    case 'registered-empty':
      return '已安装（无对象）'
    case 'present':
      return '存在对象'
    case 'unreadable':
      return '不可读'
    case 'unsupported':
      return '不支持'
    default:
      return '未知'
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
    reasons.push('命名空间模式的覆盖永远不可写入，请先取得集群级完整分析。')
  }
  if (coverage.status !== 'complete') {
    reasons.push(`覆盖状态为「${coverageLabel(coverage.status)}」，只允许只读查看。`)
  }
  if (coverage.pairScope !== 'cluster') {
    reasons.push('工作负载对覆盖只到同命名空间，无法得出集群级结论。')
  }
  if (coverage.unsupportedPolicyKinds.length > 0) {
    reasons.push(`存在未建模的策略类型：${coverage.unsupportedPolicyKinds.join('、')}。`)
  }
  const unreadable = badApiStates(coverage)
  if (unreadable.length > 0) {
    reasons.push(`可选策略 API 状态不可判定：${unreadable.map((entry) => `${entry.resource}(${apiStateLabel(entry.state)})`).join('、')}。`)
  }
  if (coverage.policyProfile.state !== 'verified') {
    reasons.push(`写入配置档状态为「${coverage.policyProfile.state}」，只有 verified 允许写入。`)
  }
  if (coverage.endpointModel.source !== 'pods') {
    reasons.push('端点模型来源不是实际 Pod，无法用于写入判定。')
  }
  if (coverage.endpointModel.mixed) {
    reasons.push('端点模型混合了多种来源，无法用于写入判定。')
  }
  if (coverage.endpointModel.hostNetwork === 'unknown') {
    reasons.push('hostNetwork 端点状态未知，禁写。')
  }
  if (coverage.missingInputs.length > 0) {
    reasons.push(`缺少分析输入：${coverage.missingInputs.join('、')}。`)
  }
  if (blockingWarnings(coverage).length > 0) {
    reasons.push(
      `存在阻断级引擎告警：${blockingWarnings(coverage)
        .map((warning) => warning.code)
        .join('、')}。`,
    )
  }
  if (coverage.intraWorkload === 'unknown') {
    reasons.push('同一工作负载内副本关系无法确认。')
  }
  if (!coverage.derived) {
    reasons.push('结果不是由配置推导生成，不能用于写入。')
  }
  if (admission) {
    if (admission.mutatingWebhookState !== 'clear') {
      reasons.push('存在可能改写 NetworkPolicy 的 mutating webhook，写入已禁用。')
    }
    if (admission.writeGate !== 'clear') {
      reasons.push('准入门禁未通过，写入已禁用。')
    }
  }
  if (!coverage.writeEligible && reasons.length === 0) {
    reasons.push('服务端判定当前结果不具备写入资格。')
  }
  return reasons
}

/** A compact one-line summary for the header banner. */
export function coverageSummary(coverage: Coverage): string {
  const parts: string[] = [coverageLabel(coverage.status)]
  parts.push(coverage.scope === 'cluster' ? '集群级分析' : '命名空间级分析')
  parts.push(`策略配置档 ${coverage.policyProfile.name}（${coverage.policyProfile.state}）`)
  if (coverage.writeEligible) {
    parts.push('可进入写入预览')
  } else {
    parts.push('只读')
  }
  return parts.join(' · ')
}

/** The distinct coverage facts worth listing verbatim in the details dialog. */
export function coverageFacts(coverage: Coverage): { label: string; value: string }[] {
  return [
    { label: '覆盖状态', value: coverageLabel(coverage.status) },
    { label: '分析作用域', value: coverage.scope === 'cluster' ? '集群' : '命名空间' },
    { label: '对端覆盖', value: coverage.pairScope },
    { label: '写入资格', value: coverage.writeEligible ? '允许' : '禁止' },
    {
      label: '端点模型',
      value: `${coverage.endpointModel.source}${coverage.endpointModel.mixed ? '（混合）' : ''} · hostNetwork: ${coverage.endpointModel.hostNetwork}`,
    },
    { label: '同一工作负载内', value: coverage.intraWorkload },
    { label: '支持策略类型', value: coverage.supportedPolicyKinds.join('、') || '—' },
    { label: '未建模策略类型', value: coverage.unsupportedPolicyKinds.join('、') || '—' },
    { label: '缺失输入', value: coverage.missingInputs.join('、') || '—' },
    { label: '结果来源', value: coverage.derived ? '按配置推导（未观测流量）' : '非推导结果' },
  ]
}
