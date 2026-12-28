import { useMessage } from '@/shell/i18n/messages'
import { Alert, Button, Tag, Typography } from 'antd'
import { LoadingState, StatusBadge } from '@/shell/components/feedback.tsx'
import type { AgentSessionPreview } from '@/types/agent-session-unified'
import { sessionTtlLabel } from '@/domain/agent-session'
import { previewGroups } from '@/domain/agent-session-unified'
import { GatewaySummary } from './SessionGateway'

/**
 * Renders the server-generated effective permission preview.
 *
 * The rows and their outcomes arrive from `POST /agentsessions/preview` or the
 * effective-permissions endpoint. This component only groups and displays
 * them; it never computes an authorization result of its own.
 */
export function SessionEffectivePreview({
  preview,
  loading = false,
  error = '',
  onRetry,
}: {
  preview?: AgentSessionPreview
  loading?: boolean
  error?: string
  onRetry?: () => void
}) {
  const msg = useMessage()

  if (loading) return <LoadingState text={msg('正在计算最终生效权限')} />
  if (error) {
    return (
      <Alert
        type="error"
        showIcon
        title={msg('生效权限预览失败')}
        description={error}
        action={
          onRetry ? (
            <Button size="small" onClick={onRetry}>
              {msg('重试')}
            </Button>
          ) : undefined
        }
        data-test="session-preview-error"
      />
    )
  }
  const groups = previewGroups(preview)
  if (!groups.length && !preview?.agentEnvGateway) {
    return (
      <Typography.Text type="secondary" data-test="session-preview-empty">
        {preview?.truncated && <Tag color="warning">{msg('结果已截断，请缩小范围')}</Tag>}
        {msg('尚无生效权限预览结果，请确认配置。')}
        {onRetry && (
          <Button size="small" onClick={onRetry}>
            {msg('重新计算')}
          </Button>
        )}
      </Typography.Text>
    )
  }
  return (
    <div className="grid gap-3" data-test="session-preview">
      {preview?.scope || preview?.ttl || preview?.truncated ? (
        <div className="flex flex-wrap items-center gap-2 text-xs text-ink-weak">
          {preview.scope ? (
            <Tag>
              {msg('作用域')} {preview.scope}
            </Tag>
          ) : null}
          {preview.ttl ? (
            <Tag>
              {msg('有效期')} {sessionTtlLabel(preview.ttl)}
            </Tag>
          ) : null}
          {preview.truncated ? <Tag color="warning">{msg('结果已截断')}</Tag> : null}
        </div>
      ) : null}
      {preview?.agentEnvGateway && <GatewaySummary gateway={preview.agentEnvGateway} />}
      {groups.map((group) => (
        <section
          key={group.outcome}
          className="rounded-md border border-line-soft p-3"
          data-test={`session-preview-group-${group.outcome}`}
        >
          <div className="mb-2 flex items-center gap-2">
            <StatusBadge tone={group.tone}>{group.label}</StatusBadge>
            <Typography.Text type="secondary" className="text-xs">
              {group.items.length} {msg('项')}
            </Typography.Text>
          </div>
          <ul className="m-0 grid gap-2 p-0">
            {group.items.map((item, index) => (
              <li key={`${item.label}-${index}`} className="list-none" data-test="session-preview-item">
                <div className="text-sm">{item.label}</div>
                {item.reason ? <div className="mt-1 text-xs text-ink-weak">{item.reason}</div> : null}
                {item.factors?.length ? (
                  <div className="mt-1 grid gap-1 text-xs text-ink-weak" data-test="session-preview-factors">
                    {item.factors.map((factor) => (
                      <div key={`${factor.label}-${factor.value}`}>
                        {factor.label}
                        {msg('：')}
                        {factor.value}
                      </div>
                    ))}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}
