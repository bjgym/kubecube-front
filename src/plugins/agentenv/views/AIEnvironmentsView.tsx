import { useMessage } from '@/shell/i18n/messages'
import { queryOptions, useMutation, useQueries, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Modal, Space, Typography, message } from 'antd'
import { MessageSquare, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { useState } from 'react'
import {
  deleteAIEnvironment,
  listAIEnvironments,
  renewAIEnvironment,
  retryAIEnvironment,
  stopAIEnvironment,
  type AIEnvironmentRecord,
} from '@/api/agent-environment'
import {
  AI_ENVIRONMENT_STATE_LABEL,
  AI_ENVIRONMENT_STATE_TONE,
  UNLIMITED_TTL_SECONDS,
  aiEnvironmentQueryKey,
} from '@/domain/agent-environment'
import { EmptyState, LoadingState, StatusBadge } from '@/shell/components/feedback.tsx'
import { Panel, ViewHeader } from '@/shell/components/primitives.tsx'
import { formatDate } from '@/utils/format'
import { AIEnvironmentDialog } from '../components/AIEnvironmentDialog'
import { AIEnvironmentWorkbench } from '../components/AIEnvironmentWorkbench'
import { AgentEnvTable } from '../components/AgentEnvTable'
import type { AgentEnvContext } from '../domain/context'
import { errorMessage } from '../domain/helpers'

export function AIEnvironmentsView({ context }: { context: AgentEnvContext }) {
  const msg = useMessage()

  const { cluster, namespace, namespaces, allNamespaces, tenant, project } = context.scope
  if (!cluster)
    return <Alert type="warning" showIcon title={msg('请先选择集群')} description={msg('选择集群后可查看并创建 AI 工作环境。')} />
  const targets = allNamespaces ? (namespaces ?? []) : namespace ? [namespace] : []
  // A scope switch must also close any dialog or workbench for the old workspace.
  return <EnvironmentList key={[tenant, project, cluster, ...targets].join('/')} context={context} namespaces={targets} />
}

function EnvironmentList({ context, namespaces }: { context: AgentEnvContext; namespaces: string[] }) {
  const msg = useMessage()

  const { cluster } = context.scope
  const [creating, setCreating] = useState(false)
  const [workbenchId, setWorkbenchId] = useState('')
  const pages = useQueries({
    queries: namespaces.map((namespace) =>
      queryOptions({
        queryKey: aiEnvironmentQueryKey(cluster, namespace),
        queryFn: ({ signal }) => listAIEnvironments({ cluster, namespace }, signal),
        retry: false,
        staleTime: 0,
        refetchInterval: ({ state }) => (state.data?.some((item) => item.state === 'preparing') ? 3000 : false),
      }),
    ),
  })
  const rows = pages.flatMap((page) => page.data ?? [])
  const workbench = rows.find((item) => item.id === workbenchId && item.state === 'ready')
  const restricted = Boolean(context.restricted)
  const canCreate = !restricted && namespaces.length > 0

  return (
    <section className="grid min-w-0 grid-cols-1 gap-3" data-testid="agentenv-ai-environments-view">
      <ViewHeader
        title={msg('AI 工作环境')}
        description={msg('在当前工作空间创建独立的 AI 工作环境，打开 AI 工作台即可运行任务。')}
        actions={
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button
              icon={<RefreshCw size={14} />}
              disabled={!namespaces.length}
              loading={pages.some((page) => page.isFetching)}
              onClick={() => pages.forEach((page) => void page.refetch())}
            >
              {msg('刷新')}
            </Button>
            <Button type="primary" icon={<Plus size={14} />} disabled={!canCreate} onClick={() => setCreating(true)}>
              {msg('新建 AI 工作环境')}
            </Button>
          </div>
        }
      />
      {restricted ? (
        <Alert
          type="warning"
          showIcon
          title={msg('受限工作空间不支持创建、重新启动或续期 AI 工作环境')}
          description={msg('请切换到集群粒度的工作空间。')}
        />
      ) : null}
      {pages.map((page, index) =>
        page.error ? (
          <Alert
            type="error"
            key={namespaces[index]}
            title={msg('空间 {{0}} 读取失败', namespaces[index])}
            description={errorMessage(page.error)}
            action={
              <Button loading={page.isFetching} onClick={() => void page.refetch()}>
                {msg('重试此空间')}
              </Button>
            }
          />
        ) : null,
      )}
      {rows.length ? (
        <Panel>
          <AgentEnvTable<AIEnvironmentRecord>
            rowKey="id"
            size="small"
            dataSource={rows}
            pagination={false}
            scroll={{ x: 1260 }}
            columns={[
              {
                title: msg('环境名称'),
                key: 'name',
                width: 200,
                fixed: 'left',
                render: (_value, row) => (
                  <div>
                    <Typography.Text strong>{row.name}</Typography.Text>
                    <div className="truncate text-xs text-ink-weak" title={row.template_name || row.id}>
                      {row.template_name || row.id}
                    </div>
                  </div>
                ),
              },
              { title: msg('命名空间'), dataIndex: 'namespace', width: 140 },
              {
                title: msg('状态'),
                key: 'state',
                width: 150,
                render: (_value, row) => (
                  <div className="flex flex-col items-start gap-1">
                    <StatusBadge tone={AI_ENVIRONMENT_STATE_TONE[row.state]}>
                      {AI_ENVIRONMENT_STATE_LABEL[row.state] || row.state}
                    </StatusBadge>
                    {row.failure_reason ? <span className="text-xs text-danger">{row.failure_reason}</span> : null}
                  </div>
                ),
              },
              { title: msg('运行模型'), dataIndex: 'llm_model', width: 180, render: (value) => value || '—' },
              { title: msg('所有者'), dataIndex: 'owner_user', width: 120 },
              {
                title: msg('到期时间'),
                key: 'expires',
                width: 150,
                render: (_value, row) => (row.ttl_seconds === UNLIMITED_TTL_SECONDS ? msg('不限制') : formatDate(row.expires_at)),
              },
              {
                title: msg('操作'),
                key: 'actions',
                width: 320,
                fixed: 'right',
                render: (_value, row) => <EnvironmentActions row={row} restricted={restricted} onOpen={() => setWorkbenchId(row.id)} />,
              },
            ]}
          />
        </Panel>
      ) : pages.some((page) => page.isLoading) ? (
        <LoadingState text={msg('正在读取 AI 工作环境…')} minHeight={180} />
      ) : !pages.some((page) => page.isError) ? (
        <EmptyState text={namespaces.length ? msg('当前范围暂无 AI 工作环境') : msg('请先选择命名空间')} minHeight={180} />
      ) : null}
      {creating && canCreate ? <AIEnvironmentDialog cluster={cluster} namespaces={namespaces} onClose={() => setCreating(false)} /> : null}
      {workbench ? (
        <AIEnvironmentWorkbench
          key={workbench.environment_id || workbench.id}
          context={context}
          record={workbench}
          onClose={() => setWorkbenchId('')}
        />
      ) : null}
    </section>
  )
}

function EnvironmentActions({ row, restricted, onOpen }: { row: AIEnvironmentRecord; restricted: boolean; onOpen: () => void }) {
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
    onSettled: () => queryClient.invalidateQueries({ queryKey: aiEnvironmentQueryKey(row.cluster, row.namespace) }),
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
