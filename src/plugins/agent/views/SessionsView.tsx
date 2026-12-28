import { msg as currentMessage, useMessage } from '@/shell/i18n/messages'
import { useConsoleDraft, dismissDraft } from '@/domain/console-draft'
import type { Context } from '@deepseek-ai/cordis'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Modal, Popconfirm, Segmented, Space, Table, Tag, Tooltip, Typography, message } from 'antd'
import { Copy, KeyRound, Plus, RefreshCw, RotateCcw, ShieldCheck } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { AgentApi } from '@/api/agent'
import { useAuthState } from '@/shell/auth-service'
import type { Tone } from '@/shell/components/feedback.tsx'
import { EmptyState, LoadingState, StatusBadge, toneTagColor } from '@/shell/components/feedback.tsx'
import { Panel, PanelToolbar, SectionTitle } from '@/shell/components/primitives.tsx'
import type { AgentSession, ResourceGroup } from '@/types/agent'
import { sessionCreateDenied } from '@/domain/agent-access'
import { sessionGrantsForSession } from '@/domain/agent-permission'
import { canConfigureSessionPolicy, sessionDefaultApprovalCount, sessionHasModificationApproval } from '@/domain/agent-session-policy'
import {
  isSessionTerminal,
  sessionConnectBlockedReason,
  sessionBucketsOf,
  sessionModeLabel,
  sessionPhaseLabel,
} from '@/domain/agent-session'
import { agentMcpClientConfigs, agentMcpEndpoint } from '@/domain/agent-onboarding'
import { userFacingError } from '../../shared'
import { formatDate, fromNow } from '@/utils/format'
import { useAgentAccess } from '../use-access'
import { useAgentPermissions } from '../use-permissions'
import { McpOnboardingDialog } from '../../shared/McpOnboardingDialog'
import { SessionCreateDialog, type SessionCreateMode } from './SessionCreateDialog'
import { SessionModificationPolicyDialog } from './SessionModificationPolicyDialog'
import { SessionPermissionsDialog } from './SessionPermissions'

/**
 * The lifecycle words a session can be in. `Readonly` and `sandbox` are modes, not
 * statuses; the phases are the platform's own, so the classification stays here
 * while the colour comes from the shell's tone palette.
 */
const phaseTone: Record<string, Tone> = { Ready: 'success', Pending: 'warning', Expired: 'neutral', Revoked: 'danger' }
/** Group-level session actions, including read-only access in restricted workspaces. */
export function SessionsView({
  api,
  group,
  cluster,
  scopeNamespaces,
  restricted = false,
  ctx,
}: {
  api: AgentApi
  group: ResourceGroup
  /** The workspace cluster; `<namespace>/<name>` alone is ambiguous once grain and cluster share a namespace. */
  cluster?: string
  /** Namespaces the workspace scope can currently reach; passed to session authorization pickers. */
  scopeNamespaces?: string[]
  /** A namespace-grain workspace: readonly sessions only, with no sandbox option or TTL. */
  restricted?: boolean
  ctx?: Context
}) {
  const msg = useMessage()

  const queryClient = useQueryClient()
  const [revealed, setRevealed] = useState<{ name: string; token: string } | null>(null)
  const [createDialog, setCreateDialog] = useState<{
    mode: SessionCreateMode
    source?: AgentSession
    prepared?: Record<string, string>
  } | null>(null)
  const [permissionSession, setPermissionSession] = useState<AgentSession | null>(null)
  const [policySession, setPolicySession] = useState<AgentSession | null>(null)
  const [autoOnboard, setAutoOnboard] = useState('')
  const [sessionView, setSessionView] = useState<'active' | 'trash'>('active')
  const auth = useAuthState()
  const currentUser = auth.user?.AccountId || ''
  const namespace = group.metadata.namespace || ''
  const name = group.metadata.name
  const groupCluster = cluster || group.spec.cluster || ''

  const sessions = useQuery({
    queryKey: ['agent', 'sessions', groupCluster, namespace, name],
    queryFn: () => api.listSessions(namespace, name, groupCluster),
    // Refresh when switching back from the unified session list.
    staleTime: 0,
    refetchInterval: () => (autoOnboard ? 1000 : false),
  })
  const sessionItems = sessions.data?.items ?? []
  const permissions = useAgentPermissions(api, namespace, !restricted)
  const createPermission = useAgentAccess({
    cluster: groupCluster,
    namespace,
    verb: 'create',
    resource: 'agentsessions',
  })
  const prepared = useConsoleDraft('agent_session_create', { group: name, cluster: groupCluster, namespace })
  const createDenied = createPermission.data === false

  const issueToken = useMutation({
    mutationFn: (session: AgentSession) => api.issueSessionToken(namespace, session.metadata.name, groupCluster),
    onSuccess: ({ token }, session) => {
      setRevealed({ name: session.metadata.name, token })
      setAutoOnboard('')
      void queryClient.invalidateQueries({ queryKey: ['agent', 'sessions', groupCluster, namespace, name] })
    },
    onError: (error) => {
      setAutoOnboard('')
      void message.error(userFacingError(error))
    },
  })

  const revoke = useMutation({
    mutationFn: (session: AgentSession) => api.revokeSession(namespace, session.metadata.name, groupCluster),
    onSuccess: () => {
      void message.success(msg('会话已撤销，已放入回收站'))
      void queryClient.invalidateQueries({ queryKey: ['agent', 'sessions', groupCluster, namespace, name] })
    },
    onError: (error) => void message.error(userFacingError(error)),
  })

  const handleCreated = (session: AgentSession, createdMode: SessionCreateMode) => {
    setCreateDialog(null)
    setSessionView('active')
    if (createdMode === 'create') {
      setAutoOnboard(session.metadata.name)
      void message.success(msg('会话 {{0}} 已创建，就绪后将自动打开接入向导', session.metadata.name))
    } else if (createdMode === 'clone') {
      void message.success(msg('会话 {{0}} 已克隆创建，源会话保持不变', session.metadata.name))
    } else {
      void message.success(msg('会话 {{0}} 已重建，旧同名会话记录已被替换', session.metadata.name))
    }
    void queryClient.invalidateQueries({ queryKey: ['agent', 'sessions', groupCluster, namespace, name] })
  }

  useEffect(() => {
    if (!autoOnboard) return
    const timer = window.setTimeout(() => {
      setAutoOnboard('')
      void message.warning(currentMessage('等待会话 {{0}} 就绪超时，请检查资源组状态后手动刷新', autoOnboard))
    }, 35_000)
    return () => window.clearTimeout(timer)
  }, [autoOnboard])

  useEffect(() => {
    if (!autoOnboard || issueToken.isPending) return
    const session = sessions.data?.items.find((item) => item.metadata.name === autoOnboard)
    if (session?.status?.phase === 'Ready') issueToken.mutate(session)
    if (session && isSessionTerminal(session.status?.phase)) {
      const timer = window.setTimeout(() => setAutoOnboard(''), 0)
      return () => window.clearTimeout(timer)
    }
  }, [autoOnboard, issueToken, sessions.data])

  const requestIssueToken = (session: AgentSession) => {
    if (!session.status?.tokenJTI) {
      issueToken.mutate(session)
      return
    }
    Modal.confirm({
      title: msg('重新接入会话 {{0}}？', session.metadata.name),
      content:
        [session.spec.groupRef?.cluster, session.metadata.namespace, session.metadata.name].join(' / ') +
        (' ' + msg('的旧令牌会立即失效，正在使用旧令牌的 AI 客户端需要更新配置。')),
      okText: msg('重新接入'),
      okButtonProps: { danger: true },
      cancelText: msg('取消'),
      onOk: () => issueToken.mutate(session),
    })
  }

  const sessionActions = (record: AgentSession) => {
    const blockedReason = sessionConnectBlockedReason(record.status?.phase || 'Pending')
    const grantCount = sessionGrantsForSession(permissions.data?.items ?? [], record).length
    const canConfigurePolicy = canConfigureSessionPolicy(record, currentUser, restricted)
    const ownedByCaller = Boolean(currentUser) && record.spec.owner?.user === currentUser
    const createBlockedReason = createDenied ? sessionCreateDenied(namespace) : ''
    const openCreateFor = (mode: SessionCreateMode, source: AgentSession) => {
      setPolicySession(null)
      setCreateDialog({ mode, source })
    }
    const connectButton = (
      <Button
        size="small"
        type="link"
        icon={<KeyRound size={13} />}
        data-test={`issue-token-${record.metadata.name}`}
        disabled={Boolean(blockedReason) || issueToken.isPending}
        onClick={() => requestIssueToken(record)}
      >
        {record.status?.tokenJTI ? msg('重新签发') : msg('接入 AI')}
      </Button>
    )
    return (
      <Space wrap>
        {blockedReason ? (
          <Tooltip title={blockedReason}>
            <span>{connectButton}</span>
          </Tooltip>
        ) : (
          connectButton
        )}
        {canConfigurePolicy ? (
          <Button
            size="small"
            type="link"
            icon={<ShieldCheck size={13} />}
            data-test={`session-policy-${record.metadata.name}`}
            onClick={() => setPolicySession(record)}
          >
            {msg('审批策略')}
          </Button>
        ) : null}
        {!restricted && ownedByCaller ? (
          <Button
            size="small"
            type="link"
            icon={<Copy size={13} />}
            data-test={`clone-session-${record.metadata.name}`}
            disabled={createDenied}
            title={createBlockedReason || undefined}
            onClick={() => openCreateFor('clone', record)}
          >
            {msg('克隆会话')}
          </Button>
        ) : null}
        {!restricted && ownedByCaller && isSessionTerminal(record.status?.phase) ? (
          <Button
            size="small"
            type="link"
            icon={<RotateCcw size={13} />}
            data-test={`rebuild-session-${record.metadata.name}`}
            disabled={createDenied}
            title={createBlockedReason || undefined}
            onClick={() => openCreateFor('rebuild', record)}
          >
            {msg('重建会话')}
          </Button>
        ) : null}
        {!restricted ? (
          <Button
            size="small"
            type="link"
            data-test={`session-permissions-${record.metadata.name}`}
            onClick={() => setPermissionSession(record)}
          >
            {grantCount > 0 ? msg('额外授权 ({{0}})', grantCount) : msg('额外授权')}
          </Button>
        ) : null}
        {!isSessionTerminal(record.status?.phase) ? (
          <Popconfirm
            title={msg('撤销会话 {{0}}？', record.metadata.name)}
            description={msg('撤销后该会话的令牌立即失效；记录会放入回收站保留用于审计。')}
            okText={msg('撤销')}
            cancelText={msg('取消')}
            onConfirm={() => revoke.mutate(record)}
          >
            <Button size="small" type="link" danger icon={<RotateCcw size={13} />}>
              {msg('撤销')}
            </Button>
          </Popconfirm>
        ) : null}
      </Space>
    )
  }

  /** A short count beside an owned session when its standing approval policy exists. */
  const sessionPolicyTag = (record: AgentSession) => {
    if (!canConfigureSessionPolicy(record, currentUser, restricted)) return null
    if (!sessionHasModificationApproval(record)) return null
    const count = sessionDefaultApprovalCount(record)
    return (
      <Tag color={toneTagColor('info')} className="ml-1" data-test={`session-policy-tag-${record.metadata.name}`}>
        {count > 0 ? msg('默认审批 {{0}} 项', count) : msg('审批策略已配置')}
      </Tag>
    )
  }

  const { active: activeSessions, trashed: trashedSessions } = sessionBucketsOf(sessionItems)
  const visibleSessions = sessionView === 'trash' ? trashedSessions : activeSessions
  const staleOnly = !sessions.isLoading && sessionView === 'active' && activeSessions.length === 0 && trashedSessions.length > 0
  const emptyText =
    sessionView === 'trash'
      ? msg('回收站为空')
      : trashedSessions.length > 0
        ? msg('暂无进行中的会话，已撤销或过期的记录在回收站')
        : msg('该资源组下暂无会话')

  return (
    <div>
      {sessions.isError ? (
        <Alert type="error" showIcon title={msg('会话列表加载失败')} description={userFacingError(sessions.error)} className="mb-3" />
      ) : null}
      {prepared ? (
        <Alert
          type="info"
          title={msg('会话草稿 ·') + ' ' + (prepared.fields.session || name)}
          description={msg('仅带入名称、可用模式和有效时限。请人工核对权限、工具与审批规则。')}
          action={
            <Button
              disabled={createDenied || createPermission.isFetching || !!createDialog}
              onClick={() => {
                setCreateDialog({ mode: 'create', prepared: prepared.fields })
                dismissDraft(prepared)
              }}
            >
              {msg('核对会话草稿')}
            </Button>
          }
        />
      ) : null}
      {createDenied ? (
        <Alert
          className="mb-3"
          type="warning"
          showIcon
          title={msg('没有新建会话的权限')}
          description={sessionCreateDenied(namespace)}
          action={
            <Button size="small" loading={createPermission.isFetching} onClick={() => void createPermission.refetch()}>
              {msg('重新检查')}
            </Button>
          }
        />
      ) : null}
      {autoOnboard ? (
        <Alert
          className="mb-3"
          type="info"
          showIcon
          title={msg('正在等待会话 {{0}} 就绪', autoOnboard)}
          description={msg('页面会自动刷新，就绪后签发一次性令牌并打开接入向导，最长等待 35 秒。')}
        />
      ) : null}
      {staleOnly ? (
        <Alert
          className="mb-3"
          type="info"
          showIcon
          title={msg('当前没有可接入的会话')}
          description={
            createDenied
              ? msg('当前没有进行中的会话；回收站中的会话已过期或已被撤销，不能再签发令牌；当前账号也没有新建会话的权限，请联系管理员。')
              : msg('当前没有进行中的会话；回收站中的会话已过期或已被撤销，不能再签发令牌。可切换到「回收站」查看，或点击「新建会话」。')
          }
        />
      ) : null}
      <Panel>
        <PanelToolbar
          start={
            <div className="min-w-0">
              <SectionTitle>{msg('AI 会话与接入')}</SectionTitle>
              <Typography.Text type="secondary">
                {restricted
                  ? msg(
                      '一个只读会话对应一份 AI 接入配置：新建只读会话并等待就绪，再点「接入 AI」获取一次性令牌，按向导把 MCP 配置复制到 Claude Code 或 Codex。',
                    )
                  : msg(
                      '一个会话对应一份 AI 接入配置：新建会话并等待就绪，再点「接入 AI」获取一次性令牌，按向导把 MCP 配置复制到 Claude Code 或 Codex。',
                    )}
              </Typography.Text>
              {!restricted ? (
                <div className="mt-1 text-xs text-ink-weak" data-test="session-policy-hint">
                  {msg(
                    '每个会话的审批策略独立配置并保存在该会话上：可在会话行点击「审批策略」设置默认审批组员、允许工具和决策时限，或新建、克隆、重建会话时继承已有会话的策略。命中后跳过人工审批，以会话所有者身份执行一次；管理员保护策略仍会收紧或拒绝。只有会话所有者本人可以配置。',
                  )}
                </div>
              ) : null}
            </div>
          }
          end={
            <>
              <Button icon={<RefreshCw size={14} />} onClick={() => void sessions.refetch()} loading={sessions.isFetching}>
                {msg('刷新')}
              </Button>
              <Button
                type="primary"
                icon={<Plus size={14} />}
                data-test="create-session"
                disabled={createDenied}
                onClick={() => {
                  setPolicySession(null)
                  setCreateDialog({ mode: 'create' })
                }}
              >
                {msg('新建会话')}
              </Button>
            </>
          }
        />
        {trashedSessions.length > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line-soft px-3 py-2">
            <Typography.Text type="secondary" className="text-xs">
              {sessionView === 'trash'
                ? msg('回收站中的会话已撤销或过期，不能再接入；记录保留用于审计，不会出现在进行中列表。')
                : msg('已撤销或过期的会话已放入回收站，保留用于审计，不影响进行中的会话。')}
            </Typography.Text>
            <Segmented
              size="small"
              data-test="session-trash-filter"
              value={sessionView}
              options={[
                { label: msg('进行中 ({{0}})', activeSessions.length), value: 'active' },
                { label: msg('回收站 ({{0}})', trashedSessions.length), value: 'trash' },
              ]}
              onChange={(value) => setSessionView(value === 'trash' ? 'trash' : 'active')}
            />
          </div>
        ) : null}
        <div className="p-3 sm:hidden">
          {sessions.isLoading ? (
            <LoadingState text={msg('正在读取会话')} />
          ) : visibleSessions.length === 0 ? (
            <EmptyState text={emptyText} />
          ) : (
            <div className="grid gap-2">
              {visibleSessions.map((session) => {
                const phase = session.status?.phase || 'Pending'
                return (
                  <section key={session.metadata.uid || session.metadata.name} className="rounded-lg border border-line-soft p-3">
                    <div className="flex items-start justify-between gap-2">
                      <Typography.Text strong className="break-all">
                        {session.metadata.name}
                      </Typography.Text>
                      <StatusBadge status={phase} tone={phaseTone[phase]}>
                        {sessionPhaseLabel(phase)}
                      </StatusBadge>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-ink-weak">
                      <Tag color={session.spec.mode === 'sandbox' ? toneTagColor('info') : undefined}>
                        {sessionModeLabel(session.spec.mode, restricted)}
                      </Tag>
                      <span>{session.spec.owner?.user || '—'}</span>
                      <span>
                        {msg('到期')} {session.status?.expiresAt ? fromNow(session.status.expiresAt) : '—'}
                      </span>
                      {sessionPolicyTag(session)}
                    </div>
                    <div className="mt-2">{sessionActions(session)}</div>
                  </section>
                )
              })}
            </div>
          )}
        </div>
        <div className="hidden sm:block">
          <Table<AgentSession>
            rowKey={(session) => session.metadata.uid || session.metadata.name}
            loading={sessions.isLoading}
            dataSource={visibleSessions}
            pagination={false}
            size="small"
            scroll={{ x: 1160 }}
            locale={{ emptyText }}
            columns={[
              {
                title: msg('会话'),
                key: 'session',
                render: (_, record) => (
                  <div className="min-w-0">
                    <Typography.Text strong className="break-all">
                      {record.metadata.name}
                    </Typography.Text>
                    <div className="mt-1 flex flex-wrap items-center gap-1 text-xs text-ink-weak">
                      <Tag color={record.spec.mode === 'sandbox' ? toneTagColor('info') : undefined}>
                        {sessionModeLabel(record.spec.mode, restricted)}
                      </Tag>
                      <span>
                        {record.spec.owner?.user || '—'}
                        {record.spec.owner?.client ? ` · ${record.spec.owner.client}` : ''}
                      </span>
                      {sessionPolicyTag(record)}
                    </div>
                  </div>
                ),
              },
              {
                title: msg('状态'),
                key: 'phase',
                width: 80,
                render: (_, record) => {
                  const phase = record.status?.phase || 'Pending'
                  return (
                    <StatusBadge status={phase} tone={phaseTone[phase]}>
                      {sessionPhaseLabel(phase)}
                    </StatusBadge>
                  )
                },
              },
              {
                title: restricted ? msg('到期') : msg('沙箱与到期'),
                key: 'sandbox',
                width: 160,
                render: (_, record) => {
                  if (restricted) {
                    return record.status?.expiresAt ? (
                      <span className="text-xs text-ink-weak">
                        {msg('到期')} {fromNow(record.status.expiresAt)}
                      </span>
                    ) : (
                      <span>—</span>
                    )
                  }
                  const sandbox =
                    record.status?.sandboxNamespace || (record.spec.mode === 'sandbox' ? record.spec.sandbox?.ttl || '—' : '—')
                  return (
                    <div>
                      <div>{sandbox}</div>
                      {record.status?.expiresAt ? (
                        <div className="text-xs text-ink-weak">
                          {msg('到期')} {fromNow(record.status.expiresAt)}
                        </div>
                      ) : null}
                    </div>
                  )
                },
              },
              {
                title: msg('使用情况'),
                key: 'usage',
                width: 140,
                render: (_, record) => (
                  <div>
                    <div>
                      {msg('调用')} {record.status?.actions ?? 0} {msg('次')}
                    </div>
                    <div className="text-xs text-ink-weak">
                      {record.status?.lastUsedAt ? msg('最近 {{0}}', fromNow(record.status.lastUsedAt)) : msg('尚未使用')}
                    </div>
                  </div>
                ),
              },
              { title: msg('创建时间'), key: 'created', width: 150, render: (_, record) => formatDate(record.metadata.creationTimestamp) },
              {
                title: msg('操作'),
                key: 'actions',
                width: 450,
                render: (_, record) => sessionActions(record),
              },
            ]}
          />
        </div>
      </Panel>
      {revealed ? (
        <McpOnboardingDialog
          open
          title={msg('接入 AI · {{0}}', revealed.name)}
          description={msg('令牌只属于当前会话；平台只保存 jti，关闭后不能恢复明文。')}
          endpoint={agentMcpEndpoint(window.location.origin)}
          token={revealed.token}
          configs={agentMcpClientConfigs(agentMcpEndpoint(window.location.origin), revealed.token)}
          onClose={() => setRevealed(null)}
        />
      ) : null}
      {createDialog ? (
        <SessionCreateDialog
          key={`${createDialog.mode}-${createDialog.source?.metadata.uid || createDialog.source?.metadata.name || 'new'}`}
          api={api}
          group={group}
          cluster={groupCluster}
          restricted={restricted}
          mode={createDialog.mode}
          prepared={createDialog.prepared}
          sourceSession={createDialog.source}
          sessions={sessionItems}
          currentUser={currentUser}
          onClose={() => setCreateDialog(null)}
          onCreated={handleCreated}
        />
      ) : null}
      {permissionSession ? (
        <SessionPermissionsDialog
          api={api}
          group={group}
          cluster={groupCluster}
          scopeNamespaces={scopeNamespaces}
          session={permissionSession}
          ctx={ctx}
          onClose={() => setPermissionSession(null)}
        />
      ) : null}
      {policySession ? (
        <SessionModificationPolicyDialog
          key={policySession.metadata.uid || policySession.metadata.name}
          api={api}
          group={group}
          cluster={groupCluster}
          session={policySession}
          onClose={() => setPolicySession(null)}
        />
      ) : null}
    </div>
  )
}
