import { msg, useMessage } from '@/shell/i18n/messages'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Collapse, Form, Input, InputNumber, Modal, Popconfirm, Select, Space, Switch, Tag, message } from 'antd'
import { FileCode2, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { AgentEnvContext } from '../domain/context'
import { objectJSON, parseObjectJSON, parseStringMapJSON, projectTypeLabel, projectTypeOptions, stringMapJSON } from '../domain/baseline'
import { cloneValue, errorMessage } from '../domain/helpers'
import { stageKindLabel } from '../domain/labels'
import { ApiError } from '../domain/api'
import type {
  IntegrationCredential,
  PipelineStageSpec,
  ProjectDeploySpec,
  ProjectPreset,
  ProjectRepo,
  ProjectRepoPayload,
  ProjectType,
} from '../domain/types'
import { AgentEnvTable } from '../components/AgentEnvTable'
import { StateBlock } from '../components/StateBlock'
import { toneTagColor } from '@/shell/components/feedback.tsx'
import { CodeBlock, Section, ViewHeader } from '@/shell/components/primitives.tsx'

interface StageForm extends PipelineStageSpec {
  source_index?: number
  params_json: string
  env_json: string
}

interface DeploySpecForm extends ProjectDeploySpec {
  spa_api_proxy_rules?: Array<{
    path_prefix: string
    target_service: string
    target_port: number
  }>
}

interface ProjectForm {
  name: string
  display_name?: string
  description?: string
  repo_url: string
  default_branch: string
  subdir?: string
  project_type: ProjectType
  git_credential_id?: number
  registry_cred_id?: number
  stages: StageForm[]
  deploy_spec: DeploySpecForm
}

function stageFormValue(stage: PipelineStageSpec, sourceIndex?: number): StageForm {
  return {
    ...stage,
    source_index: sourceIndex,
    params_json: objectJSON(stage.params),
    env_json: stringMapJSON(stage.env),
  }
}

function projectFormValue(project: ProjectRepo): ProjectForm {
  return {
    name: project.name,
    display_name: project.display_name,
    description: project.description,
    repo_url: project.repo_url,
    default_branch: project.default_branch,
    subdir: project.subdir,
    project_type: project.project_type,
    git_credential_id: project.git_credential_id,
    registry_cred_id: project.registry_cred_id,
    stages: (project.stages ?? []).map((stage, index) => stageFormValue(stage, index)),
    deploy_spec: cloneValue(project.deploy_spec),
  }
}

function localDockerfilePreview(values: Partial<ProjectForm> | undefined): string {
  if (!values) return msg('选择工程类型并填写部署参数后生成预览。')
  const deploy: Partial<DeploySpecForm> = values.deploy_spec ?? {}
  if (deploy.dockerfile_mode === 'inline' && deploy.inline_dockerfile?.trim()) return deploy.inline_dockerfile
  if (deploy.dockerfile_mode === 'repo') {
    return msg('构建器将直接使用仓库中的 {{0}}。 构建上下文由 project.subdir 与构建器参数决定。', deploy.dockerfile_path || 'Dockerfile')
  }
  switch (values.project_type) {
    case 'java':
      return [
        'FROM eclipse-temurin:17-jre',
        'WORKDIR /app',
        'COPY .dist/application.jar /app/application.jar',
        `EXPOSE ${deploy.container_port || 8080}`,
        'ENTRYPOINT ["java", "-jar", "/app/application.jar"]',
      ].join('\n')
    case 'go':
      return [
        'FROM docker-hub.gitee.work/gitee-test/alpine:3.20',
        'WORKDIR /app',
        'COPY .dist/app /app/app',
        `EXPOSE ${deploy.container_port || 8080}`,
        'ENTRYPOINT ["/app/app"]',
      ].join('\n')
    case 'node':
      return [
        'FROM node:20-alpine',
        'WORKDIR /app',
        'COPY . .',
        'RUN npm ci --omit=dev || npm install --omit=dev',
        `EXPOSE ${deploy.container_port || 3000}`,
        'CMD ["npm", "start"]',
      ].join('\n')
    case 'web_spa':
      return [
        'FROM nginx:alpine',
        'COPY .dist/ /usr/share/nginx/html/',
        'COPY nginx.conf /etc/nginx/conf.d/default.conf',
        `EXPOSE ${deploy.container_port || 80}`,
      ].join('\n')
    case 'python':
      return [
        'FROM python:3.12-slim',
        'WORKDIR /app',
        'COPY . .',
        `EXPOSE ${deploy.container_port || 8000}`,
        'CMD ["python", "app.py"]',
      ].join('\n')
    case 'dockerfile':
      return msg('构建器将使用仓库中的 {{0}}。', deploy.dockerfile_path || 'Dockerfile')
    default:
      return msg('等待选择工程类型。')
  }
}

function nginxProxyPreview(values: Partial<ProjectForm> | undefined): string {
  if (values?.project_type !== 'web_spa') return ''
  const rules = values.deploy_spec?.spa_api_proxy_rules ?? []
  if (rules.length === 0) {
    return ['location / {', '  try_files $uri $uri/ /index.html;', '}'].join('\n')
  }
  return [
    ...rules.map((rule) =>
      [
        `location ${rule.path_prefix || '/api'} {`,
        `  proxy_pass http://${rule.target_service || 'backend'}:${rule.target_port || 8080};`,
        '  proxy_set_header Host $host;',
        '}',
      ].join('\n'),
    ),
    '',
    'location / {',
    '  try_files $uri $uri/ /index.html;',
    '}',
  ].join('\n')
}

function toProjectPayload(values: ProjectForm, context: AgentEnvContext, editingProject: ProjectRepo | null): ProjectRepoPayload {
  const sourceStages = editingProject?.stages ?? []
  const stages = values.stages.map((stage, index) => {
    const { params_json, env_json, source_index, ...spec } = stage
    const source = sourceStages[source_index ?? index]
    return {
      ...source,
      ...spec,
      id: spec.id || source?.id,
      kind: spec.kind || source?.kind,
      name: spec.name || source?.name,
      image: spec.image || source?.image,
      enabled: stage.enabled !== false,
      params: parseObjectJSON(params_json, msg('阶段 {{0}} 参数', stage.name || stage.id)),
      env: parseStringMapJSON(env_json, msg('阶段 {{0}} 环境变量', stage.name || stage.id)),
    }
  })
  return {
    name: values.name.trim(),
    display_name: values.display_name?.trim() || undefined,
    description: values.description?.trim() || undefined,
    tenant: context.scope.tenant,
    project: context.scope.project || undefined,
    repo_url: values.repo_url.trim(),
    default_branch: values.default_branch.trim(),
    subdir: values.subdir?.trim() || undefined,
    project_type: values.project_type,
    git_credential_id: values.git_credential_id || 0,
    registry_cred_id: values.registry_cred_id || 0,
    stages,
    deploy_spec: cloneValue(values.deploy_spec),
  }
}

export function ProjectsView({ context }: { context: AgentEnvContext }) {
  const msg = useMessage()

  const queryClient = useQueryClient()
  const [editorOpen, setEditorOpen] = useState(false)
  const [editingProject, setEditingProject] = useState<ProjectRepo | null>(null)
  const [dialogError, setDialogError] = useState('')
  const [deleteError, setDeleteError] = useState('')
  const [preview, setPreview] = useState<{ draft: string; text: string; source: string; at: string }>()
  const [previewLoading, setPreviewLoading] = useState(false)
  const [changed, setChanged] = useState(false)
  const [presetType, setPresetType] = useState<ProjectType>()
  const [projectInUse, setProjectInUse] = useState<number>()
  const references = useQuery({
    queryKey: ['agentenv', 'baseline', 'project-references', context.scope.tenant, projectInUse],
    queryFn: ({ signal }) => context.api.listApplications(context.scope.tenant, undefined, { signal }),
    enabled: Boolean(projectInUse),
  })
  const [form] = Form.useForm<ProjectForm>()
  const projectType = Form.useWatch('project_type', form)
  const draft = Form.useWatch((values) => values, form)

  const projects = useQuery({
    queryKey: ['agentenv', 'baseline', 'projects', context.scope.tenant, context.scope.project, context.currentUser],
    queryFn: ({ signal }) => context.api.listProjects(context.scope.tenant || undefined, context.scope.project || undefined, { signal }),
  })
  const presets = useQuery({
    queryKey: ['agentenv', 'baseline', 'project-presets'],
    queryFn: ({ signal }) => context.api.listProjectPresets({ signal }),
  })
  const credentials = useQuery({
    queryKey: ['agentenv', 'integration-credentials', context.scope.tenant],
    queryFn: ({ signal }) => context.api.listIntegrationCredentials({ signal }, context.scope.tenant),
    enabled: editorOpen && Boolean(context.scope.tenant),
  })

  const gitCredentials = useMemo(
    () => (credentials.data?.items ?? []).filter((item: IntegrationCredential) => item.type === 'git_https' || item.type === 'git_ssh'),
    [credentials.data?.items],
  )
  const registryCredentials = useMemo(
    () => (credentials.data?.items ?? []).filter((item: IntegrationCredential) => item.type === 'container_registry'),
    [credentials.data?.items],
  )
  const applyPresetValues = (preset: ProjectPreset) => {
    form.setFieldsValue({
      project_type: preset.type,
      stages: preset.stages.map(stageFormValue),
      deploy_spec: cloneValue(preset.deploy_spec),
    })
    form.setFieldValue('deploy_spec', cloneValue(preset.deploy_spec))
    setPresetType(preset.type)
    setChanged(false)
    setPreview(undefined)
  }
  const applyPreset = (preset: ProjectPreset) => {
    if (!editingProject && !changed) {
      applyPresetValues(preset)
      return
    }
    Modal.confirm({
      title: msg('应用预设「{{0}}」？', preset.display_name),
      content: msg(
        '将替换全部阶段和部署规格，包括自定义脚本。阶段 {{0}} → {{1}}，容器端口 {{2}} → {{3}}，Dockerfile 模式 {{4}}。',
        form.getFieldValue('stages')?.length ?? 0,
        preset.stages.length,
        form.getFieldValue(['deploy_spec', 'container_port']) || '-',
        preset.deploy_spec.container_port,
        preset.deploy_spec.dockerfile_mode,
      ),
      okText: msg('替换'),
      okButtonProps: { danger: true },
      cancelText: msg('取消'),
      onOk: () => applyPresetValues(preset),
    })
  }

  const save = useMutation({
    mutationFn: (values: ProjectForm) => {
      const payload = toProjectPayload(values, context, editingProject)
      return editingProject ? context.api.updateProject(editingProject.id, payload) : context.api.createProject(payload)
    },
    onSuccess: async (project) => {
      setEditorOpen(false)
      setEditingProject(null)
      setDialogError('')
      form.resetFields()
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'baseline', 'projects'] })
      void message.success(msg('项目 {{0}} 已保存', project.name))
    },
    onError: (error) => setDialogError(errorMessage(error)),
  })
  const remove = useMutation({
    mutationFn: (id: number) => context.api.deleteProject(id),
    onSuccess: async () => {
      setDeleteError('')
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'baseline', 'projects'] })
      void message.success(msg('项目已删除'))
    },
    onError: (error, id) => {
      const text = errorMessage(error)
      const feedback = error instanceof ApiError && error.status === 409 ? msg('该项目仍被应用编排引用，请先移除引用后再删除。') : text
      setDeleteError(feedback)
      setProjectInUse(error instanceof ApiError && error.status === 409 ? id : undefined)
      void message.error(feedback)
    },
  })

  const openCreate = () => {
    setEditingProject(null)
    setDialogError('')
    setPreview(undefined)
    setChanged(false)
    setPresetType(undefined)
    const firstPreset = presets.data?.items[0]
    form.setFieldsValue({
      name: '',
      display_name: '',
      description: '',
      repo_url: '',
      default_branch: 'main',
      subdir: '',
      project_type: 'java',
      git_credential_id: undefined,
      registry_cred_id: undefined,
      stages: [],
      deploy_spec: {
        container_port: 8080,
        readiness_path: '',
        dockerfile_mode: 'auto',
        dockerfile_path: 'Dockerfile',
        inline_dockerfile: '',
        spa_api_proxy_rules: [],
      },
    })
    if (firstPreset) applyPresetValues(firstPreset)
    setEditorOpen(true)
  }

  const openEdit = (project: ProjectRepo) => {
    setEditingProject(project)
    setDialogError('')
    setPreview(undefined)
    setPresetType(undefined)
    setChanged(false)
    form.setFieldsValue(projectFormValue(project))
    setEditorOpen(true)
  }

  const refreshPreview = async () => {
    const values = form.getFieldsValue(true)
    const at = new Date().toLocaleTimeString()
    const snapshot = JSON.stringify(draft)
    setPreviewLoading(true)
    try {
      if (editingProject) {
        const rendered = await context.api.renderProjectDockerfile(editingProject.id, toProjectPayload(values, context, editingProject))
        if (!rendered.dockerfile) throw new Error(msg('服务端未返回内容'))
        const extra = Object.entries(rendered.extra_files ?? {})
          .map(([name, content]) => `# ${name}\n${content}`)
          .join('\n\n')
        setPreview({ draft: snapshot, at, text: [rendered.dockerfile, extra].filter(Boolean).join('\n\n'), source: msg('服务端草稿预览') })
      } else setPreview({ draft: snapshot, at, text: localDockerfilePreview(values), source: msg('本地草稿估算') })
    } catch {
      setPreview({ draft: snapshot, at, text: localDockerfilePreview(values), source: msg('服务端预览失败，本地草稿估算') })
    } finally {
      setPreviewLoading(false)
    }
  }
  const current = preview?.draft === JSON.stringify(draft) ? preview : undefined
  const credentialHint = (count: number) =>
    credentials.isLoading ? (
      msg('正在读取凭据')
    ) : credentials.error ? (
      <span>
        {credentials.error instanceof ApiError && credentials.error.status === 403 ? msg('无权读取凭据') : errorMessage(credentials.error)}
        <Button type="link" onClick={() => void credentials.refetch()}>
          {msg('重试')}
        </Button>
      </span>
    ) : !count ? (
      <a target="_blank" rel="noreferrer" href={`/control/agentenv/credentials${window.location.search}`}>
        {msg('尚无此类型凭据，前往集成凭据添加')}
      </a>
    ) : undefined

  return (
    <section className="grid min-w-0 gap-3" data-testid="baseline-projects-view">
      <ViewHeader
        title={msg('项目库')}
        description={msg('维护可复用的 Git 工程、流水线阶段和默认部署规格。')}
        actions={
          <>
            <Button icon={<RefreshCw size={14} />} loading={projects.isFetching} onClick={() => void projects.refetch()}>
              {msg('刷新')}
            </Button>
            <Button disabled={!context.scope.tenant} type="primary" icon={<Plus size={14} />} onClick={openCreate}>
              {msg('新建项目')}
            </Button>
          </>
        }
      />
      <Alert
        type={context.scope.tenant ? 'info' : 'warning'}
        title={
          context.scope.tenant
            ? msg('租户 {{0}} · 项目 {{1}}', context.scope.tenant, context.scope.project || msg('全部'))
            : msg('请先选择租户和项目')
        }
        description={
          <>
            {msg('从 Git 仓库创建工程后，前往')} <a href={`/control/baseline/applications${window.location.search}`}>{msg('应用编排')}</a>{' '}
            {msg('添加服务，再创建应用环境。')}
          </>
        }
      />
      {deleteError ? (
        <Alert
          type="error"
          showIcon
          closable
          title={msg('项目删除失败')}
          description={
            <>
              {deleteError}
              {references.data?.items
                .filter((app) => app.projects.some((p) => p.project_id === projectInUse))
                .map((app) => (
                  <a key={app.id} href={`/control/baseline/applications${window.location.search}#app-${app.id}`}>
                    {' '}
                    {app.name} (#{app.id})
                  </a>
                ))}
            </>
          }
          onClose={() => {
            setDeleteError('')
            setProjectInUse(undefined)
          }}
        />
      ) : null}
      {projects.error ? <Alert type="error" showIcon title={msg('项目库加载失败')} description={errorMessage(projects.error)} /> : null}
      <StateBlock
        loading={projects.isLoading}
        empty={!projects.isLoading && !projects.error && (projects.data?.items.length ?? 0) === 0}
        emptyText={msg('当前作用域暂无项目')}
      >
        <AgentEnvTable<ProjectRepo>
          rowKey="id"
          size="small"
          dataSource={projects.data?.items ?? []}
          pagination={{ pageSize: 20, hideOnSinglePage: true }}
          scroll={{ x: 1120 }}
          columns={[
            {
              title: msg('项目'),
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
              title: msg('工程类型'),
              dataIndex: 'project_type',
              width: 110,
              render: (value: ProjectType) => <Tag color={toneTagColor('info')}>{projectTypeLabel(value)}</Tag>,
            },
            {
              title: msg('仓库'),
              dataIndex: 'repo_url',
              minWidth: 260,
              ellipsis: true,
              render: (value: string) => <span className="font-mono">{value}</span>,
            },
            { title: msg('默认分支'), dataIndex: 'default_branch', width: 130 },
            {
              title: msg('流水线阶段'),
              key: 'stages',
              width: 140,
              render: (_value, row) => `${row.stages.filter((stage) => stage.enabled).length}/${row.stages.length}`,
            },
            { title: msg('更新时间'), dataIndex: 'updated_at', width: 190 },
            {
              title: msg('操作'),
              key: 'actions',
              width: 180,
              fixed: 'right',
              render: (_value, row) => (
                <Space size={0}>
                  <Button type="link" size="small" icon={<Pencil size={13} />} onClick={() => openEdit(row)}>
                    {msg('编辑')}
                  </Button>
                  <Popconfirm
                    title={msg('删除项目 {{0}}？', row.name)}
                    description={msg('被应用编排引用时后端会拒绝删除。')}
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

      <Modal
        open={editorOpen}
        title={editingProject ? msg('编辑项目：{{0}}', editingProject.name) : msg('新建项目')}
        width="min(1180px, 98vw)"
        styles={{ body: { maxHeight: 'calc(100vh - 190px)', overflowY: 'auto' } }}
        destroyOnHidden
        okText={editingProject ? msg('保存项目') : msg('创建项目')}
        cancelText={msg('取消')}
        confirmLoading={save.isPending}
        onCancel={() => {
          setEditorOpen(false)
          setDialogError('')
        }}
        onOk={() => form.submit()}
      >
        {dialogError ? <Alert className="mb-3" type="error" showIcon title={dialogError} /> : null}
        <Form
          form={form}
          layout="vertical"
          scrollToFirstError
          onValuesChange={(change) => {
            if (change.stages || change.deploy_spec || change.project_type) {
              setChanged(true)
              setPresetType(undefined)
            }
          }}
          onFinish={(values) => save.mutate(values)}
        >
          <Form.Item label={msg('工程类型预制')} required>
            <div className="agentenv-preset-grid">
              {(presets.data?.items ?? []).map((preset) => (
                <button
                  type="button"
                  key={preset.type}
                  className={`agentenv-preset-card ${presetType === preset.type ? 'is-selected' : ''}`}
                  aria-pressed={presetType === preset.type}
                  onClick={() => applyPreset(preset)}
                >
                  <span>{preset.display_name}</span>
                  <small>{preset.description}</small>
                </button>
              ))}
            </div>
          </Form.Item>
          {presets.error ? <Alert type="error" showIcon title={msg('工程预制加载失败')} description={errorMessage(presets.error)} /> : null}

          <div className="grid gap-3 md:grid-cols-2">
            <Form.Item
              name="name"
              label={msg('项目标识')}
              rules={[
                {
                  required: true,
                  pattern: /^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/,
                  message: msg('请输入 1–63 位小写字母、数字和连字符，首尾不能为连字符'),
                },
              ]}
            >
              <Input placeholder="order-service" />
            </Form.Item>
            <Form.Item name="display_name" label={msg('显示名称')}>
              <Input placeholder={msg('订单服务')} />
            </Form.Item>
            <Form.Item
              name="project_type"
              label={msg('工程类型')}
              extra={msg('仅修改类型，保留阶段与部署规格。若需替换，请选择上方预制。')}
              rules={[{ required: true }]}
            >
              <Select options={projectTypeOptions} />
            </Form.Item>
            <Form.Item name="default_branch" label={msg('默认分支')} rules={[{ required: true, message: msg('请输入默认分支') }]}>
              <Input placeholder="main" />
            </Form.Item>
          </div>

          <Form.Item
            name="repo_url"
            label={msg('Git 仓库地址')}
            rules={[
              {
                required: true,
                pattern: /^(?:(?:https?|ssh|git):\/\/[^/\s]+\/[^\s]+|[^@\s]+@[^:\s]+:[^\s]+)$/,
                message: msg('请输入完整 HTTPS 或 SSH 地址，如 git@host:team/repo.git'),
              },
            ]}
          >
            <Input className="font-mono" placeholder="https://git.example.com/group/repo.git" />
          </Form.Item>
          <div className="grid gap-3 md:grid-cols-2">
            <Form.Item name="subdir" label={msg('Monorepo 子目录')}>
              <Input className="font-mono" placeholder="services/order" />
            </Form.Item>
            <Form.Item name="description" label={msg('说明')}>
              <Input />
            </Form.Item>
            <Form.Item name="git_credential_id" label={msg('Git 凭据')} extra={credentialHint(gitCredentials.length)}>
              <Select
                allowClear
                loading={credentials.isLoading}
                optionFilterProp="label"
                options={gitCredentials.map((item) => ({
                  value: item.id,
                  label: `${item.name} (${item.type === 'git_ssh' ? 'SSH' : 'HTTPS'})`,
                }))}
              />
            </Form.Item>
            <Form.Item name="registry_cred_id" label={msg('镜像仓库凭据')} extra={credentialHint(registryCredentials.length)}>
              <Select
                allowClear
                loading={credentials.isLoading}
                optionFilterProp="label"
                placeholder={msg('留空使用平台默认或内置仓库')}
                options={registryCredentials.map((item) => ({ value: item.id, label: item.name }))}
              />
            </Form.Item>
          </div>

          <Section title={msg('流水线阶段')} description={msg('可启停标准阶段，并插入自定义脚本节点。')}>
            <Form.List name="stages">
              {(fields, { add, remove }) => (
                <div className="grid gap-3">
                  {fields.map((field, index) => (
                    <Collapse
                      key={field.key}
                      size="small"
                      items={[
                        {
                          key: String(field.key),
                          label: (
                            <span className="agentenv-stage-title">
                              <Form.Item name={[field.name, 'source_index']} hidden>
                                <InputNumber />
                              </Form.Item>
                              <span>{(index + 1).toString().padStart(2, '0')}</span>
                              <Form.Item noStyle shouldUpdate>
                                {() => `${form.getFieldValue(['stages', field.name, 'name']) || msg('未命名阶段')}`}
                              </Form.Item>
                              <Form.Item name={[field.name, 'enabled']} valuePropName="checked" noStyle>
                                <Switch size="small" checkedChildren={msg('启用')} unCheckedChildren={msg('停用')} />
                              </Form.Item>
                            </span>
                          ),
                          children: (
                            <div className="grid gap-3">
                              <div className="agentenv-stage-grid">
                                <Form.Item
                                  name={[field.name, 'id']}
                                  label={msg('阶段 ID')}
                                  rules={[{ required: true, message: msg('请输入阶段 ID') }]}
                                >
                                  <Input className="font-mono" />
                                </Form.Item>
                                <Form.Item
                                  name={[field.name, 'name']}
                                  label={msg('名称')}
                                  rules={[{ required: true, message: msg('请输入阶段名称') }]}
                                >
                                  <Input />
                                </Form.Item>
                                <Form.Item name={[field.name, 'kind']} label={msg('类型')}>
                                  <Select
                                    options={['git', 'build', 'test', 'image_build', 'hook', 'deploy', 'custom_script'].map((value) => ({
                                      value,
                                      label: stageKindLabel(value),
                                    }))}
                                  />
                                </Form.Item>
                                <Form.Item name={[field.name, 'image']} label={msg('执行镜像')}>
                                  <Input className="font-mono" placeholder={msg('留空使用工程类型默认镜像')} />
                                </Form.Item>
                                <Form.Item
                                  name={[field.name, 'timeout_sec']}
                                  label={msg('超时（秒）')}
                                  tooltip={msg('仅构建时 0 或留空使用 600 秒')}
                                  rules={[{ type: 'integer', min: 0, max: 86400, message: msg('请输入 0 至 86400 的整数') }]}
                                >
                                  <InputNumber min={0} max={86400} precision={0} className="w-full" />
                                </Form.Item>
                                <Button
                                  type="text"
                                  danger
                                  aria-label={msg('删除阶段 {{0}}', index + 1)}
                                  icon={<Trash2 size={14} />}
                                  onClick={() => remove(field.name)}
                                />
                              </div>
                              <div className="grid gap-3 md:grid-cols-2">
                                <Form.Item
                                  name={[field.name, 'params_json']}
                                  label={msg('结构化参数 JSON')}
                                  extra={msg('示例 {"port":8080}')}
                                  rules={[
                                    {
                                      validator: async (_, v) => {
                                        parseObjectJSON(v, msg('第 {{0}} 阶段参数', index + 1))
                                      },
                                    },
                                  ]}
                                >
                                  <Input.TextArea className="font-mono" rows={4} />
                                </Form.Item>
                                <Form.Item
                                  name={[field.name, 'env_json']}
                                  label={msg('环境变量 JSON')}
                                  extra={msg('示例 {"PORT":"8080"}')}
                                  rules={[
                                    {
                                      validator: async (_, v) => {
                                        parseStringMapJSON(v, msg('第 {{0}} 阶段环境变量', index + 1))
                                      },
                                    },
                                  ]}
                                >
                                  <Input.TextArea className="font-mono" rows={4} />
                                </Form.Item>
                              </div>
                              <Form.Item name={[field.name, 'custom_script']} label={msg('自定义 / 覆盖 Shell 脚本')}>
                                <Input.TextArea className="font-mono" rows={4} placeholder={msg('留空使用阶段默认脚本')} />
                              </Form.Item>
                            </div>
                          ),
                        },
                      ]}
                    />
                  ))}
                  <Button
                    type="dashed"
                    icon={<Plus size={14} />}
                    onClick={() =>
                      add({
                        id: `custom_script_${Date.now()}`,
                        name: msg('自定义脚本'),
                        kind: 'custom_script',
                        enabled: true,
                        image: '',
                        custom_script: '',
                        params_json: '{}',
                        env_json: '{}',
                        timeout_sec: 0,
                      })
                    }
                  >
                    {msg('添加自定义脚本')}
                  </Button>
                </div>
              )}
            </Form.List>
          </Section>

          <Section className="mt-3">
            <div className="grid gap-3 md:grid-cols-2">
              <Form.Item name={['deploy_spec', 'container_port']} label={msg('容器端口')}>
                <InputNumber min={1} max={65535} className="w-full" />
              </Form.Item>
              <Form.Item name={['deploy_spec', 'readiness_path']} label={msg('就绪探针路径')}>
                <Input placeholder="/healthz" />
              </Form.Item>
              <Form.Item name={['deploy_spec', 'dockerfile_mode']} label={msg('Dockerfile 模式')}>
                <Select
                  options={[
                    { value: 'auto', label: msg('自动生成') },
                    { value: 'repo', label: msg('使用仓库 Dockerfile') },
                    { value: 'inline', label: msg('内联 Dockerfile') },
                  ]}
                />
              </Form.Item>
              <Form.Item name={['deploy_spec', 'dockerfile_path']} label={msg('Dockerfile 路径')}>
                <Input className="font-mono" placeholder="Dockerfile" />
              </Form.Item>
            </div>
            <Form.Item name={['deploy_spec', 'inline_dockerfile']} label={msg('内联 Dockerfile')}>
              <Input.TextArea className="font-mono" rows={5} />
            </Form.Item>
            {projectType === 'web_spa' ? (
              <Form.Item label={msg('Nginx API 反代规则')}>
                <Form.List name={['deploy_spec', 'spa_api_proxy_rules']}>
                  {(fields, { add, remove }) => (
                    <div className="agentenv-route-editor">
                      {fields.length ? (
                        <div className="agentenv-spa-proxy-grid agentenv-model-grid-header">
                          <span>{msg('路径前缀')}</span>
                          <span>{msg('目标服务')}</span>
                          <span>{msg('目标端口')}</span>
                          <span />
                        </div>
                      ) : null}
                      {fields.map((field) => (
                        <div className="agentenv-spa-proxy-grid" key={field.key}>
                          <Form.Item name={[field.name, 'path_prefix']}>
                            <Input placeholder="/api" />
                          </Form.Item>
                          <Form.Item name={[field.name, 'target_service']}>
                            <Input placeholder="gateway" />
                          </Form.Item>
                          <Form.Item name={[field.name, 'target_port']}>
                            <InputNumber min={1} max={65535} className="w-full" />
                          </Form.Item>
                          <Button
                            type="text"
                            danger
                            aria-label={msg('删除反代规则')}
                            icon={<Trash2 size={14} />}
                            onClick={() => remove(field.name)}
                          />
                        </div>
                      ))}
                      <Button type="dashed" icon={<Plus size={14} />} onClick={() => add({ path_prefix: '/api', target_port: 8080 })}>
                        {msg('添加反代规则')}
                      </Button>
                    </div>
                  )}
                </Form.List>
              </Form.Item>
            ) : null}
          </Section>

          <Section
            className="mt-3"
            title={msg('Dockerfile / Nginx 预览')}
            extra={
              <Button size="small" icon={<FileCode2 size={13} />} loading={previewLoading} onClick={() => void refreshPreview()}>
                {msg('刷新预览')}
              </Button>
            }
          >
            <div>{current ? `${current.source} · ${current.at}` : msg('本地草稿估算 · 随输入更新')}</div>
            <CodeBlock data-testid="baseline-project-dockerfile-preview">{current?.text || localDockerfilePreview(draft)}</CodeBlock>
            {projectType === 'web_spa' ? (
              <CodeBlock className="mt-2" data-testid="baseline-project-nginx-preview">
                {nginxProxyPreview(draft)}
              </CodeBlock>
            ) : null}
          </Section>
        </Form>
      </Modal>
    </section>
  )
}
