import { useMessage } from '@/shell/i18n/messages'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Checkbox, Modal, Spin, message } from 'antd'
import { useEffect, useState } from 'react'
import { CodeBlock } from '@/shell/components/primitives.tsx'
import type { AgentEnvContext } from '../domain/context'
import { errorMessage } from '../domain/helpers'
import type { EnvironmentInstance, ResetEnvironmentPayload } from '../domain/types'

interface Props {
  context: AgentEnvContext
  env: EnvironmentInstance
  onClose: () => void
}

export function EnvironmentResetDialog({ context, env, onClose }: Props) {
  const msg = useMessage()

  const { api, scope } = context
  const queryClient = useQueryClient()
  const scopeKey = JSON.stringify([scope.cluster, scope.tenant, scope.project, scope.namespace, scope.allNamespaces])
  const [initialScope] = useState(scopeKey)
  const [choices, setChoices] = useState<string[]>([])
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
  const reset = useMutation({
    mutationFn: (payload: ResetEnvironmentPayload) => api.resetEnvironment(env.id, payload),
    onSuccess: () => {
      void message.success(msg('环境 {{0}} 重置完成', env.name))
      onClose()
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['agentenv', 'environments'] })
      void queryClient.invalidateQueries({ queryKey: ['agentenv', 'ai-environments', scope.cluster] })
      void queryClient.invalidateQueries({ queryKey: ['agentenv', 'environment-status'] })
    },
  })
  const data = preview.data
  const busy = reset.isPending
  const ready = scopeKey === initialScope && !busy && !reset.isError && !preview.isError && !preview.isFetching && Boolean(data)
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
              !data.hooks.length &&
              !data.reset_script && <div>{msg('此环境没有可重置的项目。')}</div>}
          </>
        ) : null}
      </div>
    </Modal>
  )
}
