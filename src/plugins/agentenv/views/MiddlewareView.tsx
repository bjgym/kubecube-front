import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Form, Input, InputNumber, Modal, Popconfirm, Segmented, Select, Space, Switch, Table, Tag, message } from 'antd'
import { Eye, PackagePlus, RefreshCw, Rocket, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { AgentEnvContext } from '../domain/context'
import { errorMessage } from '../domain/helpers'
import type { FormField, MiddlewareConnectionInfo, MiddlewareInstance, MiddlewareInstanceStatus, MiddlewareTemplate } from '../domain/types'
import { JsonPreview } from '../components/JsonPreview'
import { StateBlock } from '../components/StateBlock'

type MiddlewareTab = 'templates' | 'instances'

export function MiddlewareView({ context }: { context: AgentEnvContext }) {
  const queryClient = useQueryClient()
  const [tab, setTab] = useState<MiddlewareTab>('templates')
  const [selectedTemplate, setSelectedTemplate] = useState<MiddlewareTemplate | null>(null)
  const [preview, setPreview] = useState('')
  const [statusData, setStatusData] = useState<{
    status: MiddlewareInstanceStatus
    connection?: MiddlewareConnectionInfo
  } | null>(null)
  const [dialogError, setDialogError] = useState('')
  const [deployForm] = Form.useForm<{ name: string; namespace: string; spec: Record<string, unknown> }>()

  const templates = useQuery({
    queryKey: ['agentenv', 'middleware-templates', context.scope.cluster],
    queryFn: ({ signal }) => context.api.listMiddlewareTemplates({ signal }),
  })
  const instances = useQuery({
    queryKey: ['agentenv', 'middleware-instances', context.scope.cluster],
    queryFn: ({ signal }) => context.api.listMiddlewareInstances(context.scope.cluster, { signal }),
    enabled: Boolean(context.scope.cluster),
  })
  const seed = useMutation({
    mutationFn: () => context.api.seedMiddlewareTemplates(),
    onSuccess: async (result) => {
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'middleware-templates'] })
      void message.success(`已导入 ${result.imported} 套模板，跳过 ${result.skipped} 套`)
    },
    onError: (error) => void message.error(errorMessage(error)),
  })
  const deploy = useMutation({
    mutationFn: (values: { name: string; namespace: string; spec: Record<string, unknown> }) =>
      context.api.createMiddlewareInstance({
        name: values.name.trim(),
        template_id: selectedTemplate!.id,
        cluster: context.scope.cluster,
        namespace: values.namespace.trim(),
        tenant: context.scope.tenant || undefined,
        project: context.scope.project || undefined,
        spec: values.spec,
        deploy: true,
      }),
    onSuccess: async () => {
      setSelectedTemplate(null)
      setPreview('')
      setDialogError('')
      setTab('instances')
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'middleware-instances'] })
      void message.success('中间件实例已部署')
    },
    onError: (error) => setDialogError(errorMessage(error)),
  })
  const reconcile = useMutation({
    mutationFn: (id: number) => context.api.deployMiddlewareInstance(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'middleware-instances'] })
      void message.success('实例已重新调谐')
    },
    onError: (error) => void message.error(errorMessage(error)),
  })
  const remove = useMutation({
    mutationFn: (id: number) => context.api.deleteMiddlewareInstance(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'middleware-instances'] })
      void message.success('中间件实例已卸载')
    },
    onError: (error) => void message.error(errorMessage(error)),
  })

  const fields = useMemo(
    () => (selectedTemplate?.form_schema ?? []).filter((field) => field.key && field.key !== 'name' && field.key !== 'namespace'),
    [selectedTemplate],
  )

  const openDeploy = (template: MiddlewareTemplate) => {
    setSelectedTemplate(template)
    setPreview('')
    setDialogError('')
    const defaults: Record<string, unknown> = {}
    for (const field of template.form_schema ?? []) {
      if (!field.key || field.key === 'name' || field.key === 'namespace') continue
      defaults[field.key] = field.default !== undefined ? field.default : field.type === 'int' ? 0 : field.type === 'bool' ? false : ''
    }
    deployForm.setFieldsValue({
      name: template.name,
      namespace: context.scope.namespace || 'default',
      spec: defaults,
    })
  }

  const renderPreview = async () => {
    if (!selectedTemplate) return
    setDialogError('')
    try {
      const values = await deployForm.validateFields()
      const result = await context.api.renderMiddlewareTemplate(selectedTemplate.id, {
        name: values.name.trim(),
        namespace: values.namespace.trim(),
        spec: buildNestedSpec(values.spec ?? {}),
      })
      setPreview(result.manifest)
    } catch (error) {
      if (error instanceof Error) setDialogError(errorMessage(error))
    }
  }

  const showStatus = async (row: MiddlewareInstance) => {
    setDialogError('')
    try {
      const result = await context.api.getMiddlewareStatus(row.id)
      setStatusData({ status: result, connection: result.connection })
    } catch (error) {
      setDialogError(errorMessage(error))
    }
  }

  if (!context.scope.cluster) return <Alert type="info" showIcon title="选择集群后加载中间件中心。" />

  return (
    <section className="agentenv-view" data-testid="agentenv-middleware-view">
      <div className="agentenv-toolbar">
        <Segmented
          value={tab}
          options={[
            { label: `中间件模板（${templates.data?.items.length ?? 0}）`, value: 'templates' },
            { label: `运行实例（${instances.data?.items.length ?? 0}）`, value: 'instances' },
          ]}
          onChange={(value) => setTab(value as MiddlewareTab)}
        />
        <Button className="ml-auto" icon={<PackagePlus size={14} />} loading={seed.isPending} onClick={() => seed.mutate()}>
          导入内置套件
        </Button>
        <Button
          icon={<RefreshCw size={14} />}
          loading={tab === 'templates' ? templates.isFetching : instances.isFetching}
          onClick={() => void (tab === 'templates' ? templates.refetch() : instances.refetch())}
        >
          刷新
        </Button>
      </div>

      {templates.error ? <Alert type="error" showIcon title="中间件模板加载失败" description={errorMessage(templates.error)} /> : null}
      {instances.error ? <Alert type="error" showIcon title="中间件实例加载失败" description={errorMessage(instances.error)} /> : null}

      {tab === 'templates' ? (
        <StateBlock
          loading={templates.isLoading}
          empty={!templates.isLoading && !templates.error && (templates.data?.items.length ?? 0) === 0}
          emptyText="暂无中间件模板，请先导入内置套件"
        >
          <Table<MiddlewareTemplate>
            rowKey="id"
            size="small"
            dataSource={templates.data?.items ?? []}
            pagination={{ pageSize: 20, hideOnSinglePage: true }}
            scroll={{ x: 900 }}
            columns={[
              { title: '套件名', dataIndex: 'name', minWidth: 180, fixed: 'left' },
              { title: '分类', dataIndex: 'type', width: 130 },
              { title: '版本', dataIndex: 'version', width: 90 },
              { title: '说明', dataIndex: 'description', minWidth: 280 },
              {
                title: '操作',
                key: 'actions',
                width: 180,
                fixed: 'right',
                render: (_value, row) => (
                  <Space size={0}>
                    <Button type="link" size="small" icon={<Eye size={13} />} onClick={() => openDeploy(row)}>
                      YAML 预览
                    </Button>
                    <Button type="link" size="small" icon={<Rocket size={13} />} onClick={() => openDeploy(row)}>
                      动态部署
                    </Button>
                  </Space>
                ),
              },
            ]}
          />
        </StateBlock>
      ) : (
        <StateBlock
          loading={instances.isLoading}
          empty={!instances.isLoading && !instances.error && (instances.data?.items.length ?? 0) === 0}
          emptyText="暂无运行中的中间件实例"
        >
          <Table<MiddlewareInstance>
            rowKey="id"
            size="small"
            dataSource={instances.data?.items ?? []}
            pagination={{ pageSize: 20, hideOnSinglePage: true }}
            scroll={{ x: 1030 }}
            columns={[
              { title: '实例名称', dataIndex: 'name', minWidth: 180, fixed: 'left' },
              { title: '模板', dataIndex: 'template_name', width: 130 },
              { title: '命名空间', dataIndex: 'namespace', width: 150 },
              {
                title: '所属环境',
                dataIndex: 'owner_env_id',
                width: 150,
                render: (value?: string) => <span className="agentenv-mono">{value || '共享实例'}</span>,
              },
              {
                title: '状态',
                dataIndex: 'status',
                width: 105,
                render: (value: string) => <Tag color={value === 'running' ? 'success' : 'warning'}>{value}</Tag>,
              },
              {
                title: '操作',
                key: 'actions',
                width: 270,
                fixed: 'right',
                render: (_value, row) => (
                  <Space size={0}>
                    <Button type="link" size="small" onClick={() => void showStatus(row)}>
                      状态与连接
                    </Button>
                    <Button type="link" size="small" loading={reconcile.isPending} onClick={() => reconcile.mutate(row.id)}>
                      Reconcile
                    </Button>
                    <Popconfirm title={`卸载实例 ${row.name}？`} okText="卸载" cancelText="取消" onConfirm={() => remove.mutate(row.id)}>
                      <Button type="link" danger size="small" icon={<Trash2 size={13} />}>
                        卸载
                      </Button>
                    </Popconfirm>
                  </Space>
                ),
              },
            ]}
          />
        </StateBlock>
      )}

      <Modal
        open={Boolean(selectedTemplate)}
        title={selectedTemplate ? `部署套件：${selectedTemplate.name}` : '部署套件'}
        width="min(760px, 96vw)"
        destroyOnHidden
        okText="立即部署"
        cancelText="取消"
        confirmLoading={deploy.isPending}
        onCancel={() => {
          setSelectedTemplate(null)
          setPreview('')
          setDialogError('')
        }}
        onOk={() => deployForm.submit()}
        footer={(_, { OkBtn, CancelBtn }) => (
          <>
            <Button onClick={() => void renderPreview()}>预览 YAML</Button>
            <CancelBtn />
            <OkBtn />
          </>
        )}
      >
        {dialogError ? <Alert className="mb-3" type="error" showIcon title={dialogError} /> : null}
        <Form
          form={deployForm}
          layout="vertical"
          onFinish={(values) => deploy.mutate({ ...values, spec: buildNestedSpec(values.spec ?? {}) })}
        >
          <div className="agentenv-grid agentenv-grid-2">
            <Form.Item name="name" label="实例名称" rules={[{ required: true, message: '请输入实例名称' }]}>
              <Input placeholder="小写 DNS 名称" />
            </Form.Item>
            <Form.Item name="namespace" label="命名空间" rules={[{ required: true, message: '请输入命名空间' }]}>
              <Input />
            </Form.Item>
          </div>
          {fields.map((field) => (
            <DynamicField key={field.key} field={field} />
          ))}
        </Form>
        {preview ? (
          <section className="agentenv-section mt-3">
            <h3 className="agentenv-section-title">渲染后 YAML</h3>
            <JsonPreview value={preview} />
          </section>
        ) : null}
      </Modal>

      <Modal
        open={Boolean(statusData)}
        title="实例状态与连接信息"
        width="min(760px, 96vw)"
        footer={null}
        destroyOnHidden
        onCancel={() => setStatusData(null)}
      >
        {statusData ? (
          <div className="agentenv-view">
            <Alert
              type={statusData.status.live ? 'success' : 'error'}
              showIcon
              title={
                statusData.status.live
                  ? `K8s 对象存活 (${statusData.status.exist}/${statusData.status.checked})`
                  : `未就绪 (${statusData.status.exist}/${statusData.status.checked})`
              }
            />
            <JsonPreview value={statusData.connection} empty="暂无连接信息" />
          </div>
        ) : null}
      </Modal>
    </section>
  )
}

function DynamicField({ field }: { field: FormField }) {
  return (
    <Form.Item
      name={['spec', field.key]}
      label={field.label || field.key}
      rules={field.required ? [{ required: true, message: `请输入 ${field.label || field.key}` }] : undefined}
      extra={field.help}
    >
      {field.type === 'int' ? (
        <InputNumber className="w-full" />
      ) : field.type === 'bool' ? (
        <Switch />
      ) : field.type === 'select' ? (
        <Select options={(field.options ?? []).map((value) => ({ value, label: value }))} />
      ) : (
        <Input type={field.type === 'secret' ? 'password' : 'text'} />
      )}
    </Form.Item>
  )
}

function buildNestedSpec(spec: Record<string, unknown>): Record<string, unknown> {
  const output: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(spec)) {
    if (!key.includes('.')) {
      output[key] = value
      continue
    }
    const [group, child] = key.split('.', 2)
    const bucket = (output[group!] as Record<string, unknown> | undefined) ?? {}
    bucket[child!] = value
    output[group!] = bucket
  }
  return output
}
