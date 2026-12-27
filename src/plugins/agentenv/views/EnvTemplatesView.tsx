import { readinessLabel } from '../domain/toolchain'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Alert,
  AutoComplete,
  Button,
  Collapse,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Select,
  Space,
  Switch,
  Tag,
  Tooltip,
  message,
} from 'antd'
import { Copy, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { AgentEnvContext } from '../domain/context'
import {
  buildGitConfig,
  cloneEnvironmentTemplate,
  clonePreset,
  errorMessage,
  gitRepos,
  isSafeGitSubdir,
  lines,
  llmProviderRouteLabel,
} from '../domain/helpers'
import {
  normalizeToolchain,
  toolSourceAggregateStatus,
  toolSourceArchs,
  toolSourceStatusLabel,
  toolSourceStatusTone,
  toolSourceTools,
  toolSourceVersions,
  toolchainEntries,
  toolchainFromEntries,
} from '../domain/toolchain'
import type {
  DynamicMiddlewarePolicy,
  EnvironmentGitRepo,
  EnvironmentSQLScript,
  EnvironmentTemplate,
  EnvironmentVariable,
  MiddlewarePreset,
  RuntimeDefaults,
} from '../domain/types'
import { StateBlock } from '../components/StateBlock'
import { AgentEnvTable } from '../components/AgentEnvTable'
import { toneTagColor } from '@/shell/components/feedback.tsx'
import { Card } from '@/shell/components/primitives.tsx'
import { sharedReason, sharedPresetOptions, validateSQL } from '../domain/sharing'
import { providerAvailable } from '../domain/targets'
interface PresetForm extends MiddlewarePreset {
  spec_json?: string
}

interface TemplateFormValues {
  name: string
  description?: string
  runtime_image: string
  toolchain_enabled: boolean
  toolchain_tools: Array<{ tool?: string; version?: string }>
  runtime_class_name?: string
  workspace_pvc_name?: string
  runtime_resources_json?: string
  env_schema: EnvironmentVariable[]
  browser_enabled: boolean
  enable_novnc: boolean
  shm_size?: string
  middleware_presets: PresetForm[]
  dynamic_middleware_policy: DynamicMiddlewarePolicy
  git_repos: EnvironmentGitRepo[]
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

const FALLBACK_RUNTIME_IMAGE = 'docker-hub.gitee.work/gitee-test/agentenv-runtime-ubuntu:v0.1.5'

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

function emptyTemplate(defaults?: RuntimeDefaults): EnvironmentTemplate {
  return {
    id: 0,
    name: '',
    runtime_image: defaults?.runtime_image || FALLBACK_RUNTIME_IMAGE,
    ...(defaults?.toolchain ? { toolchain: normalizeToolchain(defaults.toolchain) } : {}),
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
    toolchain_enabled: template.toolchain?.enabled ?? false,
    toolchain_tools: toolchainEntries(template.toolchain).map(({ tool, version }) => ({ tool, version })),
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
    git_repos: gitRepos(template.git_config),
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
  const [newTemplate, setNewTemplate] = useState(false)
  const [formError, setFormError] = useState('')
  const [form] = Form.useForm<TemplateFormValues>()

  const templates = useQuery({
    queryKey: ['agentenv', 'env-templates', context.scope.cluster, context.scope.tenant],
    staleTime: 0,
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
  const runtimeDefaults = useQuery({
    queryKey: ['agentenv', 'runtime-defaults'],
    queryFn: async ({ signal }) => {
      if (typeof context.api.getRuntimeDefaults !== 'function') {
        return {
          runtime_image: FALLBACK_RUNTIME_IMAGE,
          builtin_image: true,
          auto_seed_env_templates: undefined,
          toolchain: { enabled: true, tools: {} },
        }
      }
      const defaults = await context.api.getRuntimeDefaults({ signal })
      return {
        builtin_image: defaults?.builtin_image,
        auto_seed_env_templates: defaults?.auto_seed_env_templates,
        runtime_image: defaults?.runtime_image || FALLBACK_RUNTIME_IMAGE,
        toolchain: normalizeToolchain(defaults?.toolchain ?? { enabled: true, tools: {} }),
      }
    },
    staleTime: 60_000,
  })
  const toolSourceToolsQuery = useQuery({
    queryKey: ['agentenv', 'tool-source-tools'],
    queryFn: async ({ signal }) => {
      if (typeof context.api.listToolSourceTools !== 'function') return { items: [], total: 0 }
      const result = await context.api.listToolSourceTools({ page: 1, page_size: 50 }, { signal })
      const items = [...result.items]
      for (let page = 2; items.length < (result.total ?? 0); page++) {
        const next = await context.api.listToolSourceTools({ page, page_size: 50 }, { signal })
        if (!next.items.length) break
        items.push(...next.items)
      }
      return { ...result, items: items.filter((t) => !t.missing && t.available !== false && t.cached !== false) }
    },
    enabled: Boolean(editorTitle),
    staleTime: 30_000,
  })
  const browser = Form.useWatch('browser_enabled', form)
  const schema = Form.useWatch('env_schema', form)
  const policy = Form.useWatch('dynamic_middleware_policy', form)
  const network = Form.useWatch('network_policy_spec', form)
  const presetDraft = Form.useWatch('middleware_presets', form)
  const autoSeed = runtimeDefaults.data?.auto_seed_env_templates
  const watchedRuntimeImage = Form.useWatch('runtime_image', form)
  const watchedToolchainTools = Form.useWatch('toolchain_tools', form) ?? []

  // A new template opened before the defaults arrive adopts the Chart's
  // configured unified Runtime image once the query resolves. Existing
  // templates keep the image they already stored.
  useEffect(() => {
    if (!editorTitle || !editingBase || !newTemplate) return
    const configured = runtimeDefaults.data?.runtime_image
    if (!configured) return
    if (watchedRuntimeImage !== configured && (!watchedRuntimeImage || watchedRuntimeImage === FALLBACK_RUNTIME_IMAGE)) {
      form.setFieldValue('runtime_image', configured)
    }
    if (!editingBase.toolchain && runtimeDefaults.data?.toolchain) {
      const currentRows = (form.getFieldValue('toolchain_tools') as unknown[] | undefined) ?? []
      if (!form.getFieldValue('toolchain_enabled') && currentRows.length === 0) {
        form.setFieldsValue({
          toolchain_enabled: runtimeDefaults.data.toolchain.enabled,
          toolchain_tools: toolchainEntries(runtimeDefaults.data.toolchain).map(({ tool, version }) => ({ tool, version })),
        })
      }
    }
  }, [editingBase, editorTitle, form, newTemplate, runtimeDefaults.data, watchedRuntimeImage])

  const { cluster, namespace } = context.scope
  const secretScope = Boolean(cluster && namespace && !context.scope.allNamespaces)
  const gitSecrets = useQuery({
    queryKey: ['agentenv', 'git-secrets', context.currentUser, cluster, namespace],
    queryFn: ({ signal }) => context.api.listGitSecretNames(cluster, namespace, { signal }),
    enabled: Boolean(editorTitle) && secretScope,
    gcTime: 0,
    retry: false,
  })
  const save = useMutation({
    mutationFn: async (values: TemplateFormValues) => {
      const base = cloneEnvironmentTemplate(editingBase ?? emptyTemplate())
      const runtimeResources = parseObject(values.runtime_resources_json, 'Runtime Resources')
      const sqlScripts = validateSQL(
        parseArray(values.sql_scripts_json, 'SQL scripts'),
        values.middleware_presets.map((item) => item.alias.trim()),
      )
      for (const preset of values.middleware_presets) {
        if (preset.mode === 'shared_attached') {
          const reason = sharedReason(
            instances.data?.items.find((i) => i.id === preset.shared_instance_id),
            context.scope,
          )
          if (reason) throw new Error(preset.alias + ' · ' + reason)
        } else if (!middlewareKits.data?.items.some((t) => t.name === preset.template_name))
          throw new Error(preset.alias + ' 的独占模板不可用，请重新选择')
      }
      const toolRows = (values.toolchain_tools ?? [])
        .map((item) => ({ tool: item.tool?.trim() || '', version: item.version?.trim() || '' }))
        .filter((item) => item.tool || item.version)
      const seenTools = new Set<string>()
      for (const row of toolRows) {
        if (!row.tool || !row.version) continue
        if (seenTools.has(row.tool)) throw new Error(`同一工具只能选择一次：${row.tool}`)
        seenTools.add(row.tool)
      }
      const toolchainEnabled = Boolean(values.toolchain_enabled)
      const hasToolchain = base.toolchain !== undefined || toolchainEnabled || toolRows.length > 0
      const presets = values.middleware_presets.map((preset) => ({
        alias: preset.alias.trim(),
        mode: preset.mode,
        template_name: preset.mode === 'dedicated' ? preset.template_name?.trim() : undefined,
        shared_instance_id: preset.mode === 'shared_attached' ? preset.shared_instance_id : undefined,
        spec_override: preset.mode === 'dedicated' ? parseObject(preset.spec_json, `中间件 ${preset.alias} 的 spec_override`) : undefined,
        reset_hook: preset.reset_hook?.trim() || undefined,
      })) as MiddlewarePreset[]
      const next: EnvironmentTemplate = {
        ...base,
        name: values.name.trim(),
        description: values.description?.trim() || undefined,
        tenant: base.tenant || context.scope.tenant || undefined,
        project: base.project || context.scope.project || undefined,
        runtime_image: values.runtime_image.trim(),
        ...(hasToolchain ? { toolchain: toolchainFromEntries(toolchainEnabled, toolRows) } : {}),
        runtime_class_name: values.runtime_class_name?.trim() || undefined,
        workspace_pvc_name: values.workspace_pvc_name?.trim() || undefined,
        runtime_resources: runtimeResources,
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
          enable_novnc: Boolean(values.browser_enabled && values.enable_novnc),
          shm_size: values.shm_size?.trim() || '1Gi',
        },
        middleware_presets: presets,
        dynamic_middleware_policy: {
          ...dynamicPolicyValues(base.dynamic_middleware_policy),
          ...values.dynamic_middleware_policy,
          allowed_templates: values.dynamic_middleware_policy.allowed_templates ?? [],
        },
        git_config: buildGitConfig(base.git_config, values.git_repos ?? []),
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
      const names = new Set(
        gitRepos(next.git_config)
          .map((r) => r.auth_secret_name)
          .filter((name): name is string => !!name),
      )
      if (names.size && !secretScope) throw new Error('请先选择目标集群和命名空间，再校验 Git Secret。')
      for (const name of names) {
        try {
          const checked = await context.api.checkGitSecret(cluster, namespace, name)
          if (checked.name !== name) throw new Error('返回的名称与选择不一致')
        } catch (error) {
          throw new Error(`无法核验 Git Secret ${cluster}/${namespace}/${name}，${errorMessage(error)}`, { cause: error })
        }
      }
      if (editingBase?.id) return context.api.updateEnvTemplate(editingBase.id, next)
      const { id: _id, created_at: _createdAt, updated_at: _updatedAt, ...payload } = next
      return context.api.createEnvTemplate(payload)
    },
    onSuccess: async () => {
      setEditorTitle('')
      setEditingBase(null)
      setNewTemplate(false)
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
    const next = template ? cloneEnvironmentTemplate(template) : emptyTemplate(runtimeDefaults.data)
    if (copy) {
      next.id = 0
      next.name = copyName(next.name, templates.data?.items ?? [])
      delete next.agent_cli_config.builtin
    }
    setEditingBase(next)
    setNewTemplate(!template)
    setFormError('')
    form.resetFields()
    form.setFieldsValue(formValues(next))
    setEditorTitle(copy ? '复制环境模板' : template ? '编辑环境模板' : '新建环境模板')
  }
  const runtimePreset = templates.data?.items.find((item) => item.name === 'builtin-agent-runtime' && item.agent_cli_config?.mesh_cli)
  const secretOptions = (gitSecrets.error ? [] : (gitSecrets.data?.names ?? [])).map((value) => ({ value }))
  const toolSourceItems = toolSourceToolsQuery.data?.items ?? []
  const availableToolNames = toolSourceTools(toolSourceItems)
  const defaultRuntimeImage = runtimeDefaults.data?.runtime_image || FALLBACK_RUNTIME_IMAGE
  const runtimeImageOptions = [
    { value: defaultRuntimeImage, label: '统一 Runtime 镜像（推荐）' },
    ...(editingBase?.runtime_image && editingBase.runtime_image !== defaultRuntimeImage
      ? [{ value: editingBase.runtime_image, label: '当前模板镜像（保留实际引用）' }]
      : []),
  ]

  return (
    <section className="grid min-w-0 grid-cols-1 gap-3" data-testid="agentenv-env-templates-view">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-ink-sub">定义 Runtime、Browser、Git、内置 shell 脚本、网络策略和中间件绑定。</span>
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
                <Tooltip title={value}>
                  <div className="flex min-w-0 items-center gap-1">
                    <span className="min-w-0 truncate" title={value}>
                      {value}
                    </span>
                    {row.agent_cli_config?.builtin ? (
                      <Tag className="shrink-0" color={toneTagColor('info')}>
                        预制
                      </Tag>
                    ) : null}
                  </div>
                </Tooltip>
              ),
            },
            {
              title: 'Runtime 镜像',
              dataIndex: 'runtime_image',
              minWidth: 160,
              render: (value: string) => (
                <Tooltip title={value}>
                  <span className="block truncate font-mono" title={value}>
                    {value}
                  </span>
                </Tooltip>
              ),
            },
            {
              title: '工具链',
              key: 'toolchain',
              minWidth: 170,
              render: (_value, row) => {
                if (!row.toolchain) {
                  return (
                    <Tooltip title="未配置">
                      <Tag>未配置</Tag>
                    </Tooltip>
                  )
                }
                const entries = toolchainEntries(row.toolchain)
                if (!row.toolchain.enabled) {
                  return (
                    <Tooltip title="已关闭">
                      <Tag>已关闭</Tag>
                    </Tooltip>
                  )
                }
                if (!entries.length) {
                  return (
                    <Tooltip title="未选择工具">
                      <Tag>未选择工具</Tag>
                    </Tooltip>
                  )
                }
                const label = entries.map(({ tool, version }) => `${tool}@${version}`).join('、')
                return (
                  <Tooltip title={label}>
                    <div className="flex min-w-0 items-center gap-1 overflow-hidden" title={label}>
                      {entries.map(({ tool, version }) => (
                        <Tag key={tool} className="m-0 shrink-0">
                          {tool}@{version}
                        </Tag>
                      ))}
                    </div>
                  </Tooltip>
                )
              },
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
                    description={
                      row.agent_cli_config?.builtin
                        ? autoSeed === undefined
                          ? '未读取到启动补齐策略，重启后可能重新创建。'
                          : autoSeed
                            ? '已启用自动补齐，服务重启将重新创建缺失的预制模板。'
                            : '自动补齐已关闭，服务重启不会补齐此模板。'
                        : undefined
                    }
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
          setNewTemplate(false)
        }}
        onOk={() => form.submit()}
      >
        {formError ? <Alert className="mb-3" type="error" showIcon title={formError} /> : null}
        {runtimeDefaults.error && (
          <Alert
            type="warning"
            title="部署默认镜像读取失败。新模板暂用内置镜像，已有模板保留原引用。"
            action={<Button onClick={() => void runtimeDefaults.refetch()}>重试</Button>}
          />
        )}
        <Form form={form} layout="vertical" onFinish={(values) => save.mutate(values)}>
          <div className="grid gap-3 md:grid-cols-2">
            <Form.Item name="name" label="模板名称" rules={[{ required: true, message: '请输入模板名称' }]}>
              <Input placeholder="例如 fullstack-node-mysql" />
            </Form.Item>
            <Form.Item
              name="runtime_image"
              label="Runtime 基础镜像"
              extra={
                watchedRuntimeImage === editingBase?.runtime_image && !newTemplate
                  ? '来源 · 已有模板或复制引用'
                  : watchedRuntimeImage === defaultRuntimeImage
                    ? runtimeDefaults.error || runtimeDefaults.data?.builtin_image || !runtimeDefaults.data
                      ? '来源 · 内置兜底镜像'
                      : '来源 · 部署默认镜像'
                    : '来源 · 手动设置或运行时预设'
              }
              rules={[{ required: true, message: '请输入 Runtime 镜像' }]}
            >
              <AutoComplete options={runtimeImageOptions} placeholder="选择统一镜像或输入自定义镜像引用" />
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
                key: 'toolchain',
                forceRender: true,
                label: '开发工具链（可选）',
                children: (
                  <>
                    <p className="mb-3 mt-0 text-xs text-ink-weak">
                      工具预选会写入模板默认值，不是全局预装；同一工具以项目 mise.toml 为准。没有预选时不强制选择开发语言。
                    </p>
                    <Form.Item name="toolchain_enabled" label="启用模板工具预选" valuePropName="checked">
                      <Switch />
                    </Form.Item>
                    {toolSourceToolsQuery.data?.readiness && toolSourceToolsQuery.data.readiness !== 'ready' && (
                      <Alert
                        className="mb-3"
                        type="warning"
                        showIcon
                        title={readinessLabel(toolSourceToolsQuery.data)}
                        action={
                          context.platformAdmin ? (
                            <a href="/control/agentenv/tool-source" target="_blank" rel="noreferrer">
                              查看开发工具源
                            </a>
                          ) : null
                        }
                      />
                    )}
                    {toolSourceToolsQuery.error ? (
                      <Alert
                        className="mb-3"
                        type="warning"
                        showIcon
                        title="工具目录读取失败"
                        description={errorMessage(toolSourceToolsQuery.error)}
                      />
                    ) : null}
                    <Form.List name="toolchain_tools">
                      {(fields, { add, remove }) => (
                        <>
                          {fields.map((field) => {
                            const current = watchedToolchainTools[field.name] ?? {}
                            const tool = current.tool
                            const version = current.version
                            const versions = toolSourceVersions(toolSourceItems, tool)
                            const versionOptions = versions.map((item) => ({ value: item, label: item }))
                            if (version && !versions.includes(version)) {
                              versionOptions.unshift({ value: version, label: `${version}（当前）` })
                            }
                            const toolOptions = [...new Set([...availableToolNames, ...(tool ? [tool] : [])])].map((item) => ({
                              value: item,
                              label: item,
                            }))
                            const archs = toolSourceArchs(toolSourceItems, tool, version)
                            const cacheStatus = toolSourceAggregateStatus(toolSourceItems, tool, version)
                            return (
                              <Card className="mb-2" tone="sunken" key={field.key}>
                                <div className="grid gap-3 md:grid-cols-2">
                                  <Form.Item
                                    name={[field.name, 'tool']}
                                    label="工具"
                                    rules={[
                                      { required: true, message: '请选择工具' },
                                      {
                                        validator: async (_rule, value: string | undefined) => {
                                          if (!value) return
                                          const rows = (form.getFieldValue('toolchain_tools') as Array<{ tool?: string }> | undefined) ?? []
                                          if (rows.filter((row) => row?.tool === value).length > 1) {
                                            throw new Error(`工具 ${value} 已选择，不能重复`)
                                          }
                                        },
                                      },
                                    ]}
                                  >
                                    <Select
                                      showSearch
                                      optionFilterProp="label"
                                      placeholder="选择工具"
                                      options={toolOptions}
                                      onChange={() => form.setFieldValue(['toolchain_tools', field.name, 'version'], undefined)}
                                    />
                                  </Form.Item>
                                  <Form.Item
                                    name={[field.name, 'version']}
                                    label="版本"
                                    rules={[{ required: true, message: '请选择版本' }]}
                                  >
                                    <Select
                                      showSearch
                                      optionFilterProp="label"
                                      placeholder={tool ? '选择版本' : '先选择工具'}
                                      disabled={!tool}
                                      options={versionOptions}
                                    />
                                  </Form.Item>
                                </div>
                                <Space size={[6, 6]} wrap>
                                  <Tag>架构 {archs.length ? archs.join(' / ') : '未知'}</Tag>
                                  <Tag color={toneTagColor(toolSourceStatusTone(cacheStatus))}>{toolSourceStatusLabel(cacheStatus)}</Tag>
                                </Space>
                                <div className="mt-2">
                                  <Button danger size="small" onClick={() => remove(field.name)}>
                                    移除工具
                                  </Button>
                                </div>
                              </Card>
                            )
                          })}
                          <Button size="small" icon={<Plus size={13} />} onClick={() => add({ tool: undefined, version: undefined })}>
                            添加工具预选
                          </Button>
                        </>
                      )}
                    </Form.List>
                  </>
                ),
              },
            ]}
          />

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
                    <Form.Item
                      name="enable_novnc"
                      label="启用 noVNC"
                      valuePropName="checked"
                      extra={!browser ? '启用浏览器后才能使用桌面' : undefined}
                    >
                      <Switch disabled={!browser} />
                    </Form.Item>
                    <Form.Item name="shm_size" label="浏览器共享内存（如 512Mi 或 1Gi）">
                      <Input disabled={!browser} placeholder="1Gi" />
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
                label: 'Git 仓库（可选）',
                children: (
                  <Form.List name="git_repos">
                    {(fields, { add, remove }) => (
                      <>
                        {fields.map((field) => (
                          <Card className="mb-2" tone="sunken" key={field.key}>
                            <div className="grid gap-3 md:grid-cols-2">
                              <Form.Item
                                name={[field.name, 'repo_url']}
                                label="Git 仓库地址"
                                rules={[{ required: true, whitespace: true, message: '请输入 Git 仓库地址' }]}
                              >
                                <Input placeholder="https://..." />
                              </Form.Item>
                              <Form.Item name={[field.name, 'branch']} label="分支">
                                <Input placeholder="main" />
                              </Form.Item>
                              <Form.Item name={[field.name, 'commit']} label="Commit">
                                <Input placeholder="可选" />
                              </Form.Item>
                              <Form.Item
                                name={[field.name, 'subdir']}
                                label="子目录"
                                rules={[
                                  {
                                    validator: async (_rule, value: string | undefined) => {
                                      const current = value?.trim() ?? ''
                                      const rows = (form.getFieldValue('git_repos') as EnvironmentGitRepo[] | undefined) ?? []
                                      const multiple = rows.length > 1
                                      if (multiple && !current) {
                                        throw new Error('配置多个 Git 仓库时，每个仓库必须填写唯一的子目录')
                                      }
                                      if (current && !isSafeGitSubdir(current)) {
                                        throw new Error(`Git 仓库子目录不合法：${current}`)
                                      }
                                      if (multiple && current && rows.filter((row) => (row?.subdir?.trim() ?? '') === current).length > 1) {
                                        throw new Error(`Git 仓库子目录重复：${current}`)
                                      }
                                    },
                                  },
                                ]}
                              >
                                <Input placeholder="多仓库必填，例如 frontend" />
                              </Form.Item>
                              <Form.Item
                                name={[field.name, 'auth_secret_name']}
                                label="Git 凭据 Secret"
                                extra={
                                  <>
                                    {secretScope
                                      ? `当前目标为 ${cluster}/${namespace}。仅显示当前用户可访问的 Kubernetes Secret 名称，保存及启动时再次按名称校验。无需填写项目库凭据 ID。`
                                      : '请先选择目标集群和命名空间。'}
                                    {gitSecrets.isFetching && ' 正在加载名称…'}
                                    {gitSecrets.error && (
                                      <span> 名称列表不可用，可手动输入有读取权限的名称。{errorMessage(gitSecrets.error)}</span>
                                    )}
                                    {secretScope && (
                                      <Button type="link" size="small" onClick={() => void gitSecrets.refetch()}>
                                        刷新候选
                                      </Button>
                                    )}
                                  </>
                                }
                              >
                                <AutoComplete disabled={!secretScope} options={secretOptions} placeholder="可选 Secret 名称" allowClear />
                              </Form.Item>
                            </div>
                            <Button danger size="small" onClick={() => remove(field.name)}>
                              移除仓库
                            </Button>
                          </Card>
                        ))}
                        <Button size="small" icon={<Plus size={13} />} onClick={() => add({ repo_url: '', branch: 'main' })}>
                          添加 Git 仓库
                        </Button>
                      </>
                    )}
                  </Form.List>
                ),
              },
            ]}
          />

          <Collapse
            size="small"
            className="mb-3"
            items={[
              {
                key: 'shell',
                forceRender: true,
                label: '内置 shell 脚本（可选）',
                children: (
                  <>
                    <Alert
                      className="mb-3"
                      type="info"
                      title="初始化顺序为等待 TCP、执行 SQL、运行启动脚本。单次执行上限 300 秒。"
                      description={`SQL 仅适用于已绑定的 MySQL 或 PostgreSQL，别名 ${presetDraft?.map((p) => p.alias).join('、') || '暂无'}。重置时需单独确认模板 Reset 脚本和每个绑定钩子。共享钩子可能影响其他环境。`}
                    />
                    <Form.Item name="wait_tcp_targets" label="等待 TCP 目标">
                      <Input.TextArea rows={2} placeholder={'每行一个 host:port'} />
                    </Form.Item>
                    <Form.Item name="sql_scripts_json" label="SQL Seed 脚本（JSON 数组）">
                      <Input.TextArea rows={3} placeholder='[{"alias":"main","script":"SELECT 1"}]' />
                    </Form.Item>
                    <div className="grid gap-3 md:grid-cols-2">
                      <Form.Item name="bootstrap_script" label="内置 shell 脚本">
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

          <Collapse
            size="small"
            className="mb-3"
            items={[
              {
                key: 'env',
                forceRender: true,
                label: '实例环境变量（可选）',
                children: (
                  <>
                    {runtimePreset && !editingBase?.id && (
                      <>
                        <div>
                          套用后镜像将改为 {runtimePreset.runtime_image}，新增变量{' '}
                          {(runtimePreset.env_schema ?? [])
                            .filter((i) => (i.group === 'multica' || i.group === 'mesh') && !schema?.some((v) => v.key === i.key))
                            .map((i) => i.key)
                            .join('、') || '无'}
                          。已有脚本保留。
                        </div>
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
                      </>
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
                                    onChange={(value) => {
                                      if (value === 'secret') {
                                        form.setFieldValue(['env_schema', field.name, 'default'], undefined)
                                        void message.info('密钥不能保存为模板默认值，已清除该字段')
                                      }
                                    }}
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
                                  <Input disabled={schema?.[field.name]?.type === 'secret'} placeholder="密钥类型不能设置默认值" />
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
                  </>
                ),
              },
            ]}
          />

          <Collapse
            size="small"
            className="mb-3"
            items={[
              {
                key: 'middleware_presets',
                forceRender: true,
                label: '中间件预设（可选）',
                children: (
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
                                    <Form.Item
                                      name={[field.name, 'shared_instance_id']}
                                      label="共享实例"
                                      rules={[{ required: true, message: '请选择可用共享实例' }]}
                                    >
                                      <Select options={sharedPresetOptions(instances.data?.items ?? [], context.scope)} />
                                    </Form.Item>
                                  ) : (
                                    <Form.Item
                                      name={[field.name, 'template_name']}
                                      label="模板名称"
                                      rules={[{ required: true, message: '请选择模板' }]}
                                    >
                                      <Select
                                        showSearch
                                        loading={middlewareKits.isLoading}
                                        options={middlewareKits.data?.items.map((item) => ({ value: item.name }))}
                                      />
                                    </Form.Item>
                                  )
                                }
                              </Form.Item>
                              <Form.Item name={[field.name, 'reset_hook']} label="Reset Hook">
                                <Input placeholder="可选" />
                              </Form.Item>
                            </div>
                            {presetDraft?.[field.name]?.mode !== 'shared_attached' && (
                              <Form.Item name={[field.name, 'spec_json']} label="Spec Override（JSON 对象）">
                                <Input.TextArea rows={2} placeholder='{"node_port":0}' />
                              </Form.Item>
                            )}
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
                ),
              },
            ]}
          />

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
                    {policy && (
                      <Alert
                        className="md:col-span-2"
                        type={policy.enabled && !policy.allowed_templates?.length ? 'warning' : 'info'}
                        title={
                          policy.enabled
                            ? `允许授权用户${policy.allow_pod_self_mutate ? '和 Pod 内 Agent' : ''}创建 · ${policy.allow_shared_attach ? '允许共享挂载' : '禁止共享挂载'}`
                            : '禁止动态变更'
                        }
                        description={`可用模板 ${policy.allowed_templates?.join('、') || '全部'} · ${policy.max_instances} 实例 / ${policy.max_cpu_millicores}m CPU / ${policy.max_memory_mb} MiB`}
                        action={
                          <Button
                            onClick={() =>
                              form.setFieldValue('dynamic_middleware_policy', dynamicPolicyValues(editingBase?.dynamic_middleware_policy))
                            }
                          >
                            恢复原策略
                          </Button>
                        }
                      />
                    )}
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
                            disabled: !providerAvailable(item, context.scope.tenant),
                            label: `${item.name} (${llmProviderRouteLabel(item)})${providerAvailable(item, context.scope.tenant) ? '' : ' · 已停用或跨租户'}`,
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
                    {network && (
                      <Alert
                        type="info"
                        className="mb-3"
                        title={network.mode === 'strict_no_egress' ? '禁止出站' : '标准网络策略'}
                        description={`允许出站 ${network.allowed_egress_cidrs_text || '未追加'} · 禁止 ${network.denied_cidrs_text || '未追加'} · 允许空间 ${network.allowed_namespaces_text || '未追加'}`}
                      />
                    )}
                    <Form.Item
                      name="runtime_resources_json"
                      label="Runtime Resources（JSON 对象）"
                      extra="完整替换旧资源配置，删除的键不会保留。"
                    >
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
