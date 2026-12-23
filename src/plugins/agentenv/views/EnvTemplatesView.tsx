import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Collapse, Form, Input, InputNumber, Modal, Popconfirm, Select, Space, Switch, Tag, message } from 'antd'
import { Copy, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { useState } from 'react'
import type { AgentEnvContext } from '../domain/context'
import { cloneEnvironmentTemplate, clonePreset, errorMessage, lines, llmProviderRouteLabel } from '../domain/helpers'
import type {
  DynamicMiddlewarePolicy,
  EnvironmentSQLScript,
  EnvironmentTemplate,
  EnvironmentVariable,
  MiddlewareInstance,
  MiddlewarePreset,
} from '../domain/types'
import { StateBlock } from '../components/StateBlock'
import { AgentEnvTable } from '../components/AgentEnvTable'
import { toneTagColor } from '@/shell/components/feedback.tsx'
import { Card, Panel, PanelBody, Section } from '@/shell/components/primitives.tsx'

interface PresetForm extends MiddlewarePreset {
  spec_json?: string
}

interface TemplateFormValues {
  name: string
  description?: string
  runtime_image: string
  runtime_class_name?: string
  workspace_pvc_name?: string
  runtime_resources_json?: string
  env_schema: EnvironmentVariable[]
  browser_enabled: boolean
  enable_novnc: boolean
  shm_size?: string
  middleware_presets: PresetForm[]
  dynamic_middleware_policy: DynamicMiddlewarePolicy
  git_config: {
    repo_url?: string
    branch?: string
    commit?: string
    auth_secret_name?: string
    subdir?: string
  }
  wait_tcp_targets?: string
  sql_scripts_json?: string
  bootstrap_script?: string
  reset_script?: string
  network_policy_spec: {
    mode: 'standard' | 'strict_no_egress'
    denied_cidrs_text?: string
    allowed_egress_cidrs_text?: string
    allowed_namespaces_text?: string
  }
  llm_provider_id?: number
  allow_secret_override?: boolean
  default_ttl_minutes: number
}

const defaultDynamicMiddlewarePolicy: DynamicMiddlewarePolicy = {
  enabled: true,
  allowed_templates: [],
  allow_shared_attach: true,
  max_instances: 6,
  max_cpu_millicores: 4000,
  max_memory_mb: 8192,
  allow_pod_self_mutate: true,
}

function dynamicPolicyValues(policy?: DynamicMiddlewarePolicy): DynamicMiddlewarePolicy {
  return {
    ...defaultDynamicMiddlewarePolicy,
    ...policy,
    allowed_templates: [...(policy?.allowed_templates ?? [])],
  }
}

function emptyTemplate(): EnvironmentTemplate {
  return {
    id: 0,
    name: '',
    runtime_image: 'docker-hub.gitee.work/gitee-test/agentenv-runtime-node-python:v0.1.0',
    runtime_resources: {},
    agent_cli_config: {},
    env_schema: [],
    browser_enabled: true,
    browser_spec: { enable_novnc: true, shm_size: '1Gi' },
    middleware_presets: [],
    dynamic_middleware_policy: dynamicPolicyValues(),
    git_config: { repo_url: '', branch: 'main' },
    bootstrap_hooks: {},
    network_policy_spec: { mode: 'standard' },
    default_ttl_minutes: 240,
  }
}

function copyName(name: string, templates: EnvironmentTemplate[]): string {
  const names = new Set(templates.map((item) => item.name))
  const chars = Array.from(name)
  for (let i = 1; ; i++) {
    const suffix = i === 1 ? '-copy' : `-copy-${i}`
    const candidate = chars.slice(0, 128 - suffix.length).join('') + suffix
    if (!names.has(candidate)) return candidate
  }
}

function formValues(template: EnvironmentTemplate): TemplateFormValues {
  return {
    name: template.name,
    description: template.description ?? '',
    runtime_image: template.runtime_image,
    runtime_class_name: template.runtime_class_name ?? '',
    workspace_pvc_name: template.workspace_pvc_name ?? '',
    runtime_resources_json: pretty(template.runtime_resources),
    env_schema: (template.env_schema ?? []).map((item) => ({ ...item })),
    browser_enabled: template.browser_enabled,
    enable_novnc: Boolean(template.browser_spec?.enable_novnc),
    shm_size: typeof template.browser_spec?.shm_size === 'string' ? template.browser_spec.shm_size : '1Gi',
    middleware_presets: (template.middleware_presets ?? []).map((preset) => ({
      ...clonePreset(preset),
      spec_json: pretty(preset.spec_override),
    })),
    dynamic_middleware_policy: dynamicPolicyValues(template.dynamic_middleware_policy),
    git_config: { ...template.git_config },
    wait_tcp_targets: (template.bootstrap_hooks?.wait_tcp_targets ?? []).join('\n'),
    sql_scripts_json: pretty(template.bootstrap_hooks?.sql_scripts),
    bootstrap_script: template.bootstrap_hooks?.bootstrap_script ?? '',
    reset_script: template.bootstrap_hooks?.reset_script ?? '',
    network_policy_spec: {
      mode: template.network_policy_spec?.mode ?? 'standard',
      denied_cidrs_text: (template.network_policy_spec?.denied_cidrs ?? []).join('\n'),
      allowed_egress_cidrs_text: (template.network_policy_spec?.allowed_egress_cidrs ?? []).join('\n'),
      allowed_namespaces_text: (template.network_policy_spec?.allowed_namespaces ?? []).join('\n'),
    },
    llm_provider_id: template.llm_provider_id,
    allow_secret_override: Boolean(template.agent_cli_config?.allow_secret_override),
    default_ttl_minutes: template.default_ttl_minutes,
  }
}

function pretty(value: unknown): string {
  return value === undefined || value === null ? '' : JSON.stringify(value, null, 2)
}

function parseObject(value: string | undefined, label: string): Record<string, unknown> {
  if (!value?.trim()) return {}
  const parsed = JSON.parse(value) as unknown
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`${label} 必须是 JSON 对象`)
  return parsed as Record<string, unknown>
}

function parseArray(value: string | undefined, label: string): EnvironmentSQLScript[] {
  if (!value?.trim()) return []
  const parsed = JSON.parse(value) as unknown
  if (!Array.isArray(parsed)) throw new Error(`${label} 必须是 JSON 数组`)
  return parsed as EnvironmentSQLScript[]
}

function buildBootstrapHooks(
  base: EnvironmentTemplate,
  values: TemplateFormValues,
  scripts: EnvironmentSQLScript[],
): EnvironmentTemplate['bootstrap_hooks'] {
  const next = {
    ...base.bootstrap_hooks,
    bootstrap_script: values.bootstrap_script ?? '',
    reset_script: values.reset_script ?? '',
  }
  const waitTargets = lines(values.wait_tcp_targets ?? '')
  if (base.bootstrap_hooks?.wait_tcp_targets !== undefined || waitTargets.length) next.wait_tcp_targets = waitTargets
  if (base.bootstrap_hooks?.sql_scripts !== undefined || scripts.length) next.sql_scripts = scripts
  return next
}

function optionalLines(
  key: 'denied_cidrs' | 'allowed_egress_cidrs' | 'allowed_namespaces',
  existing: string[] | undefined,
  text: string | undefined,
): Partial<Record<typeof key, string[]>> {
  const values = lines(text ?? '')
  if (existing === undefined && !values.length) return {}
  return { [key]: values } as Partial<Record<typeof key, string[]>>
}

export function EnvTemplatesView({ context }: { context: AgentEnvContext }) {
  const queryClient = useQueryClient()
  const [editorTitle, setEditorTitle] = useState('')
  const [editingBase, setEditingBase] = useState<EnvironmentTemplate | null>(null)
  const [formError, setFormError] = useState('')
  const [form] = Form.useForm<TemplateFormValues>()

  const templates = useQuery({
    queryKey: ['agentenv', 'env-templates', context.scope.cluster],
    queryFn: ({ signal }) => context.api.listEnvTemplates({ signal }),
  })
  const instances = useQuery({
    queryKey: ['agentenv', 'middleware-instances', context.scope.cluster],
    queryFn: ({ signal }) => context.api.listMiddlewareInstances(context.scope.cluster, { signal }),
  })
  const providers = useQuery({
    queryKey: ['agentenv', 'llm-providers'],
    queryFn: ({ signal }) => context.api.listLLMProviders({ signal }),
  })
  const middlewareKits = useQuery({
    queryKey: ['agentenv', 'middleware-templates', context.scope.cluster],
    queryFn: ({ signal }) => context.api.listMiddlewareTemplates({ signal }),
    enabled: Boolean(editorTitle),
  })

  const save = useMutation({
    mutationFn: async (values: TemplateFormValues) => {
      const base = cloneEnvironmentTemplate(editingBase ?? emptyTemplate())
      const runtimeResources = parseObject(values.runtime_resources_json, 'Runtime Resources')
      const sqlScripts = parseArray(values.sql_scripts_json, 'SQL scripts')
      const presets = values.middleware_presets.map((preset) => ({
        alias: preset.alias.trim(),
        mode: preset.mode,
        template_name: preset.mode === 'dedicated' ? preset.template_name?.trim() : undefined,
        shared_instance_id: preset.mode === 'shared_attached' ? preset.shared_instance_id : undefined,
        spec_override: parseObject(preset.spec_json, `中间件 ${preset.alias} 的 spec_override`),
        reset_hook: preset.reset_hook?.trim() || undefined,
      })) as MiddlewarePreset[]
      const next: EnvironmentTemplate = {
        ...base,
        name: values.name.trim(),
        description: values.description?.trim() || undefined,
        tenant: base.tenant || context.scope.tenant || undefined,
        project: base.project || context.scope.project || undefined,
        runtime_image: values.runtime_image.trim(),
        runtime_class_name: values.runtime_class_name?.trim() || undefined,
        workspace_pvc_name: values.workspace_pvc_name?.trim() || undefined,
        runtime_resources: { ...base.runtime_resources, ...runtimeResources },
        env_schema: (values.env_schema ?? []).map((item) => ({
          ...item,
          key: item.key.trim(),
          label: item.label.trim(),
          group: item.group?.trim() || undefined,
          default: item.type === 'secret' ? undefined : item.default?.trim() || undefined,
          credential_type: item.type === 'secret' ? item.credential_type || undefined : undefined,
          required: Boolean(item.required),
        })),
        browser_enabled: values.browser_enabled,
        browser_spec: {
          ...(base.browser_spec ?? {}),
          enable_novnc: values.enable_novnc,
          shm_size: values.shm_size?.trim() || '1Gi',
        },
        middleware_presets: presets,
        dynamic_middleware_policy: {
          ...dynamicPolicyValues(base.dynamic_middleware_policy),
          ...values.dynamic_middleware_policy,
          allowed_templates: values.dynamic_middleware_policy.allowed_templates ?? [],
        },
        git_config: { ...base.git_config, ...values.git_config, repo_url: values.git_config.repo_url?.trim() || '' },
        bootstrap_hooks: buildBootstrapHooks(base, values, sqlScripts),
        network_policy_spec: {
          ...base.network_policy_spec,
          mode: values.network_policy_spec.mode,
          ...optionalLines('denied_cidrs', base.network_policy_spec.denied_cidrs, values.network_policy_spec.denied_cidrs_text),
          ...optionalLines(
            'allowed_egress_cidrs',
            base.network_policy_spec.allowed_egress_cidrs,
            values.network_policy_spec.allowed_egress_cidrs_text,
          ),
          ...optionalLines(
            'allowed_namespaces',
            base.network_policy_spec.allowed_namespaces,
            values.network_policy_spec.allowed_namespaces_text,
          ),
        },
        llm_provider_id: values.llm_provider_id || undefined,
        agent_cli_config: {
          ...(base.agent_cli_config ?? {}),
          allow_secret_override: Boolean(values.allow_secret_override),
        },
        default_ttl_minutes: values.default_ttl_minutes,
      }
      if (editingBase?.id) return context.api.updateEnvTemplate(editingBase.id, next)
      const { id: _id, created_at: _createdAt, updated_at: _updatedAt, ...payload } = next
      return context.api.createEnvTemplate(payload)
    },
    onSuccess: async () => {
      setEditorTitle('')
      setEditingBase(null)
      setFormError('')
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'env-templates'] })
      void message.success('环境模板已保存')
    },
    onError: (error) => setFormError(errorMessage(error)),
  })
  const remove = useMutation({
    mutationFn: (id: number) => context.api.deleteEnvTemplate(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'env-templates'] })
      void message.success('环境模板已删除')
    },
    onError: (error) => void message.error(errorMessage(error)),
  })

  const openEditor = (template?: EnvironmentTemplate, copy = false) => {
    const next = template ? cloneEnvironmentTemplate(template) : emptyTemplate()
    if (copy) {
      next.id = 0
      next.name = copyName(next.name, templates.data?.items ?? [])
      delete next.agent_cli_config.builtin
    }
    setEditingBase(next)
    setFormError('')
    form.resetFields()
    form.setFieldsValue(formValues(next))
    setEditorTitle(copy ? '复制环境模板' : template ? '编辑环境模板' : '新建环境模板')
  }
  const runtimePreset = templates.data?.items.find((item) => item.name === 'builtin-agent-runtime' && item.agent_cli_config?.mesh_cli)
  const sharedInstances: MiddlewareInstance[] = (instances.data?.items ?? []).filter((item) => !item.owner_env_id)

  return (
    <section className="grid min-w-0 grid-cols-1 gap-3" data-testid="agentenv-env-templates-view">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-ink-sub">定义 Runtime、Browser、Git、Bootstrap、网络策略和中间件绑定。</span>
        <Button className="ml-auto" icon={<RefreshCw size={14} />} loading={templates.isFetching} onClick={() => void templates.refetch()}>
          刷新
        </Button>
        <Button type="primary" icon={<Plus size={14} />} onClick={() => openEditor()}>
          新建环境模板
        </Button>
      </div>
      {templates.error ? <Alert type="error" showIcon title="模板列表加载失败" description={errorMessage(templates.error)} /> : null}
      <StateBlock
        loading={templates.isLoading}
        empty={!templates.isLoading && !templates.error && (templates.data?.items.length ?? 0) === 0}
        emptyText="暂无环境模板"
      >
        <AgentEnvTable<EnvironmentTemplate>
          rowKey="id"
          size="small"
          dataSource={templates.data?.items ?? []}
          pagination={{ pageSize: 20, hideOnSinglePage: true }}
          scroll={{ x: 920 }}
          columns={[
            {
              title: '模板名称',
              dataIndex: 'name',
              width: 200,
              fixed: 'left',
              onHeaderCell: () => ({ style: { background: 'var(--color-surface)' } }),
              render: (value: string, row) => (
                <div className="flex items-center gap-1">
                  <span className="truncate" title={value}>
                    {value}
                  </span>
                  {row.agent_cli_config?.builtin ? <Tag color={toneTagColor('info')}>预制</Tag> : null}
                </div>
              ),
            },
            {
              title: 'Runtime 镜像',
              dataIndex: 'runtime_image',
              minWidth: 160,
              render: (value: string) => <span className="font-mono">{value}</span>,
            },
            {
              title: 'Browser',
              dataIndex: 'browser_enabled',
              width: 80,
              render: (value: boolean) => <Tag color={value ? 'success' : 'default'}>{value ? '开启' : '关闭'}</Tag>,
            },
            {
              title: '网络策略',
              key: 'network',
              width: 100,
              render: (_value, row) => (
                <Tag>{(row.network_policy_spec?.mode || 'standard') === 'strict_no_egress' ? '禁止出站' : '标准'}</Tag>
              ),
            },
            {
              title: '中间件',
              key: 'presets',
              width: 75,
              render: (_value, row) => `${(row.middleware_presets ?? []).length} 项`,
            },
            { title: '默认 TTL', dataIndex: 'default_ttl_minutes', width: 90, render: (value: number) => `${value} 分` },
            {
              title: '操作',
              key: 'actions',
              width: 210,
              fixed: 'right',
              onHeaderCell: () => ({ style: { background: 'var(--color-surface)' } }),
              render: (_value, row) => (
                <Space size={0}>
                  <Button type="link" size="small" icon={<Pencil size={13} />} onClick={() => openEditor(row)}>
                    编辑
                  </Button>
                  <Button type="link" size="small" icon={<Copy size={13} />} onClick={() => openEditor(row, true)}>
                    复制
                  </Button>
                  <Popconfirm
                    title={`删除模板 ${row.name}？`}
                    okText="删除"
                    cancelText="取消"
                    okButtonProps={{ danger: true }}
                    onConfirm={() => remove.mutate(row.id)}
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

      <Modal
        open={Boolean(editorTitle)}
        title={editorTitle}
        width="min(900px, 96vw)"
        styles={{ body: { maxHeight: 'calc(100vh - 190px)', overflowY: 'auto' } }}
        destroyOnHidden
        okText="保存模板"
        cancelText="取消"
        confirmLoading={save.isPending}
        onCancel={() => {
          setEditorTitle('')
          setEditingBase(null)
        }}
        onOk={() => form.submit()}
      >
        {formError ? <Alert className="mb-3" type="error" showIcon title={formError} /> : null}
        <Form form={form} layout="vertical" onFinish={(values) => save.mutate(values)}>
          <div className="grid gap-3 md:grid-cols-2">
            <Form.Item name="name" label="模板名称" rules={[{ required: true, message: '请输入模板名称' }]}>
              <Input placeholder="例如 fullstack-node-mysql" />
            </Form.Item>
            <Form.Item name="runtime_image" label="Runtime 基础镜像" rules={[{ required: true, message: '请输入 Runtime 镜像' }]}>
              <Select
                showSearch
                optionFilterProp="label"
                options={[
                  { value: 'docker-hub.gitee.work/gitee-test/agentenv-runtime-node-python:v0.1.0', label: 'Node 22 + Python 3.12' },
                  { value: 'docker-hub.gitee.work/gitee-test/agentenv-runtime-java:v0.1.0', label: 'Java 21 + Maven/Gradle' },
                  { value: 'docker-hub.gitee.work/gitee-test/agentenv-runtime-go:v0.1.0', label: 'Go 1.22' },
                  {
                    value: 'docker-hub.gitee.work/gitee-test/agentenv-runtime-ubuntu:v0.1.2',
                    label: 'Ubuntu 24.04 + Agent CLI + Multica + Mesh',
                  },
                ]}
              />
            </Form.Item>
            <Form.Item name="description" label="描述">
              <Input placeholder="模板用途与适用场景" />
            </Form.Item>
            <Form.Item name="default_ttl_minutes" label="默认 TTL（分钟）">
              <InputNumber min={15} max={10080} className="w-full" />
            </Form.Item>
            <Form.Item name="runtime_class_name" label="RuntimeClass">
              <Input placeholder="可选" />
            </Form.Item>
            <Form.Item name="workspace_pvc_name" label="Workspace PVC">
              <Input placeholder="可选共享 PVC" />
            </Form.Item>
          </div>

          <Collapse
            size="small"
            className="mb-3"
            items={[
              {
                key: 'browser',
                forceRender: true,
                label: 'Browser Sidecar（可选）',
                children: (
                  <div className="grid gap-3 md:grid-cols-2">
                    <Form.Item name="browser_enabled" label="启用 Browser" valuePropName="checked">
                      <Switch />
                    </Form.Item>
                    <Form.Item name="enable_novnc" label="启用 noVNC">
                      <Switch />
                    </Form.Item>
                    <Form.Item name="shm_size" label="Browser 共享内存">
                      <Input placeholder="1Gi" />
                    </Form.Item>
                  </div>
                ),
              },
            ]}
          />

          <Collapse
            size="small"
            className="mb-3"
            items={[
              {
                key: 'git',
                forceRender: true,
                label: 'Git 与 Bootstrap（可选）',
                children: (
                  <>
                    <div className="grid gap-3 md:grid-cols-2">
                      <Form.Item name={['git_config', 'repo_url']} label="Git 仓库地址">
                        <Input placeholder="https://..." />
                      </Form.Item>
                      <Form.Item name={['git_config', 'branch']} label="分支">
                        <Input placeholder="main" />
                      </Form.Item>
                      <Form.Item name={['git_config', 'commit']} label="Commit">
                        <Input placeholder="可选" />
                      </Form.Item>
                      <Form.Item name={['git_config', 'subdir']} label="子目录">
                        <Input placeholder="可选" />
                      </Form.Item>
                      <Form.Item name={['git_config', 'auth_secret_name']} label="Git 凭据 Secret">
                        <Input placeholder="可选 Secret 名称" />
                      </Form.Item>
                      <Form.Item name="wait_tcp_targets" label="等待 TCP 目标">
                        <Input.TextArea rows={2} placeholder={'每行一个 host:port'} />
                      </Form.Item>
                    </div>
                    <Form.Item name="sql_scripts_json" label="SQL Seed 脚本（JSON 数组）">
                      <Input.TextArea rows={3} placeholder='[{"alias":"main","script":"SELECT 1"}]' />
                    </Form.Item>
                    <div className="grid gap-3 md:grid-cols-2">
                      <Form.Item name="bootstrap_script" label="Bootstrap 脚本">
                        <Input.TextArea rows={6} />
                      </Form.Item>
                      <Form.Item name="reset_script" label="Reset 脚本">
                        <Input.TextArea rows={6} />
                      </Form.Item>
                    </div>
                  </>
                ),
              },
            ]}
          />

          <Panel className="mb-3">
            <PanelBody>
              <Section title="实例环境变量">
                {runtimePreset && !editingBase?.id && (
                  <Button
                    className="mb-3"
                    onClick={() => {
                      const current = form.getFieldValue('env_schema') ?? []
                      const keys = new Set(current.map((item: EnvironmentVariable) => item.key))
                      const additions = (runtimePreset.env_schema ?? []).filter(
                        (item) => (item.group === 'mesh' || item.group === 'multica') && !keys.has(item.key),
                      )
                      form.setFieldsValue({
                        runtime_image: runtimePreset.runtime_image,
                        env_schema: [...current, ...additions],
                        bootstrap_script: form.getFieldValue('bootstrap_script') || runtimePreset.bootstrap_hooks?.bootstrap_script,
                        reset_script: form.getFieldValue('reset_script') || runtimePreset.bootstrap_hooks?.reset_script,
                      })
                    }}
                  >
                    使用 Ubuntu 运行时并填入 Multica 和 Mesh 配置
                  </Button>
                )}
                <p className="mb-3 text-ink-sub">
                  可在模板中设置服务地址、工作区和 Profile 默认值。创建实例时按需启用参数组，并选择凭据或输入 Token。
                </p>
                <Form.List name="env_schema">
                  {(fields, { add, remove }) => (
                    <>
                      {fields.map((field) => (
                        <Card className="mb-2" tone="sunken" key={field.key}>
                          <div className="grid gap-3 md:grid-cols-2">
                            <Form.Item name={[field.name, 'key']} label="变量名" rules={[{ required: true, message: '请输入变量名' }]}>
                              <Input placeholder="MULTICA_SERVER_URL" />
                            </Form.Item>
                            <Form.Item
                              name={[field.name, 'label']}
                              label="显示名称"
                              rules={[{ required: true, message: '请输入显示名称' }]}
                            >
                              <Input placeholder="Multica Server URL" />
                            </Form.Item>
                            <Form.Item name={[field.name, 'type']} label="类型" rules={[{ required: true }]}>
                              <Select
                                options={[
                                  { value: 'string', label: '字符串' },
                                  { value: 'url', label: 'HTTP(S) URL' },
                                  { value: 'secret', label: '密钥' },
                                ]}
                              />
                            </Form.Item>
                            <Form.Item name={[field.name, 'group']} label="参数组">
                              <Input placeholder="multica 或 mesh，留空表示始终启用" />
                            </Form.Item>
                            <Form.Item name={[field.name, 'default']} label="非密默认值">
                              <Input placeholder="密钥类型不能设置默认值" />
                            </Form.Item>
                            <Form.Item name={[field.name, 'credential_type']} label="凭据类型">
                              <Select
                                allowClear
                                options={[
                                  { value: 'multica_token', label: 'Multica Token' },
                                  { value: 'mesh_token', label: 'Mesh Token' },
                                ]}
                              />
                            </Form.Item>
                            <Form.Item name={[field.name, 'required']} label="组启用时必填" valuePropName="checked">
                              <Switch />
                            </Form.Item>
                          </div>
                          <Button danger size="small" onClick={() => remove(field.name)}>
                            移除变量
                          </Button>
                        </Card>
                      ))}
                      <Button size="small" icon={<Plus size={13} />} onClick={() => add({ type: 'string', required: false })}>
                        添加环境变量
                      </Button>
                    </>
                  )}
                </Form.List>
              </Section>
            </PanelBody>
          </Panel>

          <Panel className="mb-3">
            <PanelBody>
              <Section title="中间件预设">
                <Form.List name="middleware_presets">
                  {(fields, { add, remove }) => (
                    <>
                      {fields.map((field) => (
                        <Card className="mb-2" tone="sunken" key={field.key}>
                          <div className="grid gap-3 md:grid-cols-2">
                            <Form.Item name={[field.name, 'alias']} label="Alias" rules={[{ required: true, message: '请输入 Alias' }]}>
                              <Input placeholder="mysql" />
                            </Form.Item>
                            <Form.Item name={[field.name, 'mode']} label="模式">
                              <Select
                                options={[
                                  { value: 'dedicated', label: '独占（dedicated）' },
                                  { value: 'shared_attached', label: '共享挂载（shared_attached）' },
                                ]}
                              />
                            </Form.Item>
                            <Form.Item noStyle shouldUpdate>
                              {({ getFieldValue }) =>
                                getFieldValue(['middleware_presets', field.name, 'mode']) === 'shared_attached' ? (
                                  <Form.Item name={[field.name, 'shared_instance_id']} label="共享实例">
                                    <Select
                                      options={sharedInstances.map((item) => ({
                                        value: item.id,
                                        label: `#${item.id} ${item.name} (${item.namespace})`,
                                      }))}
                                    />
                                  </Form.Item>
                                ) : (
                                  <Form.Item name={[field.name, 'template_name']} label="模板名称">
                                    <Input placeholder="mysql / redis" />
                                  </Form.Item>
                                )
                              }
                            </Form.Item>
                            <Form.Item name={[field.name, 'reset_hook']} label="Reset Hook">
                              <Input placeholder="可选" />
                            </Form.Item>
                          </div>
                          <Form.Item name={[field.name, 'spec_json']} label="Spec Override（JSON 对象）">
                            <Input.TextArea rows={2} placeholder='{"node_port": 0}' />
                          </Form.Item>
                          <Button danger size="small" onClick={() => remove(field.name)}>
                            移除预设
                          </Button>
                        </Card>
                      ))}
                      <Button
                        size="small"
                        icon={<Plus size={13} />}
                        onClick={() => add({ alias: 'mysql', mode: 'dedicated', template_name: 'mysql' })}
                      >
                        添加中间件预设
                      </Button>
                    </>
                  )}
                </Form.List>
              </Section>
            </PanelBody>
          </Panel>

          <Collapse
            size="small"
            className="mb-3"
            items={[
              {
                key: 'dynamic',
                forceRender: true,
                label: '动态中间件策略（可选）',
                children: (
                  <div className="grid gap-3 md:grid-cols-2">
                    <Form.Item
                      name={['dynamic_middleware_policy', 'enabled']}
                      label="允许运行时动态创建/挂载中间件"
                      valuePropName="checked"
                    >
                      <Switch />
                    </Form.Item>
                    <Form.Item
                      name={['dynamic_middleware_policy', 'allow_pod_self_mutate']}
                      label="允许 Pod 内 Agent 自主变更"
                      valuePropName="checked"
                    >
                      <Switch />
                    </Form.Item>
                    <Form.Item name={['dynamic_middleware_policy', 'allow_shared_attach']} label="允许挂载共享实例" valuePropName="checked">
                      <Switch />
                    </Form.Item>
                    <Form.Item
                      name={['dynamic_middleware_policy', 'allowed_templates']}
                      label="允许的 Kit 模板白名单"
                      extra="留空表示允许全部中间件模板。"
                    >
                      <Select
                        mode="multiple"
                        allowClear
                        loading={middlewareKits.isLoading}
                        placeholder="全部模板"
                        options={(middlewareKits.data?.items ?? []).map((item) => ({
                          value: item.name,
                          label: `${item.name} (${item.type} ${item.version})`,
                        }))}
                      />
                    </Form.Item>
                    <Form.Item name={['dynamic_middleware_policy', 'max_instances']} label="最大中间件实例数">
                      <InputNumber min={1} max={100} className="w-full" />
                    </Form.Item>
                    <Form.Item name={['dynamic_middleware_policy', 'max_cpu_millicores']} label="CPU 配额（millicores）">
                      <InputNumber min={1} step={500} className="w-full" />
                    </Form.Item>
                    <Form.Item name={['dynamic_middleware_policy', 'max_memory_mb']} label="内存配额（MiB）">
                      <InputNumber min={1} step={1024} className="w-full" />
                    </Form.Item>
                  </div>
                ),
              },
            ]}
          />

          <Collapse
            size="small"
            className="mb-3"
            items={[
              {
                key: 'network',
                forceRender: true,
                label: '网络策略与模型（可选）',
                children: (
                  <>
                    <div className="grid gap-3 md:grid-cols-2">
                      <Form.Item name={['network_policy_spec', 'mode']} label="网络策略模式">
                        <Select
                          options={[
                            { value: 'standard', label: '标准（standard）' },
                            { value: 'strict_no_egress', label: '禁止出站（strict_no_egress）' },
                          ]}
                        />
                      </Form.Item>
                      <Form.Item name="llm_provider_id" label="绑定 LLM Provider">
                        <Select
                          allowClear
                          options={(providers.data?.items ?? []).map((item) => ({
                            value: item.id,
                            label: `${item.name} (${llmProviderRouteLabel(item)})`,
                          }))}
                        />
                      </Form.Item>
                      <Form.Item name={['network_policy_spec', 'denied_cidrs_text']} label="禁止访问 CIDR">
                        <Input.TextArea rows={2} placeholder="每行一个 CIDR" />
                      </Form.Item>
                      <Form.Item name={['network_policy_spec', 'allowed_egress_cidrs_text']} label="允许出站 CIDR">
                        <Input.TextArea rows={2} placeholder="每行一个 CIDR" />
                      </Form.Item>
                      <Form.Item name={['network_policy_spec', 'allowed_namespaces_text']} label="允许访问命名空间">
                        <Input.TextArea rows={2} placeholder="每行一个命名空间" />
                      </Form.Item>
                      <Form.Item name="allow_secret_override" label="允许用户自带模型密钥" valuePropName="checked">
                        <Switch />
                      </Form.Item>
                    </div>
                    <Form.Item name="runtime_resources_json" label="Runtime Resources（JSON 对象）">
                      <Input.TextArea rows={2} placeholder='{"requests":{"cpu":"500m","memory":"1Gi"}}' />
                    </Form.Item>
                  </>
                ),
              },
            ]}
          />
        </Form>
      </Modal>
    </section>
  )
}
