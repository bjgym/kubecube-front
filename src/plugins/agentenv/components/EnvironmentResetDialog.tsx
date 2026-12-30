import { useMessage } from '@/shell/i18n/messages'
import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Checkbox, Modal, Spin, message } from 'antd'
import { Download, History } from 'lucide-react'
import { useEffect, useState } from 'react'
import { CodeBlock } from '@/shell/components/primitives.tsx'
import { formatDate } from '@/utils/format'
import type { AgentEnvContext } from '../domain/context'
import { errorMessage } from '../domain/helpers'
import type { EnvironmentInstance, ResetEnvironmentPayload } from '../domain/types'
import {
  supportsWorkspaceRevisions,
  WORKSPACE_REVISION_RETENTION,
  workspaceActionError,
  workspaceArchiveStatusLabel,
  workspaceExportUrl,
  workspaceMutationKey,
  workspaceRevisionsQueryOptions,
} from '../domain/workspace'
import { WorkspaceArchiveTag } from './WorkspacePanel'
import { WorkspaceVersionsModal } from './WorkspaceVersionsModal'

interface Props {
  context: AgentEnvContext
  env: EnvironmentInstance
  onClose: () => void
  onRetryArchive?: () => Promise<boolean>
}

export function EnvironmentResetDialog({ context, env, onClose, onRetryArchive }: Props) {
  const msg = useMessage()

  const { api, scope } = context
  const queryClient = useQueryClient()
  const scopeKey = JSON.stringify([scope.cluster, scope.tenant, scope.project, scope.namespace, scope.allNamespaces])
  const [initialScope] = useState(scopeKey)
  const [choices, setChoices] = useState<string[]>([])
  const [workspaceOpen, setWorkspaceOpen] = useState(false)
  useEffect(() => {
    if (scopeKey !== initialScope) onClose()
  }, [scopeKey, initialScope, onClose])

  const preview = useQuery({
    queryKey: ['agentenv', 'reset-preview', env.id, initialScope],
    queryFn: ({ signal }) => api.previewReset(env.id, { signal }),
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchOnReconnect: false,
  })
  const workspaceSupported = supportsWorkspaceRevisions(api)
  const workspace = useQuery({
    ...workspaceRevisionsQueryOptions(api, env.id),
    enabled: workspaceSupported,
    refetchInterval: (query) => (query.state.data?.archive_status === 'archiving' ? 3000 : false),
  })
  const mutationKey = workspaceMutationKey(env.id)
  const writing = useIsMutating({ mutationKey }) > 0
  const reset = useMutation({
    mutationKey,
    mutationFn: (payload: ResetEnvironmentPayload) => api.resetEnvironment(env.id, payload),
    onSuccess: () => {
      void message.success(msg('环境 {{0}} 重置完成', env.name))
      onClose()
    },
    onSettled: (_, __, payload) => {
      if (payload.reset_ide) void queryClient.invalidateQueries({ queryKey: ['agentenv', 'ide', env.id] })
      void queryClient.invalidateQueries({ queryKey: ['agentenv', 'environments'] })
      void queryClient.invalidateQueries({ queryKey: ['agentenv', 'ai-environments', scope.cluster] })
      void queryClient.invalidateQueries({ queryKey: ['agentenv', 'environment-status'] })
    },
  })
  const data = preview.data
  const busy = reset.isPending
  const archiveStatus = workspace.data?.archive_status ?? env.archive_status
  const workspaceBlocked = Boolean(archiveStatus && ['archiving', 'archive_failed', 'archived'].includes(archiveStatus))
  const workspaceWarning = workspace.data?.warning
  const checkingWorkspace = workspaceSupported && env.workspace_layout === 'managed_v1' && (!workspace.isSuccess || workspace.isFetching)
  const ready =
    scopeKey === initialScope &&
    !busy &&
    !reset.isError &&
    !preview.isError &&
    !preview.isFetching &&
    Boolean(data) &&
    !workspaceBlocked &&
    !writing &&
    !checkingWorkspace
  const reload = () => {
    setChoices([])
    reset.reset()
    void preview.refetch()
  }
  const submit = () => {
    if (!data || !ready || !choices.length) return
    reset.mutate({
      preview_revision: data.revision,
      reset_git: choices.includes('git'),
      reset_ide: data.ide_available ? choices.includes('ide') : undefined,
      reset_middlewares: choices.includes('seeds'),
      reset_browser: choices.includes('browser'),
      reset_script: choices.includes('script'),
      reset_hooks: data.hooks.filter((hook) => choices.includes('hook:' + hook.alias)).map((hook) => hook.alias),
    })
  }
  return (
    <Modal
      open
      title={
        <span className="[overflow-wrap:anywhere]">
          {msg('重置环境：')}
          {env.name}
        </span>
      }
      width={620}
      okText={msg('执行重置')}
      cancelText={msg('取消')}
      okButtonProps={{ disabled: !ready || !choices.length, danger: true }}
      confirmLoading={busy}
      cancelButtonProps={{ disabled: busy }}
      closable={!busy}
      keyboard={!busy}
      onCancel={() => {
        if (!busy) onClose()
      }}
      onOk={submit}
    >
      <div className="grid min-w-0 grid-cols-1 gap-3 [overflow-wrap:anywhere]">
        <strong>
          {env.cluster} / {env.namespace} · {env.id}
        </strong>
        {(workspaceSupported && (workspace.data || workspace.isError)) || archiveStatus ? (
          <div className="grid gap-1.5 rounded-md border border-line-soft p-3">
            <div className="flex flex-wrap items-center gap-2">
              <strong>{msg('工作区归档')}</strong>
              <WorkspaceArchiveTag status={archiveStatus} />
              {workspace.data ? (
                <span className="text-xs text-ink-weak">
                  {workspace.data.enabled
                    ? msg('对象存储归档已启用，最多保留最近 {{0}} 个恢复点。', WORKSPACE_REVISION_RETENTION)
                    : msg('对象存储归档未启用。')}
                </span>
              ) : null}
            </div>
            {workspaceWarning ? <Alert type="warning" showIcon title={workspaceWarning} /> : null}
            {workspaceBlocked ? (
              <Alert
                type="warning"
                showIcon
                title={msg('当前工作区状态为「{{0}}」，需要先处理归档状态后才能重置。', workspaceArchiveStatusLabel(archiveStatus))}
              />
            ) : null}
            {workspace.data?.archive_status === 'archive_failed' ? (
              <Alert
                type="error"
                showIcon
                title={msg('归档失败，原工作区卷已保留')}
                description={
                  workspace.data.archive_hold_until
                    ? msg(
                        '请在 {{0}} 前完成急救下载（最长 2 小时急救窗口）；超过窗口后，共享池槽位可能被回收。',
                        formatDate(workspace.data.archive_hold_until, true),
                      )
                    : msg('后台会继续重试归档，请立即下载工作区备份。')
                }
              />
            ) : null}
            {!workspaceBlocked && workspace.data ? (
              <span className="text-xs text-ink-weak">{msg('重置会直接修改运行中的工作区，不会自动创建或恢复工作区恢复点。')}</span>
            ) : null}
            {workspace.isError ? (
              <Alert
                type="warning"
                showIcon
                title={msg('工作区状态读取失败')}
                description={workspaceActionError(workspace.error)}
                action={
                  <Button size="small" onClick={() => void workspace.refetch()}>
                    {msg('重试')}
                  </Button>
                }
              />
            ) : null}
            <div className="flex flex-wrap items-center gap-2">
              {workspaceSupported ? (
                <Button size="small" icon={<History size={13} />} onClick={() => setWorkspaceOpen(true)}>
                  {msg('工作区恢复点')}
                </Button>
              ) : null}
              {workspace.data?.export_available ? (
                <Button size="small" icon={<Download size={13} />} href={workspaceExportUrl(api, env.id)} download="workspace.tar.gz">
                  {archiveStatus === 'archive_failed' ? msg('急救下载') : msg('导出工作区')}
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}
        {preview.isFetching && <Spin aria-label={msg('读取重置范围')} />}
        {preview.isError || reset.isError ? (
          <Alert
            type="error"
            showIcon
            title={reset.isError ? msg('重置未确认完成，请重新核对环境') : msg('无法加载重置预览')}
            description={errorMessage(reset.error || preview.error)}
            action={
              <Button onClick={reload} disabled={preview.isFetching}>
                {msg('重新预览')}
              </Button>
            }
          />
        ) : data && !preview.isFetching ? (
          <>
            <Alert type="warning" showIcon title={msg('仅执行勾选的操作。数据可能无法恢复，请先备份。')} />
            <Checkbox.Group className="!grid min-w-0 grid-cols-1 gap-3" value={choices} onChange={setChoices} disabled={busy}>
              {data.repositories.length > 0 && (
                <section className="min-w-0">
                  <Checkbox value="git" disabled={busy || data.repositories.some((repo) => repo.unavailable)}>
                    {msg('重置 Git 工作区')}
                  </Checkbox>
                  <div className="mt-1 ml-6 grid grid-cols-1 gap-2">
                    <p className="m-0 text-ink-weak">{msg('以下仓库将丢失未提交的修改，并清除未跟踪且未被忽略的文件和目录。')}</p>
                    {data.repositories.map((repo) => (
                      <div key={repo.directory} className="grid grid-cols-1 gap-1">
                        <strong>{repo.directory === '.' ? '/workspace' : '/workspace/' + repo.directory}</strong>
                        <CodeBlock wrap="anywhere">
                          {repo.unavailable ? msg('无法核对改动，已禁用 Git 重置。') : repo.changes || msg('没有本地改动')}
                        </CodeBlock>
                      </div>
                    ))}
                  </div>
                </section>
              )}
              {data.seed_aliases.length > 0 && (
                <Checkbox value="seeds">
                  {msg('重跑独占中间件初始化，可能覆盖数据（')}
                  {data.seed_aliases.join(msg('、'))}
                  {msg('）')}
                </Checkbox>
              )}
              {data.browser_enabled && <Checkbox value="browser">{msg('清空浏览器状态，移除登录信息和本地数据')}</Checkbox>}
              {data.ide_available && (
                <section>
                  <Checkbox value="ide">{msg('重置 IDE 设置和扩展')}</Checkbox>
                  <div className="mt-1 ml-6 text-ink-weak">
                    {data.ide_active && msg('将先停止云端 IDE 并撤销 IDE 预览端口。')}
                    {msg('仅清除 VS Code 设置和扩展，保留代码和开发工具链。')}
                  </div>
                </section>
              )}
              {data.hooks.map((hook) => (
                <section key={hook.alias} className="min-w-0">
                  <Checkbox value={'hook:' + hook.alias}>
                    {hook.shared
                      ? msg('执行共享中间件钩子 · {{0}}（实例 {{1}}）', hook.alias, hook.instance_id)
                      : msg('执行独占中间件钩子 · {{0}}（实例 {{1}}）', hook.alias, hook.instance_id)}
                  </Checkbox>
                  <div className="mt-1 ml-6 grid grid-cols-1 gap-1">
                    {hook.shared && <div className="text-danger">{msg('可能影响使用同一实例的其他环境。')}</div>}
                    <CodeBlock wrap="anywhere">{hook.script}</CodeBlock>
                  </div>
                </section>
              ))}
              {data.reset_script && (
                <section className="min-w-0">
                  <Checkbox value="script">{msg('执行模板重置脚本')}</Checkbox>
                  <CodeBlock className="mt-1 ml-6" wrap="anywhere">
                    {data.reset_script}
                  </CodeBlock>
                </section>
              )}
            </Checkbox.Group>
            {!data.repositories.length &&
              !data.seed_aliases.length &&
              !data.browser_enabled &&
              !data.ide_available &&
              !data.hooks.length &&
              !data.reset_script && <div>{msg('此环境没有可重置的项目。')}</div>}
          </>
        ) : null}
      </div>
      {workspaceOpen ? (
        <WorkspaceVersionsModal
          open
          context={context}
          envId={env.id}
          name={env.name}
          running={env.status === 'running'}
          onClose={() => setWorkspaceOpen(false)}
          onChanged={() => {
            reload()
            void queryClient.invalidateQueries({ queryKey: ['agentenv', 'environment-status', env.id] })
          }}
          onRetryArchive={onRetryArchive}
        />
      ) : null}
    </Modal>
  )
}
