import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { Context } from '@deepseek-ai/cordis'
import { Alert, Button, Popover, Steps, Tag, Typography } from 'antd'
import { ArrowLeft, GitBranch, LockKeyhole, RefreshCw } from 'lucide-react'
import { msg } from '@/shell/i18n/messages'
import { LoadingState, StatusBadge, type Tone } from '@/shell/components/feedback'
import { useCompactLayout } from '@/shell/use-media-query'
import { confirmLeave } from '@/shell/confirm'
import type { Change, HelmScope, Permissions, Release, SourceSelection } from '@/api/helm'
import { errorText, phaseLabel, short, type Draft } from './model'

export type Screen =
  | { kind: 'release'; release: Release }
  | { kind: 'catalog'; release?: Release }
  | { kind: 'draft'; draft: Draft }
  | { kind: 'change'; id: string; namespace: string }
  | { kind: 'changes'; name?: string }
export interface Workspace {
  ctx: Context
  user: string
  scopes: HelmScope[]
  namespaces: string[]
  permissions: Record<string, Permissions | undefined>
  releases: Release[]
  navigate: (next?: Screen) => void
}

export function useRefresh() {
  const client = useQueryClient()
  return () => client.invalidateQueries({ queryKey: ['helm'] })
}
export function useDirty(ctx: Context, dirty: boolean) {
  useEffect(() => (dirty ? ctx.router.registerLeaveGuard('helm-editor', () => confirmLeave()) : undefined), [ctx, dirty])
}
export function Refresh({ busy = false }: { busy?: boolean }) {
  const refresh = useRefresh()
  return (
    <Button icon={<RefreshCw size={14} />} loading={busy} onClick={() => void refresh()}>
      {msg('刷新')}
    </Button>
  )
}
export function Back({ onClick, text }: { onClick: () => void; text?: string }) {
  return (
    <Button icon={<ArrowLeft size={14} />} onClick={onClick}>
      {text || msg('返回')}
    </Button>
  )
}
export function Problem({ error, retry }: { error: unknown; retry?: () => unknown }) {
  return error ? (
    <Alert
      type="error"
      showIcon
      title={errorText(error)}
      action={retry ? <Button onClick={() => void retry()}>{msg('重试')}</Button> : null}
    />
  ) : null
}
export function Pending({ query }: { query: { isPending: boolean; error: unknown; refetch: () => unknown } }) {
  return query.isPending ? <LoadingState /> : <Problem error={query.error} retry={query.refetch} />
}
export function crumbs(platform = false) {
  return platform ? [msg('平台治理'), msg('Helm 治理')] : [msg('工作空间'), msg('Helm 管理')]
}
export function Phase({ change }: { change: Change }) {
  const tone: Tone =
    change.status === 'succeeded'
      ? 'success'
      : change.status === 'failed' || change.status === 'rejected'
        ? 'danger'
        : change.status === 'stale' || change.status === 'pending'
          ? 'warning'
          : 'info'
  return <StatusBadge tone={tone}>{phaseLabel(change.status)}</StatusBadge>
}
export function SourceSummary({ source, previous }: { source?: SourceSelection; previous?: SourceSelection }) {
  if (!source) return null
  return (
    <div className="helm-summary">
      <span className="helm-row">
        {source.commit && <GitBranch size={14} />}
        <strong>{source.repo}</strong>
        {source.ref && <Tag>{source.refType === 'commit' ? short(source.ref) : source.ref}</Tag>}
      </span>
      <span className="font-mono text-xs">{[source.path || source.chart, source.valuesFile].filter(Boolean).join(' / ')}</span>
      <Popover
        trigger="click"
        title={msg('制品信息')}
        content={
          <div className="grid max-w-xs gap-2 break-all">
            {[previous?.commit, source.commit, source.digest].filter(Boolean).map((x, i) => (
              <Typography.Text key={i} copyable>
                {x}
              </Typography.Text>
            ))}
          </div>
        }
      >
        <Button type="text" size="small" icon={<LockKeyhole size={13} />}>
          {previous?.commit && previous.commit !== source.commit ? short(previous.commit) + ' → ' : ''}
          {short(source.commit) || source.version}
        </Button>
      </Popover>
    </div>
  )
}
export function Progress({ current }: { current: number }) {
  const small = useCompactLayout(625)
  const items = [msg('选择目标'), msg('配置 Values'), msg('预览变更'), msg('提交结果')].map((title) => ({ title }))
  return small ? (
    <div>
      <Tag>{current + 1}/4</Tag>
      {items[current].title}
    </div>
  ) : (
    <Steps size="small" current={current} responsive={false} items={items} />
  )
}
