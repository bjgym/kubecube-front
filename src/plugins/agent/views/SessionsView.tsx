import type { Context } from '@deepseek-ai/cordis'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Modal, Popconfirm, Segmented, Space, Table, Tag, Tooltip, Typography, message } from 'antd'
import { Copy, KeyRound, Plus, RefreshCw, RotateCcw, ShieldCheck } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { AgentApi } from '@/api/agent'
import { getAgentEnvironmentAccess } from '@/api/agent-environment'
import { useAuthState } from '@/shell/auth-service'
import { useFeatureState } from '@/shell/feature-service'
import type { Tone } from '@/shell/components/feedback.tsx'
import { EmptyState, LoadingState, StatusBadge, toneTagColor } from '@/shell/components/feedback.tsx'
import { Panel, PanelToolbar, SectionTitle } from '@/shell/components/primitives.tsx'
import type { AgentSession, ResourceGroup } from '@/types/agent'
import { sessionCreateDenied } from '@/domain/agent-access'
import { sessionGrantsForSession } from '@/domain/agent-permission'
import { canConfigureSessionPolicy, sessionDefaultApprovalCount, sessionHasModificationApproval } from '@/domain/agent-session-policy'
import { isSessionTerminal, sessionConnectBlockedReason, sessionBucketsOf, sessionPhaseLabel } from '@/domain/agent-session'
import { agentEnvironmentMcpEndpoint, agentMcpClientConfigs, agentMcpEndpoint } from '@/domain/agent-onboarding'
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
const modeLabel: Record<string, string> = { readonly: '只读', sandbox: '沙箱' }

/** 会话：资源组下的 AI 会话记录，Ready 后才能签发一次性令牌。 */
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
  const queryClient = useQueryClient()
  const [revealed, setRevealed] = useState<{ name: string; token: string } | null>(null)
  const [createDialog, setCreateDialog] = useState<{ mode: SessionCreateMode; source?: AgentSession } | null>(null)
  const [permissionSession, setPermissionSession] = useState<AgentSession | null>(null)
  const [policySession, setPolicySession] = useState<AgentSession | null>(null)
  const [autoOnboard, setAutoOnboard] = useState('')
  const [sessionView, setSessionView] = useState<'active' | 'trash'>('active')
  const auth = useAuthState()
  const currentUser = auth.user?.AccountId || ''
  const namespace = group.metadata.namespace || ''
  const name = group.metadata.name
  const groupCluster = cluster || group.spec.cluster || ''
  const groupUID = group.metadata.uid || group.status?.groupUID || ''
  const features = useFeatureState()
  // The agent environment is optional: only ask for it when the component is
  // on and a token is being shown, so a console without agentenv never calls
  // an endpoint that does not exist.
  const environmentEnabled = Boolean(features.features.agentenv) && import.meta.env.VITE_USE_MOCK !== 'true'

  const sessions = useQuery({
    queryKey: ['agent', 'sessions', groupCluster, namespace, name],
    queryFn: () => api.listSessions(namespace, name, groupCluster),
    refetchInterval: () => (autoOnboard ? 1000 : false),
  })
  const sessionItems = sessions.data?.items ?? []
  const environmentAccess = useQuery({
    queryKey: ['agent', 'environment-access', groupCluster, namespace, name, groupUID],
    queryFn: ({ signal }) => getAgentEnvironmentAccess({ cluster: groupCluster, namespace, name, uid: groupUID }, signal),
    enabled: environmentEnabled && Boolean(revealed) && Boolean(groupUID && groupCluster && namespace && name),
    retry: false,
  })
  const permissions = useAgentPermissions(api, namespace, !restricted)
  const createPermission = useAgentAccess({
    cluster: groupCluster,
    namespace,
    verb: 'create',
    resource: 'agentsessions',
  })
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
      void message.success('会话已撤销，已放入回收站')
      void queryClient.invalidateQueries({ queryKey: ['agent', 'sessions', groupCluster, namespace, name] })
    },
    onError: (error) => void message.error(userFacingError(error)),
  })

  const handleCreated = (session: AgentSession, createdMode: SessionCreateMode) => {
    setCreateDialog(null)
    setSessionView('active')
    if (createdMode === 'create') {
      setAutoOnboard(session.metadata.name)
      void message.success(`会话 ${session.metadata.name} 已创建，就绪后将自动打开接入向导`)
    } else if (createdMode === 'clone') {
      void message.success(`会话 ${session.metadata.name} 已克隆创建，源会话保持不变`)
    } else {
      void message.success(`会话 ${session.metadata.name} 已重建，旧同名会话记录已被替换`)
    }
    void queryClient.invalidateQueries({ queryKey: ['agent', 'sessions', groupCluster, namespace, name] })
  }

  useEffect(() => {
    if (!autoOnboard) return
    const timer = window.setTimeout(() => {
      setAutoOnboard('')
      void message.warning(`等待会话 ${autoOnboard} 就绪超时，请检查资源组状态后手动刷新`)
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
      title: `重新接入会话 ${session.metadata.name}？`,
      content: '将为这个会话签发新令牌；旧令牌会立即失效，正在使用旧令牌的 AI 客户端需要更新配置。',
      okText: '重新接入',
      okButtonProps: { danger: true },
      cancelText: '取消',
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
        接入 AI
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
            审批策略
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
            克隆会话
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
            重建会话
          </Button>
        ) : null}
        {!restricted ? (
          <Button
            size="small"
            type="link"
            data-test={`session-permissions-${record.metadata.name}`}
            onClick={() => setPermissionSession(record)}
          >
            {grantCount > 0 ? `额外授权 (${grantCount})` : '额外授权'}
          </Button>
        ) : null}
        {!isSessionTerminal(record.status?.phase) ? (
          <Popconfirm
            title={`撤销会话 ${record.metadata.name}？`}
            description="撤销后该会话的令牌立即失效；记录会放入回收站保留用于审计。"
            okText="撤销"
            cancelText="取消"
            onConfirm={() => revoke.mutate(record)}
          >
            <Button size="small" type="link" danger icon={<RotateCcw size={13} />}>
              撤销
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
        {count > 0 ? `默认审批 ${count} 项` : '审批策略已配置'}
      </Tag>
    )
  }

  const { active: activeSessions, trashed: trashedSessions } = sessionBucketsOf(sessionItems)
  const visibleSessions = sessionView === 'trash' ? trashedSessions : activeSessions
  const staleOnly = !sessions.isLoading && sessionView === 'active' && activeSessions.length === 0 && trashedSessions.length > 0
  const emptyText =
    sessionView === 'trash'
      ? '回收站为空'
      : trashedSessions.length > 0
        ? '暂无进行中的会话，已撤销或过期的记录在回收站'
        : '该资源组下暂无会话'

  const environmentBinding = environmentEnabled && revealed ? environmentAccess.data?.binding : undefined
  const environmentEndpoint =
    environmentAccess.data?.accessible && environmentBinding ? agentEnvironmentMcpEndpoint(window.location.origin) : undefined
  const environmentBlocked =
    environmentEnabled && revealed && environmentAccess.data && !environmentAccess.data.accessible
      ? environmentAccess.data.blocked_reason || '当前未接入可用的环境'
      : ''

  return (
    <div>
      {sessions.isError ? (
        <Alert type="error" showIcon title="会话列表加载失败" description={userFacingError(sessions.error)} className="mb-3" />
      ) : null}
      {createDenied ? (
        <Alert
          className="mb-3"
          type="warning"
          showIcon
          title="没有新建会话的权限"
          description={sessionCreateDenied(namespace)}
          action={
            <Button size="small" loading={createPermission.isFetching} onClick={() => void createPermission.refetch()}>
              重新检查
            </Button>
          }
        />
      ) : null}
      {autoOnboard ? (
        <Alert
          className="mb-3"
          type="info"
          showIcon
          title={`正在等待会话 ${autoOnboard} 就绪`}
          description="页面会自动刷新，就绪后签发一次性令牌并打开接入向导，最长等待 35 秒。"
        />
      ) : null}
      {staleOnly ? (
        <Alert
          className="mb-3"
          type="info"
          showIcon
          title="当前没有可接入的会话"
          description={
            createDenied
              ? '当前没有进行中的会话；回收站中的会话已过期或已被撤销，不能再签发令牌；当前账号也没有新建会话的权限，请联系管理员。'
              : '当前没有进行中的会话；回收站中的会话已过期或已被撤销，不能再签发令牌。可切换到「回收站」查看，或点击「新建会话」。'
          }
        />
      ) : null}
      <Panel>
        <PanelToolbar
          start={
            <div className="min-w-0">
              <SectionTitle>AI 会话与接入</SectionTitle>
              <Typography.Text type="secondary">
                {restricted
                  ? '一个只读会话对应一份 AI 接入配置：新建只读会话并等待就绪，再点「接入 AI」获取一次性令牌，按向导把 MCP 配置复制到 Claude Code 或 Codex。'
                  : '一个会话对应一份 AI 接入配置：新建会话并等待就绪，再点「接入 AI」获取一次性令牌，按向导把 MCP 配置复制到 Claude Code 或 Codex。'}
              </Typography.Text>
              {!restricted ? (
                <div className="mt-1 text-xs text-ink-weak" data-test="session-policy-hint">
                  每个会话的审批策略独立配置并保存在该会话上：可在会话行点击「审批策略」设置默认审批组员、允许工具和决策时限，或新建、克隆、重建会话时继承已有会话的策略。命中后跳过人工审批，以会话所有者身份执行一次；管理员保护策略仍会收紧或拒绝。只有会话所有者本人可以配置。
                </div>
              ) : null}
            </div>
          }
          end={
            <>
              <Button icon={<RefreshCw size={14} />} onClick={() => void sessions.refetch()} loading={sessions.isFetching}>
                刷新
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
                新建会话
              </Button>
            </>
          }
        />
        {trashedSessions.length > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line-soft px-3 py-2">
            <Typography.Text type="secondary" className="text-xs">
              {sessionView === 'trash'
                ? '回收站中的会话已撤销或过期，不能再接入；记录保留用于审计，不会出现在进行中列表。'
                : '已撤销或过期的会话已放入回收站，保留用于审计，不影响进行中的会话。'}
            </Typography.Text>
            <Segmented
              size="small"
              data-test="session-trash-filter"
              value={sessionView}
              options={[
                { label: `进行中 (${activeSessions.length})`, value: 'active' },
                { label: `回收站 (${trashedSessions.length})`, value: 'trash' },
              ]}
              onChange={(value) => setSessionView(value === 'trash' ? 'trash' : 'active')}
            />
          </div>
        ) : null}
        <div className="p-3 sm:hidden">
          {sessions.isLoading ? (
            <LoadingState text="正在读取会话" />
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
                        {modeLabel[session.spec.mode || 'readonly'] || session.spec.mode}
                      </Tag>
                      <span>{session.spec.owner?.user || '—'}</span>
                      <span>到期 {session.status?.expiresAt ? fromNow(session.status.expiresAt) : '—'}</span>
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
                title: '会话',
                key: 'session',
                render: (_, record) => (
                  <div className="min-w-0">
                    <Typography.Text strong className="break-all">
                      {record.metadata.name}
                    </Typography.Text>
                    <div className="mt-1 flex flex-wrap items-center gap-1 text-xs text-ink-weak">
                      <Tag color={record.spec.mode === 'sandbox' ? toneTagColor('info') : undefined}>
                        {modeLabel[record.spec.mode || 'readonly'] || record.spec.mode}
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
                title: '状态',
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
                title: restricted ? '到期' : '沙箱与到期',
                key: 'sandbox',
                width: 160,
                render: (_, record) => {
                  if (restricted) {
                    return record.status?.expiresAt ? (
                      <span className="text-xs text-ink-weak">到期 {fromNow(record.status.expiresAt)}</span>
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
                        <div className="text-xs text-ink-weak">到期 {fromNow(record.status.expiresAt)}</div>
                      ) : null}
                    </div>
                  )
                },
              },
              {
                title: '使用情况',
                key: 'usage',
                width: 140,
                render: (_, record) => (
                  <div>
                    <div>调用 {record.status?.actions ?? 0} 次</div>
                    <div className="text-xs text-ink-weak">
                      {record.status?.lastUsedAt ? `最近 ${fromNow(record.status.lastUsedAt)}` : '尚未使用'}
                    </div>
                  </div>
                ),
              },
              { title: '创建时间', key: 'created', width: 150, render: (_, record) => formatDate(record.metadata.creationTimestamp) },
              {
                title: '操作',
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
          title={`接入 AI · ${revealed.name}`}
          description={
            environmentEndpoint
              ? `令牌只属于当前会话；平台只保存 jti，关闭后不能恢复明文。该会话同时接通了资源组的智能体环境（${environmentBinding?.template_name || environmentBinding?.name || '已接入的环境'}），配置中已包含两个 MCP 入口，共用同一个令牌。`
              : environmentBlocked
                ? `令牌只属于当前会话；平台只保存 jti，关闭后不能恢复明文。当前没有接通智能体环境：${environmentBlocked}。可在资源组页的“智能体环境接入”中调整。`
                : '令牌只属于当前会话；平台只保存 jti，关闭后不能恢复明文。'
          }
          endpoint={agentMcpEndpoint(window.location.origin)}
          additionalEndpoints={environmentEndpoint ? [{ label: '智能体环境 MCP Endpoint', endpoint: environmentEndpoint }] : undefined}
          token={revealed.token}
          configs={agentMcpClientConfigs(agentMcpEndpoint(window.location.origin), revealed.token, environmentEndpoint)}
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
