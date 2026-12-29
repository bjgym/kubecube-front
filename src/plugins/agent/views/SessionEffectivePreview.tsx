import { useMessage } from '@/shell/i18n/messages'
import { Alert, Button, Tag, Typography } from 'antd'
import { LoadingState, StatusBadge } from '@/shell/components/feedback.tsx'
import type { AgentSessionPreview, AgentSessionApprovalOperation } from '@/types/agent-session-unified'
import { groupAgentEnvTools, isAgentEnvNativeTool } from '@/domain/agent-env-tools'
import { sessionTtlLabel } from '@/domain/agent-session'
import {
  SESSION_APPROVAL_ACTION_LABELS,
  SESSION_APPROVAL_OPERATION_LABELS,
  SESSION_PREVIEW_OUTCOME_LABELS,
  previewGroups,
} from '@/domain/agent-session-unified'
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
  const permissionRows = preview?.permissions ?? []
  const nativeTools = preview?.agentEnvGateway ? [] : (preview?.tools ?? []).filter(isAgentEnvNativeTool)
  const unavailable = preview?.agentEnvGateway
    ? []
    : (preview?.configuredTools?.filter((tool) => isAgentEnvNativeTool(tool) && !nativeTools.includes(tool)) ?? [])
  if (!groups.length && !unavailable.length && !nativeTools.length && !permissionRows.length && !preview?.agentEnvGateway) {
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
      {preview?.selection?.resources
        ?.filter((r) => r.kind === 'AgentEnvironment')
        .map((r) => (
          <div key={r.uid} data-test="session-preview-environment">
            {r.kind} · {r.namespace}/{r.name} · UID {r.uid}
          </div>
        ))}
      {unavailable.length ? (
        <Alert
          type="warning"
          showIcon
          title={msg('当前范围或权限未开放以下工具')}
          description={unavailable.join(', ')}
          data-test="session-preview-unavailable"
        />
      ) : null}
      {nativeTools.length ? (
        <div data-test="session-preview-agentenv">
          <Typography.Text type="secondary">{msg('AgentEnv 工具：')}</Typography.Text>
          {groupAgentEnvTools(nativeTools).map((group) => (
            <div key={group.key}>
              {group.resource}
              {msg('：')}
              {group.tools.map((tool) => tool.operation).join(msg('、'))}
            </div>
          ))}
        </div>
      ) : null}
      {permissionRows.length ? (
        <section className="rounded-md border border-line-soft p-3" data-test="session-preview-permissions">
          <div className="mb-2 flex items-center gap-2">
            <Typography.Text strong>{msg('逐项权限结果')}</Typography.Text>
            <Typography.Text type="secondary" className="text-xs">
              {permissionRows.length} {msg('项')}
            </Typography.Text>
          </div>
          <div className="divide-y divide-line-soft">
            {Array.from(
              new Set(permissionRows.map((entry) => [entry.kind, entry.group, entry.name, entry.uid].filter(Boolean).join(' · '))),
            ).map((key) => (
              <div key={key} className="grid gap-2 py-2 md:grid-cols-[minmax(160px,1fr)_3fr]" data-test="session-preview-permission">
                <span className="break-all text-sm font-medium">{key}</span>
                <div className="flex flex-wrap gap-1">
                  {permissionRows
                    .filter((entry) => [entry.kind, entry.group, entry.name, entry.uid].filter(Boolean).join(' · ') === key)
                    .map((entry, index) => {
                      const operation =
                        SESSION_APPROVAL_OPERATION_LABELS[entry.operation as AgentSessionApprovalOperation] || entry.operation
                      const label =
                        entry.reason === 'target-required'
                          ? msg('按具体资源确认')
                          : entry.reason === 'tool-unavailable'
                            ? msg('未授权')
                            : entry.action
                              ? SESSION_APPROVAL_ACTION_LABELS[entry.action]
                              : SESSION_PREVIEW_OUTCOME_LABELS[entry.outcome]
                      return (
                        <Tag
                          key={index}
                          color={
                            entry.outcome === 'Denied'
                              ? entry.action
                                ? 'error'
                                : undefined
                              : entry.outcome === 'Allowed'
                                ? 'success'
                                : entry.action
                                  ? 'processing'
                                  : undefined
                          }
                        >
                          {operation} · {label}
                        </Tag>
                      )
                    })}
                </div>
              </div>
            ))}
          </div>
        </section>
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
