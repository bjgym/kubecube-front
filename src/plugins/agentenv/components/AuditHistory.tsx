import { useMessage } from '@/shell/i18n/messages'
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Alert, Button, Input, Space } from 'antd'
import type { AgentEnvContext } from '../domain/context'
import { errorMessage } from '../domain/helpers'
import { AgentEnvTable } from './AgentEnvTable'
import type { AuditLog } from '../domain/types'

interface AuditHistoryProps {
  context: AgentEnvContext
  entity?: string
  updatedAt?: number
  revision?: string
}

export function AuditHistory({ context, entity = '', updatedAt, revision }: AuditHistoryProps) {
  const msg = useMessage()

  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState(entity)
  const [day, setDay] = useState('')
  const [filters, setFilters] = useState<{ q: string; from?: string; until?: string }>({ q: entity })
  const [pages, setPages] = useState<string[]>([])
  const before = pages.at(-1)
  const logs = useQuery({
    queryKey: ['agentenv', 'audit-logs', context.currentUser, filters, before],
    queryFn: ({ signal }) => context.api.listAuditLogs(25, { signal }, { ...filters, before }),
    enabled: open && Boolean(context.platformAdmin),
  })
  if (!context.platformAdmin) return null
  function search() {
    const start = day ? new Date(day + 'T00:00:00Z') : undefined
    const next = {
      q: query.trim(),
      from: start?.toISOString(),
      until: start ? new Date(start.getTime() + 86400000).toISOString() : undefined,
    }
    if (!before && next.q === filters.q && next.from === filters.from) void logs.refetch()
    setFilters(next)
    setPages([])
  }
  const cursor = logs.data?.nextBefore
  return (
    <div className="grid min-w-0 gap-2">
      {updatedAt && (
        <p role="status">
          {msg('操作完成 · 实体')} {entity}
          {revision && ' ' + msg('· 工具源配置修订') + ' ' + revision} · {new Date(updatedAt).toLocaleString()}
        </p>
      )}
      <Space wrap>
        <Button aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? msg('收起审计') : msg('查看审计')}
        </Button>
        {open && (
          <>
            <Input
              allowClear
              aria-label={msg('审计关键词')}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onPressEnter={search}
              placeholder={msg('操作人、动作或实体 ID')}
            />
            <label>
              {msg('日期（UTC）')}{' '}
              <Input
                type="date"
                aria-label={msg('审计日期（UTC）')}
                style={{ width: 165 }}
                value={day}
                onChange={(e) => setDay(e.target.value)}
              />
            </label>
            <Button onClick={search}>{msg('查询或刷新')}</Button>
          </>
        )}
      </Space>
      {open && (
        <>
          {logs.error ? (
            <Alert type="error" title={errorMessage(logs.error)} />
          ) : (
            <AgentEnvTable<AuditLog>
              loading={logs.isFetching}
              rowKey="id"
              dataSource={logs.data?.items ?? []}
              pagination={false}
              locale={{ emptyText: msg('没有符合条件的审计记录') }}
              columns={[
                { title: msg('时间'), dataIndex: 'at' },
                { title: msg('操作人'), dataIndex: 'actor' },
                { title: msg('动作'), dataIndex: 'action' },
                { title: msg('实体'), dataIndex: 'entity' },
              ]}
            />
          )}
          <Space>
            <Button disabled={logs.isFetching || !pages.length} onClick={() => setPages(pages.slice(0, -1))}>
              {msg('上一页')}
            </Button>
            {msg('第 {{0}} 页', pages.length + 1)}
            <Button disabled={logs.isFetching || !cursor} onClick={() => cursor && setPages([...pages, cursor])}>
              {msg('下一页')}
            </Button>
          </Space>
        </>
      )}
    </div>
  )
}
