import type { Context } from '@deepseek-ai/cordis'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Form, Input, Modal, Popconfirm, Segmented, Select, Space, Table, Tag, Tooltip, Typography, message } from 'antd'
import { KeyRound, Plus, RefreshCw, RotateCcw, ShieldCheck } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { AgentApi } from '@/api/agent'
import { listAIEnvironments } from '@/api/agent-environment'
import { useAuthState } from '@/shell/auth-service'
import { useFeatureState } from '@/shell/feature-service'
import type { Tone } from '@/shell/components/feedback.tsx'
import { EmptyState, LoadingState, StatusBadge, toneTagColor } from '@/shell/components/feedback.tsx'
import { Panel, PanelToolbar, SectionTitle } from '@/shell/components/primitives.tsx'
import type { AgentSession, ResourceGroup } from '@/types/agent'
import { sessionCreateDenied } from '@/domain/agent-access'
import { sessionGrantsForSession } from '@/domain/agent-permission'
import { canConfigureSessionPolicy, findSessionPolicy } from '@/domain/agent-session-policy'
import {
  isSessionTerminal,
  sessionConnectBlockedReason,
  sessionBucketsOf,
  sessionInput,
  sessionModesFor,
  sessionProblem,
  SESSION_TTL_OPTIONS,
  validTtl,
} from '@/domain/agent-session'
import { agentEnvironmentMcpEndpoint, agentMcpClientConfigs, agentMcpEndpoint } from '@/domain/agent-onboarding'
import { userFacingError } from '../../shared'
import { formatDate, fromNow } from '@/utils/format'
import { useAgentAccess } from '../use-access'
import { useAgentPermissions } from '../use-permissions'
import { McpOnboardingDialog } from '../../shared/McpOnboardingDialog'
import { SessionModificationPolicyDialog } from './SessionModificationPolicyDialog'
import { SessionPermissionsDialog } from './SessionPermissions'

/**
 * The lifecycle words a session can be in. `Readonly` and `sandbox` are modes, not
 * statuses; the phases are the platform's own, so the classification stays here
 * while the colour comes from the shell's tone palette.
 */
const phaseTone: Record<string, Tone> = { Ready: 'success', Pending: 'warning', Expired: 'neutral', Revoked: 'danger' }
const phaseLabel: Record<string, string> = { Ready: '就绪', Pending: '等待中', Expired: '已过期', Revoked: '已撤销' }
const modeLabel: Record<string, string> = { readonly: '只读', sandbox: '沙箱' }

interface SessionForm {
  name: string
  mode: 'readonly' | 'sandbox'
  /** The client the session is issued to; empty means the controller's default. */
  client?: string
  /** The sandbox lifetime; empty means unbounded. */
  ttl?: string
}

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
  const [createOpen, setCreateOpen] = useState(false)
  const [permissionSession, setPermissionSession] = useState<AgentSession | null>(null)
  const [policySession, setPolicySession] = useState<AgentSession | null>(null)
  const [autoOnboard, setAutoOnboard] = useState('')
  const [sessionView, setSessionView] = useState<'active' | 'trash'>('active')
  const [form] = Form.useForm<SessionForm>()
  const auth = useAuthState()
  const currentUser = auth.user?.AccountId || ''
  const modes = sessionModesFor(restricted)
  const watchedMode = Form.useWatch('mode', form)
  const selectedMode = restricted ? 'readonly' : watchedMode || group.spec.agent?.defaultMode || 'readonly'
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
  // A session owner may configure only the sessions they own; the query is
  // shared with the editor so an existing policy shows as a hint beside the
  // session and the row action carries its count.
  const hasOwnedSession = !restricted && Boolean(currentUser) && sessionItems.some((item) => item.spec.owner?.user === currentUser)
  const modificationPolicies = useQuery({
    queryKey: ['agent', 'modification-policies'],
    queryFn: () => api.listModificationPolicies(),
    enabled: hasOwnedSession,
    retry: false,
  })
  const aiEnvironment = useQuery({
    queryKey: ['agent', 'ai-environment', groupUID],
    queryFn: ({ signal }) => listAIEnvironments(groupUID, signal).then((items) => items[0] ?? null),
    enabled: environmentEnabled && Boolean(revealed) && Boolean(groupUID),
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

  const create = useMutation({
    mutationFn: (values: SessionForm) => {
      // A grain workspace has no sandbox: the dialog offers readonly only, and
      // the payload drops a TTL even if a stale form value carried one.
      const normalized = {
        ...values,
        mode: restricted ? ('readonly' as const) : values.mode || ('readonly' as const),
        ttl: restricted ? '' : values.ttl,
      }
      const input = sessionInput(normalized)
      if (!input) throw new Error(sessionProblem(normalized) || '会话参数不完整')
      return api.createSession(namespace, name, input, groupCluster)
    },
    onSuccess: (session) => {
      void message.success(`会话 ${session.metadata.name} 已创建，就绪后将自动打开接入向导`)
      setCreateOpen(false)
      form.resetFields()
      setAutoOnboard(session.metadata.name)
      setSessionView('active')
      void queryClient.invalidateQueries({ queryKey: ['agent', 'sessions', groupCluster, namespace, name] })
    },
    onError: (error) => void message.error(userFacingError(error)),
  })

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

  const submitCreate = async () => {
    if (createDenied) {
      void message.error(sessionCreateDenied(namespace))
      return
    }
    try {
      const values = await form.validateFields()
      create.mutate(values)
    } catch {
      // 表单校验失败由 Form 自身呈现；不需要额外提示。
    }
  }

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
    const policy = canConfigurePolicy ? findSessionPolicy(modificationPolicies.data?.items ?? [], record, currentUser) : undefined
    const defaultApprovedCount = policy?.spec.defaultApprovedMembers?.length ?? 0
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
            {defaultApprovedCount > 0 ? `审批策略 (${defaultApprovedCount})` : '审批策略'}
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
    const policy = findSessionPolicy(modificationPolicies.data?.items ?? [], record, currentUser)
    if (!policy) return null
    const count = policy.spec.defaultApprovedMembers?.length ?? 0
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

  const environmentEndpoint =
    environmentEnabled && aiEnvironment.data?.state === 'ready' && revealed
      ? agentEnvironmentMcpEndpoint(window.location.origin)
      : undefined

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
                  每个会话的审批策略独立配置：可在会话行点击「审批策略」设置默认审批组员、允许工具和决策时限。命中后跳过人工审批，以会话所有者身份执行一次；管理员保护策略仍会收紧或拒绝。只有会话所有者本人可以配置。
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
                onClick={() => setCreateOpen(true)}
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
                        {phaseLabel[phase] || phase}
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
                      {phaseLabel[phase] || phase}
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
                width: 330,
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
              ? '令牌只属于当前会话；平台只保存 jti，关闭后不能恢复明文。该会话同时接通了资源组的智能体环境，配置中已包含两个 MCP 入口，共用同一个令牌。'
              : '令牌只属于当前会话；平台只保存 jti，关闭后不能恢复明文。'
          }
          endpoint={agentMcpEndpoint(window.location.origin)}
          additionalEndpoints={environmentEndpoint ? [{ label: '智能体环境 MCP Endpoint', endpoint: environmentEndpoint }] : undefined}
          token={revealed.token}
          configs={agentMcpClientConfigs(agentMcpEndpoint(window.location.origin), revealed.token, environmentEndpoint)}
          onClose={() => setRevealed(null)}
        />
      ) : null}
      <Modal
        title={`新建会话 · ${name}`}
        open={createOpen}
        onOk={submitCreate}
        onCancel={() => setCreateOpen(false)}
        okText="创建"
        cancelText="取消"
        confirmLoading={create.isPending}
        destroyOnHidden
        data-test="create-session-modal"
      >
        {restricted ? (
          <Alert
            type="info"
            showIcon
            className="mb-3"
            title="受限工作空间仅支持只读会话"
            description="受限工作空间不提供沙箱会话与写工具；只读会话的读取范围由资源组与组默认授权决定。创建回答 202，就绪后会自动打开接入向导。"
          />
        ) : (
          <Alert
            type="info"
            showIcon
            className="mb-3"
            title="创建后由控制器准备会话"
            description="创建回答 202，此时还没有令牌。会话就绪后会自动打开接入向导；也可以在会话行点击「接入 AI」。会话到期或撤销后不能再接入，只能新建会话。"
          />
        )}
        <Form form={form} layout="vertical" initialValues={{ mode: restricted ? 'readonly' : group.spec.agent?.defaultMode || 'readonly' }}>
          <Form.Item name="name" label="会话名称" rules={[{ required: true, message: '会话名称不能为空' }]}>
            <Input placeholder="如 sess-readonly-1" data-test="session-name" />
          </Form.Item>
          {restricted ? (
            <Form.Item label="模式" extra="受限工作空间只支持只读会话，不提供沙箱模式。">
              <Typography.Text data-test="session-mode-fixed">{`${modes[0]?.label || '只读'}（readonly）`}</Typography.Text>
            </Form.Item>
          ) : (
            <Form.Item name="mode" label="模式">
              <Select options={modes.map((entry) => ({ value: entry.value, label: `${entry.label}：${entry.hint}` }))} />
            </Form.Item>
          )}
          <Form.Item name="client" label="AI 客户端（可选）">
            <Input placeholder="例如 claude-code；留空使用默认客户端" />
          </Form.Item>
          {!restricted && selectedMode === 'sandbox' ? (
            <Form.Item
              name="ttl"
              preserve={false}
              label="沙箱有效期（可选）"
              extra="仅沙箱会话使用；会话本身的有效期由平台与资源组上限决定（当前部署默认 2 小时，最长 24 小时），到期后只能新建。"
              rules={[
                {
                  validator: async (_rule, value) => {
                    if (!validTtl(String(value || ''))) throw new Error('请选择或填写 30m、8h 这样的时长')
                  },
                },
              ]}
            >
              <Select
                allowClear
                placeholder="不限制"
                options={SESSION_TTL_OPTIONS.map((option) => ({ value: option.value, label: option.label }))}
              />
            </Form.Item>
          ) : null}
        </Form>
      </Modal>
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
