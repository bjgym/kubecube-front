import { Alert, Empty, Spin } from 'antd'
import type { ReactNode } from 'react'
import { errorMessage } from '../domain/helpers'

export function StateBlock({
  loading,
  error,
  empty = false,
  emptyText = '暂无数据',
  minHeight = 220,
  children,
}: {
  loading: boolean
  error?: unknown
  empty?: boolean
  emptyText?: string
  minHeight?: number
  children?: ReactNode
}) {
  if (loading) {
    return (
      <div className="agentenv-state" style={{ minHeight }} role="status">
        <Spin />
        <span>正在加载</span>
      </div>
    )
  }
  if (error) {
    return <Alert className="my-3" type="error" showIcon title="加载失败" description={errorMessage(error)} />
  }
  if (empty) {
    return (
      <div className="agentenv-state" style={{ minHeight }}>
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={emptyText} />
      </div>
    )
  }
  return <div style={{ minHeight }}>{children}</div>
}
