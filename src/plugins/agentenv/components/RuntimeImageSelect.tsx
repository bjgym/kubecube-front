import { useMessage } from '@/shell/i18n/messages'
import { Button, Input, Select, Tooltip } from 'antd'
import { RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { shortImageRef } from '../domain/helpers'
import type { RuntimeImageItem, RuntimeImagePreset } from '../domain/types'

const CUSTOM_VALUE = '__custom__'

export interface RuntimeImageSelectProps {
  id?: string
  value?: string
  onChange?: (value: string) => void
  presets?: RuntimeImagePreset[]
  catalog?: RuntimeImageItem[]
  refreshing?: boolean
  onRefresh?: () => void
  onManageImages?: () => void
  status?: 'error' | 'warning'
}

export function RuntimeImageSelect({
  id,
  value = '',
  onChange,
  presets = [],
  catalog = [],
  refreshing = false,
  onRefresh,
  onManageImages,
  status,
}: RuntimeImageSelectProps) {
  const msg = useMessage()
  const current = value.trim()
  const preset = current ? presets.find((item) => item.image_ref === current) : undefined
  const catalogItem = current ? catalog.find((item) => item.image_ref === current) : undefined
  const matched = Boolean(preset || catalogItem)
  const [customMode, setCustomMode] = useState(Boolean(current) && !matched)
  const isCustom = !matched && (customMode || Boolean(current))

  const catalogOptions = catalog
    .filter((item) => item.enabled || item.image_ref === current)
    .map((item) => {
      const text = `${item.name} · ${shortImageRef(item.image_ref)}`
      return {
        value: item.image_ref,
        label: item.enabled ? text : msg('{{0}}（已停用）', text),
      }
    })
  const options = [
    {
      label: msg('预置镜像（Helm Chart 维护）'),
      options: presets.map((item) => ({
        value: item.image_ref,
        label: `${item.label} · ${shortImageRef(item.image_ref)}`,
      })),
    },
    ...(catalogOptions.length
      ? [
          {
            label: msg('自定义镜像目录'),
            options: catalogOptions,
          },
        ]
      : []),
    {
      label: msg('其他'),
      options: [{ value: CUSTOM_VALUE, label: msg('其他镜像（手动输入）') }],
    },
  ]

  const sourceLabel = preset
    ? preset.source === 'builtin_fallback'
      ? msg('来源 · 内置兜底镜像')
      : msg('来源 · Helm Chart 预置')
    : catalogItem
      ? catalogItem.scope === 'platform'
        ? msg('来源 · 平台镜像目录')
        : msg('来源 · 租户镜像目录')
      : msg('来源 · 手动输入')

  const handleSelect = (next: string) => {
    if (next === CUSTOM_VALUE) {
      setCustomMode(true)
      if (matched) onChange?.('')
      return
    }
    setCustomMode(false)
    onChange?.(next)
  }

  return (
    <div className="grid min-w-0 gap-1" data-testid="runtime-image-select">
      <Select
        id={id}
        aria-label={msg('Runtime 基础镜像')}
        showSearch
        optionFilterProp="label"
        status={status}
        value={isCustom ? CUSTOM_VALUE : matched ? current : undefined}
        placeholder={msg('选择预置镜像或自定义镜像')}
        options={options}
        onChange={handleSelect}
      />
      {isCustom ? (
        <Input
          id={id ? `${id}-custom` : undefined}
          className="font-mono"
          aria-label={msg('自定义镜像引用')}
          status={status}
          value={value ?? ''}
          placeholder={msg('输入完整镜像引用，例如 registry.example/team/runtime:v1')}
          onChange={(event) => onChange?.(event.target.value)}
        />
      ) : null}
      <div className="flex min-w-0 flex-col gap-1 text-xs text-ink-weak">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
          {current ? (
            <Tooltip title={current}>
              <span className="min-w-0 max-w-full truncate font-mono text-ink-sub" data-testid="runtime-image-full-ref">
                {current}
              </span>
            </Tooltip>
          ) : null}
          <span data-testid="runtime-image-source">{sourceLabel}</span>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <Button
            type="link"
            size="small"
            className="h-auto px-0"
            icon={<RefreshCw size={12} />}
            loading={refreshing}
            onClick={() => onRefresh?.()}
          >
            {msg('刷新')}
          </Button>
          <Button type="link" size="small" className="h-auto px-0" onClick={() => onManageImages?.()}>
            {msg('管理镜像')}
          </Button>
        </div>
      </div>
    </div>
  )
}
