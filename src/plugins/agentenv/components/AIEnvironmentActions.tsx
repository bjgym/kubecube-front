import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Button, Modal, Select, Space, message } from 'antd'
import { Download, History, MessageSquare, Trash2 } from 'lucide-react'
import { useRef } from 'react'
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
import { supportsWorkspaceRevisions, workspaceExportUrl } from '../domain/workspace'
import { CloudIDEControl } from './CloudIDEControl'
import { WorkspaceReleaseNotice } from './WorkspacePanel'

export function AIEnvironmentActions({
  row,
  context,
  onOpen,
  onOpenWorkspace,
}: {
  row: AIEnvironmentRecord
  context: AgentEnvContext
  onOpen: () => void
  onOpenWorkspace: () => void
}) {
  const msg = useMessage()
  const { restricted } = context
  const renewalSeconds = useRef(row.ttl_seconds)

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

  return (
    <Space size={4} wrap>
      {modalHolder}
      {row.state === 'ready' ? (
        <Button type="primary" size="small" disabled={busy} icon={<MessageSquare size={13} />} onClick={onOpen}>
          {msg('打开 AI 工作台')}
        </Button>
      ) : null}
      {!archiveFailed && (row.state === 'failed' || row.state === 'stopped') ? (
        <Button size="small" disabled={busy || restricted} onClick={() => update.mutate('retry')}>
          {row.state === 'stopped' ? msg('重新启动') : msg('重试')}
        </Button>
      ) : null}
      {row.state === 'ready' && row.environment_id && (
        <CloudIDEControl context={context} envId={row.environment_id} name={row.name} disabled={busy} />
      )}
      {archiveFailed && row.environment_id ? (
        <Button
          size="small"
          danger
          icon={<Download size={13} />}
          href={workspaceExportUrl(context.api, row.environment_id)}
          download="workspace.tar.gz"
        >
          {msg('急救下载')}
        </Button>
      ) : null}
      {row.environment_id && supportsWorkspaceRevisions(context.api) ? (
        <Button size="small" icon={<History size={13} />} disabled={busy} onClick={onOpenWorkspace}>
          {msg('工作区版本')}
        </Button>
      ) : null}
      {row.state === 'ready' && row.ttl_seconds !== UNLIMITED_TTL_SECONDS ? (
        <Button
          size="small"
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
      {archiveFailed || row.state === 'ready' || row.state === 'cleanup_pending' ? (
        <Button
          size="small"
          disabled={busy}
          onClick={() => {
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
              onOk: () => update.mutateAsync('stop'),
            })
          }}
        >
          {archiveFailed ? msg('重试归档') : row.state === 'cleanup_pending' ? msg('重试清理') : msg('停用')}
        </Button>
      ) : null}
      <Button
        danger
        size="small"
        icon={<Trash2 size={13} />}
        disabled={busy}
        onClick={() => {
          modal.confirm({
            title: msg('移除 AI 工作环境'),
            content: msg('将回收「{{0}}」的运行环境和托管工作区，并删除全部工作区恢复点和环境记录。移除后无法恢复。', target),
            okText: msg('移除'),
            okButtonProps: { danger: true },
            cancelText: msg('取消'),
            onOk: () => update.mutateAsync('remove'),
          })
        }}
      >
        {msg('移除')}
      </Button>
    </Space>
  )
}
