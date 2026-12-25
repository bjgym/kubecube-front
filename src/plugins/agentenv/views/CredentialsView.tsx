import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Form, Input, InputNumber, Modal, Popconfirm, Select, Space, Switch, Tabs, Tag, Typography, message } from 'antd'
import { Box, GitBranch, KeyRound, Plus, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { agentApi } from '@/api/agent'
import { SessionWizard } from '@/plugins/agent/views/SessionWizard'
import type { AgentEnvContext } from '../domain/context'
import { environmentSelection, migrationWizardScope } from '../domain/session-migration'
import { errorMessage } from '../domain/helpers'
import { credentialScopeLabel, integrationCredentialTypeLabel, registryModeLabel } from '../domain/labels'
import type {
  CreateMCPGatewayTokenPayload,
  IntegrationCredential,
  IntegrationCredentialType,
  MCPSession,
  MCPGatewayToken,
} from '../domain/types'
import { StateBlock } from '../components/StateBlock'
import { Panel, PanelBody, Section } from '@/shell/components/primitives.tsx'
import { AgentEnvTable } from '../components/AgentEnvTable'
import { McpOnboardingDialog } from '../../shared/McpOnboardingDialog'
import { absoluteMcpEndpoint, mcpClientConfigs } from '@/domain/mcp-client-configs'
import { formatDate } from '@/utils/format'
import { statusLabel } from '@/domain/status-label'
import { EnvironmentAlerts, EnvironmentSelect, useAgentEnvEnvironments } from './EnvironmentSelector'

interface MCPForm {
  client_name?: string
  ttl_minutes: number
  allowed_tools?: string[]
}

interface GatewayTokenForm {
  name: string
  scope_type: 'user' | 'ci'
  tenant?: string
  project?: string
  ttl_minutes: number
  allowed_tools?: string[]
}

interface IntegrationCredentialForm {
  name: string
  scope: 'platform' | 'tenant'
  tenant?: string
  description?: string
  type: IntegrationCredentialType
  secret?: string
  host?: string
  username?: string
  token_or_password?: string
  private_key?: string
  known_hosts?: string
  server?: string
  namespace?: string
  password?: string
  insecure?: boolean
}

export const mcpReadTools = [
  'env_describe',
  'env_endpoints',
  'process_list',
  'service_logs',
  'file_list',
  'file_read',
  'browser_snapshot',
  'browser_screenshot',
  'browser_console',
  'browser_network',
  'middleware_status',
]

const mcpTools = [
  'env_describe',
  'env_endpoints',
  'env_reset',
  'shell_exec',
  'process_start',
  'process_list',
  'process_stop',
  'service_logs',
  'file_list',
  'file_read',
  'file_write',
  'browser_navigate',
  'browser_click',
  'browser_type',
  'browser_snapshot',
  'browser_screenshot',
  'browser_console',
  'browser_network',
  'browser_eval',
  'middleware_status',
  'middleware_query',
  'middleware_reset_seed',
]

const gatewayTools = [
  ...new Set([
    ...mcpTools,
    'env_list',
    'env_get',
    'env_create',
    'env_delete',
    'env_expose',
    'middleware_catalog_list',
    'middleware_create',
    'middleware_attach',
    'middleware_detach',
  ]),
]

const gatewayReadTools = [...new Set([...mcpReadTools, 'env_list', 'env_get', 'middleware_catalog_list'])]
const destructiveTools = new Set(['env_reset', 'env_delete', 'middleware_reset_seed'])
const credentialStatus: Record<string, { label: string; color?: 'success' | 'warning' }> = {
  active: { label: '有效', color: 'success' },
  expired: { label: '已过期', color: 'warning' },
  revoked: { label: '已吊销' },
}

function groupedToolOptions(tools: string[]) {
  const options = (items: string[]) => items.map((value) => ({ value, label: value }))
  return [
    { label: '只读工具', options: options(tools.filter((tool) => gatewayReadTools.includes(tool))) },
    {
      label: '写入与执行工具',
      options: options(tools.filter((tool) => !gatewayReadTools.includes(tool) && !destructiveTools.has(tool))),
    },
    { label: '重置与删除（高风险）', options: options(tools.filter((tool) => destructiveTools.has(tool))) },
  ].filter((group) => group.options.length)
}

function withFullToolConfirmation<T extends { allowed_tools?: string[] }>(values: T, scope: string, action: (values: T) => void) {
  if (values.allowed_tools?.length) {
    action(values)
    return
  }
  Modal.confirm({
    title: '签发拥有全部工具权限的令牌？',
    content: `${scope}将允许全部工具，包括写入、执行、重置或删除。请确认客户端确实需要这些权限。`,
    okText: '仍要签发',
    okButtonProps: { danger: true },
    cancelText: '返回修改',
    onOk: () => action(values),
  })
}

export function CredentialsView({
  context,
  selectedEnvId,
  onSelectEnvironment,
}: {
  context: AgentEnvContext
  selectedEnvId: string
  onSelectEnvironment: (envId: string) => void
}) {
  const queryClient = useQueryClient()
  const [section, setSection] = useState<'mcp' | 'integrations' | 'registry'>('mcp')
  const [integrationOpen, setIntegrationOpen] = useState(false)
  const [mcpOpen, setMcpOpen] = useState(false)
  const [gatewayTokenOpen, setGatewayTokenOpen] = useState(false)
  const [issuedMcp, setIssuedMcp] = useState<{
    title: string
    endpoint: string
    token: string
    serverName: string
  } | null>(null)
  const [issuedGatewayToken, setIssuedGatewayToken] = useState<MCPGatewayToken | null>(null)
  const [migrationTarget, setMigrationTarget] = useState<
    { kind: 'environment'; envId: string } | { kind: 'gateway'; token: MCPGatewayToken } | null
  >(null)
  const [dialogError, setDialogError] = useState('')
  const [integrationForm] = Form.useForm<IntegrationCredentialForm>()
  const [mcpForm] = Form.useForm<MCPForm>()
  const [gatewayTokenForm] = Form.useForm<GatewayTokenForm>()
  const integrationScope = Form.useWatch('scope', integrationForm)
  const integrationType = Form.useWatch('type', integrationForm)
  const isTokenCredential = integrationType === 'multica_token' || integrationType === 'mesh_token'
  const tenantOptions = context.scope.tenantOptions ?? []
  const gatewayTokenScope = Form.useWatch('scope_type', gatewayTokenForm)

  const environments = useAgentEnvEnvironments(context, selectedEnvId, onSelectEnvironment)
  const integrationCredentials = useQuery({
    queryKey: ['agentenv', 'integration-credentials'],
    queryFn: ({ signal }) => context.api.listIntegrationCredentials({ signal }),
  })
  const registryStatus = useQuery({
    queryKey: ['agentenv', 'registry-status'],
    queryFn: ({ signal }) => context.api.getRegistryStatus({ signal }),
    enabled: Boolean(context.scope.cluster),
  })
  const sessions = useQuery({
    queryKey: ['agentenv', 'mcp-sessions', selectedEnvId],
    queryFn: ({ signal }) => context.api.listMCPSessions(selectedEnvId, { signal }),
    enabled: Boolean(selectedEnvId),
  })
  const gatewayTokens = useQuery({
    queryKey: ['agentenv', 'mcp-gateway-tokens'],
    queryFn: ({ signal }) => context.api.listMCPGatewayTokens(undefined, { signal }),
  })
  const migrationEnv =
    migrationTarget?.kind === 'environment'
      ? environments.data?.items.find((item) => item.id === migrationTarget.envId)
      : migrationTarget?.kind === 'gateway' && migrationTarget.token.scope_type === 'env'
        ? environments.data?.items.find((item) => item.id === migrationTarget.token.env_id)
        : undefined
  const migrationGroup = useQuery({
    queryKey: ['agentenv', 'credentials', 'migration-group', migrationEnv?.cluster, migrationEnv?.namespace, migrationEnv?.group_uid],
    queryFn: async () => {
      if (!migrationEnv?.group_uid) return null
      const page = await agentApi.listResourceGroups(migrationEnv.namespace, migrationEnv.cluster)
      return page.items.find((group) => (group.metadata.uid || group.status?.groupUID) === migrationEnv.group_uid) || null
    },
    enabled: Boolean(migrationTarget && migrationEnv?.group_uid && migrationEnv.namespace && migrationEnv.cluster),
    retry: false,
  })

  const createIntegration = useMutation({
    mutationFn: (values: IntegrationCredentialForm) => {
      let metadata: Record<string, unknown> | undefined
      let secret: string
      if (values.type === 'git_https') {
        secret = JSON.stringify({
          username: values.username?.trim(),
          token_or_password: values.token_or_password?.trim(),
        })
        metadata = values.host?.trim() ? { host: values.host.trim() } : undefined
      } else if (values.type === 'git_ssh') {
        secret = JSON.stringify({
          private_key: values.private_key?.trim(),
          known_hosts: values.known_hosts?.trim() || undefined,
        })
        metadata = values.host?.trim() ? { host: values.host.trim() } : undefined
      } else if (values.type === 'container_registry') {
        secret = JSON.stringify({
          server: values.server?.trim(),
          namespace: values.namespace?.trim(),
          username: values.username?.trim(),
          password: values.password?.trim(),
          insecure: Boolean(values.insecure),
        })
        metadata = {
          server: values.server?.trim(),
          namespace: values.namespace?.trim(),
          insecure: Boolean(values.insecure),
        }
      } else {
        secret = values.secret?.trim() || ''
      }
      return context.api.createIntegrationCredential({
        name: values.name.trim(),
        scope: values.scope,
        tenant: values.scope === 'tenant' ? values.tenant?.trim() || context.scope.tenant : undefined,
        type: values.type,
        description: values.description?.trim() || undefined,
        metadata,
        secret,
      })
    },
    onSuccess: async () => {
      setIntegrationOpen(false)
      setDialogError('')
      integrationForm.resetFields()
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'integration-credentials'] })
      void message.success('集成凭据已创建')
    },
    onError: (error) => setDialogError(errorMessage(error)),
  })
  const removeIntegration = useMutation({
    mutationFn: (id: number) => context.api.deleteIntegrationCredential(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'integration-credentials'] })
      void message.success('集成凭据已删除')
    },
    onError: (error) => void message.error(errorMessage(error)),
  })
  const enableBuiltinRegistry = useMutation({
    mutationFn: () => context.api.enableBuiltinRegistry(),
    onSuccess: async (status) => {
      queryClient.setQueryData(['agentenv', 'registry-status'], status)
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'registry-status'] })
      void message.success('平台内置镜像仓已启用')
    },
    onError: (error) => void message.error(errorMessage(error)),
  })
  const issueMCP = useMutation({
    mutationFn: (values: MCPForm) =>
      context.api.createMCPSession(selectedEnvId, {
        client_name: values.client_name?.trim() || undefined,
        allowed_tools: values.allowed_tools ?? [],
        ttl_minutes: values.ttl_minutes,
      }),
    onSuccess: async (session) => {
      setIssuedMcp({
        title: `接入单环境 MCP · ${selectedEnvId}`,
        endpoint: absoluteMcpEndpoint(session.mcp_endpoint || '/api/v1/agentenv/mcp', window.location.origin),
        token: session.token ?? '',
        serverName: `agentenv-${selectedEnvId}`,
      })
      setMcpOpen(false)
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'mcp-sessions', selectedEnvId] })
    },
    onError: (error) => setDialogError(errorMessage(error)),
  })
  const revokeMCP = useMutation({
    mutationFn: (sessionId: string) => context.api.revokeMCPSession(selectedEnvId, sessionId),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'mcp-sessions', selectedEnvId] })
      void message.success('MCP 会话已吊销')
    },
    onError: (error) => void message.error(errorMessage(error)),
  })
  const issueGatewayToken = useMutation({
    mutationFn: (values: GatewayTokenForm) => {
      const payload: CreateMCPGatewayTokenPayload = {
        name: values.name.trim(),
        scope_type: values.scope_type,
        tenant: values.tenant?.trim() || undefined,
        project: values.project?.trim() || undefined,
        ttl_minutes: values.ttl_minutes,
        allowed_tools: values.allowed_tools ?? [],
      }
      return context.api.createMCPGatewayToken(payload)
    },
    onSuccess: async (token) => {
      setIssuedGatewayToken(token)
      setGatewayTokenOpen(false)
      setDialogError('')
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'mcp-gateway-tokens'] })
    },
    onError: (error) => setDialogError(errorMessage(error)),
  })
  const revokeGatewayToken = useMutation({
    mutationFn: (id: string) => context.api.revokeMCPGatewayToken(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'mcp-gateway-tokens'] })
      void message.success('MCP 网关令牌已吊销')
    },
    onError: (error) => void message.error(errorMessage(error)),
  })
  const openIntegration = (type: IntegrationCredentialType) => {
    setDialogError('')
    integrationForm.setFieldsValue({
      type,
      name: '',
      scope: context.scope.tenant ? 'tenant' : 'platform',
      tenant: context.scope.tenant,
      description: '',
      secret: '',
      host: '',
      username: '',
      token_or_password: '',
      private_key: '',
      known_hosts: '',
      server: '',
      namespace: '',
      password: '',
      insecure: false,
    })
    setIntegrationOpen(true)
  }
  const openMCP = () => {
    setDialogError('')
    mcpForm.setFieldsValue({ client_name: 'claude-code', ttl_minutes: 120, allowed_tools: mcpReadTools })
    setMcpOpen(true)
  }
  const openGatewayToken = () => {
    setDialogError('')
    gatewayTokenForm.setFieldsValue({
      name: '',
      scope_type: 'user',
      tenant: context.scope.tenant,
      project: context.scope.project,
      ttl_minutes: 1440,
      allowed_tools: gatewayReadTools,
    })
    setGatewayTokenOpen(true)
  }

  if (!context.scope.cluster) return <Alert type="info" showIcon title="选择集群后管理模型与 MCP 凭据。" />

  return (
    <section className="grid min-w-0 gap-3" data-testid="agentenv-credentials-view">
      <Tabs
        activeKey={section}
        onChange={(key) => setSection(key as typeof section)}
        items={[
          { key: 'mcp', label: 'MCP 接入' },
          { key: 'integrations', label: '集成凭据' },
          { key: 'registry', label: '内置镜像仓' },
        ]}
      />

      <div className="flex flex-wrap items-center gap-2">
        {section === 'mcp' ? (
          <EnvironmentSelect
            environments={environments}
            selectedEnvId={selectedEnvId}
            onChange={(envId) => {
              onSelectEnvironment(envId)
              setIssuedMcp(null)
            }}
          />
        ) : null}
        <Button
          className="ml-auto"
          icon={<RefreshCw size={14} />}
          loading={integrationCredentials.isFetching || registryStatus.isFetching || sessions.isFetching || gatewayTokens.isFetching}
          onClick={() => {
            void environments.refetch()
            void integrationCredentials.refetch()
            void registryStatus.refetch()
            void gatewayTokens.refetch()
            if (selectedEnvId) void sessions.refetch()
          }}
        >
          刷新
        </Button>
      </div>

      {section === 'mcp' && sessions.error ? (
        <Alert type="error" showIcon title="MCP 会话加载失败" description={errorMessage(sessions.error)} />
      ) : null}
      <EnvironmentAlerts environments={environments} />
      {section === 'integrations' && integrationCredentials.error ? (
        <Alert type="error" showIcon title="集成凭据加载失败" description={errorMessage(integrationCredentials.error)} />
      ) : null}
      {section === 'mcp' && gatewayTokens.error ? (
        <Alert type="error" showIcon title="MCP 网关令牌加载失败" description={errorMessage(gatewayTokens.error)} />
      ) : null}
      {section === 'mcp' ? (
        <Alert
          className="mb-3"
          type="warning"
          showIcon
          title="旧版环境与网关凭据只保留现状，不提供升级"
          description="旧凭据不会自动获得更大授权，也没有原地升级入口。请在对应行点击「重建为会话」，通过四步向导以最小权限创建新的资源 MCP 会话；新会话由所有者重新确认资源范围、能力与审批，旧令牌保持原范围直至吊销或过期。旧 AI 工作环境仍用于人工管理环境；控制台助手与个人授权由平台 MCP 管理（/mcp/platform），资源访问统一使用会话的 /mcp。"
          data-test="legacy-credentials-notice"
        />
      ) : null}

      {section === 'integrations' ? (
        <Panel>
          <PanelBody>
            <Section
              title="集成凭据"
              extra={
                <>
                  <Space className="ml-auto" size={4} wrap>
                    <Button type="primary" size="small" icon={<Plus size={13} />} onClick={() => openIntegration('multica_token')}>
                      新增 Multica Token
                    </Button>
                    <Button size="small" icon={<Plus size={13} />} onClick={() => openIntegration('mesh_token')}>
                      新增 Mesh Token
                    </Button>
                    <Button size="small" icon={<GitBranch size={13} />} onClick={() => openIntegration('git_https')}>
                      新增 Git HTTPS
                    </Button>
                    <Button size="small" icon={<GitBranch size={13} />} onClick={() => openIntegration('git_ssh')}>
                      新增 Git SSH
                    </Button>
                    <Button size="small" icon={<Box size={13} />} onClick={() => openIntegration('container_registry')}>
                      新增镜像仓
                    </Button>
                  </Space>
                </>
              }
            >
              <StateBlock
                loading={integrationCredentials.isLoading}
                empty={
                  !integrationCredentials.isLoading &&
                  !integrationCredentials.error &&
                  (integrationCredentials.data?.items.length ?? 0) === 0
                }
                emptyText="暂无集成凭据"
                minHeight={140}
              >
                <AgentEnvTable<IntegrationCredential>
                  rowKey="id"
                  size="small"
                  pagination={false}
                  dataSource={integrationCredentials.data?.items ?? []}
                  columns={[
                    { title: '名称', dataIndex: 'name' },
                    {
                      title: '类型',
                      dataIndex: 'type',
                      render: (value: string) => <Tag>{integrationCredentialTypeLabel(value)}</Tag>,
                    },
                    { title: '作用域', dataIndex: 'scope', width: 100, render: (value: string) => credentialScopeLabel(value) },
                    { title: '租户', dataIndex: 'tenant', render: (value: string) => value || '-' },
                    { title: '说明', dataIndex: 'description', render: (value: string) => value || '-' },
                    {
                      title: '操作',
                      key: 'actions',
                      width: 90,
                      render: (_value, row) => (
                        <Popconfirm
                          title={`删除集成凭据 ${row.name}？`}
                          okText="删除"
                          cancelText="取消"
                          onConfirm={() => removeIntegration.mutate(row.id)}
                        >
                          <Button type="link" danger size="small" icon={<Trash2 size={13} />}>
                            删除
                          </Button>
                        </Popconfirm>
                      ),
                    },
                  ]}
                />
              </StateBlock>
            </Section>
          </PanelBody>
        </Panel>
      ) : null}

      {section === 'registry' ? (
        <Panel>
          <PanelBody>
            <Section
              title="内置镜像仓库"
              extra={
                <>
                  <Tag color={registryStatus.data?.ready ? 'success' : registryStatus.data?.builtin_enabled ? 'warning' : 'default'}>
                    {registryStatus.data?.ready ? statusLabel('Ready') : registryStatus.data?.builtin_enabled ? '启用中' : '未启用'}
                  </Tag>
                  {context.platformAdmin ? (
                    <Button
                      className="ml-auto"
                      type="primary"
                      size="small"
                      icon={<ShieldCheck size={13} />}
                      loading={enableBuiltinRegistry.isPending}
                      disabled={Boolean(registryStatus.data?.ready)}
                      onClick={() => enableBuiltinRegistry.mutate()}
                    >
                      一键启用内置镜像仓
                    </Button>
                  ) : null}
                </>
              }
            >
              {registryStatus.error ? (
                <Alert type="error" showIcon title="镜像仓状态加载失败" description={errorMessage(registryStatus.error)} />
              ) : null}
              {registryStatus.data ? (
                <div className="agentenv-registry-status">
                  <div>
                    <Typography.Text type="secondary">默认模式</Typography.Text>
                    <div>{registryModeLabel(registryStatus.data.default_mode)}</div>
                  </div>
                  <div>
                    <Typography.Text type="secondary">构建推送地址</Typography.Text>
                    <div className="font-mono">{registryStatus.data.push_endpoint}</div>
                  </div>
                  <div>
                    <Typography.Text type="secondary">节点拉取地址</Typography.Text>
                    <div className="font-mono">{registryStatus.data.pull_endpoint}</div>
                  </div>
                  <div>
                    <Typography.Text type="secondary">命名空间 / NodePort</Typography.Text>
                    <div className="font-mono">
                      {registryStatus.data.namespace} / {registryStatus.data.node_port}
                    </div>
                  </div>
                </div>
              ) : (
                <Typography.Text type="secondary">暂无可用镜像仓状态。</Typography.Text>
              )}
            </Section>
          </PanelBody>
        </Panel>
      ) : null}

      {section === 'mcp' ? (
        <Panel>
          <PanelBody>
            <Section
              title="MCP 网关访问令牌（PAT）"
              extra={
                <>
                  <Button className="ml-auto" type="primary" size="small" icon={<ShieldCheck size={13} />} onClick={openGatewayToken}>
                    签发网关令牌
                  </Button>
                </>
              }
            >
              <Typography.Paragraph type="secondary">
                供本地 Claude Code、Cursor、Codex、Antigravity 和 CI 流水线访问跨环境 MCP 网关。
              </Typography.Paragraph>
              <StateBlock
                loading={gatewayTokens.isLoading}
                empty={!gatewayTokens.isLoading && !gatewayTokens.error && (gatewayTokens.data?.items.length ?? 0) === 0}
                emptyText="暂无 MCP 网关访问令牌"
                minHeight={140}
              >
                <AgentEnvTable<MCPGatewayToken>
                  rowKey="id"
                  size="small"
                  pagination={false}
                  dataSource={gatewayTokens.data?.items ?? []}
                  scroll={{ x: 1120 }}
                  columns={[
                    { title: '名称', dataIndex: 'name', width: 160, fixed: 'left' },
                    {
                      title: '前缀 token_prefix',
                      dataIndex: 'token_prefix',
                      width: 140,
                      render: (value: string) => <span className="font-mono">{value}</span>,
                    },
                    {
                      title: '作用域',
                      dataIndex: 'scope_type',
                      width: 120,
                      render: (value: MCPGatewayToken['scope_type']) => (
                        <Tag>{value === 'ci' ? 'CI 流水线' : value === 'env' ? '环境' : '个人 Agent'}</Tag>
                      ),
                    },
                    {
                      title: '工具权限',
                      dataIndex: 'allowed_tools',
                      width: 160,
                      render: (tools?: string[]) => {
                        const list = tools || []
                        const readOnly = list.length > 0 && list.every((tool) => gatewayReadTools.includes(tool))
                        return (
                          <Tag
                            color={list.length === 0 || !readOnly ? 'warning' : 'success'}
                            title={list.length ? list.join('、') : '未限制工具，包含写入与删除'}
                          >
                            {list.length === 0
                              ? '全部工具（含写入）'
                              : readOnly
                                ? `只读 · ${list.length} 项`
                                : `含写入 · ${list.length} 项`}
                          </Tag>
                        )
                      },
                    },
                    {
                      title: '租户/项目',
                      key: 'tenant_project',
                      minWidth: 180,
                      render: (_value, row) => [row.tenant, row.project].filter(Boolean).join(' / ') || '-',
                    },
                    {
                      title: '状态',
                      dataIndex: 'status',
                      width: 100,
                      render: (value: string) => (
                        <Tag color={credentialStatus[value]?.color || 'default'}>{credentialStatus[value]?.label || value}</Tag>
                      ),
                    },
                    {
                      title: '过期时间',
                      dataIndex: 'expires_at',
                      width: 190,
                      render: (value?: string) => (value ? formatDate(value) : '永不过期'),
                    },
                    {
                      title: '最近使用',
                      dataIndex: 'last_used_at',
                      width: 190,
                      render: (value?: string) => (value ? formatDate(value) : '—'),
                    },
                    {
                      title: '操作',
                      key: 'actions',
                      width: 190,
                      fixed: 'right',
                      render: (_value, row) => {
                        const canMigrate =
                          row.scope_type !== 'env' || Boolean(row.env_id && environments.data?.items.some((item) => item.id === row.env_id))
                        return (
                          <Space size={0} wrap>
                            <Button
                              type="link"
                              size="small"
                              icon={<KeyRound size={13} />}
                              data-test={`migrate-gateway-token-${row.id}`}
                              disabled={!canMigrate}
                              title={canMigrate ? undefined : '当前工作空间未找到该环境，无法预填迁移向导'}
                              onClick={() => setMigrationTarget({ kind: 'gateway', token: row })}
                            >
                              重建为会话
                            </Button>
                            <Popconfirm
                              title={`吊销网关令牌 ${row.name}？`}
                              description="吊销后使用该令牌的 Agent 与 CI 将立即无法访问网关。"
                              okText="确认吊销"
                              cancelText="取消"
                              onConfirm={() => revokeGatewayToken.mutate(row.id)}
                            >
                              <Button
                                type="link"
                                danger
                                size="small"
                                disabled={row.status !== 'active' || revokeGatewayToken.isPending}
                                loading={revokeGatewayToken.isPending && revokeGatewayToken.variables === row.id}
                              >
                                吊销
                              </Button>
                            </Popconfirm>
                          </Space>
                        )
                      },
                    },
                  ]}
                />
              </StateBlock>
            </Section>
          </PanelBody>
        </Panel>
      ) : null}

      <div className="grid gap-3">
        {section === 'mcp' ? (
          <Panel>
            <PanelBody>
              <Section
                title="单环境 MCP 会话 Token"
                extra={
                  <>
                    <Button
                      className="ml-auto"
                      type="primary"
                      size="small"
                      icon={<ShieldCheck size={13} />}
                      disabled={!selectedEnvId}
                      onClick={openMCP}
                    >
                      签发 MCP Token
                    </Button>
                  </>
                }
              >
                <StateBlock
                  loading={sessions.isLoading}
                  empty={!sessions.isLoading && !sessions.error && (sessions.data?.items.length ?? 0) === 0}
                  emptyText="暂无 MCP 会话"
                  minHeight={160}
                >
                  <AgentEnvTable<MCPSession>
                    rowKey="id"
                    size="small"
                    pagination={false}
                    dataSource={sessions.data?.items ?? []}
                    columns={[
                      { title: '客户端', dataIndex: 'client_name', width: 120 },
                      {
                        title: '工具白名单',
                        dataIndex: 'allowed_tools',
                        minWidth: 150,
                        render: (tools: string[]) => (tools.length ? tools.join(', ') : '全部 22 工具（含写入）'),
                      },
                      {
                        title: '状态',
                        dataIndex: 'status',
                        width: 90,
                        render: (value: string) => (
                          <Tag color={credentialStatus[value]?.color || 'default'}>{credentialStatus[value]?.label || value}</Tag>
                        ),
                      },
                      {
                        title: '过期时间',
                        dataIndex: 'expires_at',
                        width: 170,
                        render: (value: string) => formatDate(value),
                      },
                      {
                        title: '操作',
                        key: 'actions',
                        width: 190,
                        render: (_value, row) => {
                          const canMigrate = Boolean(
                            (row.env_id || selectedEnvId) &&
                            environments.data?.items.some((item) => item.id === (row.env_id || selectedEnvId)),
                          )
                          return (
                            <Space size={0} wrap>
                              <Button
                                type="link"
                                size="small"
                                icon={<KeyRound size={13} />}
                                data-test={`migrate-mcp-session-${row.id}`}
                                disabled={!canMigrate}
                                title={canMigrate ? undefined : '当前工作空间未找到该环境，无法预填迁移向导'}
                                onClick={() => setMigrationTarget({ kind: 'environment', envId: row.env_id || selectedEnvId })}
                              >
                                重建为会话
                              </Button>
                              <Popconfirm
                                title={`吊销 MCP 会话 ${row.client_name || row.id}？`}
                                description="吊销后使用该令牌的客户端将立即无法访问此环境。"
                                okText="确认吊销"
                                cancelText="取消"
                                onConfirm={() => revokeMCP.mutate(row.id)}
                              >
                                <Button
                                  type="link"
                                  danger
                                  size="small"
                                  disabled={row.status !== 'active' || revokeMCP.isPending}
                                  loading={revokeMCP.isPending && revokeMCP.variables === row.id}
                                >
                                  吊销
                                </Button>
                              </Popconfirm>
                            </Space>
                          )
                        },
                      },
                    ]}
                  />
                </StateBlock>
              </Section>
            </PanelBody>
          </Panel>
        ) : null}
      </div>

      <Modal
        open={integrationOpen}
        title={
          integrationType === 'git_https'
            ? '新增 Git HTTPS 凭据'
            : integrationType === 'git_ssh'
              ? '新增 Git SSH 凭据'
              : integrationType === 'container_registry'
                ? '新增容器镜像仓库凭据'
                : `新增${integrationCredentialTypeLabel(integrationType)} 凭据`
        }
        width="min(560px, 96vw)"
        destroyOnHidden
        okText="创建凭据"
        cancelText="取消"
        confirmLoading={createIntegration.isPending}
        onCancel={() => setIntegrationOpen(false)}
        onOk={() => integrationForm.submit()}
      >
        {dialogError ? <Alert className="mb-3" type="error" showIcon title={dialogError} /> : null}
        <Form form={integrationForm} layout="vertical" onFinish={(values) => createIntegration.mutate(values)}>
          <Form.Item name="type" hidden>
            <Input />
          </Form.Item>
          <Form.Item name="name" label="凭据名称" rules={[{ required: true, message: '请输入凭据名称' }]}>
            <Input
              placeholder={
                integrationType === 'container_registry' ? 'harbor-shop' : integrationType === 'mesh_token' ? 'mesh-osc' : 'multica-osc'
              }
            />
          </Form.Item>
          <Form.Item name="scope" label="作用域" rules={[{ required: true }]}>
            <Select
              options={[
                { value: 'tenant', label: '租户' },
                { value: 'platform', label: '平台' },
              ]}
            />
          </Form.Item>
          {integrationScope === 'tenant' ? (
            <Form.Item
              name="tenant"
              label="租户"
              rules={
                isTokenCredential
                  ? [
                      { required: true, message: '请选择租户' },
                      { type: 'enum', enum: tenantOptions.map(({ value }) => value), message: '请重新选择可用租户' },
                    ]
                  : [{ required: true, message: '请输入租户' }]
              }
            >
              {isTokenCredential ? (
                <Select
                  showSearch
                  optionFilterProp="label"
                  placeholder="请选择租户"
                  options={tenantOptions}
                  notFoundContent="没有匹配的可用租户"
                />
              ) : (
                <Input />
              )}
            </Form.Item>
          ) : null}
          {isTokenCredential ? (
            <Form.Item
              name="secret"
              label={integrationCredentialTypeLabel(integrationType)}
              rules={[{ required: true, message: '请输入 Token' }]}
            >
              <Input.Password autoComplete="off" />
            </Form.Item>
          ) : null}
          {integrationType === 'git_https' ? (
            <>
              <Form.Item name="host" label="Git Host（可选）">
                <Input className="font-mono" placeholder="git.example.com" />
              </Form.Item>
              <Form.Item name="username" label="用户名" rules={[{ required: true, message: '请输入用户名' }]}>
                <Input autoComplete="off" />
              </Form.Item>
              <Form.Item name="token_or_password" label="Token / 密码" rules={[{ required: true, message: '请输入 Token 或密码' }]}>
                <Input.Password autoComplete="new-password" />
              </Form.Item>
            </>
          ) : null}
          {integrationType === 'git_ssh' ? (
            <>
              <Form.Item name="host" label="Git Host（可选）">
                <Input className="font-mono" placeholder="git.example.com" />
              </Form.Item>
              <Form.Item name="private_key" label="SSH 私钥" rules={[{ required: true, message: '请输入 SSH 私钥' }]}>
                <Input.TextArea className="font-mono" rows={6} autoComplete="off" />
              </Form.Item>
              <Form.Item name="known_hosts" label="known_hosts（可选）">
                <Input.TextArea className="font-mono" rows={3} />
              </Form.Item>
            </>
          ) : null}
          {integrationType === 'container_registry' ? (
            <>
              <Form.Item name="server" label="Registry 地址" rules={[{ required: true, message: '请输入 Registry 地址' }]}>
                <Input className="font-mono" placeholder="harbor.example.com" />
              </Form.Item>
              <Form.Item name="namespace" label="项目前缀 / Namespace" rules={[{ required: true, message: '请输入项目前缀' }]}>
                <Input className="font-mono" placeholder="shop" />
              </Form.Item>
              <div className="grid gap-3 md:grid-cols-2">
                <Form.Item name="username" label="用户名" rules={[{ required: true, message: '请输入用户名' }]}>
                  <Input autoComplete="off" />
                </Form.Item>
                <Form.Item name="password" label="密码" rules={[{ required: true, message: '请输入密码' }]}>
                  <Input.Password autoComplete="new-password" />
                </Form.Item>
              </div>
              <Form.Item name="insecure" label="允许 HTTP / 自签名仓库" valuePropName="checked">
                <Switch />
              </Form.Item>
            </>
          ) : null}
          <Form.Item name="description" label="说明">
            <Input />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        open={gatewayTokenOpen}
        title="签发 MCP 网关访问令牌"
        width="min(640px, 96vw)"
        destroyOnHidden
        okText="确认签发"
        cancelText="取消"
        confirmLoading={issueGatewayToken.isPending}
        onCancel={() => setGatewayTokenOpen(false)}
        onOk={() => gatewayTokenForm.submit()}
      >
        {dialogError ? <Alert className="mb-3" type="error" showIcon title={dialogError} /> : null}
        <Form
          form={gatewayTokenForm}
          layout="vertical"
          onFinish={(values) => withFullToolConfirmation(values, '该网关令牌', (confirmed) => issueGatewayToken.mutate(confirmed))}
        >
          <Form.Item name="name" label="令牌名称" rules={[{ required: true, message: '请输入令牌名称' }]}>
            <Input placeholder="例如 laptop-claude 或 deploy-ci" />
          </Form.Item>
          <Form.Item name="scope_type" label="使用场景" rules={[{ required: true }]}>
            <Select
              options={[
                { value: 'user', label: '个人 Agent' },
                { value: 'ci', label: 'CI 流水线' },
              ]}
            />
          </Form.Item>
          <div className="grid gap-3 md:grid-cols-2">
            <Form.Item
              name="tenant"
              label="租户"
              rules={gatewayTokenScope === 'ci' ? [{ required: true, message: 'CI 令牌必须指定租户' }] : undefined}
            >
              <Input placeholder="CI 令牌必填" />
            </Form.Item>
            <Form.Item name="project" label="项目">
              <Input placeholder="可选项目范围" />
            </Form.Item>
          </div>
          <Form.Item name="ttl_minutes" label="有效期（分钟）" extra="默认 1440 分钟，最长 365 天。">
            <InputNumber min={1} max={525600} className="w-full" />
          </Form.Item>
          <Form.Item name="allowed_tools" label="工具白名单" extra="默认只读；清空后签发会要求确认全部工具权限，包括写入、执行和删除。">
            <Select mode="multiple" allowClear placeholder="留空表示允许当前作用域的全部工具" options={groupedToolOptions(gatewayTools)} />
          </Form.Item>
        </Form>
      </Modal>

      {issuedGatewayToken ? (
        <McpOnboardingDialog
          open
          title="接入 MCP 网关"
          description="供本地 Agent 或 CI 访问跨环境网关；令牌明文只在本次响应中返回。"
          endpoint={absoluteMcpEndpoint(issuedGatewayToken.gateway_endpoint || '/api/v1/agentenv/mcp/gateway', window.location.origin)}
          token={issuedGatewayToken.token ?? ''}
          configs={mcpClientConfigs({
            endpoint: absoluteMcpEndpoint(issuedGatewayToken.gateway_endpoint || '/api/v1/agentenv/mcp/gateway', window.location.origin),
            token: issuedGatewayToken.token ?? '',
            serverName: 'agentenv',
            envVar: 'AGENTENV_GATEWAY_TOKEN',
          })}
          onClose={() => setIssuedGatewayToken(null)}
        />
      ) : null}

      <Modal
        open={mcpOpen}
        title="签发单环境 MCP Token"
        width="min(620px, 96vw)"
        destroyOnHidden
        okText="确认签发"
        cancelText="取消"
        confirmLoading={issueMCP.isPending}
        onCancel={() => setMcpOpen(false)}
        onOk={() => mcpForm.submit()}
      >
        {dialogError ? <Alert className="mb-3" type="error" showIcon title={dialogError} /> : null}
        <Form
          form={mcpForm}
          layout="vertical"
          onFinish={(values) => withFullToolConfirmation(values, '该单环境令牌', (confirmed) => issueMCP.mutate(confirmed))}
        >
          <Form.Item name="client_name" label="客户端标识">
            <Input placeholder="claude-code / cursor" />
          </Form.Item>
          <Form.Item name="ttl_minutes" label="有效期（分钟）">
            <InputNumber min={5} max={1440} className="w-full" />
          </Form.Item>
          <Form.Item name="allowed_tools" label="工具白名单" extra="默认只读；清空后签发会要求确认全部工具权限，包括写入、执行和重置。">
            <Select mode="multiple" allowClear placeholder="留空表示允许全部 22 个工具" options={groupedToolOptions(mcpTools)} />
          </Form.Item>
        </Form>
      </Modal>

      {issuedMcp ? (
        <McpOnboardingDialog
          open
          title={issuedMcp.title}
          description="此令牌只能访问签发时选择的环境；关闭后不能恢复明文。"
          endpoint={issuedMcp.endpoint}
          token={issuedMcp.token}
          configs={mcpClientConfigs({
            endpoint: issuedMcp.endpoint,
            token: issuedMcp.token,
            serverName: issuedMcp.serverName,
            envVar: 'AGENTENV_MCP_TOKEN',
          })}
          onClose={() => setIssuedMcp(null)}
        />
      ) : null}
      {migrationTarget ? (
        <SessionWizard
          api={agentApi}
          scope={migrationWizardScope(context, migrationEnv)}
          group={migrationGroup.data || undefined}
          initialQuickConfig={migrationTarget.kind === 'gateway' && migrationTarget.token.scope_type !== 'env' ? 'inspect' : 'environment'}
          initialSelection={migrationEnv ? environmentSelection(migrationEnv) : undefined}
          initialLevel={
            migrationTarget.kind === 'gateway' && migrationTarget.token.scope_type !== 'env'
              ? migrationTarget.token.project
                ? 'Project'
                : 'Tenant'
              : 'ResourceGroup'
          }
          initialTenant={migrationTarget.kind === 'gateway' ? migrationTarget.token.tenant || context.scope.tenant : context.scope.tenant}
          initialProject={migrationTarget.kind === 'gateway' ? migrationTarget.token.project || '' : context.scope.project}
          currentUser={context.currentUser || ''}
          onClose={() => setMigrationTarget(null)}
          onCreated={() => {
            setMigrationTarget(null)
            void queryClient.invalidateQueries({ queryKey: ['agent', 'unified-sessions'] })
          }}
        />
      ) : null}
    </section>
  )
}
