import { msg, useMessage } from '@/shell/i18n/messages'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, AutoComplete, Button, Checkbox, Form, Input, InputNumber, Modal, Select, Space, Tag, message } from 'antd'
import { deploymentLabel, legacyRoute, listedPorts, routePlan } from '../domain/route-plan'
import { Link2, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { useState } from 'react'
import type { AgentEnvContext } from '../domain/context'
import { errorMessage } from '../domain/helpers'
import { gatewayTypeLabel } from '../domain/labels'
import type { GatewayItem, NetworkRouteItem } from '../domain/types'
import { StateBlock } from '../components/StateBlock'
import { Panel, PanelBody, PanelToolbar, SectionTitle } from '@/shell/components/primitives.tsx'
import { AgentEnvTable } from '../components/AgentEnvTable'

interface GatewayForm {
  name: string
  type: 'nodeport' | 'ingress' | 'proxy'
  direction: string
  source_cluster: string
  target_service_ns?: string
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

type Action = { kind: '下线' | '部署' | '删除网关'; gateway: GatewayItem } | { kind: '激活' | '删除路由'; route: NetworkRouteItem }

export function GatewaysView({ context }: { context: AgentEnvContext }) {
  const msg = useMessage()

  const queryClient = useQueryClient()
  const [gatewayOpen, setGatewayOpen] = useState(false)
  const [routeOpen, setRouteOpen] = useState(false)
  const [dialogError, setDialogError] = useState('')
  const [gatewayForm] = Form.useForm<GatewayForm>()
  const [routeForm] = Form.useForm<RouteForm>()
  const gatewayType = Form.useWatch('type', gatewayForm)
  const serviceNS = Form.useWatch('target_service_ns', gatewayForm)
  const serviceName = Form.useWatch('target_service_name', gatewayForm)
  const cluster = Form.useWatch('source_cluster', gatewayForm)
  const gatewayID = Form.useWatch('gateway_id', routeForm)
  const [editGateway, setEditGateway] = useState<GatewayItem>()
  const [editRoute, setEditRoute] = useState<NetworkRouteItem>()
  const [action, setAction] = useState<{ item: Action; scope: string }>()
  const [legacyChecked, setLegacyChecked] = useState(false)
  const scopeKey = JSON.stringify([context.scope.cluster, context.scope.namespace, context.scope.tenant, context.scope.project])
  const confirm = (item: Action) => {
    setLegacyChecked(false)
    setAction({ item, scope: scopeKey })
  }
  const clusters = useQuery({
    queryKey: ['agentenv', 'clusters'],
    queryFn: ({ signal }) => context.api.listClusters({ signal }),
    enabled: gatewayOpen || routeOpen,
  })
  const namespaces = useQuery({
    queryKey: ['agentenv', 'namespaces', cluster],
    queryFn: ({ signal }) => context.api.listNamespaces(cluster, { signal }),
    enabled: gatewayOpen && Boolean(cluster),
  })
  const services = useQuery({
    queryKey: ['agentenv', 'services', cluster, serviceNS],
    queryFn: ({ signal }) => context.api.listServices(cluster, serviceNS!, { signal }),
    enabled: gatewayOpen && Boolean(cluster && serviceNS) && gatewayType !== 'proxy',
  })
  const options = (values: (string | undefined)[]) =>
    [...new Set(values.filter((s): s is string => Boolean(s)))].map((value) => ({ value, label: value }))
  const clusterOptions = options([context.scope.cluster, ...(clusters.data?.items ?? []).map((item) => item.clusterName)])
  const namespaceOptions = options([
    ...(cluster === context.scope.cluster ? (context.scope.namespaces ?? []) : []),
    ...(namespaces.data?.items ?? []),
  ])
  const ports = listedPorts(services.data?.items.find((item) => item.name === serviceName))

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
  const gatewayByID = (id: number) => gateways.data?.items.find((g) => g.id === id)
  const associated = (id: number) => (routes.data?.items ?? []).filter((r) => r.gateway_id === id)
  const linked = gatewayByID(gatewayID)
  const clearError = (key: string) => (error: unknown) => {
    void queryClient.invalidateQueries({ queryKey: ['agentenv', key] })
    void message.error(errorMessage(error))
  }

  const createGateway = useMutation({
    mutationFn: (values: GatewayForm) => {
      const spec: Record<string, unknown> = {
        namespace: values.namespace.trim(),
        ...(values.type !== 'proxy' ? { target_service_ns: values.target_service_ns?.trim() || values.namespace.trim() } : {}),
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
      const payload = {
        name: values.name.trim(),
        tenant: editGateway ? editGateway.tenant : context.scope.tenant || undefined,
        project: editGateway ? editGateway.project : context.scope.project || undefined,
        description: editGateway?.description,
        type: values.type,
        direction: values.direction,
        source_cluster: values.source_cluster,
        spec,
      }
      return editGateway ? context.api.updateGateway(editGateway.id, payload) : context.api.createGateway(payload)
    },
    onSuccess: async () => {
      setGatewayOpen(false)
      setDialogError('')
      gatewayForm.resetFields()
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'gateways'] })
      void message.success(editGateway ? msg('网关配置已更新，请重新部署') : msg('网关已创建'))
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
      void message.success(msg('网关 {{0}} 已部署', gateway.name))
    },
    onError: clearError('gateways'),
  })
  const undeploy = useMutation({
    mutationFn: (gateway: GatewayItem) =>
      context.api.undeployGateway(
        gateway.id,
        {
          namespace: gateway.deployment?.namespace || specString(gateway, 'namespace'),
        },
        legacyChecked,
      ),
    onSuccess: async (_result, gateway) => {
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'gateways'] })
      void message.success(msg('网关 {{0}} 已下线', gateway.name))
    },
    onError: clearError('gateways'),
  })
  const removeGateway = useMutation({
    mutationFn: (id: number) => context.api.deleteGateway(id, legacyChecked),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'gateways'] })
      void message.success(msg('网关记录已删除，已登记资源清理完成'))
    },
    onError: clearError('gateways'),
  })
  const createRoute = useMutation({
    mutationFn: (values: RouteForm) =>
      editRoute
        ? context.api.updateNetwork(editRoute.id, { endpoint: values.endpoint.trim() })
        : context.api.createNetwork({
            gateway_id: values.gateway_id,
            instance_id: values.instance_id || 0,
            service_cluster: values.service_cluster.trim(),
            endpoint: values.endpoint.trim(),
            direction: linked?.direction || values.direction,
            protocol: values.protocol,
          }),
    onSuccess: async () => {
      setRouteOpen(false)
      setDialogError('')
      routeForm.resetFields()
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'networks'] })
      void message.success(editRoute ? msg('端点记录已修改，运行中的网络配置保持原状') : msg('跨集群路由已创建'))
    },
    onError: (error) => setDialogError(errorMessage(error)),
  })
  const activate = useMutation({
    mutationFn: (row: NetworkRouteItem) =>
      context.api.activateNetwork(row.id, { namespace: routePlan(row, gatewayByID(row.gateway_id)).namespace }),
    onSuccess: async (result) => {
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'networks'] })
      if (result.status === 'active') void message.success(msg('路由已应用，请验证端点连通性'))
      else void message.warning(msg('仅部分方向已应用，请查看状态及失败原因'))
    },
    onError: clearError('networks'),
  })
  const health = useMutation({
    mutationFn: (row: NetworkRouteItem) => context.api.checkNetworkHealth(row.id),
    onSuccess: async (result) => {
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'networks'] })
      const directions = [result.deployments?.primary, result.deployments?.reverse].filter(Boolean)
      if (directions.length > 0 && directions.every((item) => item?.connectivity === 'endpoints_ready'))
        void message.success(msg('已部署方向的 Kubernetes 服务端点均已就绪，业务协议仍需单独验证'))
      else void message.warning(msg('部分方向未就绪或未能核对，请查看各方向的检查时间与原因'))
    },
    onError: clearError('networks'),
  })
  const removeRoute = useMutation({
    mutationFn: (id: number) => context.api.deleteNetwork(id, legacyChecked),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'networks'] })
      void message.success(msg('路由记录已删除，已登记的主向和反向资源清理完成'))
    },
    onError: clearError('networks'),
  })

  if (!context.scope.cluster) return <Alert type="info" showIcon title={msg('选择集群后管理网关与路由。')} />

  const openGateway = (row?: GatewayItem) => {
    setDialogError('')
    gatewayForm.resetFields()
    setEditGateway(row)
    const namespace = row ? specString(row, 'namespace') : context.scope.namespace || 'default'
    gatewayForm.setFieldsValue({
      type: 'nodeport',
      direction: 'b_to_a',
      namespace,
      target_service_ns: namespace,
      source_cluster: context.scope.cluster,
      ...(row
        ? {
            name: row.name,
            type: row.type as GatewayForm['type'],
            source_cluster: row.source_cluster,
            direction: row.direction,
            ...row.spec,
          }
        : {}),
    })
    setGatewayOpen(true)
  }
  const openRoute = (row?: NetworkRouteItem) => {
    setDialogError('')
    routeForm.resetFields()
    setEditRoute(row)
    routeForm.setFieldsValue({
      gateway_id: gateways.data?.items[0]?.id,
      service_cluster: context.scope.cluster,
      direction: 'b_to_a',
      protocol: 'tcp',
      ...(row ?? {}),
    })
    setRouteOpen(true)
  }

  const item = action?.item
  const selectedRoute = item && 'route' in item ? item.route : undefined
  const selectedGateway = item && 'gateway' in item ? item.gateway : undefined
  const source = selectedRoute ? gatewayByID(selectedRoute.gateway_id) : undefined
  const instance = instances.data?.items.find((inst) => inst.id === selectedRoute?.instance_id)
  const historic = Boolean(
    (selectedGateway && !selectedGateway.deployment?.status && item?.kind !== '部署') ||
    (selectedRoute && item?.kind === '删除路由' && legacyRoute(selectedRoute)),
  )
  const busy = deploy.isPending || undeploy.isPending || removeGateway.isPending || activate.isPending || removeRoute.isPending
  const scopeChanged = Boolean(action && action.scope !== scopeKey)
  const execute = async () => {
    if (!item || busy || scopeChanged || (historic && !legacyChecked)) return
    try {
      switch (item.kind) {
        case '下线':
          await undeploy.mutateAsync(item.gateway)
          break
        case '部署':
          await deploy.mutateAsync(item.gateway)
          break
        case '删除网关':
          await removeGateway.mutateAsync(item.gateway.id)
          break
        case '激活':
          await activate.mutateAsync(item.route)
          break
        case '删除路由':
          await removeRoute.mutateAsync(item.route.id)
          break
      }
    } catch {
      /* Mutation handlers refresh the affected rows and report failures. */
    } finally {
      setAction(undefined)
    }
  }
  const directoryErrors = [clusters, namespaces, services].map((query, i) =>
    query.error ? (
      <Alert
        key={i}
        type="warning"
        title={msg('{{0}}目录读取失败，可手填或重试', [msg('集群'), msg('命名空间'), msg('服务')][i])}
        action={<Button onClick={() => void query.refetch()}>{msg('重试')}</Button>}
      />
    ) : null,
  )
  return (
    <section className="grid min-w-0 gap-3" data-testid="agentenv-gateways-view">
      <Modal
        open={Boolean(item)}
        title={item && msg(item.kind)}
        cancelText={msg('取消')}
        okText={historic ? msg('确认已手动清理并继续') : item && msg(item.kind)}
        okButtonProps={{ danger: item?.kind !== '激活' && item?.kind !== '部署', disabled: scopeChanged || (historic && !legacyChecked) }}
        confirmLoading={busy}
        onCancel={() => {
          if (!busy) setAction(undefined)
        }}
        onOk={() => void execute()}
      >
        <div className="grid gap-2 [overflow-wrap:anywhere]">
          {selectedGateway && (
            <>
              <strong>
                {selectedGateway.name} {msg('· 部署到')} {selectedGateway.source_cluster}/
                {selectedGateway.deployment?.namespace || specString(selectedGateway, 'namespace') || context.scope.namespace || 'default'}{' '}
                {msg('· 目标')} {formatGatewayTarget(selectedGateway)}
              </strong>
              <span>{deploymentLabel(selectedGateway.deployment)}</span>
              <span>
                {msg('关联路由')}{' '}
                {associated(selectedGateway.id)
                  .map((r) => '#' + r.id)
                  .join(msg('、')) || msg('无')}
              </span>
            </>
          )}
          {selectedRoute && (
            <>
              <strong>
                {msg('路由 #')}
                {selectedRoute.id} · {routePlan(selectedRoute, source).description}
              </strong>
              {selectedRoute.instance_id > 0 && (
                <span>
                  {msg('实例 #')}
                  {selectedRoute.instance_id} ·{' '}
                  {instance ? instance.cluster + '/' + instance.namespace : msg('不在当前集群列表，请核对原实例')}
                </span>
              )}
              <span>
                {msg('主向')} {deploymentLabel(selectedRoute.deployments?.primary)}
              </span>
              {selectedRoute.deployments?.reverse && (
                <span>
                  {msg('反向')} {deploymentLabel(selectedRoute.deployments.reverse)}
                </span>
              )}
            </>
          )}
          {item && item.kind !== '激活' && item.kind !== '部署' && (
            <Alert
              type="warning"
              title={msg('清理上述已登记的资源，访问将中断。失败后保留记录，可重新清理。')}
              description={item.kind === '下线' ? msg('保留网关配置。') : msg('资源清理成功后删除记录。')}
            />
          )}
          {historic && (
            <Checkbox checked={legacyChecked} onChange={(e) => setLegacyChecked(e.target.checked)}>
              {msg(
                '旧版记录缺少资源清单。我已检查并手动清理历史目标空间中对应的 Services、Deployments 和 Ingresses（含 -reverse）。本次仅更新记录。',
              )}
            </Checkbox>
          )}
          {scopeChanged && <Alert type="error" title={msg('工作空间已切换，请取消后重新核对。')} />}
        </div>
      </Modal>
      <Panel>
        <PanelToolbar
          start={<SectionTitle>{msg('socat 跨集群网关')}</SectionTitle>}
          end={
            <>
              <Button icon={<RefreshCw size={14} />} loading={gateways.isFetching} onClick={() => void gateways.refetch()}>
                {msg('刷新')}
              </Button>
              <Button type="primary" icon={<Plus size={14} />} onClick={() => openGateway()}>
                {msg('新建网关')}
              </Button>
            </>
          }
        />
        <PanelBody>
          {gateways.error ? <Alert type="error" showIcon title={msg('网关加载失败')} description={errorMessage(gateways.error)} /> : null}
          <StateBlock
            loading={gateways.isLoading}
            empty={!gateways.isLoading && !gateways.error && (gateways.data?.items.length ?? 0) === 0}
            emptyText={msg('暂无网关')}
            minHeight={160}
          >
            <AgentEnvTable<GatewayItem>
              rowKey="id"
              size="small"
              dataSource={gateways.data?.items ?? []}
              pagination={false}
              scroll={{ x: 1240 }}
              columns={[
                { title: 'ID', dataIndex: 'id', width: 70 },
                { title: msg('网关名'), dataIndex: 'name', minWidth: 150 },
                { title: msg('类型'), dataIndex: 'type', width: 110, render: (value: string) => gatewayTypeLabel(value) },
                { title: msg('方向'), dataIndex: 'direction', width: 120, render: (value: string) => directionLabel(value) },
                {
                  title: msg('源服务与端口'),
                  key: 'target',
                  minWidth: 240,
                  render: (_value, row) => <span className="font-mono">{formatGatewayTarget(row)}</span>,
                },
                {
                  title: msg('部署记录与关联路由'),
                  width: 300,
                  render: (_, row) => (
                    <div className="whitespace-normal [overflow-wrap:anywhere]">
                      {deploymentLabel(row.deployment)}
                      <div>
                        {associated(row.id)
                          .map((r) => msg('路由 #') + r.id)
                          .join(msg('、')) || msg('无关联路由')}
                      </div>
                    </div>
                  ),
                },
                {
                  title: msg('操作'),
                  key: 'actions',
                  width: 254,
                  fixed: 'right',
                  render: (_value, row) => (
                    <Space size={0}>
                      <Button
                        type="link"
                        size="small"
                        onClick={() => openGateway(row)}
                        disabled={Boolean(row.deployment?.resource_refs?.length || associated(row.id).length)}
                        title={msg('有关联路由或已部署时，请先删除关联路由并下线')}
                      >
                        {msg('修改')}
                      </Button>
                      <Button
                        type="link"
                        size="small"
                        loading={deploy.isPending && deploy.variables?.id === row.id}
                        disabled={undeploy.isPending && undeploy.variables?.id === row.id}
                        onClick={() => confirm({ kind: '部署', gateway: row })}
                      >
                        {msg('部署')}
                      </Button>
                      <Button
                        type="link"
                        size="small"
                        loading={undeploy.isPending && undeploy.variables?.id === row.id}
                        disabled={deploy.isPending && deploy.variables?.id === row.id}
                        onClick={() => confirm({ kind: '下线', gateway: row })}
                      >
                        {msg('下线')}
                      </Button>
                      <Button
                        type="link"
                        danger
                        size="small"
                        disabled={Boolean(associated(row.id).length)}
                        title={msg('有关联路由时，请先删除路由')}
                        icon={<Trash2 size={13} />}
                        onClick={() => confirm({ kind: '删除网关', gateway: row })}
                      >
                        {msg('删除')}
                      </Button>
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
          start={<SectionTitle>{msg('跨集群网络路由')}</SectionTitle>}
          end={
            <>
              <Button icon={<RefreshCw size={14} />} loading={routes.isFetching} onClick={() => void routes.refetch()}>
                {msg('刷新')}
              </Button>
              <Button type="primary" icon={<Link2 size={14} />} onClick={() => openRoute()}>
                {msg('新建路由')}
              </Button>
            </>
          }
        />
        <PanelBody>
          {routes.error ? <Alert type="error" showIcon title={msg('网络路由加载失败')} description={errorMessage(routes.error)} /> : null}
          <StateBlock
            loading={routes.isLoading}
            empty={!routes.isLoading && !routes.error && (routes.data?.items.length ?? 0) === 0}
            emptyText={msg('暂无跨集群路由')}
            minHeight={160}
          >
            <AgentEnvTable<NetworkRouteItem>
              rowKey="id"
              size="small"
              dataSource={routes.data?.items ?? []}
              pagination={false}
              scroll={{ x: 1310 }}
              columns={[
                { title: msg('路由 ID'), dataIndex: 'id', width: 85 },
                { title: msg('网关 ID'), dataIndex: 'gateway_id', width: 85 },
                { title: msg('实例 ID'), dataIndex: 'instance_id', width: 85 },
                {
                  title: msg('源网关、目标空间与端点'),
                  width: 300,
                  render: (_, row) => (
                    <span className="whitespace-normal [overflow-wrap:anywhere]">
                      {routePlan(row, gatewayByID(row.gateway_id)).description}
                    </span>
                  ),
                },
                {
                  title: msg('方向'),
                  width: 115,
                  render: (_, row) => directionLabel(gatewayByID(row.gateway_id)?.direction || row.direction),
                },
                {
                  title: msg('状态'),
                  dataIndex: 'status',
                  width: 300,
                  render: (value: string, row) => (
                    <div className="whitespace-normal [overflow-wrap:anywhere]">
                      <Tag color={value === 'active' ? 'success' : value === 'failed' ? 'error' : 'warning'}>{routeStatusLabel(value)}</Tag>
                      <div>
                        {msg('主向')} {deploymentLabel(row.deployments?.primary)}
                      </div>
                      {row.deployments?.reverse && (
                        <div>
                          {msg('反向')} {deploymentLabel(row.deployments.reverse)}
                        </div>
                      )}
                    </div>
                  ),
                },
                {
                  title: msg('操作'),
                  key: 'actions',
                  width: 298,
                  fixed: 'right',
                  render: (_value, row) => (
                    <Space size={0}>
                      <Button type="link" size="small" onClick={() => openRoute(row)}>
                        {msg('修改')}
                      </Button>
                      <Button
                        type="link"
                        size="small"
                        disabled={row.status === 'active' || row.status === 'cleanup_pending' || !gatewayByID(row.gateway_id)}
                        loading={activate.isPending && activate.variables?.id === row.id}
                        onClick={() => confirm({ kind: '激活', route: row })}
                      >
                        {row.status === 'active' ? msg('已应用') : row.status === 'partial' ? msg('重试反向') : msg('激活')}
                      </Button>
                      <Button
                        type="link"
                        size="small"
                        loading={health.isPending && health.variables?.id === row.id}
                        disabled={busy || row.deployments?.primary?.status !== 'applied' || !['partial', 'active'].includes(row.status)}
                        onClick={() => health.mutate(row)}
                        title={msg('只读取已部署方向的 Kubernetes 服务端点就绪状态')}
                      >
                        {msg('检查端点')}
                      </Button>
                      <Button type="link" danger size="small" onClick={() => confirm({ kind: '删除路由', route: row })}>
                        {row.status === 'cleanup_pending' ? msg('重试清理') : msg('删除')}
                      </Button>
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
        title={editGateway ? msg('修改网关（保存后重新部署生效）') : msg('创建 socat 网关')}
        width="min(620px, 96vw)"
        destroyOnHidden
        okText={editGateway ? msg('保存') : msg('创建')}
        cancelText={msg('取消')}
        confirmLoading={createGateway.isPending}
        onCancel={() => setGatewayOpen(false)}
        onOk={() => gatewayForm.submit()}
      >
        {dialogError ? <Alert className="mb-3" type="error" showIcon title={dialogError} /> : null}
        {directoryErrors}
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
            <Form.Item name="name" label={msg('网关名称')} rules={[{ required: true, message: msg('请输入网关名称') }]}>
              <Input placeholder={msg('小写 DNS 名称')} />
            </Form.Item>
            <Form.Item name="source_cluster" label={msg('网关集群')} rules={[{ required: true }]}>
              <AutoComplete
                options={clusterOptions}
                onChange={() =>
                  gatewayForm.setFieldsValue({
                    namespace: undefined,
                    target_service_ns: undefined,
                    target_service_name: undefined,
                    target_port: undefined,
                  })
                }
              />
            </Form.Item>
            <Form.Item name="namespace" label={msg('部署命名空间')} rules={[{ required: true, message: msg('请输入命名空间') }]}>
              <AutoComplete
                options={namespaceOptions}
                onChange={(value) =>
                  gatewayForm.setFieldsValue({ target_service_ns: value, target_service_name: undefined, target_port: undefined })
                }
              />
            </Form.Item>
            <Form.Item name="type" label={msg('网关类型')}>
              <Select
                onChange={() =>
                  gatewayForm.setFieldsValue({
                    target_service_name: undefined,
                    target_port: undefined,
                    node_port: undefined,
                    ingress_host: undefined,
                    proxy_remote_host: undefined,
                  })
                }
                options={[
                  { value: 'nodeport', label: 'NodePort' },
                  { value: 'ingress', label: 'Ingress' },
                  { value: 'proxy', label: 'Proxy' },
                ]}
              />
            </Form.Item>
            <Form.Item name="direction" label={msg('流量方向')}>
              <Select
                options={[
                  { value: 'b_to_a', label: msg('消费侧 → 服务侧') },
                  { value: 'a_to_b', label: msg('服务侧 → 消费侧') },
                  { value: 'bidirectional', label: msg('双向') },
                ]}
              />
            </Form.Item>
            {gatewayType === 'proxy' ? (
              <Form.Item name="proxy_remote_host" label={msg('远端主机')} rules={[{ required: true, message: msg('请输入远端主机') }]}>
                <Input placeholder="192.0.2.21" />
              </Form.Item>
            ) : (
              <>
                <Form.Item
                  name="target_service_ns"
                  label={msg('Service 命名空间')}
                  extra={msg('支持网关集群内跨空间访问')}
                  rules={[{ required: true }]}
                >
                  <AutoComplete
                    options={namespaceOptions}
                    onChange={() => gatewayForm.setFieldsValue({ target_service_name: undefined, target_port: undefined })}
                  />
                </Form.Item>
                <Form.Item
                  name="target_service_name"
                  label={msg('目标 Service')}
                  rules={[{ required: true, message: msg('请输入目标 Service') }]}
                >
                  <AutoComplete
                    options={options(services.data?.items.map((s) => String(s.name)) ?? [])}
                    onChange={() => gatewayForm.setFieldValue('target_port', undefined)}
                    placeholder="mysql"
                  />
                </Form.Item>
              </>
            )}
            <Form.Item name="target_port" label={msg('目标端口')} rules={[{ required: true, message: msg('请输入目标端口') }]}>
              {ports.length && gatewayType !== 'proxy' ? (
                <Select options={ports.map((port) => ({ value: port, label: 'TCP ' + port }))} />
              ) : (
                <InputNumber min={1} max={65535} className="w-full" />
              )}
            </Form.Item>
            {gatewayType === 'nodeport' ? (
              <Form.Item name="node_port" label={msg('指定 NodePort')}>
                <InputNumber min={30000} max={32767} className="w-full" placeholder={msg('自动分配')} />
              </Form.Item>
            ) : null}
            {gatewayType === 'ingress' ? (
              <Form.Item name="ingress_host" label="Ingress Host" rules={[{ required: true, message: msg('请输入 Ingress Host') }]}>
                <Input placeholder="db.example.local" />
              </Form.Item>
            ) : null}
          </div>
        </Form>
      </Modal>

      <Modal
        open={routeOpen}
        title={editRoute ? msg('修改路由端点记录') : msg('创建跨集群网络路由')}
        width="min(620px, 96vw)"
        destroyOnHidden
        okText={editRoute ? msg('保存') : msg('创建')}
        cancelText={msg('取消')}
        confirmLoading={createRoute.isPending}
        onCancel={() => setRouteOpen(false)}
        onOk={() => routeForm.submit()}
      >
        {dialogError ? <Alert className="mb-3" type="error" showIcon title={dialogError} /> : null}
        {editRoute ? (
          <Alert type="info" title={msg('修改端点仅更新连接信息，不会重新部署。更改集群、协议或方向需要重建路由。')} />
        ) : (
          directoryErrors[0]
        )}
        <Form
          form={routeForm}
          layout="vertical"
          onFinish={(values) => {
            if (!values.gateway_id) {
              setDialogError(msg('请选择网关'))
              return
            }
            if (!values.service_cluster?.trim() || !values.endpoint?.trim()) {
              setDialogError(msg('目标集群和访问端点不能为空'))
              return
            }
            setDialogError('')
            createRoute.mutate(values)
          }}
        >
          <Form.Item name="gateway_id" label={msg('关联网关')} rules={[{ required: true, message: msg('请选择网关') }]}>
            <Select
              disabled={Boolean(editRoute)}
              options={(gateways.data?.items ?? []).map((item) => ({
                value: item.id,
                label: `#${item.id} ${item.name} (${item.type})`,
              }))}
            />
          </Form.Item>
          <Form.Item
            name="instance_id"
            label={msg('关联中间件实例')}
            rules={[{ required: !editRoute && linked?.direction === 'bidirectional', message: msg('双向网关需要中间件实例') }]}
          >
            <Select
              disabled={Boolean(editRoute)}
              allowClear
              options={(instances.data?.items ?? []).map((item) => ({
                value: item.id,
                label: `#${item.id} ${item.name} (${item.cluster}/${item.namespace})`,
              }))}
            />
          </Form.Item>
          <div className="grid gap-3 md:grid-cols-2">
            <Form.Item name="service_cluster" label={msg('目标集群')} rules={[{ required: true, message: msg('请输入目标集群') }]}>
              <AutoComplete disabled={Boolean(editRoute)} options={clusterOptions} />
            </Form.Item>
            <div>
              {msg('按网关方向应用 ·')} {directionLabel(linked?.direction || msg('请选择网关'))}
              <div>
                {msg('部署空间')} {linked ? specString(linked, 'namespace') || msg('默认空间') : '—'}
              </div>
            </div>
            <Form.Item name="endpoint" label={msg('访问端点')} rules={[{ required: true, message: msg('请输入访问端点') }]}>
              <Input placeholder="192.0.2.21:31000" />
            </Form.Item>
            <Form.Item name="protocol" label={msg('协议')}>
              <Select disabled={Boolean(editRoute)} options={[{ value: 'tcp' }, { value: 'http' }, { value: 'https' }]} />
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

function directionLabel(direction: string): string {
  return direction === 'b_to_a'
    ? msg('消费侧 → 服务侧')
    : direction === 'a_to_b'
      ? msg('服务侧 → 消费侧')
      : direction === 'bidirectional'
        ? msg('双向')
        : direction
}

function routeStatusLabel(status: string): string {
  return (
    (
      {
        active: msg('已应用'),
        partial: msg('主向已应用，反向未完成'),
        cleanup_pending: msg('待清理'),
        failed: msg('激活失败'),
        pending: msg('待激活'),
      } as Record<string, string>
    )[status] ?? status
  )
}

function specNumber(gateway: GatewayItem, key: string): number {
  const value = gateway.spec?.[key]
  return typeof value === 'number' ? value : 0
}

function formatGatewayTarget(gateway: GatewayItem): string {
  const namespace = specString(gateway, 'target_service_ns') || specString(gateway, 'namespace') || '-'
  const target = specString(gateway, 'target_service_name') || specString(gateway, 'proxy_remote_host') || '-'
  const port = specNumber(gateway, 'target_port') || specNumber(gateway, 'proxy_remote_port')
  return `${gateway.source_cluster}/${namespace}/${target}${port ? `:${port}` : ''}`
}

function validateGateway(values: GatewayForm): string {
  if (!values.name?.trim()) return msg('网关名称不能为空')
  if (!values.namespace?.trim()) return msg('部署命名空间不能为空')
  if (values.type === 'proxy' && !values.proxy_remote_host?.trim()) return msg('Proxy 网关需要远端主机')
  if (values.type !== 'proxy' && !values.target_service_name?.trim()) return msg('目标 Service 不能为空')
  if (values.type === 'ingress' && !values.ingress_host?.trim()) return msg('Ingress 网关需要 Host')
  return ''
}
