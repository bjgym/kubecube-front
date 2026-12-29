import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Button, Modal, Space, message } from 'antd'
import { MessageSquare, Trash2 } from 'lucide-react'
import {
  deleteAIEnvironment,
  renewAIEnvironment,
  retryAIEnvironment,
  stopAIEnvironment,
  type AIEnvironmentRecord,
} from '@/api/agent-environment'
import { useMessage } from '@/shell/i18n/messages'
import { errorMessage } from '../domain/helpers'
import { refreshAIEnvironmentLists } from '../domain/environment-queries'

export function AIEnvironmentActions({ row, restricted, onOpen }: { row: AIEnvironmentRecord; restricted: boolean; onOpen: () => void }) {
  const msg = useMessage()

  const queryClient = useQueryClient()
  const [modal, modalHolder] = Modal.useModal()
  const actions = {
    retry: { run: () => retryAIEnvironment(row.id), success: msg('正在准备 AI 工作环境') },
    renew: { run: () => renewAIEnvironment(row.id, row.ttl_seconds), success: msg('正在续期 AI 工作环境') },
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
  const target = `${row.namespace}/${row.name}`

  return (
    <Space size={4} wrap>
      {modalHolder}
      {row.state === 'ready' ? (
        <Button type="primary" size="small" disabled={busy} icon={<MessageSquare size={13} />} onClick={onOpen}>
          {msg('打开 AI 工作台')}
        </Button>
      ) : null}
      {row.state === 'failed' || row.state === 'stopped' ? (
        <Button size="small" disabled={busy || restricted} onClick={() => update.mutate('retry')}>
          {row.state === 'stopped' ? msg('重新启动') : msg('重试')}
        </Button>
      ) : null}
      {row.state === 'ready' ? (
        <Button
          size="small"
          disabled={busy || restricted}
          onClick={() => {
            modal.confirm({
              title: msg('续期 AI 工作环境'),
              content: msg('续期会重新创建「{{0}}」的运行环境，正在进行的任务将中断。', target),
              okText: msg('续期'),
              cancelText: msg('取消'),
              onOk: () => update.mutateAsync('renew'),
            })
          }}
        >
          {msg('续期')}
        </Button>
      ) : null}
      {row.state === 'ready' || row.state === 'cleanup_pending' ? (
        <Button
          size="small"
          disabled={busy}
          onClick={() => {
            modal.confirm({
              title: msg('停用 AI 工作环境？'),
              content: msg('停用「{{0}}」会中断当前任务并回收运行环境。之后可以重新启动。', target),
              okText: msg('确认停用'),
              cancelText: msg('取消'),
              okButtonProps: { danger: true },
              onOk: () => update.mutateAsync('stop'),
            })
          }}
        >
          {row.state === 'cleanup_pending' ? msg('重试清理') : msg('停用')}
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
            content: msg('将回收「{{0}}」的运行环境并删除环境记录，移除后无法恢复。', target),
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
