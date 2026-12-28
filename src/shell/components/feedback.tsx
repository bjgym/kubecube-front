import { msg, useMessage } from '@/shell/i18n/messages'
import { Alert, Button, Empty, Spin, Tag } from 'antd'
import { Inbox } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from './cn.ts'

/**
 * The console's feedback primitives: how a page says "loading", "nothing here",
 * "this failed" and "this object is in state X".
 *
 * These four states were previously re-implemented per plugin —
 * `agentenv/components/StateBlock.tsx` and `netmgmt/components/StateBlock.tsx`
 * were two near-copies with different colours and different retry behaviour, and
 * status colours were mapped in three separate sets. A change to how loading
 * looks reached one copy and not the others. One implementation means one answer
 * everywhere, including in plugins installed at runtime.
 */

export type Tone = 'success' | 'warning' | 'danger' | 'info' | 'neutral'

/**
 * One tone, one Ant Design status tag. These are status names, not preset palette
 * names (`green`, `orange`, …): `design-tokens.ts` bridges the status palette
 * from `tokens.css`, whereas a preset picks from Ant Design's fixed ramp that no
 * token edit can move. `processing` is Ant Design's informational status, so
 * `info` uses it; `neutral` stays the default tag.
 */
const toneTag: Record<Tone, string | undefined> = {
  success: 'success',
  warning: 'warning',
  danger: 'error',
  info: 'processing',
  neutral: undefined,
}

/**
 * One tone, one Ant Design alert type. `danger` reads as `error` because that is
 * the name Alert uses for the same severity; `neutral` falls back to the
 * informational treatment rather than inventing a sixth alert type.
 */
export function alertTypeOf(tone: Tone): 'success' | 'info' | 'warning' | 'error' {
  if (tone === 'danger') return 'error'
  if (tone === 'neutral') return 'info'
  return tone
}

/** Neutral body region that holds one of the three states below. */
function StateFrame({ minHeight, children, className }: { minHeight?: number; children: ReactNode; className?: string }) {
  return (
    <div
      className={cn('flex flex-col items-center justify-center gap-2.5', className)}
      style={minHeight === undefined ? undefined : { minHeight }}
      role="status"
    >
      {children}
    </div>
  )
}

export function LoadingState({ text = msg('正在加载'), minHeight }: { text?: ReactNode; minHeight?: number }) {
  return (
    <StateFrame minHeight={minHeight}>
      <Spin />
      <span className="text-xs text-ink-weak">{text}</span>
    </StateFrame>
  )
}

/**
 * Reports a failed read. The page keeps whatever it already showed; a failure
 * names the reason and offers a retry rather than clearing the screen.
 */
export function ErrorState({
  title = msg('加载失败'),
  description,
  tone = 'danger',
  onRetry,
  retryable = true,
  minHeight,
  className,
}: {
  title?: ReactNode
  description?: ReactNode
  /** The severity the caller classified. Defaults to a failed read. */
  tone?: Tone
  onRetry?: () => void
  retryable?: boolean
  minHeight?: number
  /** Positioning only — the alert owns its own colour and spacing. */
  className?: string
}) {
  const msg = useMessage()

  return (
    <div style={minHeight === undefined ? undefined : { minHeight }} className={cn(minHeight === undefined && 'py-3', className)}>
      <Alert
        type={alertTypeOf(tone)}
        showIcon
        title={title}
        description={description}
        action={
          retryable && onRetry ? (
            <Button size="small" onClick={onRetry}>
              {msg('重试')}
            </Button>
          ) : undefined
        }
      />
    </div>
  )
}

/**
 * An empty list is an answer, not an error. `hint` says what would make content
 * appear; `action` is the way there.
 */
export function EmptyState({
  text = msg('暂无数据'),
  hint,
  action,
  minHeight,
}: {
  text?: ReactNode
  hint?: ReactNode
  action?: ReactNode
  minHeight?: number
}) {
  return (
    <StateFrame minHeight={minHeight}>
      <Empty
        image={<Inbox size={30} className="text-ink-sub" aria-hidden />}
        description={<span className="text-sm text-ink-weak">{text}</span>}
      />
      {hint ? <span className="max-w-md text-center text-xs text-ink-sub">{hint}</span> : null}
      {action}
    </StateFrame>
  )
}

/**
 * One state, one tone. `statusTone` maps the vocabulary the Kubernetes API
 * actually returns, so a Deployment, a Pod and a Namespace all read the same
 * colour for the same condition.
 */
const successStates = new Set([
  'running',
  'ready',
  'normal',
  'active',
  'bound',
  'succeeded',
  'complete',
  'completed',
  'healthy',
  'available',
  'verified',
  'enabled',
  'success',
])
const warningStates = new Set(['pending', 'creating', 'updating', 'progressing', 'degraded', 'incomplete', 'notready', 'deleting'])
const dangerStates = new Set(['failed', 'crashloopbackoff', 'error', 'abnormal', 'unhealthy', 'denied', 'blocked', 'forbidden'])
const infoStates = new Set(['processing'])

export function statusTone(status: string | null | undefined): Tone {
  const normalized = String(status ?? '')
    .trim()
    .toLowerCase()
  if (successStates.has(normalized)) return 'success'
  if (warningStates.has(normalized)) return 'warning'
  if (dangerStates.has(normalized)) return 'danger'
  if (infoStates.has(normalized)) return 'info'
  return 'neutral'
}

const toneDot: Record<Tone, string> = {
  success: 'bg-online',
  warning: 'bg-warning',
  danger: 'bg-danger',
  info: 'bg-info',
  neutral: 'bg-ink-sub',
}

export function StatusBadge({ status, tone, children }: { status?: string | null; tone?: Tone; children?: ReactNode }) {
  const resolved = tone ?? statusTone(status)
  return (
    <Tag
      variant="filled"
      color={toneTag[resolved]}
      icon={<span className={cn('me-1 inline-block size-1.5 rounded-full', toneDot[resolved])} aria-hidden />}
    >
      {children ?? status ?? 'Unknown'}
    </Tag>
  )
}

/**
 * The tag palette for server-supplied semantic tones, so a plugin passing a tone
 * never invents a literal or reaches for an Ant Design preset.
 */
export function toneTagColor(tone: Tone): string | undefined {
  return toneTag[tone]
}

/**
 * Timeline's dot understands four colour names and otherwise treats the value as
 * a raw CSS custom-property value. A status name (`success`, `error`) is not a
 * colour there, so it paints nothing; a token reference resolves in the browser
 * against the same status roles the tag reads.
 */
export function toneTimelineColor(tone: Tone): string {
  if (tone === 'success') return 'var(--color-online)'
  if (tone === 'warning') return 'var(--color-warning)'
  if (tone === 'danger') return 'var(--color-danger)'
  if (tone === 'info') return 'var(--color-info)'
  return 'var(--color-text-sub)'
}
