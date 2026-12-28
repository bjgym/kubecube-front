import { useMessage } from '@/shell/i18n/messages'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Form, Input, Modal, Popconfirm, Select, Space, Switch, Tag, Tooltip, message } from 'antd'
import { PackagePlus, RefreshCw, Rocket, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { AgentEnvContext } from '../domain/context'
import { errorMessage } from '../domain/helpers'
import { describeKit, matchesKit } from '../domain/kits'
import { middlewareKindLabel, shareScopeLabel } from '../domain/labels'
import type { MiddlewareInstance, MiddlewareTemplate, UpdateInstanceSharingPayload } from '../domain/types'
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
  const msg = useMessage()

  const queryClient = useQueryClient()
  const [selectedTemplate, setSelectedTemplate] = useState<MiddlewareTemplate | null>(null)
  const [preview, setPreview] = useState('')
  const [statusTarget, setStatusTarget] = useState<MiddlewareInstance | null>(null)
  const [filter, setFilter] = useState('')
  const [category, setCategory] = useState<string>()
  const [previewStale, setPreviewStale] = useState(false)
  const [rendering, setRendering] = useState(false)
  const [impact, setImpact] = useState<MiddlewareInstance>()
  const status = useQuery({
    queryKey: ['agentenv', 'middleware-status', statusTarget?.id],
    queryFn: ({ signal }) => context.api.getMiddlewareStatus(statusTarget!.id, { signal }),
    enabled: Boolean(statusTarget),
    retry: false,
    gcTime: 0,
  })
  const statusData = status.data ? { status: status.data, connection: status.data.connection } : null
  const usage = useQuery({
    queryKey: ['agentenv', 'middleware-usage', context.scope.cluster, impact?.id],
    queryFn: ({ signal }) => context.api.getMiddlewareUsage(impact!.id, { signal }),
    enabled: Boolean(impact),
    retry: false,
  })
  function showImpact(row: MiddlewareInstance) {
    const data = usage.data
    return (
      <div className="grid max-w-xs gap-1 [overflow-wrap:anywhere]">
        <span>
          {row.cluster} / {row.namespace} · #{row.id} · {row.shareable ? msg('共享实例') : msg('私有实例')}
        </span>
        <span>{msg('访问可能中断，卸载可能清除独占数据。')}</span>
        {usage.error ? (
          <>
            <span>
              {msg('依赖读取失败 ·')} {errorMessage(usage.error)}
            </span>
            <Button size="small" onClick={() => void usage.refetch()}>
              {msg('重试')}
            </Button>
          </>
        ) : usage.isFetching || !data ? (
          msg('正在读取绑定…')
        ) : (
          <>
            <span>{data.total ? msg('正在使用，共 {{0}} 个绑定，请先解绑再卸载', data.total) : msg('当前无环境绑定')}</span>
            {data.items.map((e) => {
              const params = new URLSearchParams({ cluster: e.cluster, namespace: e.namespace, envId: e.id })
              if (e.tenant) params.set('tenant', e.tenant)
              if (e.project) params.set('project', e.project)
              return (
                <a
                  key={e.id + '/' + e.alias}
                  href={'/control/' + (e.mode === 'app_baseline' ? 'baseline' : 'agentenv') + '/environments?' + params.toString()}
                >
                  {e.name} ({e.id}) · {e.alias}
                </a>
              )
            })}
            {data.total > data.items.length && (
              <span>
                {msg('另有')} {data.total - data.items.length} {msg('个不可见绑定，请联系管理员。')}
              </span>
            )}
          </>
        )}
      </div>
    )
  }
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
  const matched = (templates.data?.items ?? []).filter((t) => matchesKit(t, filter, category))
  const draft = Form.useWatch((values) => values, deployForm)
  const [rendered, setRendered] = useState('')
  const changed = previewStale || Boolean(preview && rendered !== JSON.stringify(draft))
  const refreshInstances = async () => {
    await Promise.all(
      ['middleware-instances', 'middleware-catalog', 'middleware-status'].map((name) =>
        queryClient.invalidateQueries({ queryKey: ['agentenv', name] }),
      ),
    )
  }
  const seed = useMutation({
    mutationFn: () => context.api.seedMiddlewareTemplates(),
    onSuccess: async (result) => {
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'middleware-templates'] })
      if (result.errors?.length)
        void message.warning(msg('已导入 {{0}} 套，失败 {{1}} 套，请查看明细', result.imported, result.errors.length))
      else void message.success(msg('已导入 {{0}} 套模板，排除 {{1}} 套', result.imported, result.skipped))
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
      void message.success(msg('中间件实例已部署。需供其他环境使用时，请在实例列表设置共享范围。'))
      onDeployed?.()
    },
    onError: (error) => setDialogError(errorMessage(error)),
  })
  const reconcile = useMutation({
    mutationFn: (id: number) => context.api.deployMiddlewareInstance(id),
    onSuccess: async () => {
      await refreshInstances()
      void message.success(msg('实例已重新部署'))
    },
    onError: (error) => void message.error(errorMessage(error)),
  })
  const remove = useMutation({
    mutationFn: (id: number) => context.api.deleteMiddlewareInstance(id),
    onSuccess: async () => {
      await refreshInstances()
      void message.success(msg('中间件实例已卸载'))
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
      void message.success(msg('共享配置已更新'))
    },
    onError: (error) => setDialogError(errorMessage(error)),
  })

  const fields = useMemo(
    () => (selectedTemplate?.form_schema ?? []).filter((field) => field.key && field.key !== 'name' && field.key !== 'namespace'),
    [selectedTemplate],
  )

  const openDeploy = (template: MiddlewareTemplate) => {
    setSelectedTemplate(template)
    setPreviewStale(false)
    deployForm.resetFields()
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
    setRendering(true)
    try {
      const values = await deployForm.validateFields()
      const result = await context.api.renderMiddlewareTemplate(selectedTemplate.id, {
        name: values.name.trim(),
        namespace: values.namespace.trim(),
        spec: buildNestedSpec(values.spec ?? {}),
      })
      setPreview(result.manifest)
      setRendered(JSON.stringify(draft))
      setPreviewStale(false)
    } catch (error) {
      if (error instanceof Error) setDialogError(errorMessage(error))
    } finally {
      setRendering(false)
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

  if (!context.scope.cluster) return <Alert type="info" showIcon title={msg('选择集群后加载中间件。')} />

  return (
    <section className="grid min-w-0 grid-cols-1 gap-3" data-testid={`agentenv-middleware-${tab}-view`}>
      <div className="flex flex-wrap items-center gap-2">
        {tab === 'templates' && (
          <>
            <Input
              allowClear
              className="!w-64 max-w-full"
              placeholder={msg('按套件名、用途或协议搜索')}
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
            <Select
              allowClear
              placeholder={msg('全部类别')}
              className="w-44"
              value={category}
              onChange={setCategory}
              options={Array.from(new Set(templates.data?.items.map((t) => t.type))).map((value) => ({
                value,
                label: middlewareKindLabel(value),
              }))}
            />
          </>
        )}
        {tab === 'templates' && context.platformAdmin ? (
          <Button className="ml-auto" icon={<PackagePlus size={14} />} loading={seed.isPending} onClick={() => seed.mutate()}>
            {msg('导入内置套件')}
          </Button>
        ) : null}
        <Button
          className={tab === 'instances' ? 'ml-auto' : undefined}
          icon={<RefreshCw size={14} />}
          loading={tab === 'templates' ? templates.isFetching : instances.isFetching}
          onClick={() => void (tab === 'templates' ? templates.refetch() : instances.refetch())}
        >
          {msg('刷新')}
        </Button>
      </div>
      {tab === 'templates' && !context.platformAdmin && <Alert type="info" title={msg('导入内置套件需联系平台管理员')} />}
      {tab === 'templates' && seed.data && (
        <Alert
          type={seed.data.errors?.length ? 'warning' : 'success'}
          title={msg(
            '成功 {{0}} · 排除 {{1}} · 失败 {{2}}',
            seed.data.imported,
            seed.data.skipped - (seed.data.errors?.length || 0),
            seed.data.errors?.length || 0,
          )}
          description={
            <>
              <div>
                {msg('已导入')} {seed.data.kits?.join(msg('、'))}
              </div>
              <div>
                {msg('排除')} {seed.data.excluded?.join(msg('、'))}
              </div>
              {seed.data.errors?.map((error) => (
                <div key={error}>{error}</div>
              ))}
            </>
          }
        />
      )}
      {tab === 'instances' && <div>{msg('独立部署仅表示无所属环境。流水线需引用运行中且已设置相应共享范围的制品库或镜像库。')}</div>}
      {tab === 'templates' && templates.error ? (
        <Alert type="error" showIcon title={msg('中间件模板加载失败')} description={errorMessage(templates.error)} />
      ) : null}
      {tab === 'instances' && instances.error ? (
        <Alert type="error" showIcon title={msg('中间件实例加载失败')} description={errorMessage(instances.error)} />
      ) : null}

      {tab === 'templates' ? (
        <StateBlock
          loading={templates.isLoading}
          empty={!templates.isLoading && !templates.error && (templates.data?.items.length ?? 0) === 0}
          emptyText={msg('暂无中间件模板，请先导入内置套件')}
        >
          <AgentEnvTable<MiddlewareTemplate>
            rowKey="id"
            size="small"
            dataSource={matched}
            expandable={{
              expandedRowRender: (t) => (
                <div>
                  <div>{describeKit(t).summary}</div>
                  {['image_registry', 'artifact_repository'].includes(t.type) && (
                    <div>{msg('流水线引用条件为实例运行中，并在实例列表开启当前范围共享。')}</div>
                  )}
                  {context.platformAdmin && (
                    <details>
                      <summary>
                        {msg('维护自定义模板 · #')}
                        {t.id}
                      </summary>
                      <p>
                        {msg('在 /api/v1/agentenv/v1/middleware/templates 使用 POST 新建，按 /')}
                        {t.id}{' '}
                        {msg(
                          '使用 GET、PUT 或 DELETE。修改前先保存 GET 结果，修改后核对 ID、版本与渲染差异。部署弹窗的「预览 YAML」仅渲染，不部署。',
                        )}
                      </p>
                      <JsonPreview
                        value={{
                          path: `/${t.id}/render`,
                          method: 'POST',
                          body: { name: t.name, namespace: context.scope.namespace, spec: {} },
                        }}
                      />
                    </details>
                  )}
                </div>
              ),
            }}
            pagination={{ pageSize: 20, hideOnSinglePage: true }}
            scroll={{ x: 900 }}
            columns={[
              { title: msg('套件名'), dataIndex: 'name', minWidth: 180, fixed: 'left' },
              { title: msg('分类'), dataIndex: 'type', width: 130, render: (value: string) => middlewareKindLabel(value) },
              { title: msg('版本'), dataIndex: 'version', width: 90 },
              { title: msg('说明'), dataIndex: 'description', minWidth: 280 },
              {
                title: msg('操作'),
                key: 'actions',
                width: 180,
                fixed: 'right',
                render: (_value, row) => (
                  <Space size={0}>
                    <Button type="link" size="small" icon={<Rocket size={13} />} onClick={() => openDeploy(row)}>
                      {msg('部署')}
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
          emptyText={msg('暂无运行中的中间件实例')}
        >
          <AgentEnvTable<MiddlewareInstance>
            rowKey="id"
            size="small"
            dataSource={instances.data?.items ?? []}
            pagination={{ pageSize: 20, hideOnSinglePage: true }}
            scroll={{ x: 1280 }}
            columns={[
              { title: msg('实例名称'), dataIndex: 'name', minWidth: 180, fixed: 'left' },
              { title: msg('模板'), dataIndex: 'template_name', width: 130 },
              { title: msg('命名空间'), dataIndex: 'namespace', width: 150 },
              {
                title: msg('所属环境'),
                dataIndex: 'owner_env_id',
                width: 150,
                render: (value?: string) => <span className="font-mono">{value || msg('独立部署')}</span>,
              },
              {
                title: msg('状态'),
                dataIndex: 'status',
                width: 105,
                render: (value: string) => <Tag color={value === 'running' ? 'success' : 'warning'}>{statusLabel(value)}</Tag>,
              },
              {
                title: msg('共享状态'),
                key: 'sharing',
                width: 190,
                render: (_value, row) =>
                  row.shareable ? (
                    <Tooltip title={row.share_description || undefined}>
                      <Tag color={toneTagColor('info')}>{msg('允许共享（{{0}}）', shareScopeLabel(row.share_scope || 'tenant'))}</Tag>
                    </Tooltip>
                  ) : (
                    <Tag>{msg('私有')}</Tag>
                  ),
              },
              {
                title: msg('操作'),
                key: 'actions',
                width: 300,
                fixed: 'right',
                render: (_value, row) => (
                  <Space size={0}>
                    <Button type="link" size="small" onClick={() => openSharing(row)}>
                      {msg('共享配置')}
                    </Button>
                    <Button type="link" size="small" onClick={() => setStatusTarget(row)}>
                      {msg('状态与连接')}
                    </Button>
                    <Popconfirm
                      title={msg('重新部署 {{0}}？', row.name)}
                      description={showImpact(row)}
                      onOpenChange={(open) => setImpact(open ? row : undefined)}
                      okButtonProps={{ disabled: impact?.id !== row.id || !usage.data || usage.isFetching || usage.isError }}
                      okText={msg('重新部署')}
                      cancelText={msg('取消')}
                      onConfirm={() => reconcile.mutate(row.id)}
                    >
                      <Button type="link" size="small" loading={reconcile.isPending && reconcile.variables === row.id}>
                        {msg('重新部署')}
                      </Button>
                    </Popconfirm>
                    <Popconfirm
                      title={msg('卸载实例 {{0}}？', row.name)}
                      description={showImpact(row)}
                      onOpenChange={(open) => setImpact(open ? row : undefined)}
                      okButtonProps={{ disabled: impact?.id !== row.id || usage.data?.total !== 0 || usage.isFetching || usage.isError }}
                      okText={msg('卸载')}
                      cancelText={msg('取消')}
                      onConfirm={() => remove.mutate(row.id)}
                    >
                      <Button type="link" danger size="small" icon={<Trash2 size={13} />}>
                        {msg('卸载')}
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
        title={sharingTarget ? msg('共享配置：{{0}}', sharingTarget.name) : msg('共享配置')}
        width="min(560px, 96vw)"
        destroyOnHidden
        okText={msg('保存共享配置')}
        cancelText={msg('取消')}
        confirmLoading={updateSharing.isPending}
        onCancel={() => setSharingTarget(null)}
        onOk={() => sharingForm.submit()}
      >
        {dialogError ? <Alert className="mb-3" type="error" showIcon title={dialogError} /> : null}
        <Form form={sharingForm} layout="vertical" onFinish={(values) => updateSharing.mutate(values)}>
          <Form.Item name="shareable" label={msg('允许其他环境挂载')} valuePropName="checked">
            <Switch />
          </Form.Item>
          <Form.Item name="share_scope" label={msg('共享范围')} rules={[{ required: true, message: msg('请选择共享范围') }]}>
            <Select
              options={[
                { value: 'tenant', label: msg('租户内') },
                { value: 'project', label: msg('项目内') },
                { value: 'cluster', label: msg('集群内（仅平台管理员）'), disabled: !context.platformAdmin },
              ]}
            />
          </Form.Item>
          <Form.Item
            name="share_description"
            label={msg('用途说明')}
            extra={msg('给大模型展示的用途说明，帮助 Agent 选择合适的共享实例。')}
          >
            <Input.TextArea rows={3} placeholder={msg('例如：用于集成测试的共享 Redis 缓存')} />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        open={Boolean(selectedTemplate)}
        title={selectedTemplate ? msg('部署套件：{{0}}', selectedTemplate.name) : msg('部署套件')}
        width="min(760px, 96vw)"
        destroyOnHidden
        okText={msg('立即部署')}
        cancelText={msg('取消')}
        confirmLoading={deploy.isPending}
        okButtonProps={{ disabled: changed || rendering }}
        onCancel={() => {
          setSelectedTemplate(null)
          setPreview('')
          setDialogError('')
        }}
        onOk={() => deployForm.submit()}
        footer={(_, { OkBtn, CancelBtn }) => (
          <>
            <Button loading={rendering} onClick={() => void renderPreview()}>
              {msg('预览 YAML')}
            </Button>
            <CancelBtn />
            <OkBtn />
          </>
        )}
      >
        {dialogError ? <Alert className="mb-3" type="error" showIcon title={dialogError} /> : null}
        {selectedTemplate && <p>{describeKit(selectedTemplate).summary}</p>}
        {changed && <Alert type="warning" title={msg('部署参数已更改，原预览已过时，请刷新 YAML 后再部署。')} />}
        <Form
          onValuesChange={() => {
            if (preview) setPreviewStale(true)
          }}
          form={deployForm}
          layout="vertical"
          onFinish={(values) => {
            if (!changed && !rendering) deploy.mutate({ ...values, spec: buildNestedSpec(values.spec ?? {}) })
          }}
        >
          <div className="grid gap-3 md:grid-cols-2">
            <Form.Item name="name" label={msg('实例名称')} rules={[{ required: true, message: msg('请输入实例名称') }]}>
              <Input placeholder={msg('小写 DNS 名称')} />
            </Form.Item>
            <Form.Item name="namespace" label={msg('命名空间')} rules={[{ required: true, message: msg('请输入命名空间') }]}>
              <Input />
            </Form.Item>
          </div>
          {fields.map((field) => (
            <DynamicField key={field.key} field={field} />
          ))}
        </Form>
        {preview && !changed ? (
          <Panel className="mt-3">
            <PanelBody>
              <Section title={msg('渲染后 YAML')}>
                <JsonPreview value={preview} />
              </Section>
            </PanelBody>
          </Panel>
        ) : null}
      </Modal>

      <Modal
        open={Boolean(statusTarget)}
        title={msg('实例状态与连接信息 · {{0}} (#{{1}})', statusTarget?.name, statusTarget?.id)}
        width="min(760px, 96vw)"
        footer={null}
        destroyOnHidden
        onCancel={() => setStatusTarget(null)}
      >
        {status.isFetching ? (
          <div role="status">{msg('读取中…')}</div>
        ) : status.error ? (
          <Alert
            type="error"
            title={errorMessage(status.error)}
            action={<Button onClick={() => void status.refetch()}>{msg('重试')}</Button>}
          />
        ) : statusData ? (
          <div className="grid min-w-0 gap-3">
            <Alert
              type={statusData.status.live ? 'success' : 'error'}
              showIcon
              title={
                statusData.status.live
                  ? msg('K8s 对象存活 ({{0}}/{{1}})', statusData.status.exist, statusData.status.checked)
                  : msg('未就绪 ({{0}}/{{1}})', statusData.status.exist, statusData.status.checked)
              }
            />
            <JsonPreview value={statusData.connection} empty={msg('暂无连接信息')} />
          </div>
        ) : null}
      </Modal>
    </section>
  )
}
