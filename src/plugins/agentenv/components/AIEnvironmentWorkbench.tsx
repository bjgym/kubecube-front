import { completedSessions } from '../domain/run-sessions'
import { msg, useMessage } from '@/shell/i18n/messages'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Input, Modal, Select, Spin, Tag, Typography, message } from 'antd'
import { Play } from 'lucide-react'
import { type ComponentRef, useEffect, useRef, useState } from 'react'
import {
  getAIEnvironmentTask,
  listAIEnvironmentTasks,
  stopAIEnvironment,
  startAIEnvironmentTask,
  type AIEnvironmentRecord,
  type AIEnvironmentTask,
} from '@/api/agent-environment'
import { refreshAIEnvironmentLists } from '../domain/environment-queries'
import type { AgentEnvContext } from '../domain/context'
import { errorMessage } from '../domain/helpers'
import { supportsWorkspaceRevisions } from '../domain/workspace'
import { CloudIDEControl } from './CloudIDEControl'
import { ToolchainStatusPanel } from './ToolchainStatusPanel'
import { WorkspacePanel } from './WorkspacePanel'

const runStatusLabel: Record<string, string> = {
  get queued() {
    return msg('排队中')
  },
  get running() {
    return msg('进行中')
  },
  get passed() {
    return msg('已完成')
  },
  get failed() {
    return msg('失败')
  },
  get timeout() {
    return msg('超时')
  },
  get cancelled() {
    return msg('已取消')
  },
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

export function AIEnvironmentWorkbench({
  context,
  record,
  onClose,
}: {
  context: AgentEnvContext
  record: AIEnvironmentRecord
  onClose: () => void
}) {
  const msg = useMessage()
  const quickTasks = [msg('检查开发工具'), msg('查看当前目录')]

  const queryClient = useQueryClient()
  const promptRef = useRef<ComponentRef<typeof Input.TextArea>>(null)
  const startButton = useRef<HTMLButtonElement>(null)
  const [prompt, setPrompt] = useState('')
  const [resumeId, setResumeId] = useState<string>()
  const [readOnly, setReadOnly] = useState(false)
  const [activeRunId, setActiveRunId] = useState('')

  // An in-place renewal keeps this history. A restart gets a new runtime ID.
  const tasksKey = ['agentenv', 'ai-environment-tasks', record.id, record.environment_id]
  const tasks = useQuery({
    queryKey: tasksKey,
    queryFn: ({ signal }) => listAIEnvironmentTasks(record.id, signal),
    staleTime: 0,
  })
  // History is newest first. Only the detail endpoint refreshes live output from the runtime.
  const selected = activeRunId ? tasks.data?.find((run) => run.id === activeRunId) : (tasks.data?.find(isLive) ?? tasks.data?.[0])
  const runId = activeRunId || selected?.id || ''
  const activeRun = useQuery({
    queryKey: [...tasksKey, runId],
    queryFn: async ({ signal }) => {
      const run = await getAIEnvironmentTask(record.id, runId, signal)
      if (!signal.aborted && !isLive(run)) {
        queryClient.setQueryData<AIEnvironmentTask[]>(tasksKey, (rows) => rows?.map((row) => (row.id === run.id ? run : row)))
      }
      return run
    },
    enabled: Boolean(runId) && (!selected || isLive(selected)),
    retry: false,
    refetchInterval: ({ state }) => (state.status === 'error' ? 5000 : isLive(state.data) ? 2000 : false),
  })
  const latest = selected && !isLive(selected) ? selected : (activeRun.data ?? selected)

  const sessions = completedSessions(tasks.data)
  const resume = sessions.find((task) => task.id === resumeId)
  const start = useMutation({
    mutationFn: () =>
      startAIEnvironmentTask(record.id, prompt.trim(), {
        cli_name: resume?.cli_name,
        resume_session_id: resume?.session_id,
        write_mode: readOnly && resume ? 'read_only' : undefined,
      }),
    onSuccess: (run) => {
      setActiveRunId(run.id)
      setPrompt('')
      setResumeId(undefined)
      setReadOnly(false)
      void queryClient.invalidateQueries({ queryKey: tasksKey, exact: true })
    },
    onError: (error) => void message.error(errorMessage(error)),
  })

  // Clearing the prompt disables the focused submit button. Keep Escape in the dialog.
  useEffect(() => {
    if (start.isSuccess && (document.activeElement === startButton.current || document.activeElement === document.body)) {
      promptRef.current?.focus({ preventScroll: true })
    }
  }, [start.isSuccess])

  return (
    <Modal open title={msg('AI 工作台')} onCancel={onClose} footer={null} width={760}>
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Typography.Text type="secondary">
            {record.cluster} / {record.namespace} / {record.name}
          </Typography.Text>
          {record.environment_id && (
            <CloudIDEControl context={context} envId={record.environment_id} name={record.name} taskBusy={isLive(latest)} />
          )}
        </div>
        {record.environment_id ? <ToolchainStatusPanel context={context} envId={record.environment_id} /> : null}
        {record.environment_id && supportsWorkspaceRevisions(context.api) ? (
          <WorkspacePanel
            context={context}
            envId={record.environment_id}
            name={record.name}
            running={record.state === 'ready'}
            onChanged={() => void refreshAIEnvironmentLists(queryClient, record.cluster, record.namespace)}
            onRetryArchive={async () => {
              await stopAIEnvironment(record.id)
              void message.success(msg('已停用 AI 工作环境'))
              onClose()
              await refreshAIEnvironmentLists(queryClient, record.cluster, record.namespace)
              return false
            }}
          />
        ) : null}
        <div>
          <div className="mb-2 flex flex-wrap gap-2">
            {quickTasks.map((task) => (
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
                    title: msg('追加到已有提示词？'),
                    content: task,
                    okText: msg('追加'),
                    cancelText: msg('取消'),
                    onOk: () => setPrompt((previous) => previous + '\n' + task),
                  })
                }}
              >
                {task}
              </Button>
            ))}
          </div>
          <Input.TextArea
            ref={promptRef}
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            rows={3}
            placeholder={msg('例如：检查当前环境中可用的开发工具和版本')}
            disabled={start.isPending}
          />
          <div className="mt-2 flex flex-wrap justify-end gap-2">
            {(sessions.length > 0 || resumeId) && (
              <Select
                className="min-w-0 flex-1"
                allowClear
                aria-label={msg('接续会话')}
                placeholder={msg('新会话')}
                value={resumeId}
                disabled={start.isPending}
                onChange={(id) => {
                  setResumeId(id)
                  setReadOnly(sessions.find((task) => task.id === id)?.write_mode === 'read_only')
                }}
                options={sessions.map((task) => ({
                  value: task.id,
                  label: task.cli_name + ' · ' + task.prompt_or_command.slice(0, 60) + ' · ' + task.session_id,
                }))}
              />
            )}
            {(resume?.cli_name === 'dsh' || resume?.cli_name === 'codex') && (
              <Select
                aria-label={msg('工作区权限')}
                value={readOnly ? 'read_only' : 'workspace_write'}
                onChange={(value) => setReadOnly(value === 'read_only')}
                options={[
                  { value: 'workspace_write', label: msg('工作区写入') },
                  { value: 'read_only', label: msg('只读分析') },
                ]}
              />
            )}
            <Button
              ref={startButton}
              type="primary"
              icon={<Play size={14} />}
              loading={start.isPending}
              disabled={!prompt.trim() || Boolean(resumeId && !resume)}
              onClick={() => start.mutate()}
            >
              {msg('开始任务')}
            </Button>
          </div>
        </div>
        {Boolean(tasks.data?.length) && (
          <Select
            id="ai-environment-task"
            aria-label={msg('任务历史')}
            value={latest?.id || activeRunId || undefined}
            onChange={setActiveRunId}
            options={tasks.data?.map((run) => ({
              value: run.id,
              label: `${new Date(run.created_at).toLocaleString()} · ${run.id} · ${runStatusLabel[run.status] || run.status}`,
            }))}
          />
        )}
        {tasks.isError ? <Alert type="warning" showIcon title={msg('任务记录加载失败')} description={errorMessage(tasks.error)} /> : null}
        {activeRun.isError && (!selected || isLive(selected)) ? (
          <Alert
            type="warning"
            showIcon
            title={msg('任务状态读取失败')}
            description={errorMessage(activeRun.error)}
            action={
              <Button size="small" loading={activeRun.isFetching} onClick={() => void activeRun.refetch()}>
                {msg('重试')}
              </Button>
            }
          />
        ) : null}
        {latest ? (
          <div className="rounded-lg border border-line-soft p-3">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <Tag color={runStatusColor[latest.status] || 'default'}>{runStatusLabel[latest.status] || latest.status}</Tag>
              <Typography.Text strong>{latest.prompt_or_command}</Typography.Text>
            </div>
            {isLive(latest) && !latest.log_summary ? (
              <div className="flex items-center gap-2 text-ink-weak">
                <Spin size="small" /> {msg('AI 正在处理，请稍候…')}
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
                  ? msg('任务超过时限结束。')
                  : latest.status === 'cancelled'
                    ? msg('任务已取消。')
                    : msg('任务没有完成，可查看上面的输出或重新发起。')}
              </Typography.Text>
            ) : null}
          </div>
        ) : (
          <Typography.Text type="secondary">
            {msg('还没有任务记录。输入任务后点“开始任务”，平台会启动 AI 并在这里显示执行过程与结果。')}
          </Typography.Text>
        )}
      </div>
    </Modal>
  )
}
