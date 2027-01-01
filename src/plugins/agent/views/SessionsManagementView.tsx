import { SandboxDrawer } from './SandboxDrawer'
import { msg as currentMessage, useMessage } from '@/shell/i18n/messages'
import type { Context } from '@deepseek-ai/cordis'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Dropdown, Input, Modal, Popconfirm, Segmented, Select, Table, Tag, Tooltip, Typography, message } from 'antd'
import type { MenuProps } from 'antd'
import { Copy, Eye, KeyRound, MoreHorizontal, Pencil, Plus, RefreshCw, RotateCcw, ScrollText, ShieldCheck, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import type { AgentApi } from '@/api/agent'
import { useAuthState } from '@/shell/auth-service'
import { EmptyState, ErrorState, LoadingState, StatusBadge, type Tone } from '@/shell/components/feedback.tsx'
import { Panel, PanelToolbar } from '@/shell/components/primitives.tsx'
import { useCompactLayout } from '@/shell/use-media-query'
import type { AgentSessionUnified } from '@/types/agent-session-unified'
import {
  compatibleApproval,
  SESSION_APPROVAL_ACTION_LABELS,
  SESSION_APPROVAL_OPERATION_LABELS,
  SESSION_CAPABILITY_LABELS,
  SESSION_SCOPE_LEVEL_LABELS,
  isSessionPhaseTerminal,
  sessionApprovalRuleSummary,
  sessionOwnerOf,
  sessionScenarioText,
  sessionScopeText,
  sessionSelectionText,
  splitSessionBuckets,
} from '@/domain/agent-session-unified'
import { sessionLifetime, sessionPhaseLabel } from '@/domain/agent-session'
import { isAgentManager } from '@/domain/agent-navigation'
import { agentMcpEndpoint, agentResourceMcpClientConfigs } from '@/domain/agent-onboarding'
import { formatDate, fromNow } from '@/utils/format'
import { McpOnboardingDialog } from '../../shared/McpOnboardingDialog'
import { userFacingError } from '../../shared'
import type { ResourceGroup } from '@/types/agent'
import { agentGroupSessionsPath, agentTabPath } from '../paths'
import { agentGroupsQueryKey, listGroupsForScope, type AgentScope } from '../scope'
import { useAgentAccess } from '../use-access'
import { sessionCreateDenied } from '@/domain/agent-access'
import { useConsoleDraft, useOpenDraft, dismissDraft, useAssistantSelection } from '@/domain/console-draft'
import { SessionEffectivePreview } from './SessionEffectivePreview'
import { SessionWizard, type SessionWizardMode } from './SessionWizard'
import { AgentEnvApi } from '../../agentenv/domain/api'
import { GatewaySummary } from './SessionGateway'

type SessionTab = 'mine' | 'managed' | 'trash'

const PHASE_TONES: Record<string, Tone> = { Ready: 'success', Pending: 'warning', Expired: 'neutral', Revoked: 'danger' }

/**
 * The resource-group reference a session carries.
 *
 * A stored session may still only have `groupRef`; a `Tenant` or `Project`
 * scope never falls back to it, so a scope-less record is the only case that
 * reads the legacy field.
 */
function sessionGroupRefOf(session: AgentSessionUnified): { name: string; namespace?: string; cluster?: string; uid?: string } | undefined {
  const scope = session.spec.scope
  if (scope?.kind === 'Tenant' || scope?.kind === 'Project') return undefined
  if (scope?.kind === 'ResourceGroup') return scope.ref
  return session.spec.groupRef
}

function sessionClusterOf(session: AgentSessionUnified, fallback?: string): string | undefined {
  return session.spec.scope?.ref.cluster || sessionGroupRefOf(session)?.cluster || fallback || undefined
}

/**
 * 会话管理 — the independent three-level session surface.
 *
 * It lists sessions visible to the current caller split into own sessions,
 * manageable sessions (managers only) and the recycle bin. Row actions cover
 * the full lifecycle: connect one session to AI through the unified `/mcp`
 * entry, inspect the server-generated effective permissions, edit the config
 * in the four-step wizard, inspect the approval policy, clone, rebuild and
 * revoke.
 */
export function SessionsManagementView({
  api,
  ctx,
  scope,
  search,
  onNavigate,
}: {
  api: AgentApi
  ctx: Context
  scope: AgentScope
  search: string
  onNavigate: (path: string) => void
}) {
  const msg = useMessage()

  const params = new URLSearchParams(search)
  const groupName = params.get('group') || ''
  const groupMode = scope.restricted || params.get('view') === 'group'
  const { cluster, namespace } = scope
  const [pickerOpen, setPickerOpen] = useState(false)
  const groups = useQuery({
    queryKey: agentGroupsQueryKey(scope),
    queryFn: () => listGroupsForScope(api, scope),
    enabled: pickerOpen && !!cluster && (!!namespace || scope.allNamespaces),
    retry: false,
  })
  const group = useQuery({
    queryKey: ['agent', 'group', cluster, namespace, groupName],
    queryFn: () => api.getResourceGroup(namespace, groupName, cluster),
    enabled: Boolean(cluster && namespace && groupName),
    retry: false,
  })
  const showAll = () =>
    onNavigate(agentTabPath('sessions', search, { group: null, session: null, sessionUID: null, focus: null, view: null }))
  const openGroup = (ns: string, name: string, groupCluster = cluster) => onNavigate(agentGroupSessionsPath(search, ns, name, groupCluster))
  const gatewayApi = useMemo(() => new AgentEnvApi('/api/v1/agentenv', { onUnauthorized: () => ctx.auth.handleUnauthorized() }), [ctx])

  return (
    <div className="pb-20 xl:pr-20" data-test="agent-sessions-management">
      {cluster ? (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <Select
            aria-label={msg('按资源组管理会话')}
            placeholder={msg('按资源组管理会话')}
            className="w-72 max-w-full"
            showSearch={{ optionFilterProp: 'label' }}
            loading={groups.isFetching}
            onOpenChange={setPickerOpen}
            value={groupMode && groupName && namespace ? namespace + '/' + groupName : undefined}
            options={groups.data?.items.map((item) => {
              const value = (item.metadata.namespace || namespace) + '/' + item.metadata.name
              return { value, label: item.spec.displayName ? item.spec.displayName + ' · ' + value : value, group: item }
            })}
            onChange={(_, option) => {
              if (option && !Array.isArray(option)) {
                const item = option.group
                openGroup(item.metadata.namespace || namespace, item.metadata.name, item.spec.cluster)
              }
            }}
            notFoundContent={
              groups.isError ? userFacingError(groups.error) : groups.isLoading ? msg('正在读取资源组') : msg('没有可选的资源组')
            }
          />
          {groupMode && !scope.restricted ? <Button onClick={showAll}>{msg('查看全部会话')}</Button> : null}
        </div>
      ) : null}
      {groupMode && (!cluster || !namespace || !groupName) ? (
        <EmptyState text={cluster ? msg('请选择资源组以管理会话') : msg('请先选择集群')} />
      ) : groupMode && group.isError ? (
        <ErrorState title={msg('资源组加载失败')} description={userFacingError(group.error)} onRetry={() => void group.refetch()} />
      ) : groupMode && !group.data ? (
        <LoadingState text={msg('正在加载资源组')} />
      ) : (
        <UnifiedSessionsView
          key={groupMode ? [cluster, namespace, groupName, group.data?.metadata.uid].join('/') : 'all'}
          api={api}
          gatewayApi={gatewayApi}
          scope={scope}
          searchParams={params}
          restricted={Boolean(scope.restricted)}
          filterGroup={groupName ? { name: groupName, namespace } : undefined}
          group={groupMode ? group.data : undefined}
          onShowAll={showAll}
          onOpenGroup={openGroup}
        />
      )}
    </div>
  )
}

function UnifiedSessionsView({
  api,
  gatewayApi,
  scope,
  searchParams,
  restricted = false,
  filterGroup,
  group,
  onShowAll,
  onOpenGroup,
}: {
  api: AgentApi
  gatewayApi: AgentEnvApi
  scope: AgentScope
  searchParams: URLSearchParams
  /** A namespace-grain workspace: only its own groups, resource-group read-only sessions. */
  restricted?: boolean
  filterGroup?: { namespace: string; name: string }
  group?: ResourceGroup
  onShowAll: () => void
  onOpenGroup: (namespace: string, name: string, cluster?: string) => void
}) {
  const msg = useMessage()

  const auth = useAuthState()
  const queryClient = useQueryClient()
  const currentUser = auth.user?.AccountId || ''
  const manager = isAgentManager(auth.identities)
  const [selectedTab, setTab] = useState<SessionTab>()
  const narrow = useCompactLayout(340)
  const targetUID = searchParams.get('sessionUID')
  const [search, setSearch] = useState(() => searchParams.get('session') || '')
  const [wizard, setWizard] = useState<{
    mode: SessionWizardMode
    source?: AgentSessionUnified
    prepared?: { draftId: string; name?: string; ttl?: string; client?: string }
  } | null>(null)
  const [sandboxSession, setSandboxSession] = useState<AgentSessionUnified | null>(null)
  const [previewSession, setPreviewSession] = useState<AgentSessionUnified | null>(null)
  const [policySession, setPolicySession] = useState<AgentSessionUnified | null>(null)
  const [recordSession, setRecordSession] = useState<AgentSessionUnified | null>(null)
  const [revealed, setRevealed] = useState<{ name: string; token: string } | null>(null)

  const [waiting, setWaiting] = useState<{ name: string; namespace?: string; uid?: string; deadline: number }>()
  const sessionsQuery = useQuery({
    queryKey: ['agent', 'unified-sessions', restricted ? scope.cluster : '', restricted ? scope.namespace : ''],
    // A restricted workspace may only read the sessions of the one namespace it
    // is bound to; asking for an unscoped collection would cross that boundary.
    queryFn: () =>
      api.listAgentSessions(restricted && scope.cluster && scope.namespace ? { cluster: scope.cluster, namespace: scope.namespace } : {}),
    // Without both a cluster and a namespace a restricted workspace has no
    // legitimate collection to read, so it never falls back to an unscoped call.
    enabled: !restricted || Boolean(scope.cluster && scope.namespace),
    // The group view can change these sessions while this list is unmounted.
    staleTime: 0,
    refetchInterval: waiting ? 2500 : false,
    retry: false,
  })
  const sessions = useMemo(() => sessionsQuery.data?.items ?? [], [sessionsQuery.data])

  useEffect(() => {
    if (!waiting) return
    const target = sessions.find((s) =>
      waiting.uid ? s.metadata.uid === waiting.uid : s.metadata.name === waiting.name && s.metadata.namespace === waiting.namespace,
    )
    if (target?.status?.phase === 'Ready') {
      const readyTimer = window.setTimeout(() => {
        void message.success(waiting.name + ' ' + currentMessage('已就绪，可以接入 AI'))
        setWaiting(undefined)
      }, 0)
      return () => window.clearTimeout(readyTimer)
    }
    const timer = window.setTimeout(
      () => {
        setWaiting(undefined)
        void message.info(waiting.name + ' ' + currentMessage('仍未确认就绪，请刷新列表核对状态'))
      },
      Math.max(0, waiting.deadline - Date.now()),
    )
    return () => window.clearTimeout(timer)
  }, [waiting, sessions])
  const groupFiltered = useMemo(() => {
    if (!filterGroup?.name) return sessions
    const groupNamespace = filterGroup.namespace || scope.namespace || ''
    // A group-scoped page also pins the cluster and UID when it knows them, so
    // another cluster's same-name group cannot leak into the list.
    const groupCluster = group?.spec.cluster || scope.cluster || ''
    const groupUID = group?.metadata.uid || ''
    return sessions.filter((session) => {
      const ref = sessionGroupRefOf(session)
      if (!ref?.name || ref.name !== filterGroup.name) return false
      if (groupNamespace && ref.namespace && ref.namespace !== groupNamespace) return false
      if (groupCluster && ref.cluster && ref.cluster !== groupCluster) return false
      if (groupUID && ref.uid && ref.uid !== groupUID) return false
      return true
    })
  }, [sessions, filterGroup, group, scope.namespace, scope.cluster])

  const searched = useMemo(() => {
    const keyword = search.trim().toLowerCase()
    if (!keyword) return groupFiltered
    return groupFiltered.filter((session) => {
      const haystack = [
        session.metadata.name,
        sessionOwnerOf(session),
        sessionClusterOf(session, ''),
        session.metadata.namespace,
        session.spec.scope?.ref.namespace,
        session.spec.scope?.ref.name || '',
        session.spec.groupRef?.name || '',
        sessionScenarioText(session, msg),
      ]
        .join(' ')
        .toLowerCase()
      return haystack.includes(keyword)
    })
  }, [groupFiltered, search, msg])

  const { active, trashed } = useMemo(() => splitSessionBuckets(searched), [searched])
  const mine = active.filter((session) => sessionOwnerOf(session) === currentUser)
  const managed = active.filter((session) => sessionOwnerOf(session) !== currentUser)
  const matchesTarget = (session: AgentSessionUnified) => !!targetUID && session.metadata.uid === targetUID
  const tab = selectedTab ?? (trashed.some(matchesTarget) ? 'trash' : manager && managed.some(matchesTarget) ? 'managed' : 'mine')
  const visible =
    tab === 'trash'
      ? manager
        ? trashed
        : trashed.filter((session) => sessionOwnerOf(session) === currentUser)
      : tab === 'managed'
        ? manager
          ? managed
          : []
        : mine

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ['agent', 'unified-sessions'] })

  const issueToken = useMutation({
    mutationFn: (session: AgentSessionUnified) =>
      api.issueSessionToken(session.metadata.namespace || '', session.metadata.name, sessionClusterOf(session, scope.cluster)),
    onSuccess: ({ token }, session) => {
      setRevealed({ name: session.metadata.name, token })
      invalidate()
    },
    onError: (error) => void message.error(userFacingError(error)),
  })
  const revocation = useConsoleDraft('agent_session_revoke', {
    group: filterGroup?.name || '',
    cluster: group?.spec.cluster || scope.cluster || '',
    namespace: filterGroup?.namespace || scope.namespace || '',
  })
  const revoke = useMutation({
    mutationFn: (session: AgentSessionUnified) =>
      api.revokeSession(
        session.metadata.namespace || '',
        session.metadata.name,
        sessionClusterOf(session, scope.cluster),
        revocation?.fields.uid === session.metadata.uid ? revocation?.draftId : undefined,
      ),
    onSuccess: () => {
      void message.success(msg('会话已吊销，令牌立即失效并移入回收站'))
      invalidate()
    },
    onError: (error) => void message.error(userFacingError(error)),
  })

  const connectBlockedReason = (session: AgentSessionUnified): string | null => {
    const phase = session.status?.phase || 'Pending'
    if (phase === 'Ready') return null
    if (phase === 'Pending') return msg('会话还在准备中，就绪后才能接入 AI')
    if (phase === 'Expired') return msg('会话已过期，不能再签发令牌；请新建会话')
    if (phase === 'Revoked') return msg('会话已吊销，不能接入；请新建会话')
    return msg('只有就绪的会话可以接入 AI')
  }

  const createNamespace = filterGroup?.namespace || scope.namespace || ''
  const createCluster = group?.spec.cluster || scope.cluster || ''
  const createPermission = useAgentAccess({
    cluster: createCluster,
    namespace: createNamespace,
    verb: 'create',
    resource: 'agentsessions',
  })
  const updatePermission = useAgentAccess({
    cluster: createCluster,
    namespace: createNamespace,
    verb: 'patch',
    resource: 'agentsessions',
  })
  const createDenied = createPermission.data === false
  const updateDenied = updatePermission.data === false
  // A staged assistant draft only applies to the group and workspace it was
  // staged for; everything else is checked again inside the wizard.
  const prepared = useConsoleDraft('agent_session_create', {
    group: filterGroup?.name || '',
    cluster: createCluster,
    namespace: createNamespace,
  })

  const focused = previewSession || policySession || recordSession || visible.find(matchesTarget)
  useAssistantSelection({
    group: group?.metadata.name || focused?.spec.groupRef?.name,
    groupUID: group?.metadata.uid,
    session: focused?.metadata.name,
    sessionUID: focused?.metadata.uid,
    namespace: focused?.metadata.namespace || group?.metadata.namespace,
    cluster: focused ? sessionClusterOf(focused, createCluster) : group?.spec.cluster,
  })
  useOpenDraft(group && !createPermission.isFetching ? prepared : null, (prepared) => {
    if (!group) return
    if (wizard || createDenied || (prepared.fields.uid && prepared.fields.uid !== group.metadata.uid)) return
    setWizard({
      mode: 'create',
      prepared: { draftId: prepared.draftId, name: prepared.fields.session, ttl: prepared.fields.ttl, client: prepared.fields.client },
    })
  })
  const openWizard = (mode: SessionWizardMode, source?: AgentSessionUnified) => setWizard({ mode, source })

  const tabOptions = [
    { value: 'mine', label: msg('我的会话 ({{0}})', mine.length) },
    ...(manager ? [{ value: 'managed', label: msg('可管理会话 ({{0}})', managed.length) }] : []),
    {
      value: 'trash',
      label: msg(
        '回收站 ({{0}})',
        tab === 'trash'
          ? visible.length
          : manager
            ? trashed.length
            : trashed.filter((session) => sessionOwnerOf(session) === currentUser).length,
      ),
    },
  ]

  const actions = (session: AgentSessionUnified) => {
    const phase = session.status?.phase || 'Pending'
    const blocked = connectBlockedReason(session)
    const terminal = isSessionPhaseTerminal(phase)
    const owner = sessionOwnerOf(session) === currentUser
    const canRebuild = owner && terminal
    const select = (
      <Button
        size="small"
        type="link"
        icon={<KeyRound size={13} />}
        data-test={`session-connect-${session.metadata.name}`}
        disabled={Boolean(blocked) || issueToken.isPending}
        onClick={() => {
          if (!session.status?.tokenJTI) {
            issueToken.mutate(session)
            return
          }
          Modal.confirm({
            title: msg('重新签发令牌？'),
            content:
              [sessionClusterOf(session, scope.cluster), session.metadata.namespace, session.metadata.name].join(' / ') +
              (' ' + msg('的旧令牌将立即失效。原客户端需要更新配置。')),
            cancelText: msg('取消'),
            okText: msg('重新签发'),
            okButtonProps: { danger: true },
            onOk: () => issueToken.mutateAsync(session),
          })
        }}
      >
        {session.status?.tokenJTI ? msg('重新签发') : msg('接入 AI')}
      </Button>
    )
    // Configured only by the owner who also holds the patch permission; a
    // restricted workspace stays read-only.
    const canConfigure = owner && !updateDenied && !restricted
    const sandbox = session.spec.sandbox?.enabled
    const ready =
      sandbox &&
      owner &&
      phase === 'Ready' &&
      session.status?.sandboxNamespaceUID &&
      session.metadata.annotations?.['kubecube.io/sandbox-replica-uids'] &&
      Date.parse(session.status.expiresAt || '') > Date.now() &&
      (!session.status.sandboxExpiresAt || Date.parse(session.status.sandboxExpiresAt) > Date.now())
    const extraActions: MenuProps['items'] = [
      ...(ready
        ? [
            {
              key: 'sandbox',
              label: <span data-test={`open-sandbox-${session.metadata.name}`}>{msg('进入沙箱')}</span>,
              onClick: () => setSandboxSession(session),
            },
          ]
        : []),
      {
        key: 'effective',
        icon: <Eye size={13} />,
        label: <span data-test={`session-effective-${session.metadata.name}`}>{msg('查看有效权限')}</span>,
        onClick: () => setPreviewSession(session),
      },
      ...(canConfigure
        ? [
            {
              key: 'edit',
              icon: <Pencil size={13} />,
              label: <span data-test={`session-edit-${session.metadata.name}`}>{msg('编辑配置')}</span>,
              onClick: () => openWizard('edit', session),
            },
          ]
        : []),
      ...(sandbox
        ? []
        : [
            {
              key: 'approval',
              icon: <ShieldCheck size={13} />,
              label: <span data-test={`session-approval-${session.metadata.name}`}>{msg('查看审批策略')}</span>,
              onClick: () => setPolicySession(session),
            },
          ]),
      {
        key: 'records',
        icon: <ScrollText size={13} />,
        label: <span data-test={`session-records-${session.metadata.name}`}>{msg('查看操作记录')}</span>,
        onClick: () => setRecordSession(session),
      },
      ...(owner && !createDenied && !restricted
        ? [
            {
              key: 'clone',
              icon: <Copy size={13} />,
              label: <span data-test={`session-clone-${session.metadata.name}`}>{msg('克隆')}</span>,
              onClick: () => openWizard('clone', session),
            },
          ]
        : []),
      ...(canRebuild && !createDenied && !restricted
        ? [
            {
              key: 'rebuild',
              icon: <RotateCcw size={13} />,
              label: <span data-test={`session-rebuild-${session.metadata.name}`}>{msg('重建')}</span>,
              onClick: () => openWizard('rebuild', session),
            },
          ]
        : []),
    ]
    return (
      <div className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-1" data-test={`session-actions-${session.metadata.name}`}>
        {blocked ? (
          <Tooltip title={blocked}>
            <span className="inline-flex">{select}</span>
          </Tooltip>
        ) : (
          select
        )}
        <Dropdown menu={{ items: extraActions }} trigger={['click']} placement="bottomRight">
          <Button
            size="small"
            type="link"
            icon={<MoreHorizontal size={13} />}
            data-test={`session-more-${session.metadata.name}`}
            aria-label={msg('更多操作 {{0}}', session.metadata.name)}
          >
            {msg('更多')}
          </Button>
        </Dropdown>
        {!terminal ? (
          <Popconfirm
            title={msg('吊销会话 {{0}}？', session.metadata.name)}
            description={msg('吊销后该会话的令牌立即失效；记录会放入回收站保留用于审计。')}
            okText={msg('吊销')}
            okButtonProps={{ danger: true }}
            cancelText={msg('取消')}
            open={
              owner && revocation && revocation.fields.uid === session.metadata.uid && revocation.fields.session === session.metadata.name
                ? true
                : undefined
            }
            onCancel={() => {
              if (revocation) dismissDraft(revocation)
            }}
            onConfirm={() => {
              revoke.mutate(session)
              if (revocation) dismissDraft(revocation)
            }}
          >
            <Button
              size="small"
              type="link"
              danger
              icon={<Trash2 size={13} />}
              data-test={`session-revoke-${session.metadata.name}`}
              disabled={!owner}
            >
              {msg('吊销')}
            </Button>
          </Popconfirm>
        ) : null}
      </div>
    )
  }

  return (
    <>
      {sessionsQuery.isError ? (
        <Alert
          className="mb-3"
          type="error"
          showIcon
          title={msg('会话列表加载失败')}
          description={userFacingError(sessionsQuery.error)}
          action={
            <Button size="small" onClick={() => void sessionsQuery.refetch()}>
              {msg('重试')}
            </Button>
          }
        />
      ) : null}
      {filterGroup?.name ? (
        <Alert
          className="mb-3"
          type="info"
          showIcon
          title={msg('仅显示资源组 {{0}} 的会话', filterGroup.name)}
          description={
            group?.spec.displayName
              ? `${group.spec.displayName}（${filterGroup.namespace || scope.namespace || ''}/${filterGroup.name}）`
              : msg('当前列表已按资源组筛选。')
          }
          action={
            restricted ? null : (
              <Button
                size="small"
                onClick={() => {
                  setSearch('')
                  onShowAll()
                }}
              >
                {msg('查看全部会话')}
              </Button>
            )
          }
        />
      ) : null}
      {createDenied ? (
        <Alert
          className="mb-3"
          type="warning"
          showIcon
          title={msg('没有新建会话的权限')}
          description={restricted ? msg('当前账号不能在该资源组中新建只读会话，请联系空间管理员。') : sessionCreateDenied(createNamespace)}
          action={
            <Button size="small" loading={createPermission.isFetching} onClick={() => void createPermission.refetch()}>
              {msg('重新检查')}
            </Button>
          }
        />
      ) : null}
      <Panel>
        <PanelToolbar
          start={
            <div className="min-w-0">
              <Typography.Text strong>{msg('会话管理')}</Typography.Text>
              <div className="text-xs text-ink-weak">
                {msg('会话默认继承管理员策略。可以在向导中覆盖审批规则和决策时限，清空后恢复继承。')}
              </div>
              <div className="text-xs text-ink-weak">
                {tab === 'trash'
                  ? msg('保留审计记录，可重建新会话，原凭证无法恢复。')
                  : tab === 'managed'
                    ? msg('仅所有者可以吊销会话。')
                    : msg('已有令牌重新签发后，原客户端需更新配置。')}
              </div>
              <div className="mt-1 text-xs text-ink-weak">
                {msg(
                  '一个会话对应一份 AI 接入配置。租户级、项目级、资源组级分别创建会话，权限互不继承；点击「接入 AI」签发一次性令牌并只生成一个资源 MCP 入口。',
                )}
              </div>
            </div>
          }
          end={
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Input
                allowClear
                size="small"
                className="!w-56 min-w-0 max-w-full"
                aria-label={msg('搜索会话名称、所有者或范围')}
                placeholder={narrow ? msg('会话名称、所有者或范围') : msg('搜索会话名称、所有者或范围')}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                data-test="session-search"
              />
              <Button
                size="small"
                icon={<RefreshCw size={14} />}
                loading={sessionsQuery.isFetching}
                onClick={() => void sessionsQuery.refetch()}
              >
                {msg('刷新')}
              </Button>
              <Button
                size="small"
                type="primary"
                icon={<Plus size={14} />}
                data-test="create-session"
                disabled={createDenied}
                title={createDenied ? msg('当前账号没有新建会话的权限') : undefined}
                onClick={() => openWizard('create')}
              >
                {msg('新建会话')}
              </Button>
            </div>
          }
        />
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line-soft px-3 py-2">
          {narrow ? (
            <Select
              aria-label={msg('会话列表')}
              className="w-full"
              value={tab}
              options={tabOptions}
              onChange={(value) => setTab(value as SessionTab)}
              data-test="session-tabs"
            />
          ) : (
            <Segmented
              size="small"
              value={tab}
              options={tabOptions}
              onChange={(value) => setTab(value as SessionTab)}
              data-test="session-tabs"
            />
          )}
          <Typography.Text type="secondary" className="text-xs">
            {manager
              ? msg('管理员可查看并处理可见会话；编辑、克隆与重建仍仅限会话所有者。')
              : msg('这里只显示你的会话与回收站；他人会话不可见。')}
          </Typography.Text>
        </div>
        {sessionsQuery.isLoading ? (
          <div className="p-6">
            <LoadingState text={msg('正在读取会话')} />
          </div>
        ) : visible.length === 0 ? (
          <div className="p-6">
            <EmptyState
              text={
                search.trim()
                  ? msg('没有匹配的会话，请清除搜索条件')
                  : tab === 'trash'
                    ? msg('回收站为空')
                    : tab === 'managed'
                      ? msg('没有可管理的其他会话')
                      : msg('还没有会话；点击「新建会话」通过四步向导创建第一个会话')
              }
            />
          </div>
        ) : (
          <Table<AgentSessionUnified>
            rowKey={(session) => session.metadata.uid || `${session.metadata.namespace || ''}/${session.metadata.name}`}
            dataSource={visible}
            rowClassName={(session) => (matchesTarget(session) ? 'bg-brand-soft' : '')}
            pagination={false}
            size="small"
            scroll={{ x: 1180 }}
            data-test="session-table"
            columns={[
              {
                title: msg('会话名称'),
                key: 'name',
                width: 210,
                render: (_, session) => (
                  <div className="min-w-0">
                    <Typography.Text strong className="break-all">
                      {session.metadata.name}
                    </Typography.Text>
                    <div className="mt-1 flex flex-wrap items-center gap-1 text-xs text-ink-weak">
                      <Tag>{sessionOwnerOf(session) || '—'}</Tag>
                      {session.spec.owner?.client ? <span>{session.spec.owner.client}</span> : null}
                    </div>
                  </div>
                ),
              },
              {
                title: msg('级别 / 作用范围'),
                key: 'scope',
                width: 180,
                render: (_, session) => {
                  const ref = sessionGroupRefOf(session)
                  const refName = ref?.name || ''
                  // A tenant or project session has no group reference but still
                  // names its scope, so the level line reads the scope first.
                  const scopeName = session.spec.scope?.ref.name || refName
                  const refNamespace = ref?.namespace || session.metadata.namespace || ''
                  return (
                    <div>
                      <div>
                        {SESSION_SCOPE_LEVEL_LABELS[session.spec.scope?.kind || 'ResourceGroup']} · {scopeName || '—'}
                        {refName ? (
                          <Button
                            size="small"
                            type="link"
                            onClick={() => onOpenGroup(refNamespace, refName, sessionClusterOf(session, scope.cluster))}
                          >
                            {msg('管理组内会话')}
                          </Button>
                        ) : null}
                        <div>
                          {sessionClusterOf(session, '') || msg('跨集群')} / {refNamespace || '—'}
                        </div>
                      </div>
                      <div className="mt-1 text-xs text-ink-weak">{sessionSelectionText(session)}</div>
                    </div>
                  )
                },
              },
              {
                title: msg('使用场景 / 能力'),
                key: 'scenario',
                width: 190,
                render: (_, session) => {
                  const summary = session.spec.sandbox?.enabled ? '' : sessionApprovalRuleSummary(session.spec.approval)
                  return (
                    <div>
                      <div>{sessionScenarioText(session)}</div>
                      {summary && <div className="mt-1 text-xs text-ink-weak">{summary}</div>}
                      <div className="mt-1 flex flex-wrap gap-1">
                        {(session.spec.capabilities || []).map((capability) => (
                          <Tag key={capability}>{SESSION_CAPABILITY_LABELS[capability] || capability}</Tag>
                        ))}
                      </div>
                    </div>
                  )
                },
              },
              {
                title: msg('有效期'),
                key: 'ttl',
                width: 130,
                render: (_, session) => {
                  const { label, expiresAt } = sessionLifetime(session)
                  return (
                    <div>
                      <div>{label}</div>
                      {expiresAt ? (
                        <div className="mt-1 text-xs text-ink-weak">
                          {msg('到期')} {fromNow(expiresAt)}
                        </div>
                      ) : null}
                    </div>
                  )
                },
              },
              {
                title: msg('状态'),
                key: 'phase',
                width: 100,
                render: (_, session) => {
                  const phase = session.status?.phase || 'Pending'
                  return (
                    <StatusBadge status={phase} tone={PHASE_TONES[phase] || 'neutral'}>
                      {sessionPhaseLabel(phase)}
                    </StatusBadge>
                  )
                },
              },
              {
                title: msg('操作'),
                key: 'actions',
                width: 360,
                fixed: 'right',
                render: (_, session) => actions(session),
              },
            ]}
          />
        )}
      </Panel>
      {wizard ? (
        <SessionWizard
          api={api}
          gatewayApi={gatewayApi}
          gatewayRoles={auth.identities}
          scope={scope}
          group={group}
          mode={wizard.mode}
          sourceSession={wizard.source}
          draftPrefill={wizard.prepared}
          existingNames={sessions.map((session) => session.metadata.name)}
          currentUser={currentUser}
          onClose={() => setWizard(null)}
          onCreated={(created) => {
            // Creating a session never issues a token: the owner connects
            // through the list action once it reports Ready.
            setWaiting({ ...created.metadata, deadline: Date.now() + 35000 })
            setWizard(null)
            invalidate()
          }}
          onUpdated={() => {
            setWizard(null)
            invalidate()
          }}
        />
      ) : null}
      {sandboxSession && (
        <SandboxDrawer
          api={api}
          session={sandboxSession}
          cluster={sessionClusterOf(sandboxSession, scope.cluster)}
          onClose={() => setSandboxSession(null)}
          onRecords={() => setRecordSession(sandboxSession)}
        />
      )}
      {previewSession ? (
        <SessionEffectivePermissionsDialog
          api={api}
          session={previewSession}
          cluster={sessionClusterOf(previewSession, scope.cluster)}
          onClose={() => setPreviewSession(null)}
        />
      ) : null}
      {policySession ? <SessionApprovalPolicyDialog session={policySession} onClose={() => setPolicySession(null)} /> : null}
      {recordSession ? <SessionRecordDialog session={recordSession} onClose={() => setRecordSession(null)} /> : null}
      {revealed ? (
        <McpOnboardingDialog
          open
          title={msg('接入 AI · {{0}}', revealed.name)}
          description={msg(
            '令牌只属于当前会话；平台只保存 jti，关闭后不能恢复明文。资源 MCP 统一使用同一个 /mcp 入口与这一次性令牌，不再需要单独的环境 MCP 入口。',
          )}
          endpoint={agentMcpEndpoint(window.location.origin)}
          token={revealed.token}
          configs={agentResourceMcpClientConfigs(agentMcpEndpoint(window.location.origin), revealed.token)}
          onClose={() => setRevealed(null)}
        />
      ) : null}
    </>
  )
}

function SessionEffectivePermissionsDialog({
  api,
  session,
  cluster,
  onClose,
}: {
  api: AgentApi
  session: AgentSessionUnified
  cluster?: string
  onClose: () => void
}) {
  const msg = useMessage()

  const namespace = session.metadata.namespace || ''
  const query = useQuery({
    queryKey: ['agent', 'session-effective', cluster || '', namespace, session.metadata.name, session.metadata.uid],
    staleTime: 0,
    gcTime: 0,
    queryFn: () => api.getAgentSessionEffectivePermissions(namespace, session.metadata.name, cluster),
    retry: false,
  })
  return (
    <Modal
      open
      title={msg('有效权限 · {{0}}', session.metadata.name)}
      onCancel={onClose}
      width={860}
      footer={<Button onClick={onClose}>{msg('关闭')}</Button>}
      data-test="session-effective-dialog"
    >
      <div className="grid gap-3">
        <Typography.Text type="secondary" className="text-xs">
          {msg('以下内容由后端依据当前会话、资源组与上级限制实时计算；前端不自行推导。')}
        </Typography.Text>
        {session.spec.sandbox?.enabled && query.data && !query.isError && (
          <Alert
            type="info"
            showIcon
            title={query.data.tools?.includes('sandbox_apply') ? msg('就绪后可直接操作沙箱业务资源，无需审批') : msg('当前未开放沙箱写入')}
            description={
              query.data.selection?.mode === 'Explicit' && query.data.selection.resources?.length
                ? msg('外部仅允许读取所选资源，实际访问受当前权限限制。禁止外部写入。')
                : msg('未授权外部读取。禁止外部写入。')
            }
          />
        )}
        {(!session.spec.sandbox?.enabled || !query.isSuccess || !!query.data?.selection?.resources?.length) && (
          <SessionEffectivePreview
            preview={query.data}
            loading={query.isFetching}
            error={query.error ? userFacingError(query.error) : ''}
            onRetry={() => void query.refetch()}
          />
        )}
      </div>
    </Modal>
  )
}

function SessionApprovalPolicyDialog({ session, onClose }: { session: AgentSessionUnified; onClose: () => void }) {
  const msg = useMessage()

  const approval = session.spec.approval
  const kindRules = approval?.kindRules || []
  const resourceRules = approval?.resourceRules || []
  return (
    <Modal
      open
      title={msg('审批策略 · {{0}}', session.metadata.name)}
      onCancel={onClose}
      width={860}
      footer={<Button onClick={onClose}>{msg('关闭')}</Button>}
      data-test="session-approval-dialog"
    >
      <div className="grid gap-3">
        {session.spec.agentEnvGateway ? (
          <>
            <GatewaySummary gateway={session.spec.agentEnvGateway} />
            <Typography.Text type="secondary">
              {msg('网关专属工具仍按白名单授权；环境 Shell、文件、浏览器等操作沿用下列会话审批规则。')}
            </Typography.Text>
          </>
        ) : null}
        <Alert
          type="info"
          showIcon
          title={msg('策略按资源类型与具体资源拆分，规则优先级固定')}
          description={msg('在权限和强制限制内，依次匹配具体资源、资源类型、会话默认和管理员策略。匹配的禁止规则优先。')}
        />
        <div className="flex flex-wrap items-center gap-2">
          <Typography.Text strong>{msg('默认审批方式')}</Typography.Text>
          <StatusBadge tone="info">
            {approval?.defaultAction
              ? SESSION_APPROVAL_ACTION_LABELS[
                  compatibleApproval(approval.defaultAction, session.spec.capabilities?.includes('helm') ? 'HelmRelease' : undefined)
                ]
              : msg('继承管理员默认')}
          </StatusBadge>
          <Tag>{SESSION_SCOPE_LEVEL_LABELS[session.spec.scope?.kind || 'ResourceGroup']}</Tag>
          <Tag>{sessionScopeText(session)}</Tag>
        </div>
        <div>
          <Typography.Text strong>{msg('按资源类型规则')}</Typography.Text>
          {kindRules.length ? (
            <ul className="mt-1 grid gap-1 p-0 text-sm" data-test="session-approval-kind-rules">
              {kindRules.map((rule, index) => (
                <li key={`${rule.kind}-${rule.action}-${index}`} className="list-none rounded-md border border-line-soft px-2 py-1">
                  <Tag>{rule.kind}</Tag>
                  <span>
                    {(rule.operations || []).length
                      ? (rule.operations || [])
                          .map((operation) => SESSION_APPROVAL_OPERATION_LABELS[operation] || operation)
                          .join(msg('、'))
                      : msg('全部操作')}
                  </span>
                  <span className="ml-2 text-ink-weak">
                    → {SESSION_APPROVAL_ACTION_LABELS[compatibleApproval(rule.action, rule.kind)] || rule.action}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <Typography.Text type="secondary" className="ml-2 text-xs">
              {msg('未配置类型规则')}
            </Typography.Text>
          )}
        </div>
        <div>
          <Typography.Text strong>{msg('具体资源例外')}</Typography.Text>
          {resourceRules.length ? (
            <ul className="mt-1 grid gap-1 p-0 text-sm" data-test="session-approval-resource-rules">
              {resourceRules.map((rule, index) => (
                <li key={`${rule.uid}-${rule.action}-${index}`} className="list-none rounded-md border border-line-soft px-2 py-1">
                  <Tag>{rule.kind || msg('资源')}</Tag>
                  <span>
                    {rule.name || '—'} · UID {rule.uid}
                  </span>
                  <span className="ml-2 text-ink-weak">
                    {(rule.operations || []).length
                      ? (rule.operations || [])
                          .map((operation) => SESSION_APPROVAL_OPERATION_LABELS[operation] || operation)
                          .join(msg('、'))
                      : msg('全部操作')}{' '}
                    → {SESSION_APPROVAL_ACTION_LABELS[compatibleApproval(rule.action, rule.kind)] || rule.action}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <Typography.Text type="secondary" className="ml-2 text-xs">
              {msg('未配置具体资源例外')}
            </Typography.Text>
          )}
        </div>
        {approval?.decisionTimeout ? (
          <Alert
            type="info"
            showIcon
            title={msg('决策时限 {{0}}', approval.decisionTimeout)}
            description={msg('该时限覆盖本会话提交的每次修改申请；未设置时沿用管理员配置的时限。')}
          />
        ) : null}
      </div>
    </Modal>
  )
}

function SessionRecordDialog({ session, onClose }: { session: AgentSessionUnified; onClose: () => void }) {
  const msg = useMessage()

  const status = session.status
  const { label, expiresAt } = sessionLifetime(session)
  return (
    <Modal
      open
      title={msg('操作记录 · {{0}}', session.metadata.name)}
      onCancel={onClose}
      width={680}
      footer={<Button onClick={onClose}>{msg('关闭')}</Button>}
      data-test="session-record-dialog"
    >
      <div className="grid gap-2 text-sm">
        <div>
          <Typography.Text type="secondary">{msg('创建时间：')}</Typography.Text>
          {formatDate(session.metadata.creationTimestamp)}
        </div>
        <div>
          <Typography.Text type="secondary">{msg('当前状态：')}</Typography.Text>
          {sessionPhaseLabel(status?.phase || 'Pending')}
        </div>
        <div>
          <Typography.Text type="secondary">{msg('调用次数：')}</Typography.Text>
          {status?.actions ?? 0}
        </div>
        <div>
          <Typography.Text type="secondary">{msg('最近使用：')}</Typography.Text>
          {status?.lastUsedAt ? formatDate(status.lastUsedAt) : msg('尚未使用')}
        </div>
        <div>
          <Typography.Text type="secondary">{msg('到期时间：')}</Typography.Text>
          {expiresAt ? formatDate(expiresAt) : label}
        </div>
        <div>
          <p>
            {msg('审计条件 sessionUID ·')}{' '}
            <Typography.Text copyable={!!session.metadata.uid}>{session.metadata.uid || msg('未提供')}</Typography.Text>
          </p>
          <Typography.Text type="secondary">{msg('令牌签发：')}</Typography.Text>
          {status?.tokenJTI ? msg('已签发（平台仅保存 jti）') : msg('尚未签发')}
        </div>
        <Alert
          type="info"
          showIcon
          title={msg('详细调用与审批记录请在操作审计中检索')}
          description={msg(
            '会话自身的调用计数与最近使用时间展示在这里；具体工具调用、拒绝原因、申请人、审批人与执行证据由平台审计记录保存，并按会话身份可追溯。',
          )}
        />
      </div>
    </Modal>
  )
}
