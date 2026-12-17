import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Form, Input, InputNumber, Modal, Popconfirm, Select, Space, Tag, message } from 'antd'
import { Link2, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { useState } from 'react'
import type { AgentEnvContext } from '../domain/context'
import { errorMessage } from '../domain/helpers'
import type { GatewayItem, NetworkRouteItem } from '../domain/types'
import { StateBlock } from '../components/StateBlock'
import { Panel, PanelBody, PanelToolbar, SectionTitle } from '@/shell/components/primitives.tsx'
import { AgentEnvTable } from '../components/AgentEnvTable'

interface GatewayForm {
  name: string
  type: 'nodeport' | 'ingress' | 'proxy'
  direction: string
  namespace: string
  target_service_name?: string
  proxy_remote_host?: string
  target_port: number
  node_port?: number
  ingress_host?: string
}

interface RouteForm {
  gateway_id: number
  instance_id?: number
  service_cluster: string
  endpoint: string
  direction: string
  protocol: string
}

export function GatewaysView({ context }: { context: AgentEnvContext }) {
  const queryClient = useQueryClient()
  const [gatewayOpen, setGatewayOpen] = useState(false)
  const [routeOpen, setRouteOpen] = useState(false)
  const [dialogError, setDialogError] = useState('')
  const [gatewayForm] = Form.useForm<GatewayForm>()
  const [routeForm] = Form.useForm<RouteForm>()
  const gatewayType = Form.useWatch('type', gatewayForm)

  const gateways = useQuery({
    queryKey: ['agentenv', 'gateways'],
    queryFn: ({ signal }) => context.api.listGateways({ signal }),
  })
  const routes = useQuery({
    queryKey: ['agentenv', 'networks'],
    queryFn: ({ signal }) => context.api.listNetworks({ signal }),
  })
  const instances = useQuery({
    queryKey: ['agentenv', 'middleware-instances', context.scope.cluster],
    queryFn: ({ signal }) => context.api.listMiddlewareInstances(context.scope.cluster, { signal }),
  })

  const createGateway = useMutation({
    mutationFn: (values: GatewayForm) => {
      const spec: Record<string, unknown> = {
        namespace: values.namespace.trim(),
        target_service_ns: values.namespace.trim(),
        target_port: values.target_port,
      }
      if (values.type === 'proxy') {
        spec.proxy_remote_host = values.proxy_remote_host?.trim()
        spec.proxy_remote_port = values.target_port
        spec.proxy_local_port = values.target_port
      } else {
        spec.target_service_name = values.target_service_name?.trim()
      }
      if (values.type === 'nodeport' && values.node_port) spec.node_port = values.node_port
      if (values.type === 'ingress') spec.ingress_host = values.ingress_host?.trim()
      return context.api.createGateway({
        name: values.name.trim(),
        tenant: context.scope.tenant || undefined,
        project: context.scope.project || undefined,
        type: values.type,
        direction: values.direction,
        source_cluster: context.scope.cluster,
        spec,
      })
    },
    onSuccess: async () => {
      setGatewayOpen(false)
      setDialogError('')
      gatewayForm.resetFields()
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'gateways'] })
      void message.success('网关已创建')
    },
    onError: (error) => setDialogError(errorMessage(error)),
  })
  const deploy = useMutation({
    mutationFn: (gateway: GatewayItem) =>
      context.api.deployGateway(gateway.id, {
        namespace: specString(gateway, 'namespace') || context.scope.namespace || 'default',
        target_service_name: specString(gateway, 'target_service_name'),
        target_service_ns:
          specString(gateway, 'target_service_ns') || specString(gateway, 'namespace') || context.scope.namespace || 'default',
        target_port: specNumber(gateway, 'target_port'),
        node_port: specNumber(gateway, 'node_port'),
        ingress_host: specString(gateway, 'ingress_host'),
        proxy_remote_host: specString(gateway, 'proxy_remote_host'),
        proxy_remote_port: specNumber(gateway, 'proxy_remote_port'),
        proxy_local_port: specNumber(gateway, 'proxy_local_port'),
      }),
    onSuccess: async (_result, gateway) => {
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'gateways'] })
      void message.success(`网关 ${gateway.name} 已部署`)
    },
    onError: (error) => void message.error(errorMessage(error)),
  })
  const undeploy = useMutation({
    mutationFn: (gateway: GatewayItem) =>
      context.api.undeployGateway(gateway.id, {
        namespace: specString(gateway, 'namespace') || context.scope.namespace || 'default',
      }),
    onSuccess: async (_result, gateway) => {
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'gateways'] })
      void message.success(`网关 ${gateway.name} 已下线`)
    },
    onError: (error) => void message.error(errorMessage(error)),
  })
  const removeGateway = useMutation({
    mutationFn: (id: number) => context.api.deleteGateway(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'gateways'] })
      void message.success('网关已删除')
    },
    onError: (error) => void message.error(errorMessage(error)),
  })
  const createRoute = useMutation({
    mutationFn: (values: RouteForm) =>
      context.api.createNetwork({
        gateway_id: values.gateway_id,
        instance_id: values.instance_id || 0,
        service_cluster: values.service_cluster.trim(),
        endpoint: values.endpoint.trim(),
        direction: values.direction,
        protocol: values.protocol,
      }),
    onSuccess: async () => {
      setRouteOpen(false)
      setDialogError('')
      routeForm.resetFields()
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'networks'] })
      void message.success('跨集群路由已创建')
    },
    onError: (error) => setDialogError(errorMessage(error)),
  })
  const activate = useMutation({
    mutationFn: (id: number) =>
      context.api.activateNetwork(id, {
        namespace: context.scope.namespace || undefined,
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'networks'] })
      void message.success('路由已激活')
    },
    onError: (error) => void message.error(errorMessage(error)),
  })
  const removeRoute = useMutation({
    mutationFn: (id: number) => context.api.deleteNetwork(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'networks'] })
      void message.success('路由已删除')
    },
    onError: (error) => void message.error(errorMessage(error)),
  })

  if (!context.scope.cluster) return <Alert type="info" showIcon title="选择集群后管理网关与路由。" />

  const openGateway = () => {
    setDialogError('')
    gatewayForm.setFieldsValue({
      type: 'nodeport',
      direction: 'b_to_a',
      namespace: context.scope.namespace || 'default',
      target_port: 3306,
    })
    setGatewayOpen(true)
  }
  const openRoute = () => {
    setDialogError('')
    routeForm.setFieldsValue({
      gateway_id: gateways.data?.items[0]?.id,
      service_cluster: context.scope.cluster,
      direction: 'b_to_a',
      protocol: 'tcp',
    })
    setRouteOpen(true)
  }

  return (
    <section className="grid min-w-0 gap-3" data-testid="agentenv-gateways-view">
      <Panel>
        <PanelToolbar
          start={<SectionTitle>socat 跨集群网关</SectionTitle>}
          end={
            <>
              <Button icon={<RefreshCw size={14} />} loading={gateways.isFetching} onClick={() => void gateways.refetch()}>
                刷新
              </Button>
              <Button type="primary" icon={<Plus size={14} />} onClick={openGateway}>
                新建网关
              </Button>
            </>
          }
        />
        <PanelBody>
          {gateways.error ? <Alert type="error" showIcon title="网关加载失败" description={errorMessage(gateways.error)} /> : null}
          <StateBlock
            loading={gateways.isLoading}
            empty={!gateways.isLoading && !gateways.error && (gateways.data?.items.length ?? 0) === 0}
            emptyText="暂无网关"
            minHeight={160}
          >
            <AgentEnvTable<GatewayItem>
              rowKey="id"
              size="small"
              dataSource={gateways.data?.items ?? []}
              pagination={false}
              scroll={{ x: 900 }}
              columns={[
                { title: 'ID', dataIndex: 'id', width: 70 },
                { title: '网关名', dataIndex: 'name', minWidth: 150 },
                { title: '类型', dataIndex: 'type', width: 110, render: (value: string) => gatewayTypeLabel(value) },
                { title: '方向', dataIndex: 'direction', width: 120, render: (value: string) => directionLabel(value) },
                {
                  title: '源服务与端口',
                  key: 'target',
                  minWidth: 240,
                  render: (_value, row) => <span className="font-mono">{formatGatewayTarget(row)}</span>,
                },
                {
                  title: '操作',
                  key: 'actions',
                  width: 220,
                  fixed: 'right',
                  render: (_value, row) => (
                    <Space size={0}>
                      <Button
                        type="link"
                        size="small"
                        loading={deploy.isPending && deploy.variables?.id === row.id}
                        disabled={undeploy.isPending && undeploy.variables?.id === row.id}
                        onClick={() => deploy.mutate(row)}
                      >
                        部署
                      </Button>
                      <Button
                        type="link"
                        size="small"
                        loading={undeploy.isPending && undeploy.variables?.id === row.id}
                        disabled={deploy.isPending && deploy.variables?.id === row.id}
                        onClick={() => undeploy.mutate(row)}
                      >
                        下线
                      </Button>
                      <Popconfirm
                        title={`删除网关 ${row.name}？`}
                        okText="删除"
                        cancelText="取消"
                        onConfirm={() => removeGateway.mutate(row.id)}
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
        </PanelBody>
      </Panel>

      <Panel>
        <PanelToolbar
          start={<SectionTitle>跨集群网络路由</SectionTitle>}
          end={
            <>
              <Button icon={<RefreshCw size={14} />} loading={routes.isFetching} onClick={() => void routes.refetch()}>
                刷新
              </Button>
              <Button type="primary" icon={<Link2 size={14} />} onClick={openRoute}>
                新建路由
              </Button>
            </>
          }
        />
        <PanelBody>
          {routes.error ? <Alert type="error" showIcon title="网络路由加载失败" description={errorMessage(routes.error)} /> : null}
          <StateBlock
            loading={routes.isLoading}
            empty={!routes.isLoading && !routes.error && (routes.data?.items.length ?? 0) === 0}
            emptyText="暂无跨集群路由"
            minHeight={160}
          >
            <AgentEnvTable<NetworkRouteItem>
              rowKey="id"
              size="small"
              dataSource={routes.data?.items ?? []}
              pagination={false}
              scroll={{ x: 1000 }}
              columns={[
                { title: '路由 ID', dataIndex: 'id', width: 85 },
                { title: '网关 ID', dataIndex: 'gateway_id', width: 85 },
                { title: '实例 ID', dataIndex: 'instance_id', width: 85 },
                { title: '目标集群', dataIndex: 'service_cluster', width: 140 },
                { title: '方向', dataIndex: 'direction', width: 120, render: (value: string) => directionLabel(value) },
                { title: '端点', dataIndex: 'endpoint', minWidth: 200 },
                {
                  title: '状态',
                  dataIndex: 'status',
                  width: 100,
                  render: (value: string) => (
                    <Tag color={value === 'active' ? 'success' : value === 'failed' ? 'error' : 'warning'}>{routeStatusLabel(value)}</Tag>
                  ),
                },
                {
                  title: '操作',
                  key: 'actions',
                  width: 160,
                  fixed: 'right',
                  render: (_value, row) => (
                    <Space size={0}>
                      <Button
                        type="link"
                        size="small"
                        disabled={row.status === 'active'}
                        loading={activate.isPending && activate.variables === row.id}
                        onClick={() => activate.mutate(row.id)}
                      >
                        {row.status === 'active' ? '已激活' : '激活'}
                      </Button>
                      <Popconfirm
                        title={`删除路由 #${row.id}？`}
                        okText="删除"
                        cancelText="取消"
                        onConfirm={() => removeRoute.mutate(row.id)}
                      >
                        <Button type="link" danger size="small">
                          删除
                        </Button>
                      </Popconfirm>
                    </Space>
                  ),
                },
              ]}
            />
          </StateBlock>
        </PanelBody>
      </Panel>

      <Modal
        open={gatewayOpen}
        title="创建 socat 网关"
        width="min(620px, 96vw)"
        destroyOnHidden
        okText="创建"
        cancelText="取消"
        confirmLoading={createGateway.isPending}
        onCancel={() => setGatewayOpen(false)}
        onOk={() => gatewayForm.submit()}
      >
        {dialogError ? <Alert className="mb-3" type="error" showIcon title={dialogError} /> : null}
        <Form
          form={gatewayForm}
          layout="vertical"
          onFinish={(values) => {
            const messageText = validateGateway(values)
            if (messageText) {
              setDialogError(messageText)
              return
            }
            setDialogError('')
            createGateway.mutate(values)
          }}
        >
          <div className="grid gap-3 md:grid-cols-2">
            <Form.Item name="name" label="网关名称" rules={[{ required: true, message: '请输入网关名称' }]}>
              <Input placeholder="小写 DNS 名称" />
            </Form.Item>
            <Form.Item name="namespace" label="部署命名空间" rules={[{ required: true, message: '请输入命名空间' }]}>
              <Input />
            </Form.Item>
            <Form.Item name="type" label="网关类型">
              <Select
                options={[
                  { value: 'nodeport', label: 'NodePort' },
                  { value: 'ingress', label: 'Ingress' },
                  { value: 'proxy', label: 'Proxy' },
                ]}
              />
            </Form.Item>
            <Form.Item name="direction" label="流量方向">
              <Select
                options={[
                  { value: 'b_to_a', label: 'B → A' },
                  { value: 'a_to_b', label: 'A → B' },
                  { value: 'bidirectional', label: '双向' },
                ]}
              />
            </Form.Item>
            {gatewayType === 'proxy' ? (
              <Form.Item name="proxy_remote_host" label="远端主机" rules={[{ required: true, message: '请输入远端主机' }]}>
                <Input placeholder="192.0.2.21" />
              </Form.Item>
            ) : (
              <Form.Item name="target_service_name" label="目标 Service" rules={[{ required: true, message: '请输入目标 Service' }]}>
                <Input placeholder="mysql" />
              </Form.Item>
            )}
            <Form.Item name="target_port" label="目标端口" rules={[{ required: true, message: '请输入目标端口' }]}>
              <InputNumber min={1} max={65535} className="w-full" />
            </Form.Item>
            {gatewayType === 'nodeport' ? (
              <Form.Item name="node_port" label="指定 NodePort">
                <InputNumber min={30000} max={32767} className="w-full" placeholder="自动分配" />
              </Form.Item>
            ) : null}
            {gatewayType === 'ingress' ? (
              <Form.Item name="ingress_host" label="Ingress Host" rules={[{ required: true, message: '请输入 Ingress Host' }]}>
                <Input placeholder="db.example.local" />
              </Form.Item>
            ) : null}
          </div>
        </Form>
      </Modal>

      <Modal
        open={routeOpen}
        title="创建跨集群网络路由"
        width="min(620px, 96vw)"
        destroyOnHidden
        okText="创建"
        cancelText="取消"
        confirmLoading={createRoute.isPending}
        onCancel={() => setRouteOpen(false)}
        onOk={() => routeForm.submit()}
      >
        {dialogError ? <Alert className="mb-3" type="error" showIcon title={dialogError} /> : null}
        <Form
          form={routeForm}
          layout="vertical"
          onFinish={(values) => {
            if (!values.gateway_id) {
              setDialogError('请选择网关')
              return
            }
            if (!values.service_cluster?.trim() || !values.endpoint?.trim()) {
              setDialogError('目标集群和访问端点不能为空')
              return
            }
            setDialogError('')
            createRoute.mutate(values)
          }}
        >
          <Form.Item name="gateway_id" label="关联网关" rules={[{ required: true, message: '请选择网关' }]}>
            <Select
              options={(gateways.data?.items ?? []).map((item) => ({
                value: item.id,
                label: `#${item.id} ${item.name} (${item.type})`,
              }))}
            />
          </Form.Item>
          <Form.Item name="instance_id" label="关联中间件实例">
            <Select
              allowClear
              options={(instances.data?.items ?? []).map((item) => ({
                value: item.id,
                label: `#${item.id} ${item.name} (${item.cluster}/${item.namespace})`,
              }))}
            />
          </Form.Item>
          <div className="grid gap-3 md:grid-cols-2">
            <Form.Item name="service_cluster" label="目标集群" rules={[{ required: true, message: '请输入目标集群' }]}>
              <Input />
            </Form.Item>
            <Form.Item name="direction" label="方向">
              <Select
                options={[
                  { value: 'b_to_a', label: 'B → A' },
                  { value: 'a_to_b', label: 'A → B' },
                  { value: 'bidirectional', label: '双向' },
                ]}
              />
            </Form.Item>
            <Form.Item name="endpoint" label="访问端点" rules={[{ required: true, message: '请输入访问端点' }]}>
              <Input placeholder="192.0.2.21:31000" />
            </Form.Item>
            <Form.Item name="protocol" label="协议">
              <Select options={[{ value: 'tcp' }, { value: 'http' }, { value: 'https' }]} />
            </Form.Item>
          </div>
        </Form>
      </Modal>
    </section>
  )
}

function specString(gateway: GatewayItem, key: string): string {
  const value = gateway.spec?.[key]
  return typeof value === 'string' ? value : ''
}

function gatewayTypeLabel(type: string): string {
  return type === 'nodeport' ? 'NodePort' : type === 'ingress' ? 'Ingress' : type === 'proxy' ? 'Proxy' : type
}

function directionLabel(direction: string): string {
  return direction === 'b_to_a' ? 'B → A' : direction === 'a_to_b' ? 'A → B' : direction === 'bidirectional' ? '双向' : direction
}

function routeStatusLabel(status: string): string {
  return status === 'active' ? '已激活' : status === 'failed' ? '激活失败' : status === 'pending' ? '待激活' : status
}

function specNumber(gateway: GatewayItem, key: string): number {
  const value = gateway.spec?.[key]
  return typeof value === 'number' ? value : 0
}

function formatGatewayTarget(gateway: GatewayItem): string {
  const namespace = specString(gateway, 'namespace') || '-'
  const target = specString(gateway, 'target_service_name') || specString(gateway, 'proxy_remote_host') || '-'
  const port = specNumber(gateway, 'target_port') || specNumber(gateway, 'proxy_remote_port')
  return `${gateway.source_cluster}/${namespace}/${target}${port ? `:${port}` : ''}`
}

function validateGateway(values: GatewayForm): string {
  if (!values.name?.trim()) return '网关名称不能为空'
  if (!values.namespace?.trim()) return '部署命名空间不能为空'
  if (values.type === 'proxy' && !values.proxy_remote_host?.trim()) return 'Proxy 网关需要远端主机'
  if (values.type !== 'proxy' && !values.target_service_name?.trim()) return '目标 Service 不能为空'
  if (values.type === 'ingress' && !values.ingress_host?.trim()) return 'Ingress 网关需要 Host'
  return ''
}
