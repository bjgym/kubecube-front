import { msg, useMessage } from '@/shell/i18n/messages'
import { Button, Alert, Checkbox, Form, Input, Modal, Select } from 'antd'
import { useEffect } from 'react'
import type { PlatformMcpCapability, PlatformMcpGrantInput } from '../domain/types'

interface GrantFormValues {
  client: string
  description?: string
  ttlSeconds: string
  allTools: boolean
  tools?: string[]
}

const ttlOptions = [
  {
    value: '3600',
    get label() {
      return msg('1 小时')
    },
  },
  {
    value: '28800',
    get label() {
      return msg('8 小时')
    },
  },
  {
    value: '86400',
    get label() {
      return msg('24 小时')
    },
  },
  {
    value: '604800',
    get label() {
      return msg('7 天')
    },
  },
  {
    value: '2592000',
    get label() {
      return msg('30 天')
    },
  },
]

/**
 * Creates one external platform grant. The generated token is returned only to
 * the caller and is never kept in this form or the query cache; the page shows
 * it once through the shared onboarding dialog.
 */
export function GrantCreateModal({
  open,
  capabilities,
  capabilitiesLoading,
  capabilitiesError,
  onRetry,
  submitting,
  error,
  onCancel,
  onSubmit,
}: {
  open: boolean
  capabilities: PlatformMcpCapability[]
  capabilitiesLoading: boolean
  capabilitiesError?: string | null
  onRetry?: () => void
  submitting: boolean
  error: string | null
  onCancel: () => void
  onSubmit: (input: PlatformMcpGrantInput) => void
}) {
  const msg = useMessage()

  const [form] = Form.useForm<GrantFormValues>()
  const allTools = Form.useWatch('allTools', form)
  const toolOptions = capabilities
    .filter((capability) => capability.grantable)
    .map((capability) => ({
      value: capability.name,
      label: capability.title ? `${capability.title}（${capability.name}）` : capability.name,
    }))

  useEffect(() => {
    if (open) form.resetFields()
  }, [open, form])

  return (
    <Modal
      open={open}
      title={msg('新建平台 MCP 授权')}
      width="min(620px, 96vw)"
      destroyOnHidden
      okText={msg('签发授权')}
      cancelText={msg('取消')}
      confirmLoading={submitting}
      onCancel={onCancel}
      onOk={() => form.submit()}
      data-test="platform-mcp-create-dialog"
    >
      {error ? <Alert type="error" showIcon title={msg('创建失败')} description={error} className="mb-3" /> : null}
      {capabilitiesError ? (
        <Alert
          type="warning"
          showIcon
          title={msg('平台能力列表加载失败')}
          action={<Button onClick={onRetry}>{msg('重试加载')}</Button>}
          description={msg('请选择至少一项能力。仅显式勾选授权全部才会发送无限定的工具清单。重试不会清空已填内容。')}
          className="mb-3"
        />
      ) : null}
      <Form
        form={form}
        layout="vertical"
        initialValues={{ ttlSeconds: '86400', allTools: false, tools: [] }}
        onFinish={(values) =>
          onSubmit({
            client: values.client.trim(),
            ...(values.description?.trim() ? { description: values.description.trim() } : {}),
            tools: values.allTools ? [] : (values.tools ?? []),
            expiresInSeconds: Number(values.ttlSeconds),
          })
        }
      >
        <Form.Item
          name="client"
          label={msg('客户端名称')}
          rules={[
            { required: true, whitespace: true, message: msg('请输入客户端名称') },
            { max: 80, message: msg('客户端名称不能超过 80 个字符') },
          ]}
        >
          <Input placeholder={msg('例如 Claude Code 或 vscode')} maxLength={80} autoFocus />
        </Form.Item>
        <Form.Item name="description" label={msg('说明')}>
          <Input placeholder={msg('可选，例如个人笔记本')} maxLength={200} />
        </Form.Item>
        <Form.Item name="ttlSeconds" label={msg('有效期')} rules={[{ required: true, message: msg('请选择有效期') }]}>
          <Select options={ttlOptions} />
        </Form.Item>
        <Form.Item
          name="allTools"
          valuePropName="checked"
          extra={msg('不推荐。勾选后该客户端可获得所有当前可授权的平台能力；每次调用仍按你的实时平台 RBAC 判定。')}
        >
          <Checkbox>{msg('授权全部可授权平台能力')}</Checkbox>
        </Form.Item>
        <Form.Item
          name="tools"
          label={msg('平台能力')}
          dependencies={['allTools']}
          extra={msg('助手专用工具不能授予外部客户端。未勾选“授权全部”时必须至少选择一个能力。')}
          rules={[
            ({ getFieldValue }) => ({
              validator: async (_rule, value: string[] | undefined) => {
                if (getFieldValue('allTools')) return
                if (!Array.isArray(value) || value.length === 0) {
                  throw new Error(msg('请选择至少一个能力，或勾选授权全部可授权能力'))
                }
              },
            }),
          ]}
        >
          <Select
            mode="multiple"
            allowClear
            showSearch
            optionFilterProp="label"
            loading={capabilitiesLoading}
            disabled={Boolean(allTools)}
            options={toolOptions}
            placeholder={allTools ? msg('已选择授权全部可授权能力') : msg('选择可授权平台能力')}
          />
        </Form.Item>
        <Alert
          type="warning"
          showIcon
          title={msg('令牌仅显示一次')}
          description={msg(
            '签发后请立即保存到受信任的客户端配置中。平台 MCP 授权只能访问 /mcp/platform，不能用于资源 MCP 会话，也不能访问资源组会话令牌。',
          )}
        />
      </Form>
    </Modal>
  )
}
