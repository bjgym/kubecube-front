import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Form, Input, InputNumber, Modal, Popconfirm, Select, Space, Switch, Tag, Typography, message } from 'antd'
import { Pencil, Plus, RefreshCw, Trash2, Workflow } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import type { AgentEnvContext } from '../domain/context'
import { objectJSON, parseObjectJSON, parseStringMapJSON, stringMapJSON } from '../domain/baseline'
import { cloneValue, errorMessage } from '../domain/helpers'
import type {
  AppIngressRoute,
  AppProjectItem,
  ApplicationBlueprint,
  ApplicationBlueprintPayload,
  EnvironmentSQLScript,
  MiddlewareInstance,
  MiddlewarePreset,
  MiddlewareTemplate,
  ProjectRepo,
} from '../domain/types'
import { AgentEnvTable } from '../components/AgentEnvTable'
import { StateBlock } from '../components/StateBlock'
import { Panel, PanelBody, Section } from '@/shell/components/primitives.tsx'

interface AppProjectForm extends Omit<AppProjectItem, 'env_mappings'> {
  env_mappings_json: string
}

interface MiddlewarePresetForm extends Omit<MiddlewarePreset, 'spec_override'> {
  spec_override_json: string
}

interface ApplicationForm {
  name: string
  display_name?: string
  description?: string
  isolation_default: 'dedicated_ns' | 'space_shared'
  default_ttl_minutes: number
  projects: AppProjectForm[]
  artifact_repository?: string
  image_registry?: string
  middleware_presets: MiddlewarePresetForm[]
  ingress_routes: AppIngressRoute[]
  companion_runtime: {
    default_enabled: boolean
    browser_enabled: boolean
    template_id?: number
    llm_model?: string
  }
  global_env_json: string
  sql_scripts: EnvironmentSQLScript[]
  bootstrap_script?: string
}

function applicationFormValue(app: ApplicationBlueprint): ApplicationForm {
  return {
    name: app.name,
    display_name: app.display_name,
    description: app.description,
    isolation_default: app.isolation_default === 'space_shared' ? 'space_shared' : 'dedicated_ns',
    default_ttl_minutes: app.default_ttl_minutes,
    artifact_repository: repositoryValue(app.artifact_repository_template, app.artifact_repository_instance_id),
    image_registry: repositoryValue(app.image_registry_template, app.image_registry_instance_id),
    projects: (app.projects ?? []).map((item) => ({
      ...cloneValue(item),
      env_mappings_json: stringMapJSON(item.env_mappings),
    })),
    middleware_presets: (app.middleware_presets ?? []).map((preset) => ({
      ...cloneValue(preset),
      spec_override_json: objectJSON(preset.spec_override),
    })),
    ingress_routes: cloneValue(app.ingress_routes ?? []),
    companion_runtime: {
      default_enabled: Boolean(app.companion_runtime?.default_enabled),
      browser_enabled: Boolean(app.companion_runtime?.browser_enabled),
      template_id: app.companion_runtime?.template_id || undefined,
      llm_model: app.companion_runtime?.llm_model || '',
    },
    global_env_json: stringMapJSON(app.global_env),
    sql_scripts: cloneValue(app.bootstrap_hooks?.sql_scripts ?? []),
    bootstrap_script: app.bootstrap_hooks?.bootstrap_script || '',
  }
}

function toApplicationPayload(values: ApplicationForm, context: AgentEnvContext): ApplicationBlueprintPayload {
  return {
    name: values.name.trim(),
    display_name: values.display_name?.trim() || undefined,
    description: values.description?.trim() || undefined,
    tenant: context.scope.tenant,
    project: context.scope.project || undefined,
    isolation_default: values.isolation_default,
    default_ttl_minutes: values.default_ttl_minutes,
    ...repositoryPayload('artifact_repository', values.artifact_repository),
    ...repositoryPayload('image_registry', values.image_registry),
    projects: values.projects.map((item) => {
      const { env_mappings_json, ...project } = item
      return {
        ...project,
        replicas: Number(project.replicas || 1),
        deploy_order: Number(project.deploy_order || 10),
        port_override: project.port_override || 0,
        default_branch: project.default_branch?.trim() || undefined,
        env_mappings: parseStringMapJSON(env_mappings_json, `服务 ${project.service_name} 环境变量映射`),
      }
    }),
    middleware_presets: values.middleware_presets.map((preset) => {
      const { spec_override_json, ...middleware } = preset
      return {
        ...middleware,
        alias: middleware.alias.trim(),
        template_name: middleware.mode === 'dedicated' ? middleware.template_name?.trim() || undefined : undefined,
        shared_instance_id: middleware.mode === 'shared_attached' ? middleware.shared_instance_id || undefined : undefined,
        reset_hook: middleware.reset_hook?.trim() || undefined,
        spec_override: parseObjectJSON(spec_override_json, `中间件 ${middleware.alias} 规格覆盖`),
      }
    }),
    ingress_routes: values.ingress_routes.map((route) => ({
      ...route,
      host_prefix: route.host_prefix?.trim() || undefined,
      path: route.path?.trim() || '/',
      port: route.port || undefined,
    })),
    global_env: parseStringMapJSON(values.global_env_json, '全局环境变量'),
    companion_runtime: {
      default_enabled: values.companion_runtime.default_enabled,
      browser_enabled: values.companion_runtime.browser_enabled,
      template_id: values.companion_runtime.template_id || undefined,
      llm_model: values.companion_runtime.llm_model?.trim() || undefined,
    },
    bootstrap_hooks: {
      sql_scripts: values.sql_scripts.filter((item) => item.alias?.trim() && item.script?.trim()),
      bootstrap_script: values.bootstrap_script?.trim() || undefined,
    },
  }
}

function repositoryValue(template?: string, instanceID?: number): string | undefined {
  if (instanceID) return `instance:${instanceID}`
  return template ? `template:${template}` : undefined
}

function repositoryPayload(field: 'artifact_repository' | 'image_registry', value?: string): Partial<ApplicationBlueprintPayload> {
  if (!value) return { [`${field}_template`]: undefined, [`${field}_instance_id`]: undefined }
  const [kind, id] = value.split(':')
  if (kind === 'instance') return { [`${field}_template`]: undefined, [`${field}_instance_id`]: Number(id) }
  return { [`${field}_template`]: id, [`${field}_instance_id`]: undefined }
}

export function ApplicationsView({ context }: { context: AgentEnvContext }) {
  const queryClient = useQueryClient()
  const [editorOpen, setEditorOpen] = useState(false)
  const [editingApp, setEditingApp] = useState<ApplicationBlueprint | null>(null)
  const [dialogError, setDialogError] = useState('')
  const [form] = Form.useForm<ApplicationForm>()

  const applications = useQuery({
    queryKey: ['agentenv', 'baseline', 'applications', context.scope.tenant, context.scope.project],
    queryFn: ({ signal }) =>
      context.api.listApplications(context.scope.tenant || undefined, context.scope.project || undefined, { signal }),
  })
  const projects = useQuery({
    queryKey: ['agentenv', 'baseline', 'projects', context.scope.tenant, context.scope.project],
    queryFn: ({ signal }) => context.api.listProjects(context.scope.tenant || undefined, context.scope.project || undefined, { signal }),
    enabled: editorOpen,
  })
  const middlewareTemplates = useQuery({
    queryKey: ['agentenv', 'middleware-templates', context.scope.cluster],
    queryFn: ({ signal }) => context.api.listMiddlewareTemplates({ signal }),
    enabled: editorOpen,
  })
  const middlewareInstances = useQuery({
    queryKey: ['agentenv', 'middleware-instances', context.scope.cluster],
    queryFn: ({ signal }) => context.api.listMiddlewareInstances(context.scope.cluster || undefined, { signal }),
    enabled: editorOpen,
  })

  const projectOptions = useMemo(
    () =>
      (projects.data?.items ?? []).map((project: ProjectRepo) => ({
        value: project.id,
        label: `${project.display_name || project.name} (${project.name})`,
      })),
    [projects.data?.items],
  )
  const repositoryOptions = useMemo(() => {
    const templates = middlewareTemplates.data?.items ?? []
    const templateTypes = new Map(templates.map((item) => [item.name, item.type]))
    const instances = (middlewareInstances.data?.items ?? []).filter(
      (item) => item.shareable && item.status === 'running' && templateTypes.get(item.template_name ?? '') !== undefined,
    )
    const build = (type: string) => [
      {
        label: '按环境独立部署',
        options: templates
          .filter((item) => item.type === type)
          .map((item) => ({ value: `template:${item.name}`, label: `${item.name}（独立部署）` })),
      },
      {
        label: '共享实例',
        options: instances
          .filter((item) => templateTypes.get(item.template_name ?? '') === type)
          .map((item) => ({ value: `instance:${item.id}`, label: `${item.name}（${item.namespace}）` })),
      },
    ]
    return { artifact: build('artifact_repository'), image: build('image_registry') }
  }, [middlewareTemplates.data?.items, middlewareInstances.data?.items])

  useEffect(() => {
    if (!editorOpen || editingApp) return
    if (form.getFieldValue('projects')?.length) return
    form.setFieldValue('projects', [])
  }, [editorOpen, editingApp, form])

  const save = useMutation({
    mutationFn: (values: ApplicationForm) => {
      const payload = toApplicationPayload(values, context)
      return editingApp ? context.api.updateApplication(editingApp.id, payload) : context.api.createApplication(payload)
    },
    onSuccess: async (app) => {
      setEditorOpen(false)
      setEditingApp(null)
      setDialogError('')
      form.resetFields()
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'baseline', 'applications'] })
      void message.success(`应用编排 ${app.name} 已保存`)
    },
    onError: (error) => setDialogError(errorMessage(error)),
  })
  const remove = useMutation({
    mutationFn: (id: number) => context.api.deleteApplication(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'baseline', 'applications'] })
      void message.success('应用编排已删除')
    },
    onError: (error) => void message.error(errorMessage(error)),
  })

  const openCreate = () => {
    setEditingApp(null)
    setDialogError('')
    form.setFieldsValue({
      name: '',
      display_name: '',
      description: '',
      isolation_default: 'dedicated_ns',
      default_ttl_minutes: 240,
      projects: [],
      artifact_repository: undefined,
      image_registry: undefined,
      middleware_presets: [],
      ingress_routes: [],
      companion_runtime: { default_enabled: false, browser_enabled: true },
      global_env_json: '{}',
      sql_scripts: [],
      bootstrap_script: '',
    })
    setEditorOpen(true)
  }

  const openEdit = (app: ApplicationBlueprint) => {
    setEditingApp(app)
    setDialogError('')
    form.setFieldsValue(applicationFormValue(app))
    setEditorOpen(true)
  }

  return (
    <section className="grid min-w-0 gap-3" data-testid="baseline-applications-view">
      <div className="flex flex-wrap items-center gap-2">
        <div>
          <Typography.Title level={4} className="!mb-1">
            应用编排
          </Typography.Title>
          <Typography.Text type="secondary">组合项目服务、启动批次、中间件、统一入口与伴生运行时策略。</Typography.Text>
        </div>
        <Button
          className="ml-auto"
          icon={<RefreshCw size={14} />}
          loading={applications.isFetching}
          onClick={() => void applications.refetch()}
        >
          刷新
        </Button>
        <Button type="primary" icon={<Plus size={14} />} onClick={openCreate}>
          新建应用编排
        </Button>
      </div>

      {applications.error ? <Alert type="error" showIcon title="应用编排加载失败" description={errorMessage(applications.error)} /> : null}
      <StateBlock
        loading={applications.isLoading}
        empty={!applications.isLoading && !applications.error && (applications.data?.items.length ?? 0) === 0}
        emptyText="当前作用域暂无应用编排"
      >
        <AgentEnvTable<ApplicationBlueprint>
          rowKey="id"
          size="small"
          dataSource={applications.data?.items ?? []}
          pagination={{ pageSize: 20, hideOnSinglePage: true }}
          scroll={{ x: 1120 }}
          columns={[
            {
              title: '应用',
              key: 'name',
              width: 220,
              fixed: 'left',
              ellipsis: true,
              render: (_value, row) => (
                <button type="button" className="agentenv-link-button" onClick={() => openEdit(row)}>
                  <strong>{row.display_name || row.name}</strong>
                  <span className="font-mono">{row.name}</span>
                </button>
              ),
            },
            {
              title: '服务',
              dataIndex: 'projects',
              width: 90,
              render: (items: AppProjectItem[]) => `${items.length} 个`,
            },
            {
              title: '启动批次',
              key: 'deploy_orders',
              minWidth: 180,
              render: (_value, row) => [...new Set(row.projects.map((item) => item.deploy_order))].sort((a, b) => a - b).join(' → '),
            },
            { title: '中间件', dataIndex: 'middleware_presets', width: 100, render: (items: MiddlewarePreset[]) => `${items.length} 个` },
            { title: '入口路由', dataIndex: 'ingress_routes', width: 100, render: (items: AppIngressRoute[]) => `${items.length} 条` },
            {
              title: '伴生运行时',
              key: 'runtime',
              width: 120,
              render: (_value, row) => (
                <Tag color={row.companion_runtime?.default_enabled ? 'success' : 'default'}>
                  {row.companion_runtime?.default_enabled ? '默认开启' : '按需开启'}
                </Tag>
              ),
            },
            { title: '更新时间', dataIndex: 'updated_at', width: 190 },
            {
              title: '操作',
              key: 'actions',
              width: 180,
              fixed: 'right',
              render: (_value, row) => (
                <Space size={0}>
                  <Button type="link" size="small" icon={<Pencil size={13} />} onClick={() => openEdit(row)}>
                    编辑
                  </Button>
                  <Popconfirm
                    title={`删除应用编排 ${row.name}？`}
                    description="已存在的应用环境不会被自动回收。"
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
        open={editorOpen}
        title={editingApp ? `编辑应用编排：${editingApp.name}` : '新建应用编排'}
        width="min(1220px, 98vw)"
        styles={{ body: { maxHeight: 'calc(100vh - 190px)', overflowY: 'auto' } }}
        destroyOnHidden
        okText={editingApp ? '保存应用编排' : '创建应用编排'}
        cancelText="取消"
        confirmLoading={save.isPending}
        onCancel={() => {
          setEditorOpen(false)
          setDialogError('')
        }}
        onOk={() => form.submit()}
      >
        {dialogError ? <Alert className="mb-3" type="error" showIcon title={dialogError} /> : null}
        <Form form={form} layout="vertical" onFinish={(values) => save.mutate(values)}>
          <div className="grid gap-3 md:grid-cols-2">
            <Form.Item name="name" label="应用标识" rules={[{ required: true, message: '请输入应用标识' }]}>
              <Input placeholder="mall-app" />
            </Form.Item>
            <Form.Item name="display_name" label="显示名称">
              <Input placeholder="商城应用" />
            </Form.Item>
            <Form.Item name="isolation_default" label="默认空间隔离">
              <Select
                options={[
                  { value: 'dedicated_ns', label: '独占命名空间' },
                  { value: 'space_shared', label: '共享空间' },
                ]}
              />
            </Form.Item>
            <Form.Item name="default_ttl_minutes" label="默认 TTL（分钟）">
              <InputNumber min={1} max={525600} className="w-full" />
            </Form.Item>
          </div>
          <Form.Item name="description" label="说明">
            <Input />
          </Form.Item>

          <Panel>
            <PanelBody>
              <Section title="多服务蓝图">
                <Form.List name="projects">
                  {(fields, { add, remove }) => (
                    <div className="grid gap-2.5 overflow-x-auto">
                      {fields.length ? (
                        <div className="grid items-start gap-2 text-xs text-ink-sub [grid-template-columns:minmax(200px,1.4fr)_minmax(140px,1fr)_minmax(130px,0.9fr)_90px_100px_100px_32px] min-w-[980px]">
                          <span>项目</span>
                          <span>Service 名</span>
                          <span>默认分支</span>
                          <span>副本</span>
                          <span>启动批次</span>
                          <span>端口覆盖</span>
                          <span />
                        </div>
                      ) : null}
                      {fields.map((field) => (
                        <div key={field.key} className="grid gap-2">
                          <div className="grid items-start gap-2 [grid-template-columns:minmax(200px,1.4fr)_minmax(140px,1fr)_minmax(130px,0.9fr)_90px_100px_100px_32px] min-w-[980px]">
                            <Form.Item name={[field.name, 'project_id']} rules={[{ required: true, message: '请选择项目' }]}>
                              <Select
                                showSearch
                                optionFilterProp="label"
                                loading={projects.isLoading}
                                options={projectOptions}
                                onChange={(projectId: number) => {
                                  const project = projects.data?.items.find((item) => item.id === projectId)
                                  if (!project) return
                                  const currentName = form.getFieldValue(['projects', field.name, 'service_name'])
                                  if (!currentName) form.setFieldValue(['projects', field.name, 'service_name'], project.name)
                                  form.setFieldValue(['projects', field.name, 'default_branch'], project.default_branch)
                                }}
                              />
                            </Form.Item>
                            <Form.Item name={[field.name, 'service_name']} rules={[{ required: true, message: '请输入 Service 名' }]}>
                              <Input className="font-mono" />
                            </Form.Item>
                            <Form.Item name={[field.name, 'default_branch']}>
                              <Input placeholder="继承项目默认分支" />
                            </Form.Item>
                            <Form.Item name={[field.name, 'replicas']}>
                              <InputNumber min={0} className="w-full" />
                            </Form.Item>
                            <Form.Item name={[field.name, 'deploy_order']}>
                              <InputNumber min={0} step={10} className="w-full" />
                            </Form.Item>
                            <Form.Item name={[field.name, 'port_override']}>
                              <InputNumber min={0} max={65535} className="w-full" />
                            </Form.Item>
                            <Button
                              type="text"
                              danger
                              aria-label="删除服务"
                              icon={<Trash2 size={14} />}
                              onClick={() => remove(field.name)}
                            />
                          </div>
                          <Form.Item name={[field.name, 'env_mappings_json']} label="环境变量映射 JSON">
                            <Input.TextArea className="font-mono" rows={3} placeholder='{"DATABASE_URL":"${AGENTENV_DB_URL}"}' />
                          </Form.Item>
                        </div>
                      ))}
                      <Button
                        type="dashed"
                        icon={<Workflow size={14} />}
                        onClick={() => add({ replicas: 1, deploy_order: 10, port_override: 0, env_mappings_json: '{}' })}
                      >
                        添加服务
                      </Button>
                    </div>
                  )}
                </Form.List>
              </Section>
            </PanelBody>
          </Panel>

          <Panel className="mt-3">
            <PanelBody>
              <Section title="流水线仓库">
                <div className="grid gap-3 md:grid-cols-2">
                  <Form.Item name="artifact_repository" label="制品库">
                    <Select
                      allowClear
                      showSearch
                      optionFilterProp="label"
                      loading={middlewareTemplates.isLoading}
                      placeholder="选择模板或共享实例"
                      options={repositoryOptions.artifact}
                    />
                  </Form.Item>
                  <Form.Item name="image_registry" label="镜像库">
                    <Select
                      allowClear
                      showSearch
                      optionFilterProp="label"
                      loading={middlewareTemplates.isLoading}
                      placeholder="选择模板或共享实例"
                      options={repositoryOptions.image}
                    />
                  </Form.Item>
                </div>
              </Section>
            </PanelBody>
          </Panel>

          <Panel className="mt-3">
            <PanelBody>
              <Section title="中间件预设">
                <Form.List name="middleware_presets">
                  {(fields, { add, remove }) => (
                    <div className="grid gap-2.5 overflow-x-auto">
                      {fields.map((field) => (
                        <div
                          key={field.key}
                          className="agentenv-editor-row grid items-start gap-2 [grid-template-columns:110px_130px_145px_180px_170px_minmax(180px,1fr)_32px] min-w-[980px]"
                        >
                          <Form.Item name={[field.name, 'alias']} label="别名" rules={[{ required: true, message: '请输入别名' }]}>
                            <Input placeholder="mysql" />
                          </Form.Item>
                          <Form.Item name={[field.name, 'mode']} label="模式">
                            <Select
                              options={[
                                { value: 'dedicated', label: '每环境独立' },
                                { value: 'shared_attached', label: '挂载共享实例' },
                              ]}
                            />
                          </Form.Item>
                          <Form.Item name={[field.name, 'template_name']} label="模板">
                            <Select
                              allowClear
                              showSearch
                              optionFilterProp="label"
                              loading={middlewareTemplates.isLoading}
                              options={(middlewareTemplates.data?.items ?? []).map((item: MiddlewareTemplate) => ({
                                value: item.name,
                                label: item.name,
                              }))}
                            />
                          </Form.Item>
                          <Form.Item name={[field.name, 'shared_instance_id']} label="共享实例">
                            <Select
                              allowClear
                              showSearch
                              optionFilterProp="label"
                              loading={middlewareInstances.isLoading}
                              options={(middlewareInstances.data?.items ?? []).map((item: MiddlewareInstance) => ({
                                value: item.id,
                                label: `${item.name} (${item.template_name || item.template_id})`,
                              }))}
                            />
                          </Form.Item>
                          <Form.Item name={[field.name, 'reset_hook']} label="重置钩子">
                            <Input className="font-mono" />
                          </Form.Item>
                          <Form.Item name={[field.name, 'spec_override_json']} label="规格覆盖 JSON" className="min-w-[180px]">
                            <Input.TextArea className="font-mono" rows={2} />
                          </Form.Item>
                          <Button
                            type="text"
                            danger
                            aria-label="删除中间件预设"
                            icon={<Trash2 size={14} />}
                            onClick={() => remove(field.name)}
                          />
                        </div>
                      ))}
                      <Button
                        type="dashed"
                        icon={<Plus size={14} />}
                        onClick={() => add({ alias: '', mode: 'dedicated', spec_override_json: '{}' })}
                      >
                        添加中间件预设
                      </Button>
                    </div>
                  )}
                </Form.List>

                <Form.List name="sql_scripts">
                  {(fields, { add, remove }) => (
                    <div className="grid gap-2 mt-3">
                      {fields.map((field) => (
                        <div
                          key={field.key}
                          className="agentenv-editor-row grid items-start gap-2 [grid-template-columns:160px_minmax(320px,1fr)_32px]"
                        >
                          <Form.Item name={[field.name, 'alias']} label="目标中间件别名">
                            <Input placeholder="mysql" />
                          </Form.Item>
                          <Form.Item name={[field.name, 'script']} label="初始化 SQL">
                            <Input.TextArea className="font-mono" rows={3} />
                          </Form.Item>
                          <Button type="text" danger aria-label="删除 SQL" icon={<Trash2 size={14} />} onClick={() => remove(field.name)} />
                        </div>
                      ))}
                      <Button type="dashed" icon={<Plus size={14} />} onClick={() => add({ alias: '', script: '' })}>
                        添加初始化 SQL
                      </Button>
                    </div>
                  )}
                </Form.List>
                <Form.Item name="bootstrap_script" label="应用级 Seed / 初始化脚本" className="mt-3">
                  <Input.TextArea className="font-mono" rows={3} placeholder="可选，中间件就绪后执行。" />
                </Form.Item>
              </Section>
            </PanelBody>
          </Panel>

          <Panel className="mt-3">
            <PanelBody>
              <Section title="统一入口">
                <Form.List name="ingress_routes">
                  {(fields, { add, remove }) => (
                    <div className="grid gap-2.5 overflow-x-auto">
                      {fields.map((field) => (
                        <div
                          key={field.key}
                          className="agentenv-editor-row grid items-start gap-2 [grid-template-columns:150px_130px_170px_110px_32px] min-w-[640px]"
                        >
                          <Form.Item name={[field.name, 'host_prefix']} label="Host 前缀">
                            <Input placeholder="可留空" />
                          </Form.Item>
                          <Form.Item name={[field.name, 'path']} label="路径">
                            <Input placeholder="/" />
                          </Form.Item>
                          <Form.Item name={[field.name, 'service_name']} label="服务">
                            <Input className="font-mono" placeholder="web" />
                          </Form.Item>
                          <Form.Item name={[field.name, 'port']} label="端口">
                            <InputNumber min={1} max={65535} className="w-full" />
                          </Form.Item>
                          <Button
                            type="text"
                            danger
                            aria-label="删除入口路由"
                            icon={<Trash2 size={14} />}
                            onClick={() => remove(field.name)}
                          />
                        </div>
                      ))}
                      <Button type="dashed" icon={<Plus size={14} />} onClick={() => add({ path: '/', service_name: '', port: 0 })}>
                        添加入口路由
                      </Button>
                    </div>
                  )}
                </Form.List>
              </Section>
            </PanelBody>
          </Panel>

          <Panel className="mt-3">
            <PanelBody>
              <Section title="伴生 AI 与全局变量">
                <div className="grid gap-3 md:grid-cols-2">
                  <Form.Item name={['companion_runtime', 'default_enabled']} label="默认开启伴生运行时" valuePropName="checked">
                    <Switch />
                  </Form.Item>
                  <Form.Item name={['companion_runtime', 'browser_enabled']} label="包含 noVNC 浏览器" valuePropName="checked">
                    <Switch />
                  </Form.Item>
                  <Form.Item name={['companion_runtime', 'template_id']} label="运行时模板 ID（可选）">
                    <InputNumber min={0} className="w-full" />
                  </Form.Item>
                  <Form.Item name={['companion_runtime', 'llm_model']} label="默认模型（可选）">
                    <Input placeholder="例如 claude-sonnet" />
                  </Form.Item>
                </div>
                <Form.Item name="global_env_json" label="全局环境变量 JSON">
                  <Input.TextArea className="font-mono" rows={3} />
                </Form.Item>
              </Section>
            </PanelBody>
          </Panel>
        </Form>
      </Modal>
    </section>
  )
}
