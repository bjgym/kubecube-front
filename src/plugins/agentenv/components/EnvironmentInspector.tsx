import { msg as currentMessage, useMessage } from '@/shell/i18n/messages'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Alert,
  Button,
  Drawer,
  Form,
  type FormInstance,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Popover,
  Segmented,
  Select,
  Space,
  Table,
  Tag,
  Tooltip,
  Typography,
  message,
} from 'antd'
import { Bot, Copy, ExternalLink, Link2, PlugZap, RefreshCw, Unplug } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { FitAddon } from '@xterm/addon-fit'
import type { Terminal } from '@xterm/xterm'
import { endpointPrimaryUrl, isReservedRuntimePort, normalizeEndpointUrl } from '../domain/baseline'
import type { AgentEnvContext } from '../domain/context'
import { errorMessage, gitRepos } from '../domain/helpers'
import { ideDisabledReason, ideError, ideQueryOptions } from '../domain/ide'
import { bootstrapFailure, gatewayTypeLabel, middlewareModeLabel } from '../domain/labels'
import type {
  EnvironmentGitConfig,
  EnvironmentInstance,
  EnvironmentStatus,
  ExposedEndpoint,
  ExposedEndpointStatus,
  ExposeEnvironmentPayload,
} from '../domain/types'
import { supportsWorkspaceRevisions } from '../domain/workspace'
import { CloudIDEControl } from './CloudIDEControl'
import { DynamicMiddlewaresPanel } from './DynamicMiddlewaresPanel'
import { LocalAgentConnectModal } from './LocalAgentConnectModal'
import { StateBlock } from './StateBlock'
import { ToolchainStatusPanel, environmentSupportsToolchain } from './ToolchainStatusPanel'
import { WorkspacePanel } from './WorkspacePanel'
import { Panel, PanelBody, PanelToolbar, Section, SectionTitle } from '@/shell/components/primitives.tsx'
import { fontFamily, terminalTheme } from '@/shell/token-values.ts'

type InspectorPanel = 'overview' | 'middlewares' | 'terminal' | 'novnc'
interface ExposeFormValues {
  target_type: ExposeEnvironmentPayload['target_type']
  target: string
  gateway_type: string
  node_port?: number
  ingress_host?: string
}

export function EnvironmentInspector({
  open,
  env,
  context,
  onClose,
  onRetryArchive,
}: {
  open: boolean
  env: EnvironmentInstance | null
  context: AgentEnvContext
  onClose: () => void
  onRetryArchive?: () => Promise<boolean>
}) {
  const msg = useMessage()

  const queryClient = useQueryClient()
  const [panel, setPanel] = useState<InspectorPanel>('overview')
  const [exposeError, setExposeError] = useState('')
  const [localAgentOpen, setLocalAgentOpen] = useState(false)
  const [form] = Form.useForm<ExposeFormValues>()
  const status = useQuery({
    queryKey: ['agentenv', 'environment-status', env?.id],
    queryFn: ({ signal }) => context.api.getEnvironmentStatus(env!.id, { signal }),
    enabled: open && Boolean(env?.id),
  })
  const template = useQuery({
    queryKey: ['agentenv', 'env-template', env?.template_id],
    queryFn: ({ signal }) => context.api.getEnvTemplate(env!.template_id!, { signal }),
    enabled: open && Boolean(env?.template_id),
  })
  const expose = useMutation({
    mutationFn: (values: ExposeFormValues) =>
      context.api.exposeEnvironment(env!.id, {
        target_type: values.target_type,
        target_alias_or_port: values.target.trim(),
        gateway_type: values.gateway_type,
        node_port: values.gateway_type === 'nodeport' ? values.node_port : undefined,
        ingress_host: values.gateway_type === 'ingress' ? values.ingress_host?.trim() : undefined,
      }),
    onSuccess: async () => {
      void message.success(msg('端口已开通'))
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'environment-status', env?.id] })
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'environments'] })
    },
    onError: (error) => setExposeError(errorMessage(error)),
  })
  const unexpose = useMutation({
    mutationFn: (endpointId: string) => context.api.unexposeEnvironment(env!.id, endpointId),
    onSuccess: async () => {
      void message.success(msg('端口已撤销'))
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'environment-status', env?.id] })
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'environments'] })
    },
    onError: (error) => setExposeError(errorMessage(error)),
  })
  const refreshWorkspaceRelated = () => {
    void status.refetch()
    void queryClient.invalidateQueries({ queryKey: ['agentenv', 'environments'] })
  }
  const statusData = status.data
  return (
    <Drawer
      open={open}
      size="min(1040px, 96vw)"
      destroyOnHidden
      title={env ? msg('环境详情：{{0}}', env.name) : msg('环境详情')}
      extra={
        env ? (
          <Button size="small" icon={<Bot size={14} />} onClick={() => setLocalAgentOpen(true)}>
            {msg('本地 Agent 接入')}
          </Button>
        ) : null
      }
      onClose={() => {
        setPanel('overview')
        setExposeError('')
        setLocalAgentOpen(false)
        form.resetFields()
        onClose()
      }}
    >
      {env && localAgentOpen ? (
        <LocalAgentConnectModal
          key={env.id}
          open
          env={statusData?.environment ?? env}
          context={context}
          onClose={() => setLocalAgentOpen(false)}
        />
      ) : null}
      <StateBlock loading={status.isLoading} error={status.error} minHeight={260}>
        {statusData ? (
          <div className="grid min-w-0 gap-3">
            <Segmented
              block
              value={panel}
              options={[
                { label: msg('运行状态与网络'), value: 'overview' },
                { label: msg('动态中间件'), value: 'middlewares' },
                { label: msg('PTY 终端'), value: 'terminal' },
                { label: msg('noVNC 浏览器'), value: 'novnc' },
              ]}
              onChange={(value) => setPanel(value as InspectorPanel)}
            />

            {panel === 'overview' ? (
              <OverviewPanel
                context={context}
                status={statusData}
                git={template.data?.git_config}
                templateLoading={template.isLoading}
                templateError={template.error}
                retryTemplate={() => void template.refetch()}
                exposeError={exposeError}
                exposeLoading={expose.isPending}
                unexposeLoading={unexpose.isPending}
                form={form}
                onRefresh={() => void status.refetch()}
                onExpose={(values) => {
                  setExposeError('')
                  expose.mutate(values)
                }}
                onUnexpose={(endpointId) => {
                  setExposeError('')
                  unexpose.mutate(endpointId)
                }}
                onWorkspaceChanged={refreshWorkspaceRelated}
                onRetryWorkspace={onRetryArchive}
              />
            ) : null}
            {panel === 'middlewares' ? (
              <DynamicMiddlewaresPanel context={context} env={statusData.environment} statusData={statusData} />
            ) : null}
            {panel === 'terminal' ? <TerminalPanel api={context.api} envId={statusData.environment.id} active /> : null}
            {panel === 'novnc' ? (
              template.isLoading ? (
                msg('正在读取浏览器配置…')
              ) : template.error ? (
                <Alert
                  type="error"
                  title={errorMessage(template.error)}
                  action={<Button onClick={() => void template.refetch()}>{msg('重试')}</Button>}
                />
              ) : template.data && !template.data.browser_enabled ? (
                <Alert type="info" title={msg('模板未启用浏览器')} />
              ) : template.data && !template.data.browser_spec?.enable_novnc ? (
                <Alert type="info" title={msg('浏览器已开启，模板未启用 noVNC')} />
              ) : !statusData.runtime.cdp_ready ? (
                <Alert
                  type="warning"
                  title={msg('浏览器尚未就绪，请检查 CDP 状态')}
                  action={<Button onClick={() => void status.refetch()}>{msg('刷新')}</Button>}
                />
              ) : (
                <NoVncPanel active src={context.api.novncUrl(statusData.environment.id)} ready />
              )
            ) : null}
          </div>
        ) : null}
      </StateBlock>
    </Drawer>
  )
}

function endpointExternalUrls(endpoint: ExposedEndpoint): string[] {
  const values = [...(Array.isArray(endpoint.urls) ? endpoint.urls : []), ...(Array.isArray(endpoint.addresses) ? endpoint.addresses : [])]
    .map((value) => value?.trim())
    .filter((value): value is string => Boolean(value))
    .map(normalizeEndpointUrl)
    .filter(Boolean)
    .filter((value) => {
      if (endpoint.target_type !== 'ide_port') return true
      if (!URL.canParse(value)) return false
      const url = new URL(value)
      return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && url.origin !== window.location.origin
    })
  return [...new Set(values)]
}

function EndpointStatusTags({ status }: { status?: ExposedEndpointStatus }) {
  const msg = useMessage()
  if (!status) return <Typography.Text type="secondary">-</Typography.Text>
  let targetTag: ReactNode
  switch (status.target_state) {
    case 'pod_reachable':
      targetTag = <Tag color="success">{msg('服务就绪 (0.0.0.0)')}</Tag>
      break
    case 'loopback_only':
      targetTag = (
        <Tooltip title={msg('envd 已自动桥接回环端口，外部可直接访问。')}>
          <Tag color="success">{msg('服务就绪 (127.0.0.1 已桥接)')}</Tag>
        </Tooltip>
      )
      break
    case 'not_listening':
      targetTag = (
        <Tooltip title={msg('网关已开通，但容器内暂无进程监听该端口，请先启动服务。')}>
          <Tag color="warning">{msg('端口未监听')}</Tag>
        </Tooltip>
      )
      break
    case 'ide_bridge':
      targetTag = <Tag color="success">{msg('IDE 端口已桥接')}</Tag>
      break
    case 'middleware_live':
      targetTag = <Tag color="success">{msg('中间件存活')}</Tag>
      break
    case 'middleware_down':
      targetTag = <Tag color="error">{msg('中间件异常')}</Tag>
      break
    default:
      targetTag = status.target_state ? <Tag>{status.target_state}</Tag> : null
  }
  return (
    <Space size={[4, 4]} wrap>
      <Tag color={status.gateway_ready ? 'success' : 'processing'}>{status.gateway_ready ? msg('网关就绪') : msg('网关启动中')}</Tag>
      {targetTag}
    </Space>
  )
}

function OverviewPanel({
  context,
  status,
  git,
  templateLoading,
  templateError,
  retryTemplate,
  exposeError,
  exposeLoading,
  unexposeLoading,
  form,
  onRefresh,
  onExpose,
  onUnexpose,
  onWorkspaceChanged,
  onRetryWorkspace,
}: {
  context: AgentEnvContext
  status: EnvironmentStatus
  git?: EnvironmentGitConfig
  templateLoading: boolean
  templateError: unknown
  retryTemplate: () => void
  exposeError: string
  exposeLoading: boolean
  unexposeLoading: boolean
  form: FormInstance<ExposeFormValues>
  onRefresh: () => void
  onExpose: (values: ExposeFormValues) => void
  onUnexpose: (endpointId: string) => void
  onWorkspaceChanged: () => void
  onRetryWorkspace?: () => Promise<boolean>
}) {
  const msg = useMessage()

  const runtime = status.runtime
  const failure = bootstrapFailure(status.environment)
  const repos = gitRepos(git)
  const effective = gitRepos(status.git)
  const target = Form.useWatch('target_type', form)
  const ide = useQuery({
    ...ideQueryOptions(context.api, status.environment.id),
    enabled: target === 'ide_port',
    refetchInterval: target === 'ide_port' ? 10000 : false,
  })
  const idePortBlocked = target === 'ide_port' && (ide.isError || ide.data?.status !== 'running' || Boolean(ideDisabledReason(ide.data)))
  const targetLabels = { runtime_port: msg('Runtime 端口'), ide_port: msg('IDE 端口'), middleware: msg('独占中间件') }
  const dedicated = status.middlewares?.filter((item) => item.mode === 'dedicated') ?? []
  const endpointStatuses = new Map((status.endpoints ?? []).map((item) => [item.id, item]))
  const copyAddress = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value)
      void message.success(msg('已复制'))
    } catch {
      void message.error(msg('复制失败，请手动选择文本复制'))
    }
  }
  return (
    <>
      {failure ? <Alert type="error" showIcon title={msg('初始化失败')} description={failure} /> : null}
      <div className="grid gap-3 md:grid-cols-2">
        <Panel>
          <PanelToolbar
            start={<SectionTitle>{msg('Runtime 与 Browser Sidecar')}</SectionTitle>}
            end={
              <Space size={4} wrap>
                {status.environment.runtime_enabled !== false && (
                  <CloudIDEControl
                    context={context}
                    envId={status.environment.id}
                    name={status.environment.name}
                    disabled={status.environment.status !== 'running'}
                  />
                )}
                <Button size="small" icon={<RefreshCw size={14} />} onClick={onRefresh}>
                  {msg('刷新')}
                </Button>
              </Space>
            }
          />
          <PanelBody>
            <Space size={[6, 6]} wrap>
              <Tag color={runtime.ready ? 'success' : 'warning'}>
                {runtime.ready ? msg('Pod 已就绪') : msg('Pod 未就绪')} {runtime.pod_name}
              </Tag>
              <Tag color={runtime.envd_ok ? 'success' : 'default'}>envd {runtime.envd_ok ? msg('在线') : msg('未就绪')}</Tag>
              <Tag color={runtime.cdp_ready ? 'success' : 'default'}>CDP {runtime.cdp_ready ? msg('就绪') : msg('未开启')}</Tag>
            </Space>
            {runtime.message ? (
              <Typography.Paragraph type="secondary" className="!mb-0 !mt-3">
                {runtime.message}
              </Typography.Paragraph>
            ) : null}
          </PanelBody>
        </Panel>

        <Panel>
          <PanelBody>
            <Section title={msg('Git 工作区')}>
              {templateLoading ? (
                msg('正在加载模板 Git 配置…')
              ) : templateError ? (
                <Alert type="error" title={errorMessage(templateError)} action={<Button onClick={retryTemplate}>{msg('重试')}</Button>} />
              ) : repos.length ? (
                <div className="grid gap-3 text-sm">
                  {repos.map((repo, index) => (
                    <div className="grid gap-1.5" key={`${repo.repo_url}-${index}`}>
                      <span className="font-mono break-all">{repo.repo_url}</span>
                      <Space size={[6, 6]} wrap>
                        <Tag>
                          {msg('模板 ·')} {repo.branch || msg('默认分支')}
                        </Tag>
                        {repo.commit ? <Tag>{repo.commit}</Tag> : null}
                        {repo.subdir ? <Tag>{repo.subdir}</Tag> : null}
                      </Space>
                    </div>
                  ))}
                </div>
              ) : (
                <Typography.Text type="secondary">{msg('模板未配置 Git 仓库')}</Typography.Text>
              )}
              <div>{msg('实例启动版本（不含终端内后续切换）')}</div>
              {status.git
                ? effective.map((repo) => (
                    <div key={repo.subdir || repo.repo_url}>
                      {repo.subdir || '.'} · {repo.repo_url} · {repo.branch || msg('默认分支')} · {repo.commit || msg('分支最新提交')}
                    </div>
                  ))
                : msg('未读取到实例启动元数据，请在终端用 git status 核对。')}
            </Section>
          </PanelBody>
        </Panel>
      </div>

      {supportsWorkspaceRevisions(context.api) ? (
        <WorkspacePanel
          context={context}
          envId={status.environment.id}
          name={status.environment.name}
          running={status.environment.status === 'running'}
          onChanged={onWorkspaceChanged}
          onRetryArchive={onRetryWorkspace}
        />
      ) : null}

      {environmentSupportsToolchain(status.environment) ? <ToolchainStatusPanel context={context} envId={status.environment.id} /> : null}

      <Panel>
        <PanelBody>
          <Section title={msg('绑定中间件')}>
            <Table
              size="small"
              rowKey={(row) => `${row.instance_id}-${row.alias}`}
              pagination={false}
              dataSource={status.middlewares}
              locale={{ emptyText: msg('未绑定中间件') }}
              columns={[
                { title: 'Alias', dataIndex: 'alias', width: 130 },
                {
                  title: msg('模式'),
                  dataIndex: 'mode',
                  width: 150,
                  render: (value: string) => middlewareModeLabel(value),
                },
                { title: msg('实例'), dataIndex: 'instance_name', minWidth: 160 },
                { title: msg('模板'), dataIndex: 'template_name', minWidth: 140 },
                {
                  title: msg('探活'),
                  dataIndex: 'live',
                  width: 90,
                  render: (live: boolean) => <Tag color={live ? 'success' : 'error'}>{live ? msg('存活') : msg('异常')}</Tag>,
                },
              ]}
            />
          </Section>
        </PanelBody>
      </Panel>

      <Panel>
        <PanelBody>
          <Section title={msg('外部调试与预览端口')}>
            {target === 'ide_port' && (
              <Alert
                className="mb-3"
                type={idePortBlocked ? 'warning' : 'info'}
                showIcon
                title={
                  ide.error
                    ? ideError(ide.error)
                    : ideDisabledReason(ide.data) ||
                      (idePortBlocked
                        ? msg('请先启动云端 IDE，再开通 IDE 端口。')
                        : msg('仅用于 IDE 本地终端启动的服务。停止 IDE 会撤销这些预览端口。'))
                }
              />
            )}
            <Form
              form={form}
              layout="inline"
              className="mb-3"
              onValuesChange={(change) => {
                if (change.target_type) form.setFieldValue('target', undefined)
              }}
              onFinish={(values) =>
                !idePortBlocked &&
                Modal.confirm({
                  title: msg('开通 {{0}} 的外部访问？', status.environment.name),
                  content: `${status.environment.cluster} / ${status.environment.namespace} · ${targetLabels[values.target_type]} ${values.target} · ${values.gateway_type === 'nodeport' ? msg('集群节点端口') + ' ' + (values.node_port || msg('自动分配')) : 'Ingress ' + values.ingress_host}`,
                  okText: msg('确认开通'),
                  cancelText: msg('取消'),
                  onOk: () => onExpose(values),
                })
              }
              initialValues={{ target_type: 'runtime_port', target: '5173', gateway_type: 'nodeport' }}
            >
              <Form.Item name="target_type" label={msg('目标类型')}>
                <Select className="w-36" options={Object.entries(targetLabels).map(([value, label]) => ({ value, label }))} />
              </Form.Item>
              <Form.Item
                name="target"
                label={target === 'middleware' ? msg('中间件别名') : msg('端口')}
                rules={
                  target === 'middleware'
                    ? [{ required: true, message: msg('请选择独占中间件') }]
                    : [
                        {
                          required: true,
                          validator: async (_, value) => {
                            const port = Number(value)
                            if (!/^\d+$/.test(value || '') || port < 1 || port > 65535) throw new Error(msg('端口须为 1–65535 的整数'))
                            if (isReservedRuntimePort(port))
                              throw new Error(
                                msg(
                                  '端口 {{0}} 为平台保留端口，请更换其他端口（保留 18080/18081/18082/18088/18089/6080/5900/9222 及 28000–28999）',
                                  value,
                                ),
                              )
                          },
                        },
                      ]
                }
              >
                {target === 'middleware' ? (
                  <Select
                    className="w-44"
                    options={dedicated.map((item) => ({ value: item.alias, label: item.alias + ' · ' + item.instance_name }))}
                  />
                ) : (
                  <Input className="w-44" placeholder="5173" />
                )}
              </Form.Item>
              <Form.Item name="gateway_type" label={msg('网关')}>
                <Select
                  className="w-28"
                  options={[
                    { label: 'NodePort', value: 'nodeport' },
                    { label: 'Ingress', value: 'ingress' },
                  ]}
                />
              </Form.Item>
              <Form.Item
                noStyle
                shouldUpdate={(prev, next) => prev.gateway_type !== next.gateway_type || prev.target_type !== next.target_type}
              >
                {({ getFieldValue }) =>
                  getFieldValue('gateway_type') === 'nodeport' ? (
                    <Form.Item name="node_port" label="NodePort">
                      <InputNumber min={30000} max={32767} placeholder={msg('自动分配')} />
                    </Form.Item>
                  ) : null
                }
              </Form.Item>
              <Form.Item noStyle shouldUpdate={(prev, next) => prev.gateway_type !== next.gateway_type}>
                {({ getFieldValue }) =>
                  getFieldValue('gateway_type') === 'ingress' ? (
                    <Form.Item
                      name="ingress_host"
                      label="Ingress Host"
                      extra={msg('需将域名解析到集群 Ingress 入口地址。')}
                      rules={[{ required: true, message: msg('请输入 Ingress Host') }]}
                    >
                      <Input className="w-48" placeholder="preview.example.com" />
                    </Form.Item>
                  ) : null
                }
              </Form.Item>
              <Form.Item>
                <Button type="primary" htmlType="submit" icon={<Link2 size={14} />} loading={exposeLoading} disabled={idePortBlocked}>
                  {msg('开通端口')}
                </Button>
              </Form.Item>
            </Form>
            {exposeError ? <Alert type="error" showIcon title={exposeError} className="mb-3" /> : null}
            <Table<ExposedEndpoint>
              size="small"
              rowKey="id"
              pagination={false}
              dataSource={status.environment.exposed_endpoints ?? []}
              locale={{ emptyText: msg('暂无暴露端口') }}
              scroll={{ x: 1060 }}
              columns={[
                { title: 'ID', dataIndex: 'id', width: 130, render: (value: string) => <span className="font-mono">{value}</span> },
                {
                  title: msg('目标'),
                  dataIndex: 'target',
                  width: 140,
                  render: (value, row) => (row.target_type === 'ide_port' ? `${targetLabels.ide_port} · ${value}` : value),
                },
                { title: msg('网关'), dataIndex: 'gateway_type', width: 100, render: (value: string) => gatewayTypeLabel(value) },
                { title: msg('内部地址'), dataIndex: 'internal_host', minWidth: 180 },
                {
                  title: msg('外部地址'),
                  dataIndex: 'addresses',
                  minWidth: 260,
                  render: (_addresses: string[], row) => {
                    const externalUrls = endpointExternalUrls(row)
                    const matchedPrimary = endpointPrimaryUrl(row, window.location.hostname)
                    const primaryUrl = externalUrls.includes(matchedPrimary) ? matchedPrimary : externalUrls[0] || ''
                    const otherUrls = primaryUrl ? externalUrls.filter((url) => url !== primaryUrl) : []
                    if (!primaryUrl) return <Typography.Text type="secondary">-</Typography.Text>
                    return (
                      <div className="grid gap-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono break-all">{primaryUrl}</span>
                          {otherUrls.length ? (
                            <Popover
                              trigger="click"
                              title={msg('其他节点地址')}
                              content={
                                <div className="grid gap-1">
                                  {otherUrls.map((url) => (
                                    <div key={url} className="flex items-center justify-between gap-2">
                                      <span className="font-mono text-xs break-all">{url}</span>
                                      <Button
                                        size="small"
                                        type="text"
                                        icon={<Copy size={12} />}
                                        aria-label={msg('复制 {{0}}', url)}
                                        onClick={() => void copyAddress(url)}
                                      />
                                    </div>
                                  ))}
                                </div>
                              }
                            >
                              <Button size="small" type="link" className="!px-0">
                                {msg('其他节点 ({{0}})', otherUrls.length)}
                              </Button>
                            </Popover>
                          ) : null}
                        </div>
                        <Space size={4}>
                          <Button
                            size="small"
                            type="link"
                            className="!px-0"
                            href={primaryUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            icon={<ExternalLink size={13} />}
                          >
                            {msg('新标签页打开')}
                          </Button>
                          <Tooltip title={msg('复制')}>
                            <Button
                              size="small"
                              type="text"
                              icon={<Copy size={13} />}
                              aria-label={msg('复制')}
                              onClick={() => void copyAddress(primaryUrl)}
                            />
                          </Tooltip>
                        </Space>
                      </div>
                    )
                  },
                },
                {
                  title: msg('状态'),
                  key: 'status',
                  width: 230,
                  render: (_value, row) => <EndpointStatusTags status={row.id ? endpointStatuses.get(row.id) : undefined} />,
                },
                {
                  title: msg('操作'),
                  key: 'actions',
                  width: 100,
                  render: (_value, row) => (
                    <Popconfirm
                      title={msg('撤销 {{0}} · {{1}}？', status.environment.name, row.target)}
                      description={msg(
                        '将中断 {{0}} 访问 {{1}}',
                        row.gateway_type,
                        row.addresses?.join(msg('、')) || row.internal_host || row.id,
                      )}
                      okText={msg('确认撤销')}
                      cancelText={msg('取消')}
                      onConfirm={() => {
                        if (row.id) onUnexpose(row.id)
                      }}
                    >
                      <Button type="link" danger size="small" loading={unexposeLoading} disabled={!row.id} icon={<Unplug size={13} />}>
                        {msg('撤销')}
                      </Button>
                    </Popconfirm>
                  ),
                },
              ]}
            />
          </Section>
        </PanelBody>
      </Panel>
    </>
  )
}

export function TerminalPanel({ api, envId, active }: { api: AgentEnvContext['api']; envId: string; active: boolean }) {
  const msg = useMessage()

  const containerRef = useRef<HTMLDivElement>(null)
  const terminalRef = useRef<Terminal | null>(null)
  const fitRef = useRef<FitAddon | null>(null)
  const socketRef = useRef<WebSocket | null>(null)
  const [ready, setReady] = useState(false)
  const [connected, setConnected] = useState(false)
  const [connecting, setConnecting] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!active || !containerRef.current) return
    let disposed = false
    let cleanupTerminal: (() => void) | undefined
    void Promise.all([import('@xterm/xterm'), import('@xterm/xterm/css/xterm.css'), import('@xterm/addon-fit')])
      .then(([{ Terminal }, _style, { FitAddon }]) => {
        if (disposed || !containerRef.current) return
        const terminal = new Terminal({
          convertEol: true,
          cursorBlink: true,
          // xterm measures the cell on a canvas, which cannot resolve a
          // CSS variable: resolve the role to the concrete stack.
          fontFamily: fontFamily('font-num'),
          fontSize: 13,
          // xterm's parser cannot read a CSS variable; the shared helper resolves
          // the terminal roles to concrete values so this preview and CloudShell
          // stay one terminal.
          theme: terminalTheme(),
        })
        const fit = new FitAddon()
        terminal.loadAddon(fit)
        terminal.open(containerRef.current)
        fit.fit()
        terminal.focus()
        terminalRef.current = terminal
        fitRef.current = fit
        const inputDisposable = terminal.onData((data) => {
          const socket = socketRef.current
          if (socket?.readyState === WebSocket.OPEN) socket.send(data)
        })
        const resizeDisposable = terminal.onResize(({ cols, rows }) => {
          sendTerminalResize(socketRef.current, cols, rows)
        })
        const resize = () => {
          try {
            fit.fit()
          } catch {
            // The terminal may already be disposed during rapid drawer transitions.
          }
        }
        const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null
        observer?.observe(containerRef.current)
        cleanupTerminal = () => {
          observer?.disconnect()
          inputDisposable.dispose()
          resizeDisposable.dispose()
          fitRef.current = null
        }
        setReady(true)
      })
      .catch((reason) => setError(errorMessage(reason)))

    return () => {
      disposed = true
      cleanupTerminal?.()
      socketRef.current?.close()
      socketRef.current = null
      terminalRef.current?.dispose()
      terminalRef.current = null
      setReady(false)
      setConnected(false)
      setConnecting(false)
    }
  }, [active])

  const connect = useCallback(() => {
    if (!ready || socketRef.current) return
    setError('')
    terminalRef.current?.write('\r\n[connecting to envd /v1/pty]\r\n')
    const decoder = new TextDecoder('utf-8')
    let socket: WebSocket
    try {
      socket = new WebSocket(api.ptyWsUrl(envId))
    } catch (reason) {
      setError(errorMessage(reason))
      return
    }
    setConnecting(true)
    socket.binaryType = 'arraybuffer'
    socket.onopen = () => {
      if (socketRef.current !== socket) return
      setConnecting(false)
      try {
        fitRef.current?.fit()
      } catch {
        // The terminal may already be disposed during rapid drawer transitions.
      }
      const terminal = terminalRef.current
      if (terminal) sendTerminalResize(socket, terminal.cols, terminal.rows)
      setConnected(true)
      terminalRef.current?.write('[connected]\r\n')
    }
    socket.onmessage = (event) => {
      if (socketRef.current !== socket) return
      if (typeof event.data === 'string') terminalRef.current?.write(event.data)
      else if (event.data instanceof ArrayBuffer) terminalRef.current?.write(decoder.decode(new Uint8Array(event.data), { stream: true }))
    }
    socket.onclose = (event) => {
      if (socketRef.current !== socket) return
      setConnecting(false)
      const reason = currentMessage('终端已断开（{{0}}）{{1}}，可重新连接。', event.code, event.reason || '')
      setError(reason)
      terminalRef.current?.writeln('\r\n' + reason)
      const tail = decoder.decode()
      if (tail) terminalRef.current?.write(tail)
      setConnected(false)
      if (socketRef.current === socket) socketRef.current = null
    }
    socket.onerror = () => {
      if (socketRef.current === socket) setError(currentMessage('PTY WebSocket 连接失败'))
    }
    socketRef.current = socket
  }, [api, envId, ready])

  const disconnect = () => {
    socketRef.current?.close()
    socketRef.current = null
    setConnected(false)
    setConnecting(false)
  }

  return (
    <section className="grid min-w-0 gap-3" data-testid="agentenv-terminal-panel">
      <div className="flex flex-wrap items-center gap-2">
        <Typography.Text type="secondary">{msg('终端直接连接 envd /v1/pty，关闭抽屉或切换标签时会断开连接。')}</Typography.Text>
        <Space className="ml-auto">
          <Button
            size="small"
            type="primary"
            icon={<PlugZap size={14} />}
            disabled={!ready || connected || connecting}
            loading={connecting}
            onClick={connect}
          >
            {connecting ? msg('连接中') : error ? msg('重新连接') : msg('连接终端')}
          </Button>
          <Button size="small" danger disabled={!connected && !connecting} onClick={disconnect}>
            {msg('断开')}
          </Button>
        </Space>
      </div>
      {error ? <Alert type="error" showIcon title={error} /> : null}
      <div ref={containerRef} className="agentenv-terminal" aria-label={msg('PTY 终端')} />
    </section>
  )
}

function sendTerminalResize(socket: WebSocket | null, cols: number, rows: number) {
  if (socket?.readyState !== WebSocket.OPEN) return
  socket.send(`\x01${JSON.stringify({ type: 'resize', cols, rows })}`)
}

export function NoVncPanel({ src, ready, active }: { src: string; ready: boolean; active: boolean }) {
  const msg = useMessage()

  const frameRef = useRef<HTMLIFrameElement>(null)
  const [attempt, setAttempt] = useState(0)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const frame = frameRef.current
    return () => {
      if (frame) frame.src = 'about:blank'
    }
  }, [])

  if (!active) return null
  return (
    <section className="grid min-w-0 gap-3" data-testid="agentenv-novnc-panel">
      {!ready ? <Alert type="warning" showIcon title={msg('Browser Sidecar 尚未就绪，noVNC 可能暂时无法连接。')} /> : null}
      <Button
        onClick={() => {
          setFailed(false)
          setAttempt((n) => n + 1)
        }}
      >
        {msg('重新连接 noVNC')}
      </Button>
      {failed && <Alert type="error" title={msg('noVNC 页面加载失败，请刷新重试')} />}
      <iframe
        key={attempt}
        ref={frameRef}
        onError={() => setFailed(true)}
        className="agentenv-novnc"
        title="Browser noVNC"
        src={src}
        allow="clipboard-read; clipboard-write"
      />
    </section>
  )
}
