import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Input, Modal, Select, Spin, Tag, Typography, message } from 'antd'
import { Play } from 'lucide-react'
import { useState } from 'react'
import { getAIEnvironmentTask, listAIEnvironmentTasks, startAIEnvironmentTask, type AIEnvironmentTask } from '@/api/agent-environment'
import type { AgentEnvContext } from '../domain/context'
import { errorMessage } from '../domain/helpers'
import { ToolchainStatusPanel } from './ToolchainStatusPanel'

const quickTasks = ['检查应用是否正常', '找出最近的报错', '修改配置并验证']

const runStatusLabel: Record<string, string> = {
  queued: '排队中',
  running: '进行中',
  passed: '已完成',
  failed: '失败',
  timeout: '超时',
  cancelled: '已取消',
}

const runStatusColor: Record<string, string> = {
  queued: 'default',
  running: 'processing',
  passed: 'success',
  failed: 'error',
  timeout: 'warning',
  cancelled: 'default',
}

function isLive(run?: AIEnvironmentTask | null): boolean {
  return run?.status === 'queued' || run?.status === 'running'
}

/**
 * The platform-hosted AI workbench. The person states a task in plain
 * language; the platform runs the prepared agent CLI inside the group's
 * environment, where both MCP surfaces are already connected.
 */
export function AIEnvironmentWorkbench({
  context,
  groupUID,
  environmentId,
  sandbox = false,
  open,
  onClose,
}: {
  context: AgentEnvContext
  groupUID: string
  environmentId?: string
  sandbox?: boolean
  open: boolean
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const [prompt, setPrompt] = useState('')
  const [activeRunId, setActiveRunId] = useState('')

  const tasks = useQuery({
    queryKey: ['agent', 'ai-environment-tasks', groupUID],
    queryFn: ({ signal }) => listAIEnvironmentTasks(groupUID, signal),
    enabled: open && Boolean(groupUID),
    refetchInterval: (query) => (query.state.data?.some((run) => isLive(run)) ? 2000 : false),
  })
  const activeRun = useQuery({
    queryKey: ['agent', 'ai-environment-task', groupUID, activeRunId],
    queryFn: ({ signal }) => getAIEnvironmentTask(groupUID, activeRunId, signal),
    enabled: open && Boolean(activeRunId),
    refetchInterval: (query) => (isLive(query.state.data) ? 2000 : false),
  })
  const latest = activeRunId ? (activeRun.data ?? tasks.data?.find((task) => task.id === activeRunId)) : tasks.data?.[0]

  const start = useMutation({
    mutationFn: () => startAIEnvironmentTask(groupUID, prompt.trim()),
    onSuccess: (run) => {
      setActiveRunId(run.id)
      setPrompt('')
      void queryClient.invalidateQueries({ queryKey: ['agent', 'ai-environment-tasks', groupUID] })
    },
    onError: (error) => void message.error(errorMessage(error)),
  })

  return (
    <Modal open={open} title="AI 工作台" onCancel={onClose} footer={null} width={760} destroyOnHidden>
      <div className="flex flex-col gap-4">
        <Typography.Text type="secondary">{sandbox ? '仅在隔离的试用副本中修改。' : '当前授权为只读分析。'}</Typography.Text>
        {environmentId ? <ToolchainStatusPanel context={context} envId={environmentId} /> : null}
        <div>
          <div className="mb-2 flex flex-wrap gap-2">
            {quickTasks.slice(0, sandbox ? 3 : 2).map((task) => (
              <Button
                key={task}
                size="small"
                disabled={start.isPending}
                onClick={() => {
                  if (!prompt.trim()) {
                    setPrompt(task)
                    return
                  }
                  Modal.confirm({
                    title: '追加到已有提示词？',
                    content: task,
                    okText: '追加',
                    cancelText: '取消',
                    onOk: () => setPrompt((previous) => previous + '\n' + task),
                  })
                }}
              >
                {task}
              </Button>
            ))}
          </div>
          <Input.TextArea
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            rows={3}
            placeholder="例如：看看这个应用最近有没有报错，并说明原因"
            disabled={start.isPending}
          />
          <div className="mt-2 flex justify-end">
            <Button
              type="primary"
              icon={<Play size={14} />}
              loading={start.isPending}
              disabled={!prompt.trim()}
              onClick={() => start.mutate()}
            >
              开始任务
            </Button>
          </div>
        </div>
        {Boolean(tasks.data?.length) && (
          <Select
            aria-label="任务历史"
            value={latest?.id || activeRunId || undefined}
            onChange={setActiveRunId}
            options={tasks.data?.map((run) => ({
              value: run.id,
              label: `${new Date(run.created_at).toLocaleString()} · ${run.id} · ${runStatusLabel[run.status] || run.status}`,
            }))}
          />
        )}
        {tasks.isError ? <Alert type="warning" showIcon title="任务记录加载失败" description={errorMessage(tasks.error)} /> : null}
        {activeRun.isError ? <Alert type="warning" showIcon title="任务状态读取失败" description={errorMessage(activeRun.error)} /> : null}
        {latest ? (
          <div className="rounded-lg border border-line-soft p-3">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <Tag color={runStatusColor[latest.status] || 'default'}>{runStatusLabel[latest.status] || latest.status}</Tag>
              <Typography.Text strong>{latest.prompt_or_command}</Typography.Text>
            </div>
            {isLive(latest) && !latest.log_summary ? (
              <div className="flex items-center gap-2 text-ink-weak">
                <Spin size="small" /> AI 正在处理，请稍候…
              </div>
            ) : null}
            {latest.log_summary ? (
              <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-md bg-surface-soft p-3 text-xs">
                {latest.log_summary}
              </pre>
            ) : null}
            {latest.status === 'failed' || latest.status === 'timeout' || latest.status === 'cancelled' ? (
              <Typography.Text type="secondary">
                {latest.status === 'timeout'
                  ? '任务超过时限结束。'
                  : latest.status === 'cancelled'
                    ? '任务已取消。'
                    : '任务没有完成，可查看上面的输出或重新发起。'}
              </Typography.Text>
            ) : null}
          </div>
        ) : (
          <Typography.Text type="secondary">
            还没有任务记录。输入任务后点“开始任务”，平台会启动 AI 并在这里显示执行过程与结果。
          </Typography.Text>
        )}
      </div>
    </Modal>
  )
}
