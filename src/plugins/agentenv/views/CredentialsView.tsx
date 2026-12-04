import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Form, Input, InputNumber, Modal, Popconfirm, Select, Space, Table, Tag, Typography, message } from 'antd'
import { Copy, KeyRound, Pencil, Plus, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { AgentEnvContext } from '../domain/context'
import { errorMessage, llmProviderRouteLabel } from '../domain/helpers'
import type { EnvironmentInstance, LLMModel, LLMProvider, LLMProviderRoute, LLMVirtualKey, LLMWireAPI, MCPSession } from '../domain/types'
import { StateBlock } from '../components/StateBlock'

interface ProviderRouteForm {
  client_protocol: LLMProviderRoute['client_protocol']
  upstream_protocol: LLMProviderRoute['upstream_protocol']
  wire_api: LLMWireAPI
  base_url?: string
  mode: 'passthrough'
  enabled: boolean
}

interface ProviderForm {
  name: string
  scope: 'platform' | 'tenant'
  tenant?: string
  protocol: 'openai' | 'anthropic' | 'gemini'
  wire_api: LLMWireAPI
  base_url: string
  api_key?: string
  models?: LLMModel[]
  default_model?: string
  routes?: ProviderRouteForm[]
  enabled: boolean
}

interface MCPForm {
  client_name?: string
  ttl_minutes: number
  allowed_tools?: string[]
}

interface KeyForm {
  provider_id: number
  max_tokens?: number
  ttl_minutes?: number
}

interface IssuedSecret {
  title: string
  value: string
}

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

function defaultWireAPI(protocol: ProviderForm['protocol']): LLMWireAPI {
  if (protocol === 'anthropic') return 'anthropic-messages'
  if (protocol === 'gemini') return 'gemini'
  return 'openai-chat'
}

const wireAPIOptions = [
  { value: 'openai-chat', label: 'Chat Completions' },
  { value: 'openai-responses', label: 'Responses' },
  { value: 'anthropic-messages', label: 'Anthropic Messages' },
  { value: 'gemini', label: 'Gemini API' },
]

function wireAPILabel(value: LLMWireAPI | undefined): string {
  return wireAPIOptions.find((item) => item.value === value)?.label || value || '未设置'
}

function defaultAdditionalProtocol(primary: LLMProvider['protocol']): LLMProviderRoute['client_protocol'] {
  return primary === 'openai' ? 'anthropic' : 'openai'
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
  const [providerOpen, setProviderOpen] = useState(false)
  const [editingProvider, setEditingProvider] = useState<LLMProvider | null>(null)
  const [mcpOpen, setMcpOpen] = useState(false)
  const [keyOpen, setKeyOpen] = useState(false)
  const [issued, setIssued] = useState<IssuedSecret | null>(null)
  const [dialogError, setDialogError] = useState('')
  const [providerForm] = Form.useForm<ProviderForm>()
  const [mcpForm] = Form.useForm<MCPForm>()
  const [keyForm] = Form.useForm<KeyForm>()
  const providerScope = Form.useWatch('scope', providerForm)
  const providerProtocol = Form.useWatch('protocol', providerForm)
  const providerModels = Form.useWatch('models', providerForm)

  const environments = useQuery({
    queryKey: [
      'agentenv',
      'environments',
      context.scope.cluster,
      context.scope.namespace,
      context.scope.tenant,
      context.scope.project,
      true,
      false,
    ],
    queryFn: ({ signal }) =>
      context.api.listEnvironments(
        {
          cluster: context.scope.cluster || undefined,
          tenant: context.scope.tenant || undefined,
          project: context.scope.project || undefined,
        },
        { signal },
      ),
    enabled: Boolean(context.scope.cluster),
  })
  const providers = useQuery({
    queryKey: ['agentenv', 'llm-providers'],
    queryFn: ({ signal }) => context.api.listLLMProviders({ signal }),
  })
  const sessions = useQuery({
    queryKey: ['agentenv', 'mcp-sessions', selectedEnvId],
    queryFn: ({ signal }) => context.api.listMCPSessions(selectedEnvId, { signal }),
    enabled: Boolean(selectedEnvId),
  })
  const keys = useQuery({
    queryKey: ['agentenv', 'llm-keys', selectedEnvId],
    queryFn: ({ signal }) => context.api.listEnvLLMKeys(selectedEnvId, { signal }),
    enabled: Boolean(selectedEnvId),
  })

  useEffect(() => {
    const items = environments.data?.items
    if (!items) return
    if (!items.some((item) => item.id === selectedEnvId)) onSelectEnvironment(items[0]?.id ?? '')
  }, [environments.data?.items, onSelectEnvironment, selectedEnvId])

  const saveProvider = useMutation({
    mutationFn: async (values: ProviderForm) => {
      const models = (values.models ?? [])
        .map((model) => ({
          id: model.id?.trim(),
          display_name: model.display_name?.trim() || model.id?.trim(),
          context_window: Number(model.context_window || 0),
          max_output_tokens: Number(model.max_output_tokens || 0),
          reasoning_effort: model.reasoning_effort?.trim() || undefined,
        }))
        .filter((model) => model.id)
      const allowedModels = models.map((model) => model.id)
      const defaultModel = values.default_model?.trim() || allowedModels[0] || ''
      const routes = (values.routes ?? [])
        .map((route) => ({
          client_protocol: route.client_protocol,
          upstream_protocol: route.upstream_protocol || route.client_protocol,
          wire_api: route.wire_api || defaultWireAPI(route.client_protocol),
          base_url: route.base_url?.trim() || values.base_url.trim(),
          mode: 'passthrough' as const,
          enabled: route.enabled !== false,
        }))
        .filter((route) => route.client_protocol)
      const routeProtocols = new Set([values.protocol])
      for (const route of routes) {
        if (routeProtocols.has(route.client_protocol)) throw new Error('客户端协议路由不能重复，也不能与默认协议相同')
        routeProtocols.add(route.client_protocol)
      }
      const payload = {
        name: values.name.trim(),
        scope: values.scope,
        tenant: values.scope === 'tenant' ? values.tenant?.trim() || context.scope.tenant : undefined,
        protocol: values.protocol,
        wire_api: values.wire_api,
        base_url: values.base_url.trim(),
        api_key: values.api_key?.trim() || undefined,
        models,
        default_model: defaultModel,
        allowed_models: allowedModels,
        routes,
        enabled: values.enabled,
      }
      if (!editingProvider && !payload.api_key) throw new Error('新增 Provider 时 API Key 不能为空')
      if (!models.length) throw new Error('至少配置一个模型')
      return editingProvider
        ? context.api.updateLLMProvider(editingProvider.id, payload)
        : context.api.createLLMProvider({ ...payload, api_key: payload.api_key! })
    },
    onSuccess: async () => {
      setProviderOpen(false)
      setEditingProvider(null)
      setDialogError('')
      providerForm.resetFields()
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'llm-providers'] })
      void message.success('LLM Provider 已保存')
    },
    onError: (error) => setDialogError(errorMessage(error)),
  })
  const removeProvider = useMutation({
    mutationFn: (id: number) => context.api.deleteLLMProvider(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'llm-providers'] })
      void message.success('LLM Provider 已删除')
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
      const origin = typeof location !== 'undefined' ? location.origin : 'https://kubecube.local'
      setIssued({
        title: 'MCP Bearer Token 与客户端配置',
        value: JSON.stringify(
          {
            token: session.token,
            mcpServers: {
              [`agentenv-${selectedEnvId}`]: {
                type: 'http',
                url: `${origin}${session.mcp_endpoint || '/api/v1/agentenv/mcp'}`,
                headers: { Authorization: `Bearer ${session.token}` },
              },
            },
          },
          null,
          2,
        ),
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
  const issueKey = useMutation({
    mutationFn: (values: KeyForm) =>
      context.api.createEnvLLMKey(selectedEnvId, {
        provider_id: values.provider_id,
        max_tokens: values.max_tokens,
        ttl_minutes: values.ttl_minutes,
      }),
    onSuccess: async (key) => {
      setIssued({
        title: '环境虚拟 LLM Key',
        value: `VIRTUAL_LLM_KEY=${key.key ?? ''}\nMAX_TOKENS=${key.max_tokens || 'unlimited'}`,
      })
      setKeyOpen(false)
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'llm-keys', selectedEnvId] })
    },
    onError: (error) => setDialogError(errorMessage(error)),
  })
  const revokeKey = useMutation({
    mutationFn: (keyId: string) => context.api.revokeEnvLLMKey(selectedEnvId, keyId),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'llm-keys', selectedEnvId] })
      void message.success('虚拟 LLM Key 已吊销')
    },
    onError: (error) => void message.error(errorMessage(error)),
  })

  const openProvider = (provider?: LLMProvider) => {
    setEditingProvider(provider ?? null)
    setDialogError('')
    providerForm.setFieldsValue({
      name: provider?.name ?? '',
      scope: provider?.scope ?? 'platform',
      tenant: provider?.tenant ?? context.scope.tenant,
      protocol: provider?.protocol ?? 'openai',
      wire_api: provider?.wire_api ?? defaultWireAPI(provider?.protocol ?? 'openai'),
      base_url: provider?.base_url ?? 'https://api.openai.com',
      api_key: '',
      models: provider?.models?.length
        ? provider.models
        : (provider?.allowed_models.map((id) => ({ id, display_name: id })) ?? [{ id: '', display_name: '' }]),
      default_model: provider?.default_model || provider?.allowed_models[0],
      routes: (provider?.routes ?? [])
        .filter((route) => route.client_protocol !== provider?.protocol)
        .map((route) => ({
          client_protocol: route.client_protocol,
          upstream_protocol: route.upstream_protocol,
          wire_api: route.wire_api,
          base_url: route.base_url,
          mode: route.mode,
          enabled: route.enabled,
        })),
      enabled: provider?.enabled ?? true,
    })
    setProviderOpen(true)
  }
  const openMCP = () => {
    setDialogError('')
    mcpForm.setFieldsValue({ client_name: 'claude-code', ttl_minutes: 120, allowed_tools: [] })
    setMcpOpen(true)
  }
  const openKey = () => {
    setDialogError('')
    keyForm.setFieldsValue({
      provider_id: providers.data?.items[0]?.id,
      max_tokens: 2000000,
      ttl_minutes: 120,
    })
    setKeyOpen(true)
  }
  const copySecret = async () => {
    if (!issued) return
    try {
      await navigator.clipboard.writeText(issued.value)
      void message.success('已复制到剪贴板')
    } catch {
      void message.error('复制失败，请手动选择文本复制')
    }
  }

  if (!context.scope.cluster) return <Alert type="info" showIcon title="选择集群后管理模型与 MCP 凭据。" />

  return (
    <section className="agentenv-view" data-testid="agentenv-credentials-view">
      <div className="agentenv-toolbar">
        <Typography.Text strong>目标环境</Typography.Text>
        <Select
          className="w-80"
          value={selectedEnvId || undefined}
          placeholder="选择环境实例"
          loading={environments.isLoading}
          options={(environments.data?.items ?? []).map((item: EnvironmentInstance) => ({
            value: item.id,
            label: `${item.name} (${item.id})`,
          }))}
          onChange={(value) => {
            onSelectEnvironment(value)
            setIssued(null)
          }}
        />
        <Button
          className="ml-auto"
          icon={<RefreshCw size={14} />}
          loading={providers.isFetching || sessions.isFetching || keys.isFetching}
          onClick={() => {
            void providers.refetch()
            if (selectedEnvId) {
              void sessions.refetch()
              void keys.refetch()
            }
          }}
        >
          刷新
        </Button>
      </div>

      {sessions.error ? <Alert type="error" showIcon title="MCP 会话加载失败" description={errorMessage(sessions.error)} /> : null}
      {keys.error ? <Alert type="error" showIcon title="虚拟 Key 加载失败" description={errorMessage(keys.error)} /> : null}
      {providers.error ? <Alert type="error" showIcon title="LLM Provider 加载失败" description={errorMessage(providers.error)} /> : null}

      <section className="agentenv-section">
        <div className="agentenv-toolbar">
          <h3 className="agentenv-section-title">上游 LLM Provider</h3>
          <Button className="ml-auto" type="primary" size="small" icon={<Plus size={13} />} onClick={() => openProvider()}>
            新增 Provider
          </Button>
        </div>
        <StateBlock
          loading={providers.isLoading}
          empty={!providers.isLoading && !providers.error && (providers.data?.items.length ?? 0) === 0}
          emptyText="暂无 LLM Provider"
          minHeight={140}
        >
          <Table<LLMProvider>
            rowKey="id"
            size="small"
            dataSource={providers.data?.items ?? []}
            pagination={false}
            scroll={{ x: 940 }}
            columns={[
              { title: '名称', dataIndex: 'name', width: 150 },
              {
                title: '客户端协议',
                key: 'client_protocols',
                width: 170,
                render: (_value, row) => <span className="agentenv-mono">{llmProviderRouteLabel(row)}</span>,
              },
              {
                title: '默认上游格式',
                dataIndex: 'wire_api',
                width: 160,
                render: (value: LLMWireAPI) => wireAPILabel(value),
              },
              { title: '作用域', dataIndex: 'scope', width: 100 },
              {
                title: 'Base URL',
                dataIndex: 'base_url',
                minWidth: 240,
                render: (value: string) => <span className="agentenv-mono">{value}</span>,
              },
              {
                title: '默认模型',
                key: 'default_model',
                minWidth: 180,
                render: (_value, row) => (
                  <div>
                    <div className="agentenv-mono">{row.default_model || row.allowed_models[0] || '未设置'}</div>
                    <Typography.Text type="secondary">共 {row.models?.length || row.allowed_models.length} 个模型</Typography.Text>
                  </div>
                ),
              },
              {
                title: '状态',
                dataIndex: 'enabled',
                width: 90,
                render: (value: boolean) => <Tag color={value ? 'success' : 'default'}>{value ? '启用' : '停用'}</Tag>,
              },
              {
                title: '操作',
                key: 'actions',
                width: 160,
                fixed: 'right',
                render: (_value, row) => (
                  <Space size={0}>
                    <Button type="link" size="small" icon={<Pencil size={13} />} onClick={() => openProvider(row)}>
                      编辑
                    </Button>
                    <Popconfirm
                      title={`删除 Provider ${row.name}？`}
                      okText="删除"
                      cancelText="取消"
                      onConfirm={() => removeProvider.mutate(row.id)}
                    >
                      <Button type="link" danger size="small" icon={<Trash2 size={13} />}>
                        删除
                      </Button>
                    </Popconfirm>
                  </Space>
                ),
              },
            ]}
          />
        </StateBlock>
      </section>

      <div className="agentenv-grid agentenv-grid-2">
        <section className="agentenv-section">
          <div className="agentenv-toolbar">
            <h3 className="agentenv-section-title">单环境 MCP 会话 Token</h3>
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
          </div>
          <StateBlock
            loading={sessions.isLoading}
            empty={!sessions.isLoading && (sessions.data?.items.length ?? 0) === 0}
            emptyText="暂无 MCP 会话"
            minHeight={160}
          >
            <Table<MCPSession>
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
                  render: (tools: string[]) => (tools.length ? tools.join(', ') : '全部 22 工具'),
                },
                { title: '状态', dataIndex: 'status', width: 85 },
                {
                  title: '操作',
                  key: 'actions',
                  width: 80,
                  render: (_value, row) => (
                    <Button
                      type="link"
                      danger
                      size="small"
                      disabled={row.status !== 'active'}
                      loading={revokeMCP.isPending}
                      onClick={() => revokeMCP.mutate(row.id)}
                    >
                      吊销
                    </Button>
                  ),
                },
              ]}
            />
          </StateBlock>
        </section>

        <section className="agentenv-section">
          <div className="agentenv-toolbar">
            <h3 className="agentenv-section-title">环境虚拟 LLM Key</h3>
            <Button
              className="ml-auto"
              type="primary"
              size="small"
              icon={<KeyRound size={13} />}
              disabled={!selectedEnvId || !providers.data?.items.length}
              onClick={openKey}
            >
              签发虚拟 Key
            </Button>
          </div>
          <StateBlock
            loading={keys.isLoading}
            empty={!keys.isLoading && (keys.data?.items.length ?? 0) === 0}
            emptyText="暂无虚拟 Key"
            minHeight={160}
          >
            <Table<LLMVirtualKey>
              rowKey="id"
              size="small"
              pagination={false}
              dataSource={keys.data?.items ?? []}
              columns={[
                { title: 'Key ID', dataIndex: 'id', width: 140, render: (value: string) => <span className="agentenv-mono">{value}</span> },
                { title: 'Provider', dataIndex: 'provider_id', width: 90 },
                { title: '用量', key: 'usage', width: 130, render: (_value, row) => `${row.used_tokens} / ${row.max_tokens || '不限'}` },
                { title: '状态', dataIndex: 'status', width: 85 },
                {
                  title: '操作',
                  key: 'actions',
                  width: 80,
                  render: (_value, row) => (
                    <Button
                      type="link"
                      danger
                      size="small"
                      disabled={row.status !== 'active'}
                      loading={revokeKey.isPending}
                      onClick={() => revokeKey.mutate(row.id)}
                    >
                      吊销
                    </Button>
                  ),
                },
              ]}
            />
          </StateBlock>
        </section>
      </div>

      <Modal
        open={providerOpen}
        title={editingProvider ? `编辑 Provider：${editingProvider.name}` : '新增上游 LLM Provider'}
        width="min(1040px, 96vw)"
        styles={{ body: { maxHeight: 'calc(100vh - 180px)', overflowY: 'auto' } }}
        destroyOnHidden
        okText="保存"
        cancelText="取消"
        confirmLoading={saveProvider.isPending}
        onCancel={() => {
          setProviderOpen(false)
          setEditingProvider(null)
        }}
        onOk={() => providerForm.submit()}
      >
        {dialogError ? <Alert className="mb-3" type="error" showIcon title={dialogError} /> : null}
        <Form form={providerForm} layout="vertical" onFinish={(values) => saveProvider.mutate(values)}>
          <div className="agentenv-grid agentenv-grid-2">
            <Form.Item name="name" label="名称" rules={[{ required: true, message: '请输入名称' }]}>
              <Input />
            </Form.Item>
            <Form.Item name="protocol" label="默认上游协议">
              <Select
                options={[{ value: 'openai' }, { value: 'anthropic' }, { value: 'gemini' }]}
                onChange={(value: ProviderForm['protocol']) => providerForm.setFieldValue('wire_api', defaultWireAPI(value))}
              />
            </Form.Item>
            <Form.Item name="scope" label="作用域">
              <Select options={[{ value: 'platform' }, { value: 'tenant' }]} />
            </Form.Item>
            {providerScope === 'tenant' ? (
              <Form.Item name="tenant" label="租户" rules={[{ required: true, message: '请输入租户' }]}>
                <Input />
              </Form.Item>
            ) : null}
          </div>
          <Form.Item name="base_url" label="默认上游 Base URL" rules={[{ required: true, message: '请输入 Base URL' }]}>
            <Input placeholder="https://api.openai.com" />
          </Form.Item>
          <Form.Item
            name="api_key"
            label="主 API Key"
            rules={editingProvider ? undefined : [{ required: true, message: '请输入 API Key' }]}
            extra={editingProvider ? '留空表示保留现有密钥' : undefined}
          >
            <Input.Password autoComplete="new-password" />
          </Form.Item>
          <Form.Item name="wire_api" label="默认上游格式" rules={[{ required: true, message: '请选择上游格式' }]}>
            <Select
              options={wireAPIOptions.filter((item) => {
                if (providerProtocol === 'anthropic') return item.value === 'anthropic-messages'
                if (providerProtocol === 'gemini') return item.value === 'gemini'
                return item.value.startsWith('openai-')
              })}
            />
          </Form.Item>
          <Form.Item label="兼容客户端路由">
            <Form.List name="routes">
              {(fields, { add, remove }) => (
                <div className="agentenv-route-editor">
                  {fields.length ? (
                    <div className="agentenv-route-grid agentenv-route-grid-header">
                      <span>客户端协议</span>
                      <span>上游协议</span>
                      <span>客户端格式</span>
                      <span>Base URL</span>
                      <span>状态</span>
                      <span />
                    </div>
                  ) : null}
                  {fields.map((field) => (
                    <div className="agentenv-route-grid" key={field.key}>
                      <Form.Item name={[field.name, 'client_protocol']} rules={[{ required: true, message: '请选择客户端协议' }]}>
                        <Select
                          options={[
                            { value: 'openai', label: 'OpenAI' },
                            { value: 'anthropic', label: 'Anthropic' },
                            { value: 'gemini', label: 'Gemini' },
                          ]}
                          onChange={(value: LLMProviderRoute['client_protocol']) => {
                            providerForm.setFieldValue(['routes', field.name, 'upstream_protocol'], value)
                            providerForm.setFieldValue(['routes', field.name, 'wire_api'], defaultWireAPI(value))
                          }}
                        />
                      </Form.Item>
                      <Form.Item name={[field.name, 'upstream_protocol']} rules={[{ required: true, message: '请选择上游协议' }]}>
                        <Select
                          options={[
                            { value: 'openai', label: 'OpenAI' },
                            { value: 'anthropic', label: 'Anthropic' },
                            { value: 'gemini', label: 'Gemini' },
                          ]}
                        />
                      </Form.Item>
                      <Form.Item name={[field.name, 'wire_api']} rules={[{ required: true, message: '请选择客户端格式' }]}>
                        <Select options={wireAPIOptions} />
                      </Form.Item>
                      <Form.Item name={[field.name, 'base_url']}>
                        <Input className="agentenv-mono" placeholder="默认 Base URL" />
                      </Form.Item>
                      <Form.Item name={[field.name, 'enabled']}>
                        <Select
                          options={[
                            { value: true, label: '启用' },
                            { value: false, label: '停用' },
                          ]}
                        />
                      </Form.Item>
                      <Button aria-label="删除兼容路由" type="text" danger icon={<Trash2 size={14} />} onClick={() => remove(field.name)} />
                    </div>
                  ))}
                  <Button
                    type="dashed"
                    icon={<Plus size={14} />}
                    onClick={() => {
                      const primary = providerForm.getFieldValue('protocol') as LLMProvider['protocol']
                      const client = defaultAdditionalProtocol(primary)
                      add({
                        client_protocol: client,
                        upstream_protocol: primary,
                        wire_api: defaultWireAPI(client),
                        base_url: providerForm.getFieldValue('base_url') || '',
                        mode: 'passthrough',
                        enabled: true,
                      })
                    }}
                  >
                    添加兼容路由
                  </Button>
                </div>
              )}
            </Form.List>
          </Form.Item>
          <Form.Item label="模型目录" required>
            <Form.List name="models">
              {(fields, { add, remove }) => (
                <div className="agentenv-model-editor">
                  <div className="agentenv-model-grid agentenv-model-grid-header">
                    <span>菜单显示名</span>
                    <span>实际请求模型</span>
                    <span>上下文窗口</span>
                    <span>最大输出</span>
                    <span>思考等级</span>
                    <span />
                  </div>
                  {fields.map((field) => (
                    <div className="agentenv-model-grid" key={field.key}>
                      <Form.Item name={[field.name, 'display_name']} rules={[{ required: true, message: '请输入菜单显示名' }]}>
                        <Input placeholder="例如 GLM-5.4" />
                      </Form.Item>
                      <Form.Item name={[field.name, 'id']} rules={[{ required: true, message: '请输入实际模型 ID' }]}>
                        <Input className="agentenv-mono" placeholder="GLM-5.4" />
                      </Form.Item>
                      <Form.Item name={[field.name, 'context_window']}>
                        <InputNumber min={0} step={1024} className="w-full" placeholder="128000" />
                      </Form.Item>
                      <Form.Item name={[field.name, 'max_output_tokens']}>
                        <InputNumber min={0} step={1024} className="w-full" placeholder="可选" />
                      </Form.Item>
                      <Form.Item name={[field.name, 'reasoning_effort']}>
                        <Select
                          allowClear
                          options={[
                            { value: 'low', label: 'low' },
                            { value: 'medium', label: 'medium' },
                            { value: 'high', label: 'high' },
                            { value: 'xhigh', label: 'xhigh' },
                          ]}
                        />
                      </Form.Item>
                      <Button
                        aria-label="删除模型"
                        type="text"
                        danger
                        icon={<Trash2 size={14} />}
                        disabled={fields.length === 1}
                        onClick={() => remove(field.name)}
                      />
                    </div>
                  ))}
                  <Button type="dashed" icon={<Plus size={14} />} onClick={() => add({ id: '', display_name: '' })}>
                    添加模型
                  </Button>
                </div>
              )}
            </Form.List>
          </Form.Item>
          <Form.Item name="default_model" label="默认模型" rules={[{ required: true, message: '请选择默认模型' }]}>
            <Select
              showSearch
              optionFilterProp="label"
              options={(providerModels ?? [])
                .filter((model) => model.id?.trim())
                .map((model) => ({
                  value: model.id,
                  label: model.display_name?.trim() || model.id,
                }))}
            />
          </Form.Item>
          <Form.Item name="enabled" label="启用">
            <Select
              options={[
                { value: true, label: '启用' },
                { value: false, label: '停用' },
              ]}
            />
          </Form.Item>
        </Form>
      </Modal>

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
        <Form form={mcpForm} layout="vertical" onFinish={(values) => issueMCP.mutate(values)}>
          <Form.Item name="client_name" label="客户端标识">
            <Input placeholder="claude-code / cursor" />
          </Form.Item>
          <Form.Item name="ttl_minutes" label="有效期（分钟）">
            <InputNumber min={5} max={1440} className="w-full" />
          </Form.Item>
          <Form.Item name="allowed_tools" label="工具白名单">
            <Select
              mode="multiple"
              allowClear
              placeholder="留空表示允许全部 22 个工具"
              options={mcpTools.map((value) => ({ value, label: value }))}
            />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        open={keyOpen}
        title="签发环境虚拟 LLM Key"
        width="min(520px, 96vw)"
        destroyOnHidden
        okText="确认签发"
        cancelText="取消"
        confirmLoading={issueKey.isPending}
        onCancel={() => setKeyOpen(false)}
        onOk={() => keyForm.submit()}
      >
        <Form form={keyForm} layout="vertical" onFinish={(values) => issueKey.mutate(values)}>
          <Form.Item name="provider_id" label="模型提供方" rules={[{ required: true, message: '请选择模型提供方' }]}>
            <Select
              options={(providers.data?.items ?? []).map((item) => ({
                value: item.id,
                label: `${item.name} (${llmProviderRouteLabel(item)})`,
              }))}
            />
          </Form.Item>
          <Form.Item name="max_tokens" label="Token 配额">
            <InputNumber min={0} step={100000} className="w-full" />
          </Form.Item>
          <Form.Item name="ttl_minutes" label="有效期（分钟）">
            <InputNumber min={1} max={43200} className="w-full" />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        open={Boolean(issued)}
        title={issued?.title ?? '一次性凭据'}
        width="min(720px, 96vw)"
        destroyOnHidden
        footer={null}
        onCancel={() => setIssued(null)}
      >
        <Alert type="warning" showIcon title="请立即复制保存，关闭后将无法再次查看明文凭据。" className="mb-3" />
        <Input.TextArea className="agentenv-mono" value={issued?.value} autoSize={{ minRows: 8, maxRows: 20 }} readOnly />
        <div className="mt-3 flex justify-end">
          <Space>
            <Button icon={<Copy size={14} />} onClick={() => void copySecret()}>
              复制
            </Button>
            <Button type="primary" onClick={() => setIssued(null)}>
              我已妥善保存
            </Button>
          </Space>
        </div>
      </Modal>
    </section>
  )
}
