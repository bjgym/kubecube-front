import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Form, Input, InputNumber, Modal, Popconfirm, Select, Space, Table, Tag, Typography, message } from 'antd'
import { Copy, KeyRound, Pencil, Plus, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { AgentEnvContext } from '../domain/context'
import { csv, errorMessage } from '../domain/helpers'
import type { EnvironmentInstance, LLMProvider, LLMVirtualKey, MCPSession } from '../domain/types'
import { StateBlock } from '../components/StateBlock'

interface ProviderForm {
  name: string
  scope: 'platform' | 'tenant'
  tenant?: string
  protocol: 'openai' | 'anthropic' | 'gemini'
  base_url: string
  api_key?: string
  allowed_models?: string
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
      const payload = {
        name: values.name.trim(),
        scope: values.scope,
        tenant: values.scope === 'tenant' ? values.tenant?.trim() || context.scope.tenant : undefined,
        protocol: values.protocol,
        base_url: values.base_url.trim(),
        api_key: values.api_key?.trim() || undefined,
        allowed_models: csv(values.allowed_models ?? ''),
        enabled: values.enabled,
      }
      if (!editingProvider && !payload.api_key) throw new Error('新增 Provider 时 API Key 不能为空')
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
      base_url: provider?.base_url ?? 'https://api.openai.com',
      api_key: '',
      allowed_models: provider?.allowed_models.join(', ') ?? '',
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
              { title: '协议', dataIndex: 'protocol', width: 110 },
              { title: '作用域', dataIndex: 'scope', width: 100 },
              {
                title: 'Base URL',
                dataIndex: 'base_url',
                minWidth: 240,
                render: (value: string) => <span className="agentenv-mono">{value}</span>,
              },
              {
                title: '模型白名单',
                dataIndex: 'allowed_models',
                minWidth: 180,
                render: (models: string[]) => models.join(', ') || '不限制',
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
        width="min(620px, 96vw)"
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
            <Form.Item name="protocol" label="协议">
              <Select options={[{ value: 'openai' }, { value: 'anthropic' }, { value: 'gemini' }]} />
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
          <Form.Item name="base_url" label="上游 Base URL" rules={[{ required: true, message: '请输入 Base URL' }]}>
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
          <Form.Item name="allowed_models" label="允许模型">
            <Input placeholder="逗号分隔，留空表示不限制" />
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
                label: `${item.name} (${item.protocol})`,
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
