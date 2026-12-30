import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Modal } from 'antd'
import { useEffect, useState } from 'react'
import { EmptyState, ErrorState, LoadingState, StatusBadge } from '@/shell/components/feedback.tsx'
import { useMessage } from '@/shell/i18n/messages'
import type { AgentEnvContext } from '../domain/context'
import { errorMessage } from '../domain/helpers'
import { RUNTIME_PROCESS_REFRESH_MS, runtimeProcessLogsQueryOptions, runtimeProcessesQueryOptions } from '../domain/runtime-processes'
import type { RuntimeProcess } from '../domain/types'

interface Props {
  context: AgentEnvContext
  envId: string
  name: string
  open: boolean
  onClose: () => void
}

export function RuntimeProcessesModal({ context, envId, name, open, onClose }: Props) {
  const msg = useMessage()
  const queryClient = useQueryClient()
  const { api } = context
  const [selection, setSelection] = useState<{ envId: string; processId: string } | null>(null)

  const processes = useQuery({
    ...runtimeProcessesQueryOptions(api, envId),
    enabled: open && Boolean(envId),
    refetchInterval: open ? RUNTIME_PROCESS_REFRESH_MS : false,
  })
  const items = processes.data?.items ?? []
  const selectedId =
    selection?.envId === envId && items.some((item) => item.id === selection.processId) ? selection.processId : (items[0]?.id ?? '')
  const selected = items.find((item) => item.id === selectedId)
  const logs = useQuery({
    ...runtimeProcessLogsQueryOptions(api, envId, selectedId),
    enabled: open && Boolean(envId) && Boolean(selectedId),
    refetchInterval: open ? RUNTIME_PROCESS_REFRESH_MS : false,
  })

  useEffect(() => {
    if (!open) return
    return () => {
      void queryClient.cancelQueries({ queryKey: ['agentenv', 'environment-processes', envId] })
      void queryClient.cancelQueries({ queryKey: ['agentenv', 'environment-process-logs', envId] })
    }
  }, [envId, open, queryClient])

  const selectProcess = (process: RuntimeProcess) => setSelection({ envId, processId: process.id })
  const lines = logs.data?.lines ?? []

  return (
    <Modal
      open={open}
      title={`${name} · ${msg('Runtime 进程')}`}
      width={760}
      onCancel={onClose}
      footer={
        <Button autoInsertSpace={false} onClick={onClose}>
          {msg('关闭')}
        </Button>
      }
      destroyOnHidden
    >
      <div className="grid gap-3">
        <div className="grid gap-3 md:grid-cols-[minmax(0,240px)_minmax(0,1fr)]">
          <section aria-label={msg('Runtime 进程')} className="grid min-w-0 content-start gap-1.5">
            {processes.isLoading ? <LoadingState minHeight={140} /> : null}
            {processes.isError && !items.length ? (
              <ErrorState
                title={msg('进程列表加载失败')}
                description={errorMessage(processes.error)}
                onRetry={() => void processes.refetch()}
                minHeight={140}
              />
            ) : null}
            {!processes.isLoading && !processes.isError && !items.length ? <EmptyState text={msg('暂无托管进程')} minHeight={140} /> : null}
            {processes.isError && items.length ? (
              <Alert
                type="warning"
                showIcon
                title={msg('进程列表加载失败')}
                description={errorMessage(processes.error)}
                action={
                  <Button size="small" autoInsertSpace={false} onClick={() => void processes.refetch()}>
                    {msg('重试')}
                  </Button>
                }
              />
            ) : null}
            {items.map((process) => {
              const active = process.id === selectedId
              return (
                <button
                  key={process.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => selectProcess(process)}
                  className={`flex w-full items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-left transition-colors ${
                    active ? 'border-brand bg-brand-soft' : 'border-line-soft bg-surface hover:bg-hover'
                  }`}
                >
                  <span className="grid min-w-0 gap-0.5">
                    <span className="truncate text-sm font-medium text-ink">{process.name}</span>
                    <span className="text-xs text-ink-weak">PID {process.pid}</span>
                  </span>
                  <StatusBadge status={process.status}>{process.status}</StatusBadge>
                </button>
              )
            })}
          </section>
          <section aria-label={msg('最新日志')} className="grid min-w-0 content-start gap-1.5">
            <div className="flex min-w-0 items-center justify-between gap-2">
              <span className="text-sm font-medium text-ink">{msg('最新日志')}</span>
              {selected ? (
                <span className="min-w-0 truncate text-xs text-ink-weak" title={selected.name}>
                  {selected.name} · PID {selected.pid}
                </span>
              ) : null}
            </div>
            {!selectedId && !processes.isLoading && !processes.isError ? (
              <EmptyState text={msg('请选择进程查看最新日志')} minHeight={140} />
            ) : null}
            {selectedId && logs.isLoading ? <LoadingState minHeight={140} /> : null}
            {selectedId && logs.isError && !logs.data ? (
              <ErrorState
                title={msg('日志加载失败')}
                description={errorMessage(logs.error)}
                onRetry={() => void logs.refetch()}
                minHeight={140}
              />
            ) : null}
            {selectedId && !logs.isLoading && !logs.isError && logs.data && !lines.length ? (
              <EmptyState text={msg('暂无日志')} minHeight={140} />
            ) : null}
            {selectedId && logs.isError && logs.data ? (
              <Alert
                type="warning"
                showIcon
                title={msg('日志加载失败')}
                description={errorMessage(logs.error)}
                action={
                  <Button size="small" autoInsertSpace={false} onClick={() => void logs.refetch()}>
                    {msg('重试')}
                  </Button>
                }
              />
            ) : null}
            {selectedId && logs.data && (lines.length > 0 || logs.isError) ? (
              <pre
                data-testid="runtime-process-logs"
                className="m-0 max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-md border border-line-soft bg-lane p-2.5 font-mono text-xs text-ink"
              >
                {lines.join('\n')}
              </pre>
            ) : null}
          </section>
        </div>
      </div>
    </Modal>
  )
}
