import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Modal, Space, Spin, Tooltip, Typography, message } from 'antd'
import { ArrowLeft, MessageSquare, RefreshCw, Sparkles, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { agentApi } from '@/api/agent'
import {
  deleteAIEnvironment,
  listAIEnvironments,
  renewAIEnvironment,
  retryAIEnvironment,
  stopAIEnvironment,
  type AIEnvironmentRecord,
} from '@/api/agent-environment'
import type { ResourceGroup } from '@/types/agent'
import { agentEnvGroupLink, linkedGroupUID } from '@/domain/agent-environment'
import {
  AI_ENVIRONMENT_PRESET_LABEL,
  AI_ENVIRONMENT_STATE_LABEL,
  AI_ENVIRONMENT_STATE_TONE,
  aiEnvironmentQueryKey,
} from '@/domain/agent-environment'
import { EmptyState, ErrorState, StatusBadge } from '@/shell/components/feedback.tsx'
import { Panel, ViewHeader } from '@/shell/components/primitives.tsx'
import { AIEnvironmentDialog, aiEnvironmentGroupUID } from '../components/AIEnvironmentDialog'
import { AIEnvironmentWorkbench } from '../components/AIEnvironmentWorkbench'
import { AgentEnvTable } from '../components/AgentEnvTable'
import type { AgentEnvContext } from '../domain/context'
import { errorMessage } from '../domain/helpers'

const EMPTY_GROUPS: ResourceGroup[] = []

function formatExpiry(value?: string): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}

function environmentTtlLabel(record: AIEnvironmentRecord): string {
  if (record.ttl_seconds === -1) return '有效期：不限制'
  return record.expires_at ? `有效期至 ${formatExpiry(record.expires_at)}` : '—'
}

/**
 * The standalone AI working environment page under 智能体环境. AI environments
 * are prepared per resource group (application) there; the resource group page
 * keeps its own members, sessions and authorizations.
 */
export function AIEnvironmentsView({
  context,
  search,
  onOpenGroup,
}: {
  context: AgentEnvContext
  search?: string
  onOpenGroup?: (link: { cluster: string; namespace: string; name: string }) => void
}) {
  const queryClient = useQueryClient()
  const [dialog, setDialog] = useState<{ groupUID?: string; lockGroup: boolean } | null>(null)
  const [workbench, setWorkbench] = useState<{ groupUID: string; environmentId?: string; sandbox: boolean } | null>(null)
  // A deep link from a resource group's own page names one group by location.
  // The page then reads that group from the server for the current account and
  // uses the answer's UID — never a UID carried in the URL, which nobody could
  // authorize against.
  const groupLink = agentEnvGroupLink(search || '', context.scope.cluster)

  const namespaces = context.scope.allNamespaces
    ? (context.scope.namespaces ?? [])
    : context.scope.namespace
      ? [context.scope.namespace]
      : []
  const cluster = context.scope.cluster
  const groupPages = useQueries({
    queries: groupLink
      ? []
      : namespaces.map((namespace) => ({
          queryKey: ['agentenv', 'ai-environments', 'groups', cluster, namespace],
          queryFn: () => agentApi.listResourceGroups(namespace, cluster),
          enabled: Boolean(cluster),
          retry: false,
        })),
  })
  const groupsQuery = {
    isLoading: groupPages.length > 0 && groupPages.every((page) => page.isLoading),
    isFetching: groupPages.some((page) => page.isFetching),
    isError: groupPages.some((page) => page.isError),
    refetch: () => Promise.all(groupPages.map((page) => page.refetch())),
  }
  // The single-group read a deep link needs. It uses the current account's own
  // credential through the same agent API the detail page uses, so the backend
  // re-checks that this account may read this group and its real UID comes from
  // the server. Nothing is listed across tenants: exactly one group is asked for
  // by location.
  const linkedGroupQuery = useQuery({
    queryKey: ['agent', 'ai-environments', 'linked-group', groupLink?.cluster, groupLink?.namespace, groupLink?.name],
    queryFn: ({ signal }: { signal?: AbortSignal }) =>
      agentApi.getResourceGroup(groupLink!.namespace, groupLink!.name, groupLink!.cluster, signal),
    enabled: Boolean(groupLink),
    retry: false,
  })
  const linkedGroup = linkedGroupQuery.data ?? null
  // The UID used for every AI call is the one the server answered for the linked
  // group, and only when that answer is the same group. A UID in the URL is
  // never read, so a link cannot name one group and act on another.
  const linkedUID = linkedGroupUID(groupLink, linkedGroup)
  const linkedGroupMismatch = Boolean(groupLink) && Boolean(linkedGroup) && !linkedUID
  const listedGroups = groupPages.flatMap((page) => page.data?.items ?? EMPTY_GROUPS)
  // The deep link owns the list when it named a group: exactly that group, or
  // nothing at all while it loads or after it was refused.
  const groups = useMemo(
    () => (groupLink ? (linkedGroup && linkedUID ? [linkedGroup] : EMPTY_GROUPS) : listedGroups),
    [groupLink, linkedGroup, linkedUID, listedGroups],
  )
  const creatableGroups = useMemo(() => groups.filter((group) => Boolean(aiEnvironmentGroupUID(group))), [groups])
  const environments = useQueries({
    queries: groups.map((group) => {
      const groupUID = aiEnvironmentGroupUID(group)
      return {
        queryKey: aiEnvironmentQueryKey(groupUID),
        queryFn: ({ signal }: { signal?: AbortSignal }) => listAIEnvironments(groupUID, signal).then((items) => items[0] ?? null),
        enabled: Boolean(groupUID),
        refetchInterval: (query: { state: { data?: AIEnvironmentRecord | null } }) =>
          query.state.data?.state === 'preparing' ? 3000 : false,
      }
    }),
  })
  const rows = useMemo(
    () =>
      groups.map((group, index) => {
        const query = environments[index]
        return {
          key: group.metadata.uid || `${group.metadata.namespace}/${group.metadata.name}`,
          group,
          groupUID: aiEnvironmentGroupUID(group),
          record: query?.data ?? null,
          loading: query?.isLoading ?? false,
          fetching: query?.isFetching ?? false,
          error: query?.error ?? null,
          refetch: () => void query?.refetch(),
        }
      }),
    [environments, groups],
  )
  const environmentsFetching = environments.some((query) => query.isFetching)

  const refresh = () => {
    if (groupLink) void linkedGroupQuery.refetch()
    else void groupsQuery.refetch()
    void queryClient.invalidateQueries({ queryKey: ['agent', 'ai-environment'] })
  }

  if (!cluster) return <Alert type="warning" showIcon title="请先选择集群" description="选择集群后可查看并准备 AI 工作环境。" />

  // A deep link from a resource group's own page reads exactly that group. If
  // the server refuses it — the account may not read this group, the group is
  // gone, or its namespace belongs to another tenant — the page says so and
  // offers the way back to the group, instead of falling back to a scope-wide
  // list that would silently show other groups.
  if (groupLink && (linkedGroupQuery.isError || linkedGroupMismatch)) {
    // A mismatched answer means the server did not return the group the link
    // named. Acting on it would be acting on a group the operator did not open,
    // so the page refuses instead of using whatever UID came back.
    return (
      <section className="grid min-w-0 grid-cols-1 gap-3" data-testid="agentenv-ai-environments-view">
        <ViewHeader title="AI 工作环境" description="为资源组（应用）准备 AI 工作环境。" />
        <ErrorState
          title="无法打开该应用的 AI 工作环境"
          description={
            linkedGroupMismatch
              ? `服务端返回的资源组与链接中的 ${groupLink.namespace}/${groupLink.name} 不一致，已停止，避免操作到其他应用。请返回该应用重试。`
              : `${errorMessage(linkedGroupQuery.error)}\n请确认你在 ${groupLink.cluster} / ${groupLink.namespace} 下可以查看应用 ${groupLink.name}，再返回该应用重试。`
          }
          onRetry={linkedGroupMismatch ? undefined : () => void linkedGroupQuery.refetch()}
        />
        {onOpenGroup ? (
          <div className="flex">
            <Button icon={<ArrowLeft size={14} />} onClick={() => onOpenGroup(groupLink)}>
              返回应用详情
            </Button>
          </div>
        ) : null}
      </section>
    )
  }

  return (
    <section className="grid min-w-0 grid-cols-1 gap-3" data-testid="agentenv-ai-environments-view">
      <ViewHeader
        title={groupLink && linkedGroup ? `AI 工作环境 · ${linkedGroup.spec.displayName || linkedGroup.metadata.name}` : 'AI 工作环境'}
        description={
          groupLink
            ? '这个应用的 AI 工作环境。你只需要选择 AI 能做什么以及用多久，其余由平台准备。'
            : '为资源组（应用）准备 AI 工作环境。你只需要选择 AI 能做什么以及用多久，其余由平台准备。'
        }
        actions={
          <div className="flex flex-wrap items-center justify-end gap-2">
            {groupLink && onOpenGroup ? (
              <Button icon={<ArrowLeft size={14} />} onClick={() => onOpenGroup(groupLink)}>
                返回应用详情
              </Button>
            ) : null}
            <Button
              icon={<RefreshCw size={14} />}
              loading={groupsQuery.isFetching || linkedGroupQuery.isFetching || environmentsFetching}
              onClick={refresh}
            >
              刷新
            </Button>
            <Button
              type="primary"
              icon={<Sparkles size={14} />}
              disabled={!creatableGroups.length}
              onClick={() => setDialog({ lockGroup: false })}
            >
              新建 AI 工作环境
            </Button>
          </div>
        }
      />
      <Alert
        type="info"
        showIcon
        title="AI 工作环境与资源 MCP 会话分工"
        description="本页负责准备和人工管理 AI 工作环境，不作为资源 MCP 授权来源；旧版 AI 工作环境不会自动升级或携带旧令牌授权。控制台助手与个人授权由平台 MCP（/mcp/platform）管理；需要 AI 访问资源时，请到智能体申请中心「会话管理」创建资源会话并通过 /mcp 接入。"
        data-test="ai-environment-division-notice"
      />
      {groupPages.map((page, index) =>
        page.error ? (
          <Alert
            type="error"
            key={namespaces[index]}
            title={`空间 ${namespaces[index]} 读取失败`}
            description={errorMessage(page.error)}
            action={
              <Button loading={page.isFetching} onClick={() => void page.refetch()}>
                重试此空间
              </Button>
            }
          />
        ) : null,
      )}
      <Panel>
        {groupsQuery.isLoading || (groupLink && linkedGroupQuery.isLoading) ? (
          <div className="flex items-center gap-2 px-4 py-10 text-ink-weak">
            <Spin size="small" /> 正在读取资源组与 AI 工作环境…
          </div>
        ) : !groupsQuery.isError && !groups.length ? (
          <div className="px-4 py-6">
            <EmptyState
              text={namespaces.length ? '当前范围还没有资源组' : '请先选择空间'}
              hint={
                namespaces.length
                  ? '请先在智能体申请中心创建资源组并添加成员，再回到这里为它准备 AI 工作环境。'
                  : 'AI 工作环境按资源组准备；选择空间或“全部空间”后，这里会列出可用的资源组。'
              }
            />
          </div>
        ) : (
          <AgentEnvTable
            rowKey="key"
            size="small"
            dataSource={rows}
            pagination={false}
            scroll={{ x: 1120 }}
            columns={[
              {
                title: '资源组（应用）',
                key: 'group',
                width: 210,
                fixed: 'left',
                render: (_value, row) => (
                  <div>
                    <Typography.Text strong>{row.group.spec.displayName || row.group.metadata.name}</Typography.Text>
                    {row.group.spec.displayName ? <div className="text-xs text-ink-weak">{row.group.metadata.name}</div> : null}
                  </div>
                ),
              },
              {
                title: '集群 / 命名空间',
                key: 'location',
                width: 210,
                render: (_value, row) => (
                  <span>
                    <Typography.Text code>{row.group.spec.cluster || cluster}</Typography.Text>
                    <span className="text-ink-weak"> / {row.group.metadata.namespace || '—'}</span>
                  </span>
                ),
              },
              {
                title: 'AI 工作环境',
                key: 'state',
                width: 240,
                render: (_value, row) => <AIEnvironmentStatusCell row={row} />,
              },
              {
                title: '配置',
                key: 'config',
                width: 230,
                render: (_value, row) => <AIEnvironmentConfigCell record={row.record} />,
              },
              {
                title: '操作',
                key: 'actions',
                width: 360,
                fixed: 'right',
                render: (_value, row) => (
                  <AIEnvironmentRowActions
                    row={row}
                    onEdit={(groupUID) => setDialog({ groupUID, lockGroup: true })}
                    onWorkbench={(groupUID) =>
                      setWorkbench({
                        groupUID,
                        environmentId: row.record?.environment_id,
                        sandbox: row.record?.preset === 'sandbox' && !context.restricted,
                      })
                    }
                  />
                ),
              },
            ]}
          />
        )}
      </Panel>
      {dialog ? (
        <AIEnvironmentDialog
          open
          context={context}
          groups={creatableGroups}
          initialGroupUID={dialog.groupUID}
          lockGroup={dialog.lockGroup}
          onClose={() => setDialog(null)}
          onCreated={(groupUID) => {
            void queryClient.invalidateQueries({ queryKey: aiEnvironmentQueryKey(groupUID) })
            void groupsQuery.refetch()
          }}
        />
      ) : null}
      {workbench ? (
        <AIEnvironmentWorkbench
          context={context}
          groupUID={workbench.groupUID}
          environmentId={workbench.environmentId}
          sandbox={workbench.sandbox}
          open
          onClose={() => setWorkbench(null)}
        />
      ) : null}
    </section>
  )
}

interface EnvironmentRow {
  key: string
  group: ResourceGroup
  groupUID: string
  record: AIEnvironmentRecord | null
  loading: boolean
  fetching: boolean
  error: unknown
  refetch: () => void
}

function AIEnvironmentStatusCell({ row }: { row: EnvironmentRow }) {
  if (row.loading && !row.record) {
    return (
      <div className="flex items-center gap-2 text-ink-weak">
        <Spin size="small" /> 正在读取…
      </div>
    )
  }
  if (row.error) {
    return (
      <div className="flex flex-col items-start gap-1">
        <StatusBadge tone="warning">读取失败</StatusBadge>
        <span className="text-xs text-ink-weak">{errorMessage(row.error)}</span>
        <Button size="small" onClick={row.refetch} loading={row.fetching}>
          重试
        </Button>
      </div>
    )
  }
  const current = row.record
  if (!current) return <StatusBadge tone="neutral">未创建</StatusBadge>
  const state = current.state
  return (
    <div className="flex flex-col items-start gap-1.5">
      <StatusBadge tone={AI_ENVIRONMENT_STATE_TONE[state]}>{AI_ENVIRONMENT_STATE_LABEL[state] || state}</StatusBadge>
      {state === 'preparing' ? <span className="text-xs text-ink-weak">平台正在授权 AI 并准备试用副本，通常需要一两分钟。</span> : null}
      {(state === 'failed' || state === 'cleanup_pending') && current.failure_reason ? (
        <span className="text-xs text-danger">{current.failure_reason}</span>
      ) : null}
      {state === 'stopped' ? <span className="text-xs text-ink-weak">已停用，重新创建后会获得新的授权。</span> : null}
    </div>
  )
}

function AIEnvironmentConfigCell({ record }: { record: AIEnvironmentRecord | null }) {
  if (!record) return <Typography.Text type="secondary">—</Typography.Text>
  return (
    <div className="flex flex-col gap-1">
      <Typography.Text strong>{AI_ENVIRONMENT_PRESET_LABEL[record.preset] || record.preset}</Typography.Text>
      <span className="text-xs text-ink-weak">{environmentTtlLabel(record)}</span>
      {record.owner_user ? <span className="text-xs text-ink-weak">授权人：{record.owner_user}</span> : null}
    </div>
  )
}

function AIEnvironmentRowActions({
  row,
  onEdit,
  onWorkbench,
}: {
  row: EnvironmentRow
  onEdit: (groupUID: string) => void
  onWorkbench: (groupUID: string) => void
}) {
  const queryClient = useQueryClient()
  const invalidate = () => queryClient.invalidateQueries({ queryKey: aiEnvironmentQueryKey(row.groupUID) })
  const stop = useMutation({
    mutationFn: () => stopAIEnvironment(row.groupUID),
    onSuccess: () => {
      void invalidate()
      void message.success('已停用 AI 工作环境')
    },
    onError: (error) => {
      void invalidate()
      void message.error(errorMessage(error))
    },
  })
  const retry = useMutation({
    mutationFn: () => retryAIEnvironment(row.groupUID),
    onSuccess: () => {
      void invalidate()
      void message.success('正在重试准备 AI 工作环境')
    },
    onError: (error) => void message.error(errorMessage(error)),
  })
  const renew = useMutation({
    mutationFn: () => renewAIEnvironment(row.groupUID, row.record?.ttl_seconds || 7200),
    onSuccess: () => {
      void invalidate()
      void message.success('正在续期 AI 工作环境')
    },
    onError: (error) => void message.error(errorMessage(error)),
  })
  const remove = useMutation({
    mutationFn: () => deleteAIEnvironment(row.groupUID),
    onSuccess: () => {
      void invalidate()
      void message.success('已移除 AI 工作环境')
    },
    onError: (error) => {
      void invalidate()
      void message.error(errorMessage(error))
    },
  })

  if (!row.groupUID) {
    return (
      <Tooltip title="资源组控制器还没有观测到这个资源组，等待其就绪后再准备 AI 工作环境。">
        <span>
          <Button size="small" disabled>
            等待资源组就绪
          </Button>
        </span>
      </Tooltip>
    )
  }
  if (row.loading && !row.record) return <Spin size="small" />
  if (row.error) {
    return (
      <Button size="small" loading={row.fetching} onClick={row.refetch}>
        重新读取
      </Button>
    )
  }
  const current = row.record
  if (!current) {
    return (
      <Button type="primary" size="small" icon={<Sparkles size={13} />} onClick={() => onEdit(row.groupUID)}>
        为 AI 准备工作环境
      </Button>
    )
  }
  const busy = stop.isPending || retry.isPending || renew.isPending || remove.isPending
  return (
    <Space size={0} wrap>
      {current.state === 'ready' ? (
        <Button type="primary" size="small" icon={<MessageSquare size={13} />} onClick={() => onWorkbench(row.groupUID)}>
          打开 AI 工作台
        </Button>
      ) : null}
      {current.state === 'failed' ? (
        <Button size="small" loading={retry.isPending} disabled={busy} onClick={() => retry.mutate()}>
          重试
        </Button>
      ) : null}
      {current.state !== 'preparing' && current.state !== 'cleanup_pending' ? (
        <Button size="small" icon={<Sparkles size={13} />} onClick={() => onEdit(row.groupUID)}>
          重新创建
        </Button>
      ) : null}
      {current.state === 'ready' ? (
        <Button
          size="small"
          loading={renew.isPending}
          disabled={busy}
          onClick={() => {
            Modal.confirm({
              title: '续期 AI 工作环境',
              content: '续期会重新准备运行环境并更换授权，进行中的任务会中断，请稍后重新发起。',
              okText: '续期',
              cancelText: '取消',
              onOk: () => renew.mutateAsync(),
            })
          }}
        >
          续期
        </Button>
      ) : null}
      {current.state === 'ready' || current.state === 'cleanup_pending' ? (
        <Button
          size="small"
          loading={stop.isPending}
          disabled={busy}
          onClick={() =>
            Modal.confirm({
              title: '停用 AI 工作环境？',
              content: `${current.group_name} · 撤销会话 ${current.session_name || '已撤销'}，回收环境 ${current.environment_id || '未创建'}。进行中的任务将中断，业务应用保留。`,
              okText: '确认停用',
              cancelText: '取消',
              okButtonProps: { danger: true },
              onOk: () => stop.mutateAsync(),
            })
          }
        >
          {current.state === 'cleanup_pending' ? '重试清理' : '停用'}
        </Button>
      ) : null}
      <Button
        danger
        size="small"
        icon={<Trash2 size={13} />}
        loading={remove.isPending}
        disabled={busy || current.state === 'preparing'}
        onClick={() => {
          Modal.confirm({
            title: '移除 AI 工作环境',
            content: '移除后将停用 AI 对这个应用的访问，并回收运行环境。',
            okText: '移除',
            okButtonProps: { danger: true },
            cancelText: '取消',
            onOk: () => remove.mutateAsync(),
          })
        }}
      >
        移除
      </Button>
    </Space>
  )
}
