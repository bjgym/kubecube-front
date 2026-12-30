import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Modal, Popover, Space, Tag, Tooltip, message } from 'antd'
import { ExternalLink, RefreshCw, Terminal } from 'lucide-react'
import { useState } from 'react'
import { useMessage } from '@/shell/i18n/messages'
import { ApiError } from '../domain/api'
import type { AgentEnvContext } from '../domain/context'
import { ideDisabledReason, ideError, ideQueryOptions, openIDE } from '../domain/ide'
import { RuntimeProcessesModal } from './RuntimeProcessesModal'

interface Props {
  context: AgentEnvContext
  envId: string
  name: string
  disabled?: boolean
  taskBusy?: boolean
}

export function CloudIDEControl({ context, envId, name, disabled, taskBusy }: Props) {
  const msg = useMessage()
  const { api } = context
  const client = useQueryClient()
  const [modal, holder] = Modal.useModal()
  const [open, setOpen] = useState(false)
  const [processesOpen, setProcessesOpen] = useState(false)
  const options = ideQueryOptions(api, envId)
  const query = useQuery({
    ...options,
    enabled: !disabled && Boolean(envId),
    refetchInterval: ({ state }) => {
      if (!open || state.error) return false
      return state.data?.status === 'starting' || state.data?.status === 'stopping' ? 2000 : 10000
    },
  })
  const change = useMutation({
    mutationFn: (action: 'start' | 'stop') => (action === 'start' ? api.startEnvironmentIDE(envId) : api.stopEnvironmentIDE(envId)),
    onSuccess: async (view, action) => {
      await client.cancelQueries({ queryKey: options.queryKey })
      client.setQueryData(options.queryKey, view)
      if (action === 'stop') {
        void client.invalidateQueries({ queryKey: ['agentenv', 'environment-status', envId] })
        void client.invalidateQueries({ queryKey: ['agentenv', 'environments'] })
      }
    },
    onError: (error) => {
      void message.error(ideError(error))
      void query.refetch()
    },
  })
  const [opening, setOpening] = useState(false)
  const ide = query.data
  const launch = async () => {
    if (!ide) return
    setOpening(true)
    try {
      await openIDE(api, envId, ide)
    } catch (error) {
      void message.error(ideError(error))
    } finally {
      setOpening(false)
    }
  }
  const reason = disabled
    ? msg('环境就绪后可使用云端 IDE。')
    : query.error instanceof ApiError && (query.error.code === 'CLOUD_IDE_DISABLED' || query.error.status === 403)
      ? ideError(query.error)
      : ideDisabledReason(ide)
  const trigger = (
    <span data-testid={`agentenv-cloud-ide-${envId}`} className="inline-flex" tabIndex={reason ? 0 : undefined}>
      <Button type="link" size="small" disabled={Boolean(reason) || query.isLoading} aria-busy={query.isLoading}>
        {msg('云端 IDE')}
      </Button>
    </span>
  )
  if (reason) return <Tooltip title={reason}>{trigger}</Tooltip>

  const labels = {
    stopped: msg('未启动'),
    starting: msg('启动中'),
    running: msg('运行中'),
    stopping: msg('停止中'),
    failed: msg('启动失败'),
  }
  const busy = change.isPending || opening || query.isError
  const running = ide?.status === 'running'
  const blocked = busy || ide?.qa_locked || (!ide?.same_origin_allowed && !ide?.subdomain_url)
  const workspaceBusy = typeof ide?.workspace_busy === 'boolean' ? ide.workspace_busy : ide?.workspace_busy?.busy
  return (
    <>
      {holder}
      <Popover
        trigger="click"
        placement="bottomRight"
        open={open}
        onOpenChange={(next) => {
          setOpen(next)
          if (next && query.isStale) void query.refetch()
        }}
        title={
          <div className="flex items-center justify-between gap-3">
            <span className="min-w-0 truncate" title={name}>
              VS Code · {name}
            </span>
            <Button
              type="text"
              size="small"
              aria-label={msg('刷新状态')}
              icon={<RefreshCw size={14} />}
              loading={query.isFetching}
              disabled={change.isPending}
              onClick={() => void query.refetch()}
            />
          </div>
        }
        content={
          <div className="grid w-72 max-w-full gap-2 [overflow-wrap:anywhere]">
            {query.error && <Alert type="error" showIcon title={ideError(query.error)} />}
            {ide && (
              <>
                <div className="flex items-center gap-2">
                  <Tag color={running ? 'success' : ide.status === 'failed' ? 'error' : 'default'}>{labels[ide.status]}</Tag>
                  {running && <span className="text-xs text-ink-weak">{msg('空闲 {{0}} 分钟后自动停止', ide.idle_timeout_minutes)}</span>}
                </div>
                {ide.status === 'failed' && ide.status_message && <Alert type="error" title={ide.status_message} />}
                {ide.qa_locked ? (
                  <Alert type="warning" showIcon title={msg('QA 验证锁定中，验证结束后可启动 IDE。')} />
                ) : !ide.same_origin_allowed && !ide.subdomain_url ? (
                  <Alert type="warning" showIcon title={msg('平台未配置云端 IDE 访问方式。')} />
                ) : (
                  (workspaceBusy || taskBusy) && <Alert type="info" showIcon title={msg('AI 任务正在运行，工作区文件会实时同步。')} />
                )}
                <Space wrap>
                  {running && (
                    <Button
                      type="primary"
                      size="small"
                      icon={<ExternalLink size={13} />}
                      loading={opening}
                      disabled={blocked}
                      onClick={launch}
                    >
                      {msg('打开 VS Code')}
                    </Button>
                  )}
                  {(ide.status === 'stopped' || ide.status === 'failed') && (
                    <Button
                      type="primary"
                      size="small"
                      loading={change.isPending && change.variables === 'start'}
                      disabled={blocked}
                      onClick={() => change.mutate('start')}
                    >
                      {msg('启动 VS Code')}
                    </Button>
                  )}
                  {(running || ide.status === 'starting' || ide.status === 'failed') && (
                    <Button
                      size="small"
                      danger
                      loading={change.isPending && change.variables === 'stop'}
                      disabled={busy}
                      onClick={() =>
                        modal.confirm({
                          title: msg('停止「{{0}}」的云端 IDE？', name),
                          content: msg('将关闭 IDE 终端和预览端口，保留工作区文件、设置和扩展。运行环境中的任务会继续执行。'),
                          okText: msg('确认停止'),
                          okButtonProps: { danger: true },
                          cancelText: msg('取消'),
                          onOk: () => change.mutate('stop'),
                        })
                      }
                    >
                      {msg('停止 IDE')}
                    </Button>
                  )}
                </Space>
              </>
            )}
            <div className="border-t border-line-soft pt-2">
              <Button
                size="small"
                block
                icon={<Terminal size={13} />}
                onClick={() => {
                  setOpen(false)
                  setProcessesOpen(true)
                }}
              >
                {msg('Runtime 进程')}
              </Button>
            </div>
          </div>
        }
      >
        {trigger}
      </Popover>
      <RuntimeProcessesModal context={context} envId={envId} name={name} open={processesOpen} onClose={() => setProcessesOpen(false)} />
    </>
  )
}
