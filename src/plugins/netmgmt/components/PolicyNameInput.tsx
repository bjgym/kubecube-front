import { Input } from 'antd'

// Soft wrapping keeps a long DNS name visible without storing line breaks.
export function PolicyNameInput({
  value,
  disabled,
  placeholder,
  onChange,
}: {
  value: string
  disabled?: boolean
  placeholder?: string
  onChange: (name: string) => void
}) {
  return (
    <Input.TextArea
      aria-label="策略名称"
      aria-multiline={false}
      autoSize
      disabled={disabled}
      placeholder={placeholder}
      value={value}
      onPressEnter={(event) => {
        if (!event.nativeEvent.isComposing) event.preventDefault()
      }}
      onChange={(event) => onChange(event.target.value.replace(/[\r\n]/g, ''))}
    />
  )
}
