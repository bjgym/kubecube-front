import { msg, useMessage } from '@/shell/i18n/messages'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Form, Input, InputNumber, Modal, Popconfirm, Select, Space, Switch, Tag, message } from 'antd'
import { Pencil, Plus, RefreshCw, Trash2, Workflow } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { blueprintComponents, componentForm, type ComponentForm } from '../domain/blueprint'
import { BlueprintComponentFields } from '../components/BlueprintComponentFields'
import { ApplicationVersions } from '../components/ApplicationVersions'
import type { AgentEnvContext } from '../domain/context'
import { objectJSON, parseObjectJSON, parseStringMapJSON, stringMapJSON } from '../domain/baseline'
import { cloneValue, errorMessage } from '../domain/helpers'
import type {
  AppIngressRoute,
  AppProjectItem,
  ApplicationBlueprint,
  ApplicationBlueprintPayload,
  EnvironmentSQLScript,
  MiddlewarePreset,
  MiddlewareTemplate,
  ProjectRepo,
} from '../domain/types'
import { AgentEnvTable } from '../components/AgentEnvTable'
import { StateBlock } from '../components/StateBlock'
import { Panel, PanelBody, Section, ViewHeader } from '@/shell/components/primitives.tsx'
import { mergeKeys, sharedOptions, sharedReason, validateSQL } from '../domain/sharing'
import { providerAvailable } from '../domain/targets'

interface MiddlewarePresetForm extends Omit<MiddlewarePreset, 'spec_override'> {
  spec_override_json: string
}

interface ApplicationForm {
  name: string
  display_name?: string
  description?: string
  isolation_default: 'dedicated_ns' | 'space_shared'
  default_ttl_minutes: number
  projects: ComponentForm[]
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
    projects: (app.projects ?? []).map((item) => componentForm(item, app.ingress_routes ?? [])),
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
    projects: blueprintComponents(values.projects ?? [], values.ingress_routes ?? []),
    middleware_presets: values.middleware_presets.map((preset) => {
      const { spec_override_json, ...middleware } = preset
      return {
        ...middleware,
        alias: middleware.alias.trim(),
        template_name: middleware.mode === 'dedicated' ? middleware.template_name?.trim() || undefined : undefined,
        shared_instance_id: middleware.mode === 'shared_attached' ? middleware.shared_instance_id || undefined : undefined,
        reset_hook: middleware.reset_hook?.trim() || undefined,
        spec_override:
          middleware.mode === 'dedicated' ? parseObjectJSON(spec_override_json, msg('中间件 {{0}} 规格覆盖', middleware.alias)) : undefined,
      }
    }),
    ingress_routes: values.ingress_routes.map((route) => ({
      ...route,
      host_prefix: route.host_prefix?.trim() || undefined,
      path: route.path?.trim() || '/',
      port: route.port || undefined,
    })),
    global_env: parseStringMapJSON(values.global_env_json, msg('全局环境变量')),
    companion_runtime: {
      default_enabled: values.companion_runtime.default_enabled,
      browser_enabled: values.companion_runtime.browser_enabled,
      template_id: values.companion_runtime.template_id || undefined,
      llm_model: values.companion_runtime.llm_model?.trim() || undefined,
    },
    bootstrap_hooks: {
      sql_scripts: validateSQL(
        values.sql_scripts,
        values.middleware_presets.map((item) => item.alias.trim()),
      ),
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
  const msg = useMessage()

  const queryClient = useQueryClient()
  const [versionApp, setVersionApp] = useState<ApplicationBlueprint>()
  const [editorOpen, setEditorOpen] = useState(false)
  const [editingApp, setEditingApp] = useState<ApplicationBlueprint | null>(null)
  const [dialogError, setDialogError] = useState('')
  const [form] = Form.useForm<ApplicationForm>()
  const draft = Form.useWatch((values) => values, form)
  const envs = useQuery({
    queryKey: ['agentenv', 'baseline', 'deletion', context.scope.cluster, context.scope.tenant, context.scope.project],
    queryFn: ({ signal }) =>
      context.api.listAppEnvironments(
        { cluster: context.scope.cluster, tenant: context.scope.tenant, project: context.scope.project },
        { signal },
      ),
    enabled: Boolean(context.scope.cluster),
  })
  const runtimes = useQuery({
    queryKey: ['agentenv', 'env-templates', context.scope.cluster],
    queryFn: ({ signal }) => context.api.listEnvTemplates({ signal }),
    enabled: editorOpen,
  })
  const providers = useQuery({
    queryKey: ['agentenv', 'llm-providers'],
    queryFn: ({ signal }) => context.api.listLLMProviders({ signal }),
    enabled: editorOpen,
  })
  const aliases = (draft?.middleware_presets ?? []).map((item: MiddlewarePresetForm) => item?.alias?.trim()).filter(Boolean)
  const components = Form.useWatch('projects', { form, preserve: true }) ?? []
  const routeTargets = components
    .filter((item) => item?.workload_kind === 'service' && item.exposure_mode === 'external' && item.service_name)
    .map((item) => ({ value: item.service_name, label: item.service_name }))
  const applications = useQuery({
    queryKey: ['agentenv', 'baseline', 'applications', context.scope.tenant, context.scope.project, context.currentUser],
    queryFn: ({ signal }) =>
      context.api.listApplications(context.scope.tenant || undefined, context.scope.project || undefined, { signal }),
  })
  const projects = useQuery({
    queryKey: ['agentenv', 'baseline', 'projects', context.scope.tenant, context.scope.project, context.currentUser],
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
      (item) => !sharedReason(item, context.scope) && templateTypes.has(item.template_name ?? ''),
    )
    const build = (type: string) => [
      {
        label: msg('按环境独立部署'),
        options: templates
          .filter((item) => item.type === type)
          .map((item) => ({ value: `template:${item.name}`, label: msg('{{0}}（独立部署）', item.name) })),
      },
      {
        label: msg('共享实例'),
        options: instances
          .filter((item) => templateTypes.get(item.template_name ?? '') === type)
          .map((item) => ({ value: `instance:${item.id}`, label: `${item.name}（${item.namespace}）` })),
      },
    ]
    return { artifact: build('artifact_repository'), image: build('image_registry') }
  }, [middlewareTemplates.data?.items, middlewareInstances.data?.items, context.scope, msg])
  const repositoryHint = (kind: 'artifact' | 'image') => {
    const [templates, instances] = repositoryOptions[kind]
    return (
      <span>
        {middlewareTemplates.error || middlewareInstances.error ? (
          <Button
            type="link"
            onClick={() => {
              void middlewareTemplates.refetch()
              void middlewareInstances.refetch()
            }}
          >
            {msg('依赖读取失败，重试')}
          </Button>
        ) : middlewareTemplates.isLoading || middlewareInstances.isLoading ? (
          msg('加载中')
        ) : !templates?.options.length ? (
          msg('缺少对应模板')
        ) : !instances?.options.length ? (
          msg('暂无可用的运行中共享实例')
        ) : (
          msg('可选择共享实例或独立部署')
        )}{' '}
        ·{' '}
        <a target="_blank" rel="noreferrer" href={`/control/agentenv/middleware-templates${window.location.search}`}>
          {msg('导入或部署')}
        </a>
      </span>
    )
  }

  useEffect(() => {
    if (!editorOpen || editingApp) return
    if (form.getFieldValue('projects')?.length) return
    form.setFieldValue('projects', [])
  }, [editorOpen, editingApp, form])

  const save = useMutation({
    mutationFn: (values: ApplicationForm) => {
      for (const preset of values.middleware_presets) {
        if (preset.mode === 'shared_attached') {
          const reason = sharedReason(
            middlewareInstances.data?.items.find((i) => i.id === preset.shared_instance_id),
            context.scope,
          )
          if (reason) throw new Error(preset.alias + ' · ' + reason)
        }
      }
      const payload = toApplicationPayload(values, context)
      return editingApp ? context.api.updateApplication(editingApp.id, payload) : context.api.createApplication(payload)
    },
    onSuccess: async (app) => {
      setEditorOpen(false)
      setEditingApp(null)
      setDialogError('')
      form.resetFields()
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'baseline', 'applications'] })
      void message.success(msg('应用编排 {{0}} 已保存', app.name))
    },
    onError: (error) => setDialogError(errorMessage(error)),
  })
  const remove = useMutation({
    mutationFn: (id: number) => context.api.deleteApplication(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'baseline', 'applications'] })
      void message.success(msg('应用编排已删除'))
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
      <ViewHeader
        title={msg('应用编排')}
        description={msg('组合项目服务、启动批次、中间件、统一入口与伴生运行时策略。')}
        actions={
          <>
            <Button icon={<RefreshCw size={14} />} loading={applications.isFetching} onClick={() => void applications.refetch()}>
              {msg('刷新')}
            </Button>
            <Button type="primary" icon={<Plus size={14} />} onClick={openCreate}>
              {msg('新建应用编排')}
            </Button>
          </>
        }
      />
      <div>
        {msg('请先从')} <a href={`/control/baseline/projects${window.location.search}`}>{msg('项目库')}</a>{' '}
        {msg('准备 Git 工程，保存编排后前往')} <a href={`/control/baseline/environments${window.location.search}`}>{msg('应用环境')}</a>{' '}
        {msg('创建预发实例。')}
      </div>
      {applications.error ? (
        <Alert type="error" showIcon title={msg('应用编排加载失败')} description={errorMessage(applications.error)} />
      ) : null}
      <StateBlock
        loading={applications.isLoading}
        empty={!applications.isLoading && !applications.error && (applications.data?.items.length ?? 0) === 0}
        emptyText={msg('当前作用域暂无应用编排')}
      >
        <AgentEnvTable<ApplicationBlueprint>
          rowKey="id"
          size="small"
          dataSource={applications.data?.items ?? []}
          pagination={{ pageSize: 20, hideOnSinglePage: true }}
          scroll={{ x: 1120 }}
          columns={[
            {
              title: msg('应用'),
              key: 'name',
              width: 220,
              fixed: 'left',
              ellipsis: true,
              render: (_value, row) => (
                <button id={`app-${row.id}`} type="button" className="agentenv-link-button" onClick={() => openEdit(row)}>
                  <strong>{row.display_name || row.name}</strong>
                  <span className="font-mono">{row.name}</span>
                </button>
              ),
            },
            {
              title: msg('组件'),
              dataIndex: 'projects',
              width: 90,
              render: (items: AppProjectItem[]) => msg('{{0}} 个', items.length),
            },
            {
              title: msg('启动批次'),
              key: 'deploy_orders',
              minWidth: 180,
              render: (_value, row) => [...new Set(row.projects.map((item) => item.deploy_order))].sort((a, b) => a - b).join(' → '),
            },
            {
              title: msg('中间件'),
              dataIndex: 'middleware_presets',
              width: 100,
              render: (items: MiddlewarePreset[]) => msg('{{0}} 个', items.length),
            },
            {
              title: msg('入口路由'),
              dataIndex: 'ingress_routes',
              width: 100,
              render: (items: AppIngressRoute[]) => msg('{{0}} 条', items.length),
            },
            {
              title: msg('伴生运行时'),
              key: 'runtime',
              width: 120,
              render: (_value, row) => (
                <Tag color={row.companion_runtime?.default_enabled ? 'success' : 'default'}>
                  {row.companion_runtime?.default_enabled ? msg('默认开启') : msg('按需开启')}
                </Tag>
              ),
            },
            { title: msg('更新时间'), dataIndex: 'updated_at', width: 190 },
            {
              title: msg('操作'),
              key: 'actions',
              width: 210,
              fixed: 'right',
              render: (_value, row) => (
                <Space size={0}>
                  <Button type="link" size="small" onClick={() => setVersionApp(row)}>
                    {msg('构建与版本')}
                  </Button>
                  <Button type="link" size="small" icon={<Pencil size={13} />} onClick={() => openEdit(row)}>
                    {msg('编辑')}
                  </Button>
                  <Popconfirm
                    title={msg('删除应用编排 {{0}}？', row.name)}
                    description={
                      <>
                        {(() => {
                          const related = envs.data?.items.filter((item) => item.app_id === row.id && item.status !== 'deleted')
                          return msg(
                            '已存在的应用环境不会自动回收。当前范围 {{0}} 个，最近到期 {{1}}。',
                            related?.length ?? msg('未知'),
                            related?.map((item) => item.expires_at).sort()[0] || msg('暂无'),
                          )
                        })()}
                        <a href={`/control/baseline/environments${window.location.search}`}>{msg('查看环境')}</a>
                      </>
                    }
                    okText={msg('删除')}
                    cancelText={msg('取消')}
                    okButtonProps={{ danger: true }}
                    onConfirm={() => remove.mutate(row.id)}
                  >
                    <Button type="link" danger size="small" icon={<Trash2 size={13} />}>
                      {msg('删除')}
                    </Button>
                  </Popconfirm>
                </Space>
              ),
            },
          ]}
        />
      </StateBlock>

      {versionApp && (
        <ApplicationVersions key={versionApp.id} app={versionApp} context={context} onClose={() => setVersionApp(undefined)} />
      )}
      <Modal
        open={editorOpen}
        title={editingApp ? msg('编辑应用编排：{{0}}', editingApp.name) : msg('新建应用编排')}
        width="min(1220px, 98vw)"
        styles={{ body: { maxHeight: 'calc(100vh - 190px)', overflowY: 'auto' } }}
        destroyOnHidden
        okText={editingApp ? msg('保存应用编排') : msg('创建应用编排')}
        cancelText={msg('取消')}
        confirmLoading={save.isPending}
        onCancel={() => {
          setEditorOpen(false)
          setDialogError('')
        }}
        onOk={() => form.submit()}
      >
        {dialogError ? <Alert className="mb-3" type="error" showIcon title={dialogError} /> : null}
        <Form form={form} layout="vertical" scrollToFirstError onFinish={(values) => save.mutate(values)}>
          <div className="grid gap-3 md:grid-cols-2">
            <Form.Item name="name" label={msg('应用标识')} rules={[{ required: true, message: msg('请输入应用标识') }]}>
              <Input placeholder="mall-app" />
            </Form.Item>
            <Form.Item name="display_name" label={msg('显示名称')}>
              <Input placeholder={msg('商城应用')} />
            </Form.Item>
            <Form.Item name="isolation_default" label={msg('默认空间隔离')}>
              <Select
                options={[
                  { value: 'dedicated_ns', label: msg('独占命名空间') },
                  { value: 'space_shared', label: msg('共享空间') },
                ]}
              />
            </Form.Item>
            <Form.Item name="default_ttl_minutes" label={msg('默认 TTL（分钟）')}>
              <InputNumber min={1} max={525600} className="w-full" />
            </Form.Item>
          </div>
          <Form.Item name="description" label={msg('说明')}>
            <Input />
          </Form.Item>

          <Panel>
            <PanelBody>
              <Section title={msg('多组件蓝图')}>
                <Form.List name="projects">
                  {(fields, { add, remove }) => (
                    <div className="grid gap-3">
                      {fields.map((field) => (
                        <details key={field.key} open className="rounded-md border border-line-soft p-2">
                          <summary className="cursor-pointer">
                            {draft?.projects?.[field.name]?.service_name || msg('组件 {{0}}', field.name + 1)} ·{' '}
                            {draft?.projects?.[field.name]?.replicas ?? 1} {msg('副本 · 端口')}{' '}
                            {draft?.projects?.[field.name]?.port_override || msg('继承')}
                          </summary>
                          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_100px_32px]">
                            <Form.Item
                              label={msg('项目')}
                              name={[field.name, 'project_id']}
                              rules={[{ required: true, message: msg('请选择项目') }]}
                            >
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
                            <Form.Item
                              label={msg('组件名称')}
                              name={[field.name, 'service_name']}
                              rules={[{ required: true, message: msg('请输入组件名') }]}
                            >
                              <Input className="font-mono" />
                            </Form.Item>
                            <Form.Item label={msg('默认分支')} name={[field.name, 'default_branch']}>
                              <Input placeholder={msg('继承项目默认分支')} />
                            </Form.Item>
                            <Form.Item label={msg('启动批次')} name={[field.name, 'deploy_order']}>
                              <InputNumber min={0} step={10} precision={0} className="w-full" />
                            </Form.Item>
                            <Button
                              type="text"
                              danger
                              aria-label={msg('删除组件')}
                              className="self-center"
                              icon={<Trash2 size={14} />}
                              onClick={() => remove(field.name)}
                            />
                          </div>
                          <BlueprintComponentFields index={field.name} />
                          <Form.Item name={[field.name, 'env_mappings_json']} label={msg('环境变量映射 JSON')}>
                            <Input.TextArea className="font-mono" rows={3} placeholder='{"DATABASE_URL":"${AGENTENV_DB_URL}"}' />
                          </Form.Item>
                          <div>
                            {msg('最终变量名 ·')} {mergeKeys(draft?.global_env_json, draft?.projects?.[field.name]?.env_mappings_json)}
                          </div>
                        </details>
                      ))}
                      <Button
                        type="dashed"
                        icon={<Workflow size={14} />}
                        onClick={() =>
                          add({
                            workload_kind: 'service',
                            exposure_mode: 'internal',
                            replicas: 1,
                            deploy_order: 10,
                            port_override: 0,
                            env_mappings_json: '{}',
                          })
                        }
                      >
                        {msg('添加组件')}
                      </Button>
                    </div>
                  )}
                </Form.List>
              </Section>
            </PanelBody>
          </Panel>

          <Panel className="mt-3">
            <PanelBody>
              <Section title={msg('流水线仓库')}>
                <div className="grid gap-3 md:grid-cols-2">
                  <Form.Item name="artifact_repository" label={msg('制品库')} extra={repositoryHint('artifact')}>
                    <Select
                      allowClear
                      showSearch
                      optionFilterProp="label"
                      loading={middlewareTemplates.isLoading}
                      placeholder={msg('选择模板或共享实例')}
                      options={repositoryOptions.artifact}
                    />
                  </Form.Item>
                  <Form.Item name="image_registry" label={msg('镜像库')} extra={repositoryHint('image')}>
                    <Select
                      allowClear
                      showSearch
                      optionFilterProp="label"
                      loading={middlewareTemplates.isLoading}
                      placeholder={msg('选择模板或共享实例')}
                      options={repositoryOptions.image}
                    />
                  </Form.Item>
                </div>
              </Section>
            </PanelBody>
          </Panel>

          <Panel className="mt-3">
            <PanelBody>
              <Section title={msg('中间件预设')}>
                <Form.List name="middleware_presets">
                  {(fields, { add, remove }) => (
                    <div className="grid gap-2.5 overflow-x-auto">
                      {fields.map((field) => (
                        <div key={field.key} className="grid gap-2 md:grid-cols-3">
                          <Form.Item
                            name={[field.name, 'alias']}
                            label={msg('别名')}
                            rules={[{ required: true, message: msg('请输入别名') }]}
                          >
                            <Input placeholder="mysql" />
                          </Form.Item>
                          <Form.Item name={[field.name, 'mode']} label={msg('模式')}>
                            <Select
                              options={[
                                { value: 'dedicated', label: msg('每环境独立') },
                                { value: 'shared_attached', label: msg('挂载共享实例') },
                              ]}
                            />
                          </Form.Item>
                          {draft?.middleware_presets?.[field.name]?.mode !== 'shared_attached' ? (
                            <Form.Item
                              name={[field.name, 'template_name']}
                              label={msg('模板')}
                              rules={[{ required: true, message: msg('请选择独占模板') }]}
                            >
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
                          ) : (
                            <Form.Item
                              name={[field.name, 'shared_instance_id']}
                              label={msg('共享实例')}
                              rules={[{ required: true, message: msg('请选择可用共享实例') }]}
                            >
                              <Select
                                allowClear
                                showSearch
                                optionFilterProp="label"
                                loading={middlewareInstances.isLoading}
                                options={sharedOptions(middlewareInstances.data?.items ?? [], context.scope)}
                              />
                            </Form.Item>
                          )}
                          <Form.Item name={[field.name, 'reset_hook']} label={msg('重置钩子')}>
                            <Input className="font-mono" />
                          </Form.Item>
                          {draft?.middleware_presets?.[field.name]?.mode !== 'shared_attached' && (
                            <Form.Item name={[field.name, 'spec_override_json']} label={msg('规格覆盖 JSON')}>
                              <Input.TextArea className="font-mono" rows={2} />
                            </Form.Item>
                          )}
                          <Button
                            type="text"
                            danger
                            aria-label={msg('删除中间件预设')}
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
                        {msg('添加中间件预设')}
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
                          <Form.Item
                            name={[field.name, 'alias']}
                            label={msg('目标中间件别名')}
                            rules={[
                              {
                                validator: async (_, value) => {
                                  if (
                                    (value || form.getFieldValue(['sql_scripts', field.name, 'script'])?.trim()) &&
                                    !aliases.includes(value)
                                  )
                                    throw new Error(msg('第 {{0}} 行请选择已配置别名', field.name + 1))
                                },
                              },
                            ]}
                          >
                            <Select allowClear options={aliases.map((value: string) => ({ value }))} />
                          </Form.Item>
                          <Form.Item
                            name={[field.name, 'script']}
                            label={msg('初始化 SQL')}
                            rules={[
                              {
                                validator: async (_, value) => {
                                  if (form.getFieldValue(['sql_scripts', field.name, 'alias']) && !value?.trim())
                                    throw new Error(msg('第 {{0}} 行缺少 SQL', field.name + 1))
                                },
                              },
                            ]}
                          >
                            <Input.TextArea className="font-mono" rows={3} />
                          </Form.Item>
                          <Button
                            type="text"
                            danger
                            aria-label={msg('删除 SQL')}
                            icon={<Trash2 size={14} />}
                            onClick={() => remove(field.name)}
                          />
                        </div>
                      ))}
                      <Button type="dashed" icon={<Plus size={14} />} onClick={() => add({ alias: '', script: '' })}>
                        {msg('添加初始化 SQL')}
                      </Button>
                    </div>
                  )}
                </Form.List>
                <Form.Item name="bootstrap_script" label={msg('应用级 Seed / 初始化脚本')} className="mt-3">
                  <Input.TextArea className="font-mono" rows={3} placeholder={msg('可选，中间件就绪后执行。')} />
                </Form.Item>
              </Section>
            </PanelBody>
          </Panel>

          <Panel className="mt-3">
            <PanelBody>
              <Section title={msg('统一入口')}>
                <Form.List name="ingress_routes">
                  {(fields, { add, remove }) => (
                    <div className="grid gap-2.5 overflow-x-auto">
                      {fields.map((field) => (
                        <div
                          key={field.key}
                          className="agentenv-editor-row grid items-start gap-2 [grid-template-columns:150px_130px_170px_110px_32px] min-w-[640px]"
                        >
                          <Form.Item name={[field.name, 'host_prefix']} label={msg('Host 前缀')}>
                            <Input placeholder={msg('可留空')} />
                          </Form.Item>
                          <Form.Item name={[field.name, 'path']} label={msg('路径')}>
                            <Input placeholder="/" />
                          </Form.Item>
                          <Form.Item
                            name={[field.name, 'service_name']}
                            label={msg('服务')}
                            rules={[
                              { required: true, message: msg('请选择目标服务') },
                              {
                                validator: async (_, v) => {
                                  if (v && !routeTargets.some((target) => target.value === v)) {
                                    throw new Error(msg('路由服务已失效或未设为对外开放'))
                                  }
                                },
                              },
                            ]}
                          >
                            <Select
                              options={routeTargets}
                              placeholder={msg('选择对外服务')}
                              notFoundContent={msg('请先将常驻服务设为对外开放')}
                            />
                          </Form.Item>
                          <Form.Item name={[field.name, 'port']} label={msg('端口')}>
                            <InputNumber min={1} max={65535} className="w-full" />
                          </Form.Item>
                          <Button
                            type="text"
                            danger
                            aria-label={msg('删除入口路由')}
                            icon={<Trash2 size={14} />}
                            onClick={() => remove(field.name)}
                          />
                        </div>
                      ))}
                      <Button type="dashed" icon={<Plus size={14} />} onClick={() => add({ path: '/', service_name: '', port: 0 })}>
                        {msg('添加入口路由')}
                      </Button>
                    </div>
                  )}
                </Form.List>
              </Section>
            </PanelBody>
          </Panel>

          <Panel className="mt-3">
            <PanelBody>
              <Section title={msg('伴生 AI 与全局变量')}>
                <div className="grid gap-3 md:grid-cols-2">
                  <Form.Item name={['companion_runtime', 'default_enabled']} label={msg('默认开启伴生运行时')} valuePropName="checked">
                    <Switch />
                  </Form.Item>
                  <Form.Item name={['companion_runtime', 'browser_enabled']} label={msg('包含 noVNC 浏览器')} valuePropName="checked">
                    <Switch />
                  </Form.Item>
                  <Form.Item name={['companion_runtime', 'template_id']} label={msg('运行时模板 ID（可选）')}>
                    <Select showSearch allowClear options={runtimes.data?.items?.map((t) => ({ value: t.id, label: t.name }))} />
                  </Form.Item>
                  <Form.Item name={['companion_runtime', 'llm_model']} label={msg('默认模型（可选）')}>
                    <Select
                      showSearch
                      allowClear
                      options={Array.from(
                        new Set(
                          providers.data?.items
                            .filter((p) => providerAvailable(p, context.scope.tenant))
                            .flatMap((p) => p.allowed_models ?? []),
                        ),
                      ).map((value) => ({ value }))}
                    />
                  </Form.Item>
                </div>
                <Form.Item name="global_env_json" label={msg('全局环境变量 JSON')}>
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
