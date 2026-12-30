import { dshMcpPatch } from '@/domain/mcp-client-configs'
import { useMessage } from '@/shell/i18n/messages'
import { Alert, Button, Checkbox, Collapse, Form, Input, Modal, Select, Space, Tabs, Tag, Typography, message } from 'antd'
import { Copy, Download } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import type { AgentEnvContext } from '../domain/context'
import { errorMessage } from '../domain/helpers'
import type { EnvironmentInstance, MCPGatewayToken } from '../domain/types'

type ClientKey = 'antigravity' | 'codex' | 'dsh' | 'claude'

interface LocalAgentFormValues {
  name: string
  ttl_minutes: number
  allow_expose: boolean
}

const CLIENT_TABS: Array<{ key: ClientKey; label: string; dir: string }> = [
  { key: 'antigravity', label: 'Antigravity', dir: '~/.gemini/config/skills' },
  { key: 'codex', label: 'Codex CLI', dir: '~/.codex/skills' },
  { key: 'dsh', label: 'dsh', dir: '~/.dsh/skills' },
  { key: 'claude', label: 'Claude Code', dir: '~/.claude/skills' },
]

function absoluteEndpoint(raw: string | undefined): string {
  const value = raw?.trim() || '/api/v1/agentenv/mcp/gateway'
  try {
    return new URL(value, window.location.origin).toString()
  } catch {
    return value
  }
}

function formatSnippet(client: ClientKey, value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (client === 'claude' || value === undefined || value === null) return ''
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}

function fallbackClientSnippet(client: Exclude<ClientKey, 'dsh'>, endpoint: string, token: string): string {
  if (client === 'antigravity') {
    return JSON.stringify(
      {
        mcpServers: {
          agentenv: {
            type: 'http',
            url: endpoint,
            headers: { Authorization: `Bearer ${token}` },
          },
        },
      },
      null,
      2,
    )
  }
  if (client === 'codex') {
    return `[mcp_servers.agentenv]\nurl = ${JSON.stringify(endpoint)}\nbearer_token_env_var = "AGENTENV_GATEWAY_TOKEN"\n`
  }
  return `claude mcp add --transport http agentenv ${endpoint} --header "Authorization: Bearer ${token}"`
}

const SKILL = 'agentenv-remote-delegate'
const LOAD_ENV = 'source ~/.config/kubecube/agentenv.env'
const CHECK_COMMAND = `${LOAD_ENV} && curl --cacert "$HOME/.config/kubecube/ca.crt" --fail-with-body -sS -X POST "$AGENTENV_GATEWAY_URL" -H "Authorization: Bearer $AGENTENV_GATEWAY_TOKEN" -H "Content-Type: application/json" --data '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'`

function setupCommand(endpoint: string, token: string) {
  return `(umask 077
mkdir -p ~/.config/kubecube &&
cat > ~/.config/kubecube/agentenv.env <<'EOF'
export AGENTENV_GATEWAY_URL='${endpoint.replaceAll("'", "'\\''")}'
export AGENTENV_GATEWAY_TOKEN='${token}'
export AGENTENV_CA_CERT="$HOME/.config/kubecube/ca.crt"
EOF
chmod 600 ~/.config/kubecube/agentenv.env)`
}

function installCommand(url: string, target: string) {
  const dir = target.replace(/^~/, '$HOME')
  const zip = `~/.config/kubecube/${SKILL}.zip`
  return `${LOAD_ENV} && curl --cacert "$AGENTENV_CA_CERT" --fail-with-body -sSL -H "Authorization: Bearer $AGENTENV_GATEWAY_TOKEN" '${url.replaceAll("'", "'\\''")}' -o ${zip} && mkdir -p "${dir}" && unzip -o ${zip} -d "${dir}" && chmod +x "${dir}/${SKILL}/scripts/run-remote.sh"`
}

interface Connection {
  issued: MCPGatewayToken<'env_external'>
  allowExpose: boolean
}

function ConnectionGuide({
  issued,
  allowExpose,
  context,
  env,
}: Connection & { context: AgentEnvContext; env: EnvironmentInstance | null }) {
  const msg = useMessage()
  const [target, setTarget] = useState(CLIENT_TABS[0].dir)
  const [loading, setLoading] = useState({ ca: false, skill: false })
  const endpoint = absoluteEndpoint(issued.gateway_endpoint)
  const token = issued.token ?? ''
  const skillUrl = issued.skill_download_url || context.api.gatewaySkillZipUrl()
  const bound = Boolean(env?.llm_provider_id)
  const toolCount = issued.allowed_tools?.length ?? (allowExpose ? 47 : 45)

  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value)
      void message.success(msg('已复制'))
    } catch {
      void message.error(msg('复制失败，请手动选择文本复制'))
    }
  }

  const download = async (kind: 'ca' | 'skill') => {
    const ca = kind === 'ca'
    setLoading((prev) => ({ ...prev, [kind]: true }))
    try {
      const path = ca ? issued.ca_cert_url || context.api.gatewayCACertUrl() : skillUrl
      const response = await fetch(path, { method: 'GET', credentials: 'same-origin' })
      if (ca && response.status === 204) {
        void message.info(msg('平台未配置自签 CA，无需下载证书。'))
        return
      }
      if (!response.ok) throw new Error(msg('下载失败（HTTP {{0}}）', response.status))
      if (typeof URL.createObjectURL !== 'function') throw new Error(msg('当前浏览器不支持下载文件'))
      const url = URL.createObjectURL(await response.blob())
      try {
        const link = document.createElement('a')
        link.href = url
        link.download = ca ? 'ca.crt' : `${SKILL}.zip`
        link.click()
      } finally {
        URL.revokeObjectURL(url)
      }
    } catch (reason) {
      void message.error(errorMessage(reason))
    } finally {
      setLoading((prev) => ({ ...prev, [kind]: false }))
    }
  }

  const copyButton = (label: string, value: string) => (
    <Button size="small" icon={<Copy size={13} />} onClick={() => void copy(value)}>
      {label}
    </Button>
  )
  const snippet = (title: ReactNode, value: string, action: string) => (
    <div className="grid min-w-0 gap-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {title}
        {copyButton(action, value)}
      </div>
      <pre className="m-0 max-h-56 overflow-auto rounded-md border border-line-soft bg-lane p-2 font-mono text-xs wrap-anywhere whitespace-pre-wrap">
        <code>{value}</code>
      </pre>
    </div>
  )

  const promptPrefix = msg('先在本机执行 {{0}}，不要打印令牌。使用 {{1}} Skill，', LOAD_ENV, SKILL)
  const prompts = [
    {
      title: msg('远端 dsh 异步编码与同会话续跑'),
      task: msg(
        '让远端 dsh 在 /workspace/manual_dsh 实现 Python 加法函数并运行单测。用返回的 session_id 续跑，补充负数用例并重测，只汇报测试结果和会话 ID。',
      ),
      needsLLM: true,
    },
    {
      title: msg('远端 codex 异步任务'),
      task: msg(
        '让远端 codex 在 /workspace 编写并测试一个 Python 去重函数，要求保留原顺序。等待任务结束，汇报变更文件、测试结果和 session_id。',
      ),
      needsLLM: true,
    },
    {
      title: msg('远端 Playwright 端测并拉回截图'),
      task: msg(
        '用 --cmd 在远端运行最小 Playwright 端测，渲染一个中文页面并断言标题。保存截图到 test-results/demo.png，用 --artifact-glob 和 --pull-artifacts-dir 拉回本机并告诉我保存路径。',
      ),
      needsLLM: false,
    },
  ]
  const modeB = (
    <div className="grid gap-3">
      {snippet(
        <Space wrap>
          <Typography.Text strong>{msg('安装 Skill')}</Typography.Text>
          <Select
            aria-label={msg('安装位置')}
            size="small"
            className="w-36"
            value={target}
            onChange={setTarget}
            options={[...CLIENT_TABS.map(({ label, dir }) => ({ label, value: dir })), { label: msg('项目级'), value: '.agents/skills' }]}
          />
          <Typography.Text code>{target}</Typography.Text>
        </Space>,
        installCommand(absoluteEndpoint(skillUrl), target),
        msg('复制安装命令'),
      )}
      {prompts.map(({ title, task, needsLLM }) => (
        <div
          key={title}
          className={`min-w-0 rounded-md border p-2 ${needsLLM && bound ? 'border-brand bg-brand-soft' : 'border-line-soft'}`}
        >
          <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
            <Space wrap>
              <Typography.Text strong>{title}</Typography.Text>
              {needsLLM && !bound ? <Tag color="warning">{msg('需绑定平台 LLM')}</Tag> : <Tag color="success">{msg('可用')}</Tag>}
            </Space>
            {copyButton(msg('复制提示词'), promptPrefix + task)}
          </div>
          <Typography.Text type="secondary">{promptPrefix + task}</Typography.Text>
        </div>
      ))}
    </div>
  )

  const modeA = (
    <div className="grid gap-3">
      <Tabs
        size="small"
        defaultActiveKey="dsh"
        items={CLIENT_TABS.map(({ key, label }) => {
          // Older gateways return a plugins mapping that the dsh patch loader cannot read.
          const config =
            key === 'dsh'
              ? dshMcpPatch([{ serverName: 'agentenv', endpoint, token }])
              : formatSnippet(key, issued.client_configs?.[key]) || fallbackClientSnippet(key, endpoint, token)
          const codex = key === 'codex'
          return {
            key,
            label,
            children: (
              <div className="grid gap-2">
                {snippet(<Typography.Text strong>{msg('{{0}} 配置', label)}</Typography.Text>, config, msg('复制配置'))}
                {snippet(
                  <Typography.Text type="secondary">
                    {codex
                      ? msg('为 bearer_token_env_var 加载 AGENTENV_GATEWAY_TOKEN，并信任自签证书。')
                      : msg('在同一终端设置证书后启动 {{0}}。', label)}
                  </Typography.Text>,
                  codex
                    ? `${LOAD_ENV} && SSL_CERT_FILE="$HOME/.config/kubecube/ca.crt" codex`
                    : 'export NODE_EXTRA_CA_CERTS="$HOME/.config/kubecube/ca.crt"',
                  msg('复制启动命令'),
                )}
              </div>
            ),
          }
        })}
      />
      {snippet(
        <Typography.Text strong>{msg('本地 Agent 示例')}</Typography.Text>,
        msg(
          '请直接调用 agentenv 的 MCP 工具。用 env_describe 查看环境，用 file_write 写一个中文首页，用 process_start 在 8123 端口启动服务，再用 browser_navigate 和 browser_snapshot 验证标题。',
        ) + (issued.allowed_tools?.includes('env_expose') ? msg('用 env_expose 开通预览并返回地址，待我确认后用 env_unexpose 撤销。') : ''),
        msg('复制提示词'),
      )}
    </div>
  )

  return (
    <div className="grid grid-cols-1 gap-3">
      <Alert type="warning" showIcon title={msg('仅显示一次，请立即复制保存')} />
      <div className="grid gap-1.5">
        <Typography.Text strong>{msg('基础凭据与环境变量')}</Typography.Text>
        <div className="flex flex-wrap items-center gap-2">
          <Typography.Text code className="min-w-0 break-all">
            {token}
          </Typography.Text>
          {copyButton(msg('复制令牌'), token)}
        </div>
        <Typography.Text type="secondary" className="break-all">
          {msg('网关地址')} <span className="font-mono">{endpoint}</span>
        </Typography.Text>
        <Space wrap>
          <Button size="small" icon={<Download size={13} />} loading={loading.ca} onClick={() => void download('ca')}>
            {msg('下载 CA 证书')}
          </Button>
          <Button size="small" icon={<Download size={13} />} loading={loading.skill} onClick={() => void download('skill')}>
            {msg('下载 Skill 包')}
          </Button>
          <Typography.Text type="secondary">{msg('将证书保存到 ~/.config/kubecube/ca.crt')}</Typography.Text>
        </Space>
      </div>
      {snippet(
        <Typography.Text>{msg('在本机终端写入 ~/.config/kubecube/agentenv.env')}</Typography.Text>,
        setupCommand(endpoint, token),
        msg('复制环境变量'),
      )}
      <Alert
        type={bound ? 'info' : 'warning'}
        showIcon
        title={
          bound
            ? msg('已绑定平台 LLM{{0}}。模式 B 支持远端 dsh / codex 异步编码和 --cmd 端测。', env?.llm_model ? `（${env.llm_model}）` : '')
            : msg('未绑定平台 LLM。模式 B 仅支持 --cmd 确定性命令。编码请切换到「模式 A：MCP 直调工具」，使用本地大模型。')
        }
      />
      <Tabs
        size="small"
        defaultActiveKey="mode_b"
        items={[
          { key: 'mode_b', label: msg('模式 B：Skill 异步委派（推荐）'), children: modeB },
          { key: 'mode_a', label: msg('模式 A：MCP 直调工具'), children: modeA },
        ]}
      />
      <Collapse
        size="small"
        items={[
          {
            key: 'check',
            label: msg('连通性检查（排障用）'),
            children: snippet(
              <Typography.Text>{msg('通过严格 TLS 校验调用 tools/list，预计返回 {{0}} 个工具。', toolCount)}</Typography.Text>,
              CHECK_COMMAND,
              msg('复制检查命令'),
            ),
          },
        ]}
      />
    </div>
  )
}

export function LocalAgentConnectModal({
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
  const msg = useMessage()
  const [form] = Form.useForm<LocalAgentFormValues>()
  const [issuing, setIssuing] = useState(false)
  const [error, setError] = useState('')
  const [connection, setConnection] = useState<Connection | null>(null)
  const envId = env?.id
  const envName = env?.name

  const close = () => {
    setConnection(null)
    setError('')
    onClose()
  }

  const handleFinish = async (values: LocalAgentFormValues) => {
    if (!envId) return
    setError('')
    setIssuing(true)
    try {
      const created = await context.api.createMCPGatewayToken({
        name: values.name.trim(),
        scope_type: 'env_external',
        env_id: envId,
        ttl_minutes: values.ttl_minutes,
        allow_expose: Boolean(values.allow_expose),
      })
      setConnection({ issued: created, allowExpose: Boolean(values.allow_expose) })
    } catch (reason) {
      setError(errorMessage(reason))
    } finally {
      setIssuing(false)
    }
  }

  return (
    <Modal
      open={open}
      title={msg('本地 Agent 接入')}
      width="min(780px, 96vw)"
      destroyOnHidden
      onCancel={close}
      footer={
        connection ? (
          <Button type="primary" onClick={close}>
            {msg('完成')}
          </Button>
        ) : undefined
      }
      okText={msg('签发令牌')}
      cancelText={msg('取消')}
      confirmLoading={issuing}
      onOk={() => form.submit()}
    >
      {connection ? (
        <ConnectionGuide {...connection} context={context} env={env} />
      ) : (
        <Form
          form={form}
          layout="vertical"
          initialValues={{
            name: `local-${envName ?? envId ?? ''}`,
            ttl_minutes: 1440,
            allow_expose: false,
          }}
          onFinish={(values) => void handleFinish(values)}
        >
          {error ? <Alert className="mb-3" type="error" showIcon title={error} /> : null}
          <Form.Item name="name" label={msg('令牌名称')} rules={[{ required: true, message: msg('请输入令牌名称') }]}>
            <Input />
          </Form.Item>
          <Form.Item name="ttl_minutes" label={msg('有效期')}>
            <Select
              options={[
                { value: 60, label: msg('1 小时') },
                { value: 1440, label: msg('24 小时') },
                { value: 10080, label: msg('7 天') },
                { value: 43200, label: msg('30 天') },
              ]}
            />
          </Form.Item>
          <Form.Item
            name="allow_expose"
            valuePropName="checked"
            extra={msg('默认只允许读写文件、执行命令与异步任务；勾选后可开通或撤销外部预览端口。')}
          >
            <Checkbox>{msg('允许开通/撤销外部预览端口')}</Checkbox>
          </Form.Item>
        </Form>
      )}
    </Modal>
  )
}
