import { useAuthState } from '@/shell/auth-service'
import { useCompactLayout } from '@/shell/use-media-query'
import type { Context, Plugin } from '@deepseek-ai/cordis'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Modal, Space, Table, Tag, Tooltip, Typography, message } from 'antd'
import type { TableColumnsType } from 'antd'
import { KeyRound, Plus, RefreshCw } from 'lucide-react'
import { userApi } from '@/api/auth.ts'
import { PageHeader } from '@/shell/components/PageHeader.tsx'
import { EmptyState, ErrorState } from '@/shell/components/feedback.tsx'
import { Panel, PanelToolbar, SectionTitle } from '@/shell/components/primitives.tsx'
import type { NavMenuProps } from '@/shell/ui-service.ts'

interface AccessKey {
  displayName: string
  accessKey: string
  secretKey: string
  createdAt: string
  lastUsedAt: string
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function text(value: unknown): string {
  return value === undefined || value === null ? '' : String(value)
}

function normalizeAccessKey(value: unknown): AccessKey {
  const data = record(value)
  const metadata = record(data.metadata)
  const spec = record(data.spec)
  const accessKey = text(metadata.name || data.accessKey || data.name)
  const displayName = text(data.name)
  return {
    displayName: displayName && displayName !== accessKey ? displayName : 'API 密钥',
    accessKey,
    secretKey: text(spec.secretKey || data.secretKey),
    createdAt: text(metadata.creationTimestamp || data.createdAt || data.creationTimestamp),
    lastUsedAt: text(data.lastUsedAt || data.lastUsedTime),
  }
}

function formatDate(value: string): string {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { hour12: false })
}

export function OpenApiPage() {
  const compact = useCompactLayout(780)
  const account = useAuthState().user?.AccountId
  const queryClient = useQueryClient()
  const keysQuery = useQuery({ queryKey: ['openapi-keys'], queryFn: userApi.keys })
  const createMutation = useMutation({
    mutationFn: userApi.createKey,
    onSuccess: async (response) => {
      const created = normalizeAccessKey(response)
      if (!created.accessKey || !created.secretKey) {
        void message.warning('创建接口已返回，但响应缺少 accessKey 或 secretKey，请检查后端返回并核对列表')
      } else {
        Modal.info({
          title: '密钥创建成功',
          width: 620,
          okText: '我已妥善保存',
          content: (
            <div className="mt-4 grid gap-4">
              <Alert
                type="warning"
                showIcon
                message="SecretKey 仅在本次弹窗展示一次"
                description="关闭弹窗后前端将清除本次创建响应，请立即复制并保存到安全的凭证管理工具中。"
              />
              <div>
                <Typography.Text strong>AccessKey</Typography.Text>
                <Typography.Paragraph className="!mb-0" copyable={{ text: created.accessKey }}>
                  <code>{created.accessKey}</code>
                </Typography.Paragraph>
              </div>
              <div>
                <Typography.Text strong>SecretKey</Typography.Text>
                <Typography.Paragraph className="!mb-0" copyable={{ text: created.secretKey }}>
                  <code>{created.secretKey}</code>
                </Typography.Paragraph>
              </div>
            </div>
          ),
        })
      }
      await queryClient.invalidateQueries({ queryKey: ['openapi-keys'] })
    },
  })
  const deleteMutation = useMutation({
    mutationFn: userApi.deleteKey,
    onSuccess: async () => {
      void message.success('密钥已删除')
      await queryClient.invalidateQueries({ queryKey: ['openapi-keys'] })
    },
  })
  const rows = (keysQuery.data?.items || []).map(normalizeAccessKey).filter((item) => item.accessKey)
  const failedWithoutData = keysQuery.isError && !keysQuery.data

  const confirmDelete = (key: AccessKey) => {
    Modal.confirm({
      title: '删除密钥',
      content: `删除后，使用 accessKey ${key.accessKey} 的调用将立即失效，且无法恢复。确认继续吗？`,
      okText: '确认删除',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: () => deleteMutation.mutateAsync(key.accessKey),
    })
  }

  const secretState = (row: AccessKey) =>
    row.secretKey ? <Tag>仅创建时展示</Tag> : <Tooltip title="列表响应未返回 secretKey">不可见</Tooltip>
  const remove = (row: AccessKey) => (
    <Button type="link" danger size="small" onClick={() => confirmDelete(row)}>
      删除
    </Button>
  )
  const compactColumns: TableColumnsType<AccessKey> = [
    {
      title: '密钥与使用情况',
      key: 'key',
      render: (_, row) => (
        <div className="grid grid-cols-1 gap-1.5 [overflow-wrap:anywhere]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong>{row.displayName}</strong>
            {remove(row)}
          </div>
          <div>
            AccessKey <Typography.Text copyable>{row.accessKey}</Typography.Text>
          </div>
          <div>SecretKey {secretState(row)}</div>
          <span className="text-xs text-ink-weak">创建时间 {formatDate(row.createdAt)}</span>
          <span className="text-xs text-ink-weak">最近使用 {formatDate(row.lastUsedAt)}</span>
        </div>
      ),
    },
  ]
  const columns: TableColumnsType<AccessKey> = [
    {
      title: '名称',
      dataIndex: 'displayName',
      key: 'displayName',
      render: (value) => (
        <Space>
          <KeyRound size={14} />
          <strong>{value}</strong>
        </Space>
      ),
    },
    {
      title: 'AccessKey',
      dataIndex: 'accessKey',
      key: 'accessKey',
      render: (value) => <Typography.Text copyable={{ text: value }}>{value}</Typography.Text>,
    },
    {
      title: 'SecretKey',
      key: 'secretKey',
      render: (_value, row) => secretState(row),
    },
    { title: '创建时间', dataIndex: 'createdAt', key: 'createdAt', render: formatDate },
    { title: '最近使用', dataIndex: 'lastUsedAt', key: 'lastUsedAt', render: formatDate },
    {
      title: '操作',
      key: 'actions',
      width: 96,
      render: (_value, row) => remove(row),
    },
  ]

  return (
    <div>
      <PageHeader
        breadcrumbs={['系统设置']}
        title="开放密钥 (OpenAPI)"
        description={
          '当前账号 ' +
          account +
          ' · 用于以本账号权限调用 OpenAPI。平台自动化请前往 MCP 接入，资源访问请使用资源组会话。SecretKey 仅创建时完整展示。'
        }
        actions={
          <Button type="primary" icon={<Plus size={14} />} loading={createMutation.isPending} onClick={() => createMutation.mutate()}>
            创建密钥
          </Button>
        }
      />
      <Alert className="!mb-4 text-balance" type="warning" showIcon message="请勿在代码仓库、日志或聊天工具中泄露密钥。" />
      {keysQuery.isError && keysQuery.data ? (
        <div className="mb-4">
          <ErrorState
            title="密钥列表刷新失败，当前仍显示上次成功加载的数据。"
            description={keysQuery.error instanceof Error ? keysQuery.error.message : String(keysQuery.error)}
            onRetry={() => void keysQuery.refetch()}
          />
        </div>
      ) : null}
      <Panel>
        <PanelToolbar
          start={<SectionTitle>访问凭证</SectionTitle>}
          end={
            <>
              <Typography.Text type="secondary">{rows.length} 个密钥</Typography.Text>
              <Button icon={<RefreshCw size={14} />} loading={keysQuery.isFetching} onClick={() => void keysQuery.refetch()}>
                刷新
              </Button>
            </>
          }
        />
        <Table
          rowKey="accessKey"
          loading={keysQuery.isLoading}
          columns={compact ? compactColumns : columns}
          tableLayout={compact ? 'fixed' : undefined}
          showHeader={!compact || rows.length > 0}
          dataSource={rows}
          scroll={compact ? undefined : { x: 760 }}
          pagination={{ pageSize: 10, hideOnSinglePage: true, simple: compact }}
          locale={{
            emptyText: failedWithoutData ? (
              <ErrorState
                title="密钥列表加载失败"
                description={keysQuery.error instanceof Error ? keysQuery.error.message : String(keysQuery.error)}
                onRetry={() => void keysQuery.refetch()}
              />
            ) : (
              <EmptyState text="暂无 API 密钥" hint="创建密钥后，可在此查看访问凭证与最近使用情况。" />
            ),
          }}
        />
      </Panel>
    </div>
  )
}

function AccountMenuEntry({ ctx, close }: { ctx: Context; close: () => void }) {
  return (
    <AccountMenuAction
      onOpen={() => {
        close()
        void ctx.router.navigate('/settings/openapi')
      }}
    />
  )
}

function AccountMenuAction({ onOpen }: { onOpen: () => void }) {
  return (
    <Button type="text" block className="!justify-start" icon={<KeyRound size={14} />} onClick={onOpen}>
      密钥管理 · 调用 OpenAPI
    </Button>
  )
}

function SettingsNavEntry({ navProps, path }: { navProps: NavMenuProps; path: string }) {
  const { current, activate } = navProps
  const active = current === path
  return (
    <button
      className={`shell-nav-item${active ? ' active' : ''}`}
      type="button"
      aria-current={active ? 'page' : undefined}
      onClick={() => path && activate(path)}
    >
      <KeyRound size={14} />
      <span>密钥管理 · OpenAPI</span>
    </button>
  )
}

export const openapiPlugin: Plugin.Object<void> = {
  name: 'kubecube-openapi',
  inject: ['ui', 'router'],
  apply(ctx: Context) {
    ctx.ui.place('header.account-menu', {
      id: 'openapi-account-entry',
      order: 10,
      component: ({ close }) => <AccountMenuEntry ctx={ctx} close={close} />,
    })
    ctx.ui.place('nav.settings', {
      id: 'openapi-settings-entry',
      order: 10,
      path: '/settings/openapi',
      label: '密钥管理',
      component: (navProps) => <SettingsNavEntry navProps={navProps} path="/settings/openapi" />,
    })
    ctx.ui.place('page', {
      id: 'openapi-page',
      order: 30,
      path: '/settings/openapi',
      area: 'settings',
      label: '开放密钥 (OpenAPI)',
      component: () => <OpenApiPage />,
    })
    ctx.router.registerRedirect('/metauser/openapi', '/settings/openapi')
    ctx.router.registerRedirect('/metauser', '/settings/openapi')
  },
}
