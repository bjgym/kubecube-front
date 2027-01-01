import { msg, useMessage } from '@/shell/i18n/messages'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Alert,
  AutoComplete,
  Button,
  Checkbox,
  Collapse,
  Dropdown,
  Form,
  Input,
  InputNumber,
  Modal,
  Segmented,
  Select,
  Tooltip,
  message,
  type MenuProps,
} from 'antd'
import { Download, MoreHorizontal, Plus, RefreshCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { UNLIMITED_TTL_SECONDS } from '@/domain/agent-environment'
import { namespaceApi } from '@/api/cluster'
import { stopAIEnvironment } from '@/api/agent-environment'
import { refreshAIEnvironmentLists } from '../domain/environment-queries'
import { ApiError } from '@/api/http'
import { environmentAnchorUID } from '@/api/resource'
import { agentApi } from '@/api/agent'
import { SessionWizard } from '@/plugins/agent/views/SessionWizard'
import type { ResourceGroup } from '@/types/agent'
import type { AgentEnvContext } from '../domain/context'
import { environmentSelection, migrationWizardScope } from '../domain/session-migration'
import { buildGitConfig, dnsHint, dnsLabel, errorMessage, gitRepos, isSafeGitSubdir, llmProviderRouteLabel } from '../domain/helpers'
import { bootstrapFailure, integrationCredentialTypeLabel, middlewareModeLabel, networkModeLabel } from '../domain/labels'
import type { EnvironmentGitConfig, EnvironmentGitRepo, EnvironmentInstance, EnvironmentVariable, MiddlewarePreset } from '../domain/types'
import { providerAvailable, effectiveExpiry } from '../domain/targets'
import { sharedPresetOptions, sharedReason } from '../domain/sharing'
import { environmentInputs, presetChanges } from '../domain/creation'
import { statusLabel } from '@/domain/status-label'
import { formatDate } from '@/utils/format'
import { AgentEnvTable } from '../components/AgentEnvTable'
import { AIEnvironmentActions, EnvironmentRowActions } from '../components/AIEnvironmentActions'
import { AIEnvironmentWorkbench } from '../components/AIEnvironmentWorkbench'
import { CreateEnvironmentDialog, type CreateEnvironmentMode } from '../components/CreateEnvironmentDialog'
import { matchesEnvironmentId, useEnvironmentRows, type EnvironmentRow } from './useEnvironmentRows'
import { EnvironmentInspector } from '../components/EnvironmentInspector'
import { EnvironmentResetDialog } from '../components/EnvironmentResetDialog'
import { StateBlock } from '../components/StateBlock'
import { StatusBadge, type Tone } from '@/shell/components/feedback.tsx'
import { CloudIDEControl } from '../components/CloudIDEControl'
import { GitCredentialSelect } from '../components/GitCredentialSelect'
import { workspaceLayoutDisabledReason } from '../domain/ide'
import { WorkspaceReleaseNotice } from '../components/WorkspacePanel'
import { WorkspaceVersionsModal } from '../components/WorkspaceVersionsModal'
import { Card, Section } from '@/shell/components/primitives.tsx'
import { useCompactLayout } from '@/shell/use-media-query'
import { supportsWorkspaceRevisions, workspaceActionError, workspaceArchiveStatusLabel, workspaceExportUrl } from '../domain/workspace'

interface CreateEnvironmentForm {
  name: string
  template_id: number
  runtime_image?: string
  resource_group_uid?: string
  namespace: string
  isolation_mode: 'space_shared' | 'dedicated_ns'
  ttl_minutes: number
  git_repos?: EnvironmentGitRepo[]
  use_own_llm_key?: boolean
  env_overrides?: string
  llm_provider_id?: number
  llm_model?: string
  llm_max_tokens?: number
  env_groups?: string[]
  env_values?: Record<string, string>
  env_secret_sources?: Record<string, 'credential' | 'manual'>
  env_credential_refs?: Record<string, number>
  middlewares?: MiddlewarePreset[]
  replace_template_presets?: boolean
}

function resourceGroupUID(group: ResourceGroup): string {
  return group.metadata.uid || group.status?.groupUID || ''
}

function resourceGroupOptionLabel(group: ResourceGroup): string {
  return `${group.metadata.name} · ${group.metadata.namespace || '—'}`
}

/** The namespaces an independent environment may name as its source namespace. */
function namespaceOptions(context: AgentEnvContext): string[] {
  const listed = context.scope.namespaces ?? []
  if (listed.length) return listed
  return context.scope.namespace ? [context.scope.namespace] : []
}

function environmentHoverLabel(row: EnvironmentRow): string {
  const runtime = 'state' in row ? row.runtime : row
  return runtime?.runtime_pod_name ? `${row.name}-${runtime.runtime_pod_name}` : row.name
}

function expiryLabel(row: EnvironmentRow) {
  return 'state' in row && row.ttl_seconds === UNLIMITED_TTL_SECONDS ? msg('不限制') : formatDate(row.expires_at, true)
}

export function EnvironmentsView({
  context,
  selectedEnvId,
  onSelectEnvironment,
  onOpenCredentials,
  onOpenModels,
  onOpenRuns,
}: {
  context: AgentEnvContext
  selectedEnvId: string
  onSelectEnvironment: (envId: string) => void
  onOpenCredentials: (envId: string) => void
  onOpenModels?: (envId: string) => void
  onOpenRuns: (envId: string) => void
}) {
  const msg = useMessage()

  const compact = useCompactLayout(760)
  const narrowTable = useCompactLayout(1200)
  const [modal, modalHolder] = Modal.useModal()
  const queryClient = useQueryClient()
  const scopeNamespaces = context.scope.allNamespaces
    ? (context.scope.namespaces ?? [])
    : context.scope.namespace
      ? [context.scope.namespace]
      : []
  const defaultNamespace = scopeNamespaces.includes(context.scope.namespace) ? context.scope.namespace : (scopeNamespaces[0] ?? '')
  const [keyword, setKeyword] = useState('')
  const [environmentFilter, setEnvironmentFilter] = useState<'all' | 'ai' | 'ide' | 'custom'>('all')
  const [allNamespaces, setAllNamespaces] = useState(false)
  const [recent, setRecent] = useState<{ row: EnvironmentInstance; restored: boolean } | null>(null)
  const [includeDeleted, setIncludeDeleted] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const [createMode, setCreateMode] = useState<CreateEnvironmentMode>('quick')
  const [createNamespace, setCreateNamespace] = useState(defaultNamespace)
  const [workbenchId, setWorkbenchId] = useState('')
  const [activeCollapseKeys, setActiveCollapseKeys] = useState<string[]>([])
  const [resetTarget, setResetTarget] = useState<EnvironmentInstance | null>(null)
  const [inspectTarget, setInspectTarget] = useState<EnvironmentInstance | null>(null)
  const [workspaceId, setWorkspaceId] = useState('')
  const [connectTarget, setConnectTarget] = useState<EnvironmentInstance | null>(null)
  const connectEnvironment = async (env: EnvironmentInstance) => {
    if (env.group_uid) {
      setConnectTarget(env)
      return
    }
    const uid = await environmentAnchorUID(env).catch(() => undefined)
    if (!uid || context.restricted) {
      void message.error(msg('无法确认环境 UID，请刷新后重试'))
      return
    }
    setConnectTarget({ ...env, anchor_uid: uid })
  }
  const [formError, setFormError] = useState('')
  const [createForm] = Form.useForm<CreateEnvironmentForm>()
  const draft = Form.useWatch(
    (values: CreateEnvironmentForm) => ({
      ttl: values.ttl_minutes,
      own: values.use_own_llm_key,
      model: values.llm_model,
      max: values.llm_max_tokens,
      presets: values.middlewares,
      replace: values.replace_template_presets,
    }),
    createForm,
  )
  const runtimeImage = Form.useWatch('runtime_image', createForm)
  const selectedTemplateId = Form.useWatch('template_id', createForm)
  const selectedProviderId = Form.useWatch('llm_provider_id', createForm)
  const selectedGroupUID = Form.useWatch('resource_group_uid', createForm)
  const selectedIsolationMode = Form.useWatch('isolation_mode', createForm)
  const grainRestricted = Boolean(context.restricted)
  const enabledGroups = Form.useWatch('env_groups', createForm) ?? []
  const selectedSecretSources = Form.useWatch('env_secret_sources', createForm) ?? {}
  const openCreateDialog = () => {
    setCreateMode(scopeNamespaces.length ? 'quick' : 'custom')
    setCreateNamespace(defaultNamespace)
    createForm.setFieldsValue({ namespace: defaultNamespace })
    setActiveCollapseKeys([])
    setFormError('')
    setCreateOpen(true)
  }
  const handleCreateNamespaceChange = (namespace: string) => {
    setCreateNamespace(namespace)
    if (!selectedGroupUID) createForm.setFieldValue('namespace', namespace)
  }
  const resourceGroups = useQuery({
    queryKey: [
      'agentenv',
      'environments',
      'groups',
      context.scope.cluster,
      context.scope.allNamespaces ? 'all' : context.scope.namespace,
      scopeNamespaces.join(','),
    ],
    queryFn: async () => {
      const pages = await Promise.all(scopeNamespaces.map((namespace) => agentApi.listResourceGroups(namespace, context.scope.cluster)))
      return pages.flatMap((page) => page.items).filter((group) => Boolean(resourceGroupUID(group)))
    },
    enabled: createOpen && createMode === 'custom' && Boolean(context.scope.cluster && scopeNamespaces.length),
  })
  const groupItems = resourceGroups.data ?? []
  const connectGroup = useQuery({
    queryKey: ['agentenv', 'environments', 'connect-group', connectTarget?.cluster, connectTarget?.namespace, connectTarget?.group_uid],
    queryFn: async () => {
      if (!connectTarget?.group_uid) return null
      const page = await agentApi.listResourceGroups(connectTarget.namespace, connectTarget.cluster)
      return page.items.find((group) => (group.metadata.uid || group.status?.groupUID) === connectTarget.group_uid) || null
    },
    enabled: Boolean(connectTarget?.group_uid && connectTarget.namespace && connectTarget.cluster),
    retry: false,
  })

  // The creation form keeps its values between opens; reapply the scope's
  // current namespace whenever an independent environment is about to be
  // created, so a workspace switch does not leave a stale namespace behind.
  useEffect(() => {
    if (createOpen && !selectedGroupUID) createForm.setFieldsValue({ namespace: defaultNamespace })
  }, [createOpen, defaultNamespace, selectedGroupUID, createForm])

  const environments = useEnvironmentRows(context, scopeNamespaces, allNamespaces, includeDeleted)
  const { namespaceRequired } = environments
  const runtimeRow = (id: string) => environments.rows.find((row) => ('state' in row ? row.environment_id : row.id) === id)
  const workspaceTarget = workspaceId ? runtimeRow(workspaceId) : undefined
  const workbench = environments.aiRecords.find((record) => record.id === workbenchId && record.state === 'ready')
  const templates = useQuery({
    queryKey: ['agentenv', 'env-templates', context.scope.cluster],
    queryFn: ({ signal }) => context.api.listEnvTemplates({ signal }),
    enabled: createOpen && createMode === 'custom',
  })
  const providers = useQuery({
    queryKey: ['agentenv', 'llm-providers'],
    queryFn: ({ signal }) => context.api.listLLMProviders({ signal }),
    enabled: createOpen && createMode === 'custom',
  })
  const integrationCredentials = useQuery({
    queryKey: ['agentenv', 'integration-credentials', context.scope.tenant],
    queryFn: ({ signal }) => context.api.listIntegrationCredentials({ signal }, context.scope.tenant),
    enabled: createOpen && createMode === 'custom' && Boolean(context.platformAdmin || context.scope.tenant),
  })
  const middlewareTemplates = useQuery({
    queryKey: ['agentenv', 'middleware-templates', context.scope.cluster],
    queryFn: ({ signal }) => context.api.listMiddlewareTemplates({ signal }),
    enabled: createOpen && createMode === 'custom',
  })
  const middlewareInstances = useQuery({
    queryKey: ['agentenv', 'middleware-instances', context.scope.cluster],
    queryFn: ({ signal }) => context.api.listMiddlewareInstances(context.scope.cluster, { signal }),
    enabled: createOpen && createMode === 'custom',
  })

  const selectedTemplate = templates.data?.items.find((item) => item.id === selectedTemplateId)
  const selectedGitRepos = selectedTemplate ? gitRepos(selectedTemplate.git_config) : []
  const gitCredentialLabel = (id: number) => {
    const credential = integrationCredentials.data?.items.find((item) => item.id === id)
    if (!credential) return msg('Git 凭据：凭据 #{{0}}', id)
    const protocol =
      credential.type === 'git_ssh' ? 'SSH' : credential.type === 'git_https' ? 'HTTPS' : integrationCredentialTypeLabel(credential.type)
    return msg('Git 凭据：{{0}}（{{1}}）', credential.name, protocol)
  }
  const keyTemplate =
    selectedTemplateId || runtimeImage?.trim()
      ? selectedTemplate
      : templates.data?.items.find((item) => item.name === 'builtin-agent-runtime')
  const allowOwnKey = keyTemplate?.agent_cli_config?.allow_secret_override === true
  const selectedProvider = providers.data?.items.find((item) => item.id === selectedProviderId)
  useEffect(() => {
    if (createOpen && !allowOwnKey) createForm.setFieldValue('use_own_llm_key', false)
  }, [allowOwnKey, createForm, createOpen])

  const variableGroups = [...new Set((selectedTemplate?.env_schema ?? []).map((item) => item.group).filter(Boolean))] as string[]
  const activeGroups = variableGroups.filter((group) => enabledGroups.includes(group))
  const changes = presetChanges(
    selectedTemplate?.middleware_presets ?? [],
    draft?.presets ?? [],
    Boolean(draft?.replace && selectedTemplate),
  )

  const value = keyword.trim().toLowerCase()
  const filtered = environments.rows.filter((item) => {
    if (environmentFilter === 'ai' && !('state' in item)) return false
    if (environmentFilter === 'custom' && 'state' in item) return false
    if (environmentFilter === 'ide' && !rowIdeAvailable(item)) return false
    if (!value) return true
    return [item.name, item.id, 'state' in item && item.environment_id].some((field) => field && field.toLowerCase().includes(value))
  })

  const create = useMutation({
    mutationFn: async (values: CreateEnvironmentForm) => {
      const group = values.resource_group_uid ? groupItems.find((item) => resourceGroupUID(item) === values.resource_group_uid) : undefined
      if (values.resource_group_uid && !group) throw new Error(msg('所选资源组已不可用，请重新选择'))
      if (!group && !namespaceOptions(context).includes(values.namespace.trim())) {
        try {
          await namespaceApi.get(context.scope.cluster, values.namespace.trim(), { silent: true })
        } catch (error) {
          if (error instanceof ApiError && error.status === 404)
            throw new Error(msg('命名空间不存在，请选择已有命名空间或先创建空间'), { cause: error })
          // Namespace-scoped callers may lack permission to read the namespace object.
          if (!(error instanceof ApiError && error.status === 403)) throw error
        }
      }
      const template = templates.data?.items.find((item) => item.id === values.template_id)
      const templateRepos = template ? gitRepos(template.git_config) : []
      let gitConfig: EnvironmentGitConfig | undefined
      if (template && templateRepos.length) {
        const rows = values.git_repos ?? []
        let overridden = false
        const mergedRepos = templateRepos.map((repo, index) => {
          const branch = rows[index]?.branch?.trim()
          const commit = rows[index]?.commit?.trim()
          if (branch || commit) overridden = true
          return { ...repo, ...(branch ? { branch } : {}), ...(commit ? { commit } : {}) }
        })
        if (overridden) gitConfig = buildGitConfig(template.git_config, mergedRepos)
      } else if (!template) {
        const gitRows = values.git_repos ?? []
        gitConfig = gitRows.some((row) => row?.repo_url?.trim()) ? buildGitConfig(undefined, gitRows) : undefined
      }
      if (values.template_id && !template) throw new Error(msg('模板已不可用，请重新选择'))
      if (values.llm_provider_id && (!selectedProvider || !providerAvailable(selectedProvider, context.scope.tenant)))
        throw new Error(msg('提供方已停用或不属于当前租户，请重新选择'))
      const { overrides, credentialRefs } = environmentInputs(values, template?.env_schema ?? [])
      const { duplicates } = presetChanges([], values.middlewares ?? [], false)
      if (duplicates.length) throw new Error(msg('中间件别名重复') + ' ' + duplicates.join(msg('、')))
      for (const preset of values.middlewares ?? []) {
        if (preset.mode === 'shared_attached') {
          const reason = sharedReason(
            middlewareInstances.data?.items.find((i) => i.id === preset.shared_instance_id),
            context.scope,
          )
          if (reason) throw new Error(msg('{{0}} 无法挂载，{{1}}', preset.alias, reason))
        }
      }
      const groupPayload = group
        ? {
            group_uid: resourceGroupUID(group),
            group_name: group.metadata.name,
            group_namespace: group.metadata.namespace || '',
          }
        : {}
      return context.api.createEnvironment({
        name: values.name.trim(),
        template_id: values.template_id || undefined,
        runtime_image: values.template_id ? undefined : values.runtime_image?.trim() || undefined,
        cluster: group?.spec.cluster || context.scope.cluster,
        namespace: group ? undefined : values.namespace.trim(),
        isolation_mode: group ? undefined : values.isolation_mode,
        ...groupPayload,
        tenant: context.scope.tenant || undefined,
        project: context.scope.project || undefined,
        ttl_minutes: values.ttl_minutes,
        ...(gitConfig ? { git_config: gitConfig } : {}),
        use_own_llm_key: allowOwnKey && values.use_own_llm_key,
        llm_provider_id: values.llm_provider_id,
        llm_model: values.llm_model?.trim() || undefined,
        llm_max_tokens: values.llm_max_tokens,
        env_overrides: overrides,
        env_groups: values.env_groups ?? [],
        env_credential_refs: credentialRefs,
        middlewares: values.middlewares?.length
          ? values.middlewares.map((preset) => ({
              alias: preset.alias.trim(),
              mode: preset.mode,
              template_name: preset.mode === 'dedicated' ? preset.template_name : undefined,
              shared_instance_id: preset.mode === 'shared_attached' ? preset.shared_instance_id : undefined,
              reset_hook: preset.reset_hook?.trim() || undefined,
            }))
          : undefined,
        replace_template_presets: values.template_id ? Boolean(values.replace_template_presets) : undefined,
      })
    },
    onSuccess: async (created) => {
      setCreateOpen(false)
      setFormError('')
      createForm.resetFields()
      onSelectEnvironment(created.id)
      setRecent({ row: created, restored: false })
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'environments'] })
      void message.success(msg('环境已创建并开始编排'))
    },
    onError: (error) => setFormError(errorMessage(error)),
  })
  const remove = useMutation({
    mutationFn: (id: string) => {
      // A background refresh can attach an AI record while the confirmation is open.
      const current = runtimeRow(id)
      if (!current || 'state' in current || environments.unverifiedRuntimes.has(id)) {
        throw new Error(msg('无法确认运行时归属，请刷新后重试'))
      }
      return context.api.deleteEnvironment(id)
    },
    onSuccess: async (_, id) => {
      setRecent((prev) => (prev?.row.id === id ? null : prev))
      void message.success(msg('环境已销毁'))
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['agentenv', 'environments'] }),
  })
  const confirmRuntimeRemoval = async (id: string) => {
    try {
      await remove.mutateAsync(id)
    } catch (error) {
      void message.error(workspaceActionError(error))
    }
  }
  const restore = useMutation({
    mutationFn: (id: string) => context.api.restoreEnvironment(id),
    onSuccess: async (restored) => {
      onSelectEnvironment(restored.id)
      setRecent({ row: restored, restored: true })
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'environments'] })
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'environment-status'] })
      void message.success(msg('环境已恢复并开始重新编排'))
    },
    onError: (error) => void message.error(errorMessage(error)),
  })
  // AI records own their runtime lifecycle, even when opened through the runtime inspector.
  const archiveRetryFor = (id: string) => {
    const row = runtimeRow(id)
    if (!row || environments.unverifiedRuntimes.has(id)) return undefined
    return async () => {
      if ('state' in row) {
        await stopAIEnvironment(row.id)
        void message.success(msg('已停用 AI 工作环境'))
        await refreshAIEnvironmentLists(queryClient, row.cluster, row.namespace)
      } else {
        await remove.mutateAsync(id)
      }
      setWorkspaceId((current) => (current === id ? '' : current))
      setInspectTarget((current) => (current?.id === id ? null : current))
      setResetTarget((current) => (current?.id === id ? null : current))
      return false
    }
  }

  const renderVariable = (variable: EnvironmentVariable) => {
    if (variable.type !== 'secret' || !variable.credential_type) {
      return (
        <Form.Item
          key={variable.key}
          name={['env_values', variable.key]}
          label={variable.label}
          initialValue={variable.default}
          rules={[{ required: variable.required, message: msg('请填写{{0}}', variable.label) }]}
        >
          {variable.type === 'secret' ? <Input.Password autoComplete="off" /> : <Input />}
        </Form.Item>
      )
    }
    const source = selectedSecretSources[variable.key] ?? 'credential'
    const options = (integrationCredentials.data?.items ?? [])
      .filter((item) => item.type === variable.credential_type && (item.scope === 'platform' || item.tenant === context.scope.tenant))
      .map((item) => ({ value: item.id, label: `${item.name} (${item.scope})` }))
    return (
      <div key={variable.key}>
        <Form.Item name={['env_secret_sources', variable.key]} label={msg('{{0}}来源', variable.label)} initialValue="credential">
          <Select
            options={[
              { value: 'credential', label: msg('从凭据中心选择') },
              { value: 'manual', label: msg('手工输入') },
            ]}
          />
        </Form.Item>
        {source === 'credential' ? (
          <Form.Item
            name={['env_credential_refs', variable.key]}
            label={variable.label}
            rules={[{ required: variable.required, message: msg('请选择{{0}}', variable.label) }]}
          >
            <Select options={options} placeholder={options.length ? msg('选择集成凭据') : msg('请先在凭据中心创建{{0}}', variable.label)} />
          </Form.Item>
        ) : (
          <Form.Item
            name={['env_values', variable.key]}
            label={variable.label}
            rules={[{ required: variable.required, message: msg('请输入{{0}}', variable.label) }]}
          >
            <Input.Password autoComplete="off" />
          </Form.Item>
        )}
      </div>
    )
  }
  if (!context.scope.cluster) {
    return <Alert type="info" showIcon title={msg('选择集群后加载环境实例。')} />
  }

  const actions = (row: EnvironmentRow) => {
    if ('state' in row) {
      const runtime = row.runtime
      const targetEnvId = runtime?.id ?? row.environment_id ?? row.id
      return (
        <AIEnvironmentActions
          key={row.environment_id || row.id}
          row={row}
          context={context}
          compact={compact}
          onOpen={() => setWorkbenchId(row.id)}
          onOpenWorkspace={() => setWorkspaceId(row.environment_id ?? '')}
          onInspect={runtime ? () => setInspectTarget(runtime) : undefined}
          onConnect={runtime && runtime.status !== 'deleted' ? () => void connectEnvironment(runtime) : undefined}
          onReset={runtime && runtime.status === 'running' ? () => setResetTarget(runtime) : undefined}
          onOpenCredentials={() => onOpenCredentials(targetEnvId)}
          onOpenModels={onOpenModels ? () => onOpenModels(targetEnvId) : undefined}
          onOpenRuns={() => onOpenRuns(targetEnvId)}
          onCreateManaged={openCreateDialog}
        />
      )
    }
    if (row.status === 'deleted') {
      return (
        <EnvironmentRowActions compact={compact}>
          {compact ? null : <span className="inline-block w-[86px] shrink-0" aria-hidden />}
          <Button size="small" type="text" className="!px-1.5" onClick={() => setInspectTarget(row)}>
            {msg('详情')}
          </Button>
          <Button
            size="small"
            type="text"
            className="!px-1.5"
            onClick={() =>
              modal.confirm({
                title: msg('恢复环境') + ' ' + row.name + msg('？'),
                content: (
                  <div className="[overflow-wrap:anywhere]">
                    {row.namespace} · {row.id}
                    <div>
                      {msg(
                        '保留环境记录，按当前模板重建资源，重置到期日。未持久化数据无法恢复。新锚点未绑定资源组，旧网关令牌将撤销，请重新绑定资源组并授权。',
                      )}
                    </div>
                  </div>
                ),
                okText: msg('恢复'),
                cancelText: msg('取消'),
                onOk: () => restore.mutateAsync(row.id),
              })
            }
          >
            {msg('恢复')}
          </Button>
          {!compact && (
            <span className="min-w-0 truncate text-xs text-ink-weak" title={msg('接入 AI 需先恢复，再重新绑定及授权')}>
              {msg('接入 AI 需先恢复，再重新绑定及授权')}
            </span>
          )}
        </EnvironmentRowActions>
      )
    }
    const archiveFailed = row.archive_status === 'archive_failed'
    const ideDisabledReason =
      row.runtime_enabled === false
        ? msg('当前环境未启用 Runtime，无法使用云端 IDE。')
        : row.status !== 'running'
          ? msg('环境就绪后可使用云端 IDE。')
          : workspaceLayoutDisabledReason(row.workspace_layout)
    const menuItems: MenuProps['items'] = [
      {
        key: 'connect',
        label: (
          <span data-test={`environment-connect-ai-${row.id}`} data-testid={`environment-connect-ai-${row.id}`}>
            {msg('接入外部 Agent')}
          </span>
        ),
        onClick: () => void connectEnvironment(row),
      },
      ...(row.status === 'running' ? [{ key: 'reset', label: msg('重置'), onClick: () => setResetTarget(row) }] : []),
      { key: 'credentials', label: msg('凭据'), onClick: () => onOpenCredentials(row.id) },
      { key: 'llm', label: msg('模型'), disabled: !onOpenModels, onClick: () => onOpenModels?.(row.id) },
      { key: 'runs', label: 'E2E', onClick: () => onOpenRuns(row.id) },
      { type: 'divider' as const, key: 'divider' },
      {
        key: 'destroy',
        label: msg('销毁'),
        disabled: environments.unverifiedRuntimes.has(row.id),
        danger: true,
        onClick: () => {
          modal.confirm({
            title: msg('销毁环境 {{0}}？', row.name),
            content: (
              <div className="[overflow-wrap:anywhere]">
                <strong>
                  {row.namespace} · {row.id}
                </strong>
                <div>{msg('运行中的资源、托管工作区、中间件绑定和临时凭据会被清理。请先备份文件。')}</div>
                {row.runtime_enabled !== false && supportsWorkspaceRevisions(context.api) ? (
                  <WorkspaceReleaseNotice context={context} envId={row.id} />
                ) : null}
              </div>
            ),
            okText: msg('销毁'),
            cancelText: msg('取消'),
            okButtonProps: { danger: true },
            onOk: () => confirmRuntimeRemoval(row.id),
          })
        },
      },
    ]
    const more = (
      <Dropdown trigger={['click']} menu={{ items: menuItems }}>
        <Button
          type="text"
          size={compact ? 'large' : 'small'}
          className="ml-auto shrink-0"
          icon={<MoreHorizontal size={16} />}
          aria-label={msg('{{0}} 更多操作', row.name)}
        />
      </Dropdown>
    )
    return (
      <EnvironmentRowActions compact={compact} more={more}>
        {archiveFailed ? (
          <div className="w-[86px] shrink-0">
            <Button
              size="small"
              danger
              icon={<Download size={13} aria-hidden />}
              href={workspaceExportUrl(context.api, row.id)}
              download="workspace.tar.gz"
              block
            >
              {msg('急救下载')}
            </Button>
          </div>
        ) : compact ? null : (
          <span className="inline-block w-[86px] shrink-0" aria-hidden />
        )}
        <div className="w-[84px] shrink-0">
          <CloudIDEControl
            context={context}
            envId={row.id}
            name={row.name}
            className="w-full justify-center"
            disabledReason={ideDisabledReason || undefined}
            onCreateManaged={openCreateDialog}
          />
        </div>
        <Button size="small" type="text" className="!px-1.5" onClick={() => setInspectTarget(row)}>
          {msg('详情')}
        </Button>
        {row.runtime_enabled !== false && supportsWorkspaceRevisions(context.api) ? (
          <Button size="small" type="text" className="!px-1.5" onClick={() => setWorkspaceId(row.id)}>
            {msg('工作区版本')}
          </Button>
        ) : null}
        {archiveFailed ? (
          <Button
            size="small"
            type="text"
            danger
            className="!px-1.5"
            disabled={environments.unverifiedRuntimes.has(row.id)}
            onClick={() =>
              modal.confirm({
                title: msg('重试归档并释放环境 {{0}}？', row.name),
                content: msg('将再次尝试归档保留的工作区；校验通过后会继续释放环境资源。若归档仍失败，将保留原工作区卷。'),
                okText: msg('重试'),
                cancelText: msg('取消'),
                okButtonProps: { danger: true },
                onOk: () => confirmRuntimeRemoval(row.id),
              })
            }
          >
            {msg('重试')}
          </Button>
        ) : null}
      </EnvironmentRowActions>
    )
  }
  return (
    <section className="grid min-w-0 grid-cols-1 gap-3" data-testid="agentenv-environments-view">
      {modalHolder}
      {grainRestricted ? (
        <Alert
          type="warning"
          showIcon
          title={msg('受限工作空间不支持创建运行时环境')}
          description={msg('命名空间粒度成员不运行环境锚点（AgentEnvironment），环境及其资源只能在集群粒度工作空间创建。')}
        />
      ) : null}
      {recent && recent.row.cluster === context.scope.cluster && (
        <Alert
          showIcon
          type="success"
          title={recent.row.name + ' · ' + recent.row.id}
          description={
            <div className="flex flex-wrap items-center gap-2">
              <span>
                {recent.restored ? msg('已重新编排，资源组未绑定，请重新绑定和授权。') : msg('已开始编排。')} {msg('到期时间')}{' '}
                {formatDate(recent.row.expires_at)}
              </span>
              <Button size="small" onClick={() => setInspectTarget(recent.row)}>
                {msg('查看进度')}
              </Button>
              {recent.restored && (
                <Button size="small" onClick={() => void connectEnvironment(recent.row)}>
                  {msg('重新接入 AI')}
                </Button>
              )}
            </div>
          }
          closable
          onClose={() => setRecent(null)}
        />
      )}
      {selectedEnvId &&
        !namespaceRequired &&
        !environments.isLoading &&
        !environments.rows.some((item) => matchesEnvironmentId(item, selectedEnvId)) &&
        recent?.row.id !== selectedEnvId && <Alert type="warning" title={msg('指定环境不在当前列表，请核对工作空间或显示已删除实例')} />}
      <div className="flex flex-wrap items-center gap-2">
        <Input
          allowClear
          className={compact ? 'w-full' : '!w-64'}
          value={keyword}
          placeholder={msg('按名称或 ID 过滤环境')}
          onChange={(event) => setKeyword(event.target.value)}
        />
        {keyword.trim() && !namespaceRequired && (
          <>
            <span>
              {msg('匹配')} {filtered.length} {msg('个环境')}
            </span>
            <Button size="small" onClick={() => setKeyword('')}>
              {msg('清除筛选')}
            </Button>
          </>
        )}
        {context.platformAdmin && (
          <Checkbox checked={allNamespaces} onChange={(event) => setAllNamespaces(event.target.checked)}>
            {msg('当前集群全部空间、租户及项目')}
          </Checkbox>
        )}
        <Checkbox checked={includeDeleted} onChange={(event) => setIncludeDeleted(event.target.checked)}>
          {msg('显示已删除')}
        </Checkbox>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Button
            disabled={namespaceRequired}
            icon={<RefreshCw size={14} />}
            loading={environments.isFetching}
            onClick={environments.refresh}
          >
            {msg('刷新')}
          </Button>
          <Button type="primary" icon={<Plus size={14} />} disabled={grainRestricted} onClick={openCreateDialog}>
            {msg('新建工作环境')}
          </Button>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2" data-testid="agentenv-environment-filters">
        <div className="max-w-full min-w-0 overflow-x-auto">
          <Segmented
            size="small"
            value={environmentFilter}
            options={[
              { label: msg('全部'), value: 'all' },
              { label: msg('含 AI 工作台'), value: 'ai' },
              { label: msg('IDE 可用'), value: 'ide' },
              { label: msg('自定义沙箱'), value: 'custom' },
            ]}
            onChange={(value) => setEnvironmentFilter(value as 'all' | 'ai' | 'ide' | 'custom')}
          />
        </div>
      </div>

      {namespaceRequired ? (
        <Alert
          type="info"
          showIcon
          title={msg('请先选择命名空间')}
          description={msg('环境列表按命名空间授权；选择命名空间后再查看工作环境。')}
        />
      ) : null}
      {environments.failures.map(({ namespace, source, query }) => (
        <Alert
          type="error"
          showIcon
          key={`${namespace}-${source}`}
          title={namespace ? msg('空间 {{0}} 读取失败', namespace) : msg('环境列表加载失败')}
          description={`${source === 'ai' ? msg('AI 工作环境') : msg('工作环境')} · ${errorMessage(query.error)}`}
          action={
            <Button loading={query.isFetching} onClick={() => void query.refetch()}>
              {namespace ? msg('重试此空间') : msg('重试')}
            </Button>
          }
        />
      ))}
      <StateBlock
        loading={environments.isLoading && !environments.rows.length}
        empty={filtered.length === 0}
        emptyText={
          namespaceRequired
            ? msg('请选择命名空间后查看工作环境')
            : keyword.trim() || environmentFilter !== 'all'
              ? msg('没有匹配的环境')
              : msg('当前作用域暂无工作环境')
        }
        emptyHint={
          !namespaceRequired && !keyword.trim() && environmentFilter === 'all' ? msg('点击「新建工作环境」创建第一个工作环境。') : undefined
        }
      >
        <AgentEnvTable<EnvironmentRow>
          className="agentenv-env-table"
          rowKey={(row) => ('state' in row ? `ai:${row.id}` : row.id)}
          size="small"
          dataSource={filtered}
          pagination={{ simple: compact, pageSize: 20, hideOnSinglePage: true }}
          scroll={compact ? undefined : narrowTable ? { x: 900 } : undefined}
          rowClassName={(row) => (matchesEnvironmentId(row, selectedEnvId) ? 'agentenv-row-selected' : '')}
          columns={[
            {
              title: msg('环境'),
              key: 'name',
              ellipsis: false,
              onCell: (row) => ({ title: environmentHoverLabel(row) }),
              render: (_value, row) => {
                const runtime = 'state' in row ? row.runtime : row
                const archiveStatusLabel = row.archive_status ? workspaceArchiveStatusLabel(row.archive_status) : '—'
                const metaLine =
                  'state' in row
                    ? `${row.template_name || row.id}${row.llm_model ? ' · ' + row.llm_model : ''}`
                    : `${row.id} · ${workspaceLayoutLabel(row.workspace_layout)}`
                return (
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <Tooltip
                        title={
                          <>
                            <div>{environmentHoverLabel(row)}</div>
                            <div>
                              {row.id} · {msg('租户')} {runtime?.tenant || '—'} · {msg('项目')} {runtime?.project || '—'}
                            </div>
                            <div>
                              {msg('归档状态')} {archiveStatusLabel}
                            </div>
                          </>
                        }
                      >
                        {runtime ? (
                          <button
                            type="button"
                            className="agentenv-link-button max-w-full min-w-0"
                            onClick={() => setInspectTarget(runtime)}
                            data-env-id={runtime.id}
                          >
                            <strong className={compact ? '!whitespace-normal' : undefined}>{row.name}</strong>
                          </button>
                        ) : (
                          <strong className="min-w-0 truncate">{row.name}</strong>
                        )}
                      </Tooltip>
                      {row.archive_status === 'archive_failed' ? (
                        <span className="shrink-0 text-xs text-danger">{msg('归档失败')}</span>
                      ) : row.archive_status === 'archived' ? (
                        <span className="shrink-0 text-xs text-ink-weak">{msg('已归档')}</span>
                      ) : null}
                    </div>
                    <div className="w-full truncate text-xs text-ink-weak">{metaLine}</div>
                    {compact && (
                      <>
                        <div className="flex flex-wrap items-center gap-1.5 text-xs text-ink-weak">
                          <span>{row.namespace}</span>
                          <span>
                            {msg('所有者')} {row.owner_user || '—'}
                          </span>
                          {runtime && (
                            <span>
                              {msg('租户')} {runtime.tenant || '—'} · {msg('项目')} {runtime.project || '—'}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-start gap-1.5">
                          {typePill(row)}
                          {environmentStatusContent(row)}
                        </div>
                        {actions(row)}
                      </>
                    )}
                  </div>
                )
              },
            },
            {
              title: msg('命名空间'),
              dataIndex: 'namespace',
              width: 114,
              hidden: compact,
              render: (namespace, row) => (
                <div className="flex min-w-0 flex-col gap-0.5">
                  <div className="truncate">{namespace}</div>
                  <div className="truncate text-xs text-ink-weak">
                    {msg('所有者')} {row.owner_user || '—'}
                  </div>
                </div>
              ),
            },
            {
              title: msg('类型'),
              key: 'type',
              width: 118,
              ellipsis: false,
              hidden: compact,
              render: (_value, row) => typePill(row),
            },
            {
              title: msg('状态'),
              dataIndex: 'status',
              width: 142,
              hidden: compact,
              render: (_value, row) => environmentStatusContent(row),
            },
            {
              title: msg('操作'),
              key: 'actions',
              width: 412,
              hidden: compact,
              render: (_value, row) => actions(row),
            },
          ]}
        />
      </StateBlock>

      {workbench && (
        <AIEnvironmentWorkbench
          key={workbench.environment_id || workbench.id}
          context={context}
          record={workbench}
          onClose={() => setWorkbenchId('')}
        />
      )}
      <CreateEnvironmentDialog
        open={createOpen}
        cluster={context.scope.cluster}
        namespaces={scopeNamespaces}
        namespace={createNamespace}
        onNamespaceChange={handleCreateNamespaceChange}
        onClose={() => {
          setCreateOpen(false)
          setFormError('')
        }}
        onCustomSubmit={() => createForm.submit()}
        customPending={create.isPending}
        onModeChange={setCreateMode}
        customContent={
          <>
            {formError ? <Alert className="mb-3" type="error" showIcon title={formError} /> : null}
            {resourceGroups.isError ? (
              <Alert
                className="mb-3"
                type="error"
                showIcon
                title={msg('资源组读取失败')}
                description={errorMessage(resourceGroups.error)}
              />
            ) : null}
            {[templates, providers, integrationCredentials].map((query, i) =>
              query.error ? (
                <Alert
                  type="error"
                  key={i}
                  title={msg('{{0}}加载失败', [msg('模板'), msg('模型提供方'), msg('集成凭据')][i])}
                  description={errorMessage(query.error)}
                  action={<Button onClick={() => void query.refetch()}>{msg('重试')}</Button>}
                />
              ) : null,
            )}
            <Form
              form={createForm}
              layout="vertical"
              onValuesChange={(changed) => {
                if (typeof changed.namespace === 'string') setCreateNamespace(changed.namespace)
              }}
              initialValues={{
                template_id: 0,
                namespace: defaultNamespace,
                isolation_mode: 'space_shared',
                ttl_minutes: 10080,
                use_own_llm_key: false,
                replace_template_presets: false,
                git_repos: [],
              }}
              onFinish={(values) => create.mutate(values)}
              onFinishFailed={({ errorFields }) => {
                setActiveCollapseKeys((current) => {
                  const keys = new Set(current)
                  for (const { name } of errorFields) {
                    const field = String(Array.isArray(name) ? name[0] : name)
                    if (field === 'git_repos') keys.add('git')
                    else if (field.startsWith('llm_')) keys.add('llm')
                    else if (field === 'middlewares' || field === 'replace_template_presets') keys.add('middlewares')
                    else if (field.startsWith('env_')) keys.add('env')
                  }
                  return [...keys]
                })
              }}
            >
              <div className="grid gap-3 md:grid-cols-2">
                <Form.Item
                  name="name"
                  label={msg('环境名称')}
                  validateFirst
                  extra={msg('仅支持小写英文字母、数字和短横线，例如 mesh-runtime')}
                  rules={[
                    { required: true, whitespace: true, message: msg('请输入环境名称') },
                    { pattern: dnsLabel, transform: (value: string) => value?.trim(), message: msg(dnsHint) },
                  ]}
                >
                  <Input placeholder={msg('例如 mesh-runtime')} />
                </Form.Item>
                <Form.Item
                  name="resource_group_uid"
                  label={msg('所属资源组（可选）')}
                  extra={
                    selectedGroupUID
                      ? msg('环境创建在该资源组的成员命名空间，使用共享空间，并在创建时绑定为组成员；环境内部资源随锚点自动纳入。')
                      : msg('不选则先独立创建，之后可到资源组页面绑定环境锚点；创建时不属于任何资源组。')
                  }
                >
                  <Select
                    allowClear
                    showSearch
                    optionFilterProp="label"
                    loading={resourceGroups.isLoading}
                    placeholder={msg('不选择则独立创建')}
                    notFoundContent={resourceGroups.isLoading ? msg('正在读取资源组…') : msg('当前范围没有可用的资源组')}
                    options={groupItems.map((group) => ({
                      value: resourceGroupUID(group),
                      label: resourceGroupOptionLabel(group),
                    }))}
                  />
                </Form.Item>
                {selectedGroupUID ? null : (
                  <>
                    <Form.Item
                      name="namespace"
                      label={msg('命名空间')}
                      validateFirst
                      rules={[
                        { required: true, whitespace: true, message: msg('请选择命名空间') },
                        { pattern: dnsLabel, transform: (value: string) => value?.trim(), message: msg(dnsHint) },
                      ]}
                      extra={
                        selectedIsolationMode === 'dedicated_ns'
                          ? msg('独占命名空间会由平台另外创建；这里选择的是创建前检查访问权限的源命名空间。')
                          : msg('请选择已有命名空间，共享空间不会自动创建命名空间。')
                      }
                    >
                      <AutoComplete
                        placeholder={msg('选择或输入命名空间')}
                        options={namespaceOptions(context).map((name) => ({ value: name, label: name }))}
                      />
                    </Form.Item>
                    <Form.Item
                      name="isolation_mode"
                      label={msg('隔离模式')}
                      extra={
                        selectedIsolationMode === 'dedicated_ns'
                          ? msg('独占命名空间为环境单独创建一个命名空间。')
                          : msg('共享空间直接使用所选命名空间。')
                      }
                    >
                      <Select
                        options={[
                          { value: 'space_shared', label: msg('共享空间') },
                          { value: 'dedicated_ns', label: msg('独占命名空间') },
                        ]}
                      />
                    </Form.Item>
                  </>
                )}
                <Form.Item name="template_id" label={msg('环境模板')}>
                  <Select
                    showSearch
                    loading={templates.isLoading}
                    optionFilterProp="label"
                    onChange={(templateId) => {
                      const apply = () => {
                        const template = templates.data?.items.find((item) => item.id === templateId)
                        createForm.resetFields(['env_values', 'env_secret_sources', 'env_credential_refs', 'git_repos'])
                        createForm.setFieldsValue({
                          template_id: templateId,
                          git_repos: (template ? gitRepos(template.git_config) : []).map((repo) => ({
                            repo_url: repo.repo_url,
                            branch: '',
                            commit: '',
                          })),
                          use_own_llm_key: false,
                          ttl_minutes: template?.default_ttl_minutes || 10080,
                          env_groups: [
                            ...new Set(
                              (template?.env_schema ?? []).flatMap(({ group }) =>
                                group && group !== 'mesh' && group !== 'multica' ? [group] : [],
                              ),
                            ),
                          ],
                        })
                      }
                      if (
                        createForm.isFieldsTouched([
                          'ttl_minutes',
                          'use_own_llm_key',
                          'git_repos',
                          'env_groups',
                          'env_values',
                          'env_secret_sources',
                          'env_credential_refs',
                        ])
                      ) {
                        createForm.setFieldValue('template_id', selectedTemplateId ?? 0)
                        modal.confirm({
                          title: msg('切换环境模板？'),
                          content: msg('会清除实例参数、凭据、Git 覆盖和自带密钥选择，按新模板重填 TTL 和参数组。'),
                          okText: msg('切换模板'),
                          cancelText: msg('保留草稿'),
                          onOk: apply,
                        })
                      } else apply()
                    }}
                    options={[
                      { value: 0, label: msg('不预设模板（空白动态环境）') },
                      ...(templates.data?.items ?? []).map((item) => ({
                        value: item.id,
                        label: `${item.name} (${item.runtime_image})`,
                      })),
                    ]}
                  />
                </Form.Item>
                {selectedTemplateId === 0 ? (
                  <Form.Item name="runtime_image" label={msg('Runtime 镜像（可选）')}>
                    <Input placeholder={msg('留空使用内置 Agent Runtime 镜像')} />
                  </Form.Item>
                ) : null}
                <Form.Item name="ttl_minutes" label={msg('TTL（分钟）')}>
                  <InputNumber min={15} max={10080} className="w-full" />
                </Form.Item>
                <Form.Item name="use_own_llm_key" label={msg('模型密钥模式')} valuePropName="checked">
                  <Checkbox disabled={!allowOwnKey}>
                    {allowOwnKey ? msg('使用模板绑定的用户自带密钥') : msg('当前模板不允许使用自带模型密钥')}
                  </Checkbox>
                </Form.Item>
              </div>
              <div className="mb-3 text-xs text-ink-weak">
                {msg('预计到期')} {formatDate(effectiveExpiry(draft?.ttl || 10080).toISOString())} ·{' '}
                {draft?.own ? msg('模板绑定的自带密钥') : selectedProvider ? msg('启动时签发虚拟 Key') : msg('默认密钥策略')}
                {selectedProvider && (
                  <>
                    {' '}
                    · {draft?.model || selectedProvider.default_model} {msg('· 配额')} {draft?.max || msg('0（不限）')}
                  </>
                )}
              </div>
              {selectedTemplate ? (
                <div
                  className="mb-3 rounded-lg border border-line bg-surface-sunken px-3 py-2.5 text-xs"
                  data-testid="agentenv-create-template-summary"
                >
                  <div className="grid gap-x-4 gap-y-1.5 sm:grid-cols-2">
                    <div className="flex min-w-0 items-baseline gap-1.5">
                      <span className="shrink-0 text-ink-sub">{msg('模板绑定中间件')}</span>
                      <span className="min-w-0 break-words text-ink">
                        {selectedTemplate.middleware_presets
                          .map((item) => `${item.alias}(${middlewareModeLabel(item.mode)})`)
                          .join(msg('、')) || msg('无')}
                      </span>
                    </div>
                    <div className="flex min-w-0 items-baseline gap-1.5">
                      <span className="shrink-0 text-ink-sub">{msg('网络策略')}</span>
                      <span className="min-w-0 break-words text-ink">{networkModeLabel(selectedTemplate.network_policy_spec.mode)}</span>
                    </div>
                    <div className="flex min-w-0 items-baseline gap-1.5">
                      <span className="shrink-0 text-ink-sub">{msg('预设 Git 仓库')}</span>
                      <span className="min-w-0 break-words text-ink">
                        {selectedGitRepos.length > 1
                          ? msg(
                              '{{0}} 个仓库：{{1}}',
                              selectedGitRepos.length,
                              selectedGitRepos.map((repo) => `${repo.repo_url}${repo.subdir ? `（${repo.subdir}）` : ''}`).join(msg('、')),
                            )
                          : selectedGitRepos[0]?.repo_url || msg('未配置')}
                      </span>
                    </div>
                    <div className="flex min-w-0 items-baseline gap-1.5">
                      <span className="shrink-0 text-ink-sub">{msg('开发工具链')}</span>
                      <span className="min-w-0 break-words text-ink">
                        {selectedTemplate.toolchain?.enabled
                          ? Object.entries(selectedTemplate.toolchain.tools ?? {})
                              .map(([tool, version]) => `${tool}@${version}`)
                              .join(msg('、')) || msg('未选择工具')
                          : selectedTemplate.toolchain
                            ? msg('已关闭')
                            : msg('未配置')}
                      </span>
                    </div>
                  </div>
                </div>
              ) : null}
              <Collapse
                size="small"
                className="mb-3"
                activeKey={activeCollapseKeys}
                onChange={(keys) => setActiveCollapseKeys(Array.isArray(keys) ? keys : keys ? [keys] : [])}
                items={[
                  {
                    key: 'git',
                    forceRender: true,
                    label: msg('Git 覆盖（可选）'),
                    children: selectedTemplate ? (
                      selectedGitRepos.length === 0 ? (
                        <div className="text-xs text-ink-sub" data-testid="agentenv-git-template-empty">
                          {msg('当前环境模板未配置 Git 仓库；如需自定义仓库，请在“环境模板”中选择“不预设模板（空白动态环境）”。')}
                        </div>
                      ) : (
                        <div data-testid="agentenv-git-template-overrides">
                          {selectedGitRepos.map((repo, index) => (
                            <Card
                              className="mb-2"
                              tone="sunken"
                              key={`${repo.repo_url}:${repo.subdir ?? ''}:${index}`}
                              data-testid="agentenv-git-template-repo"
                            >
                              <div className="mb-2 grid gap-1 text-xs text-ink-sub">
                                <div className="break-all text-ink">{repo.repo_url}</div>
                                {repo.subdir ? (
                                  <div>
                                    {msg('子目录：')}
                                    {repo.subdir}
                                  </div>
                                ) : null}
                                {repo.auth_credential_id ? (
                                  <div data-testid="agentenv-git-template-credential">{gitCredentialLabel(repo.auth_credential_id)}</div>
                                ) : repo.auth_secret_name ? (
                                  <div data-testid="agentenv-git-template-legacy-secret">
                                    {msg('旧版 Secret：{{0}}', repo.auth_secret_name)}
                                  </div>
                                ) : null}
                              </div>
                              <div className="grid gap-3 md:grid-cols-2">
                                <Form.Item name={['git_repos', index, 'branch']} label={msg('分支')}>
                                  <Input placeholder={repo.branch || 'main'} />
                                </Form.Item>
                                <Form.Item name={['git_repos', index, 'commit']} label="Commit">
                                  <Input placeholder={repo.commit || msg('可选')} />
                                </Form.Item>
                              </div>
                            </Card>
                          ))}
                        </div>
                      )
                    ) : (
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
                                          const rows = (createForm.getFieldValue('git_repos') as EnvironmentGitRepo[] | undefined) ?? []
                                          const multiple = rows.length > 1
                                          if (multiple && !current) {
                                            throw new Error(msg('配置多个 Git 仓库时，每个仓库必须填写唯一的子目录'))
                                          }
                                          if (current && !isSafeGitSubdir(current)) {
                                            throw new Error(msg('Git 仓库子目录不合法：{{0}}', current))
                                          }
                                          if (
                                            multiple &&
                                            current &&
                                            rows.filter((row) => (row?.subdir?.trim() ?? '') === current).length > 1
                                          ) {
                                            throw new Error(msg('Git 仓库子目录重复：{{0}}', current))
                                          }
                                        },
                                      },
                                    ]}
                                  >
                                    <Input placeholder={msg('多仓库必填，例如 frontend')} />
                                  </Form.Item>
                                  <GitCredentialSelect
                                    form={createForm}
                                    credentialName={[field.name, 'auth_credential_id']}
                                    repoUrlName={[field.name, 'repo_url']}
                                    pathPrefix={['git_repos']}
                                    credentials={integrationCredentials.data?.items ?? []}
                                    tenant={context.scope.tenant}
                                    loading={integrationCredentials.isLoading}
                                    refreshing={integrationCredentials.isFetching}
                                    credentialsError={integrationCredentials.error}
                                    onRefresh={() => void integrationCredentials.refetch()}
                                    onOpenCredentials={() => onOpenCredentials('')}
                                    onTest={(id, repoUrl) => context.api.testIntegrationCredential(id, repoUrl, context.scope.tenant)}
                                  />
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
                  {
                    key: 'llm',
                    forceRender: true,
                    label: msg('模型接入（可选）'),
                    children: (
                      <div className="grid gap-3 md:grid-cols-2">
                        <Form.Item name="llm_provider_id" label="LLM Provider">
                          <Select
                            allowClear
                            loading={providers.isLoading}
                            placeholder={msg('启动前签发虚拟 Key 并配置 CLI')}
                            options={(providers.data?.items ?? []).map((item) => ({
                              value: item.id,
                              disabled: !providerAvailable(item, context.scope.tenant),
                              label:
                                item.name +
                                ' (' +
                                llmProviderRouteLabel(item) +
                                ')' +
                                (!item.enabled
                                  ? ' ' + msg('· 已停用')
                                  : item.scope === 'tenant' && item.tenant && item.tenant !== context.scope.tenant
                                    ? ' ' + msg('· 其他租户')
                                    : ''),
                            }))}
                            onChange={() => createForm.setFieldValue('llm_model', undefined)}
                          />
                        </Form.Item>
                        <Form.Item name="llm_model" label={msg('运行模型')}>
                          <Select
                            allowClear
                            disabled={!selectedProvider}
                            placeholder={selectedProvider?.default_model || msg('使用 Provider 默认模型')}
                            options={(selectedProvider?.models ?? []).map((model) => ({
                              value: model.id,
                              label: `${model.display_name || model.id}${model.context_window ? ` · ${model.context_window} tokens` : ''}`,
                            }))}
                          />
                        </Form.Item>
                        <Form.Item noStyle shouldUpdate={(prev, next) => prev.llm_provider_id !== next.llm_provider_id}>
                          {({ getFieldValue }) =>
                            getFieldValue('llm_provider_id') ? (
                              <Form.Item name="llm_max_tokens" label={msg('虚拟 Key Token 配额')} extra={msg('0 表示不限')}>
                                <InputNumber min={0} step={100000} className="w-full" />
                              </Form.Item>
                            ) : null
                          }
                        </Form.Item>
                      </div>
                    ),
                  },
                  {
                    key: 'middlewares',
                    forceRender: true,
                    label: msg('初始动态中间件（可选）'),
                    children: (
                      <>
                        {selectedTemplate ? (
                          <Form.Item name="replace_template_presets" valuePropName="checked">
                            <Checkbox>{msg('替换模板预设中间件（关闭时追加或按 Alias 覆盖）')}</Checkbox>
                          </Form.Item>
                        ) : null}
                        <Alert
                          className="mb-2"
                          type={changes.duplicates.length ? 'error' : 'info'}
                          title={msg('最终别名') + ' ' + (changes.final.join(msg('、')) || msg('无'))}
                          description={[
                            msg('新增') + ' ' + (changes.added.join(msg('、')) || msg('无')),
                            msg('覆盖') + ' ' + (changes.overridden.join(msg('、')) || msg('无')),
                            msg('移除') + ' ' + (changes.removed.join(msg('、')) || msg('无')),
                            changes.duplicates.length ? msg('重复') + ' ' + changes.duplicates.join(msg('、')) : '',
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        />
                        <Form.List name="middlewares">
                          {(fields, { add, remove }) => (
                            <>
                              {fields.map((field) => (
                                <Card className="mb-2" tone="sunken" key={field.key}>
                                  <div className="grid gap-3 md:grid-cols-2">
                                    <Form.Item
                                      name={[field.name, 'alias']}
                                      label="Alias"
                                      rules={[{ required: true, message: msg('请输入中间件 Alias') }]}
                                    >
                                      <Input placeholder="mysql / redis" />
                                    </Form.Item>
                                    <Form.Item name={[field.name, 'mode']} label={msg('模式')} rules={[{ required: true }]}>
                                      <Select
                                        options={[
                                          { value: 'dedicated', label: msg('新建独占实例') },
                                          { value: 'shared_attached', label: msg('挂载共享实例') },
                                        ]}
                                      />
                                    </Form.Item>
                                    <Form.Item noStyle shouldUpdate>
                                      {({ getFieldValue }) =>
                                        getFieldValue(['middlewares', field.name, 'mode']) === 'shared_attached' ? (
                                          <Form.Item
                                            name={[field.name, 'shared_instance_id']}
                                            label={msg('共享实例')}
                                            rules={[{ required: true, message: msg('请选择共享实例') }]}
                                          >
                                            <Select options={sharedPresetOptions(middlewareInstances.data?.items ?? [], context.scope)} />
                                          </Form.Item>
                                        ) : (
                                          <Form.Item
                                            name={[field.name, 'template_name']}
                                            label={msg('中间件模板')}
                                            rules={[{ required: true, message: msg('请选择中间件模板') }]}
                                          >
                                            <Select
                                              showSearch
                                              loading={middlewareTemplates.isLoading}
                                              optionFilterProp="label"
                                              options={(middlewareTemplates.data?.items ?? []).map((item) => ({
                                                value: item.name,
                                                label: `${item.name} (${item.type} ${item.version})`,
                                              }))}
                                            />
                                          </Form.Item>
                                        )
                                      }
                                    </Form.Item>
                                    <Form.Item name={[field.name, 'reset_hook']} label={msg('Reset Hook（可选）')}>
                                      <Input />
                                    </Form.Item>
                                  </div>
                                  <Button danger size="small" onClick={() => remove(field.name)}>
                                    {msg('移除中间件')}
                                  </Button>
                                </Card>
                              ))}
                              <Button
                                size="small"
                                icon={<Plus size={13} />}
                                onClick={() =>
                                  add({ alias: '', mode: 'dedicated', template_name: middlewareTemplates.data?.items[0]?.name })
                                }
                              >
                                {msg('添加初始中间件')}
                              </Button>
                            </>
                          )}
                        </Form.List>
                      </>
                    ),
                  },
                  {
                    key: 'env',
                    forceRender: true,
                    label: msg('环境变量（可选）'),
                    children: (
                      <div data-testid="agentenv-env-variables">
                        <Section title={msg('环境变量')}>
                          {(selectedTemplate?.env_schema ?? []).some((item) => !item.group) ? (
                            <Section className="mb-3" title={msg('实例参数')}>
                              {(selectedTemplate?.env_schema ?? []).filter((item) => !item.group).map(renderVariable)}
                            </Section>
                          ) : null}
                          {variableGroups.length > 0 && (
                            <Form.Item name="env_groups" label={msg('启用参数组')}>
                              <Checkbox.Group
                                options={variableGroups.map((group) => ({
                                  value: group,
                                  label: group === 'multica' ? 'Multica' : group === 'mesh' ? 'Mesh' : group,
                                }))}
                              />
                            </Form.Item>
                          )}
                          {activeGroups.map((group) => {
                            const variables = (selectedTemplate?.env_schema ?? []).filter((item) => item.group === group)
                            return (
                              <div className="mb-3" key={group} data-testid={`agentenv-env-group-${group}`}>
                                {variables.map(renderVariable)}
                              </div>
                            )
                          })}
                          <Form.Item
                            name="env_overrides"
                            label={msg('附加环境变量')}
                            extra={msg('每行 KEY=VALUE，允许空值和包含等号的值。键不能重复或覆盖模板字段。')}
                            rules={[
                              {
                                validator: async (_, value) => {
                                  environmentInputs(
                                    { env_overrides: value },
                                    (selectedTemplate?.env_schema ?? []).map((v) => ({ ...v, required: false })),
                                  )
                                },
                              },
                            ]}
                          >
                            <Input.TextArea rows={3} placeholder={msg('每行一条 KEY=VALUE，例如 API_BASE_URL=http://example.local')} />
                          </Form.Item>
                        </Section>
                      </div>
                    ),
                  },
                ]}
              />
            </Form>
          </>
        }
      />

      {resetTarget && (
        <EnvironmentResetDialog
          onRetryArchive={archiveRetryFor(resetTarget.id)}
          key={resetTarget.id}
          env={resetTarget}
          context={context}
          onClose={() => setResetTarget(null)}
        />
      )}

      {workspaceTarget ? (
        <WorkspaceVersionsModal
          open
          context={context}
          envId={workspaceId}
          name={workspaceTarget.name}
          running={'state' in workspaceTarget ? workspaceTarget.state === 'ready' : workspaceTarget.status === 'running'}
          onClose={() => setWorkspaceId('')}
          onChanged={() =>
            void ('state' in workspaceTarget
              ? refreshAIEnvironmentLists(queryClient, workspaceTarget.cluster, workspaceTarget.namespace)
              : queryClient.invalidateQueries({ queryKey: ['agentenv', 'environments'] }))
          }
          onRetryArchive={archiveRetryFor(workspaceId)}
        />
      ) : null}

      <EnvironmentInspector
        onRetryArchive={inspectTarget ? archiveRetryFor(inspectTarget.id) : undefined}
        open={Boolean(inspectTarget)}
        env={inspectTarget}
        context={context}
        onClose={() => setInspectTarget(null)}
      />
      {connectTarget ? (
        <SessionWizard
          api={agentApi}
          scope={migrationWizardScope(context, connectTarget)}
          group={connectGroup.data || undefined}
          gatewayApi={context.api}
          initialLevel={connectTarget.group_uid ? 'ResourceGroup' : connectTarget.project || context.scope.project ? 'Project' : 'Tenant'}
          initialTenant={connectTarget.tenant || context.scope.tenant}
          initialProject={connectTarget.project || context.scope.project}
          initialQuickConfig={connectTarget.group_uid ? 'environment' : 'custom'}
          initialSelection={environmentSelection(connectTarget)}
          currentUser={context.currentUser || ''}
          onClose={() => setConnectTarget(null)}
          onCreated={() => {
            setConnectTarget(null)
            void queryClient.invalidateQueries({ queryKey: ['agent', 'unified-sessions'] })
          }}
        />
      ) : null}
    </section>
  )
}

function rowIdeAvailable(row: EnvironmentRow) {
  const active = 'state' in row ? row.state === 'ready' : row.status === 'running'
  if (!active) return false
  const layout = 'state' in row ? row.runtime?.workspace_layout : row.workspace_layout
  return layout !== 'ephemeral' && layout !== 'external_root'
}

function workspaceLayoutLabel(layout?: string) {
  if (layout === 'managed_v1') return msg('托管卷')
  if (layout === 'external_root') return msg('外部卷')
  return msg('临时卷')
}

function typePill(row: EnvironmentRow) {
  if ('state' in row) {
    return (
      <Tooltip title={msg('预置隔离池 · 命名空间 {{0}}', row.namespace)}>
        <span className="inline-flex items-center rounded-full border border-info-border bg-info-soft px-2 py-0.5 text-xs font-medium whitespace-nowrap text-info">
          {msg('托管 · 可停启')}
        </span>
      </Tooltip>
    )
  }
  const dedicated = row.isolation_mode === 'dedicated_ns'
  return (
    <Tooltip title={`${dedicated ? msg('独占命名空间') : msg('共享空间')} · ${row.namespace}`}>
      <span className="inline-flex items-center rounded-full border border-line-soft bg-hover px-2 py-0.5 text-xs font-medium whitespace-nowrap text-ink-sub">
        {msg('自定义沙箱')}
      </span>
    </Tooltip>
  )
}

interface EnvironmentStatusDisplay {
  tone: Tone
  label: string
  detail?: string
  detailDanger?: boolean
}

function environmentStatusDisplay(row: EnvironmentRow): EnvironmentStatusDisplay {
  if ('state' in row) {
    if (row.state === 'ready') return { tone: 'success', label: msg('运行中') }
    if (row.state === 'preparing') return { tone: 'warning', label: msg('准备中') }
    if (row.state === 'cleanup_pending') return { tone: 'warning', label: msg('清理中') }
    if (row.state === 'failed') {
      return { tone: 'danger', label: msg('启动失败'), detail: row.failure_reason, detailDanger: true }
    }
    if (row.state === 'stopped') {
      if (row.failure_reason?.includes('到期')) return { tone: 'warning', label: msg('已到期') }
      return {
        tone: 'neutral',
        label: msg('已停用'),
        detail: row.failure_reason,
        detailDanger: row.archive_status === 'archive_failed',
      }
    }
    return { tone: 'neutral', label: row.state }
  }
  const failure = bootstrapFailure(row)
  if (failure) return { tone: 'danger', label: msg('初始化失败'), detail: failure, detailDanger: true }
  if (row.status === 'running') return { tone: 'success', label: msg('运行中') }
  if (['pending', 'provisioning', 'seeding', 'resetting'].includes(row.status)) {
    return { tone: 'warning', label: msg('准备中') }
  }
  if (row.status === 'deleting') return { tone: 'warning', label: msg('清理中') }
  if (row.status === 'failed') {
    return { tone: 'danger', label: msg('启动失败'), detail: row.status_message, detailDanger: true }
  }
  if (row.status === 'deleted') return { tone: 'neutral', label: msg('已删除') }
  return { tone: environmentStatusTone(row.status), label: statusLabel(row.status) }
}

function environmentStatusContent(row: EnvironmentRow) {
  const display = environmentStatusDisplay(row)
  return (
    <div className="flex flex-col items-start gap-0.5">
      <StatusBadge tone={display.tone}>{display.label}</StatusBadge>
      {row.expires_at ? <span className="text-xs text-ink-weak tabular-nums whitespace-nowrap">{expiryLabel(row)}</span> : null}
      {display.detail ? (
        <span
          className={display.detailDanger ? 'max-w-full truncate text-xs text-danger' : 'max-w-full truncate text-xs text-ink-weak'}
          title={display.detail}
        >
          {display.detail}
        </span>
      ) : null}
    </div>
  )
}

function environmentStatusTone(status: string): Tone {
  if (status === 'running') return 'success'
  if (status === 'failed') return 'danger'
  if (status === 'deleted') return 'neutral'
  return 'warning'
}
