import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Form, Input, Modal, Popconfirm, Select, Space, Switch, Tag, Tooltip, message } from 'antd'
import { PackagePlus, RefreshCw, Rocket, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { AgentEnvContext } from '../domain/context'
import { errorMessage } from '../domain/helpers'
import { middlewareKindLabel, shareScopeLabel } from '../domain/labels'
import type {
  MiddlewareConnectionInfo,
  MiddlewareInstance,
  MiddlewareInstanceStatus,
  MiddlewareTemplate,
  UpdateInstanceSharingPayload,
} from '../domain/types'
import { statusLabel } from '@/domain/status-label'
import { JsonPreview } from '../components/JsonPreview'
import { StateBlock } from '../components/StateBlock'
import { toneTagColor } from '@/shell/components/feedback.tsx'
import { Panel, PanelBody, Section } from '@/shell/components/primitives.tsx'
import { AgentEnvTable } from '../components/AgentEnvTable'
import { buildNestedSpec, DynamicField, middlewareSpecDefaults } from '../components/MiddlewareSpecFields'

type MiddlewareTab = 'templates' | 'instances'

export function MiddlewareTemplatesView({ context, onDeployed }: { context: AgentEnvContext; onDeployed: () => void }) {
  return <MiddlewareView context={context} tab="templates" onDeployed={onDeployed} />
}

export function MiddlewareInstancesView({ context }: { context: AgentEnvContext }) {
  return <MiddlewareView context={context} tab="instances" />
}

function MiddlewareView({ context, tab, onDeployed }: { context: AgentEnvContext; tab: MiddlewareTab; onDeployed?: () => void }) {
  const queryClient = useQueryClient()
  const [selectedTemplate, setSelectedTemplate] = useState<MiddlewareTemplate | null>(null)
  const [preview, setPreview] = useState('')
  const [statusData, setStatusData] = useState<{
    status: MiddlewareInstanceStatus
    connection?: MiddlewareConnectionInfo
  } | null>(null)
  const [dialogError, setDialogError] = useState('')
  const [sharingTarget, setSharingTarget] = useState<MiddlewareInstance | null>(null)
  const [deployForm] = Form.useForm<{ name: string; namespace: string; spec: Record<string, unknown> }>()
  const [sharingForm] = Form.useForm<UpdateInstanceSharingPayload>()

  const templates = useQuery({
    queryKey: ['agentenv', 'middleware-templates', context.scope.cluster],
    queryFn: ({ signal }) => context.api.listMiddlewareTemplates({ signal }),
    enabled: tab === 'templates',
  })
  const instances = useQuery({
    queryKey: ['agentenv', 'middleware-instances', context.scope.cluster],
    queryFn: ({ signal }) => context.api.listMiddlewareInstances(context.scope.cluster, { signal }),
    enabled: tab === 'instances' && Boolean(context.scope.cluster),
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
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'middleware-instances'] })
      void message.success('中间件实例已部署')
      onDeployed?.()
    },
    onError: (error) => setDialogError(errorMessage(error)),
  })
  const reconcile = useMutation({
    mutationFn: (id: number) => context.api.deployMiddlewareInstance(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'middleware-instances'] })
      void message.success('实例已重新部署')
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
  const updateSharing = useMutation({
    mutationFn: (values: UpdateInstanceSharingPayload) =>
      context.api.updateMiddlewareInstanceSharing(sharingTarget!.id, {
        shareable: values.shareable,
        share_scope: values.share_scope,
        share_description: values.share_description?.trim() || undefined,
      }),
    onSuccess: async () => {
      setSharingTarget(null)
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'middleware-instances'] })
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'middleware-catalog'] })
      void message.success('共享配置已更新')
    },
    onError: (error) => setDialogError(errorMessage(error)),
  })

  const fields = useMemo(
    () => (selectedTemplate?.form_schema ?? []).filter((field) => field.key && field.key !== 'name' && field.key !== 'namespace'),
    [selectedTemplate],
  )

  const openDeploy = (template: MiddlewareTemplate) => {
    setSelectedTemplate(template)
    setPreview('')
    setDialogError('')
    deployForm.setFieldsValue({
      name: template.name,
      namespace: context.scope.namespace || 'default',
      spec: middlewareSpecDefaults(template.form_schema ?? []),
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

  const openSharing = (row: MiddlewareInstance) => {
    setDialogError('')
    sharingForm.setFieldsValue({
      shareable: Boolean(row.shareable),
      share_scope: row.share_scope ?? 'tenant',
      share_description: row.share_description ?? '',
    })
    setSharingTarget(row)
  }

  if (!context.scope.cluster) return <Alert type="info" showIcon title="选择集群后加载中间件。" />

  return (
    <section className="grid min-w-0 gap-3" data-testid={`agentenv-middleware-${tab}-view`}>
      <div className="flex flex-wrap items-center gap-2">
        {tab === 'templates' ? (
          <Button className="ml-auto" icon={<PackagePlus size={14} />} loading={seed.isPending} onClick={() => seed.mutate()}>
            导入内置套件
          </Button>
        ) : null}
        <Button
          className={tab === 'instances' ? 'ml-auto' : undefined}
          icon={<RefreshCw size={14} />}
          loading={tab === 'templates' ? templates.isFetching : instances.isFetching}
          onClick={() => void (tab === 'templates' ? templates.refetch() : instances.refetch())}
        >
          刷新
        </Button>
      </div>

      {tab === 'templates' && templates.error ? (
        <Alert type="error" showIcon title="中间件模板加载失败" description={errorMessage(templates.error)} />
      ) : null}
      {tab === 'instances' && instances.error ? (
        <Alert type="error" showIcon title="中间件实例加载失败" description={errorMessage(instances.error)} />
      ) : null}

      {tab === 'templates' ? (
        <StateBlock
          loading={templates.isLoading}
          empty={!templates.isLoading && !templates.error && (templates.data?.items.length ?? 0) === 0}
          emptyText="暂无中间件模板，请先导入内置套件"
        >
          <AgentEnvTable<MiddlewareTemplate>
            rowKey="id"
            size="small"
            dataSource={templates.data?.items ?? []}
            pagination={{ pageSize: 20, hideOnSinglePage: true }}
            scroll={{ x: 900 }}
            columns={[
              { title: '套件名', dataIndex: 'name', minWidth: 180, fixed: 'left' },
              { title: '分类', dataIndex: 'type', width: 130, render: (value: string) => middlewareKindLabel(value) },
              { title: '版本', dataIndex: 'version', width: 90 },
              { title: '说明', dataIndex: 'description', minWidth: 280 },
              {
                title: '操作',
                key: 'actions',
                width: 180,
                fixed: 'right',
                render: (_value, row) => (
                  <Space size={0}>
                    <Button type="link" size="small" icon={<Rocket size={13} />} onClick={() => openDeploy(row)}>
                      部署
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
          <AgentEnvTable<MiddlewareInstance>
            rowKey="id"
            size="small"
            dataSource={instances.data?.items ?? []}
            pagination={{ pageSize: 20, hideOnSinglePage: true }}
            scroll={{ x: 1280 }}
            columns={[
              { title: '实例名称', dataIndex: 'name', minWidth: 180, fixed: 'left' },
              { title: '模板', dataIndex: 'template_name', width: 130 },
              { title: '命名空间', dataIndex: 'namespace', width: 150 },
              {
                title: '所属环境',
                dataIndex: 'owner_env_id',
                width: 150,
                render: (value?: string) => <span className="font-mono">{value || '共享实例'}</span>,
              },
              {
                title: '状态',
                dataIndex: 'status',
                width: 105,
                render: (value: string) => <Tag color={value === 'running' ? 'success' : 'warning'}>{statusLabel(value)}</Tag>,
              },
              {
                title: '共享状态',
                key: 'sharing',
                width: 190,
                render: (_value, row) =>
                  row.shareable ? (
                    <Tooltip title={row.share_description || undefined}>
                      <Tag color={toneTagColor('info')}>允许共享（{shareScopeLabel(row.share_scope || 'tenant')}）</Tag>
                    </Tooltip>
                  ) : (
                    <Tag>私有</Tag>
                  ),
              },
              {
                title: '操作',
                key: 'actions',
                width: 300,
                fixed: 'right',
                render: (_value, row) => (
                  <Space size={0}>
                    <Button type="link" size="small" onClick={() => openSharing(row)}>
                      共享配置
                    </Button>
                    <Button type="link" size="small" onClick={() => void showStatus(row)}>
                      状态与连接
                    </Button>
                    <Button
                      type="link"
                      size="small"
                      loading={reconcile.isPending && reconcile.variables === row.id}
                      onClick={() => reconcile.mutate(row.id)}
                    >
                      重新部署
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
        open={Boolean(sharingTarget)}
        title={sharingTarget ? `共享配置：${sharingTarget.name}` : '共享配置'}
        width="min(560px, 96vw)"
        destroyOnHidden
        okText="保存共享配置"
        cancelText="取消"
        confirmLoading={updateSharing.isPending}
        onCancel={() => setSharingTarget(null)}
        onOk={() => sharingForm.submit()}
      >
        {dialogError ? <Alert className="mb-3" type="error" showIcon title={dialogError} /> : null}
        <Form form={sharingForm} layout="vertical" onFinish={(values) => updateSharing.mutate(values)}>
          <Form.Item name="shareable" label="允许其他环境挂载" valuePropName="checked">
            <Switch />
          </Form.Item>
          <Form.Item name="share_scope" label="共享范围" rules={[{ required: true, message: '请选择共享范围' }]}>
            <Select
              options={[
                { value: 'tenant', label: '租户内' },
                { value: 'project', label: '项目内' },
                { value: 'cluster', label: '集群内（仅平台管理员）', disabled: !context.platformAdmin },
              ]}
            />
          </Form.Item>
          <Form.Item name="share_description" label="用途说明" extra="给大模型展示的用途说明，帮助 Agent 选择合适的共享实例。">
            <Input.TextArea rows={3} placeholder="例如：用于集成测试的共享 Redis 缓存" />
          </Form.Item>
        </Form>
      </Modal>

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
          <div className="grid gap-3 md:grid-cols-2">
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
          <Panel className="mt-3">
            <PanelBody>
              <Section title="渲染后 YAML">
                <JsonPreview value={preview} />
              </Section>
            </PanelBody>
          </Panel>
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
          <div className="grid min-w-0 gap-3">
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
