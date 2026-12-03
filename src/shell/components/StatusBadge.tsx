import { Tag } from 'antd'
import type { ReactNode } from 'react'

export type StatusBadgeTone = 'success' | 'warning' | 'error' | 'neutral'

const success = new Set(['running', 'ready', 'normal', 'active', 'bound', 'succeeded'])
const warning = new Set(['pending', 'creating', 'updating'])
const error = new Set(['failed', 'crashloopbackoff', 'error', 'abnormal'])

export function statusTone(status: string | null | undefined): StatusBadgeTone {
  const normalized = String(status ?? '')
    .trim()
    .toLowerCase()
  if (success.has(normalized)) return 'success'
  if (warning.has(normalized)) return 'warning'
  if (error.has(normalized)) return 'error'
  return 'neutral'
}

export function StatusBadge({ status, children }: { status?: string | null; children?: ReactNode }) {
  const tone = statusTone(status)
  const color = tone === 'neutral' ? undefined : tone
  return (
    <Tag variant="filled" color={color}>
      {children ?? status ?? 'Unknown'}
    </Tag>
  )
}
