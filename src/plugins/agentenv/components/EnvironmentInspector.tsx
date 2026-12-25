import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Alert,
  Button,
  Drawer,
  Form,
  type FormInstance,
  Input,
  InputNumber,
  Segmented,
  Select,
  Space,
  Table,
  Tag,
  Typography,
  message,
} from 'antd'
import { Link2, PlugZap, RefreshCw, Unplug } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { FitAddon } from '@xterm/addon-fit'
import type { Terminal } from '@xterm/xterm'
import type { AgentEnvContext } from '../domain/context'
import { errorMessage, gitRepos } from '../domain/helpers'
import { bootstrapFailure, gatewayTypeLabel, middlewareModeLabel } from '../domain/labels'
import type { EnvironmentGitConfig, EnvironmentInstance, EnvironmentStatus, ExposedEndpoint } from '../domain/types'
import { DynamicMiddlewaresPanel } from './DynamicMiddlewaresPanel'
import { StateBlock } from './StateBlock'
import { ToolchainStatusPanel, environmentSupportsToolchain } from './ToolchainStatusPanel'
import { Panel, PanelBody, PanelToolbar, Section, SectionTitle } from '@/shell/components/primitives.tsx'
import { fontFamily, terminalTheme } from '@/shell/token-values.ts'

type InspectorPanel = 'overview' | 'middlewares' | 'terminal' | 'novnc'
interface ExposeFormValues {
  target_type: string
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
}: {
  open: boolean
  env: EnvironmentInstance | null
  context: AgentEnvContext
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const [panel, setPanel] = useState<InspectorPanel>('overview')
  const [exposeError, setExposeError] = useState('')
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
      void message.success('端口已开通')
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'environment-status', env?.id] })
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'environments'] })
    },
    onError: (error) => setExposeError(errorMessage(error)),
  })
  const unexpose = useMutation({
    mutationFn: (endpointId: string) => context.api.unexposeEnvironment(env!.id, endpointId),
    onSuccess: async () => {
      void message.success('端口已撤销')
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'environment-status', env?.id] })
      await queryClient.invalidateQueries({ queryKey: ['agentenv', 'environments'] })
    },
    onError: (error) => setExposeError(errorMessage(error)),
  })

  const statusData = status.data
  return (
    <Drawer
      open={open}
      size="min(1040px, 96vw)"
      destroyOnHidden
      title={env ? `环境详情：${env.name}` : '环境详情'}
      onClose={() => {
        setPanel('overview')
        setExposeError('')
        form.resetFields()
        onClose()
      }}
    >
      <StateBlock loading={status.isLoading} error={status.error} minHeight={260}>
        {statusData ? (
          <div className="grid min-w-0 gap-3">
            <Segmented
              block
              value={panel}
              options={[
                { label: '运行状态与网络', value: 'overview' },
                { label: '动态中间件', value: 'middlewares' },
                { label: 'PTY 终端', value: 'terminal' },
                { label: 'noVNC 浏览器', value: 'novnc' },
              ]}
              onChange={(value) => setPanel(value as InspectorPanel)}
            />

            {panel === 'overview' ? (
              <OverviewPanel
                context={context}
                status={statusData}
                git={template.data?.git_config}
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
              />
            ) : null}
            {panel === 'middlewares' ? (
              <DynamicMiddlewaresPanel context={context} env={statusData.environment} statusData={statusData} />
            ) : null}
            {panel === 'terminal' ? <TerminalPanel api={context.api} envId={statusData.environment.id} active /> : null}
            {panel === 'novnc' ? (
              <NoVncPanel active src={context.api.novncUrl(statusData.environment.id)} ready={statusData.runtime.cdp_ready} />
            ) : null}
          </div>
        ) : null}
      </StateBlock>
    </Drawer>
  )
}

function OverviewPanel({
  context,
  status,
  git,
  exposeError,
  exposeLoading,
  unexposeLoading,
  form,
  onRefresh,
  onExpose,
  onUnexpose,
}: {
  context: AgentEnvContext
  status: EnvironmentStatus
  git?: EnvironmentGitConfig
  exposeError: string
  exposeLoading: boolean
  unexposeLoading: boolean
  form: FormInstance<ExposeFormValues>
  onRefresh: () => void
  onExpose: (values: ExposeFormValues) => void
  onUnexpose: (endpointId: string) => void
}) {
  const runtime = status.runtime
  const failure = bootstrapFailure(status.environment)
  const repos = gitRepos(git)
  return (
    <>
      {failure ? <Alert type="error" showIcon title="初始化失败" description={failure} /> : null}
      <div className="grid gap-3 md:grid-cols-2">
        <Panel>
          <PanelToolbar
            start={<SectionTitle>Runtime 与 Browser Sidecar</SectionTitle>}
            end={
              <Button size="small" icon={<RefreshCw size={14} />} onClick={onRefresh}>
                刷新
              </Button>
            }
          />
          <PanelBody>
            <Space size={[6, 6]} wrap>
              <Tag color={runtime.ready ? 'success' : 'warning'}>
                {runtime.ready ? 'Pod 已就绪' : 'Pod 未就绪'} {runtime.pod_name}
              </Tag>
              <Tag color={runtime.envd_ok ? 'success' : 'default'}>envd {runtime.envd_ok ? '在线' : '未就绪'}</Tag>
              <Tag color={runtime.cdp_ready ? 'success' : 'default'}>CDP {runtime.cdp_ready ? '就绪' : '未开启'}</Tag>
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
            <Section title="Git 工作区">
              {repos.length ? (
                <div className="grid gap-3 text-sm">
                  {repos.map((repo, index) => (
                    <div className="grid gap-1.5" key={`${repo.repo_url}-${index}`}>
                      <span className="font-mono break-all">{repo.repo_url}</span>
                      <Space size={[6, 6]} wrap>
                        <Tag>{repo.branch || '默认分支'}</Tag>
                        {repo.commit ? <Tag>{repo.commit}</Tag> : null}
                        {repo.subdir ? <Tag>{repo.subdir}</Tag> : null}
                      </Space>
                    </div>
                  ))}
                </div>
              ) : (
                <Typography.Text type="secondary">模板未配置 Git 仓库</Typography.Text>
              )}
            </Section>
          </PanelBody>
        </Panel>
      </div>

      {environmentSupportsToolchain(status.environment) ? <ToolchainStatusPanel context={context} envId={status.environment.id} /> : null}

      <Panel>
        <PanelBody>
          <Section title="绑定中间件">
            <Table
              size="small"
              rowKey={(row) => `${row.instance_id}-${row.alias}`}
              pagination={false}
              dataSource={status.middlewares}
              locale={{ emptyText: '未绑定中间件' }}
              columns={[
                { title: 'Alias', dataIndex: 'alias', width: 130 },
                {
                  title: '模式',
                  dataIndex: 'mode',
                  width: 150,
                  render: (value: string) => middlewareModeLabel(value),
                },
                { title: '实例', dataIndex: 'instance_name', minWidth: 160 },
                { title: '模板', dataIndex: 'template_name', minWidth: 140 },
                {
                  title: '探活',
                  dataIndex: 'live',
                  width: 90,
                  render: (live: boolean) => <Tag color={live ? 'success' : 'error'}>{live ? '存活' : '异常'}</Tag>,
                },
              ]}
            />
          </Section>
        </PanelBody>
      </Panel>

      <Panel>
        <PanelBody>
          <Section title="外部调试与预览端口">
            <Form
              form={form}
              layout="inline"
              className="mb-3"
              onFinish={onExpose}
              initialValues={{ target_type: 'runtime_port', target: '5173', gateway_type: 'nodeport' }}
            >
              <Form.Item name="target_type" label="目标类型">
                <Select
                  className="w-36"
                  options={[
                    { label: 'Runtime 端口', value: 'runtime_port' },
                    { label: '独占中间件', value: 'middleware' },
                  ]}
                />
              </Form.Item>
              <Form.Item name="target" label="端口或 Alias" rules={[{ required: true, message: '请输入端口或 Alias' }]}>
                <Input className="w-44" placeholder="5173 或 mysql" />
              </Form.Item>
              <Form.Item name="gateway_type" label="网关">
                <Select
                  className="w-28"
                  options={[
                    { label: 'NodePort', value: 'nodeport' },
                    { label: 'Ingress', value: 'ingress' },
                    { label: 'Proxy', value: 'proxy' },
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
                      <InputNumber min={30000} max={32767} placeholder="自动分配" />
                    </Form.Item>
                  ) : null
                }
              </Form.Item>
              <Form.Item noStyle shouldUpdate={(prev, next) => prev.gateway_type !== next.gateway_type}>
                {({ getFieldValue }) =>
                  getFieldValue('gateway_type') === 'ingress' ? (
                    <Form.Item name="ingress_host" label="Ingress Host" rules={[{ required: true, message: '请输入 Ingress Host' }]}>
                      <Input className="w-48" placeholder="preview.example.com" />
                    </Form.Item>
                  ) : null
                }
              </Form.Item>
              <Form.Item>
                <Button type="primary" htmlType="submit" icon={<Link2 size={14} />} loading={exposeLoading}>
                  开通端口
                </Button>
              </Form.Item>
            </Form>
            {exposeError ? <Alert type="error" showIcon title={exposeError} className="mb-3" /> : null}
            <Table<ExposedEndpoint>
              size="small"
              rowKey="id"
              pagination={false}
              dataSource={status.environment.exposed_endpoints ?? []}
              locale={{ emptyText: '暂无暴露端口' }}
              columns={[
                { title: 'ID', dataIndex: 'id', width: 130, render: (value: string) => <span className="font-mono">{value}</span> },
                { title: '目标', dataIndex: 'target', width: 140 },
                { title: '网关', dataIndex: 'gateway_type', width: 100, render: (value: string) => gatewayTypeLabel(value) },
                { title: '内部地址', dataIndex: 'internal_host', minWidth: 180 },
                {
                  title: '外部地址',
                  dataIndex: 'addresses',
                  minWidth: 220,
                  render: (addresses: string[]) => <span className="font-mono">{addresses?.join(', ') || '-'}</span>,
                },
                {
                  title: '操作',
                  key: 'actions',
                  width: 100,
                  render: (_value, row) => (
                    <Button
                      type="link"
                      danger
                      size="small"
                      loading={unexposeLoading}
                      disabled={!row.id}
                      icon={<Unplug size={13} />}
                      onClick={() => {
                        if (row.id) onUnexpose(row.id)
                      }}
                    >
                      撤销
                    </Button>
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
  const containerRef = useRef<HTMLDivElement>(null)
  const terminalRef = useRef<Terminal | null>(null)
  const fitRef = useRef<FitAddon | null>(null)
  const socketRef = useRef<WebSocket | null>(null)
  const [ready, setReady] = useState(false)
  const [connected, setConnected] = useState(false)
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
    }
  }, [active])

  const connect = useCallback(() => {
    if (!ready) return
    socketRef.current?.close()
    setError('')
    terminalRef.current?.write('\r\n[connecting to envd /v1/pty]\r\n')
    const decoder = new TextDecoder('utf-8')
    const socket = new WebSocket(api.ptyWsUrl(envId))
    socket.binaryType = 'arraybuffer'
    socket.onopen = () => {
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
      if (typeof event.data === 'string') terminalRef.current?.write(event.data)
      else if (event.data instanceof ArrayBuffer) terminalRef.current?.write(decoder.decode(new Uint8Array(event.data), { stream: true }))
    }
    socket.onclose = () => {
      const tail = decoder.decode()
      if (tail) terminalRef.current?.write(tail)
      setConnected(false)
      if (socketRef.current === socket) socketRef.current = null
    }
    socket.onerror = () => setError('PTY WebSocket 连接失败')
    socketRef.current = socket
  }, [api, envId, ready])

  const disconnect = () => {
    socketRef.current?.close()
    socketRef.current = null
    setConnected(false)
  }

  return (
    <section className="grid min-w-0 gap-3" data-testid="agentenv-terminal-panel">
      <div className="flex flex-wrap items-center gap-2">
        <Typography.Text type="secondary">终端直接连接 envd /v1/pty，关闭抽屉或切换标签时会断开连接。</Typography.Text>
        <Space className="ml-auto">
          <Button size="small" type="primary" icon={<PlugZap size={14} />} disabled={!ready || connected} onClick={connect}>
            连接终端
          </Button>
          <Button size="small" danger disabled={!connected} onClick={disconnect}>
            断开
          </Button>
        </Space>
      </div>
      {error ? <Alert type="error" showIcon title={error} /> : null}
      <div ref={containerRef} className="agentenv-terminal" aria-label="PTY 终端" />
    </section>
  )
}

function sendTerminalResize(socket: WebSocket | null, cols: number, rows: number) {
  if (socket?.readyState !== WebSocket.OPEN) return
  socket.send(`\x01${JSON.stringify({ type: 'resize', cols, rows })}`)
}

export function NoVncPanel({ src, ready, active }: { src: string; ready: boolean; active: boolean }) {
  const frameRef = useRef<HTMLIFrameElement>(null)

  useEffect(() => {
    const frame = frameRef.current
    return () => {
      if (frame) frame.src = 'about:blank'
    }
  }, [])

  if (!active) return null
  return (
    <section className="grid min-w-0 gap-3" data-testid="agentenv-novnc-panel">
      {!ready ? <Alert type="warning" showIcon title="Browser Sidecar 尚未就绪，noVNC 可能暂时无法连接。" /> : null}
      <iframe ref={frameRef} className="agentenv-novnc" title="Browser noVNC" src={src} allow="clipboard-read; clipboard-write" />
    </section>
  )
}
