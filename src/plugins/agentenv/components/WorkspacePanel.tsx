import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Modal, Space, Table, message } from 'antd'
import { Download, RefreshCw, Save } from 'lucide-react'
import { useState } from 'react'
import { EmptyState, ErrorState, LoadingState, StatusBadge } from '@/shell/components/feedback.tsx'
import { Panel, PanelBody, PanelToolbar, SectionTitle } from '@/shell/components/primitives.tsx'
import { useMessage } from '@/shell/i18n/messages'
import { formatBytes, formatDate } from '@/utils/format'
import type { AgentEnvContext } from '../domain/context'
import type { WorkspaceRevision } from '../domain/types'
import {
  supportsWorkspaceRevisions,
  WORKSPACE_REVISION_RETENTION,
  workspaceActionError,
  workspaceArchiveStatusLabel,
  workspaceArchiveStatusTone,
  workspaceExportUrl,
  workspaceMutationBlockedReason,
  workspaceMutationKey,
  workspaceRevisionsQueryOptions,
  workspaceTriggerLabel,
} from '../domain/workspace'

export function WorkspaceArchiveTag({ status }: { status?: string }) {
  if (!status) return null
  return (
    <span title={status}>
      <StatusBadge tone={workspaceArchiveStatusTone(status)}>{workspaceArchiveStatusLabel(status)}</StatusBadge>
    </span>
  )
}

export function WorkspaceReleaseNotice({ context, envId }: { context: AgentEnvContext; envId: string }) {
  const msg = useMessage()
  const { api } = context
  const query = useQuery(workspaceRevisionsQueryOptions(api, envId))
  if (query.isFetching) return <span>{msg('正在读取工作区归档状态…')}</span>
  if (!query.isSuccess) return <Alert type="warning" showIcon title={msg('无法确认归档状态，请先备份工作区文件。')} />
  const { enabled, warning, export_available, archive_status } = query.data
  return (
    <div className="grid gap-2">
      {warning ? <Alert type="warning" showIcon title={warning} /> : null}
      {enabled ? <span>{msg('释放前会先归档工作区。归档失败时将保留原工作区卷，请及时下载或重试。')}</span> : null}
      {export_available ? (
        <Button size="small" icon={<Download size={13} />} href={workspaceExportUrl(api, envId)} download="workspace.tar.gz">
          {archive_status === 'archive_failed' ? msg('急救下载') : msg('导出工作区')}
        </Button>
      ) : null}
    </div>
  )
}

interface Props {
  context: AgentEnvContext
  envId: string
  name?: string
  active?: boolean
  running?: boolean
  onChanged?: () => void
  /** Return false when the caller already handled the outcome without refreshing this panel. */
  onRetryArchive?: () => Promise<boolean | void> | boolean | void
}

export function WorkspacePanel(props: Props) {
  if (props.active === false) return null
  return <WorkspacePanelContent key={props.envId} {...props} />
}

function WorkspacePanelContent({ context, envId, name, running = true, onChanged, onRetryArchive }: Props) {
  const msg = useMessage()
  const queryClient = useQueryClient()
  const { api } = context
  const [confirmation, setConfirmation] = useState<WorkspaceRevision | 'retry'>()
  const [actionError, setActionError] = useState<string>()
  const [retryPending, setRetryPending] = useState(false)
  const supported = supportsWorkspaceRevisions(api)
  const query = useQuery({
    ...workspaceRevisionsQueryOptions(api, envId),
    enabled: Boolean(envId) && supported,
    refetchInterval: ({ state }) => (state.data?.archive_status === 'archiving' ? 3000 : false),
  })

  const mutationKey = workspaceMutationKey(envId)
  const writing = useIsMutating({ mutationKey }) > 0
  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: workspaceRevisionsQueryOptions(api, envId).queryKey })
    onChanged?.()
  }
  const showError = (error: unknown) => {
    const detail = workspaceActionError(error)
    setActionError(detail)
    void message.error(detail)
  }
  const create = useMutation({
    mutationKey,
    mutationFn: () => api.createWorkspaceRevision(envId),
    onMutate: () => setActionError(undefined),
    onSuccess: (revision) => {
      void message.success(msg('已创建恢复点 {{0}}', revision.revision_id))
    },
    onError: showError,
    onSettled: refresh,
  })
  const restore = useMutation({
    mutationKey,
    mutationFn: (revisionId: string) => api.restoreWorkspace(envId, revisionId),
    onMutate: () => setActionError(undefined),
    onSuccess: (result, revisionId) => {
      void message.success(msg('恢复点 {{0}} 已恢复，前置保护点：{{1}}', revisionId, result.backup?.revision_id || '—'))
    },
    onError: showError,
    onSettled: () => {
      // Even a failed transfer can stop the IDE and rotate the backup list.
      void queryClient.invalidateQueries({ queryKey: ['agentenv', 'ide', envId] })
      return refresh()
    },
  })

  const data = query.data
  const items = data?.items ?? []
  const blockedReason = workspaceMutationBlockedReason(data, running)
  const busy = !supported || !envId || !query.isSuccess || query.isFetching || writing || retryPending
  const cannotWrite = busy || Boolean(blockedReason)
  const cannotRestore = cannotWrite || typeof api.restoreWorkspace !== 'function'
  const exportAvailable = Boolean(data?.export_available)
  const exportUrl = workspaceExportUrl(api, envId)
  const archiveFailed = data?.archive_status === 'archive_failed'
  const revision = confirmation && confirmation !== 'retry' ? confirmation : undefined

  const retryArchive = async () => {
    if (!onRetryArchive) return
    setActionError(undefined)
    setRetryPending(true)
    try {
      const shouldRefresh = await onRetryArchive()
      if (shouldRefresh === false) return
      await refresh()
    } catch (error) {
      showError(error)
      await refresh()
    } finally {
      setRetryPending(false)
    }
  }

  return (
    <>
      {revision && (
        <Modal
          open
          title={msg('原地恢复工作区到 {{0}}？', revision.revision_id)}
          okText={msg('确认原地恢复')}
          cancelText={msg('取消')}
          okButtonProps={{ danger: true, disabled: cannotRestore || !items.some((item) => item.revision_id === revision.revision_id) }}
          onCancel={() => setConfirmation(undefined)}
          onOk={() => {
            setConfirmation(undefined)
            restore.mutate(revision.revision_id)
          }}
        >
          <div className="grid gap-2 [overflow-wrap:anywhere]">
            <span>
              {name ? `${name} · ` : ''}
              {revision.revision_id} · {workspaceTriggerLabel(revision.trigger_kind)} · {formatDate(revision.created_at, true)}
            </span>
            <span>
              {msg(
                '恢复后将覆盖当前工作区文件、未提交改动和 VSCode 配置/扩展。恢复前会自动创建前置保护点并停止云端 IDE；运行中的任务或归档会阻止恢复。',
              )}
            </span>
          </div>
        </Modal>
      )}
      {confirmation === 'retry' && (
        <Modal
          open
          title={msg('重试归档并释放环境 {{0}}？', name || envId)}
          okText={msg('重试')}
          cancelText={msg('取消')}
          okButtonProps={{ danger: true, disabled: busy || !archiveFailed || !onRetryArchive }}
          onCancel={() => setConfirmation(undefined)}
          onOk={() => {
            setConfirmation(undefined)
            void retryArchive()
          }}
        >
          {msg('将再次尝试归档保留的工作区；校验通过后会继续释放环境资源。若归档仍失败，将保留原工作区卷。')}
        </Modal>
      )}
      <Panel data-testid="agentenv-workspace-panel">
        <PanelToolbar
          start={
            <div className="flex flex-wrap items-center gap-2.5">
              <SectionTitle>{msg('工作区版本')}</SectionTitle>
              {data ? <WorkspaceArchiveTag status={data.archive_status} /> : null}
            </div>
          }
          end={
            <Space size={6} wrap>
              <Button
                size="small"
                icon={<RefreshCw size={14} />}
                loading={query.isFetching}
                disabled={!supported || !envId}
                onClick={() => void query.refetch()}
              >
                {msg('刷新')}
              </Button>
              <Button
                size="small"
                icon={<Download size={14} />}
                href={exportAvailable ? exportUrl : undefined}
                download={exportAvailable ? 'workspace.tar.gz' : undefined}
                disabled={!exportAvailable}
                title={!exportAvailable && data ? msg('当前状态不可导出工作区。') : undefined}
              >
                {msg('导出工作区')}
              </Button>
              <Button
                type="primary"
                size="small"
                icon={<Save size={14} />}
                loading={create.isPending}
                disabled={cannotWrite || typeof api.createWorkspaceRevision !== 'function'}
                title={blockedReason || undefined}
                onClick={() => create.mutate()}
              >
                {msg('创建恢复点')}
              </Button>
            </Space>
          }
        />
        <PanelBody className="grid gap-3">
          {query.isLoading ? <LoadingState minHeight={120} /> : null}
          {query.isError && !data ? (
            <ErrorState
              title={msg('工作区恢复点读取失败')}
              description={workspaceActionError(query.error)}
              onRetry={() => void query.refetch()}
              minHeight={120}
            />
          ) : null}
          {query.isError && data ? (
            <Alert
              type="warning"
              showIcon
              title={msg('工作区恢复点读取失败')}
              description={workspaceActionError(query.error)}
              action={
                <Button size="small" onClick={() => void query.refetch()}>
                  {msg('重试')}
                </Button>
              }
            />
          ) : null}
          {actionError ? <Alert type="error" showIcon title={msg('工作区操作失败')} description={actionError} /> : null}
          {data ? (
            <>
              <div className="flex flex-wrap items-center gap-2 text-xs text-ink-weak">
                <span>{msg('归档状态')}</span>
                <WorkspaceArchiveTag status={data.archive_status} />
                <span>
                  {data.enabled
                    ? msg('对象存储归档已启用，最多保留最近 {{0}} 个恢复点。', WORKSPACE_REVISION_RETENTION)
                    : msg('对象存储归档未启用。')}
                </span>
              </div>
              {data.warning ? <Alert type="warning" showIcon title={data.warning} /> : null}
              {archiveFailed ? (
                <Alert
                  type="error"
                  showIcon
                  title={msg('归档失败，原工作区卷已保留')}
                  description={
                    data.archive_hold_until
                      ? msg(
                          '请在 {{0}} 前完成急救下载（最长 2 小时急救窗口）；超过窗口后，共享池槽位可能被回收。',
                          formatDate(data.archive_hold_until, true),
                        )
                      : msg('后台会继续重试归档，请立即下载工作区备份。')
                  }
                  action={
                    <Space size={4} wrap>
                      {exportAvailable ? (
                        <Button size="small" danger icon={<Download size={13} />} href={exportUrl} download="workspace.tar.gz">
                          {msg('急救下载')}
                        </Button>
                      ) : null}
                      {onRetryArchive ? (
                        <Button size="small" loading={retryPending} disabled={busy} onClick={() => setConfirmation('retry')}>
                          {msg('重试')}
                        </Button>
                      ) : null}
                    </Space>
                  }
                />
              ) : null}
              {data.archive_status === 'archived' ? <Alert type="info" showIcon title={msg('工作区已归档，恢复点仅供查看。')} /> : null}
              {!items.length && !query.isError ? <EmptyState text={msg('暂无恢复点')} minHeight={120} /> : null}
              {items.length ? (
                <Table<WorkspaceRevision>
                  size="small"
                  rowKey="revision_id"
                  pagination={false}
                  dataSource={items}
                  scroll={{ x: 620 }}
                  columns={[
                    {
                      title: msg('恢复点'),
                      dataIndex: 'revision_id',
                      width: 210,
                      render: (value: string) => <span className="font-mono text-xs break-all">{value}</span>,
                    },
                    {
                      title: msg('类型'),
                      dataIndex: 'trigger_kind',
                      width: 130,
                      render: (value: string) => workspaceTriggerLabel(value),
                    },
                    {
                      title: msg('创建时间'),
                      dataIndex: 'created_at',
                      width: 160,
                      render: (value: string) => formatDate(value, true),
                    },
                    {
                      title: msg('大小'),
                      dataIndex: 'size_bytes',
                      width: 90,
                      render: (value: number) => formatBytes(value, 'B'),
                    },
                    {
                      title: msg('操作'),
                      key: 'actions',
                      width: 100,
                      render: (_value, row) => (
                        <Button
                          type="link"
                          danger
                          size="small"
                          autoInsertSpace={false}
                          disabled={cannotRestore}
                          loading={restore.isPending && restore.variables === row.revision_id}
                          title={blockedReason || undefined}
                          onClick={() => setConfirmation(row)}
                        >
                          {msg('原地恢复')}
                        </Button>
                      ),
                    },
                  ]}
                />
              ) : null}
            </>
          ) : null}
        </PanelBody>
      </Panel>
    </>
  )
}
