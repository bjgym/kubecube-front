import { msg, useMessage } from '@/shell/i18n/messages'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Alert,
  Button,
  Drawer,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Segmented,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Timeline,
  Typography,
  message,
} from 'antd'
import { CircleStop, Eye, FileText, Play, RefreshCw, RotateCcw, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { AgentEnvContext } from '../domain/context'
import { endpointPrimaryUrl } from '../domain/baseline'
import { errorMessage } from '../domain/helpers'
import { gatewayTypeLabel, pipelineScopeLabel } from '../domain/labels'
import type {
  ApplicationBlueprint,
  AppEnvironmentService,
  CreateAppEnvironmentPayload,
  EnvironmentInstance,
  ExposedEndpoint,
  PipelineRunStageStatus,
} from '../domain/types'
import { AgentEnvTable } from '../components/AgentEnvTable'
import { StateBlock } from '../components/StateBlock'
import { JsonPreview } from '../components/JsonPreview'
import { statusLabel } from '@/domain/status-label'
import { toneTagColor, toneTimelineColor, type Tone } from '@/shell/components/feedback.tsx'
import { Panel, PanelBody, Section, ViewHeader } from '@/shell/components/primitives.tsx'

interface CreateAppEnvironmentForm {
  app_id: number
  name: string
  namespace: string
  isolation_mode: 'dedicated_ns' | 'space_shared'
  ttl_minutes: number
  enable_runtime: boolean
  gateway_type: 'nodeport' | 'ingress'
  ingress_host_prefix?: string
  node_port?: number
  branch_overrides?: Record<string, string>
}

interface RebuildForm {
  branch?: string
}

import { runActive } from '../domain/targets'
function RuntimeState({ env, context }: { env: EnvironmentInstance; context: AgentEnvContext }) {
  const msg = useMessage()

  const status = useQuery({
    queryKey: ['agentenv', 'environment-status', env.id],
    queryFn: ({ signal }) => context.api.getEnvironmentStatus(env.id, { signal }),
    enabled: Boolean(env.runtime_enabled),
    refetchInterval: 10000,
  })
  if (!env.runtime_enabled) return <Tag>{msg('休眠')}</Tag>
  const current = status.data?.runtime
  if (status.error || env.status === 'failed')
    return (
      <Tag color="error">
        {msg('异常 ·')} {status.error ? errorMessage(status.error) : env.status_message}
      </Tag>
    )
  return current?.ready && current.envd_ok ? (
    <Tag color="success">{msg('已就绪')}</Tag>
  ) : (
    <Tag color="processing">
      {msg('启动中')} {current?.message}
    </Tag>
  )
}
function toggleRuntime(env: EnvironmentInstance, action: () => void) {
  if (!env.runtime_enabled) {
    action()
    return
  }
  Modal.confirm({
    title: msg('休眠 {{0}} 的伴生运行时？', env.name),
    content: msg('运行时缩至零副本，终端与正在执行的 AI 任务将中断。业务服务和数据库继续运行。'),
    okText: msg('确认休眠'),
    cancelText: msg('取消'),
    onOk: action,
  })
}
function RemovalImpact({ context, env }: { context: AgentEnvContext; env: EnvironmentInstance }) {
  const msg = useMessage()

  const runs = useQuery({
    queryKey: ['agentenv', 'baseline', 'pipeline-runs', env.id],
    queryFn: ({ signal }) => context.api.listPipelineRuns({ envId: env.id }, { signal }),
    refetchOnMount: 'always',
  })
  return (
    <div>
      {env.cluster} / {env.namespace} · {env.id}
      <br />
      {msg('业务服务、独占中间件、入口与伴生运行时将被清理，共享中间件仅解绑。')}
      {env.isolation_mode === 'dedicated_ns' ? msg('独占空间一并回收。') : msg('共享空间保留。')}
      <br />
      {msg('可能中断的流水线 ·')}{' '}
      {runs.data?.items
        .filter(runActive)
        .map((r) => r.id)
        .join(msg('、')) || (runs.data ? msg('无') : runs.error ? msg('读取失败，请先核对') : msg('查询中'))}
    </div>
  )
}
const MESH_INGRESS_SUFFIX = 'mesh.com'
const dnsLabelPattern = /^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/

function normalizeDnsLabel(value?: string, fallback = 'env'): string {
  const label = (value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 63)
    .replace(/-$/g, '')
  return label || fallback
}

function defaultIngressHostPrefix(environmentName: string | undefined, cluster: string): string {
  return `${normalizeDnsLabel(environmentName)}.${normalizeDnsLabel(cluster, 'cluster')}`
}

function ingressHostPrefixError(value?: string): string | null {
  const prefix = value?.trim().toLowerCase() || ''
  const labels = prefix.split('.')
  if (labels.length !== 2 || labels.some((label) => !dnsLabelPattern.test(label))) {
    return msg('访问域名只能填写 <environment-id>.<cluster-name>，mesh.com 后缀不可修改')
  }
  return null
}

function appName(apps: ApplicationBlueprint[] | undefined, appId?: number): string {
  const app = apps?.find((item) => item.id === appId)
  return app?.display_name || app?.name || (appId ? msg('应用 {{0}}', appId) : '-')
}

function environmentTimeParts(value?: string): [string, string] {
  if (!value) return ['-', '']
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return [value, '']
  const pad = (part: number) => String(part).padStart(2, '0')
  return [`${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`, `${pad(date.getHours())}:${pad(date.getMinutes())}`]
}

export function AppEnvironmentsView({ context }: { context: AgentEnvContext }) {
  const msg = useMessage()

  const queryClient = useQueryClient()
  const [createOpen, setCreateOpen] = useState(false)
  const [explicitDetail, setDetailEnvId] = useState<string>()
  const requestedDetail = new URLSearchParams(window.location.search).get('envId')
  const [dialogError, setDialogError] = useState('')
  const [createForm] = Form.useForm<CreateAppEnvironmentForm>()
  const selectedAppId = Form.useWatch('app_id', createForm)
  const environmentName = Form.useWatch('name', createForm)
  const gatewayType = Form.useWatch('gateway_type', createForm)
  const ingressPrefixEdited = useRef(false)
  const userNamed = useRef(false)
  const draft = Form.useWatch((values) => values, createForm)
  const lastApp = useRef<number | undefined>(undefined)
  const applications = useQuery({
    queryKey: ['agentenv', 'baseline', 'applications', context.scope.tenant, context.scope.project, context.currentUser],
    queryFn: ({ signal }) =>
      context.api.listApplications(context.scope.tenant || undefined, context.scope.project || undefined, { signal }),
  })
  const environments = useQuery({
    queryKey: [
      'agentenv',
      'baseline',
      'app-environments',
      context.scope.cluster,
      context.scope.tenant,
      context.scope.project,
      context.currentUser,
    ],
    queryFn: ({ signal }) =>
      context.api.listAppEnvironments(
        {
          cluster: context.scope.cluster || undefined,
          tenant: context.scope.tenant || undefined,
          project: context.scope.project || undefined,
        },
        { signal },
      ),
    refetchInterval: (query) => {
      const items = (query.state.data as { items?: EnvironmentInstance[] } | undefined)?.items ?? []
      return items.some((item) => item.status === 'provisioning' || item.status === 'running') ? 5000 : false
    },
  })
  const linkedDetail = environments.data?.items.find((item) => item.id === requestedDetail)?.id
  const detailEnvId = explicitDetail ?? linkedDetail ?? ''
  const selectedApp = useMemo(
    () => applications.data?.items.find((item) => item.id === selectedAppId),
    [applications.data?.items, selectedAppId],
  )
  const routes = selectedApp?.ingress_routes?.length
    ? selectedApp.ingress_routes
    : (selectedApp?.projects?.map((p) => ({ service_name: p.service_name, port: p.port_override, path: '/' })) ?? [])
  const ports = Array.from(
    new Set(
      routes.map(
        (r) =>
          r.service_name +
          ':' +
          (r.port || selectedApp?.projects.find((p) => p.service_name === r.service_name)?.port_override || msg('默认')),
      ),
    ),
  ).sort()
  useEffect(() => {
    if (!createOpen || !selectedApp || lastApp.current === selectedApp.id) return
    lastApp.current = selectedApp.id
    createForm.setFieldValue('branch_overrides', {})
    createForm.setFieldsValue({
      name: userNamed.current ? createForm.getFieldValue('name') : `${selectedApp.name}-preview`,
      isolation_mode: selectedApp.isolation_default === 'space_shared' ? 'space_shared' : 'dedicated_ns',
      ttl_minutes: selectedApp.default_ttl_minutes,
      enable_runtime: Boolean(selectedApp.companion_runtime?.default_enabled),
      gateway_type: createForm.getFieldValue('gateway_type') || 'ingress',
      node_port: createForm.getFieldValue('node_port') || 31000,
      branch_overrides: {},
    })
  }, [createForm, createOpen, selectedApp])

  useEffect(() => {
    if (!createOpen || gatewayType !== 'ingress' || ingressPrefixEdited.current) return
    createForm.setFieldValue('ingress_host_prefix', defaultIngressHostPrefix(environmentName || selectedApp?.name, context.scope.cluster))
  }, [context.scope.cluster, createForm, createOpen, environmentName, gatewayType, selectedApp?.name])

  const create = useMutation({
    mutationFn: (values: CreateAppEnvironmentForm) => {
      const branchOverrides = Object.fromEntries(
        Object.entries(values.branch_overrides ?? {})
          .filter(([name]) => selectedApp?.projects.some((item) => item.service_name === name))
          .map(([service, branch]) => [service, branch?.trim() || ''])
          .filter(([, branch]) => Boolean(branch)),
      )
      const payload: CreateAppEnvironmentPayload = {
        app_id: values.app_id,
        name: values.name.trim(),
        tenant: context.scope.tenant || undefined,
        project: context.scope.project || undefined,
        cluster: context.scope.cluster,
        namespace: values.namespace.trim(),
        isolation_mode: values.isolation_mode,
        ttl_minutes: values.ttl_minutes,
        enable_runtime: values.enable_runtime,
        gateway_type: values.gateway_type,
        ingress_host:
          values.gateway_type === 'ingress'
            ? `${String(values.ingress_host_prefix || '')
                .trim()
                .toLowerCase()}.${MESH_INGRESS_SUFFIX}`
            : undefined,
        node_port: values.gateway_type === 'nodeport' ? values.node_port : undefined,
        branch_overrides: branchOverrides,
      }
      return context.api.createAppEnvironment(payload)
    },
    onSuccess: async (result) => {
      setCreateOpen(false)
      setDialogError('')
      createForm.resetFields()
      setDetailEnvId(result.environment.id)
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'baseline', 'app-environments'] })
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'baseline', 'pipeline-runs', result.environment.id] })
      void message.success(msg('应用环境 {{0}} 已创建，流水线 {{1}} 开始执行', result.environment.name, result.run.id))
    },
    onError: (error) => setDialogError(errorMessage(error)),
  })
  const remove = useMutation({
    mutationFn: (envId: string) => context.api.deleteAppEnvironment(envId),
    onSuccess: async (_data, envId) => {
      if (detailEnvId === envId) setDetailEnvId('')
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'baseline', 'app-environments'] })
      void message.success(msg('应用环境已回收'))
    },
    onError: (error) => void message.error(errorMessage(error)),
  })
  const runtime = useMutation({
    mutationFn: ({ envId, enabled }: { envId: string; enabled: boolean }) =>
      enabled ? context.api.startAppEnvironmentRuntime(envId) : context.api.stopAppEnvironmentRuntime(envId),
    onSuccess: async (updated, variables) => {
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'baseline', 'app-environments'] })
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'baseline', 'app-environment', updated.id] })
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'environment-status', updated.id] })
      void message.success(variables.enabled ? msg('已提交启动请求，请等待运行时就绪') : msg('伴生运行时已休眠'))
    },
    onError: (error) => void message.error(errorMessage(error)),
  })

  const openCreate = () => {
    setDialogError('')
    ingressPrefixEdited.current = false
    userNamed.current = false
    lastApp.current = undefined
    createForm.resetFields()
    createForm.setFieldsValue({
      app_id: applications.data?.items[0]?.id,
      name: '',
      namespace: context.scope.namespace || 'default',
      isolation_mode: 'dedicated_ns',
      ttl_minutes: 240,
      enable_runtime: false,
      gateway_type: 'ingress',
      ingress_host_prefix: '',
      node_port: 31000,
      branch_overrides: {},
    })
    setCreateOpen(true)
  }

  return (
    <section className="grid min-w-0 gap-3" data-testid="baseline-environments-view">
      <ViewHeader
        title={msg('预览环境')}
        description={msg('按应用蓝图拉起多套隔离的基准预发环境，并跟踪构建与统一入口。')}
        actions={
          <>
            <Button icon={<RefreshCw size={14} />} loading={environments.isFetching} onClick={() => void environments.refetch()}>
              {msg('刷新')}
            </Button>
            <Button type="primary" icon={<Play size={14} />} disabled={!context.scope.cluster} onClick={openCreate}>
              {msg('一键创建')}
            </Button>
          </>
        }
      />
      {!environments.data?.items.length && (
        <div>
          {msg('创建应用环境前，请先在')} <a href={`/control/baseline/applications${window.location.search}`}>{msg('应用编排')}</a>{' '}
          {msg('添加工程服务与入口。')}
        </div>
      )}
      {!context.scope.cluster ? (
        <Alert type="warning" showIcon title={msg('请先选择集群')} description={msg('应用环境需要目标集群与命名空间才能编排和访问。')} />
      ) : null}
      {requestedDetail && explicitDetail === undefined && environments.data && !linkedDetail && (
        <Alert type="warning" title={msg('所选应用环境不在当前列表，请核对工作空间。')} />
      )}
      {environments.error ? (
        <Alert type="error" showIcon title={msg('应用环境加载失败')} description={errorMessage(environments.error)} />
      ) : null}
      <StateBlock
        loading={environments.isLoading}
        empty={!environments.isLoading && !environments.error && (environments.data?.items.length ?? 0) === 0}
        emptyText={msg('当前作用域暂无应用环境')}
      >
        <AgentEnvTable<EnvironmentInstance>
          rowKey="id"
          size="small"
          dataSource={environments.data?.items ?? []}
          pagination={{ pageSize: 20, hideOnSinglePage: true }}
          scroll={{ x: 1180 }}
          columns={[
            {
              title: msg('环境'),
              key: 'name',
              width: 180,
              fixed: 'left',
              ellipsis: false,
              render: (_value, row) => (
                <button type="button" className="agentenv-link-button" onClick={() => setDetailEnvId(row.id)}>
                  <strong>{row.name}</strong>
                  <span className="font-mono">{row.id}</span>
                </button>
              ),
            },
            {
              title: msg('应用'),
              key: 'app',
              width: 140,
              render: (_value, row) => appName(applications.data?.items, row.app_id),
            },
            {
              title: msg('状态'),
              dataIndex: 'status',
              width: 70,
              render: (value: string) => <Tag color={toneTagColor(pipelineRunStatusTone(value))}>{statusLabel(value)}</Tag>,
            },
            {
              title: msg('服务分支'),
              key: 'services',
              width: 160,
              render: (_value, row) => {
                const services = row.app_services ?? []
                if (services.length === 0) return '-'
                return (
                  <Space size={[4, 4]} wrap>
                    {services.map((service) => (
                      <Tag key={service.service_name || service.name} className="font-mono">
                        {service.service_name || service.name}@{service.branch || 'main'}
                      </Tag>
                    ))}
                  </Space>
                )
              },
            },
            {
              title: msg('统一入口'),
              key: 'endpoints',
              width: 185,
              render: (_value, row) => {
                const endpoints = row.exposed_endpoints ?? []
                const entry = endpoints.find((endpoint) => endpoint.path === '/') ?? endpoints[0]
                const url = entry ? endpointPrimaryUrl(entry, window.location.hostname) : ''
                if (!url) return '-'
                return (
                  <Typography.Link href={url} target="_blank" title={url} className="font-mono">
                    {url.replace(/^https?:\/\//, '')}
                  </Typography.Link>
                )
              },
            },
            {
              title: msg('伴生运行时'),
              key: 'runtime',
              width: 95,
              render: (_value, row) => <RuntimeState context={context} env={row} />,
            },
            {
              title: msg('过期时间'),
              dataIndex: 'expires_at',
              width: 145,
              ellipsis: false,
              render: (value?: string) => {
                const [date, time] = environmentTimeParts(value)
                return (
                  <span className="grid gap-0.5 font-mono leading-snug">
                    <span>{date}</span>
                    {time ? <span>{time}</span> : null}
                  </span>
                )
              },
            },
            {
              title: msg('操作'),
              key: 'actions',
              width: 220,
              fixed: 'right',
              render: (_value, row) => (
                <Space size={0} wrap>
                  <Button type="link" size="small" icon={<Eye size={13} />} onClick={() => setDetailEnvId(row.id)}>
                    {msg('详情')}
                  </Button>
                  <Button
                    type="link"
                    size="small"
                    icon={row.runtime_enabled ? <CircleStop size={13} /> : <Play size={13} />}
                    loading={runtime.isPending && runtime.variables?.envId === row.id}
                    onClick={() => toggleRuntime(row, () => runtime.mutate({ envId: row.id, enabled: !row.runtime_enabled }))}
                  >
                    {row.runtime_enabled ? msg('休眠 AI') : msg('唤醒 AI')}
                  </Button>
                  <Popconfirm
                    title={msg('回收应用环境 {{0}}？', row.name)}
                    description={<RemovalImpact context={context} env={row} />}
                    okText={msg('回收')}
                    cancelText={msg('取消')}
                    okButtonProps={{ danger: true }}
                    onConfirm={() => remove.mutate(row.id)}
                  >
                    <Button type="link" danger size="small" icon={<Trash2 size={13} />}>
                      {msg('回收')}
                    </Button>
                  </Popconfirm>
                </Space>
              ),
            },
          ]}
        />
      </StateBlock>

      <Modal
        open={createOpen}
        title={msg('一键创建应用环境')}
        width="min(820px, 96vw)"
        destroyOnHidden
        okText={msg('创建并启动流水线')}
        cancelText={msg('取消')}
        confirmLoading={create.isPending}
        okButtonProps={{ disabled: !selectedApp || Boolean(applications.error) }}
        onCancel={() => {
          setCreateOpen(false)
          setDialogError('')
        }}
        onOk={() => createForm.submit()}
      >
        {dialogError ? <Alert className="mb-3" type="error" showIcon title={dialogError} /> : null}
        {applications.error ? (
          <Alert
            type="error"
            title={errorMessage(applications.error)}
            action={<Button onClick={() => void applications.refetch()}>{msg('重试')}</Button>}
          />
        ) : !applications.isLoading && !applications.data?.items.length ? (
          <Alert type="info" title={<a href={`/control/baseline/applications${window.location.search}`}>{msg('请先创建应用编排')}</a>} />
        ) : null}
        {selectedApp && (
          <Alert
            className="mb-3"
            type="info"
            title={`${context.scope.cluster} · ${context.scope.tenant || selectedApp.tenant} / ${context.scope.project || selectedApp.project || '-'} · ${draft?.isolation_mode === 'dedicated_ns' ? msg('从源空间 {{0}} 创建独占空间', draft?.namespace) : msg('共享空间') + ' ' + draft?.namespace}`}
            description={msg(
              'TTL {{0}} 分钟，蓝图默认 {{1}} 分钟。分支留空时继承对应服务默认值。',
              draft?.ttl_minutes,
              selectedApp.default_ttl_minutes,
            )}
          />
        )}
        <Form
          form={createForm}
          layout="vertical"
          onValuesChange={(change) => {
            if ('name' in change) userNamed.current = Boolean(change.name)
          }}
          onFinish={(values) => {
            if (selectedApp && !applications.error) create.mutate(values)
          }}
        >
          <Form.Item name="app_id" label={msg('应用编排')} rules={[{ required: true, message: msg('请选择应用编排') }]}>
            <Select
              showSearch
              optionFilterProp="label"
              loading={applications.isLoading}
              options={(applications.data?.items ?? []).map((app) => ({
                value: app.id,
                label: `${app.display_name || app.name} (${app.name})`,
              }))}
            />
          </Form.Item>
          <div className="grid gap-3 md:grid-cols-2">
            <Form.Item name="name" label={msg('环境名称')} rules={[{ required: true, message: msg('请输入环境名称') }]}>
              <Input placeholder="mall-app-feat-coupon" />
            </Form.Item>
            <Form.Item name="namespace" label={msg('目标命名空间')} rules={[{ required: true, message: msg('请输入命名空间') }]}>
              <Input className="font-mono" />
            </Form.Item>
            <Form.Item name="isolation_mode" label={msg('空间隔离')}>
              <Select
                options={[
                  { value: 'dedicated_ns', label: msg('独占命名空间') },
                  { value: 'space_shared', label: msg('共享空间') },
                ]}
              />
            </Form.Item>
            <Form.Item name="ttl_minutes" label={msg('TTL（分钟）')}>
              <InputNumber min={1} max={525600} className="w-full" />
            </Form.Item>
            <Form.Item name="enable_runtime" label={msg('创建时启动伴生运行时')} valuePropName="checked">
              <Switch />
            </Form.Item>
          </div>

          <Panel>
            <PanelBody>
              <Section title={msg('统一入口')}>
                <div className="grid gap-3 md:grid-cols-2">
                  <Form.Item name="gateway_type" label={msg('开通方式')}>
                    <Segmented
                      block
                      options={[
                        { value: 'nodeport', label: 'NodePort' },
                        { value: 'ingress', label: msg('Ingress 域名') },
                      ]}
                    />
                  </Form.Item>
                  <Form.Item noStyle shouldUpdate={(previous, current) => previous.gateway_type !== current.gateway_type}>
                    {({ getFieldValue }) =>
                      getFieldValue('gateway_type') === 'ingress' ? (
                        <Form.Item
                          name="ingress_host_prefix"
                          label={msg('访问域名')}
                          rules={[
                            { required: true, message: msg('请输入访问域名') },
                            {
                              validator: async (_rule, value?: string) => {
                                const error = ingressHostPrefixError(value)
                                if (error) throw new Error(error)
                              },
                            },
                          ]}
                        >
                          <Input
                            className="font-mono"
                            suffix={<span className="font-mono">.{MESH_INGRESS_SUFFIX}</span>}
                            placeholder={`demo.${normalizeDnsLabel(context.scope.cluster, 'cluster')}`}
                            onChange={() => {
                              ingressPrefixEdited.current = true
                            }}
                          />
                        </Form.Item>
                      ) : (
                        <Form.Item
                          name="node_port"
                          label={msg('NodePort 起始端口')}
                          rules={[
                            {
                              required: true,
                              type: 'integer',
                              min: 30000,
                              max: 32768 - Math.max(1, ports.length),
                              message: msg('所有端口须在 30000–32767 范围内'),
                            },
                          ]}
                        >
                          <InputNumber min={30000} max={32767} className="w-full" />
                        </Form.Item>
                      )
                    }
                  </Form.Item>
                </div>
                {gatewayType === 'nodeport' ? (
                  <div>
                    {msg('预计端口 ·')} {ports.map((name, i) => `${name} → ${(draft?.node_port || 0) + i}`).join(msg('、'))}
                  </div>
                ) : (
                  <div>
                    {msg('预计入口 ·')}{' '}
                    {routes
                      .map((r) => `http://${draft?.ingress_host_prefix || '…'}.${MESH_INGRESS_SUFFIX}${r.path || '/'} → ${r.service_name}`)
                      .join(msg('、'))}
                    {msg('（以实际 TLS 和集群配置为准）')}
                  </div>
                )}
              </Section>
            </PanelBody>
          </Panel>

          {selectedApp ? (
            <Section title={msg('服务分支覆盖')}>
              <div className="grid gap-x-3 [grid-template-columns:repeat(2,minmax(0,1fr))] max-[900px]:[grid-template-columns:minmax(0,1fr)]">
                {selectedApp.projects.map((service) => {
                  const defaultBranch = service.default_branch || '-'
                  return (
                    <Form.Item
                      key={service.service_name}
                      name={['branch_overrides', service.service_name]}
                      label={
                        <span className="agentenv-branch-label">
                          <span className="font-mono">{service.service_name}</span>
                          <Tag>{defaultBranch}</Tag>
                        </span>
                      }
                    >
                      <Input placeholder={msg('留空继承 {{0}}', defaultBranch)} />
                    </Form.Item>
                  )
                })}
              </div>
            </Section>
          ) : null}
        </Form>
      </Modal>

      <Drawer
        open={Boolean(detailEnvId)}
        size="min(1100px, 98vw)"
        destroyOnHidden
        title={msg('应用环境详情')}
        onClose={() => setDetailEnvId('')}
      >
        {detailEnvId ? (
          <AppEnvironmentDetail
            context={context}
            envId={detailEnvId}
            applications={applications.data?.items ?? []}
            onRuntimeToggle={(enabled) => runtime.mutate({ envId: detailEnvId, enabled })}
            onDelete={() => remove.mutate(detailEnvId)}
            onRefresh={() => {
              void queryClient.invalidateQueries({ queryKey: ['agentenv', 'baseline', 'app-environment', detailEnvId] })
              void queryClient.invalidateQueries({ queryKey: ['agentenv', 'baseline', 'pipeline-runs', detailEnvId] })
            }}
          />
        ) : null}
      </Drawer>
    </section>
  )
}

function AppEnvironmentDetail({
  context,
  envId,
  applications,
  onRuntimeToggle,
  onDelete,
  onRefresh,
}: {
  context: AgentEnvContext
  envId: string
  applications: ApplicationBlueprint[]
  onRuntimeToggle: (enabled: boolean) => void
  onDelete: () => void
  onRefresh: () => void
}) {
  const msg = useMessage()

  const queryClient = useQueryClient()
  const [runId, setRunId] = useState('')
  const [logStage, setLogStage] = useState('')
  const [logRunId, setLogRunId] = useState('')
  const [rebuildService, setRebuildService] = useState<AppEnvironmentService | null>(null)
  const [rebuildForm] = Form.useForm<RebuildForm>()

  const detail = useQuery({
    queryKey: ['agentenv', 'baseline', 'app-environment', envId],
    queryFn: ({ signal }) => context.api.getAppEnvironment(envId, { signal }),
  })
  const runs = useQuery({
    queryKey: ['agentenv', 'baseline', 'pipeline-runs', envId],
    queryFn: ({ signal }) => context.api.listPipelineRuns({ envId }, { signal }),
    refetchInterval: 4000,
  })
  const runItems = useMemo(() => runs.data?.items ?? [], [runs.data?.items])
  const effectiveRunId = runId && runItems.some((item) => item.id === runId) ? runId : runItems[0]?.id || ''
  const selectedRun = useMemo(() => runItems.find((item) => item.id === effectiveRunId), [effectiveRunId, runItems])
  const runStates = runItems.map((r) => r.id + ':' + r.status).join(',')
  useEffect(() => {
    if (runStates) void queryClient.invalidateQueries({ queryKey: ['agentenv', 'baseline', 'app-environment', envId] })
  }, [queryClient, envId, runStates])
  const cancel = useMutation({
    mutationFn: (id: string) => context.api.cancelPipelineRun(id),
    onSuccess: async (result) => {
      void message.info(`${result.id} · ${runActive(result) ? msg('已提交取消请求，等待终态') : statusLabel(result.status)}`)
      await runs.refetch()
    },
    onError: (err) => void message.error(errorMessage(err)),
  })
  const rebuild = useMutation({
    mutationFn: (values: RebuildForm) => {
      if (!rebuildService) throw new Error(msg('请选择服务'))
      return context.api.rebuildAppEnvironmentService(envId, rebuildService.service_name || rebuildService.name, values.branch)
    },
    onSuccess: async (run) => {
      setRebuildService(null)
      rebuildForm.resetFields()
      setRunId(run.id)
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'baseline', 'pipeline-runs', envId] })
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'baseline', 'app-environment', envId] })
      void message.success(msg('单服务流水线 {{0}} 已启动', run.id))
    },
    onError: (error) => void message.error(errorMessage(error)),
  })

  const openRebuild = (service: AppEnvironmentService) => {
    setRebuildService(service)
    rebuildForm.setFieldsValue({ branch: service.branch })
  }

  if (detail.isLoading) return <StateBlock loading minHeight={320} />
  if (detail.error) return <Alert type="error" showIcon title={msg('应用环境详情加载失败')} description={errorMessage(detail.error)} />
  if (!detail.data) return null
  const env = detail.data

  return (
    <div className="grid min-w-0 gap-3" data-testid="baseline-environment-detail">
      <ViewHeader
        title={env.name}
        description={
          <Space size={[6, 6]} wrap>
            <Tag color={toneTagColor(pipelineRunStatusTone(env.status))}>{statusLabel(env.status)}</Tag>
            <Tag>{appName(applications, env.app_id)}</Tag>
            <Tag className="font-mono">{env.cluster}</Tag>
            <Tag className="font-mono">{env.namespace}</Tag>
            <RuntimeState context={context} env={env} />
          </Space>
        }
        actions={
          <>
            <Button
              icon={env.runtime_enabled ? <CircleStop size={14} /> : <Play size={14} />}
              onClick={() => toggleRuntime(env, () => onRuntimeToggle(!env.runtime_enabled))}
            >
              {env.runtime_enabled ? msg('休眠伴生运行时') : msg('启动伴生运行时')}
            </Button>
            <Button icon={<RefreshCw size={14} />} onClick={onRefresh}>
              {msg('刷新')}
            </Button>
            <Popconfirm
              title={msg('回收应用环境 {{0}}？', env.name)}
              description={<RemovalImpact context={context} env={env} />}
              okText={msg('回收')}
              cancelText={msg('取消')}
              okButtonProps={{ danger: true }}
              onConfirm={onDelete}
            >
              <Button danger icon={<Trash2 size={14} />}>
                {msg('回收')}
              </Button>
            </Popconfirm>
          </>
        }
      />

      <Panel>
        <PanelBody>
          <Section title={msg('统一入口')}>
            {(env.exposed_endpoints ?? []).length === 0 ? (
              <Typography.Text type="secondary">{msg('流水线完成后显示 Ingress 或 NodePort 地址。')}</Typography.Text>
            ) : (
              <Table<ExposedEndpoint>
                rowKey={(row) =>
                  row.id || `${row.service_name || row.target || 'entry'}:${row.path || '/'}:${row.node_port || row.port || 0}`
                }
                size="small"
                pagination={false}
                dataSource={env.exposed_endpoints}
                columns={[
                  {
                    title: msg('服务'),
                    dataIndex: 'service_name',
                    width: 150,
                    render: (value: string | undefined, row) => value || row.target || row.type || '-',
                  },
                  {
                    title: msg('网关'),
                    dataIndex: 'gateway_type',
                    width: 100,
                    render: (value: string) => gatewayTypeLabel(value),
                  },
                  {
                    title: msg('路径'),
                    dataIndex: 'path',
                    width: 100,
                    render: (value?: string) => <span className="font-mono">{value || '/'}</span>,
                  },
                  {
                    title: msg('端口'),
                    dataIndex: 'node_port',
                    width: 90,
                    render: (value: number | undefined, row) => value || row.port || '-',
                  },
                  {
                    title: msg('访问地址'),
                    key: 'urls',
                    width: 260,
                    render: (_value, row) => {
                      const url = endpointPrimaryUrl(row, window.location.hostname)
                      if (!url) return <Typography.Text type="secondary">-</Typography.Text>
                      return (
                        <Typography.Link href={url} target="_blank" className="font-mono">
                          {url}
                        </Typography.Link>
                      )
                    },
                  },
                ]}
              />
            )}
          </Section>
        </PanelBody>
      </Panel>

      <Panel>
        <PanelBody>
          <Section
            title={msg('业务服务拓扑')}
            extra={<Tag>{env.branch_overrides && Object.keys(env.branch_overrides).length ? msg('含分支覆盖') : msg('默认分支')}</Tag>}
          >
            <Table<AppEnvironmentService>
              rowKey={(row) => row.service_name || row.name}
              size="small"
              pagination={false}
              dataSource={(env.app_services ?? []) as AppEnvironmentService[]}
              scroll={{ x: 960 }}
              columns={[
                { title: 'Service', dataIndex: 'service_name', width: 160, render: (value: string, row) => value || row.name },
                {
                  title: msg('分支'),
                  dataIndex: 'branch',
                  width: 150,
                  render: (value: string) => <span className="font-mono">{value || '-'}</span>,
                },
                { title: msg('端口'), dataIndex: 'port', width: 80 },
                { title: msg('副本'), dataIndex: 'replicas', width: 80 },
                { title: msg('启动批次'), dataIndex: 'deploy_order', width: 100 },
                {
                  title: msg('状态'),
                  dataIndex: 'status',
                  width: 100,
                  render: (value: string) => <Tag color={toneTagColor(pipelineRunStatusTone(value))}>{statusLabel(value)}</Tag>,
                },
                {
                  title: msg('镜像'),
                  dataIndex: 'image_ref',
                  minWidth: 230,
                  ellipsis: true,
                  render: (value?: string) => <span className="font-mono">{value || '-'}</span>,
                },
                {
                  title: msg('操作'),
                  key: 'actions',
                  width: 120,
                  fixed: 'right',
                  render: (_value, row) => (
                    <Button type="link" size="small" icon={<RotateCcw size={13} />} onClick={() => openRebuild(row)}>
                      {msg('单服务重跑')}
                    </Button>
                  ),
                },
              ]}
            />
          </Section>
        </PanelBody>
      </Panel>

      <Panel>
        <PanelBody>
          <Section
            title={msg('流水线阶段时间线')}
            extra={
              <Select
                className="w-80"
                value={effectiveRunId || undefined}
                placeholder={msg('选择流水线记录')}
                loading={runs.isLoading}
                options={(runs.data?.items ?? []).map((run) => ({
                  value: run.id,
                  label: `${run.id} (${pipelineScopeLabel(run.scope)} / ${statusLabel(run.status)})`,
                }))}
                onChange={setRunId}
              />
            }
          >
            {runs.error ? <Alert type="error" showIcon title={msg('流水线记录加载失败')} description={errorMessage(runs.error)} /> : null}
            {selectedRun ? (
              <>
                <div className="mb-3 flex flex-wrap items-center gap-2">
                  <Tag color={toneTagColor(pipelineRunStatusTone(selectedRun.status))}>{statusLabel(selectedRun.status)}</Tag>
                  {runActive(selectedRun) && (
                    <Popconfirm
                      title={msg('取消 {{0}} 的流水线 {{1}}？', env.name, selectedRun.id)}
                      description={msg('仅终止本次构建，保留环境和已有日志。需环境更新权限。')}
                      okText={msg('确认取消')}
                      cancelText={msg('返回')}
                      onConfirm={() => cancel.mutate(selectedRun.id)}
                    >
                      <Button danger loading={cancel.isPending}>
                        {msg('取消流水线')}
                      </Button>
                    </Popconfirm>
                  )}
                  <Typography.Text type="secondary">
                    {selectedRun.trigger_source} · {selectedRun.trigger_actor} · {selectedRun.started_at || selectedRun.created_at}
                  </Typography.Text>
                  {selectedRun.error_message ? <Typography.Text type="danger">{selectedRun.error_message}</Typography.Text> : null}
                </div>
                <Timeline
                  items={(selectedRun.stages_status ?? []).map((stage) => ({
                    color: toneTimelineColor(pipelineRunStatusTone(stage.status)),
                    content: (
                      <div className="agentenv-stage-timeline-item">
                        <div>
                          <Typography.Text strong>{stage.name || stage.service_name || stage.id}</Typography.Text>
                          <div className="font-mono">{stage.id}</div>
                          {stage.branch ? <Tag className="font-mono">{stage.branch}</Tag> : null}
                          {stage.error ? <Typography.Text type="danger">{stage.error}</Typography.Text> : null}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <Tag color={toneTagColor(pipelineRunStatusTone(stage.status))}>{statusLabel(stage.status || 'queued')}</Tag>
                          <Button
                            type="link"
                            size="small"
                            icon={<FileText size={13} />}
                            onClick={() => {
                              setLogRunId(selectedRun.id)
                              setLogStage(stage.id)
                            }}
                          >
                            {msg('查看日志')}
                          </Button>
                        </div>
                      </div>
                    ),
                  }))}
                />
              </>
            ) : (
              <Typography.Text type="secondary">{msg('暂无流水线记录。')}</Typography.Text>
            )}
          </Section>
        </PanelBody>
      </Panel>

      <Modal
        open={Boolean(rebuildService)}
        title={rebuildService ? msg('单服务重跑：{{0}}', rebuildService.service_name || rebuildService.name) : msg('单服务重跑')}
        width="min(520px, 94vw)"
        destroyOnHidden
        okText={msg('启动流水线')}
        cancelText={msg('取消')}
        confirmLoading={rebuild.isPending}
        onCancel={() => setRebuildService(null)}
        onOk={() => rebuildForm.submit()}
      >
        <Form form={rebuildForm} layout="vertical" onFinish={(values) => rebuild.mutate(values)}>
          <Form.Item name="branch" label={msg('分支 / Tag / Commit')}>
            <Input className="font-mono" placeholder={msg('留空沿用当前服务分支')} />
          </Form.Item>
          <Alert
            type="info"
            showIcon
            title={msg('数据库与中间件测试数据会保留')}
            description={msg('仅重新构建并滚动更新当前服务 Deployment。')}
          />
        </Form>
      </Modal>

      <Drawer
        open={Boolean(logRunId)}
        size="min(760px, 96vw)"
        destroyOnHidden
        title={msg('流水线日志：{{0}}', logRunId)}
        onClose={() => setLogRunId('')}
      >
        {logRunId ? (
          <PipelineLogViewer
            context={context}
            runId={logRunId}
            stage={logStage}
            stages={selectedRun?.stages_status ?? []}
            onStageChange={setLogStage}
          />
        ) : null}
      </Drawer>
    </div>
  )
}

function PipelineLogViewer({
  context,
  runId,
  stage,
  stages,
  onStageChange,
}: {
  context: AgentEnvContext
  runId: string
  stage: string
  stages: PipelineRunStageStatus[]
  onStageChange: (stage: string) => void
}) {
  const msg = useMessage()

  const [auto, setAuto] = useState(true)
  const logs = useQuery({
    queryKey: ['agentenv', 'baseline', 'pipeline-logs', runId, stage],
    queryFn: ({ signal }) => context.api.getPipelineRunLogs(runId, stage, 300, { signal }),
    refetchInterval: auto ? 4000 : false,
  })
  return (
    <div className="grid min-w-0 gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <span>
          {msg('尾部 300 行 · 上次读取')} {logs.dataUpdatedAt ? new Date(logs.dataUpdatedAt).toLocaleTimeString() : msg('未读取')}
        </span>
        <Switch checked={auto} onChange={setAuto} checkedChildren={msg('自动刷新')} unCheckedChildren={msg('已暂停')} />
        <Button size="small" loading={logs.isFetching} onClick={() => void logs.refetch()}>
          {msg('立即刷新')}
        </Button>
        <Select
          className="w-full"
          value={stage || undefined}
          placeholder={msg('选择阶段')}
          options={stages.map((item) => ({
            value: item.id,
            label: `${item.name || item.service_name || item.id} (${statusLabel(item.status || 'queued')})`,
          }))}
          onChange={onStageChange}
        />
      </div>
      {logs.error ? <Alert type="error" showIcon title={msg('流水线日志加载失败')} description={errorMessage(logs.error)} /> : null}
      <StateBlock loading={logs.isLoading} error={logs.error} minHeight={260}>
        {logs.data ? (
          Object.keys(logs.data.logs).length > 0 ? (
            Object.entries(logs.data.logs).map(([stageId, text]) => (
              <Section key={stageId} title={stageId}>
                <JsonPreview value={text} />
              </Section>
            ))
          ) : (
            <Alert type="info" showIcon title={msg('当前阶段暂无日志')} description={msg('阶段开始后，构建容器日志会显示在这里。')} />
          )
        ) : null}
      </StateBlock>
    </div>
  )
}

/**
 * Pipeline and environment status share one tone vocabulary; the shell maps that
 * tone to the tag palette and to a token reference for the timeline dot.
 */
function pipelineRunStatusTone(value: string | undefined): Tone {
  if (value === 'succeeded' || value === 'ready') return 'success'
  if (value === 'failed' || value === 'cancelled') return 'danger'
  if (value === 'running' || value === 'deploying') return 'info'
  if (value === 'queued' || value === 'pending') return 'warning'
  return 'neutral'
}
