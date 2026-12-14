import { Button, Input, Space } from 'antd'
import { Plus, X } from 'lucide-react'
import { RowGrid } from '@/shell/components/primitives.tsx'
import type { LabelEntry } from '../domain/policy-form'

/**
 * A local key/value editor. The row layout comes from the shell `RowGrid` primitive, so
 * a key/value row here, in the workloads resource editor and in any future editor share
 * one column definition instead of each writing its own `flex items-center gap-2`.
 */
export function KeyValueEditor({
  entries,
  onChange,
  disabled = false,
  keyPlaceholder = '键',
  valuePlaceholder = '值',
  addLabel = '添加键值',
}: {
  entries: LabelEntry[]
  onChange: (entries: LabelEntry[]) => void
  disabled?: boolean
  keyPlaceholder?: string
  valuePlaceholder?: string
  addLabel?: string
}) {
  const update = (index: number, patch: Partial<LabelEntry>) => {
    onChange(entries.map((entry, current) => (current === index ? { ...entry, ...patch } : entry)))
  }

  return (
    <div className="grid gap-2">
      {entries.map((entry, index) => (
        <RowGrid key={`${index}-${entry.key}`}>
          <Input
            size="small"
            value={entry.key}
            placeholder={keyPlaceholder}
            disabled={disabled}
            onChange={(event) => update(index, { key: event.target.value })}
          />
          <Input
            size="small"
            value={entry.value}
            placeholder={valuePlaceholder}
            disabled={disabled}
            onChange={(event) => update(index, { value: event.target.value })}
          />
          <Button
            size="small"
            type="text"
            danger
            icon={<X size={14} />}
            disabled={disabled}
            aria-label={`移除${addLabel}`}
            onClick={() => onChange(entries.filter((_item, current) => current !== index))}
          />
        </RowGrid>
      ))}
      <Space>
        <Button size="small" icon={<Plus size={14} />} disabled={disabled} onClick={() => onChange([...entries, { key: '', value: '' }])}>
          {addLabel}
        </Button>
      </Space>
    </div>
  )
}
