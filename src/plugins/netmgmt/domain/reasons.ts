import { msg } from '@/shell/i18n/messages'
// Stable error reasons of the netmgmt API (implementation plan §4.1). The UI branches on
// `reason` only and never parses `message`. One table maps each reason to the Chinese product
// copy and to the local state the view should show; an unknown reason always degrades to a
// generic local error instead of an uncaught exception.
import type { ErrorEnvelope } from './types'

/** Client-side failure classes, one per distinct UI state. */
export type FailureKind =
  | 'unauthenticated'
  | 'forbidden'
  | 'forbidden-partial'
  | 'not-found'
  | 'resource-absent'
  | 'conflict'
  | 'too-large'
  | 'scope-unsupported'
  | 'impact-incomplete'
  | 'admission-unverified'
  | 'unavailable'
  | 'analysis-incomplete'
  | 'busy'
  | 'timeout'
  | 'upstream'
  | 'invalid'
  | 'network'
  | 'unknown'

export interface FailureInfo {
  kind: FailureKind
  reason: string
  /** Chinese short title for the local state block. */
  title: string
  /** Chinese sentence with the action the user can take. */
  message: string
  /** Whether a plain retry of the same request can help. */
  retryable: boolean
  /** Whether the editor must re-open/reload the target before another write attempt. */
  requiresReload: boolean
  /** Whether the editor must compute a new preview before another write attempt. */
  requiresRepreview: boolean
}

interface FailureSpec {
  kind: FailureKind
  title: string
  message: string
  retryable?: boolean
  requiresReload?: boolean
  requiresRepreview?: boolean
}

const FAILURES: Record<string, FailureSpec> = {
  UNAUTHENTICATED: {
    kind: 'unauthenticated',
    get title() {
      return msg('登录状态无效')
    },
    get message() {
      return msg('登录状态无效或已过期，请重新登录后重试。')
    },
  },
  FORBIDDEN: {
    kind: 'forbidden',
    get title() {
      return msg('没有权限')
    },
    get message() {
      return msg('当前账号没有执行该操作的权限。')
    },
  },
  ANALYSIS_INPUT_FORBIDDEN: {
    kind: 'forbidden-partial',
    get title() {
      return msg('分析输入不完整')
    },
    get message() {
      return msg('部分分析输入不可读，结果只能做为只读参考，不能用于写入。')
    },
  },
  NOT_FOUND: {
    kind: 'not-found',
    get title() {
      return msg('对象不存在')
    },
    get message() {
      return msg('目标对象或资源不存在，可能已被删除。')
    },
    requiresReload: true,
  },
  RESOURCE_ABSENT: {
    kind: 'resource-absent',
    get title() {
      return msg('资源未安装')
    },
    get message() {
      return msg('当前集群未安装该资源，无法读取。')
    },
  },
  IMPACT_CHANGED: {
    kind: 'conflict',
    get title() {
      return msg('分析输入已变化')
    },
    get message() {
      return msg('分析输入已经变化，请基于最新的预览重新确认。')
    },
    requiresRepreview: true,
  },
  TARGET_CHANGED: {
    kind: 'conflict',
    get title() {
      return msg('目标对象已变化')
    },
    get message() {
      return msg('目标对象在编辑器打开后已被修改，请重新读取后再预览。')
    },
    requiresReload: true,
  },
  RESOURCE_CONFLICT: {
    kind: 'conflict',
    get title() {
      return msg('资源冲突')
    },
    get message() {
      return msg('资源已被修改，请刷新后重试。')
    },
    requiresReload: true,
  },
  ADMISSION_UNSTABLE: {
    kind: 'conflict',
    get title() {
      return msg('准入配置已变化')
    },
    get message() {
      return msg('准入配置在复核期间发生变化，请重新预览。')
    },
    requiresRepreview: true,
  },
  ANALYSIS_TOO_LARGE: {
    kind: 'too-large',
    get title() {
      return msg('分析范围过大')
    },
    get message() {
      return msg('对象、字节或工作负载数量超过上限，请缩小命名空间范围或减少工作负载。')
    },
  },
  SCOPE_UNSUPPORTED: {
    kind: 'scope-unsupported',
    get title() {
      return msg('需要集群级分析')
    },
    get message() {
      return msg('写入预览只接受集群级完整分析，命名空间图只用于阅读和定位。')
    },
  },
  IMPACT_INCOMPLETE: {
    kind: 'impact-incomplete',
    get title() {
      return msg('覆盖不完整')
    },
    get message() {
      return msg('分析覆盖不完整，无法形成安全结论，本次不写入。')
    },
    requiresRepreview: true,
  },
  ADMISSION_UNVERIFIED: {
    kind: 'admission-unverified',
    get title() {
      return msg('准入无法确认')
    },
    get message() {
      return msg('无法排除会改写网络策略的 mutating webhook，写入已禁用。')
    },
  },
  UPSTREAM_HEADER_INVALID: {
    kind: 'upstream',
    get title() {
      return msg('上游响应异常')
    },
    get message() {
      return msg('上游返回了无法安全解释的会话或分页信息，请稍后重试。')
    },
    retryable: true,
  },
  UPSTREAM_PAGINATION_INVALID: {
    kind: 'upstream',
    get title() {
      return msg('上游分页异常')
    },
    get message() {
      return msg('上游分页返回不一致，无法安全合并列表，请稍后重试。')
    },
    retryable: true,
  },
  ADMISSION_MISMATCH: {
    kind: 'upstream',
    get title() {
      return msg('写入结果与预览不一致')
    },
    get message() {
      return msg('对象已写入，但与预览的有效对象存在差异，请立即检查目标对象。')
    },
    requiresReload: true,
  },
  IMPACT_UNAVAILABLE: {
    kind: 'unavailable',
    get title() {
      return msg('分析不可用')
    },
    get message() {
      return msg('分析引擎或必要输入不可用，暂时无法形成安全结论。')
    },
    retryable: true,
  },
  ANALYSIS_INCOMPLETE: {
    kind: 'analysis-incomplete',
    get title() {
      return msg('分析不完整')
    },
    get message() {
      return msg('必要输入缺失，分析不完整，请稍后重试。')
    },
    retryable: true,
  },
  ANALYSIS_BUSY: {
    kind: 'busy',
    get title() {
      return msg('分析繁忙')
    },
    get message() {
      return msg('并发分析数量已达上限，请稍后重试。')
    },
    retryable: true,
  },
  ANALYSIS_TIMEOUT: {
    kind: 'timeout',
    get title() {
      return msg('分析超时')
    },
    get message() {
      return msg('分析或上游采集超时，请缩小范围后重试。')
    },
    retryable: true,
  },
  INVALID_REQUEST: {
    kind: 'invalid',
    get title() {
      return msg('请求不合法')
    },
    get message() {
      return msg('请求参数或对象形状不合法，请检查后重试。')
    },
  },
  HTTP_ERROR: {
    kind: 'unknown',
    get title() {
      return msg('请求失败')
    },
    get message() {
      return msg('服务返回了无法识别的错误，请稍后重试。')
    },
    retryable: true,
  },
  NETWORK_ERROR: {
    kind: 'network',
    get title() {
      return msg('无法连接服务')
    },
    get message() {
      return msg('网络请求失败，请检查网络或服务状态后重试。')
    },
    retryable: true,
  },
  COMPONENT_ERROR: {
    kind: 'unknown',
    get title() {
      return msg('组件内部错误')
    },
    get message() {
      return msg('组件渲染出现异常，其他功能不受影响，请刷新后重试。')
    },
    retryable: true,
  },
}

/** Classify an error-like value into the local failure state. Never throws. */
export function classifyFailure(error: unknown): FailureInfo {
  const reason = reasonOf(error)
  const spec = FAILURES[reason] ?? {
    kind: 'unknown' as FailureKind,
    title: msg('请求失败'),
    message: messageOf(error) || msg('服务暂时不可用，请稍后重试。'),
    retryable: true,
  }
  return {
    kind: spec.kind,
    reason,
    title: spec.title,
    message: spec.message,
    retryable: spec.retryable ?? false,
    requiresReload: spec.requiresReload ?? false,
    requiresRepreview: spec.requiresRepreview ?? false,
  }
}

/** The stable reason of an error value, with a client-side fallback for non-API failures. */
export function reasonOf(error: unknown): string {
  if (error !== null && typeof error === 'object') {
    const candidate = error as { reason?: unknown; name?: unknown }
    if (typeof candidate.reason === 'string' && candidate.reason) {
      return candidate.reason
    }
    if (candidate.name === 'AbortError') {
      return 'ABORTED'
    }
    if (candidate.name === 'TypeError') {
      // fetch() rejects with TypeError on transport failure.
      return 'NETWORK_ERROR'
    }
  }
  return 'HTTP_ERROR'
}

/** The best available Chinese message for an error value. */
export function messageOf(error: unknown): string {
  if (error instanceof Error && error.message) {
    return error.message
  }
  if (error !== null && typeof error === 'object') {
    const message = (error as { message?: unknown }).message
    if (typeof message === 'string' && message) {
      return message
    }
  }
  return ''
}

/** Whether an error means the session is invalid; the shell shows one re-login state. */
export function isUnauthenticated(error: unknown): boolean {
  return classifyFailure(error).kind === 'unauthenticated'
}

/** Element Plus alert type for one failure class. */
export function failureAlertType(kind: FailureKind): 'error' | 'warning' | 'info' {
  switch (kind) {
    case 'unauthenticated':
    case 'forbidden':
    case 'not-found':
    case 'upstream':
      return 'error'
    case 'resource-absent':
      return 'info'
    default:
      return 'warning'
  }
}

/** A 403 on the optional Calico inventory maps to a local state, not an empty list. */
export function isForbidden(error: unknown): boolean {
  const kind = classifyFailure(error).kind
  return kind === 'forbidden' || kind === 'forbidden-partial'
}

/** The error envelope reason is stable; this builds one from a raw response body. */
export function envelopeFromBody(body: Partial<ErrorEnvelope> | undefined, status: number): ErrorEnvelope {
  return {
    code: typeof body?.code === 'number' ? body.code : status,
    reason: typeof body?.reason === 'string' && body.reason ? body.reason : 'HTTP_ERROR',
    message: typeof body?.message === 'string' ? body.message : msg('请求失败（HTTP {{0}}）', status),
    details: body?.details && typeof body.details === 'object' ? body.details : {},
  }
}
