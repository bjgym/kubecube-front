import { stageDraft } from '@/domain/console-draft'
import { createPlatformMcpTransport } from '../domain/transport'
import { msg, useMessage } from '@/shell/i18n/messages'
import type { Context } from '@deepseek-ai/cordis'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Modal, Space, Table, Typography, message } from 'antd'
import type { TableColumnsType } from 'antd'
import { Bot, Boxes, Plus, RefreshCw } from 'lucide-react'
import { useMemo, useState, useEffect } from 'react'
import { absoluteMcpEndpoint, mcpClientConfigs } from '@/domain/mcp-client-configs'
import { useAuthState } from '@/shell/auth-service'
import { PageHeader } from '@/shell/components/PageHeader'
import { EmptyState, ErrorState, StatusBadge, type Tone } from '@/shell/components/feedback'
import { Panel, PanelToolbar, SectionTitle } from '@/shell/components/primitives'
import { useFeatureState } from '@/shell/feature-service'
import { useCompactLayout } from '@/shell/use-media-query'
import { PlatformMcpApi } from '../domain/api'
import { grantStatus, type PlatformGrantStatus } from '../domain/assistant'
import type { PlatformMcpCapability, PlatformMcpCreatedGrant, PlatformMcpGrant, PlatformMcpGrantInput } from '../domain/types'
import { McpOnboardingDialog } from '../../shared/McpOnboardingDialog'
import { GrantCreateModal } from './GrantCreateModal'

function formatDate(value?: string): string {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { hour12: false })
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function toolsLabel(grant: PlatformMcpGrant): string {
  const tools = grant.tools ?? []
  if (!tools.length) return msg('全部可授权能力')
  return `${tools.slice(0, 3).join(msg('、'))}${tools.length > 3 ? ' ' + msg('等 {{0}} 项', tools.length) : ''}`
}

const grantStatusMeta: Record<PlatformGrantStatus, { label: string; tone: Tone }> = {
  active: {
    get label() {
      return msg('有效')
    },
    tone: 'success',
  },
  expired: {
    get label() {
      return msg('已过期')
    },
    tone: 'warning',
  },
  revoked: {
    get label() {
      return msg('已吊销')
    },
    tone: 'danger',
  },
}

function grantTools(row: PlatformMcpGrant) {
  return (
    <details>
      <summary className="cursor-pointer">{toolsLabel(row)}</summary>
      <Typography.Text copyable>{row.id}</Typography.Text>
      <div className="break-all">{row.tools?.join(msg('、')) || msg('全部可授权能力')}</div>
    </details>
  )
}

function grantBadge(row: PlatformMcpGrant) {
  const meta = grantStatusMeta[grantStatus(row)]
  return <StatusBadge tone={meta.tone}>{meta.label}</StatusBadge>
}

const grantColumns: TableColumnsType<PlatformMcpGrant> = [
  {
    get title() {
      return msg('客户端')
    },
    dataIndex: 'client',
    key: 'client',
    render: (value: string, row) => (
      <div className="min-w-0">
        <div className="font-medium text-ink">{value}</div>
        {row.description ? <div className="text-xs text-ink-weak">{row.description}</div> : null}
      </div>
    ),
  },
  {
    get title() {
      return msg('授权能力')
    },
    key: 'tools',
    render: (_value, row) => grantTools(row),
  },
  {
    get title() {
      return msg('创建时间')
    },
    dataIndex: 'createdAt',
    key: 'createdAt',
    render: (value: string) => formatDate(value),
  },
  {
    get title() {
      return msg('有效期至')
    },
    dataIndex: 'expiresAt',
    key: 'expiresAt',
    render: (value: string) => formatDate(value),
  },
  {
    get title() {
      return msg('状态')
    },
    key: 'status',
    render: (_value, row) => grantBadge(row),
  },
]

function accessBadge(row: PlatformMcpCapability) {
  return <StatusBadge tone={row.readOnly ? 'info' : 'warning'}>{row.readOnly ? msg('只读') : msg('可写')}</StatusBadge>
}

function grantability(row: PlatformMcpCapability) {
  if (row.assistantOnly) return <StatusBadge tone="neutral">{msg('仅助手')}</StatusBadge>
  return row.grantable ? (
    <StatusBadge tone="success">{msg('可授权')}</StatusBadge>
  ) : (
    <StatusBadge tone="neutral">{msg('不可授权')}</StatusBadge>
  )
}

const compactCapabilities: TableColumnsType<PlatformMcpCapability> = [
  {
    get title() {
      return msg('能力与外部授权')
    },
    key: 'capability',
    render: (_, row) => (
      <div className="grid grid-cols-1 gap-1 [overflow-wrap:anywhere]">
        <strong>{row.title || row.name}</strong>
        {row.title && row.title !== row.name ? <code className="text-xs text-ink-weak">{row.name}</code> : null}
        <div className="flex flex-wrap gap-1.5">
          {accessBadge(row)}
          {grantability(row)}
        </div>
      </div>
    ),
  },
]

const capabilityColumns: TableColumnsType<PlatformMcpCapability> = [
  {
    get title() {
      return msg('能力')
    },
    key: 'title',
    render: (_value, row) => <span className="text-ink">{row.title || row.name}</span>,
  },
  {
    get title() {
      return msg('标识')
    },
    dataIndex: 'name',
    key: 'name',
    render: (value: string) => <Typography.Text code>{value}</Typography.Text>,
  },
  {
    get title() {
      return msg('类型')
    },
    key: 'type',
    render: (_value, row) => accessBadge(row),
  },
  {
    get title() {
      return msg('外部授权')
    },
    key: 'grantable',
    render: (_value, row) => grantability(row),
  },
]

export function PlatformMcpPage({ ctx, api }: { ctx: Context; api?: PlatformMcpApi }) {
  const msg = useMessage()

  const client = useMemo(() => api ?? new PlatformMcpApi(), [api])
  const compact = useCompactLayout(860)
  const auth = useAuthState()
  const features = useFeatureState()
  const queryClient = useQueryClient()
  const [createOpen, setCreateOpen] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)
  const [created, setCreated] = useState<PlatformMcpCreatedGrant | null>(null)

  useEffect(() => {
    const account = auth.user?.AccountId
    const ref = sessionStorage.getItem('platform-mcp-handoff')
    if (!account || !ref) return
    sessionStorage.removeItem('platform-mcp-handoff')
    const consume = createPlatformMcpTransport()
    void consume<{ draftId: string; action: string; consolePath: string; fields: Record<string, string>; target: Record<string, string> }>({
      url: '/api/v1/cube/platformmcp/handoffs/consume',
      method: 'POST',
      data: { ref },
    })
      .then(async (draft) => {
        if (ctx.auth.user?.AccountId !== account || location.pathname !== '/settings/platform-mcp') return
        const path = draft.consolePath
        if (!path?.startsWith('/') || path.startsWith('//')) throw new Error()
        if ((await ctx.router.navigate(path, { preserveQuery: false })) && ctx.auth.user?.AccountId === account)
          stageDraft(account, path, draft.action, { ...draft.target, ...draft.fields }, draft.draftId)
      })
      .catch(() => void message.error(msg('无法打开草稿，请检查登录账号、权限和链接有效期')))
  }, [ctx, auth.user?.AccountId, msg])

  const grantsQuery = useQuery({
    queryKey: ['platformmcp', 'grants'],
    queryFn: ({ signal }) => client.listGrants(signal),
  })
  const capabilitiesQuery = useQuery({
    queryKey: ['platformmcp', 'capabilities'],
    queryFn: ({ signal }) => client.capabilities(signal),
  })

  const createMutation = useMutation({
    mutationFn: (input: PlatformMcpGrantInput) => client.createGrant(input),
    onSuccess: async (result) => {
      setCreateError(null)
      setCreateOpen(false)
      setCreated(result)
      void message.success(msg('平台 MCP 授权已创建'))
      await queryClient.invalidateQueries({ queryKey: ['platformmcp', 'grants'] })
    },
    onError: (error) => setCreateError(errorMessage(error)),
  })

  const revokeMutation = useMutation({
    mutationFn: (grant: PlatformMcpGrant) => client.revokeGrant(grant.id),
    onSuccess: async (grant) => {
      void message.success(msg('已吊销 {{0}} 的平台 MCP 授权', grant.client))
      await queryClient.invalidateQueries({ queryKey: ['platformmcp', 'grants'] })
    },
    onError: (error) => {
      void message.error(msg('吊销授权失败：{{0}}', errorMessage(error)))
    },
  })

  const grants = grantsQuery.data?.items ?? []
  const capabilities = capabilitiesQuery.data?.items ?? []
  const owner = auth.user?.AccountDisplayName || auth.user?.AccountId || msg('当前账号')
  const endpoint = typeof window === 'undefined' ? '/mcp/platform' : absoluteMcpEndpoint('/mcp/platform', window.location.origin)

  const refresh = () => {
    void grantsQuery.refetch()
    void capabilitiesQuery.refetch()
  }

  const openCreate = () => {
    setCreateError(null)
    createMutation.reset()
    setCreateOpen(true)
  }

  const confirmRevoke = (grant: PlatformMcpGrant) => {
    Modal.confirm({
      title: msg('吊销平台 MCP 授权'),
      content: (
        <div className="grid gap-2">
          <Typography.Text>
            {msg('客户端：')} <strong>{grant.client}</strong>
          </Typography.Text>
          <Typography.Text>
            {msg('授权 ID：')} {grant.id}
          </Typography.Text>
          <Typography.Text type="secondary">
            {msg('吊销后外部客户端的下一次调用立即失效。该操作只影响平台 MCP，不会影响资源组会话或智能体环境。')}
          </Typography.Text>
        </div>
      ),
      okText: msg('吊销授权'),
      cancelText: msg('取消'),
      okButtonProps: { danger: true },
      onOk: () => {
        revokeMutation.mutate(grant)
      },
    })
  }

  const revoke = (row: PlatformMcpGrant) =>
    grantStatus(row) === 'active' ? (
      <Button type="link" danger size="small" onClick={() => confirmRevoke(row)}>
        {msg('吊销')}
      </Button>
    ) : null
  const compactGrants: TableColumnsType<PlatformMcpGrant> = [
    {
      title: msg('客户端与授权'),
      key: 'grant',
      render: (_, row) => (
        <div className="grid grid-cols-1 gap-1.5 [overflow-wrap:anywhere]">
          <div className="flex flex-wrap items-center gap-2">
            <strong>{row.client}</strong>
            {grantBadge(row)}
            {revoke(row)}
          </div>
          {row.description ? <span className="text-xs text-ink-weak">{row.description}</span> : null}
          {grantTools(row)}
          <span className="text-xs text-ink-weak">
            {msg('创建时间 ·')} {formatDate(row.createdAt)}
          </span>
          <span className="text-xs text-ink-weak">
            {msg('有效期至 ·')} {formatDate(row.expiresAt)}
          </span>
        </div>
      ),
    },
  ]
  const columns: TableColumnsType<PlatformMcpGrant> = [
    ...grantColumns,
    {
      title: msg('操作'),
      key: 'actions',
      width: 96,
      render: (_value, row) => revoke(row) ?? <span className="text-xs text-ink-weak">—</span>,
    },
  ]

  return (
    <div data-test="platform-mcp-page" className="[overflow-wrap:anywhere]">
      <PageHeader
        breadcrumbs={[msg('个人中心'), msg('MCP 接入')]}
        title={msg('平台 MCP 授权')}
        description={msg('管理当前账号的平台 MCP 外部客户端授权；这里签发的令牌只用于 /mcp/platform，并按当前用户的实时平台 RBAC 校验。')}
        actions={
          <>
            <Button icon={<RefreshCw size={14} />} loading={grantsQuery.isFetching || capabilitiesQuery.isFetching} onClick={refresh}>
              {msg('刷新')}
            </Button>
            <Button type="primary" icon={<Plus size={14} />} onClick={openCreate} data-test="platform-mcp-create">
              {msg('新建授权')}
            </Button>
          </>
        }
      />

      <Alert
        className="!mb-4"
        type="info"
        showIcon
        title={msg('平台 MCP 与资源 MCP 相互隔离')}
        description={msg(
          '平台授权按当前用户的实时平台 RBAC 执行，不能使用资源组会话权限；资源组会话令牌（aud=mcp）也不能用于平台 MCP。正常的环境、模板和网关仍从智能体环境手工管理入口进入。',
        )}
      />
      <Space wrap className="mb-4">
        {features.features.agentenv ? (
          <Button
            icon={<Bot size={14} />}
            onClick={() => void ctx.router.navigate('/control/agentenv/environments')}
            data-test="platform-mcp-manual-agentenv"
          >
            {msg('智能体环境手工管理')}
          </Button>
        ) : null}
        {features.features.mcp && ctx.policy?.canAccessPath('/control/agent/sessions') && (
          <Button onClick={() => void ctx.router.navigate('/control/agent/sessions')}>{msg('查看所有会话')}</Button>
        )}
        {features.features.mcp ? (
          <Button
            icon={<Boxes size={14} />}
            onClick={() => void ctx.router.navigate('/control/agent/resource-groups')}
            data-test="platform-mcp-resource-groups"
          >
            {msg('管理资源组')}
          </Button>
        ) : null}
      </Space>

      {grantsQuery.isError ? (
        <div className="mb-4">
          <ErrorState
            title={msg('平台 MCP 授权加载失败')}
            description={errorMessage(grantsQuery.error)}
            onRetry={() => void grantsQuery.refetch()}
          />
        </div>
      ) : null}

      <Panel>
        <PanelToolbar
          start={<SectionTitle>{msg('已授权客户端')}</SectionTitle>}
          end={<Typography.Text type="secondary">{msg('当前用户：{{0}} · {{1}} 个授权', owner, grants.length)}</Typography.Text>}
        />
        <Table
          rowKey="id"
          loading={grantsQuery.isLoading}
          columns={compact ? compactGrants : columns}
          tableLayout={compact ? 'fixed' : undefined}
          dataSource={grants}
          scroll={compact ? undefined : { x: 840 }}
          pagination={{ pageSize: 10, hideOnSinglePage: true, simple: compact }}
          locale={{
            emptyText: (
              <EmptyState
                text={msg('暂无平台 MCP 授权')}
                hint={msg('创建授权后，外部客户端可使用一次性令牌调用平台 MCP。资源会话令牌不在此处管理。')}
              />
            ),
          }}
        />
      </Panel>

      <Panel className="mt-4">
        <PanelToolbar
          start={<SectionTitle>{msg('可用平台能力')}</SectionTitle>}
          end={<Typography.Text type="secondary">{msg('助手专用工具不能授予外部客户端')}</Typography.Text>}
        />
        {capabilitiesQuery.isError ? (
          <div className="p-4">
            <ErrorState
              title={msg('平台能力加载失败')}
              description={errorMessage(capabilitiesQuery.error)}
              onRetry={() => void capabilitiesQuery.refetch()}
            />
          </div>
        ) : (
          <Table
            rowKey="name"
            loading={capabilitiesQuery.isLoading}
            columns={compact ? compactCapabilities : capabilityColumns}
            tableLayout={compact ? 'fixed' : undefined}
            dataSource={capabilities}
            scroll={compact ? undefined : { x: 720 }}
            pagination={{ pageSize: 10, hideOnSinglePage: true, simple: compact }}
            locale={{
              emptyText: (
                <EmptyState
                  text={msg('暂无可用平台能力')}
                  hint={msg('平台 MCP 服务声明工具后会在这里出现；助手专用工具只展示给控制台助手。')}
                />
              ),
            }}
          />
        )}
      </Panel>

      <GrantCreateModal
        onRetry={() => void capabilitiesQuery.refetch()}
        open={createOpen}
        capabilities={capabilities}
        capabilitiesLoading={capabilitiesQuery.isLoading}
        capabilitiesError={capabilitiesQuery.isError ? errorMessage(capabilitiesQuery.error) : null}
        submitting={createMutation.isPending}
        error={createError}
        onCancel={() => setCreateOpen(false)}
        onSubmit={(input) => {
          setCreateError(null)
          createMutation.mutate(input)
        }}
      />

      <McpOnboardingDialog
        open={Boolean(created)}
        title={msg('平台 MCP 授权已创建')}
        description={msg('该客户端现在可以按你的实时平台 RBAC 调用 /mcp/platform；它不能使用资源 MCP 会话权限。')}
        endpoint={endpoint}
        token={created?.token ?? ''}
        configs={
          created
            ? mcpClientConfigs({
                endpoint,
                token: created.token,
                serverName: 'kubecube-platform',
                envVar: 'KUBECUBE_PLATFORM_MCP_TOKEN',
              })
            : []
        }
        onClose={() => setCreated(null)}
      />
    </div>
  )
}
