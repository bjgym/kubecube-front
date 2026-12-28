import { msg, useMessage } from '@/shell/i18n/messages'
import { Segmented, Alert, Button, Input, Modal, Tabs, Typography, message } from 'antd'
import { Copy } from 'lucide-react'
import { useState, type ReactNode } from 'react'

export interface McpClientConfig {
  key: string
  label: string
  value: string
  description?: string
  setup?: string
  powerShellSetup?: string
  powerShellValue?: string
}

async function copyText(value: string) {
  try {
    await navigator.clipboard.writeText(value)
    void message.success(msg('已复制到剪贴板'))
  } catch {
    void message.error(msg('复制失败，请手动选择文本复制'))
  }
}

/** One consistent, once-only secret reveal for every MCP token surface. */
export function McpOnboardingDialog({
  open,
  title,
  description,
  endpoint,
  token,
  configs,
  onClose,
}: {
  open: boolean
  title: string
  description?: ReactNode
  endpoint: string
  token: string
  configs: McpClientConfig[]
  onClose: () => void
}) {
  const msg = useMessage()

  const [shell, setShell] = useState('POSIX')
  const requestClose = () => {
    Modal.confirm({
      title: msg('关闭后将无法再次查看令牌'),
      content: msg('请确认已经复制令牌和客户端配置。若尚未保存，请取消并继续复制。'),
      okText: msg('仍要关闭'),
      cancelText: msg('继续保存'),
      onOk: onClose,
    })
  }

  return (
    <Modal
      open={open}
      title={title}
      width="min(780px, 96vw)"
      destroyOnHidden
      onCancel={requestClose}
      footer={
        <Button type="primary" onClick={onClose}>
          {msg('我已妥善保存')}
        </Button>
      }
      data-test="mcp-onboarding"
    >
      <div className="grid min-w-0 gap-3">
        <Alert type="warning" showIcon title={msg('令牌仅显示这一次；包含令牌的配置也应按凭据妥善保管。')} />
        {description ? <Typography.Paragraph type="secondary">{description}</Typography.Paragraph> : null}
        <div>
          <Typography.Text strong>MCP Endpoint</Typography.Text>
          <div className="mt-2 break-all">
            <Typography.Text code copyable>
              {endpoint}
            </Typography.Text>
          </div>
        </div>
        <div>
          <Typography.Text strong>{msg('一次性令牌')}</Typography.Text>
          <Input.TextArea
            aria-label={msg('MCP 令牌明文')}
            className="mt-2 font-mono"
            value={token}
            autoSize={{ minRows: 2, maxRows: 4 }}
            readOnly
          />
          <Button className="mt-2" size="small" icon={<Copy size={13} />} onClick={() => void copyText(token)}>
            {msg('复制令牌')}
          </Button>
        </div>
        <Segmented options={['POSIX', 'PowerShell']} value={shell} onChange={setShell} />
        <Tabs
          items={configs
            .map((item) =>
              shell === 'PowerShell'
                ? { ...item, setup: item.powerShellSetup ?? item.setup, value: item.powerShellValue ?? item.value }
                : item,
            )
            .map((config) => ({
              key: config.key,
              label: config.label,
              children: (
                <div className="grid min-w-0 gap-2">
                  {config.description ? <Typography.Text type="secondary">{config.description}</Typography.Text> : null}
                  {config.setup ? (
                    <div className="break-all">
                      <Typography.Text code copyable>
                        {config.setup}
                      </Typography.Text>
                    </div>
                  ) : null}
                  <Input.TextArea
                    aria-label={msg('{{0}} 配置', config.label)}
                    className="font-mono"
                    value={config.value}
                    autoSize={{ minRows: 7, maxRows: 16 }}
                    readOnly
                  />
                  <div>
                    <Button size="small" icon={<Copy size={13} />} onClick={() => void copyText(config.value)}>
                      {msg('复制配置')}
                    </Button>
                  </div>
                </div>
              ),
            }))}
        />
      </div>
    </Modal>
  )
}
