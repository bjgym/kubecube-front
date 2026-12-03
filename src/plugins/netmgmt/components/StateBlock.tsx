import { Alert, Button, Empty, Spin } from 'antd'
import type { ReactNode } from 'react'
import { failureAlertType, type FailureInfo } from '../domain/reasons'

export function StateBlock({
  loading,
  error,
  empty,
  emptyText = '暂无数据',
  loadingText = '正在加载',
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
    return (
      <div className="flex items-center justify-center gap-3" style={{ minHeight }} role="status">
        <Spin />
        <span className="text-[var(--color-text-tertiary)]">{loadingText}</span>
      </div>
    )
  }
  if (error) {
    return (
      <div className="py-4" style={{ minHeight }}>
        <Alert
          type={failureAlertType(error.kind)}
          showIcon
          title={error.title}
          description={error.message}
          action={
            error.retryable && onRetry ? (
              <Button size="small" onClick={onRetry}>
                重试
              </Button>
            ) : undefined
          }
        />
      </div>
    )
  }
  if (empty) {
    return (
      <div className="flex items-center justify-center" style={{ minHeight }}>
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={emptyText} />
      </div>
    )
  }
  return <div style={{ minHeight }}>{children}</div>
}
