import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Form, Input, InputNumber, Modal, Popconfirm, Select, Space, Switch, Table, Tag, Typography, message } from 'antd'
import { Copy, Plus, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { toneTagColor, type Tone } from '@/shell/components/feedback.tsx'
import { Section } from '@/shell/components/primitives.tsx'
import type { AgentEnvContext } from '../domain/context'
import { errorMessage } from '../domain/helpers'
import { middlewareModeLabel } from '../domain/labels'
import type { DynamicMiddlewareResult, EnvironmentInstance, EnvironmentStatus, MiddlewareBinding } from '../domain/types'
import { buildNestedSpec, DynamicField, middlewareSpecDefaults } from './MiddlewareSpecFields'
import { statusLabel } from '@/domain/status-label'

interface AttachFormValues {
  alias?: string
  mode: 'dedicated' | 'shared_attached'
  template_name?: string
  shared_instance_id?: number
  spec?: Record<string, unknown>
  reset_hook?: string
  wait_ready: boolean
  wait_timeout_sec?: number
}

const originLabels: Record<string, readonly [string, Tone]> = {
  preset: ['预设', 'neutral'],
  create_override: ['创建覆盖', 'info'],
  dynamic: ['动态创建', 'success'],
}

function envPrefix(alias: string): string {
  const normalized = alias
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toUpperCase()
  return `AGENTENV_${normalized || 'MIDDLEWARE'}_*`
}

export function DynamicMiddlewaresPanel({
  context,
  env,
  statusData,
}: {
  context: AgentEnvContext
  env: EnvironmentInstance
  statusData: EnvironmentStatus
}) {
  const queryClient = useQueryClient()
  const [attachOpen, setAttachOpen] = useState(false)
  const [actionError, setActionError] = useState('')
  const [result, setResult] = useState<DynamicMiddlewareResult | null>(null)
  const [attachForm] = Form.useForm<AttachFormValues>()
  const mode = Form.useWatch('mode', attachForm)
  const templateName = Form.useWatch('template_name', attachForm)
  const waitReady = Form.useWatch('wait_ready', attachForm)
  const running = env.status === 'running' && env.runtime_enabled !== false
  const catalog = useQuery({
    queryKey: ['agentenv', 'middleware-catalog', env.id],
    queryFn: ({ signal }) => context.api.getEnvironmentMiddlewareCatalog(env.id, { signal }),
    enabled: running,
  })

  const invalidateMiddlewareQueries = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['agentenv', 'environment-status', env.id] }),
      queryClient.invalidateQueries({ queryKey: ['agentenv', 'environments'] }),
      queryClient.invalidateQueries({ queryKey: ['agentenv', 'middleware-catalog', env.id] }),
      queryClient.invalidateQueries({ queryKey: ['agentenv', 'middleware-instances'] }),
    ])
  }
  const attach = useMutation({
    mutationFn: (values: AttachFormValues) =>
      context.api.attachEnvironmentMiddleware(env.id, {
        alias: values.alias?.trim() || undefined,
        mode: values.mode,
        template_name: values.mode === 'dedicated' ? values.template_name : undefined,
        shared_instance_id: values.mode === 'shared_attached' ? values.shared_instance_id : undefined,
        spec_override: values.mode === 'dedicated' ? buildNestedSpec(values.spec ?? {}) : undefined,
        reset_hook: values.reset_hook?.trim() || undefined,
        wait_ready: values.wait_ready,
        wait_timeout_sec: values.wait_ready ? values.wait_timeout_sec : undefined,
      }),
    onSuccess: async (created) => {
      setResult(created)
      setActionError('')
      await invalidateMiddlewareQueries()
      if (created.ready) void message.success('已挂载且服务就绪，已有终端需手动执行热加载命令')
      else void message.info('已挂载，服务尚未就绪。就绪后请在已有终端执行热加载命令。')
    },
    onError: (error) => setActionError(errorMessage(error)),
  })
  const detach = useMutation({
    mutationFn: (alias: string) => context.api.detachEnvironmentMiddleware(env.id, alias),
    onSuccess: async () => {
      setActionError('')
      await invalidateMiddlewareQueries()
      void message.success('已解除挂载，请重开终端以移除旧变量')
    },
    onError: (error) => setActionError(errorMessage(error)),
  })

  const rows = useMemo(() => {
    const bindings: MiddlewareBinding[] = statusData.environment.bindings?.length
      ? statusData.environment.bindings
      : statusData.middlewares.map((item, index) => ({
          id: index,
          env_id: env.id,
          instance_id: item.instance_id,
          mode: item.mode,
          alias: item.alias,
          injected_env_keys: [],
        }))
    return bindings.map((binding) => ({
      binding,
      middleware: statusData.middlewares.find((item) => item.instance_id === binding.instance_id && item.alias === binding.alias),
    }))
  }, [env.id, statusData])
  const selectedTemplate = catalog.data?.templates.find((item) => item.name === templateName)
  const dynamicFields = (selectedTemplate?.form_schema ?? []).filter(
    (field) => field.key && field.key !== 'name' && field.key !== 'namespace',
  )

  const openAttach = () => {
    const firstTemplate = catalog.data?.templates[0]
    setActionError('')
    setResult(null)
    attachForm.setFieldsValue({
      alias: '',
      mode: 'dedicated',
      template_name: firstTemplate?.name,
      shared_instance_id: catalog.data?.shared_instances[0]?.id,
      spec: middlewareSpecDefaults(firstTemplate?.form_schema ?? []),
      reset_hook: '',
      wait_ready: true,
      wait_timeout_sec: 60,
    })
    setAttachOpen(true)
  }
  const closeAttach = () => {
    setAttachOpen(false)
    setResult(null)
    setActionError('')
  }
  const copyHotReloadCommand = async () => {
    try {
      await navigator.clipboard.writeText('eval "$(agentenv mw env)"')
      void message.success('热加载命令已复制')
    } catch {
      void message.error('复制失败，请手动复制热加载命令')
    }
  }

  return (
    <section className="grid min-w-0 gap-3" data-testid="agentenv-dynamic-middlewares-panel">
      {!running ? <Alert type="info" showIcon title="环境未运行，启动环境后可查看目录并动态挂载中间件。" /> : null}
      {catalog.error ? <Alert type="error" showIcon title="动态中间件目录加载失败" description={errorMessage(catalog.error)} /> : null}
      {actionError && !attachOpen ? <Alert type="error" showIcon title={actionError} /> : null}
      {catalog.data ? (
        <Section
          title="动态中间件配额与策略"
          extra={
            <Button
              type="primary"
              size="small"
              icon={<Plus size={13} />}
              disabled={!running || !catalog.data.policy.enabled}
              onClick={openAttach}
            >
              添加中间件
            </Button>
          }
        >
          <Space size={[6, 6]} wrap>
            <Tag>
              实例数 {catalog.data.quota.used_instances}/{catalog.data.quota.max_instances}
            </Tag>
            <Tag>
              CPU {catalog.data.quota.used_cpu_millicores}/{catalog.data.quota.max_cpu_millicores} m
            </Tag>
            <Tag>
              内存 {catalog.data.quota.used_memory_mb}/{catalog.data.quota.max_memory_mb} MiB
            </Tag>
            <Tag color={catalog.data.policy.enabled ? 'success' : 'default'}>
              动态中间件 {catalog.data.policy.enabled ? '已启用' : '已停用'}
            </Tag>
            <Tag color={catalog.data.policy.allow_pod_self_mutate ? 'success' : 'default'}>
              Pod 自主变更 {catalog.data.policy.allow_pod_self_mutate ? '允许' : '禁止'}
            </Tag>
            <Tag color={catalog.data.policy.allow_shared_attach ? 'success' : 'default'}>
              共享挂载 {catalog.data.policy.allow_shared_attach ? '允许' : '禁止'}
            </Tag>
          </Space>
        </Section>
      ) : null}
      {running && catalog.isLoading ? <Alert type="info" showIcon title="正在加载动态中间件目录与配额..." /> : null}

      <Section
        title="已绑定中间件"
        extra={
          <Button size="small" icon={<Copy size={13} />} onClick={() => void copyHotReloadCommand()}>
            一键复制热加载命令
          </Button>
        }
      >
        <Alert
          className="mb-3"
          type="info"
          showIcon
          title="在已有终端中热加载环境变量"
          description={
            <Space orientation="vertical" size={4}>
              <Typography.Text code copyable={{ text: 'eval "$(agentenv mw env)"' }}>
                eval &quot;$(agentenv mw env)&quot;
              </Typography.Text>
              <Typography.Text type="secondary">也可以执行 source /workspace/.agentenv/middlewares.env</Typography.Text>
            </Space>
          }
        />
        <Table
          size="small"
          rowKey={(row) => `${row.binding.instance_id}-${row.binding.alias}`}
          pagination={false}
          dataSource={rows}
          locale={{ emptyText: '未绑定中间件' }}
          scroll={{ x: 1040 }}
          columns={[
            { title: '别名', dataIndex: ['binding', 'alias'], width: 120, fixed: 'left' },
            {
              title: '来源',
              key: 'origin',
              width: 110,
              render: (_value, row) => {
                const [label, tone] = originLabels[row.binding.origin ?? 'preset']
                return <Tag color={toneTagColor(tone)}>{label}</Tag>
              },
            },
            {
              title: '模式',
              dataIndex: ['binding', 'mode'],
              width: 140,
              render: (value: string) => middlewareModeLabel(value),
            },
            {
              title: '实例名',
              key: 'instance_name',
              minWidth: 170,
              render: (_value, row) => row.middleware?.instance_name || `#${row.binding.instance_id}`,
            },
            {
              title: '状态',
              key: 'status',
              width: 100,
              render: (_value, row) => (
                <Tag color={row.middleware?.live ? 'success' : 'warning'}>
                  {row.middleware?.status ? statusLabel(row.middleware.status) : '未知'}
                </Tag>
              ),
            },
            {
              title: '注入环境变量前缀',
              key: 'env_prefix',
              minWidth: 230,
              render: (_value, row) => <span className="font-mono">{envPrefix(row.binding.alias)}</span>,
            },
            {
              title: '操作',
              key: 'actions',
              width: 90,
              fixed: 'right',
              render: (_value, row) => (
                <Popconfirm
                  title={`卸载中间件 ${row.binding.alias}？`}
                  description={`${row.binding.mode === 'shared_attached' ? '仅解除共享绑定，实例保留' : '将清理独占实例及其资源'} · ${row.middleware?.instance_name || row.binding.instance_id} · ${envPrefix(row.binding.alias)} 将失效。`}
                  okText="确认卸载"
                  cancelText="取消"
                  okButtonProps={{ danger: true }}
                  onConfirm={() => detach.mutate(row.binding.alias)}
                >
                  <Button type="link" danger size="small" icon={<Trash2 size={12} />} disabled={!running}>
                    卸载
                  </Button>
                </Popconfirm>
              ),
            },
          ]}
        />
      </Section>

      <Modal
        open={attachOpen}
        title="添加动态中间件"
        width="min(720px, 96vw)"
        destroyOnHidden
        okText={result ? '完成' : '创建并挂载'}
        cancelText="取消"
        confirmLoading={attach.isPending}
        onCancel={closeAttach}
        onOk={() => {
          if (result) closeAttach()
          else attachForm.submit()
        }}
      >
        {actionError ? <Alert className="mb-3" type="error" showIcon title={actionError} /> : null}
        {result ? (
          <Alert
            type={result.ready ? 'success' : 'warning'}
            showIcon
            title={result.ready ? '中间件已就绪，已有终端需执行下方命令' : '中间件已挂载，资源尚未就绪'}
            description={
              <Space orientation="vertical" size={6}>
                <span>
                  环境变量前缀：<Typography.Text code>{result.env_prefix}</Typography.Text>
                </span>
                <span>
                  热加载命令：<Typography.Text code>{result.source_cmd}</Typography.Text>
                </span>
                {result.message ? <Typography.Text type="secondary">{result.message}</Typography.Text> : null}
              </Space>
            }
          />
        ) : (
          <Form form={attachForm} layout="vertical" onFinish={(values) => attach.mutate(values)}>
            <div className="grid gap-3 md:grid-cols-2">
              <Form.Item name="mode" label="挂载模式" rules={[{ required: true }]}>
                <Select
                  options={[
                    { value: 'dedicated', label: '新建独占实例 (dedicated)' },
                    {
                      value: 'shared_attached',
                      label: '挂载共享实例 (shared_attached)',
                      disabled: !catalog.data?.policy.allow_shared_attach,
                    },
                  ]}
                />
              </Form.Item>
              <Form.Item name="alias" label="别名（可选）">
                <Input placeholder="留空使用模板或实例名称" />
              </Form.Item>
            </div>
            {mode === 'shared_attached' ? (
              <Form.Item name="shared_instance_id" label="共享实例" rules={[{ required: true, message: '请选择共享实例' }]}>
                <Select
                  showSearch
                  optionFilterProp="label"
                  options={(catalog.data?.shared_instances ?? []).map((item) => ({
                    value: item.id,
                    label: `${item.name} · ${item.template_name} · ${item.share_scope}${item.share_description ? ` · ${item.share_description}` : ''}`,
                  }))}
                />
              </Form.Item>
            ) : (
              <Form.Item name="template_name" label="中间件 Kit 模板" rules={[{ required: true, message: '请选择中间件模板' }]}>
                <Select
                  showSearch
                  optionFilterProp="label"
                  options={(catalog.data?.templates ?? []).map((item) => ({
                    value: item.name,
                    label: `${item.name} · ${item.type} ${item.version}${item.description ? ` · ${item.description}` : ''}`,
                  }))}
                  onChange={(value) => {
                    const next = catalog.data?.templates.find((item) => item.name === value)
                    attachForm.setFieldsValue({ spec: middlewareSpecDefaults(next?.form_schema ?? []) })
                  }}
                />
              </Form.Item>
            )}
            {mode !== 'shared_attached' ? dynamicFields.map((field) => <DynamicField key={field.key} field={field} />) : null}
            <Form.Item name="reset_hook" label="Reset Hook（可选）">
              <Input placeholder="环境 Reset 时执行的可选钩子" />
            </Form.Item>
            <div className="grid gap-3 md:grid-cols-2">
              <Form.Item name="wait_ready" label="等待中间件就绪" valuePropName="checked">
                <Switch />
              </Form.Item>
              {waitReady ? (
                <Form.Item name="wait_timeout_sec" label="等待超时（秒）">
                  <InputNumber min={1} max={300} className="w-full" />
                </Form.Item>
              ) : null}
            </div>
          </Form>
        )}
      </Modal>
    </section>
  )
}
