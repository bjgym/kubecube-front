import type { Context } from '@deepseek-ai/cordis'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Alert, Button, Input, Select, Space, Table, Typography, message } from 'antd'
import type { TableColumnsType } from 'antd'
import { Download, RefreshCw, Search } from 'lucide-react'
import { useState } from 'react'
import { auditApi } from '@/api/observability'
import { PageHeader } from '@/shell/components/PageHeader'
import { StatusBadge } from '@/shell/components/feedback.tsx'
import { Field, Panel, PanelBody, PanelToolbar, SectionTitle } from '@/shell/components/primitives.tsx'
import { formatDate } from '@/utils/format'
import { record, userFacingError } from '../shared'
import {
  AUDIT_RANGES,
  auditExportCsv,
  auditExportFilename,
  auditRangeFromSelection,
  auditSort,
  defaultAuditRange,
} from '@/domain/audit-query'
import { statusLabel as displayStatus } from '@/domain/status-label'

interface AuditRow {
  id: string
  user: string
  timestamp: string
  sourceIp: string
  action: string
  method: string
  resource: string
  status: string
  statusLabel: string
  raw: Record<string, unknown>
}

interface AuditFilters {
  userName: string
  resourceName: string
  eventName: string
  status?: string
  rangeKey: string
}

const DEFAULT_FILTERS: AuditFilters = { userName: '', resourceName: '', eventName: '', rangeKey: '24h' }

function auditFilterParams(filters: AuditFilters): Record<string, string> {
  return {
    ...(filters.userName.trim() ? { userName: filters.userName.trim() } : {}),
    ...(filters.resourceName.trim() ? { resourceName: filters.resourceName.trim() } : {}),
    ...(filters.eventName.trim() ? { eventName: filters.eventName.trim() } : {}),
    ...(filters.status ? { responseStatus: filters.status } : {}),
  }
}

function value(event: Record<string, unknown>, ...keys: string[]): unknown {
  const key = keys.find((candidate) => event[candidate] !== undefined && event[candidate] !== null && event[candidate] !== '')
  return key ? event[key] : undefined
}

/**
 * The window the audit list asks for.
 *
 * The Vue console opened on the last 24 hours and kept that window when the
 * filters were reset; the React page opened on "everything the service holds",
 * which is both slower and a different answer than the operator expects.
 */
function auditWindowParams(rangeKey: string = '24h'): Record<string, number> {
  const hours = AUDIT_RANGES.find((entry) => entry.key === rangeKey)?.hours
  const now = Date.now()
  const range = hours ? auditRangeFromSelection(now - hours * 3_600_000, now, now) : defaultAuditRange(now)
  return {
    ...(range.start ? { startTime: range.start } : {}),
    ...(range.end ? { endTime: range.end } : {}),
  }
}

export function normalizeAudit(response: unknown): { items: AuditRow[]; total: number } {
  const root = record(response)
  const rawItems = Array.isArray(root.items) ? root.items : Array.isArray(root.Events) ? root.Events : []
  const items = rawItems.map((raw, index) => {
    const event = record(raw)
    const identity = record(value(event, 'UserIdentity', 'userIdentity'))
    const epoch = value(event, 'EventTime')
    const parsedTime =
      epoch !== undefined && Number.isFinite(Number(epoch))
        ? new Date(Number(epoch) * 1000).toISOString()
        : String(value(event, 'timestamp', 'time') || new Date().toISOString())
    const reports = value(event, 'ResourceReports')
    const resource = Array.isArray(reports)
      ? reports
          .map((report) => {
            const item = record(report)
            return [item.ResourceType, item.ResourceName].filter(Boolean).join(' / ')
          })
          .join('；')
      : [value(event, 'resourceType'), value(event, 'resourceName')].filter(Boolean).join(' / ') || '—'
    const status = value(event, 'ResponseStatus', 'status')
    const numericStatus = Number(status)
    return {
      id: String(value(event, 'RequestId', 'requestId', 'id') || `audit-${index}`),
      user: String(identity.AccountId || identity.accountId || value(event, 'user', 'username') || '—'),
      timestamp: parsedTime,
      sourceIp: String(value(event, 'SourceIpAddress', 'sourceIp', 'sourceIpAddress') || '—'),
      action: String(value(event, 'EventName', 'eventName', 'action') || '—'),
      method: String(value(event, 'RequestMethod', 'requestMethod', 'method') || ''),
      resource: resource || '—',
      status: status === undefined ? 'unknown' : String(status),
      statusLabel:
        Number.isFinite(numericStatus) && numericStatus >= 200
          ? `${numericStatus} ${numericStatus < 400 ? '成功' : '失败'}`
          : displayStatus(status),
      raw: event,
    }
  })
  return { items, total: Number(root.total ?? root.Total ?? items.length) || items.length }
}

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 0)
}

export function AuditPage({ ctx: _ctx }: { ctx: Context }) {
  const [userName, setUserName] = useState('')
  const [resourceName, setResourceName] = useState('')
  const [eventName, setEventName] = useState('')
  const [status, setStatus] = useState<string>()
  const [rangeKey, setRangeKey] = useState('24h')
  const [applied, setApplied] = useState<AuditFilters>(DEFAULT_FILTERS)
  const [sortAsc, setSortAsc] = useState(false)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const [exporting, setExporting] = useState(false)
  const appliedParams = {
    ...auditFilterParams(applied),
    ...auditWindowParams(applied.rangeKey),
  }
  const query = useQuery({
    queryKey: ['audit-list', applied, page, pageSize, sortAsc],
    queryFn: async () => normalizeAudit(await auditApi.list({ ...appliedParams, page, size: pageSize, ...auditSort(sortAsc) })),
    placeholderData: keepPreviousData,
  })
  const exportCsv = async () => {
    setExporting(true)
    try {
      const response = await auditApi.export({
        ...appliedParams,
        ...auditSort(sortAsc),
        page: undefined,
        size: undefined,
      })
      // The export's own filename carries the window it covers; a locally
      // invented name loses it. A proxy that answers in JSON is turned into CSV
      // rather than saved as `[object Object]`.
      const csv = await auditExportCsv({
        data: response.data,
        contentDisposition: String(response.headers?.['content-disposition'] || ''),
        contentType: String(response.headers?.['content-type'] || ''),
      })
      if (!csv) throw new Error('导出服务未返回可用的 CSV 内容')
      download(
        new Blob([csv], { type: 'text/csv;charset=utf-8' }),
        auditExportFilename(String(response.headers?.['content-disposition'] || '')),
      )
      void message.success('CSV 已导出')
    } catch (error) {
      void message.error(userFacingError(error))
    } finally {
      setExporting(false)
    }
  }
  const submit = () => {
    setApplied({ userName, resourceName, eventName, status, rangeKey })
    setPage(1)
  }
  const reset = () => {
    setUserName('')
    setResourceName('')
    setEventName('')
    setStatus(undefined)
    setRangeKey('24h')
    setApplied(DEFAULT_FILTERS)
    setSortAsc(false)
    setPage(1)
  }
  const columns: TableColumnsType<AuditRow> = [
    { title: '账号', dataIndex: 'user', key: 'user', width: 140, fixed: 'left' },
    { title: '时间', dataIndex: 'timestamp', key: 'timestamp', width: 178, render: (timestamp: string) => formatDate(timestamp, true) },
    { title: '来源 IP', dataIndex: 'sourceIp', key: 'sourceIp', width: 140 },
    {
      title: '操作',
      key: 'action',
      minWidth: 180,
      render: (_value, row) => (
        <span>
          <strong className="block">{row.action}</strong>
          {row.method ? <Typography.Text type="secondary">{row.method}</Typography.Text> : null}
        </span>
      ),
    },
    { title: '资源', dataIndex: 'resource', key: 'resource', minWidth: 240 },
    {
      title: '状态',
      key: 'status',
      width: 120,
      render: (_value, row) => <StatusBadge status={row.status === 'success' ? 'success' : row.status}>{row.statusLabel}</StatusBadge>,
    },
    {
      title: '请求 ID',
      dataIndex: 'id',
      key: 'id',
      minWidth: 190,
      render: (id: string) => <code className="text-ink-weak">{id}</code>,
    },
  ]

  return (
    <div>
      <PageHeader
        breadcrumbs={['平台治理', '操作审计']}
        title="操作审计"
        description="查询平台操作事件、来源与响应状态，并按当前条件导出 CSV。"
        actions={
          <>
            <Button icon={<Download size={14} />} loading={exporting} onClick={() => void exportCsv()}>
              导出 CSV
            </Button>
            <Button icon={<RefreshCw size={14} />} loading={query.isFetching} onClick={() => void query.refetch()}>
              刷新
            </Button>
          </>
        }
      />
      {query.isError ? (
        <Alert
          className="mb-3"
          type="error"
          showIcon
          message="审计数据加载失败，当前仍显示上次成功加载的数据。"
          description={userFacingError(query.error)}
        />
      ) : null}
      <Panel className="mb-4">
        <PanelBody>
          <div className="grid gap-3 xl:grid-cols-6">
            <Field label="账号">
              <Input value={userName} onChange={(event) => setUserName(event.target.value)} placeholder="操作用户账号" />
            </Field>
            <Field label="资源名称">
              <Input value={resourceName} onChange={(event) => setResourceName(event.target.value)} placeholder="资源名称关键词" />
            </Field>
            <Field label="操作">
              <Input value={eventName} onChange={(event) => setEventName(event.target.value)} placeholder="操作名称关键词" />
            </Field>
            <Field label="状态">
              <Select
                allowClear
                value={status}
                placeholder="全部状态"
                options={['success', 'failed', '200', '400', '500'].map((value) => ({ label: value, value }))}
                onChange={setStatus}
              />
            </Field>
            <Field label="时间范围">
              <Select
                value={rangeKey}
                options={AUDIT_RANGES.map((entry) => ({ label: entry.label, value: entry.key }))}
                onChange={setRangeKey}
              />
            </Field>
            <Space align="end">
              <Button icon={<Search size={14} />} type="primary" onClick={submit}>
                查询
              </Button>
              <Button onClick={() => setSortAsc((value) => !value)}>{sortAsc ? '按时间正序' : '按时间倒序'}</Button>
              <Button onClick={reset}>重置</Button>
            </Space>
          </div>
        </PanelBody>
      </Panel>
      <Panel>
        <PanelToolbar
          start={<SectionTitle>审计事件</SectionTitle>}
          end={<Typography.Text type="secondary">共 {query.data?.total ?? 0} 条记录</Typography.Text>}
        />
        <Table
          rowKey="id"
          loading={query.isLoading}
          columns={columns}
          dataSource={query.data?.items || []}
          scroll={{ x: 1120 }}
          pagination={{
            current: page,
            pageSize,
            total: query.data?.total ?? 0,
            showSizeChanger: true,
            pageSizeOptions: [10, 20, 50, 100],
            onChange: (nextPage, nextSize) => {
              setPage(nextPage)
              setPageSize(nextSize)
            },
          }}
          locale={{ emptyText: '当前筛选条件下没有审计记录' }}
        />
      </Panel>
    </div>
  )
}
