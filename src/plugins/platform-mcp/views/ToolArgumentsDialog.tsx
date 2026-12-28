import { useMessage } from '@/shell/i18n/messages'
import { Form, Input, InputNumber, Modal, Select, Switch } from 'antd'
import type { PlatformMcpTool } from '../domain/types'

export function ToolArgumentsDialog({
  tool,
  onClose,
  onSubmit,
}: {
  tool: PlatformMcpTool
  onClose: () => void
  onSubmit: (args: Record<string, unknown>) => void
}) {
  const msg = useMessage()

  const [form] = Form.useForm()
  const schema = tool.inputSchema || {}
  const required = Array.isArray(schema.required) ? schema.required : []
  const fields = Object.entries((schema.properties || {}) as Record<string, { type?: string; description?: string; enum?: string[] }>)
  return (
    <Modal
      open
      title={msg('核对参数 ·') + ' ' + tool.name}
      onCancel={onClose}
      okText={msg('继续')}
      cancelText={msg('取消')}
      onOk={() => form.submit()}
    >
      <p>{tool.description}</p>
      <Form
        layout="vertical"
        form={form}
        onFinish={(values) => {
          const args: Record<string, unknown> = {}
          for (const [key, field] of fields) {
            const value = values[key]
            if (value == null || value === '') continue
            if (field.type === 'array' || field.type === 'object') {
              try {
                const parsed = JSON.parse(value)
                if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) !== (field.type === 'array')) throw new Error()
                args[key] = parsed
              } catch {
                form.setFields([{ name: key, errors: [msg('请填写正确的 JSON') + ' ' + field.type] }])
                return
              }
            } else args[key] = value
          }
          onSubmit(args)
        }}
      >
        {fields.map(([key, field]) => (
          <Form.Item
            key={key}
            label={key}
            name={key}
            extra={field.description}
            valuePropName={field.type === 'boolean' ? 'checked' : 'value'}
            rules={[{ required: required.includes(key), message: msg('请填写') + ' ' + key }]}
          >
            {Array.isArray(field.enum) ? (
              <Select options={field.enum.map((v) => ({ label: String(v), value: v }))} />
            ) : field.type === 'boolean' ? (
              <Switch />
            ) : field.type === 'integer' || field.type === 'number' ? (
              <InputNumber precision={field.type === 'integer' ? 0 : undefined} />
            ) : (
              <Input placeholder={field.type === 'object' ? '{}' : field.type === 'array' ? '[]' : key} />
            )}
          </Form.Item>
        ))}
      </Form>
    </Modal>
  )
}
