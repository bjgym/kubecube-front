import { msg, useMessage } from '@/shell/i18n/messages'
import { readinessLabel } from '../domain/toolchain'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Alert,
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
  Tabs,
  Tag,
  Tooltip,
  Typography,
  message,
} from 'antd'
import { Copy, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { parseQuantity } from '@/domain/kube-quantity'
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
  resolveRuntimeImagePresetList,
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
  IDEProfile,
  MiddlewarePreset,
  RuntimeDefaults,
  WorkspaceLayout,
} from '../domain/types'
import { StateBlock } from '../components/StateBlock'
import { AgentEnvTable } from '../components/AgentEnvTable'
import { GitCredentialSelect } from '../components/GitCredentialSelect'
import { RuntimeImageSelect } from '../components/RuntimeImageSelect'
import { RuntimeImagesView } from '../components/RuntimeImagesView'
import { toneTagColor } from '@/shell/components/feedback.tsx'
import { Card, Panel, PanelBody, Section } from '@/shell/components/primitives.tsx'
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
  workspace_layout: WorkspaceLayout
  workspace_pvc_name?: string
  workspace_storage_size?: string
  workspace_storage_class?: string
  ide_profile?: IDEProfile
  ide_idle_minutes?: number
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

const FALLBACK_RUNTIME_IMAGE = 'docker-hub.gitee.work/gitee-test/agentenv-runtime-ubuntu:v0.1.7'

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
    workspace_layout: template.workspace_pvc_name ? 'external_root' : template.workspace_pvc_enabled === false ? 'ephemeral' : 'managed_v1',
    workspace_pvc_name: template.workspace_pvc_name ?? '',
    workspace_storage_size: template.workspace_storage_size,
    workspace_storage_class: template.workspace_storage_class,
    ide_profile: template.ide_spec?.default_profile,
    ide_idle_minutes: template.ide_spec?.idle_timeout_minutes,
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
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(msg('{{0}} 必须是 JSON 对象', label))
  return parsed as Record<string, unknown>
}

function parseArray(value: string | undefined, label: string): EnvironmentSQLScript[] {
  if (!value?.trim()) return []
  const parsed = JSON.parse(value) as unknown
  if (!Array.isArray(parsed)) throw new Error(msg('{{0}} 必须是 JSON 数组', label))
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

export function EnvTemplatesView({ context, initialTab }: { context: AgentEnvContext; initialTab?: 'templates' | 'images' }) {
  const msg = useMessage()

  const queryClient = useQueryClient()
  const initialTabValue = (): 'templates' | 'images' => {
    if (initialTab === 'templates' || initialTab === 'images') return initialTab
    if (typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('tab') === 'images') return 'images'
    return 'templates'
  }
  const [tab, setTab] = useState<'templates' | 'images'>(initialTabValue)
  const [editorTitle, setEditorTitle] = useState('')
  const [editingBase, setEditingBase] = useState<EnvironmentTemplate | null>(null)
  const [newTemplate, setNewTemplate] = useState(false)
  const [formError, setFormError] = useState('')
  const [form] = Form.useForm<TemplateFormValues>()
  const [pendingTemplate, setPendingTemplate] = useState<number | null>(null)
  const editorBaseline = useRef('')
  const closeEditor = () => {
    setEditorTitle('')
    setEditingBase(null)
    setNewTemplate(false)
    setFormError('')
    editorBaseline.current = ''
  }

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
  const assistantSettings = useQuery({
    queryKey: ['agentenv', 'settings'],
    queryFn: ({ signal }) =>
      typeof context.api.listSettings === 'function' ? context.api.listSettings({ signal }) : Promise.resolve({ items: [], total: 0 }),
    enabled: Boolean(context.platformAdmin),
  })
  const middlewareKits = useQuery({
    queryKey: ['agentenv', 'middleware-templates', context.scope.cluster],
    queryFn: ({ signal }) => context.api.listMiddlewareTemplates({ signal }),
    enabled: Boolean(editorTitle),
  })
  const integrationCredentials = useQuery({
    queryKey: ['agentenv', 'integration-credentials', context.scope.tenant],
    queryFn: async ({ signal }) => {
      if (typeof context.api.listIntegrationCredentials !== 'function') return { items: [], total: 0 }
      return context.api.listIntegrationCredentials({ signal }, context.scope.tenant)
    },
    enabled: Boolean(editorTitle) && Boolean(context.platformAdmin || context.scope.tenant),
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
        presets: defaults?.presets,
        toolchain: normalizeToolchain(defaults?.toolchain ?? { enabled: true, tools: {} }),
      }
    },
    staleTime: 60_000,
  })
  const runtimeImages = useQuery({
    queryKey: ['agentenv', 'runtime-images', context.scope.tenant],
    queryFn: async ({ signal }) => {
      if (typeof context.api.listRuntimeImages !== 'function') return { items: [], total: 0 }
      return context.api.listRuntimeImages({ tenant: context.scope.tenant || undefined, include_disabled: true }, { signal })
    },
    staleTime: 30_000,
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
  const layout = Form.useWatch('workspace_layout', form)
  const schema = Form.useWatch('env_schema', form)
  const policy = Form.useWatch('dynamic_middleware_policy', form)
  const network = Form.useWatch('network_policy_spec', form)
  const presetDraft = Form.useWatch('middleware_presets', form)
  const autoSeed = runtimeDefaults.data?.auto_seed_env_templates
  const watchedRuntimeImage = Form.useWatch('runtime_image', form)
  const watchedToolchainTools = Form.useWatch('toolchain_tools', form) ?? []
  const assistantSetting = assistantSettings.data?.items.find(
    (entry) => entry.category === 'assistant' && entry.key === 'runtime_template_id',
  )
  const currentTemplateID = Number(assistantSetting?.value) > 0 ? Number(assistantSetting?.value) : 0
  const globalTemplates = (templates.data?.items ?? []).filter((item) => !item.tenant && !item.project)
  const selectedTemplate = pendingTemplate ?? currentTemplateID
  const currentTemplateName = globalTemplates.find((item) => item.id === currentTemplateID)?.name
  const templateOptions = globalTemplates.map((item) => ({ value: item.id, label: `${item.name} (#${item.id})` }))
  const saveAssistantTemplate = useMutation({
    mutationFn: (templateID: number) => context.api.updateSettings('assistant', { runtime_template_id: templateID }),
    onSuccess: async () => {
      setPendingTemplate(null)
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'settings'] })
      void message.success(msg('小助手基础环境模板已保存'))
    },
  })
  const templateError = assistantSettings.error || templates.error || saveAssistantTemplate.error

  // A new template opened before the defaults arrive adopts the Chart's
  // configured unified Runtime image once the query resolves. Existing
  // templates keep the image they already stored.
  useEffect(() => {
    if (!editorTitle || !editingBase || !newTemplate) return
    const configured = runtimeDefaults.data?.runtime_image
    if (!configured) return
    const wasClean = JSON.stringify(form.getFieldsValue(true)) === editorBaseline.current
    let changed = false
    if (watchedRuntimeImage !== configured && (!watchedRuntimeImage || watchedRuntimeImage === FALLBACK_RUNTIME_IMAGE)) {
      form.setFieldValue('runtime_image', configured)
      changed = true
    }
    if (!editingBase.toolchain && runtimeDefaults.data?.toolchain) {
      const currentRows = (form.getFieldValue('toolchain_tools') as unknown[] | undefined) ?? []
      if (!form.getFieldValue('toolchain_enabled') && currentRows.length === 0) {
        form.setFieldsValue({
          toolchain_enabled: runtimeDefaults.data.toolchain.enabled,
          toolchain_tools: toolchainEntries(runtimeDefaults.data.toolchain).map(({ tool, version }) => ({ tool, version })),
        })
        changed = true
      }
    }
    if (changed && wasClean) editorBaseline.current = JSON.stringify(form.getFieldsValue(true))
  }, [editingBase, editorTitle, form, newTemplate, runtimeDefaults.data, watchedRuntimeImage])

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
          throw new Error(msg('{{0}} 的独占模板不可用，请重新选择', preset.alias))
      }
      const toolRows = (values.toolchain_tools ?? [])
        .map((item) => ({ tool: item.tool?.trim() || '', version: item.version?.trim() || '' }))
        .filter((item) => item.tool || item.version)
      const seenTools = new Set<string>()
      for (const row of toolRows) {
        if (!row.tool || !row.version) continue
        if (seenTools.has(row.tool)) throw new Error(msg('同一工具只能选择一次：{{0}}', row.tool))
        seenTools.add(row.tool)
      }
      const toolchainEnabled = Boolean(values.toolchain_enabled)
      const hasToolchain = base.toolchain !== undefined || toolchainEnabled || toolRows.length > 0
      const presets = values.middleware_presets.map((preset) => ({
        alias: preset.alias.trim(),
        mode: preset.mode,
        template_name: preset.mode === 'dedicated' ? preset.template_name?.trim() : undefined,
        shared_instance_id: preset.mode === 'shared_attached' ? preset.shared_instance_id : undefined,
        spec_override:
          preset.mode === 'dedicated' ? parseObject(preset.spec_json, msg('中间件 {{0}} 的 spec_override', preset.alias)) : undefined,
        reset_hook: preset.reset_hook?.trim() || undefined,
      })) as MiddlewarePreset[]
      const managed = values.workspace_layout === 'managed_v1'
      const storedRows = ((form.getFieldsValue(true) as Partial<TemplateFormValues> | undefined)?.git_repos ?? []) as EnvironmentGitRepo[]
      const repoRows = (values.git_repos ?? []).map((row, index) => {
        if (row.auth_credential_id || row.auth_secret_name?.trim()) return row
        const legacySecret = storedRows[index]?.auth_secret_name?.trim()
        return legacySecret ? { ...row, auth_secret_name: legacySecret } : row
      })
      const next: EnvironmentTemplate = {
        ...base,
        name: values.name.trim(),
        description: values.description?.trim() || undefined,
        tenant: base.tenant || context.scope.tenant || undefined,
        project: base.project || context.scope.project || undefined,
        runtime_image: values.runtime_image.trim(),
        ...(hasToolchain ? { toolchain: toolchainFromEntries(toolchainEnabled, toolRows) } : {}),
        runtime_class_name: values.runtime_class_name?.trim() || undefined,
        workspace_pvc_name: values.workspace_layout === 'external_root' ? values.workspace_pvc_name?.trim() : undefined,
        workspace_pvc_enabled: managed,
        workspace_storage_size: managed ? values.workspace_storage_size?.trim() || undefined : undefined,
        workspace_storage_class: managed ? values.workspace_storage_class?.trim() || undefined : undefined,
        ide_spec:
          managed && (base.ide_spec || values.ide_profile || values.ide_idle_minutes)
            ? { ...base.ide_spec, default_profile: values.ide_profile, idle_timeout_minutes: values.ide_idle_minutes || undefined }
            : undefined,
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
        git_config: buildGitConfig(base.git_config, repoRows),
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
      closeEditor()
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['agentenv', 'env-templates'] }),
        queryClient.invalidateQueries({ queryKey: ['agentenv', 'runtime-images'] }),
      ])
      void message.success(msg('环境模板已保存'))
    },
    onError: (error) => setFormError(errorMessage(error)),
  })
  const remove = useMutation({
    mutationFn: (id: number) => context.api.deleteEnvTemplate(id),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['agentenv', 'env-templates'] }),
        queryClient.invalidateQueries({ queryKey: ['agentenv', 'runtime-images'] }),
      ])
      void message.success(msg('环境模板已删除'))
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
    editorBaseline.current = JSON.stringify(form.getFieldsValue(true))
    setEditorTitle(copy ? msg('复制环境模板') : template ? msg('编辑环境模板') : msg('新建环境模板'))
  }
  const runtimePreset = templates.data?.items.find((item) => item.name === 'builtin-agent-runtime' && item.agent_cli_config?.mesh_cli)
  const toolSourceItems = toolSourceToolsQuery.data?.items ?? []
  const availableToolNames = toolSourceTools(toolSourceItems)
  const runtimePresetList = resolveRuntimeImagePresetList(runtimeDefaults.data)
  const runtimeCatalog = runtimeImages.data?.items ?? []
  const isEditorDirty = () => {
    if (!editorTitle) return false
    return JSON.stringify(form.getFieldsValue(true)) !== editorBaseline.current
  }
  const handleManageImages = () => {
    if (!editorTitle) {
      setTab('images')
      return
    }
    if (!isEditorDirty()) {
      closeEditor()
      setTab('images')
      return
    }
    Modal.confirm({
      title: msg('切换到镜像目录？'),
      content: (
        <div className="grid gap-2">
          <span>{msg('当前模板有未保存的修改。切换后这些修改会丢失。')}</span>
          <a href="/control/agentenv/templates?tab=images" target="_blank" rel="noreferrer">
            {msg('在新标签页打开镜像目录')}
          </a>
        </div>
      ),
      okText: msg('放弃修改并切换'),
      cancelText: msg('取消'),
      onOk: () => {
        closeEditor()
        setTab('images')
      },
    })
  }

  return (
    <section className="grid min-w-0 grid-cols-1 gap-3" data-testid="agentenv-env-templates-view">
      <Tabs
        activeKey={tab}
        onChange={(key) => setTab(key as 'templates' | 'images')}
        items={[
          {
            key: 'templates',
            label: msg('模板列表'),
            children: (
              <div className="grid min-w-0 grid-cols-1 gap-3">
                {context.platformAdmin ? (
                  <Panel data-testid="agentenv-assistant-template-panel">
                    <PanelBody>
                      <Section title={msg('全平台小助手基础环境模板')}>
                        {templateError ? <Alert type="error" showIcon title={errorMessage(templateError)} /> : null}
                        <div className="flex flex-wrap items-center gap-2">
                          <Select
                            aria-label={msg('小助手环境模板')}
                            className="w-96 min-w-0 max-w-full"
                            placeholder={msg('未设置')}
                            loading={templates.isLoading || assistantSettings.isLoading}
                            value={selectedTemplate || undefined}
                            options={templateOptions}
                            onChange={(value?: number) => setPendingTemplate(value ?? 0)}
                          />
                          <Button
                            type="primary"
                            size="small"
                            loading={saveAssistantTemplate.isPending}
                            disabled={
                              !selectedTemplate ||
                              !globalTemplates.some((t) => t.id === selectedTemplate) ||
                              assistantSettings.isLoading ||
                              saveAssistantTemplate.isPending
                            }
                            onClick={() => saveAssistantTemplate.mutate(selectedTemplate)}
                          >
                            {msg('应用')}
                          </Button>
                          <Button
                            size="small"
                            loading={saveAssistantTemplate.isPending}
                            disabled={assistantSettings.isLoading || saveAssistantTemplate.isPending || currentTemplateID === 0}
                            onClick={() => saveAssistantTemplate.mutate(0)}
                          >
                            {msg('清除')}
                          </Button>
                          <Typography.Text type="secondary">
                            {currentTemplateID
                              ? msg('当前模板 {{0}}', currentTemplateName || `#${currentTemplateID}`)
                              : msg('未选择模板，小助手不可用。')}
                          </Typography.Text>
                        </div>
                        <Typography.Text type="secondary" className="mt-2 block">
                          {msg('请选择内置 Node.js 和 DSH 的全局模板。切换或清除会中断正在进行的对话。')}
                        </Typography.Text>
                      </Section>
                    </PanelBody>
                  </Panel>
                ) : null}
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-ink-sub">{msg('定义 Runtime、Browser、Git、内置 shell 脚本、网络策略和中间件绑定。')}</span>
                  <Button
                    className="ml-auto"
                    icon={<RefreshCw size={14} />}
                    loading={templates.isFetching}
                    onClick={() => void templates.refetch()}
                  >
                    {msg('刷新')}
                  </Button>
                  <Button type="primary" icon={<Plus size={14} />} onClick={() => openEditor()}>
                    {msg('新建环境模板')}
                  </Button>
                </div>
                {templates.error ? (
                  <Alert type="error" showIcon title={msg('模板列表加载失败')} description={errorMessage(templates.error)} />
                ) : null}
                <StateBlock
                  loading={templates.isLoading}
                  empty={!templates.isLoading && !templates.error && (templates.data?.items.length ?? 0) === 0}
                  emptyText={msg('暂无环境模板')}
                >
                  <AgentEnvTable<EnvironmentTemplate>
                    rowKey="id"
                    size="small"
                    dataSource={templates.data?.items ?? []}
                    pagination={{ pageSize: 20, hideOnSinglePage: true }}
                    scroll={{ x: 920 }}
                    columns={[
                      {
                        title: msg('模板名称'),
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
                                  {msg('预制')}
                                </Tag>
                              ) : null}
                            </div>
                          </Tooltip>
                        ),
                      },
                      {
                        title: msg('Runtime 镜像'),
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
                        title: msg('工具链'),
                        key: 'toolchain',
                        minWidth: 170,
                        render: (_value, row) => {
                          if (!row.toolchain) {
                            return (
                              <Tooltip title={msg('未配置')}>
                                <Tag>{msg('未配置')}</Tag>
                              </Tooltip>
                            )
                          }
                          const entries = toolchainEntries(row.toolchain)
                          if (!row.toolchain.enabled) {
                            return (
                              <Tooltip title={msg('已关闭')}>
                                <Tag>{msg('已关闭')}</Tag>
                              </Tooltip>
                            )
                          }
                          if (!entries.length) {
                            return (
                              <Tooltip title={msg('未选择工具')}>
                                <Tag>{msg('未选择工具')}</Tag>
                              </Tooltip>
                            )
                          }
                          const label = entries.map(({ tool, version }) => `${tool}@${version}`).join(msg('、'))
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
                        render: (value: boolean) => <Tag color={value ? 'success' : 'default'}>{value ? msg('开启') : msg('关闭')}</Tag>,
                      },
                      {
                        title: msg('网络策略'),
                        key: 'network',
                        width: 100,
                        render: (_value, row) => (
                          <Tag>{(row.network_policy_spec?.mode || 'standard') === 'strict_no_egress' ? msg('禁止出站') : msg('标准')}</Tag>
                        ),
                      },
                      {
                        title: msg('中间件'),
                        key: 'presets',
                        width: 75,
                        render: (_value, row) => msg('{{0}} 项', (row.middleware_presets ?? []).length),
                      },
                      {
                        title: msg('默认 TTL'),
                        dataIndex: 'default_ttl_minutes',
                        width: 90,
                        render: (value: number) => msg('{{0}} 分', value),
                      },
                      {
                        title: msg('操作'),
                        key: 'actions',
                        width: 210,
                        fixed: 'right',
                        onHeaderCell: () => ({ style: { background: 'var(--color-surface)' } }),
                        render: (_value, row) => (
                          <Space size={0}>
                            <Button type="link" size="small" icon={<Pencil size={13} />} onClick={() => openEditor(row)}>
                              {msg('编辑')}
                            </Button>
                            <Button type="link" size="small" icon={<Copy size={13} />} onClick={() => openEditor(row, true)}>
                              {msg('复制')}
                            </Button>
                            <Popconfirm
                              title={msg('删除模板 {{0}}？', row.name)}
                              description={
                                row.agent_cli_config?.builtin
                                  ? autoSeed === undefined
                                    ? msg('未读取到启动补齐策略，重启后可能重新创建。')
                                    : autoSeed
                                      ? msg('已启用自动补齐，服务重启将重新创建缺失的预制模板。')
                                      : msg('自动补齐已关闭，服务重启不会补齐此模板。')
                                  : undefined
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
              </div>
            ),
          },
          {
            key: 'images',
            label: msg('镜像目录'),
            children: <RuntimeImagesView context={context} />,
          },
        ]}
      />

      <Modal
        open={Boolean(editorTitle)}
        title={editorTitle}
        width="min(900px, 96vw)"
        styles={{ body: { maxHeight: 'calc(100vh - 190px)', overflowY: 'auto' } }}
        destroyOnHidden
        okText={msg('保存模板')}
        cancelText={msg('取消')}
        confirmLoading={save.isPending}
        onCancel={closeEditor}
        onOk={() => form.submit()}
      >
        {formError ? <Alert className="mb-3" type="error" showIcon title={formError} /> : null}
        {runtimeDefaults.error && (
          <Alert
            type="warning"
            title={msg('部署默认镜像读取失败。新模板暂用内置镜像，已有模板保留原引用。')}
            action={<Button onClick={() => void runtimeDefaults.refetch()}>{msg('重试')}</Button>}
          />
        )}
        <Form form={form} layout="vertical" onFinish={(values) => save.mutate(values)}>
          <div className="grid gap-3 md:grid-cols-2">
            <Form.Item name="name" label={msg('模板名称')} rules={[{ required: true, message: msg('请输入模板名称') }]}>
              <Input placeholder={msg('例如 fullstack-node-mysql')} />
            </Form.Item>
            <Form.Item
              name="runtime_image"
              label={msg('Runtime 基础镜像')}
              rules={[{ required: true, whitespace: true, message: msg('请输入 Runtime 镜像') }]}
            >
              <RuntimeImageSelect
                presets={runtimePresetList}
                catalog={runtimeCatalog}
                refreshing={runtimeDefaults.isFetching || runtimeImages.isFetching}
                onRefresh={() => {
                  void runtimeDefaults.refetch()
                  void runtimeImages.refetch()
                }}
                onManageImages={handleManageImages}
              />
            </Form.Item>
            <Form.Item name="description" label={msg('描述')}>
              <Input placeholder={msg('模板用途与适用场景')} />
            </Form.Item>
            <Form.Item name="default_ttl_minutes" label={msg('默认 TTL（分钟）')}>
              <InputNumber min={15} max={10080} className="w-full" />
            </Form.Item>
            <Form.Item name="runtime_class_name" label="RuntimeClass">
              <Input placeholder={msg('可选')} />
            </Form.Item>
            <Form.Item name="workspace_layout" label={msg('工作区存储')}>
              <Select
                options={[
                  { value: 'managed_v1', label: msg('托管 PVC') },
                  { value: 'external_root', label: msg('外部静态 PVC') },
                  { value: 'ephemeral', label: msg('临时卷') },
                ]}
              />
            </Form.Item>
            {layout === 'external_root' && (
              <Form.Item
                name="workspace_pvc_name"
                label={msg('外部 PVC 名称')}
                rules={[{ required: true, whitespace: true, message: msg('请输入外部 PVC 名称') }]}
              >
                <Input maxLength={128} />
              </Form.Item>
            )}
            {layout === 'managed_v1' ? (
              <>
                <Form.Item
                  name="workspace_storage_size"
                  label={msg('工作区容量')}
                  rules={[
                    {
                      validator: async (_, value?: string) => {
                        if (value?.trim() && (parseQuantity(value)?.value ?? 0) <= 0) throw new Error(msg('请输入有效容量，例如 10Gi'))
                      },
                    },
                  ]}
                >
                  <Input maxLength={32} placeholder={msg('留空使用平台默认容量，例如 10Gi')} />
                </Form.Item>
                <Form.Item name="workspace_storage_class" label={msg('存储类')}>
                  <Input maxLength={128} placeholder={msg('留空使用平台默认存储类')} />
                </Form.Item>
                <Form.Item name="ide_profile" label={msg('默认 IDE 规格')}>
                  <Select
                    allowClear
                    placeholder={msg('跟随平台')}
                    options={[
                      { value: 'light', label: msg('轻量') },
                      { value: 'standard', label: msg('标准') },
                      { value: 'enhanced', label: msg('增强') },
                    ]}
                  />
                </Form.Item>
                <Form.Item name="ide_idle_minutes" label={msg('空闲回收时间（分钟）')}>
                  <InputNumber min={1} precision={0} className="w-full" placeholder={msg('跟随平台')} />
                </Form.Item>
              </>
            ) : (
              layout && <p className="text-xs text-ink-weak">{msg('仅托管 PVC 支持云端 IDE。')}</p>
            )}
          </div>

          <Collapse
            size="small"
            className="mb-3"
            items={[
              {
                key: 'model',
                forceRender: true,
                label: msg('模型配置（可选）'),
                children: (
                  <div className="grid gap-3 md:grid-cols-2">
                    <Form.Item name="llm_provider_id" label={msg('绑定 LLM Provider')}>
                      <Select
                        allowClear
                        options={(providers.data?.items ?? []).map((item) => ({
                          value: item.id,
                          disabled: !providerAvailable(item, context.scope.tenant),
                          label: `${item.name} (${llmProviderRouteLabel(item)})${providerAvailable(item, context.scope.tenant) ? '' : ' ' + msg('· 已停用或跨租户')}`,
                        }))}
                      />
                    </Form.Item>
                    <Form.Item name="allow_secret_override" label={msg('允许用户自带模型密钥')} valuePropName="checked">
                      <Switch />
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
                key: 'toolchain',
                forceRender: true,
                label: msg('开发工具链（可选）'),
                children: (
                  <>
                    <p className="mb-3 mt-0 text-xs text-ink-weak">
                      {msg('工具预选会写入模板默认值，不是全局预装；同一工具以项目 mise.toml 为准。没有预选时不强制选择开发语言。')}
                    </p>
                    <Form.Item name="toolchain_enabled" label={msg('启用模板工具预选')} valuePropName="checked">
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
                              {msg('查看开发工具源')}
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
                        title={msg('工具目录读取失败')}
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
                              versionOptions.unshift({ value: version, label: msg('{{0}}（当前）', version) })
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
                                    label={msg('工具')}
                                    rules={[
                                      { required: true, message: msg('请选择工具') },
                                      {
                                        validator: async (_rule, value: string | undefined) => {
                                          if (!value) return
                                          const rows = (form.getFieldValue('toolchain_tools') as Array<{ tool?: string }> | undefined) ?? []
                                          if (rows.filter((row) => row?.tool === value).length > 1) {
                                            throw new Error(msg('工具 {{0}} 已选择，不能重复', value))
                                          }
                                        },
                                      },
                                    ]}
                                  >
                                    <Select
                                      showSearch
                                      optionFilterProp="label"
                                      placeholder={msg('选择工具')}
                                      options={toolOptions}
                                      onChange={() => form.setFieldValue(['toolchain_tools', field.name, 'version'], undefined)}
                                    />
                                  </Form.Item>
                                  <Form.Item
                                    name={[field.name, 'version']}
                                    label={msg('版本')}
                                    rules={[{ required: true, message: msg('请选择版本') }]}
                                  >
                                    <Select
                                      showSearch
                                      optionFilterProp="label"
                                      placeholder={tool ? msg('选择版本') : msg('先选择工具')}
                                      disabled={!tool}
                                      options={versionOptions}
                                    />
                                  </Form.Item>
                                </div>
                                <Space size={[6, 6]} wrap>
                                  <Tag>
                                    {msg('架构')} {archs.length ? archs.join(' / ') : msg('未知')}
                                  </Tag>
                                  <Tag color={toneTagColor(toolSourceStatusTone(cacheStatus))}>{toolSourceStatusLabel(cacheStatus)}</Tag>
                                </Space>
                                <div className="mt-2">
                                  <Button danger size="small" onClick={() => remove(field.name)}>
                                    {msg('移除工具')}
                                  </Button>
                                </div>
                              </Card>
                            )
                          })}
                          <Button size="small" icon={<Plus size={13} />} onClick={() => add({ tool: undefined, version: undefined })}>
                            {msg('添加工具预选')}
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
                label: msg('Browser Sidecar（可选）'),
                children: (
                  <div className="grid gap-3 md:grid-cols-2">
                    <Form.Item name="browser_enabled" label={msg('启用 Browser')} valuePropName="checked">
                      <Switch />
                    </Form.Item>
                    <Form.Item
                      name="enable_novnc"
                      label={msg('启用 noVNC')}
                      valuePropName="checked"
                      extra={!browser ? msg('启用浏览器后才能使用桌面') : undefined}
                    >
                      <Switch disabled={!browser} />
                    </Form.Item>
                    <Form.Item name="shm_size" label={msg('浏览器共享内存（如 512Mi 或 1Gi）')}>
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
                label: msg('Git 仓库（可选）'),
                children: (
                  <Form.List name="git_repos">
                    {(fields, { add, remove }) => (
                      <>
                        {fields.map((field) => (
                          <Card className="mb-2" tone="sunken" key={field.key}>
                            <div className="grid gap-3 md:grid-cols-2">
                              <Form.Item
                                name={[field.name, 'repo_url']}
                                label={msg('Git 仓库地址')}
                                rules={[{ required: true, whitespace: true, message: msg('请输入 Git 仓库地址') }]}
                              >
                                <Input placeholder="https://..." />
                              </Form.Item>
                              <Form.Item name={[field.name, 'branch']} label={msg('分支')}>
                                <Input placeholder="main" />
                              </Form.Item>
                              <Form.Item name={[field.name, 'commit']} label="Commit">
                                <Input placeholder={msg('可选')} />
                              </Form.Item>
                              <Form.Item
                                name={[field.name, 'subdir']}
                                label={msg('子目录')}
                                rules={[
                                  {
                                    validator: async (_rule, value: string | undefined) => {
                                      const current = value?.trim() ?? ''
                                      const rows = (form.getFieldValue('git_repos') as EnvironmentGitRepo[] | undefined) ?? []
                                      const multiple = rows.length > 1
                                      if (multiple && !current) {
                                        throw new Error(msg('配置多个 Git 仓库时，每个仓库必须填写唯一的子目录'))
                                      }
                                      if (current && !isSafeGitSubdir(current)) {
                                        throw new Error(msg('Git 仓库子目录不合法：{{0}}', current))
                                      }
                                      if (multiple && current && rows.filter((row) => (row?.subdir?.trim() ?? '') === current).length > 1) {
                                        throw new Error(msg('Git 仓库子目录重复：{{0}}', current))
                                      }
                                    },
                                  },
                                ]}
                              >
                                <Input placeholder={msg('多仓库必填，例如 frontend')} />
                              </Form.Item>
                              <Form.Item noStyle shouldUpdate>
                                {() => {
                                  const legacySecret = form.getFieldValue(['git_repos', field.name, 'auth_secret_name'])
                                  const credentialId = form.getFieldValue(['git_repos', field.name, 'auth_credential_id'])
                                  return (
                                    <GitCredentialSelect
                                      form={form}
                                      credentialName={[field.name, 'auth_credential_id']}
                                      repoUrlName={[field.name, 'repo_url']}
                                      pathPrefix={['git_repos']}
                                      credentials={integrationCredentials.data?.items ?? []}
                                      tenant={context.scope.tenant}
                                      loading={integrationCredentials.isLoading}
                                      refreshing={integrationCredentials.isFetching}
                                      credentialsError={integrationCredentials.error}
                                      onRefresh={() => void integrationCredentials.refetch()}
                                      onTest={(id, repoUrl) => context.api.testIntegrationCredential(id, repoUrl, context.scope.tenant)}
                                      legacySecret={
                                        !credentialId && typeof legacySecret === 'string' && legacySecret.trim()
                                          ? legacySecret.trim()
                                          : undefined
                                      }
                                    />
                                  )
                                }}
                              </Form.Item>
                            </div>
                            <Button danger size="small" onClick={() => remove(field.name)}>
                              {msg('移除仓库')}
                            </Button>
                          </Card>
                        ))}
                        <Button size="small" icon={<Plus size={13} />} onClick={() => add({ repo_url: '', branch: 'main' })}>
                          {msg('添加 Git 仓库')}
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
                label: msg('内置 shell 脚本（可选）'),
                children: (
                  <>
                    <Alert
                      className="mb-3"
                      type="info"
                      title={msg('初始化顺序为等待 TCP、执行 SQL、运行启动脚本。单次执行上限 300 秒。')}
                      description={msg(
                        'SQL 仅适用于已绑定的 MySQL 或 PostgreSQL，别名 {{0}}。重置时需单独确认模板 Reset 脚本和每个绑定钩子。共享钩子可能影响其他环境。',
                        presetDraft?.map((p) => p.alias).join(msg('、')) || msg('暂无'),
                      )}
                    />
                    <Form.Item name="wait_tcp_targets" label={msg('等待 TCP 目标')}>
                      <Input.TextArea rows={2} placeholder={msg('每行一个 host:port')} />
                    </Form.Item>
                    <Form.Item name="sql_scripts_json" label={msg('SQL Seed 脚本（JSON 数组）')}>
                      <Input.TextArea rows={3} placeholder='[{"alias":"main","script":"SELECT 1"}]' />
                    </Form.Item>
                    <div className="grid gap-3 md:grid-cols-2">
                      <Form.Item name="bootstrap_script" label={msg('内置 shell 脚本')}>
                        <Input.TextArea rows={6} />
                      </Form.Item>
                      <Form.Item name="reset_script" label={msg('Reset 脚本')}>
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
                label: msg('实例环境变量（可选）'),
                children: (
                  <>
                    {runtimePreset && !editingBase?.id && (
                      <>
                        <div>
                          {msg('套用后镜像将改为 {{0}}，新增变量', runtimePreset.runtime_image)}{' '}
                          {(runtimePreset.env_schema ?? [])
                            .filter((i) => (i.group === 'multica' || i.group === 'mesh') && !schema?.some((v) => v.key === i.key))
                            .map((i) => i.key)
                            .join(msg('、')) || msg('无')}
                          {msg('。已有脚本保留。')}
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
                          {msg('使用 Ubuntu 运行时并填入 Multica 和 Mesh 配置')}
                        </Button>
                      </>
                    )}
                    <p className="mb-3 text-ink-sub">
                      {msg('可在模板中设置服务地址、工作区和 Profile 默认值。创建实例时按需启用参数组，并选择凭据或输入 Token。')}
                    </p>
                    <Form.List name="env_schema">
                      {(fields, { add, remove }) => (
                        <>
                          {fields.map((field) => (
                            <Card className="mb-2" tone="sunken" key={field.key}>
                              <div className="grid gap-3 md:grid-cols-2">
                                <Form.Item
                                  name={[field.name, 'key']}
                                  label={msg('变量名')}
                                  rules={[{ required: true, message: msg('请输入变量名') }]}
                                >
                                  <Input placeholder="MULTICA_SERVER_URL" />
                                </Form.Item>
                                <Form.Item
                                  name={[field.name, 'label']}
                                  label={msg('显示名称')}
                                  rules={[{ required: true, message: msg('请输入显示名称') }]}
                                >
                                  <Input placeholder="Multica Server URL" />
                                </Form.Item>
                                <Form.Item name={[field.name, 'type']} label={msg('类型')} rules={[{ required: true }]}>
                                  <Select
                                    onChange={(value) => {
                                      if (value === 'secret') {
                                        form.setFieldValue(['env_schema', field.name, 'default'], undefined)
                                        void message.info(msg('密钥不能保存为模板默认值，已清除该字段'))
                                      }
                                    }}
                                    options={[
                                      { value: 'string', label: msg('字符串') },
                                      { value: 'url', label: 'HTTP(S) URL' },
                                      { value: 'secret', label: msg('密钥') },
                                    ]}
                                  />
                                </Form.Item>
                                <Form.Item name={[field.name, 'group']} label={msg('参数组')}>
                                  <Input placeholder={msg('multica 或 mesh，留空表示始终启用')} />
                                </Form.Item>
                                <Form.Item name={[field.name, 'default']} label={msg('非密默认值')}>
                                  <Input disabled={schema?.[field.name]?.type === 'secret'} placeholder={msg('密钥类型不能设置默认值')} />
                                </Form.Item>
                                <Form.Item name={[field.name, 'credential_type']} label={msg('凭据类型')}>
                                  <Select
                                    allowClear
                                    options={[
                                      { value: 'multica_token', label: 'Multica Token' },
                                      { value: 'mesh_token', label: 'Mesh Token' },
                                    ]}
                                  />
                                </Form.Item>
                                <Form.Item name={[field.name, 'required']} label={msg('组启用时必填')} valuePropName="checked">
                                  <Switch />
                                </Form.Item>
                              </div>
                              <Button danger size="small" onClick={() => remove(field.name)}>
                                {msg('移除变量')}
                              </Button>
                            </Card>
                          ))}
                          <Button size="small" icon={<Plus size={13} />} onClick={() => add({ type: 'string', required: false })}>
                            {msg('添加环境变量')}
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
                label: msg('中间件预设（可选）'),
                children: (
                  <Form.List name="middleware_presets">
                    {(fields, { add, remove }) => (
                      <>
                        {fields.map((field) => (
                          <Card className="mb-2" tone="sunken" key={field.key}>
                            <div className="grid gap-3 md:grid-cols-2">
                              <Form.Item
                                name={[field.name, 'alias']}
                                label="Alias"
                                rules={[{ required: true, message: msg('请输入 Alias') }]}
                              >
                                <Input placeholder="mysql" />
                              </Form.Item>
                              <Form.Item name={[field.name, 'mode']} label={msg('模式')}>
                                <Select
                                  options={[
                                    { value: 'dedicated', label: msg('独占（dedicated）') },
                                    { value: 'shared_attached', label: msg('共享挂载（shared_attached）') },
                                  ]}
                                />
                              </Form.Item>
                              <Form.Item noStyle shouldUpdate>
                                {({ getFieldValue }) =>
                                  getFieldValue(['middleware_presets', field.name, 'mode']) === 'shared_attached' ? (
                                    <Form.Item
                                      name={[field.name, 'shared_instance_id']}
                                      label={msg('共享实例')}
                                      rules={[{ required: true, message: msg('请选择可用共享实例') }]}
                                    >
                                      <Select options={sharedPresetOptions(instances.data?.items ?? [], context.scope)} />
                                    </Form.Item>
                                  ) : (
                                    <Form.Item
                                      name={[field.name, 'template_name']}
                                      label={msg('模板名称')}
                                      rules={[{ required: true, message: msg('请选择模板') }]}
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
                                <Input placeholder={msg('可选')} />
                              </Form.Item>
                            </div>
                            {presetDraft?.[field.name]?.mode !== 'shared_attached' && (
                              <Form.Item name={[field.name, 'spec_json']} label={msg('Spec Override（JSON 对象）')}>
                                <Input.TextArea rows={2} placeholder='{"node_port":0}' />
                              </Form.Item>
                            )}
                            <Button danger size="small" onClick={() => remove(field.name)}>
                              {msg('移除预设')}
                            </Button>
                          </Card>
                        ))}
                        <Button
                          size="small"
                          icon={<Plus size={13} />}
                          onClick={() => add({ alias: 'mysql', mode: 'dedicated', template_name: 'mysql' })}
                        >
                          {msg('添加中间件预设')}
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
                label: msg('动态中间件策略（可选）'),
                children: (
                  <div className="grid gap-3 md:grid-cols-2">
                    <Form.Item
                      name={['dynamic_middleware_policy', 'enabled']}
                      label={msg('允许运行时动态创建/挂载中间件')}
                      valuePropName="checked"
                    >
                      <Switch />
                    </Form.Item>
                    <Form.Item
                      name={['dynamic_middleware_policy', 'allow_pod_self_mutate']}
                      label={msg('允许 Pod 内 Agent 自主变更')}
                      valuePropName="checked"
                    >
                      <Switch />
                    </Form.Item>
                    <Form.Item
                      name={['dynamic_middleware_policy', 'allow_shared_attach']}
                      label={msg('允许挂载共享实例')}
                      valuePropName="checked"
                    >
                      <Switch />
                    </Form.Item>
                    <Form.Item
                      name={['dynamic_middleware_policy', 'allowed_templates']}
                      label={msg('允许的 Kit 模板白名单')}
                      extra={msg('留空表示允许全部中间件模板。')}
                    >
                      <Select
                        mode="multiple"
                        allowClear
                        loading={middlewareKits.isLoading}
                        placeholder={msg('全部模板')}
                        options={(middlewareKits.data?.items ?? []).map((item) => ({
                          value: item.name,
                          label: `${item.name} (${item.type} ${item.version})`,
                        }))}
                      />
                    </Form.Item>
                    <Form.Item name={['dynamic_middleware_policy', 'max_instances']} label={msg('最大中间件实例数')}>
                      <InputNumber min={1} max={100} className="w-full" />
                    </Form.Item>
                    <Form.Item name={['dynamic_middleware_policy', 'max_cpu_millicores']} label={msg('CPU 配额（millicores）')}>
                      <InputNumber min={1} step={500} className="w-full" />
                    </Form.Item>
                    <Form.Item name={['dynamic_middleware_policy', 'max_memory_mb']} label={msg('内存配额（MiB）')}>
                      <InputNumber min={1} step={1024} className="w-full" />
                    </Form.Item>
                    {policy && (
                      <Alert
                        className="md:col-span-2"
                        type={policy.enabled && !policy.allowed_templates?.length ? 'warning' : 'info'}
                        title={
                          policy.enabled
                            ? msg(
                                '允许授权用户{{0}}创建 · {{1}}',
                                policy.allow_pod_self_mutate ? msg('和 Pod 内 Agent') : '',
                                policy.allow_shared_attach ? msg('允许共享挂载') : msg('禁止共享挂载'),
                              )
                            : msg('禁止动态变更')
                        }
                        description={msg(
                          '可用模板 {{0}} · {{1}} 实例 / {{2}}m CPU / {{3}} MiB',
                          policy.allowed_templates?.join(msg('、')) || msg('全部'),
                          policy.max_instances,
                          policy.max_cpu_millicores,
                          policy.max_memory_mb,
                        )}
                        action={
                          <Button
                            onClick={() =>
                              form.setFieldValue('dynamic_middleware_policy', dynamicPolicyValues(editingBase?.dynamic_middleware_policy))
                            }
                          >
                            {msg('恢复原策略')}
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
                label: msg('网络策略（可选）'),
                children: (
                  <>
                    <div className="grid gap-3 md:grid-cols-2">
                      <Form.Item name={['network_policy_spec', 'mode']} label={msg('网络策略模式')}>
                        <Select
                          options={[
                            { value: 'standard', label: msg('标准（standard）') },
                            { value: 'strict_no_egress', label: msg('禁止出站（strict_no_egress）') },
                          ]}
                        />
                      </Form.Item>
                      <Form.Item name={['network_policy_spec', 'denied_cidrs_text']} label={msg('禁止访问 CIDR')}>
                        <Input.TextArea rows={2} placeholder={msg('每行一个 CIDR')} />
                      </Form.Item>
                      <Form.Item name={['network_policy_spec', 'allowed_egress_cidrs_text']} label={msg('允许出站 CIDR')}>
                        <Input.TextArea rows={2} placeholder={msg('每行一个 CIDR')} />
                      </Form.Item>
                      <Form.Item name={['network_policy_spec', 'allowed_namespaces_text']} label={msg('允许访问命名空间')}>
                        <Input.TextArea rows={2} placeholder={msg('每行一个命名空间')} />
                      </Form.Item>
                    </div>
                    {network && (
                      <Alert
                        type="info"
                        className="mb-3"
                        title={network.mode === 'strict_no_egress' ? msg('禁止出站') : msg('标准网络策略')}
                        description={msg(
                          '允许出站 {{0}} · 禁止 {{1}} · 允许空间 {{2}}',
                          network.allowed_egress_cidrs_text || msg('未追加'),
                          network.denied_cidrs_text || msg('未追加'),
                          network.allowed_namespaces_text || msg('未追加'),
                        )}
                      />
                    )}
                    <Form.Item
                      name="runtime_resources_json"
                      label={msg('Runtime Resources（JSON 对象）')}
                      extra={msg('完整替换旧资源配置，删除的键不会保留。')}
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
