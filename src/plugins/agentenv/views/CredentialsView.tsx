import { msg, useMessage } from '@/shell/i18n/messages'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Form, Input, InputNumber, Modal, Popconfirm, Select, Space, Switch, Tabs, Tag, Typography, message } from 'antd'
import { Box, GitBranch, KeyRound, Plus, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { agentApi } from '@/api/agent'
import { userApi } from '@/api/auth'
import { SessionWizard } from '@/plugins/agent/views/SessionWizard'
import type { AgentEnvContext } from '../domain/context'
import {
  environmentSelection,
  migrateEnvironmentAccess,
  migrateGatewayAccess,
  migrationWizardScope,
  singleEnvironmentTools as mcpTools,
} from '../domain/session-migration'
import { errorMessage } from '../domain/helpers'
import { credentialScopeLabel, integrationCredentialTypeLabel, registryModeLabel } from '../domain/labels'
import type {
  CreateMCPGatewayTokenPayload,
  CredentialTestResult,
  IntegrationCredential,
  IntegrationCredentialType,
  MCPSession,
  MCPGatewayToken,
} from '../domain/types'
import { StateBlock } from '../components/StateBlock'
import { CredentialTestAlert, sanitizeCredentialTestText } from '../components/CredentialTestAlert'
import { Panel, PanelBody, Section } from '@/shell/components/primitives.tsx'
import { AgentEnvTable } from '../components/AgentEnvTable'
import { McpOnboardingDialog } from '../../shared/McpOnboardingDialog'
import { absoluteMcpEndpoint, mcpClientConfigs } from '@/domain/mcp-client-configs'
import { formatDate } from '@/utils/format'
import { registryState } from '../domain/registry-state'
import { EnvironmentAlerts, EnvironmentSelect, useAgentEnvEnvironments } from './EnvironmentSelector'
import { AuditHistory } from '../components/AuditHistory'
import { AccessGuide, MaskedPrivateKey } from '../components/AccessGuide'
import { readOnlyTool, toolLabel } from '../domain/access'
const allTools = '__all__'
const toolsRule = [
  {
    required: true,
    type: 'array' as const,
    min: 1,
    get message() {
      return msg('请选择至少一个工具或明确授权全部工具')
    },
  },
  {
    validator: async (_: unknown, values: string[]) => {
      if (values?.includes(allTools) && values.length > 1) throw new Error(msg('全部工具与单项不能同时选择'))
    },
  },
]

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
  active: {
    get label() {
      return msg('有效')
    },
    color: 'success',
  },
  expired: {
    get label() {
      return msg('已过期')
    },
    color: 'warning',
  },
  revoked: {
    get label() {
      return msg('已吊销')
    },
  },
}

function groupedToolOptions(tools: string[]) {
  const options = (items: string[]) => items.map((value) => ({ value, label: toolLabel(value) }))
  return [
    { label: msg('完全授权'), options: [{ value: allTools, label: msg('全部工具（包括写入、重置与删除）') }] },
    { label: msg('只读工具'), options: options(tools.filter(readOnlyTool)) },
    {
      label: msg('写入与执行工具'),
      options: options(tools.filter((tool) => !readOnlyTool(tool) && !destructiveTools.has(tool))),
    },
    { label: msg('重置与删除（高风险）'), options: options(tools.filter((tool) => destructiveTools.has(tool))) },
  ].filter((group) => group.options.length)
}

function withFullToolConfirmation<T extends { allowed_tools?: string[] }>(values: T, scope: string, action: (values: T) => void) {
  const list = values.allowed_tools ?? []
  if (!list.length) return
  if (list.every(readOnlyTool)) {
    action(values)
    return
  }
  const all = list.includes(allTools)
  Modal.confirm({
    title: all ? msg('签发拥有全部工具权限的令牌？') : msg('确认授予写入或执行权限？'),
    content:
      scope +
      msg('。') +
      (all
        ? msg('将允许全部工具，包括写入、执行、重置或删除。')
        : list
            .filter((name) => !readOnlyTool(name))
            .map(toolLabel)
            .join(msg('、'))),
    okText: msg('仍要签发'),
    okButtonProps: { danger: true },
    cancelText: msg('返回修改'),
    onOk: () => action({ ...values, allowed_tools: all ? [] : list }),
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
  const msg = useMessage()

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
    { kind: 'environment'; envId: string; source: string; tools: string[] } | { kind: 'gateway'; token: MCPGatewayToken } | null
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
  const [migrated, setMigrated] = useState<string[]>([])
  const tenant = Form.useWatch('tenant', gatewayTokenForm)
  const project = Form.useWatch('project', gatewayTokenForm)
  const ttl = Form.useWatch('ttl_minutes', gatewayTokenForm)
  const otherTenant = Boolean(tenant && tenant !== context.scope.tenant)
  const remoteProjects = useQuery({
    queryKey: ['agentenv', 'token-projects', context.currentUser, tenant],
    queryFn: async () => {
      const list = await userApi.projects(context.currentUser!, tenant!)
      return (list.items ?? []).map((p) => p.metadata.name)
    },
    enabled: gatewayTokenOpen && otherTenant && Boolean(context.currentUser),
    retry: false,
  })
  const gatewayProjects = otherTenant
    ? (remoteProjects.data ?? [])
    : (context.scope.projects?.map((p) => p.name) ?? [context.scope.project].filter(Boolean))
  const scopeSummary = msg(
    '{{0}} 跨环境令牌 · {{1}} / {{2}} · {{3}} 分钟，与上方当前环境无关',
    gatewayTokenScope === 'ci' ? 'CI' : msg('个人'),
    tenant || msg('所有获授权租户'),
    project || msg('所有获授权项目'),
    ttl || 1440,
  )
  const catalogue = useQuery({
    queryKey: ['agentenv', 'gateway-tools', gatewayTokenScope],
    queryFn: ({ signal }) => context.api.listGatewayTools(gatewayTokenScope || 'user', { signal }),
    enabled: gatewayTokenOpen && Boolean(gatewayTokenScope),
  })
  const [usageTarget, setUsageTarget] = useState<IntegrationCredential>()
  const [testTarget, setTestTarget] = useState<IntegrationCredential | null>(null)
  const [testRepoUrl, setTestRepoUrl] = useState('')
  const [testResult, setTestResult] = useState<CredentialTestResult>()
  const [testError, setTestError] = useState('')
  const [testPending, setTestPending] = useState(false)
  const usage = useQuery({
    queryKey: ['agentenv', 'integration-credential-usage', usageTarget?.id, context.scope.tenant, context.currentUser],
    queryFn: ({ signal }) => context.api.getIntegrationCredentialUsage(usageTarget!.id, context.scope.tenant, { signal }),
    enabled: Boolean(usageTarget),
    gcTime: 0,
    retry: false,
  })
  const referenced = Boolean(usage.data && (usage.data.project_count > 0 || usage.data.upstream_count > 0))
  const environments = useAgentEnvEnvironments(context, selectedEnvId, onSelectEnvironment)
  const integrationCredentials = useQuery({
    queryKey: ['agentenv', 'integration-credentials', context.scope.tenant],
    queryFn: ({ signal }) => context.api.listIntegrationCredentials({ signal }, context.scope.tenant),
    enabled: Boolean(context.platformAdmin || context.scope.tenant),
  })
  const registryStatus = useQuery({
    queryKey: ['agentenv', 'registry-status', context.scope.cluster],
    queryFn: ({ signal }) => context.api.getRegistryStatus({ signal }),
    enabled: Boolean(context.scope.cluster) && section === 'registry',
    refetchInterval: (query) => (!query.state.error && registryState(query.state.data) === '启用中' ? 4000 : false),
  })
  const sessions = useQuery({
    queryKey: ['agentenv', 'mcp-sessions', selectedEnvId],
    queryFn: ({ signal }) => context.api.listMCPSessions(selectedEnvId, { signal }),
    enabled: Boolean(environments.selected),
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
  const migration =
    migrationTarget?.kind === 'gateway'
      ? migrateGatewayAccess(migrationTarget.token)
      : migrationTarget && migrationEnv
        ? migrateEnvironmentAccess(migrationEnv, migrationTarget.tools)
        : undefined
  const migrationTenant = (migrationTarget?.kind === 'gateway' && migrationTarget.token.tenant) || migrationEnv?.tenant || undefined
  const migrationProject = (migrationTarget?.kind === 'gateway' && migrationTarget.token.project) || migrationEnv?.project || undefined
  const migrationGroup = useQuery({
    queryKey: ['agentenv', 'credentials', 'migration-group', migrationEnv?.cluster, migrationEnv?.namespace, migrationEnv?.group_uid],
    queryFn: async () => {
      if (!migrationEnv?.group_uid) return null
      const page = await agentApi.listResourceGroups(migrationEnv.namespace, migrationEnv.cluster)
      return page.items.find((group) => (group.metadata.uid || group.status?.groupUID) === migrationEnv.group_uid) || null
    },
    enabled: Boolean(migration?.kind === 'environment' && migrationEnv?.group_uid && migrationEnv.namespace && migrationEnv.cluster),
    retry: false,
  })

  const [integrationAudit, setIntegrationAudit] = useState<{ entity: string; updatedAt: number }>()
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
    onSuccess: async (credential) => {
      if (credential?.name) setIntegrationAudit({ entity: credential.name, updatedAt: Date.now() })
      setIntegrationOpen(false)
      setDialogError('')
      integrationForm.resetFields()
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'integration-credentials'] })
      void message.success(msg('集成凭据已创建'))
    },
    onError: (error) => setDialogError(errorMessage(error)),
  })
  const removeIntegration = useMutation({
    mutationFn: (id: number) => context.api.deleteIntegrationCredential(id, context.scope.tenant),
    onSuccess: async (_, id) => {
      setIntegrationAudit({ entity: String(id), updatedAt: Date.now() })
      setUsageTarget(undefined)
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'integration-credentials'] })
      void message.success(msg('集成凭据已删除'))
    },
    onError: (error) => {
      void message.error(errorMessage(error))
      void usage.refetch()
    },
  })
  const enableBuiltinRegistry = useMutation({
    mutationFn: () => context.api.enableBuiltinRegistry(),
    onSuccess: async (status) => {
      queryClient.setQueryData(['agentenv', 'registry-status', context.scope.cluster], status)
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'registry-status'] })
      if (status.failure) void message.error(msg('镜像仓启用失败，') + status.failure)
      else void message.success(status.ready ? msg('平台内置镜像仓已就绪') : msg('启用请求已提交，请等待镜像仓就绪'))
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
        title: msg('接入单环境 MCP · {{0}}', selectedEnvId),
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
      void message.success(msg('MCP 会话已吊销'))
    },
    onError: (error) => void message.error(errorMessage(error)),
  })
  const issueGatewayToken = useMutation({
    mutationFn: (values: GatewayTokenForm) => {
      if (values.project && (!values.tenant || !gatewayProjects.includes(values.project)))
        throw new Error(msg('所选项目已不在当前租户授权范围，请重新选择'))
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
      void message.success(msg('MCP 网关令牌已吊销'))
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
  const openCredentialTest = (row: IntegrationCredential) => {
    setTestTarget(row)
    setTestRepoUrl('')
    setTestResult(undefined)
    setTestError('')
  }
  const runCredentialTest = async () => {
    if (!testTarget || testPending) return
    const repoUrl = testRepoUrl.trim()
    if (!repoUrl) return
    setTestPending(true)
    setTestError('')
    setTestResult(undefined)
    try {
      setTestResult(await context.api.testIntegrationCredential(testTarget.id, repoUrl, testTarget.tenant || context.scope.tenant))
    } catch (error) {
      setTestError(errorMessage(error))
    } finally {
      setTestPending(false)
    }
  }

  if (!context.scope.cluster) return <Alert type="info" showIcon title={msg('选择集群后管理模型与 MCP 凭据。')} />

  return (
    <section className="grid min-w-0 grid-cols-1 gap-3 [overflow-wrap:anywhere]" data-testid="agentenv-credentials-view">
      <Tabs
        activeKey={section}
        onChange={(key) => setSection(key as typeof section)}
        items={[
          { key: 'mcp', label: msg('MCP 接入') },
          { key: 'integrations', label: msg('集成凭据') },
          { key: 'registry', label: msg('内置镜像仓') },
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
            if (environments.enabled) void environments.refetch()
            if (context.platformAdmin || context.scope.tenant) void integrationCredentials.refetch()
            void registryStatus.refetch()
            void gatewayTokens.refetch()
            if (environments.selected) void sessions.refetch()
          }}
        >
          {msg('刷新')}
        </Button>
      </div>

      {section === 'mcp' && sessions.error ? (
        <Alert type="error" showIcon title={msg('MCP 会话加载失败')} description={errorMessage(sessions.error)} />
      ) : null}
      {section === 'mcp' && <EnvironmentAlerts environments={environments} />}
      {section === 'integrations' && !context.platformAdmin && !context.scope.tenant && (
        <Alert type="warning" title={msg('请先选择租户后查询集成凭据')} />
      )}
      {section === 'integrations' && integrationCredentials.error ? (
        <Alert type="error" showIcon title={msg('集成凭据加载失败')} description={errorMessage(integrationCredentials.error)} />
      ) : null}
      {section === 'mcp' && gatewayTokens.error ? (
        <Alert type="error" showIcon title={msg('MCP 网关令牌加载失败')} description={errorMessage(gatewayTokens.error)} />
      ) : null}
      {section === 'mcp' ? (
        <Alert
          className="mb-3"
          type="warning"
          showIcon
          title={msg('旧版环境与网关凭据只保留现状，不提供升级')}
          description={msg(
            '旧凭据不会自动获得更大授权，也没有原地升级入口。请在对应行点击「重建为会话」，通过四步向导以最小权限创建新的资源 MCP 会话。新会话由所有者重新确认资源范围、能力与审批，旧令牌保持原范围直至吊销或过期。控制台助手与个人授权由平台 MCP 管理（/mcp/platform），资源访问统一使用会话的 /mcp。',
          )}
          data-test="legacy-credentials-notice"
        />
      ) : null}
      {section === 'mcp' && <AccessGuide context={context} />}
      {section === 'integrations' && integrationAudit && (
        <AuditHistory key={integrationAudit.updatedAt} context={context} {...integrationAudit} />
      )}
      {section === 'integrations' ? (
        <Panel>
          <PanelBody>
            <Section
              title={msg('集成凭据')}
              extra={
                <>
                  <Space className="ml-auto" size={4} wrap>
                    <Button type="primary" size="small" icon={<Plus size={13} />} onClick={() => openIntegration('multica_token')}>
                      {msg('新增 Multica Token')}
                    </Button>
                    <Button size="small" icon={<Plus size={13} />} onClick={() => openIntegration('mesh_token')}>
                      {msg('新增 Mesh Token')}
                    </Button>
                    <Button size="small" icon={<GitBranch size={13} />} onClick={() => openIntegration('git_https')}>
                      {msg('新增 Git HTTPS')}
                    </Button>
                    <Button size="small" icon={<GitBranch size={13} />} onClick={() => openIntegration('git_ssh')}>
                      {msg('新增 Git SSH')}
                    </Button>
                    <Button size="small" icon={<Box size={13} />} onClick={() => openIntegration('container_registry')}>
                      {msg('新增镜像仓')}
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
                emptyText={msg('暂无集成凭据')}
                minHeight={140}
              >
                <AgentEnvTable<IntegrationCredential>
                  rowKey="id"
                  size="small"
                  pagination={false}
                  dataSource={integrationCredentials.data?.items ?? []}
                  columns={[
                    { title: msg('名称'), dataIndex: 'name' },
                    {
                      title: msg('类型'),
                      dataIndex: 'type',
                      render: (value: string) => <Tag>{integrationCredentialTypeLabel(value)}</Tag>,
                    },
                    { title: msg('作用域'), dataIndex: 'scope', width: 100, render: (value: string) => credentialScopeLabel(value) },
                    { title: msg('租户'), dataIndex: 'tenant', render: (value: string) => value || '-' },
                    { title: msg('说明'), dataIndex: 'description', render: (value: string) => value || '-' },
                    {
                      title: msg('操作'),
                      key: 'actions',
                      width: 180,
                      render: (_value, row) => (
                        <Space size={0} wrap>
                          {row.type === 'git_https' || row.type === 'git_ssh' ? (
                            <Button type="link" size="small" onClick={() => openCredentialTest(row)}>
                              {msg('测试连通性')}
                            </Button>
                          ) : null}
                          <Button type="link" danger size="small" icon={<Trash2 size={13} />} onClick={() => setUsageTarget(row)}>
                            {msg('删除')}
                          </Button>
                        </Space>
                      ),
                    },
                  ]}
                />
              </StateBlock>
            </Section>
          </PanelBody>
        </Panel>
      ) : null}
      <Modal
        title={msg('删除集成凭据 {{0}}？', usageTarget?.name ?? '')}
        open={Boolean(usageTarget)}
        okText={msg('删除')}
        cancelText={msg('取消')}
        confirmLoading={removeIntegration.isPending}
        okButtonProps={{ danger: true, disabled: usage.isFetching || !!usage.error || !usage.data || referenced }}
        onCancel={() => setUsageTarget(undefined)}
        onOk={() => {
          if (usageTarget && !referenced && usage.data && !usage.error && !usage.isFetching) removeIntegration.mutate(usageTarget.id)
        }}
      >
        {usage.isFetching ? (
          msg('正在核对所有工程和网关上游…')
        ) : usage.error ? (
          <Alert
            type="error"
            title={msg('依赖查询失败，无法删除')}
            description={errorMessage(usage.error)}
            action={<Button onClick={() => void usage.refetch()}>{msg('重试')}</Button>}
          />
        ) : usage.data ? (
          <Space direction="vertical">
            <Alert
              type={referenced ? 'warning' : 'info'}
              title={referenced ? msg('请先替换关联凭据，再重试删除。') : msg('没有直接引用，删除后无法恢复。')}
              description={msg('统计覆盖所有作用域，仅展示可见名称。')}
            />
            <span>
              {msg('工程')} {usage.data.project_count} {msg('个 ·')} {usage.data.projects.join(msg('、')) || msg('无可见引用')}
            </span>
            <span>
              {msg('MCP 网关上游')} {usage.data.upstream_count} {msg('个 ·')} {usage.data.upstreams.join(msg('、')) || msg('无可见引用')}
            </span>
            <span>
              {msg('可选用此凭据类型的模板（非直接引用） ·')} {usage.data.compatible_templates.join(msg('、')) || msg('无')}
            </span>
          </Space>
        ) : null}
      </Modal>
      <Modal
        open={Boolean(testTarget)}
        title={testTarget ? msg('测试连通性 · {{0}}', testTarget.name) : msg('测试连通性')}
        width="min(560px, 96vw)"
        destroyOnHidden
        okText={msg('测试')}
        cancelText={msg('关闭')}
        confirmLoading={testPending}
        okButtonProps={{ disabled: !testRepoUrl.trim() }}
        onCancel={() => setTestTarget(null)}
        onOk={() => void runCredentialTest()}
      >
        <div className="grid gap-3">
          <div>
            <label className="mb-1 block text-xs text-ink-sub" htmlFor="agentenv-credential-test-repo-url">
              {msg('Git 仓库地址')}
            </label>
            <Input
              id="agentenv-credential-test-repo-url"
              aria-label={msg('Git 仓库地址')}
              value={testRepoUrl}
              placeholder="https://git.example.com/group/repo.git"
              onChange={(event) => setTestRepoUrl(event.target.value)}
              onPressEnter={() => {
                if (testRepoUrl.trim() && !testPending) void runCredentialTest()
              }}
            />
          </div>
          {testError ? <Alert type="error" showIcon title={msg('测试失败')} description={sanitizeCredentialTestText(testError)} /> : null}
          {testResult ? <CredentialTestAlert result={testResult} /> : null}
        </div>
      </Modal>

      {section === 'registry' ? (
        <Panel>
          <PanelBody>
            <Section
              title={msg('内置镜像仓库')}
              extra={
                <>
                  <Tag
                    color={
                      registryStatus.error || registryStatus.data?.failure
                        ? 'error'
                        : registryStatus.data?.ready
                          ? 'success'
                          : registryStatus.data?.builtin_enabled
                            ? 'warning'
                            : 'default'
                    }
                  >
                    {msg(registryState(registryStatus.data, registryStatus.isError))}
                  </Tag>
                  {context.platformAdmin ? (
                    <Button
                      className="ml-auto"
                      type="primary"
                      size="small"
                      icon={<ShieldCheck size={13} />}
                      loading={enableBuiltinRegistry.isPending}
                      disabled={Boolean(
                        !registryStatus.data || registryStatus.error || registryStatus.data.ready || registryStatus.data.builtin_enabled,
                      )}
                      onClick={() => enableBuiltinRegistry.mutate()}
                    >
                      {msg('一键启用内置镜像仓')}
                    </Button>
                  ) : null}
                </>
              }
            >
              {registryStatus.error ? (
                <Alert
                  type="error"
                  showIcon
                  title={msg('镜像仓状态加载失败')}
                  description={errorMessage(registryStatus.error)}
                  action={<Button onClick={() => void registryStatus.refetch()}>{msg('重试')}</Button>}
                />
              ) : null}
              {!registryStatus.error && registryStatus.data?.failure && (
                <Alert
                  type="error"
                  title={msg('内置镜像仓未就绪')}
                  description={registryStatus.data.failure + msg('。请管理员核对 registry 部署、Service 和存储卷后刷新。')}
                  action={<Button onClick={() => void registryStatus.refetch()}>{msg('刷新')}</Button>}
                />
              )}
              {!registryStatus.error && registryState(registryStatus.data) === '启用中' && (
                <Alert type="info" title={msg('正在等待 registry 副本就绪，每 4 秒刷新。若长时间未完成，请检查部署事件和存储卷。')} />
              )}
              {registryStatus.data ? (
                <div className="agentenv-registry-status">
                  <div>
                    <Typography.Text type="secondary">{msg('默认模式')}</Typography.Text>
                    <div>{registryModeLabel(registryStatus.data.default_mode)}</div>
                  </div>
                  <div>
                    <Typography.Text type="secondary">{msg('构建推送地址')}</Typography.Text>
                    <div className="font-mono">{registryStatus.data.push_endpoint}</div>
                  </div>
                  <div>
                    <Typography.Text type="secondary">{msg('节点拉取地址')}</Typography.Text>
                    <div className="font-mono">{registryStatus.data.pull_endpoint}</div>
                  </div>
                  <div>
                    <Typography.Text type="secondary">{msg('命名空间 / NodePort')}</Typography.Text>
                    <div className="font-mono">
                      {registryStatus.data.namespace} / {registryStatus.data.node_port}
                    </div>
                  </div>
                </div>
              ) : (
                <Typography.Text type="secondary">{msg('暂无可用镜像仓状态。')}</Typography.Text>
              )}
            </Section>
          </PanelBody>
        </Panel>
      ) : null}

      {section === 'mcp' ? (
        <Panel>
          <PanelBody>
            <Section
              title={msg('MCP 网关访问令牌（PAT）')}
              extra={
                <>
                  <Button className="ml-auto" type="primary" size="small" icon={<ShieldCheck size={13} />} onClick={openGatewayToken}>
                    {msg('签发网关令牌')}
                  </Button>
                </>
              }
            >
              <Typography.Paragraph type="secondary">
                {msg('供本地 dsh、Claude Code、Cursor、Codex、Antigravity 和 CI 流水线访问跨环境 MCP 网关。')}
              </Typography.Paragraph>
              <StateBlock
                loading={gatewayTokens.isLoading}
                empty={!gatewayTokens.isLoading && !gatewayTokens.error && (gatewayTokens.data?.items.length ?? 0) === 0}
                emptyText={msg('暂无 MCP 网关访问令牌')}
                minHeight={140}
              >
                <AgentEnvTable<MCPGatewayToken>
                  rowKey="id"
                  size="small"
                  pagination={false}
                  dataSource={gatewayTokens.data?.items ?? []}
                  scroll={{ x: 1120 }}
                  columns={[
                    { title: msg('名称'), dataIndex: 'name', width: 160, fixed: 'left' },
                    {
                      title: msg('前缀 token_prefix'),
                      dataIndex: 'token_prefix',
                      width: 140,
                      render: (value: string) => <span className="font-mono">{value}</span>,
                    },
                    {
                      title: msg('作用域'),
                      dataIndex: 'scope_type',
                      width: 120,
                      render: (value: MCPGatewayToken['scope_type']) => (
                        <Tag>{value === 'ci' ? msg('CI 流水线') : value === 'env' ? msg('环境') : msg('个人 Agent')}</Tag>
                      ),
                    },
                    {
                      title: msg('工具权限'),
                      dataIndex: 'allowed_tools',
                      width: 160,
                      render: (tools?: string[]) => {
                        const list = tools || []
                        const readOnly = list.length > 0 && list.every(readOnlyTool)
                        return (
                          <Tag
                            color={list.length === 0 || !readOnly ? 'warning' : 'success'}
                            title={list.length ? list.join(msg('、')) : msg('未限制工具，包含写入与删除')}
                          >
                            {list.length === 0
                              ? msg('全部工具（含写入）')
                              : readOnly
                                ? msg('只读 · {{0}} 项', list.length)
                                : msg('含写入 · {{0}} 项', list.length)}
                          </Tag>
                        )
                      },
                    },
                    {
                      title: msg('租户/项目'),
                      key: 'tenant_project',
                      minWidth: 180,
                      render: (_value, row) => [row.tenant, row.project].filter(Boolean).join(' / ') || '-',
                    },
                    {
                      title: msg('状态'),
                      dataIndex: 'status',
                      width: 100,
                      render: (value: string) => (
                        <Tag color={credentialStatus[value]?.color || 'default'}>{credentialStatus[value]?.label || value}</Tag>
                      ),
                    },
                    {
                      title: msg('过期时间'),
                      dataIndex: 'expires_at',
                      width: 190,
                      render: (value?: string) => (value ? formatDate(value) : msg('永不过期')),
                    },
                    {
                      title: msg('最近使用'),
                      dataIndex: 'last_used_at',
                      width: 190,
                      render: (value?: string) => (value ? formatDate(value) : '—'),
                    },
                    {
                      title: msg('操作'),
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
                              disabled={!canMigrate || row.allowed_tools === undefined}
                              title={
                                row.allowed_tools === undefined
                                  ? msg('未读取到原凭据的工具权限')
                                  : canMigrate
                                    ? undefined
                                    : msg('当前工作空间未找到该环境，无法预填迁移向导')
                              }
                              onClick={() => setMigrationTarget({ kind: 'gateway', token: row })}
                            >
                              {msg('重建为会话')}
                            </Button>
                            <Popconfirm
                              title={msg('吊销网关令牌 {{0}}？', row.name)}
                              description={msg('吊销后使用该令牌的 Agent 与 CI 将立即无法访问网关。')}
                              okText={msg('确认吊销')}
                              cancelText={msg('取消')}
                              onConfirm={() => revokeGatewayToken.mutate(row.id)}
                            >
                              <Button
                                type="link"
                                danger
                                size="small"
                                disabled={row.status !== 'active' || revokeGatewayToken.isPending}
                                loading={revokeGatewayToken.isPending && revokeGatewayToken.variables === row.id}
                              >
                                {msg('吊销')}
                              </Button>
                            </Popconfirm>
                            {row.status === 'active' && migrated.includes(row.id) && (
                              <span>{msg('新会话已创建，旧令牌仍有效。验证连接后可吊销。')}</span>
                            )}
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

      <div className="grid min-w-0 grid-cols-1 gap-3">
        {section === 'mcp' ? (
          <Panel>
            <PanelBody>
              <Section
                title={msg('单环境 MCP 会话 Token')}
                extra={
                  <>
                    <Button
                      className="ml-auto"
                      type="primary"
                      size="small"
                      icon={<ShieldCheck size={13} />}
                      disabled={!environments.selected}
                      onClick={openMCP}
                    >
                      {msg('签发 MCP Token')}
                    </Button>
                  </>
                }
              >
                <StateBlock
                  loading={sessions.isLoading}
                  empty={!sessions.isLoading && !sessions.error && (sessions.data?.items.length ?? 0) === 0}
                  emptyText={msg('暂无 MCP 会话')}
                  minHeight={160}
                >
                  <AgentEnvTable<MCPSession>
                    rowKey="id"
                    size="small"
                    pagination={false}
                    dataSource={sessions.data?.items ?? []}
                    columns={[
                      { title: msg('客户端'), dataIndex: 'client_name', width: 120 },
                      {
                        title: msg('工具白名单'),
                        dataIndex: 'allowed_tools',
                        minWidth: 150,
                        render: (tools: string[]) => (tools.length ? tools.join(', ') : msg('全部 22 工具（含写入）')),
                      },
                      {
                        title: msg('状态'),
                        dataIndex: 'status',
                        width: 90,
                        render: (value: string) => (
                          <Tag color={credentialStatus[value]?.color || 'default'}>{credentialStatus[value]?.label || value}</Tag>
                        ),
                      },
                      {
                        title: msg('过期时间'),
                        dataIndex: 'expires_at',
                        width: 170,
                        render: (value: string) => formatDate(value),
                      },
                      {
                        title: msg('操作'),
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
                                disabled={!canMigrate || row.allowed_tools === undefined}
                                title={
                                  row.allowed_tools === undefined
                                    ? msg('未读取到原凭据的工具权限')
                                    : canMigrate
                                      ? undefined
                                      : msg('当前工作空间未找到该环境，无法预填迁移向导')
                                }
                                onClick={() =>
                                  setMigrationTarget({
                                    kind: 'environment',
                                    envId: row.env_id || selectedEnvId,
                                    source: row.id,
                                    tools: row.allowed_tools || [],
                                  })
                                }
                              >
                                {msg('重建为会话')}
                              </Button>
                              <Popconfirm
                                title={msg('吊销 MCP 会话 {{0}}？', row.client_name || row.id)}
                                description={msg('吊销后使用该令牌的客户端将立即无法访问此环境。')}
                                okText={msg('确认吊销')}
                                cancelText={msg('取消')}
                                onConfirm={() => revokeMCP.mutate(row.id)}
                              >
                                <Button
                                  type="link"
                                  danger
                                  size="small"
                                  disabled={row.status !== 'active' || revokeMCP.isPending}
                                  loading={revokeMCP.isPending && revokeMCP.variables === row.id}
                                >
                                  {msg('吊销')}
                                </Button>
                              </Popconfirm>
                              {row.status === 'active' && migrated.includes(row.id) && (
                                <span>{msg('新会话已创建，旧令牌仍有效。验证连接后可吊销。')}</span>
                              )}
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
            ? msg('新增 Git HTTPS 凭据')
            : integrationType === 'git_ssh'
              ? msg('新增 Git SSH 凭据')
              : integrationType === 'container_registry'
                ? msg('新增容器镜像仓库凭据')
                : msg('新增{{0}} 凭据', integrationCredentialTypeLabel(integrationType))
        }
        width="min(560px, 96vw)"
        destroyOnHidden
        okText={msg('创建凭据')}
        cancelText={msg('取消')}
        confirmLoading={createIntegration.isPending}
        onCancel={() => setIntegrationOpen(false)}
        onOk={() => integrationForm.submit()}
      >
        {dialogError ? <Alert className="mb-3" type="error" showIcon title={dialogError} /> : null}
        <Form form={integrationForm} layout="vertical" onFinish={(values) => createIntegration.mutate(values)}>
          <Form.Item name="type" hidden>
            <Input />
          </Form.Item>
          <Form.Item name="name" label={msg('凭据名称')} rules={[{ required: true, message: msg('请输入凭据名称') }]}>
            <Input
              placeholder={
                integrationType === 'container_registry' ? 'harbor-shop' : integrationType === 'mesh_token' ? 'mesh-osc' : 'multica-osc'
              }
            />
          </Form.Item>
          <Form.Item name="scope" label={msg('作用域')} rules={[{ required: true }]}>
            <Select
              options={[
                { value: 'tenant', label: msg('租户') },
                { value: 'platform', label: msg('平台') },
              ]}
            />
          </Form.Item>
          {integrationScope === 'tenant' ? (
            <Form.Item
              name="tenant"
              label={msg('租户')}
              rules={
                isTokenCredential
                  ? [
                      { required: true, message: msg('请选择租户') },
                      { type: 'enum', enum: tenantOptions.map(({ value }) => value), message: msg('请重新选择可用租户') },
                    ]
                  : [{ required: true, message: msg('请输入租户') }]
              }
            >
              {isTokenCredential ? (
                <Select
                  showSearch
                  optionFilterProp="label"
                  placeholder={msg('请选择租户')}
                  options={tenantOptions}
                  notFoundContent={msg('没有匹配的可用租户')}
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
              rules={[{ required: true, message: msg('请输入 Token') }]}
            >
              <Input.Password autoComplete="off" />
            </Form.Item>
          ) : null}
          {integrationType === 'git_https' ? (
            <>
              <Form.Item name="host" label={msg('Git Host（可选）')}>
                <Input className="font-mono" placeholder="git.example.com" />
              </Form.Item>
              <Form.Item name="username" label={msg('用户名')} rules={[{ required: true, message: msg('请输入用户名') }]}>
                <Input autoComplete="off" />
              </Form.Item>
              <Form.Item
                name="token_or_password"
                label={msg('Token / 密码')}
                rules={[{ required: true, message: msg('请输入 Token 或密码') }]}
              >
                <Input.Password autoComplete="new-password" />
              </Form.Item>
            </>
          ) : null}
          {integrationType === 'git_ssh' ? (
            <>
              <Form.Item name="host" label={msg('Git Host（可选）')}>
                <Input className="font-mono" placeholder="git.example.com" />
              </Form.Item>
              <Form.Item name="private_key" label={msg('SSH 私钥')} rules={[{ required: true, message: msg('请输入 SSH 私钥') }]}>
                <MaskedPrivateKey />
              </Form.Item>
              <Form.Item
                name="known_hosts"
                label={msg('known_hosts（可选）')}
                extra={msg('可选。填写后严格校验主机指纹（StrictHostKeyChecking=yes）；留空时将使用 accept-new。')}
              >
                <Input.TextArea className="font-mono" rows={3} />
              </Form.Item>
            </>
          ) : null}
          {integrationType === 'container_registry' ? (
            <>
              <Form.Item name="server" label={msg('Registry 地址')} rules={[{ required: true, message: msg('请输入 Registry 地址') }]}>
                <Input className="font-mono" placeholder="harbor.example.com" />
              </Form.Item>
              <Form.Item name="namespace" label={msg('项目前缀 / Namespace')} rules={[{ required: true, message: msg('请输入项目前缀') }]}>
                <Input className="font-mono" placeholder="shop" />
              </Form.Item>
              <div className="grid gap-3 md:grid-cols-2">
                <Form.Item name="username" label={msg('用户名')} rules={[{ required: true, message: msg('请输入用户名') }]}>
                  <Input autoComplete="off" />
                </Form.Item>
                <Form.Item name="password" label={msg('密码')} rules={[{ required: true, message: msg('请输入密码') }]}>
                  <Input.Password autoComplete="new-password" />
                </Form.Item>
              </div>
              <Form.Item name="insecure" label={msg('允许 HTTP / 自签名仓库')} valuePropName="checked">
                <Switch />
              </Form.Item>
            </>
          ) : null}
          <Form.Item name="description" label={msg('说明')}>
            <Input />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        open={gatewayTokenOpen}
        title={msg('签发 MCP 网关访问令牌')}
        width="min(640px, 96vw)"
        destroyOnHidden
        okText={msg('确认签发')}
        cancelText={msg('取消')}
        confirmLoading={issueGatewayToken.isPending}
        onCancel={() => setGatewayTokenOpen(false)}
        onOk={() => gatewayTokenForm.submit()}
      >
        {dialogError ? <Alert className="mb-3" type="error" showIcon title={dialogError} /> : null}
        <Form
          form={gatewayTokenForm}
          layout="vertical"
          onFinish={(values) => withFullToolConfirmation(values, scopeSummary, (confirmed) => issueGatewayToken.mutate(confirmed))}
        >
          <Alert type="info" title={scopeSummary} className="mb-3" />
          <Form.Item name="name" label={msg('令牌名称')} rules={[{ required: true, message: msg('请输入令牌名称') }]}>
            <Input placeholder={msg('例如 laptop-claude 或 deploy-ci')} />
          </Form.Item>
          <Form.Item name="scope_type" label={msg('使用场景')} rules={[{ required: true }]}>
            <Select
              options={[
                { value: 'user', label: msg('个人 Agent') },
                { value: 'ci', label: msg('CI 流水线') },
              ]}
            />
          </Form.Item>
          <div className="grid gap-3 md:grid-cols-2">
            <Form.Item
              name="tenant"
              label={msg('租户')}
              rules={gatewayTokenScope === 'ci' ? [{ required: true, message: msg('CI 令牌必须指定租户') }] : undefined}
            >
              <Select
                showSearch
                allowClear
                options={tenantOptions}
                onChange={() => gatewayTokenForm.setFieldValue('project', undefined)}
                placeholder={msg('CI 令牌必填')}
              />
            </Form.Item>
            <Form.Item
              name="project"
              label={msg('项目')}
              extra={
                otherTenant && remoteProjects.error ? (
                  <>
                    <span>{msg('读取所选租户的授权项目失败')}</span>
                    <Button type="link" size="small" onClick={() => void remoteProjects.refetch()}>
                      {msg('重试')}
                    </Button>
                  </>
                ) : undefined
              }
            >
              <Select
                showSearch
                allowClear
                disabled={!tenant || remoteProjects.isFetching || (otherTenant && !context.currentUser)}
                loading={remoteProjects.isFetching}
                options={gatewayProjects.map((value) => ({ value }))}
                notFoundContent={remoteProjects.error ? msg('授权项目加载失败') : msg('当前租户无获授权项目')}
                placeholder={tenant ? msg('可选，留空覆盖租户内全部获授权项目') : msg('请先选择租户')}
              />
            </Form.Item>
          </div>
          <Form.Item name="ttl_minutes" label={msg('有效期（分钟）')} extra={msg('默认 1440 分钟，最长 365 天。')}>
            <InputNumber min={1} max={525600} className="w-full" />
          </Form.Item>
          {catalogue.error && (
            <Alert
              type="warning"
              title={msg('目录加载失败，暂列基础工具，可重试读取完整清单')}
              action={<Button onClick={() => void catalogue.refetch()}>{msg('重试')}</Button>}
            />
          )}
          <Form.Item name="allowed_tools" label={msg('工具白名单')} rules={toolsRule} extra={msg('默认只读，选择全部工具前请先清空单项。')}>
            <Select
              mode="multiple"
              allowClear
              loading={catalogue.isLoading}
              optionFilterProp="label"
              placeholder={msg('请选择工具')}
              options={groupedToolOptions(catalogue.data?.items?.length ? catalogue.data.items : gatewayTools)}
            />
          </Form.Item>
        </Form>
      </Modal>

      {issuedGatewayToken ? (
        <McpOnboardingDialog
          open
          title={msg('接入 MCP 网关')}
          description={msg('供本地 Agent 或 CI 访问跨环境网关；令牌明文只在本次响应中返回。')}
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
        open={mcpOpen && Boolean(environments.selected)}
        title={msg('签发单环境 MCP Token')}
        width="min(620px, 96vw)"
        destroyOnHidden
        okText={msg('确认签发')}
        cancelText={msg('取消')}
        confirmLoading={issueMCP.isPending}
        onCancel={() => setMcpOpen(false)}
        onOk={() => mcpForm.submit()}
      >
        {dialogError ? <Alert className="mb-3" type="error" showIcon title={dialogError} /> : null}
        <Form
          form={mcpForm}
          layout="vertical"
          onFinish={(values) =>
            withFullToolConfirmation(values, msg('单环境 {{0}} · {{1}}', environments.selected?.name, selectedEnvId), (confirmed) =>
              issueMCP.mutate(confirmed),
            )
          }
        >
          <Form.Item name="client_name" label={msg('客户端标识')}>
            <Input placeholder="claude-code / cursor" />
          </Form.Item>
          <Form.Item name="ttl_minutes" label={msg('有效期（分钟）')}>
            <InputNumber min={5} max={1440} className="w-full" />
          </Form.Item>
          <Form.Item
            name="allowed_tools"
            label={msg('工具白名单')}
            rules={toolsRule}
            extra={msg('默认只读。进程、日志和文件依赖运行时，截图等浏览器操作需 CDP 就绪，数据库工具需已绑定实例。')}
          >
            <Select
              mode="multiple"
              optionFilterProp="label"
              allowClear
              placeholder={msg('请选择工具')}
              options={groupedToolOptions(mcpTools)}
            />
          </Form.Item>
        </Form>
      </Modal>

      {issuedMcp ? (
        <McpOnboardingDialog
          open
          title={issuedMcp.title}
          description={msg('此令牌只能访问签发时选择的环境；关闭后不能恢复明文。')}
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
      {migrationTarget && migration && migration.kind === 'environment' && !migrationGroup.data ? (
        <Modal open title={msg('重建为会话')} footer={null} onCancel={() => setMigrationTarget(null)}>
          {migrationGroup.isFetching ? (
            msg('正在核对环境所属资源组…')
          ) : (
            <Alert
              type="error"
              title={msg('当前范围内无法确认环境所属资源组')}
              description={migrationGroup.error ? errorMessage(migrationGroup.error) : msg('请检查环境绑定和资源组访问权限。')}
              action={<Button onClick={() => void migrationGroup.refetch()}>{msg('重试')}</Button>}
            />
          )}
        </Modal>
      ) : migrationTarget && migration ? (
        <SessionWizard
          api={agentApi}
          gatewayApi={context.api}
          gatewayRoles={context}
          migration={migration}
          scope={migrationWizardScope(context, migrationEnv)}
          group={migration.kind === 'environment' ? migrationGroup.data || undefined : undefined}
          initialSelection={migration.kind === 'environment' && migrationEnv ? environmentSelection(migrationEnv) : undefined}
          initialLevel={migration.kind === 'environment' ? 'ResourceGroup' : migrationProject ? 'Project' : 'Tenant'}
          initialTenant={migrationTenant}
          initialProject={migrationProject}
          currentUser={context.currentUser || ''}
          onClose={() => setMigrationTarget(null)}
          onCreated={() => {
            setMigrated((current) => [...current, migrationTarget.kind === 'gateway' ? migrationTarget.token.id : migrationTarget.source])
            setMigrationTarget(null)
            void queryClient.invalidateQueries({ queryKey: ['agent', 'unified-sessions'] })
          }}
        />
      ) : null}
    </section>
  )
}
