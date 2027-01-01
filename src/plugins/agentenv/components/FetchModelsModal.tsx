import { msg } from '@/shell/i18n/messages'
import { Alert, Button, Checkbox, Input, Modal, Spin, Tag } from 'antd'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { errorMessage } from '../domain/helpers'
import type { FetchedLLMModel, FetchLLMModelsResponse } from '../domain/types'
import { sanitizeCredentialTestText } from './CredentialTestAlert'

export function FetchModelsModal({
  open,
  onClose,
  onConfirm,
  existingIds,
  onFetch,
}: {
  open: boolean
  onClose: () => void
  onConfirm: (selected: FetchedLLMModel[]) => void
  existingIds: string[]
  onFetch: (signal?: AbortSignal) => Promise<FetchLLMModelsResponse>
}) {
  const [loading, setLoading] = useState(false)
  const [data, setData] = useState<FetchLLMModelsResponse | null>(null)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())
  const onFetchRef = useRef(onFetch)
  const controllerRef = useRef<AbortController | null>(null)
  const requestIdRef = useRef(0)

  useEffect(() => {
    onFetchRef.current = onFetch
  }, [onFetch])

  const load = useCallback(async () => {
    controllerRef.current?.abort()
    const controller = new AbortController()
    controllerRef.current = controller
    const requestId = ++requestIdRef.current
    await Promise.resolve()
    if (controller.signal.aborted || requestId !== requestIdRef.current) return
    setSearch('')
    setSelectedIds(new Set())
    setLoading(true)
    setData(null)
    setError('')
    try {
      const response = await onFetchRef.current(controller.signal)
      if (controller.signal.aborted || requestId !== requestIdRef.current) return
      setData(response)
    } catch (err) {
      if (controller.signal.aborted || requestId !== requestIdRef.current || (err instanceof Error && err.name === 'AbortError')) {
        return
      }
      setData(null)
      setError(sanitizeCredentialTestText(errorMessage(err)) || msg('加载失败'))
    } finally {
      if (requestId === requestIdRef.current && !controller.signal.aborted) setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!open) {
      controllerRef.current?.abort()
      return
    }
    void load()
    return () => {
      controllerRef.current?.abort()
    }
  }, [load, open])

  const existingSet = useMemo(() => new Set(existingIds), [existingIds])
  const items = useMemo(() => data?.items ?? [], [data])
  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase()
    if (!query) return items
    return items.filter((item) => item.id.toLowerCase().includes(query) || item.display_name.toLowerCase().includes(query))
  }, [items, search])
  const selectedItems = useMemo(
    () => items.filter((item) => selectedIds.has(item.id) && !existingSet.has(item.id)),
    [existingSet, items, selectedIds],
  )

  const selectVisible = () => {
    setSelectedIds((current) => {
      const next = new Set(current)
      for (const item of filtered) {
        if (!existingSet.has(item.id)) next.add(item.id)
      }
      return next
    })
  }

  const toggle = (id: string, checked: boolean) => {
    setSelectedIds((current) => {
      const next = new Set(current)
      if (checked) next.add(id)
      else next.delete(id)
      return next
    })
  }

  const confirm = () => {
    if (!selectedItems.length) return
    onConfirm(selectedItems)
    onClose()
  }

  return (
    <Modal
      open={open}
      title={msg('拉取模型')}
      width="min(720px, 96vw)"
      okText={msg('添加所选模型')}
      cancelText={msg('取消')}
      okButtonProps={{ disabled: loading || selectedItems.length === 0 }}
      onCancel={onClose}
      onOk={confirm}
    >
      <div className="grid gap-3">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-8 text-ink-sub">
            <Spin size="small" />
            <span>{msg('正在拉取模型…')}</span>
          </div>
        ) : null}
        {!loading && error ? (
          <Alert
            type="error"
            showIcon
            title={msg('拉取模型失败')}
            description={error}
            action={
              <Button size="small" onClick={() => void load()}>
                {msg('重试')}
              </Button>
            }
          />
        ) : null}
        {!loading && !error && data ? (
          <>
            <div className="grid gap-1 text-xs text-ink-sub">
              <span className="font-mono [overflow-wrap:anywhere]">{msg('接口：{{0}}', data.endpoint)}</span>
              <span>{msg('共 {{0}} 个模型', data.total)}</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                allowClear
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={msg('搜索模型 ID 或显示名')}
                aria-label={msg('搜索模型 ID 或显示名')}
                className="min-w-0 flex-1"
              />
              <Button size="small" onClick={selectVisible}>
                {msg('全选当前')}
              </Button>
              <Button size="small" onClick={() => setSelectedIds(new Set())}>
                {msg('清空')}
              </Button>
            </div>
            {filtered.length ? (
              <div className="grid max-h-80 gap-2 overflow-y-auto pr-1">
                {filtered.map((item) => {
                  const exists = existingSet.has(item.id)
                  return (
                    <div key={item.id} className="flex items-start gap-2 rounded-sm border border-line-soft px-2.5 py-2">
                      <Checkbox
                        aria-label={item.id}
                        checked={!exists && selectedIds.has(item.id)}
                        disabled={exists}
                        onChange={(event) => toggle(item.id, event.target.checked)}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono break-all">{item.id}</span>
                          {exists ? <Tag>{msg('已存在')}</Tag> : null}
                        </div>
                        <div className="text-xs text-ink-sub [overflow-wrap:anywhere]">
                          {item.display_name || item.id}
                          {item.context_window && item.context_window > 0 ? ` · ${msg('上下文窗口')} ${item.context_window}` : ''}
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            ) : (
              <Alert type="info" showIcon title={msg('没有匹配的模型')} />
            )}
          </>
        ) : null}
      </div>
    </Modal>
  )
}
