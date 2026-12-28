import { msg } from '@/shell/i18n/messages'
import type { ReactNode } from 'react'
import { EmptyState, ErrorState, LoadingState, type Tone } from '@/shell/components/feedback.tsx'
import { failureAlertType, type FailureInfo } from '../domain/reasons'

/**
 * The netmgmt read states: loading, failure, empty and content.
 *
 * This file used to be a near-copy of `agentenv/components/StateBlock.tsx` with its own
 * colours and its own retry semantics, so a change to how loading looks reached one copy
 * and not the other. It is now only an adapter: the shell primitives own the rendering,
 * and this file maps the netmgmt failure classification onto a tone.
 *
 * `failureAlertType` stays the domain's severity decision; the shell owns the palette.
 */
function toneOf(kind: FailureInfo['kind']): Tone {
  const alertType = failureAlertType(kind)
  if (alertType === 'error') return 'danger'
  if (alertType === 'warning') return 'warning'
  return 'info'
}

export function StateBlock({
  loading,
  error,
  empty,
  emptyText = msg('暂无数据'),
  loadingText = msg('正在加载'),
  minHeight = 240,
  onRetry,
  children,
}: {
  loading: boolean
  error?: FailureInfo | null
  empty?: boolean
  emptyText?: string
  loadingText?: string
  minHeight?: number
  onRetry?: () => void
  children?: ReactNode
}) {
  if (loading) {
    return <LoadingState text={loadingText} minHeight={minHeight} />
  }
  if (error) {
    return (
      <ErrorState
        title={error.title}
        description={error.message}
        tone={toneOf(error.kind)}
        retryable={error.retryable}
        onRetry={onRetry}
        minHeight={minHeight}
      />
    )
  }
  if (empty) {
    return <EmptyState text={emptyText} minHeight={minHeight} />
  }
  return <div style={{ minHeight }}>{children}</div>
}
