// Write/deletion outcome states (implementation plan §8.4). The HTTP status never decides
// what happened: the response body says it, and the UI renders that machine state verbatim.
// `unknown` must never be presented as success or as "not written".
import type { Operation, WriteResponse, WriteState } from './types'

export type WriteTone = 'success' | 'warning' | 'danger' | 'info'

export interface WriteOutcome {
  /** The state the response reports. */
  writeState: WriteState
  deletionState: WriteResponse['deletionState']
  tone: WriteTone
  title: string
  message: string
  /** The object may exist even though the outcome is not confirmed: verify before acting. */
  mustVerify: boolean
  /** A plain retry is unsafe; only a fresh preview and confirmation may follow. */
  retryUnsafe: boolean
}

export function describeWriteOutcome(response: WriteResponse, operation: Operation): WriteOutcome {
  const base = {
    writeState: response.writeState,
    deletionState: response.deletionState,
    mustVerify: false,
    retryUnsafe: false,
  }
  if (operation === 'delete') {
    switch (response.deletionState) {
      case 'deleted':
        return {
          ...base,
          tone: 'success',
          title: '目标已删除',
          message: '已通过读取确认目标对象不存在。',
        }
      case 'deletion-accepted':
        return {
          ...base,
          tone: 'info',
          title: '删除已受理',
          message: '删除请求已受理，但对象仍有 finalizer 或删除标记，当前仍然存在，请稍后确认。',
          mustVerify: true,
        }
      case 'unknown':
        return {
          ...base,
          tone: 'danger',
          title: '删除结果未知',
          message: '无法确认删除是否完成，请刷新列表并读取目标对象确认。',
          mustVerify: true,
          retryUnsafe: true,
        }
      // not-applicable cannot happen for a delete; fall through to the write state below.
    }
  }
  switch (response.writeState) {
    case 'written':
      return {
        ...base,
        tone: 'success',
        title: '已写入',
        message: '对象已按预览的有效对象写入，可重新读取列表确认。',
      }
    case 'written-with-difference':
      return {
        ...base,
        tone: 'warning',
        title: '已写入，但与预览存在差异',
        message: '请求已经持久化，但服务端返回的对象与预览的有效对象不一致，请立即检查目标对象并人工确认。',
        mustVerify: true,
        retryUnsafe: true,
      }
    case 'unknown':
      return {
        ...base,
        tone: 'danger',
        title: '写入结果未知',
        message: '请求可能已经到达服务端，但无法确认结果。不要重复提交，请先读取目标对象确认当前状态。',
        mustVerify: true,
        retryUnsafe: true,
      }
    default:
      return {
        ...base,
        tone: 'danger',
        title: '未写入',
        message: '服务端明确拒绝或没有发出真实写入请求。',
      }
  }
}

/** The object may exist; every "unknown"/"difference" state needs a manual read first. */
export function needsVerification(outcome: WriteOutcome): boolean {
  return outcome.mustVerify
}

/** Whether the operator can immediately preview again from the editor. */
export function canPreviewAgain(outcome: WriteOutcome): boolean {
  return !outcome.retryUnsafe && outcome.writeState !== 'written'
}

/** The write result ids only exist for confirmed persistent writes (§8.4). */
export function hasWriteResultIds(response: WriteResponse): boolean {
  return Boolean(response.writeResultUID && response.writeResultResourceVersion)
}
