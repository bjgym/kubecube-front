import { msg, useMessage } from '@/shell/i18n/messages'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Form, Input, InputNumber, Modal, Popconfirm, Select, Space, Switch, Tag, Typography, message } from 'antd'
import { Copy, KeyRound, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { useState } from 'react'
import type { AgentEnvContext } from '../domain/context'
import { errorMessage, llmProviderRouteLabel } from '../domain/helpers'
import { credentialScopeLabel } from '../domain/labels'
import type { LLMModel, LLMProvider, LLMProviderRoute, LLMVirtualKey, LLMWireAPI } from '../domain/types'
import { StateBlock } from '../components/StateBlock'
import { Panel, PanelBody, Section } from '@/shell/components/primitives.tsx'
import { AgentEnvTable } from '../components/AgentEnvTable'
import { statusLabel } from '@/domain/status-label'
import { EnvironmentAlerts, EnvironmentSelect, useAgentEnvEnvironments } from './EnvironmentSelector'
import { cliHelp, effectiveExpiry, providerAvailable, wireAllowed, wirePaths } from '../domain/targets'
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

interface KeyForm {
  provider_id: number
  max_tokens?: number
  ttl_minutes?: number
}

interface IssuedSecret {
  title: string
  value: string
}

const keyStatus: Record<string, string> = {
  get active() {
    return msg('有效')
  },
  get expired() {
    return msg('已过期')
  },
  get revoked() {
    return msg('已吊销')
  },
}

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
  return wireAPIOptions.find((item) => item.value === value)?.label || value || msg('未设置')
}

function defaultAdditionalProtocol(primary: LLMProvider['protocol']): LLMProviderRoute['client_protocol'] {
  return primary === 'openai' ? 'anthropic' : 'openai'
}

export function LLMConfigView({
  context,
  selectedEnvId,
  onSelectEnvironment,
}: {
  context: AgentEnvContext
  selectedEnvId: string
  onSelectEnvironment: (envId: string) => void
}) {
  const msg = useMessage()

  const queryClient = useQueryClient()
  const [providerOpen, setProviderOpen] = useState(false)
  const [editingProvider, setEditingProvider] = useState<LLMProvider | null>(null)
  const [keyOpen, setKeyOpen] = useState(false)
  const [issued, setIssued] = useState<IssuedSecret | null>(null)
  const [dialogError, setDialogError] = useState('')
  const [providerForm] = Form.useForm<ProviderForm>()
  const [keyForm] = Form.useForm<KeyForm>()
  const providerScope = Form.useWatch('scope', providerForm)
  const providerProtocol = Form.useWatch('protocol', providerForm)
  const providerModels = Form.useWatch('models', providerForm)
  const routes = Form.useWatch('routes', providerForm)
  const primaryBase = Form.useWatch('base_url', providerForm)
  const primaryWire = Form.useWatch('wire_api', providerForm)
  const ttl = Form.useWatch('ttl_minutes', keyForm)
  const tokens = Form.useWatch('max_tokens', keyForm)
  const canManage = (provider?: LLMProvider) =>
    context.platformAdmin ||
    Boolean(
      context.tenantAdmin &&
      context.scope.tenant &&
      (!provider || (provider.scope === 'tenant' && provider.tenant === context.scope.tenant)),
    )
  const [removeTarget, setRemoveTarget] = useState<LLMProvider | null>(null)
  const usage = useQuery({
    queryKey: ['agentenv', 'provider-usage', removeTarget?.id, context.scope.tenant],
    queryFn: ({ signal }) => context.api.getLLMProviderUsage(removeTarget!.id, { signal }),
    enabled: Boolean(removeTarget) && canManage(removeTarget ?? undefined),
    retry: false,
  })
  const deletionBlocked =
    !removeTarget || !canManage(removeTarget) || !usage.data || usage.isFetching || usage.isError || usage.data.keys > 0
  const environments = useAgentEnvEnvironments(context, selectedEnvId, onSelectEnvironment)
  const providers = useQuery({
    queryKey: ['agentenv', 'llm-providers'],
    queryFn: ({ signal }) => context.api.listLLMProviders({ signal }),
  })
  const keys = useQuery({
    queryKey: ['agentenv', 'llm-keys', selectedEnvId],
    queryFn: ({ signal }) => context.api.listEnvLLMKeys(selectedEnvId, { signal }),
    enabled: Boolean(environments.selected),
  })
  const assistantSettings = useQuery({
    queryKey: ['agentenv', 'settings'],
    queryFn: ({ signal }) => context.api.listSettings({ signal }),
    enabled: Boolean(context.platformAdmin),
  })
  const runtimeTemplates = useQuery({
    queryKey: ['agentenv', 'env-templates', 'global'],
    queryFn: ({ signal }) => context.api.listEnvTemplates({ signal }),
    enabled: Boolean(context.platformAdmin),
  })
  const assistantSetting = assistantSettings.data?.items.find(
    (entry) => entry.category === 'assistant' && entry.key === 'runtime_template_id',
  )
  const currentTemplateID = Number(assistantSetting?.value) > 0 ? Number(assistantSetting?.value) : 0
  const globalTemplates = (runtimeTemplates.data?.items ?? []).filter((item) => !item.tenant && !item.project)
  const [pendingTemplate, setPendingTemplate] = useState<number | null>(null)
  const selectedTemplate = pendingTemplate ?? currentTemplateID
  const currentTemplateName = globalTemplates.find((item) => item.id === currentTemplateID)?.name
  const templateOptions = globalTemplates.map((item) => ({ value: item.id, label: `${item.name} (#${item.id})` }))
  const saveAssistantTemplate = useMutation({
    mutationFn: (templateID: number) => context.api.updateSettings('assistant', { runtime_template_id: templateID }),
    onSuccess: async () => {
      setPendingTemplate(null)
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'settings'] })
      void message.success(msg('小助手基础运行时模板已保存'))
    },
  })
  const templateError = assistantSettings.error || runtimeTemplates.error || saveAssistantTemplate.error
  const usable = providers.data?.items.filter((item) => providerAvailable(item, environments.selected?.tenant)) ?? []
  const providerNames = new Map(providers.data?.items.map((p) => [p.id, p.name]))
  const [now, setNow] = useState(() => Date.now())
  const canIssue = Boolean(
    environments.selected &&
    environments.selected.status !== 'deleting' &&
    usable.length &&
    !providers.error &&
    !(Date.parse(environments.selected.expires_at) > 0 && Date.parse(environments.selected.expires_at) <= now),
  )
  const expiry = effectiveExpiry(ttl || 120, environments.selected?.expires_at, now)
  const saveProvider = useMutation({
    mutationFn: async (values: ProviderForm) => {
      const models = (values.models ?? [])
        .map((model) => ({
          id: model.id?.trim(),
          display_name: model.display_name?.trim() || model.id?.trim(),
          context_window: Number(model.context_window || 0),
          max_output_tokens: Number(model.max_output_tokens || 0),
          reasoning_effort: model.reasoning_effort?.trim() || undefined,
          supports_responses: model.supports_responses || undefined,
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
        if (routeProtocols.has(route.client_protocol)) throw new Error(msg('客户端协议路由不能重复，也不能与默认协议相同'))
        routeProtocols.add(route.client_protocol)
        if (!wireAllowed(route.client_protocol, route.wire_api)) throw new Error(msg('客户端协议与格式不匹配'))
      }
      if (!allowedModels.includes(defaultModel)) throw new Error(msg('默认模型已移除，请重新选择'))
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
      if (!editingProvider && !payload.api_key) throw new Error(msg('新增 Provider 时 API Key 不能为空'))
      if (!models.length) throw new Error(msg('至少配置一个模型'))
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
      void message.success(msg('LLM Provider 已保存'))
    },
    onError: (error) => setDialogError(errorMessage(error)),
  })
  const removeProvider = useMutation({
    mutationFn: (id: number) => context.api.deleteLLMProvider(id),
    onSuccess: async () => {
      setRemoveTarget(null)
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'llm-providers'] })
      void message.success(msg('LLM Provider 已删除'))
    },
    onError: (error) => void message.error(errorMessage(error)),
  })
  const issueKey = useMutation({
    mutationFn: async (values: KeyForm) => {
      if (!canIssue || !usable.some((p) => p.id === values.provider_id)) throw new Error(msg('环境或模型提供方已不可用，请重新选择'))
      return context.api.createEnvLLMKey(selectedEnvId, {
        provider_id: values.provider_id,
        max_tokens: values.max_tokens,
        ttl_minutes: values.ttl_minutes,
      })
    },
    onSuccess: async (key) => {
      setIssued({
        title: msg('环境虚拟 LLM Key'),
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
      void message.success(msg('虚拟 LLM Key 已吊销'))
    },
    onError: (error) => void message.error(errorMessage(error)),
  })

  const openProvider = (provider?: LLMProvider) => {
    setEditingProvider(provider ?? null)
    setDialogError('')
    providerForm.setFieldsValue({
      name: provider?.name ?? '',
      scope: provider?.scope ?? (context.platformAdmin ? 'platform' : 'tenant'),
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
  const openKey = () => {
    setNow(Date.now())
    setDialogError('')
    keyForm.setFieldsValue({
      provider_id: usable[0]?.id,
      max_tokens: 0,
      ttl_minutes: 120,
    })
    setKeyOpen(true)
  }
  const copyText = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value)
      void message.success(msg('已复制到剪贴板'))
    } catch {
      void message.error(msg('复制失败，请手动选择文本复制'))
    }
  }
  const copySecret = async () => {
    if (issued) await copyText(issued.value)
  }

  if (!context.scope.cluster) return <Alert type="info" showIcon title={msg('选择集群后管理 LLM 配置。')} />

  return (
    <section className="grid min-w-0 grid-cols-1 gap-3 [overflow-wrap:anywhere]" data-testid="agentenv-llm-view">
      <div className="flex flex-wrap items-center gap-2">
        <EnvironmentSelect
          environments={environments}
          selectedEnvId={selectedEnvId}
          onChange={(envId) => {
            onSelectEnvironment(envId)
            setIssued(null)
          }}
        />
        <Button
          className="ml-auto"
          icon={<RefreshCw size={14} />}
          loading={providers.isFetching || keys.isFetching}
          onClick={() => {
            if (environments.enabled) void environments.refetch()
            void providers.refetch()
            if (environments.selected) void keys.refetch()
          }}
        >
          {msg('刷新')}
        </Button>
      </div>

      <EnvironmentAlerts
        environments={environments}
        emptyDescription={msg('请先在「运行时实例」页创建环境；环境虚拟 LLM Key 需要绑定一个环境。')}
      />
      {keys.error ? <Alert type="error" showIcon title={msg('虚拟 Key 加载失败')} description={errorMessage(keys.error)} /> : null}
      {providers.error ? (
        <Alert type="error" showIcon title={msg('LLM Provider 加载失败')} description={errorMessage(providers.error)} />
      ) : null}
      <details>
        <summary>{msg('客户端接口和错误排查')}</summary>
        <p>
          {msg(cliHelp)} {msg('流式调用结束后会异步更新用量。')}
        </p>
        <ul>
          <li>{msg('KEY_INACTIVE / KEY_EXPIRED / UNAUTHENTICATED：检查环境虚拟密钥，重新签发并替换客户端配置。')}</li>
          <li>{msg('ENVIRONMENT_UNAVAILABLE：在运行时实例页确认环境未被回收且已就绪。')}</li>
          <li>{msg('TOKEN_QUOTA_EXCEEDED：额度用尽，请环境管理员核对用量与新密钥额度。')}</li>
          <li>{msg('MODEL_NOT_ALLOWED：改用上游目录允许的模型 ID。')}</li>
          <li>{msg('ROUTE_DISABLED / ROUTE_NOT_ENABLED / PROVIDER_DISABLED：请管理员核对协议和启用状态。')}</li>
          <li>{msg('UPSTREAM_ERROR / INVALID_PROVIDER_URL / PROVIDER_UNAVAILABLE：请管理员核对上游地址、连通性与超时。')}</li>
        </ul>
      </details>
      {!canManage() && <Alert type="info" title={msg('由平台管理员或当前租户管理员维护上游，租户管理员需先选择租户。')} />}
      {context.platformAdmin ? (
        <Panel>
          <PanelBody>
            <Section title={msg('全平台小助手基础运行时模板')}>
              {templateError ? <Alert type="error" showIcon title={errorMessage(templateError)} /> : null}
              <div className="flex flex-wrap items-center gap-2">
                <Select
                  aria-label={msg('小助手运行时模板')}
                  className="w-96 min-w-0 max-w-full"
                  placeholder={msg('未设置')}
                  loading={runtimeTemplates.isLoading || assistantSettings.isLoading}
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
      <Panel>
        <PanelBody>
          <Section
            title={msg('上游 LLM Provider')}
            extra={
              <>
                <Button
                  className="ml-auto"
                  type="primary"
                  size="small"
                  icon={<Plus size={13} />}
                  disabled={!canManage()}
                  onClick={() => openProvider()}
                >
                  {msg('新增 Provider')}
                </Button>
              </>
            }
          >
            <StateBlock
              loading={providers.isLoading}
              empty={!providers.isLoading && !providers.error && (providers.data?.items.length ?? 0) === 0}
              emptyText={msg('暂无 LLM Provider')}
              minHeight={140}
            >
              <AgentEnvTable<LLMProvider>
                rowKey="id"
                size="small"
                dataSource={providers.data?.items ?? []}
                pagination={false}
                scroll={{ x: 1150 }}
                columns={[
                  { title: msg('名称'), dataIndex: 'name', width: 150 },
                  {
                    title: msg('客户端协议'),
                    key: 'client_protocols',
                    width: 170,
                    render: (_value, row) => <span className="font-mono">{llmProviderRouteLabel(row)}</span>,
                  },
                  {
                    title: msg('默认上游格式'),
                    dataIndex: 'wire_api',
                    width: 160,
                    render: (value: LLMWireAPI) => wireAPILabel(value),
                  },
                  { title: msg('作用域'), dataIndex: 'scope', width: 100, render: (value: string) => credentialScopeLabel(value) },
                  {
                    title: 'Base URL',
                    dataIndex: 'base_url',
                    minWidth: 240,
                    render: (value: string) => <span className="font-mono">{value}</span>,
                  },
                  {
                    title: msg('默认模型'),
                    key: 'default_model',
                    minWidth: 180,
                    render: (_value, row) => (
                      <div>
                        <div className="font-mono">{row.default_model || row.allowed_models[0] || msg('未设置')}</div>
                        <Typography.Text type="secondary">
                          {msg('共')} {row.models?.length || row.allowed_models.length} {msg('个模型')}
                        </Typography.Text>
                      </div>
                    ),
                  },
                  {
                    title: msg('状态'),
                    dataIndex: 'enabled',
                    width: 90,
                    render: (value: boolean) => <Tag color={value ? 'success' : 'default'}>{value ? msg('启用') : msg('停用')}</Tag>,
                  },
                  {
                    title: msg('操作'),
                    key: 'actions',
                    width: 160,
                    fixed: 'right',
                    render: (_value, row) => (
                      <Space size={0}>
                        <Button
                          type="link"
                          size="small"
                          icon={<Pencil size={13} />}
                          disabled={!canManage(row)}
                          onClick={() => openProvider(row)}
                        >
                          {msg('编辑')}
                        </Button>
                        <Button
                          type="link"
                          danger
                          size="small"
                          disabled={!canManage(row)}
                          icon={<Trash2 size={13} />}
                          onClick={() => setRemoveTarget(row)}
                        >
                          {msg('删除')}
                        </Button>
                      </Space>
                    ),
                  },
                ]}
              />
            </StateBlock>
          </Section>
        </PanelBody>
      </Panel>

      <Panel>
        <PanelBody>
          <Section
            title={msg('环境虚拟 LLM Key')}
            extra={
              <>
                <Button
                  className="ml-auto"
                  type="primary"
                  size="small"
                  icon={<KeyRound size={13} />}
                  disabled={!canIssue}
                  onClick={openKey}
                >
                  {msg('签发虚拟 Key')}
                </Button>
              </>
            }
          >
            <StateBlock
              loading={keys.isLoading}
              empty={!keys.isLoading && (keys.data?.items.length ?? 0) === 0}
              emptyText={msg('暂无虚拟 Key')}
              minHeight={160}
            >
              <AgentEnvTable<LLMVirtualKey>
                rowKey="id"
                size="small"
                pagination={false}
                scroll={{ x: 920 }}
                dataSource={environments.selected ? (keys.data?.items ?? []) : []}
                columns={[
                  {
                    title: 'Key ID',
                    dataIndex: 'id',
                    width: 140,
                    render: (value: string) => <span className="font-mono">{value}</span>,
                  },
                  {
                    title: 'Provider',
                    dataIndex: 'provider_id',
                    width: 160,
                    render: (id: number) => `${providerNames.get(id) || msg('未知')} (#${id})`,
                  },
                  {
                    title: msg('到期时间'),
                    dataIndex: 'expires_at',
                    width: 190,
                    render: (time?: string) => (time ? new Date(time).toLocaleString() : msg('未提供')),
                  },
                  {
                    title: msg('用量'),
                    key: 'usage',
                    width: 130,
                    render: (_value, row) => `${row.used_tokens} / ${row.max_tokens || msg('不限')}`,
                  },
                  {
                    title: msg('状态'),
                    dataIndex: 'status',
                    width: 85,
                    render: (value: string) => keyStatus[value] || statusLabel(value),
                  },
                  {
                    title: msg('操作'),
                    key: 'actions',
                    width: 80,
                    render: (_value, row) => (
                      <Popconfirm
                        title={msg('吊销 {{0}} 的 Key {{1}}？', environments.selected?.name, row.id)}
                        description={msg('{{0}} · 依赖此密钥的请求将中断。', providerNames.get(row.provider_id) || row.provider_id)}
                        okText={msg('确认吊销')}
                        cancelText={msg('取消')}
                        onConfirm={() => revokeKey.mutate(row.id)}
                      >
                        <Button
                          type="link"
                          danger
                          size="small"
                          disabled={row.status !== 'active'}
                          loading={revokeKey.isPending && revokeKey.variables === row.id}
                        >
                          {msg('吊销')}
                        </Button>
                      </Popconfirm>
                    ),
                  },
                ]}
              />
            </StateBlock>
          </Section>
        </PanelBody>
      </Panel>

      <Modal
        open={Boolean(removeTarget)}
        title={msg('删除 Provider') + ' ' + (removeTarget?.name ?? '') + msg('？')}
        okText={msg('确认删除')}
        cancelText={msg('取消')}
        okButtonProps={{ danger: true, disabled: deletionBlocked }}
        confirmLoading={removeProvider.isPending}
        onCancel={() => setRemoveTarget(null)}
        onOk={() => {
          if (removeTarget && !deletionBlocked) removeProvider.mutate(removeTarget.id)
        }}
      >
        {removeTarget && !canManage(removeTarget) ? (
          <Alert type="error" title={msg('工作空间已切换，请关闭后重新核对权限')} />
        ) : usage.error ? (
          <Alert
            type="error"
            title={msg('依赖读取失败')}
            description={errorMessage(usage.error)}
            action={<Button onClick={() => void usage.refetch()}>{msg('重试')}</Button>}
          />
        ) : usage.isFetching ? (
          msg('正在统计所有环境的引用…')
        ) : (
          usage.data && (
            <Alert
              type="warning"
              title={msg(
                '关联模板 {{0}} 个 · 所有环境虚拟 Key {{1}} 个（有效 {{2}} 个）',
                usage.data.templates,
                usage.data.keys,
                usage.data.active_keys,
              )}
              description={
                usage.data.keys
                  ? msg('仍有虚拟 Key 记录，含已吊销或已过期的历史记录。系统保留引用时无法删除，可先停用上游。')
                  : usage.data.templates
                    ? msg('删除后引用此上游的模板无法再签发密钥。建议先改绑。')
                    : msg('删除后无法通过此上游签发新密钥。')
              }
            />
          )
        )}
      </Modal>
      <Modal
        open={providerOpen}
        title={editingProvider ? msg('编辑 Provider：{{0}}', editingProvider.name) : msg('新增上游 LLM Provider')}
        width="min(1040px, 96vw)"
        styles={{ body: { maxHeight: 'calc(100vh - 180px)', overflowY: 'auto' } }}
        destroyOnHidden
        okText={msg('保存')}
        cancelText={msg('取消')}
        confirmLoading={saveProvider.isPending}
        onCancel={() => {
          setProviderOpen(false)
          setEditingProvider(null)
        }}
        onOk={() => providerForm.submit()}
      >
        {dialogError ? <Alert className="mb-3" type="error" showIcon title={dialogError} /> : null}
        <Form form={providerForm} layout="vertical" onFinish={(values) => saveProvider.mutate(values)}>
          <div className="grid gap-3 md:grid-cols-2">
            <Form.Item name="name" label={msg('名称')} rules={[{ required: true, message: msg('请输入名称') }]}>
              <Input />
            </Form.Item>
            <Form.Item name="protocol" label={msg('默认上游协议')}>
              <Select
                options={[{ value: 'openai' }, { value: 'anthropic' }, { value: 'gemini' }]}
                onChange={(value: ProviderForm['protocol']) => providerForm.setFieldValue('wire_api', defaultWireAPI(value))}
              />
            </Form.Item>
            <Form.Item name="scope" label={msg('作用域')}>
              <Select
                disabled={!context.platformAdmin}
                options={[
                  { value: 'platform', label: msg('平台') },
                  { value: 'tenant', label: msg('租户') },
                ]}
              />
            </Form.Item>
            {providerScope === 'tenant' ? (
              <Form.Item name="tenant" label={msg('租户')} rules={[{ required: true, message: msg('请输入租户') }]}>
                <Select disabled={!context.platformAdmin} options={context.scope.tenantOptions} />
              </Form.Item>
            ) : null}
          </div>
          <Form.Item name="base_url" label={msg('默认上游 Base URL')} rules={[{ required: true, message: msg('请输入 Base URL') }]}>
            <Input placeholder="https://api.openai.com" />
          </Form.Item>
          <Form.Item
            name="api_key"
            label={msg('主 API Key')}
            rules={editingProvider ? undefined : [{ required: true, message: msg('请输入 API Key') }]}
            extra={editingProvider ? msg('留空表示保留现有密钥') : undefined}
          >
            <Input.Password autoComplete="new-password" />
          </Form.Item>
          <Form.Item name="wire_api" label={msg('默认上游格式')} rules={[{ required: true, message: msg('请选择上游格式') }]}>
            <Select
              options={wireAPIOptions.filter((item) => {
                if (providerProtocol === 'anthropic') return item.value === 'anthropic-messages'
                if (providerProtocol === 'gemini') return item.value === 'gemini'
                return item.value.startsWith('openai-')
              })}
            />
          </Form.Item>
          <Alert
            className="mb-3"
            type="info"
            title={msg(cliHelp)}
            description={msg('默认目标 {{0}} · {{1}}', primaryBase || '', primaryWire ? wirePaths[primaryWire] : '')}
          />
          <Form.Item label={msg('兼容客户端路由')}>
            <Form.List name="routes">
              {(fields, { add, remove }) => (
                <div className="agentenv-route-editor">
                  {fields.length ? (
                    <div className="agentenv-route-grid agentenv-route-grid-header">
                      <span>{msg('客户端协议')}</span>
                      <span>{msg('上游协议')}</span>
                      <span>{msg('客户端格式')}</span>
                      <span>Base URL</span>
                      <span>{msg('状态')}</span>
                      <span />
                    </div>
                  ) : null}
                  {fields.map((field) => (
                    <div className="agentenv-route-grid" key={field.key}>
                      <Form.Item
                        name={[field.name, 'client_protocol']}
                        rules={[
                          { required: true, message: msg('请选择客户端协议') },
                          {
                            validator: async (_, value) => {
                              if (value === providerProtocol || routes?.some((r, i) => i !== field.name && r?.client_protocol === value))
                                throw new Error(msg('与主协议或其他行重复'))
                            },
                          },
                        ]}
                      >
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
                      <Form.Item name={[field.name, 'upstream_protocol']} rules={[{ required: true, message: msg('请选择上游协议') }]}>
                        <Select
                          options={[
                            { value: 'openai', label: 'OpenAI' },
                            { value: 'anthropic', label: 'Anthropic' },
                            { value: 'gemini', label: 'Gemini' },
                          ]}
                        />
                      </Form.Item>
                      <Form.Item
                        name={[field.name, 'wire_api']}
                        rules={[
                          { required: true, message: msg('请选择客户端格式') },
                          {
                            validator: async (_, value) => {
                              const protocol = routes?.[field.name]?.client_protocol
                              if (protocol && !wireAllowed(protocol, value || '')) throw new Error(msg('客户端格式不匹配'))
                            },
                          },
                        ]}
                        extra={
                          routes?.[field.name] && (
                            <span className="[overflow-wrap:anywhere]">
                              {routes[field.name]?.base_url || primaryBase} · {wirePaths[routes[field.name]!.wire_api]}
                              {routes[field.name]?.upstream_protocol !== routes[field.name]?.client_protocol
                                ? ' ' + msg('· 协议不同，请确认上游支持原始请求')
                                : ''}
                            </span>
                          )
                        }
                      >
                        <Select
                          options={wireAPIOptions.filter((item) =>
                            wireAllowed(routes?.[field.name]?.client_protocol || 'openai', item.value),
                          )}
                        />
                      </Form.Item>
                      <Form.Item name={[field.name, 'base_url']}>
                        <Input className="font-mono" placeholder={msg('默认 Base URL')} />
                      </Form.Item>
                      <Form.Item name={[field.name, 'enabled']}>
                        <Select
                          options={[
                            { value: true, label: msg('启用') },
                            { value: false, label: msg('停用') },
                          ]}
                        />
                      </Form.Item>
                      <Button
                        aria-label={msg('删除兼容路由')}
                        type="text"
                        danger
                        icon={<Trash2 size={14} />}
                        onClick={() => remove(field.name)}
                      />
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
                        upstream_protocol: client,
                        wire_api: defaultWireAPI(client),
                        base_url: providerForm.getFieldValue('base_url') || '',
                        mode: 'passthrough',
                        enabled: true,
                      })
                    }}
                  >
                    {msg('添加兼容路由')}
                  </Button>
                </div>
              )}
            </Form.List>
          </Form.Item>
          <Form.Item
            label={msg('模型目录')}
            required
            extra={msg('仅记录模型能力，不控制 Codex 配置生成；Codex 配置默认生成，代理只透传 /v1/responses，上游需支持该接口。')}
          >
            <Form.List name="models">
              {(fields, { add, remove }) => (
                <div className="agentenv-model-editor">
                  <div className="agentenv-model-grid agentenv-model-grid-header">
                    <span>{msg('菜单显示名')}</span>
                    <span>{msg('实际请求模型')}</span>
                    <span>{msg('上下文窗口')}</span>
                    <span>{msg('最大输出')}</span>
                    <span>{msg('思考等级')}</span>
                    <span title={msg('仅记录模型能力，不控制 Codex 配置生成；上游需支持 /v1/responses')}>{msg('兼容 Responses')}</span>
                    <span />
                  </div>
                  {fields.map((field) => (
                    <div className="agentenv-model-grid" key={field.key}>
                      <Form.Item name={[field.name, 'display_name']} rules={[{ required: true, message: msg('请输入菜单显示名') }]}>
                        <Input placeholder={msg('例如 GLM-5.4')} />
                      </Form.Item>
                      <Form.Item name={[field.name, 'id']} rules={[{ required: true, message: msg('请输入实际模型 ID') }]}>
                        <Input className="font-mono" placeholder="GLM-5.4" />
                      </Form.Item>
                      <Form.Item name={[field.name, 'context_window']}>
                        <InputNumber min={0} step={1024} className="w-full" placeholder="128000" />
                      </Form.Item>
                      <Form.Item name={[field.name, 'max_output_tokens']}>
                        <InputNumber min={0} step={1024} className="w-full" placeholder={msg('可选')} />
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
                      <Form.Item name={[field.name, 'supports_responses']} valuePropName="checked">
                        <Switch aria-label={msg('兼容 Responses')} />
                      </Form.Item>
                      <Button
                        aria-label={msg('删除模型')}
                        type="text"
                        danger
                        icon={<Trash2 size={14} />}
                        disabled={fields.length === 1}
                        onClick={() => {
                          if (providerModels?.[field.name]?.id === providerForm.getFieldValue('default_model'))
                            providerForm.setFieldValue('default_model', undefined)
                          remove(field.name)
                        }}
                      />
                    </div>
                  ))}
                  <Button type="dashed" icon={<Plus size={14} />} onClick={() => add({ id: '', display_name: '' })}>
                    {msg('添加模型')}
                  </Button>
                </div>
              )}
            </Form.List>
          </Form.Item>
          <Form.Item name="default_model" label={msg('默认模型')} rules={[{ required: true, message: msg('请选择默认模型') }]}>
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
          <Form.Item name="enabled" label={msg('启用')}>
            <Select
              options={[
                { value: true, label: msg('启用') },
                { value: false, label: msg('停用') },
              ]}
            />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        open={keyOpen && Boolean(environments.selected)}
        okButtonProps={{ disabled: !canIssue }}
        title={msg('签发环境虚拟 LLM Key')}
        width="min(520px, 96vw)"
        forceRender
        okText={msg('确认签发')}
        cancelText={msg('取消')}
        confirmLoading={issueKey.isPending}
        onCancel={() => setKeyOpen(false)}
        onOk={() => keyForm.submit()}
      >
        {dialogError ? <Alert className="mb-3" type="error" showIcon title={dialogError} /> : null}
        <Alert
          type="info"
          title={`${environments.selected?.name} · ${selectedEnvId}`}
          description={msg('预计到期 {{0}}（不超过环境有效期），Token 配额 {{1}}。', expiry.toLocaleString(), tokens || msg('不限'))}
        />
        <Form form={keyForm} layout="vertical" onFinish={(values) => issueKey.mutate(values)}>
          <Form.Item name="provider_id" label={msg('模型提供方')} rules={[{ required: true, message: msg('请选择模型提供方') }]}>
            <Select
              options={usable.map((item) => ({
                value: item.id,
                label: `${item.name} (${llmProviderRouteLabel(item)})`,
              }))}
            />
          </Form.Item>
          <Form.Item name="max_tokens" label={msg('Token 配额')} extra={msg('0 表示不限制')}>
            <InputNumber min={0} step={100000} className="w-full" />
          </Form.Item>
          <Form.Item name="ttl_minutes" label={msg('有效期（分钟）')} rules={[{ required: true, message: msg('请填写有效期') }]}>
            <InputNumber min={1} max={43200} className="w-full" />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        open={Boolean(issued)}
        title={issued?.title ?? msg('一次性凭据')}
        width="min(720px, 96vw)"
        destroyOnHidden
        footer={null}
        onCancel={() => setIssued(null)}
      >
        <Alert type="warning" showIcon title={msg('请立即复制保存，关闭后将无法再次查看明文凭据。')} className="mb-3" />
        <Input.TextArea className="font-mono" value={issued?.value} autoSize={{ minRows: 8, maxRows: 20 }} readOnly />
        <div className="mt-3 flex justify-end">
          <Space>
            <Button icon={<Copy size={14} />} onClick={() => void copySecret()}>
              {msg('复制')}
            </Button>
            <Button type="primary" onClick={() => setIssued(null)}>
              {msg('我已妥善保存')}
            </Button>
          </Space>
        </div>
      </Modal>
    </section>
  )
}
