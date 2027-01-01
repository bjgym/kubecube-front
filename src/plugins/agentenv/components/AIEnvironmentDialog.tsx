import { useMessage } from '@/shell/i18n/messages'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Form, Input, Modal, Select, message, type FormInstance } from 'antd'
import { useEffect, useRef, useState } from 'react'
import { createAIEnvironment, getAIEnvironmentOptions } from '@/api/agent-environment'
import { ApiError } from '@/api/http'
import { aiEnvironmentTtlChoices } from '@/domain/agent-environment'
import { refreshAIEnvironmentLists } from '../domain/environment-queries'
import { dnsHint, dnsLabel, errorMessage } from '../domain/helpers'

export interface AIEnvironmentAvailability {
  loading: boolean
  available: boolean
  reason?: string
}

export interface AIEnvironmentFormStatus {
  canSubmit: boolean
  pending: boolean
}

export interface AIEnvironmentFormProps {
  cluster: string
  namespaces: string[]
  namespace?: string
  onNamespaceChange?: (namespace: string) => void
  onClose?: () => void
  onAvailabilityChange?: (status: AIEnvironmentAvailability) => void
  onStatusChange?: (status: AIEnvironmentFormStatus) => void
  form?: FormInstance
}

export function AIEnvironmentForm({
  cluster,
  namespaces,
  namespace: controlledNamespace,
  onNamespaceChange,
  onClose,
  onAvailabilityChange,
  onStatusChange,
  form: externalForm,
}: AIEnvironmentFormProps) {
  const msg = useMessage()

  const queryClient = useQueryClient()
  const [internalForm] = Form.useForm()
  const form = externalForm ?? internalForm
  const [internalNamespace, setInternalNamespace] = useState(() => namespaces[0] ?? '')
  const namespace = controlledNamespace !== undefined ? controlledNamespace : internalNamespace
  const setNamespace = (value: string) => {
    if (onNamespaceChange) onNamespaceChange(value)
    if (controlledNamespace === undefined) setInternalNamespace(value)
  }
  const [name, setName] = useState('')
  const [templateId, setTemplateId] = useState<number>()
  const [modelKey, setModelKey] = useState<string>()
  const [duration, setDuration] = useState<number>()
  const options = useQuery({
    queryKey: ['agentenv', 'ai-environment-options', cluster, namespace],
    queryFn: ({ signal }) => getAIEnvironmentOptions({ cluster, namespace }, signal),
    enabled: Boolean(cluster && namespace),
    retry: false,
    refetchOnWindowFocus: false,
  })
  const cause = options.error?.cause
  const denied = cause instanceof ApiError && cause.status === 403
  const data = options.isSuccess ? options.data : undefined
  const templates = data?.templates ?? []
  const template = templates.find((item) => item.id === (templateId ?? data?.defaultTemplateId) && !item.disabled_reason)
  // Different providers can expose the same model name.
  const models = (data?.models ?? []).map((item) => ({
    ...item,
    value: `${item.provider_id}:${item.model}`,
    label: `${item.model} · ${item.provider_name}`,
  }))
  const model =
    template &&
    models.find((item) =>
      modelKey
        ? item.value === modelKey
        : !template.model_required && item.provider_id === template.llm_provider_id && item.model === template.llm_model,
    )
  const modelHint =
    model && modelKey ? msg('手动选择') : template?.model_hint || (model ? msg('使用默认模型') : msg('请选择当前空间可用的模型。'))
  const choices = data ? aiEnvironmentTtlChoices(data.maxTTLSeconds, data.unlimitedAllowed === true) : []
  const defaultDuration =
    data && template ? Math.min(template.default_ttl_minutes * 60 || data.defaultTTLSeconds, data.maxTTLSeconds) : undefined
  // A template may define a lifetime outside the standard presets.
  for (const seconds of [defaultDuration, duration]) {
    if (data && seconds && seconds > 0 && seconds <= data.maxTTLSeconds && !choices.some((item) => item.seconds === seconds)) {
      choices.unshift({ seconds, label: msg('{{0}} 分钟', seconds / 60) })
    }
  }
  const ttlSeconds = choices.find((choice) => choice.seconds === (duration ?? defaultDuration))?.seconds
  const validName = dnsLabel.test(name.trim())
  const canCreate = Boolean(validName && namespaces.includes(namespace) && template && model && ttlSeconds && !options.isFetching)
  const create = useMutation({
    mutationFn: (input: Parameters<typeof createAIEnvironment>[0]) => createAIEnvironment(input),
    onSuccess: () => {
      void refreshAIEnvironmentLists(queryClient, cluster, namespace)
      void message.success(msg('正在准备 AI 工作环境'))
      onClose?.()
    },
    onError: (error) => void message.error(errorMessage(error)),
  })
  const enabledTemplate = templates.some((item) => !item.disabled_reason)
  const modelCount = models.length
  const availabilityRef = useRef(onAvailabilityChange)
  const statusRef = useRef(onStatusChange)
  useEffect(() => {
    availabilityRef.current = onAvailabilityChange
  }, [onAvailabilityChange])
  useEffect(() => {
    statusRef.current = onStatusChange
  }, [onStatusChange])

  useEffect(() => {
    if (!availabilityRef.current) return
    const loading = Boolean(cluster && namespace) && options.isLoading
    const available = options.isSuccess && enabledTemplate && modelCount > 0
    let reason: string | undefined
    if (!namespace) reason = 'namespace'
    else if (options.isError) reason = denied ? 'denied' : 'error'
    else if (options.isSuccess && !enabledTemplate) reason = 'no-templates'
    else if (options.isSuccess && modelCount === 0) reason = 'no-models'
    availabilityRef.current({ loading, available, reason })
  }, [cluster, namespace, options.isLoading, options.isSuccess, options.isError, denied, enabledTemplate, modelCount])

  useEffect(() => {
    statusRef.current?.({ canSubmit: canCreate, pending: create.isPending })
  }, [canCreate, create.isPending])

  const submit = () => {
    if (!canCreate || create.isPending || !template || !model || !ttlSeconds) return
    create.mutate({
      cluster,
      namespace,
      name: name.trim(),
      templateId: template.id,
      llmProviderId: model.provider_id,
      llmModel: model.model,
      ttlSeconds,
    })
  }

  return (
    <Form form={form} layout="vertical" disabled={create.isPending} onFinish={submit}>
      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-weak">
        <span>
          {msg('集群')} <strong>{cluster}</strong>
        </span>
        {namespaces.length === 1 ? (
          <span>
            {msg('命名空间')} <strong>{namespace}</strong>
          </span>
        ) : null}
      </div>
      <Form.Item
        label={msg('环境名称')}
        htmlFor="ai-environment-name"
        required
        validateStatus={name && !validName ? 'error' : undefined}
        help={name && !validName ? msg(dnsHint) : undefined}
      >
        <Input
          id="ai-environment-name"
          aria-label={msg('环境名称')}
          data-test="ai-environment-name"
          value={name}
          placeholder={msg('例如 ai-dev')}
          onChange={(event) => setName(event.target.value)}
        />
      </Form.Item>
      {namespaces.length > 1 ? (
        <Form.Item label={msg('命名空间')} htmlFor="ai-environment-namespace" required>
          <Select
            id="ai-environment-namespace"
            value={namespace || undefined}
            placeholder={msg('请选择命名空间')}
            options={namespaces.map((value) => ({ value, label: value }))}
            onChange={(value) => {
              setNamespace(value)
              setTemplateId(undefined)
              setModelKey(undefined)
              setDuration(undefined)
            }}
          />
        </Form.Item>
      ) : null}
      {options.isError ? (
        <Alert
          type="error"
          showIcon
          className="mb-4"
          title={denied ? msg('当前空间无法创建 AI 工作环境') : msg('无法加载创建选项')}
          description={errorMessage(options.error)}
          action={
            <Button size="small" loading={options.isFetching} onClick={() => void options.refetch()}>
              {msg('重试')}
            </Button>
          }
        />
      ) : data && !enabledTemplate ? (
        <Alert
          type="warning"
          showIcon
          className="mb-4"
          title={msg('暂无可用的环境模板')}
          description={
            templates.length
              ? [...new Set(templates.map((item) => item.disabled_reason))].join(msg('。'))
              : msg('请联系管理员为当前空间配置环境模板。')
          }
        />
      ) : null}
      <Form.Item
        label={msg('环境模板')}
        htmlFor="ai-environment-template"
        required
        extra={
          template ? (
            <div className="mt-1 flex flex-col gap-1 break-all text-xs text-ink-weak">
              {template.description ? <div>{template.description}</div> : null}
              <div>
                {msg('镜像')} {template.runtime_image}
              </div>
              {template.browser_enabled ? <div>{msg('已启用浏览器')}</div> : null}
            </div>
          ) : undefined
        }
      >
        <Select
          id="ai-environment-template"
          aria-label={msg('环境模板')}
          placeholder={namespace ? msg('请选择环境模板') : msg('请先选择命名空间')}
          value={template?.id}
          loading={options.isFetching}
          disabled={!templates.length || create.isPending}
          options={templates.map((item) => ({
            value: item.id,
            label: item.disabled_reason ? `${item.name}（${item.disabled_reason}）` : item.name,
            disabled: Boolean(item.disabled_reason),
          }))}
          onChange={(value) => {
            setTemplateId(value)
            setModelKey(undefined)
          }}
        />
      </Form.Item>
      <Form.Item label={msg('运行模型')} htmlFor="ai-environment-model" required extra={template && models.length ? modelHint : undefined}>
        <Select
          id="ai-environment-model"
          aria-label={msg('运行模型')}
          placeholder={template ? msg('请选择运行模型') : msg('请先选择环境模板')}
          value={model?.value}
          showSearch={{ optionFilterProp: 'label' }}
          disabled={!template || !models.length || create.isPending}
          options={models}
          onChange={setModelKey}
        />
      </Form.Item>
      {data && !models.length && enabledTemplate ? (
        <Alert
          type="warning"
          showIcon
          className="mb-4"
          title={msg('当前空间暂无可用模型')}
          description={msg('请联系管理员在「LLM配置」中为当前空间启用模型。')}
        />
      ) : null}
      <Form.Item
        label={msg('有效期')}
        htmlFor="ai-environment-ttl"
        required
        extra={ttlSeconds && ttlSeconds > 0 ? msg('到期后自动停用并回收运行环境。') : undefined}
      >
        <Select
          id="ai-environment-ttl"
          value={ttlSeconds}
          loading={options.isLoading}
          placeholder={msg('请先选择环境模板')}
          disabled={!template || create.isPending}
          options={choices.map((choice) => ({ value: choice.seconds, label: choice.label }))}
          onChange={setDuration}
        />
      </Form.Item>
    </Form>
  )
}

export function AIEnvironmentDialog({ cluster, namespaces, onClose }: { cluster: string; namespaces: string[]; onClose: () => void }) {
  const msg = useMessage()
  const [form] = Form.useForm()
  const [status, setStatus] = useState<AIEnvironmentFormStatus>({ canSubmit: false, pending: false })

  return (
    <Modal
      open
      title={msg('新建 AI 工作环境')}
      onCancel={onClose}
      onOk={() => form.submit()}
      okText={msg('创建')}
      cancelText={msg('取消')}
      confirmLoading={status.pending}
      okButtonProps={{ disabled: !status.canSubmit }}
      data-test="ai-environment-dialog"
    >
      <AIEnvironmentForm cluster={cluster} namespaces={namespaces} form={form} onClose={onClose} onStatusChange={setStatus} />
    </Modal>
  )
}

export default AIEnvironmentDialog
