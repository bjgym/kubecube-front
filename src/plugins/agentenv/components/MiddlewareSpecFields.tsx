import { useMessage } from '@/shell/i18n/messages'
import { Form, Input, InputNumber, Select, Switch } from 'antd'
import type { FormField } from '../domain/types'

export function middlewareSpecDefaults(fields: FormField[]): Record<string, unknown> {
  const defaults: Record<string, unknown> = {}
  for (const field of fields) {
    if (!field.key || field.key === 'name' || field.key === 'namespace') continue
    defaults[field.key] = field.default !== undefined ? field.default : field.type === 'int' ? 0 : field.type === 'bool' ? false : ''
  }
  return defaults
}

export function DynamicField({ field }: { field: FormField }) {
  const msg = useMessage()

  return (
    <Form.Item
      name={['spec', field.key]}
      label={field.label || field.key}
      rules={field.required ? [{ required: true, message: msg('请输入 {{0}}', field.label || field.key) }] : undefined}
      extra={field.help}
      valuePropName={field.type === 'bool' ? 'checked' : undefined}
    >
      {field.type === 'int' ? (
        <InputNumber className="w-full" />
      ) : field.type === 'bool' ? (
        <Switch />
      ) : field.type === 'select' ? (
        <Select options={(field.options ?? []).map((value) => ({ value, label: value }))} />
      ) : field.type === 'secret' ? (
        <Input.Password autoComplete="new-password" />
      ) : (
        <Input />
      )}
    </Form.Item>
  )
}

export function buildNestedSpec(spec: Record<string, unknown>): Record<string, unknown> {
  const output: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(spec)) {
    if (!key.includes('.')) {
      output[key] = value
      continue
    }
    const [group, child] = key.split('.', 2)
    const bucket = (output[group!] as Record<string, unknown> | undefined) ?? {}
    bucket[child!] = value
    output[group!] = bucket
  }
  return output
}
