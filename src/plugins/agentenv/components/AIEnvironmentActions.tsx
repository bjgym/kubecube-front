import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Button, Dropdown, Modal, Select, Tooltip, message, type MenuProps } from 'antd'
import { Download, MessageSquare, MoreHorizontal, RotateCcw } from 'lucide-react'
import { useRef, type ReactNode } from 'react'
import {
  deleteAIEnvironment,
  renewAIEnvironment,
  retryAIEnvironment,
  stopAIEnvironment,
  type AIEnvironmentRecord,
} from '@/api/agent-environment'
import { UNLIMITED_TTL_SECONDS, aiEnvironmentTtlChoices } from '@/domain/agent-environment'
import { useMessage } from '@/shell/i18n/messages'
import type { AgentEnvContext } from '../domain/context'
import { refreshAIEnvironmentLists } from '../domain/environment-queries'
import { errorMessage } from '../domain/helpers'
import type { EnvironmentInstance } from '../domain/types'
import { supportsWorkspaceRevisions, workspaceExportUrl } from '../domain/workspace'
import { CloudIDEControl } from './CloudIDEControl'
import { WorkspaceReleaseNotice } from './WorkspacePanel'

export interface AIEnvironmentActionsProps {
  row: AIEnvironmentRecord & { runtime?: EnvironmentInstance }
  context: AgentEnvContext
  onOpen: () => void
  onOpenWorkspace: () => void
  onInspect?: () => void
  onConnect?: () => void
  onReset?: () => void
  onOpenCredentials?: () => void
  onOpenModels?: () => void
  onOpenRuns?: () => void
  onCreateManaged?: () => void
  compact?: boolean
}

/**
 * One action-row layout for both managed AI rows and custom sandboxes. The
 * left group keeps the leading slots aligned and the trailing menu button
 * lands on the same right edge in every row.
 */
export function EnvironmentRowActions({ children, more, compact }: { children: ReactNode; more?: ReactNode; compact?: boolean }) {
  return (
    <div
      className={
        compact
          ? 'flex w-full flex-wrap items-center justify-between gap-2 [&_button]:!h-10'
          : 'flex w-full items-center justify-between gap-2'
      }
    >
      <div className={compact ? 'flex min-w-0 flex-wrap items-center gap-1.5' : 'flex min-w-0 items-center gap-1.5'}>{children}</div>
      {more}
    </div>
  )
}

export function AIEnvironmentActions({
  row,
  context,
  onOpen,
  onOpenWorkspace,
  onInspect,
  onConnect,
  onReset,
  onOpenCredentials,
  onOpenModels,
  onOpenRuns,
  onCreateManaged,
  compact,
}: AIEnvironmentActionsProps) {
  const msg = useMessage()
  const { restricted } = context
  const renewalSeconds = useRef(row.ttl_seconds)
  const runtime = row.runtime

  const queryClient = useQueryClient()
  const [modal, modalHolder] = Modal.useModal()
  const actions = {
    retry: { run: () => retryAIEnvironment(row.id), success: msg('正在准备 AI 工作环境') },
    renew: { run: () => renewAIEnvironment(row.id, renewalSeconds.current), success: msg('AI 工作环境已续期') },
    stop: { run: () => stopAIEnvironment(row.id), success: msg('已停用 AI 工作环境') },
    remove: { run: () => deleteAIEnvironment(row.id), success: msg('已移除 AI 工作环境') },
  }
  const update = useMutation({
    mutationFn: async (action: keyof typeof actions) => actions[action].run(),
    onSuccess: (_, action) => void message.success(actions[action].success),
    onError: (error) => void message.error(errorMessage(error)),
    onSettled: () => refreshAIEnvironmentLists(queryClient, row.cluster, row.namespace),
  })
  const busy = update.isPending || row.state === 'preparing'
  const archiveFailed = row.archive_status === 'archive_failed'
  const target = `${row.namespace}/${row.name}`
  const stopVisible = archiveFailed || row.state === 'ready' || row.state === 'cleanup_pending'
  const ideDisabledReason =
    row.state === 'stopped'
      ? msg('环境已停用，请先点击「重新启动」后打开云端 IDE。')
      : row.state !== 'ready' || !row.environment_id
        ? msg('环境就绪后可使用云端 IDE。')
        : undefined

  const confirmStop = () => {
    modal.confirm({
      title: msg('停用 AI 工作环境？'),
      content: (
        <div className="grid gap-2 [overflow-wrap:anywhere]">
          <span>{msg('停用「{{0}}」会中断任务并回收运行环境。请先备份需要保留的文件。', target)}</span>
          {row.environment_id && supportsWorkspaceRevisions(context.api) ? (
            <WorkspaceReleaseNotice context={context} envId={row.environment_id} />
          ) : null}
        </div>
      ),
      okText: msg('确认停用'),
      cancelText: msg('取消'),
      okButtonProps: { danger: true },
      // onError reports the failure. Close the stale prompt after refresh so rescue actions are reachable.
      onOk: () => update.mutateAsync('stop').catch(() => undefined),
    })
  }

  const menuItems: MenuProps['items'] = [
    ...(runtime && runtime.status !== 'deleted' && onConnect
      ? [
          {
            key: 'connect',
            label: (
              <span data-test={`environment-connect-ai-${row.id}`} data-testid={`environment-connect-ai-${row.id}`}>
                {msg('接入外部 Agent')}
              </span>
            ),
            onClick: onConnect,
          },
        ]
      : []),
    ...(runtime?.status === 'running' && onReset ? [{ key: 'reset', label: msg('重置'), onClick: onReset }] : []),
    { key: 'credentials', label: msg('凭据'), disabled: !onOpenCredentials, onClick: onOpenCredentials },
    { key: 'models', label: msg('模型'), disabled: !onOpenModels, onClick: onOpenModels },
    { key: 'runs', label: 'E2E', disabled: !onOpenRuns, onClick: onOpenRuns },
    { type: 'divider' as const, key: 'divider' },
    ...(stopVisible ? [{ key: 'stop', label: msg('停用'), danger: true, disabled: busy, onClick: confirmStop }] : []),
    {
      key: 'remove',
      label: msg('移除'),
      danger: true,
      disabled: busy,
      onClick: () => {
        modal.confirm({
          title: msg('移除 AI 工作环境'),
          content: msg('将回收「{{0}}」的运行环境和托管工作区，并删除全部工作区恢复点和环境记录。移除后无法恢复。', target),
          okText: msg('移除'),
          okButtonProps: { danger: true },
          cancelText: msg('取消'),
          onOk: () => update.mutateAsync('remove'),
        })
      },
    },
  ]

  const more = (
    <Dropdown trigger={['click']} menu={{ items: menuItems }}>
      <Button
        type="text"
        size={compact ? 'large' : 'small'}
        className="ml-auto shrink-0"
        icon={<MoreHorizontal size={16} />}
        aria-label={msg('{{0}} 更多操作', row.name)}
      />
    </Dropdown>
  )

  return (
    <EnvironmentRowActions compact={compact} more={more}>
      {modalHolder}
      {archiveFailed ? (
        row.environment_id ? (
          <div className="w-[86px] shrink-0">
            <Button
              size="small"
              danger
              icon={<Download size={13} aria-hidden />}
              href={workspaceExportUrl(context.api, row.environment_id)}
              download="workspace.tar.gz"
              block
            >
              {msg('急救下载')}
            </Button>
          </div>
        ) : compact ? null : (
          <span className="inline-block w-[86px] shrink-0" aria-hidden />
        )
      ) : row.state === 'ready' ? (
        <div className="w-[86px] shrink-0">
          <Button type="primary" size="small" disabled={busy} icon={<MessageSquare size={13} aria-hidden />} onClick={onOpen} block>
            {msg('AI 工作台')}
          </Button>
        </div>
      ) : row.state === 'failed' || row.state === 'stopped' ? (
        <div className="w-[86px] shrink-0">
          <Button
            size="small"
            type="default"
            disabled={busy || restricted}
            icon={<RotateCcw size={13} aria-hidden />}
            onClick={() => update.mutate('retry')}
            block
          >
            {row.state === 'stopped' ? msg('重新启动') : msg('重试')}
          </Button>
        </div>
      ) : compact ? null : (
        <span className="inline-block w-[86px] shrink-0" aria-hidden />
      )}
      <div className="w-[84px] shrink-0">
        <CloudIDEControl
          context={context}
          envId={row.environment_id || row.id}
          name={row.name}
          className="w-full justify-center"
          disabled={busy}
          disabledReason={ideDisabledReason}
          onCreateManaged={onCreateManaged}
        />
      </div>
      {runtime && onInspect ? (
        <Button size="small" type="text" className="!px-1.5" disabled={busy} onClick={onInspect}>
          {msg('详情')}
        </Button>
      ) : (
        <Tooltip title={msg('环境当前无运行实例，重新启动后可查看详情')}>
          <span className="inline-flex" tabIndex={0}>
            <Button size="small" type="text" className="!px-1.5" disabled>
              {msg('详情')}
            </Button>
          </span>
        </Tooltip>
      )}
      {row.environment_id && supportsWorkspaceRevisions(context.api) ? (
        <Button size="small" type="text" className="!px-1.5" disabled={busy} onClick={onOpenWorkspace}>
          {msg('工作区版本')}
        </Button>
      ) : null}
      {row.state === 'ready' && row.ttl_seconds !== UNLIMITED_TTL_SECONDS ? (
        <Button
          size="small"
          type="text"
          className="!px-1.5"
          disabled={busy || restricted}
          onClick={() => {
            const choices = aiEnvironmentTtlChoices(7 * 24 * 3600, Boolean(context.platformAdmin))
            const initial = choices.find((item) => item.seconds === row.ttl_seconds) ?? choices[0]
            renewalSeconds.current = initial.seconds
            modal.confirm({
              title: msg('续期 AI 工作环境'),
              content: (
                <div className="grid gap-2">
                  {msg('将原地续期「{{0}}」，正在运行的任务和云端 IDE 不会中断。', target)}
                  <Select
                    aria-label={msg('续期时长')}
                    defaultValue={initial.seconds}
                    onChange={(value) => {
                      renewalSeconds.current = value
                    }}
                    options={choices.map(({ seconds, label }) => ({ value: seconds, label }))}
                  />
                  {!context.platformAdmin && <span className="text-xs text-ink-weak">{msg('续期后剩余时长不能超过 7 天。')}</span>}
                </div>
              ),
              okText: msg('续期'),
              cancelText: msg('取消'),
              onOk: () => update.mutateAsync('renew'),
            })
          }}
        >
          {msg('续期')}
        </Button>
      ) : null}
      {archiveFailed ? (
        <Button size="small" type="text" danger className="!px-1.5" disabled={busy} onClick={confirmStop}>
          {msg('重试归档')}
        </Button>
      ) : null}
    </EnvironmentRowActions>
  )
}
