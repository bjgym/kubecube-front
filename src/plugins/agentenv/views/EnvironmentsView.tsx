import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Checkbox, Form, Input, InputNumber, Modal, Popconfirm, Select, Space, Table, Tag, message } from 'antd'
import { Eye, Plus, RefreshCw, RotateCcw, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import type { AgentEnvContext } from '../domain/context'
import { errorMessage, llmProviderRouteLabel } from '../domain/helpers'
import type { EnvironmentInstance, ResetEnvironmentPayload } from '../domain/types'
import { EnvironmentInspector } from '../components/EnvironmentInspector'
import { StateBlock } from '../components/StateBlock'

interface CreateEnvironmentForm {
  name: string
  template_id: number
  namespace: string
  isolation_mode: 'space_shared' | 'dedicated_ns'
  ttl_minutes: number
  git_branch?: string
  git_commit?: string
  use_own_llm_key?: boolean
  env_overrides?: string
  llm_provider_id?: number
  llm_model?: string
  llm_max_tokens?: number
}

export function EnvironmentsView({
  context,
  selectedEnvId,
  onSelectEnvironment,
  onOpenCredentials,
  onOpenRuns,
}: {
  context: AgentEnvContext
  selectedEnvId: string
  onSelectEnvironment: (envId: string) => void
  onOpenCredentials: (envId: string) => void
  onOpenRuns: (envId: string) => void
}) {
  const queryClient = useQueryClient()
  const [keyword, setKeyword] = useState('')
  const [allNamespaces, setAllNamespaces] = useState(true)
  const [includeDeleted, setIncludeDeleted] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const [resetTarget, setResetTarget] = useState<EnvironmentInstance | null>(null)
  const [inspectTarget, setInspectTarget] = useState<EnvironmentInstance | null>(null)
  const [formError, setFormError] = useState('')
  const [createForm] = Form.useForm<CreateEnvironmentForm>()
  const [resetForm] = Form.useForm<ResetEnvironmentPayload>()
  const selectedTemplateId = Form.useWatch('template_id', createForm)
  const selectedProviderId = Form.useWatch('llm_provider_id', createForm)

  const environments = useQuery({
    queryKey: [
      'agentenv',
      'environments',
      context.scope.cluster,
      context.scope.namespace,
      context.scope.tenant,
      context.scope.project,
      context.platformAdmin,
      allNamespaces,
      includeDeleted,
    ],
    queryFn: ({ signal }) =>
      context.api.listEnvironments(
        {
          cluster: context.scope.cluster || undefined,
          namespace: allNamespaces ? undefined : context.scope.namespace || undefined,
          tenant: context.platformAdmin && allNamespaces ? undefined : context.scope.tenant || undefined,
          project: context.platformAdmin && allNamespaces ? undefined : context.scope.project || undefined,
          includeDeleted,
        },
        { signal },
      ),
    enabled: Boolean(context.scope.cluster),
  })
  const templates = useQuery({
    queryKey: ['agentenv', 'env-templates', context.scope.cluster],
    queryFn: ({ signal }) => context.api.listEnvTemplates({ signal }),
    enabled: createOpen,
  })
  const providers = useQuery({
    queryKey: ['agentenv', 'llm-providers'],
    queryFn: ({ signal }) => context.api.listLLMProviders({ signal }),
    enabled: createOpen,
  })

  const selectedTemplate = templates.data?.items.find((item) => item.id === selectedTemplateId)
  const selectedProvider = providers.data?.items.find((item) => item.id === selectedProviderId)
  useEffect(() => {
    const items = environments.data?.items
    if (!items) return
    if (!items.some((item) => item.id === selectedEnvId)) onSelectEnvironment(items[0]?.id ?? '')
  }, [environments.data?.items, onSelectEnvironment, selectedEnvId])

  const filtered = useMemo(() => {
    const value = keyword.trim().toLowerCase()
    const items = environments.data?.items ?? []
    if (!value) return items
    return items.filter((item) => item.name.toLowerCase().includes(value) || item.id.toLowerCase().includes(value))
  }, [environments.data?.items, keyword])

  const create = useMutation({
    mutationFn: async (values: CreateEnvironmentForm) => {
      const overrides = Object.fromEntries(
        (values.env_overrides ?? '')
          .split('\n')
          .map((line) => line.trim())
          .filter((line) => line && !line.startsWith('#') && line.includes('='))
          .map((line) => {
            const index = line.indexOf('=')
            return [line.slice(0, index).trim(), line.slice(index + 1).trim()]
          }),
      )
      return context.api.createEnvironment({
        name: values.name.trim(),
        template_id: values.template_id,
        cluster: context.scope.cluster,
        namespace: values.namespace.trim(),
        isolation_mode: values.isolation_mode,
        tenant: context.scope.tenant || undefined,
        project: context.scope.project || undefined,
        ttl_minutes: values.ttl_minutes,
        git_branch: values.git_branch?.trim() || undefined,
        git_commit: values.git_commit?.trim() || undefined,
        use_own_llm_key: values.use_own_llm_key,
        llm_provider_id: values.llm_provider_id,
        llm_model: values.llm_model?.trim() || undefined,
        llm_max_tokens: values.llm_max_tokens,
        env_overrides: overrides,
      })
    },
    onSuccess: async (created) => {
      setCreateOpen(false)
      setFormError('')
      createForm.resetFields()
      onSelectEnvironment(created.id)
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'environments'] })
      void message.success('环境已创建并开始编排')
    },
    onError: (error) => setFormError(errorMessage(error)),
  })
  const reset = useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: ResetEnvironmentPayload }) => context.api.resetEnvironment(id, payload),
    onSuccess: async () => {
      setResetTarget(null)
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'environments'] })
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'environment-status'] })
      void message.success('环境重置完成')
    },
    onError: (error) => setFormError(errorMessage(error)),
  })
  const remove = useMutation({
    mutationFn: (id: string) => context.api.deleteEnvironment(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'environments'] })
      void message.success('环境已销毁')
    },
    onError: (error) => void message.error(errorMessage(error)),
  })

  if (!context.scope.cluster) {
    return <Alert type="info" showIcon title="选择集群后加载环境实例。" />
  }

  return (
    <section className="agentenv-view" data-testid="agentenv-environments-view">
      <div className="agentenv-toolbar">
        <Input
          allowClear
          className="w-64"
          value={keyword}
          placeholder="按名称或 ID 过滤环境"
          onChange={(event) => setKeyword(event.target.value)}
        />
        <Checkbox checked={allNamespaces} onChange={(event) => setAllNamespaces(event.target.checked)}>
          包含独占命名空间
        </Checkbox>
        <Checkbox checked={includeDeleted} onChange={(event) => setIncludeDeleted(event.target.checked)}>
          显示已删除
        </Checkbox>
        <Button
          className="ml-auto"
          icon={<RefreshCw size={14} />}
          loading={environments.isFetching}
          onClick={() => void environments.refetch()}
        >
          刷新
        </Button>
        <Button type="primary" icon={<Plus size={14} />} onClick={() => setCreateOpen(true)}>
          新建环境
        </Button>
      </div>

      {environments.error ? <Alert type="error" showIcon title="环境列表加载失败" description={errorMessage(environments.error)} /> : null}
      <StateBlock
        loading={environments.isLoading}
        empty={!environments.isLoading && !environments.error && filtered.length === 0}
        emptyText="当前作用域暂无环境实例"
      >
        <Table<EnvironmentInstance>
          rowKey="id"
          size="small"
          dataSource={filtered}
          pagination={{ pageSize: 20, hideOnSinglePage: true }}
          scroll={{ x: 1080 }}
          rowClassName={(row) => (row.id === selectedEnvId ? 'agentenv-selected-row' : '')}
          columns={[
            {
              title: '环境',
              key: 'name',
              minWidth: 220,
              fixed: 'left',
              render: (_value, row) => (
                <button type="button" className="agentenv-link-button" onClick={() => setInspectTarget(row)}>
                  <strong>{row.name}</strong>
                  <span className="agentenv-mono">{row.id}</span>
                </button>
              ),
            },
            { title: '命名空间', dataIndex: 'namespace', width: 160 },
            {
              title: '隔离模式',
              dataIndex: 'isolation_mode',
              width: 130,
              render: (value: EnvironmentInstance['isolation_mode']) => (
                <Tag color={value === 'dedicated_ns' ? 'orange' : 'blue'}>{value === 'dedicated_ns' ? '独占命名空间' : '共享空间'}</Tag>
              ),
            },
            {
              title: '状态',
              dataIndex: 'status',
              width: 110,
              render: (value: string) => <Tag color={statusColor(value)}>{value}</Tag>,
            },
            { title: '过期时间', dataIndex: 'expires_at', width: 190 },
            {
              title: '操作',
              key: 'actions',
              width: 330,
              fixed: 'right',
              render: (_value, row) => (
                <Space size={0} wrap>
                  <Button type="link" size="small" icon={<Eye size={13} />} onClick={() => setInspectTarget(row)}>
                    详情
                  </Button>
                  <Button type="link" size="small" onClick={() => onOpenCredentials(row.id)}>
                    凭据
                  </Button>
                  <Button type="link" size="small" onClick={() => onOpenRuns(row.id)}>
                    E2E
                  </Button>
                  <Button
                    type="link"
                    size="small"
                    icon={<RotateCcw size={13} />}
                    disabled={row.status !== 'running'}
                    onClick={() => setResetTarget(row)}
                  >
                    Reset
                  </Button>
                  <Popconfirm
                    title={`销毁环境 ${row.name}？`}
                    description="运行中的资源、中间件绑定和临时凭据会被清理。"
                    okText="销毁"
                    cancelText="取消"
                    okButtonProps={{ danger: true }}
                    onConfirm={() => remove.mutate(row.id)}
                  >
                    <Button type="link" danger size="small" icon={<Trash2 size={13} />} disabled={row.status === 'deleted'}>
                      销毁
                    </Button>
                  </Popconfirm>
                </Space>
              ),
            },
          ]}
        />
      </StateBlock>

      <Modal
        open={createOpen}
        title="创建基准环境"
        width={680}
        destroyOnHidden
        okText="创建并编排"
        cancelText="取消"
        confirmLoading={create.isPending}
        onCancel={() => {
          setCreateOpen(false)
          setFormError('')
        }}
        onOk={() => createForm.submit()}
      >
        {formError ? <Alert className="mb-3" type="error" showIcon title={formError} /> : null}
        <Form
          form={createForm}
          layout="vertical"
          initialValues={{
            namespace: context.scope.namespace || 'default',
            isolation_mode: 'space_shared',
            ttl_minutes: 240,
            use_own_llm_key: false,
          }}
          onFinish={(values) => create.mutate(values)}
        >
          <div className="agentenv-grid agentenv-grid-2">
            <Form.Item name="name" label="环境名称" rules={[{ required: true, message: '请输入环境名称' }]}>
              <Input placeholder="小写 DNS 标签，例如 checkout-e2e" />
            </Form.Item>
            <Form.Item name="template_id" label="环境模板" rules={[{ required: true, message: '请选择环境模板' }]}>
              <Select
                showSearch
                loading={templates.isLoading}
                optionFilterProp="label"
                options={(templates.data?.items ?? []).map((item) => ({
                  value: item.id,
                  label: `${item.name} (${item.runtime_image})`,
                }))}
              />
            </Form.Item>
            <Form.Item name="namespace" label="目标命名空间" rules={[{ required: true, message: '请输入命名空间' }]}>
              <Input placeholder="Space 对应命名空间" />
            </Form.Item>
            <Form.Item name="isolation_mode" label="隔离模式">
              <Select
                options={[
                  { value: 'space_shared', label: 'space_shared（共享空间前缀）' },
                  { value: 'dedicated_ns', label: 'dedicated_ns（独占命名空间）' },
                ]}
              />
            </Form.Item>
            <Form.Item name="ttl_minutes" label="TTL（分钟）">
              <InputNumber min={15} max={10080} className="w-full" />
            </Form.Item>
            <Form.Item name="use_own_llm_key" label="模型密钥模式" valuePropName="checked">
              <Checkbox>允许使用模板绑定的用户自带密钥</Checkbox>
            </Form.Item>
            <Form.Item name="git_branch" label="Git 分支覆盖">
              <Input placeholder={selectedTemplate?.git_config?.branch || '使用模板分支'} />
            </Form.Item>
            <Form.Item name="git_commit" label="Git Commit 覆盖">
              <Input placeholder="可选 Commit" />
            </Form.Item>
            <Form.Item name="llm_provider_id" label="绑定 LLM Provider">
              <Select
                allowClear
                loading={providers.isLoading}
                placeholder="启动前签发环境虚拟 Key 并配置 CLI"
                options={(providers.data?.items ?? []).map((item) => ({
                  value: item.id,
                  label: `${item.name} (${llmProviderRouteLabel(item)})`,
                }))}
                onChange={() => createForm.setFieldValue('llm_model', undefined)}
              />
            </Form.Item>
            <Form.Item name="llm_model" label="运行模型">
              <Select
                allowClear
                disabled={!selectedProvider}
                placeholder={selectedProvider?.default_model || '使用 Provider 默认模型'}
                options={(selectedProvider?.models ?? []).map((model) => ({
                  value: model.id,
                  label: `${model.display_name || model.id}${model.context_window ? ` · ${model.context_window} tokens` : ''}`,
                }))}
              />
            </Form.Item>
            <Form.Item noStyle shouldUpdate={(prev, next) => prev.llm_provider_id !== next.llm_provider_id}>
              {({ getFieldValue }) =>
                getFieldValue('llm_provider_id') ? (
                  <Form.Item name="llm_max_tokens" label="虚拟 Key Token 配额">
                    <InputNumber min={0} step={100000} className="w-full" />
                  </Form.Item>
                ) : null
              }
            </Form.Item>
          </div>
          {selectedTemplate ? (
            <Alert
              className="mb-3"
              type="info"
              showIcon
              title={`模板绑定中间件：${selectedTemplate.middleware_presets.map((item) => `${item.alias}(${item.mode})`).join('、') || '无'}`}
              description={`模板网络策略 ${selectedTemplate.network_policy_spec.mode}；Git ${selectedTemplate.git_config.repo_url || '未配置'}。`}
            />
          ) : null}
          <Form.Item name="env_overrides" label="附加环境变量">
            <Input.TextArea rows={3} placeholder={'每行一条 KEY=VALUE，例如\nAPI_BASE_URL=http://example.local'} />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        open={Boolean(resetTarget)}
        title={resetTarget ? `Reset 环境：${resetTarget.name}` : 'Reset 环境'}
        destroyOnHidden
        okText="执行 Reset"
        cancelText="取消"
        confirmLoading={reset.isPending}
        onCancel={() => setResetTarget(null)}
        onOk={() => resetForm.submit()}
      >
        {formError ? <Alert className="mb-3" type="error" showIcon title={formError} /> : null}
        <Form
          form={resetForm}
          layout="vertical"
          initialValues={{ reset_git: true, reset_middlewares: true, reset_browser: true }}
          onFinish={(values) => {
            if (!resetTarget) return
            setFormError('')
            reset.mutate({ id: resetTarget.id, payload: values })
          }}
        >
          <Form.Item name="reset_git" valuePropName="checked">
            <Checkbox>重置 Git 工作区</Checkbox>
          </Form.Item>
          <Form.Item name="reset_middlewares" valuePropName="checked">
            <Checkbox>重跑中间件 Seed</Checkbox>
          </Form.Item>
          <Form.Item name="reset_browser" valuePropName="checked">
            <Checkbox>清空浏览器状态</Checkbox>
          </Form.Item>
        </Form>
      </Modal>

      <EnvironmentInspector open={Boolean(inspectTarget)} env={inspectTarget} context={context} onClose={() => setInspectTarget(null)} />
    </section>
  )
}

function statusColor(status: string): string {
  if (status === 'running') return 'success'
  if (status === 'failed') return 'error'
  if (status === 'deleted') return 'default'
  return 'warning'
}
