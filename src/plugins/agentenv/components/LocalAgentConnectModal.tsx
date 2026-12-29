import { useMessage } from '@/shell/i18n/messages'
import { Alert, Button, Checkbox, Form, Input, Modal, Select, Space, Tabs, Typography, message } from 'antd'
import { Copy, Download } from 'lucide-react'
import { useState } from 'react'
import type { AgentEnvContext } from '../domain/context'
import { errorMessage } from '../domain/helpers'
import type { EnvironmentInstance, MCPGatewayToken } from '../domain/types'

type ClientKey = 'antigravity' | 'codex' | 'dsh' | 'claude'

interface LocalAgentFormValues {
  name: string
  ttl_minutes: number
  allow_expose: boolean
}

const CLIENT_TABS: Array<{ key: ClientKey; label: string }> = [
  { key: 'antigravity', label: 'Antigravity' },
  { key: 'codex', label: 'Codex CLI' },
  { key: 'dsh', label: 'dsh' },
  { key: 'claude', label: 'Claude Code' },
]

function absoluteEndpoint(raw: string | undefined): string {
  const value = raw?.trim() || '/api/v1/agentenv/mcp/gateway'
  try {
    return new URL(value, window.location.origin).toString()
  } catch {
    return value
  }
}

function formatSnippet(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (value === undefined || value === null) return ''
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}

function fallbackClientSnippet(client: ClientKey, endpoint: string, token: string): string {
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
  if (client === 'dsh') {
    return `# ~/.dsh/cordis.patch.yml\nplugins:\n  '@deepseek-ai/dsh-mcp-client':\n    url: ${JSON.stringify(endpoint)}\n    headers:\n      Authorization: "Bearer ${token}"\n`
  }
  return `claude mcp add --transport http agentenv ${endpoint} --header "Authorization: Bearer ${token}"`
}

function connectivityCommand(endpoint: string, token: string): string {
  const payload = JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'kubecube-console', version: '1' },
    },
  })
  return `NODE_EXTRA_CA_CERTS="$HOME/.config/kubecube/ca.crt" curl --fail-with-body -sS -X POST "${endpoint}" -H "Authorization: Bearer ${token}" -H "Content-Type: application/json" --data '${payload}'`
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
  const [issued, setIssued] = useState<MCPGatewayToken<'env_external'> | null>(null)
  const [activeClient, setActiveClient] = useState<ClientKey>('antigravity')
  const [caLoading, setCaLoading] = useState(false)
  const envId = env?.id
  const envName = env?.name

  const close = () => {
    setIssued(null)
    setError('')
    onClose()
  }

  const copy = async (value: string, label?: string) => {
    try {
      await navigator.clipboard.writeText(value)
      void message.success(label ? msg('已复制{{0}}', label) : msg('已复制'))
    } catch {
      void message.error(msg('复制失败，请手动选择文本复制'))
    }
  }

  const downloadCACert = async () => {
    setCaLoading(true)
    try {
      const response = await fetch(context.api.gatewayCACertUrl(), {
        method: 'GET',
        credentials: 'same-origin',
      })
      if (response.status === 204) {
        void message.info(msg('平台未配置自签 CA，无需下载证书。'))
        return
      }
      if (!response.ok) throw new Error(msg('下载 CA 证书失败（HTTP {{0}}）', response.status))
      const blob = await response.blob()
      if (typeof URL.createObjectURL !== 'function') throw new Error(msg('当前浏览器不支持下载文件'))
      const url = URL.createObjectURL(blob)
      try {
        const link = document.createElement('a')
        link.href = url
        link.download = 'kubecube-ca.crt'
        link.click()
      } finally {
        URL.revokeObjectURL(url)
      }
    } catch (reason) {
      void message.error(errorMessage(reason))
    } finally {
      setCaLoading(false)
    }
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
      setIssued(created)
      setActiveClient('antigravity')
    } catch (reason) {
      setError(errorMessage(reason))
    } finally {
      setIssuing(false)
    }
  }

  const endpoint = absoluteEndpoint(issued?.gateway_endpoint)
  const token = issued?.token ?? ''
  const snippetFor = (client: ClientKey) =>
    formatSnippet(issued?.client_configs?.[client]) || fallbackClientSnippet(client, endpoint, token)
  const command = connectivityCommand(endpoint, token)

  const tabs = CLIENT_TABS.map(({ key, label }) => {
    const snippet = snippetFor(key)
    return {
      key,
      label,
      children: (
        <div className="grid gap-2">
          <pre className="m-0 max-h-56 overflow-auto rounded-md border border-line-soft bg-lane p-3 font-mono text-xs whitespace-pre-wrap break-all">
            <code>{snippet}</code>
          </pre>
          <div>
            <Button size="small" icon={<Copy size={13} />} onClick={() => void copy(snippet, msg('{{0}} 配置', label))}>
              {msg('复制配置')}
            </Button>
          </div>
        </div>
      ),
    }
  })

  return (
    <Modal
      open={open}
      title={msg('本地 Agent 接入')}
      width="min(720px, 96vw)"
      destroyOnHidden
      onCancel={close}
      footer={
        issued ? (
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
      {issued ? (
        <div className="grid gap-3">
          <Alert type="warning" showIcon title={msg('仅显示一次，请立即复制保存')} />
          <div className="grid gap-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Typography.Text strong>{msg('访问令牌')}</Typography.Text>
              <Button size="small" icon={<Copy size={13} />} onClick={() => void copy(token, msg('令牌'))}>
                {msg('复制令牌')}
              </Button>
            </div>
            <Typography.Text code className="break-all">
              {token}
            </Typography.Text>
            <Typography.Text type="secondary" className="font-mono break-all">
              {endpoint}
            </Typography.Text>
          </div>
          <Space wrap>
            <Button size="small" icon={<Download size={13} />} loading={caLoading} onClick={() => void downloadCACert()}>
              {msg('下载 CA 证书')}
            </Button>
            <Typography.Text type="secondary">{msg('保存到 ~/.config/kubecube/ca.crt')}</Typography.Text>
          </Space>
          <Tabs activeKey={activeClient} onChange={(key) => setActiveClient(key as ClientKey)} items={tabs} />
          <div className="grid gap-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Typography.Text strong>{msg('连通性检查')}</Typography.Text>
              <Button size="small" icon={<Copy size={13} />} onClick={() => void copy(command, msg('检查命令'))}>
                {msg('复制命令')}
              </Button>
            </div>
            <pre className="m-0 overflow-auto rounded-md border border-line-soft bg-lane p-3 font-mono text-xs whitespace-pre-wrap break-all">
              <code>{command}</code>
            </pre>
          </div>
        </div>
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
