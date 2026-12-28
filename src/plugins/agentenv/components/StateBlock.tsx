import { msg } from '@/shell/i18n/messages'
import type { ReactNode } from 'react'
import { EmptyState, ErrorState, LoadingState } from '@/shell/components/feedback.tsx'
import { errorMessage } from '../domain/helpers'

/**
 * Thin adapter over the shell feedback primitives.
 *
 * The plugin keeps one `StateBlock` call shape (`loading` / `error` / `empty` /
 * `children`), but every branch delegates to `@/shell/components/feedback.tsx`,
 * so a change to how the console says "loading", "nothing here" or "this failed"
 * reaches this plugin instead of stopping at a private copy.
 */
export function StateBlock({
  loading,
  error,
  empty = false,
  emptyText = msg('暂无数据'),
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
  if (loading) return <LoadingState minHeight={minHeight} />
  if (error) return <ErrorState description={errorMessage(error)} />
  if (empty) return <EmptyState text={emptyText} minHeight={minHeight} />
  return <div style={{ minHeight }}>{children}</div>
}
