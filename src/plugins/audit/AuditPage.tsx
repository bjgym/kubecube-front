import { msg, useMessage } from '@/shell/i18n/messages'
import type { Context } from '@deepseek-ai/cordis'
import { useQuery } from '@tanstack/react-query'
import { Alert, Button, Input, Modal, Select, Table, Tag, Typography, message } from 'antd'
import type { TableColumnsType } from 'antd'
import { Download, RefreshCw, Search } from 'lucide-react'
import { useState } from 'react'
import { auditApi } from '@/api/observability'
import { PageHeader } from '@/shell/components/PageHeader'
import { useCompactLayout } from '@/shell/use-media-query'
import { StatusBadge } from '@/shell/components/feedback.tsx'
import { Field, Panel, PanelBody, PanelToolbar, SectionTitle } from '@/shell/components/primitives.tsx'
import { formatDate } from '@/utils/format'
import { record, userFacingError } from '../shared'
import {
  AUDIT_RANGES,
  DEFAULT_AUDIT_RANGE_KEY,
  auditEventTimeMillis,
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

const EXTRA_FILTERS = {
  get requestId() {
    return msg('MCP 请求 ID')
  },
  get tool() {
    return msg('工具')
  },
  get sessionUID() {
    return msg('助手会话 UID')
  },
  get groupUID() {
    return msg('资源组 UID')
  },
  get terminalSession() {
    return msg('终端会话')
  },
  get sourceIpAddress() {
    return msg('来源 IP')
  },
}
type ExtraFilters = Partial<Record<keyof typeof EXTRA_FILTERS, string>>
const extraKeys = Object.keys(EXTRA_FILTERS) as (keyof typeof EXTRA_FILTERS)[]
interface AuditFilters {
  userName: string
  resourceName: string
  eventName: string
  status?: string
  eventRequestId: string
  extra?: ExtraFilters
  rangeKey: string
}

const DEFAULT_FILTERS: AuditFilters = {
  userName: '',
  resourceName: '',
  eventName: '',
  rangeKey: DEFAULT_AUDIT_RANGE_KEY,
  eventRequestId: '',
}

function auditFilterParams(filters: AuditFilters): Record<string, string> {
  return {
    ...Object.fromEntries(extraKeys.filter((k) => filters.extra?.[k]?.trim()).map((k) => [k, filters.extra![k]!.trim()])),
    ...(filters.userName.trim() ? { userName: filters.userName.trim() } : {}),
    ...(filters.resourceName.trim() ? { resourceName: filters.resourceName.trim() } : {}),
    ...(filters.eventName.trim() ? { eventName: filters.eventName.trim() } : {}),
    ...(filters.eventRequestId.trim() ? { eventRequestId: filters.eventRequestId.trim() } : {}),
    ...(filters.status
      ? ['success', 'failed'].includes(filters.status)
        ? { responseClass: filters.status }
        : { responseStatus: filters.status }
      : {}),
  }
}

function value(event: Record<string, unknown>, ...keys: string[]): unknown {
  const key = keys.find((candidate) => event[candidate] !== undefined && event[candidate] !== null && event[candidate] !== '')
  return key ? event[key] : undefined
}

interface AuditWindow {
  startTime?: number
  endTime?: number
}

/**
 * The window the audit list asks for, in epoch milliseconds.
 *
 * The unfiltered page sends no window at all: it shows every event the service
 * returns. A selected range narrows that list, and the same window is sent to
 * export.
 */
function auditWindowParams(rangeKey: string = DEFAULT_AUDIT_RANGE_KEY): AuditWindow {
  const hours = AUDIT_RANGES.find((entry) => entry.key === rangeKey)?.hours
  const now = Date.now()
  const range = hours ? auditRangeFromSelection(now - hours * 3_600_000, now, now) : defaultAuditRange(now)
  return {
    ...(range.start !== undefined ? { startTime: range.start } : {}),
    ...(range.end !== undefined ? { endTime: range.end } : {}),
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
        ? new Date(auditEventTimeMillis(Number(epoch))).toISOString()
        : String(value(event, 'timestamp', 'time') || new Date().toISOString())
    const reports = value(event, 'ResourceReports')
    const resource = Array.isArray(reports)
      ? reports
          .map((report) => {
            const item = record(report)
            return [item.ResourceType, item.ResourceName].filter(Boolean).join(' / ')
          })
          .join(msg('；'))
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
          ? `${numericStatus} ${numericStatus < 400 ? msg('成功') : msg('失败')}`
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

export function AuditPage({ ctx }: { ctx: Context }) {
  return <AuditSearch key={ctx.router.search} search={ctx.router.search} />
}
export function auditLinkFilters(search: string) {
  const params = new URLSearchParams(search)
  const get = (key: string) => params.get(key)?.trim() || ''
  const status = get('responseClass') || get('responseStatus')
  const rangeKey = AUDIT_RANGES.find((row) => row.key === get('rangeKey'))?.key || DEFAULT_AUDIT_RANGE_KEY
  const extra: ExtraFilters = {}
  for (const key of extraKeys) if (get(key)) extra[key] = get(key)
  // Deep links, including the platform MCP's navigation, carry startTime and
  // endTime in epoch milliseconds, the same unit the audit API filters on.
  const start = Number(get('startTime')),
    end = Number(get('endTime'))
  const custom =
    start > 0 && end > start && end < 8_640_000_000_000_000 ? { startTime: Math.floor(start), endTime: Math.floor(end) } : undefined
  const filters: AuditFilters = {
    userName: get('userName'),
    resourceName: get('resourceName'),
    eventName: get('eventName'),
    eventRequestId: get('eventRequestId'),
    rangeKey: custom ? 'custom' : rangeKey,
    status: /^(?:success|failed|[1-5]\d{2})$/.test(status) ? status : undefined,
    extra,
  }
  return { filters, custom, ascending: get('sortAsc') === 'true' }
}
function AuditSearch({ search }: { search: string }) {
  const msg = useMessage()

  const compact = useCompactLayout(1042)
  const [{ filters, custom, ascending }] = useState(() => auditLinkFilters(search))
  const [userName, setUserName] = useState(filters.userName)
  const [resourceName, setResourceName] = useState(filters.resourceName)
  const [eventName, setEventName] = useState(filters.eventName)
  const [status, setStatus] = useState(filters.status)
  const [eventRequestId, setRequestId] = useState(filters.eventRequestId)
  const [extra, setExtra] = useState<ExtraFilters>(filters.extra || {})
  const [modal, holder] = Modal.useModal()
  const windowFor = (key: string): AuditWindow => (key === 'custom' && custom ? custom : auditWindowParams(key))
  const [bounds, setBounds] = useState<AuditWindow>(() => windowFor(filters.rangeKey))
  const [rangeKey, setRangeKey] = useState(filters.rangeKey)
  const [applied, setApplied] = useState<AuditFilters>(filters)
  const [sortAsc, setSortAsc] = useState(ascending)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const [exporting, setExporting] = useState(false)
  const appliedParams = {
    ...auditFilterParams(applied),
    ...bounds,
  }
  const draft = { userName, resourceName, eventName, status, rangeKey, eventRequestId, extra }
  const dirty = JSON.stringify(auditFilterParams(draft)) !== JSON.stringify(auditFilterParams(applied)) || rangeKey !== applied.rangeKey
  const windowText =
    bounds.startTime !== undefined && bounds.endTime !== undefined
      ? formatDate(new Date(bounds.startTime).toISOString(), true) +
        (' ' + msg('至') + ' ') +
        formatDate(new Date(bounds.endTime).toISOString(), true)
      : msg('全部时间')
  const appliedStatus = applied.status === 'success' ? msg('成功') : applied.status === 'failed' ? msg('失败') : applied.status
  const appliedFields = [
    applied.userName.trim() ? { key: 'userName', label: msg('账号'), value: applied.userName.trim() } : null,
    applied.resourceName.trim() ? { key: 'resourceName', label: msg('资源名称'), value: applied.resourceName.trim() } : null,
    applied.eventName.trim() ? { key: 'eventName', label: msg('操作'), value: applied.eventName.trim() } : null,
    appliedStatus ? { key: 'status', label: msg('状态'), value: appliedStatus } : null,
    applied.eventRequestId.trim() ? { key: 'eventRequestId', label: msg('审计请求 ID'), value: applied.eventRequestId.trim() } : null,
    ...extraKeys.map((key) => {
      const filterValue = applied.extra?.[key]?.trim()
      return filterValue ? { key, label: EXTRA_FILTERS[key], value: filterValue } : null
    }),
  ].filter((field): field is { key: string; label: string; value: string } => field !== null)
  const details = appliedFields.map((field) => field.label + ' ' + field.value).join(' · ')
  const query = useQuery({
    queryKey: ['audit-list', applied, page, pageSize, sortAsc, bounds],
    queryFn: async () => normalizeAudit(await auditApi.list({ ...appliedParams, page, size: pageSize, ...auditSort(sortAsc) })),
    retry: false,
  })
  const canExport = !dirty && !query.isError && !query.isFetching && Boolean(query.data?.total)
  const exportCsv = async () => {
    if (!canExport || exporting) return
    setExporting(true)
    try {
      const preview = await auditApi.preview({ ...appliedParams, ...auditSort(sortAsc) })
      if (!Number.isFinite(preview?.total) || !Number.isFinite(preview?.exported))
        throw new Error(msg('无法确认导出条数，请检查审计服务是否支持预览。'))
      if (!preview.exported) throw new Error(msg('当前范围没有可导出的审计记录'))
      const ok = await modal.confirm({
        title: msg('确认导出审计记录？'),
        content: (
          <>
            {details ? <p>{details}</p> : null}
            <p>
              {msg('时间范围')} {windowText} · {msg('排序')} {sortAsc ? msg('最早优先') : msg('最新优先')}
            </p>
            <p>
              {msg('命中')} {preview.total} {msg('条，将从首页开始导出')} {preview.exported} {msg('条。')}
            </p>
            {preview.truncated && (
              <Alert type="warning" message={msg('超出') + ' ' + preview.limit + (' ' + msg('条限制，请缩短范围分批导出。'))} />
            )}
          </>
        ),
        okText: msg('下载 CSV'),
        cancelText: msg('返回筛选'),
      })
      if (!ok) return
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
      if (!csv) throw new Error(msg('导出服务未返回可用的 CSV 内容'))
      download(
        new Blob([csv], { type: 'text/csv;charset=utf-8' }),
        auditExportFilename(String(response.headers?.['content-disposition'] || '')),
      )
      if (response.headers?.['x-audit-truncated'] === 'true')
        void message.warning(msg('仅导出了前') + ' ' + response.headers?.['x-audit-exported'] + (' ' + msg('条，请缩小范围后再次查询。')))
      else void message.success(msg('CSV 已导出'))
    } catch (error) {
      void message.error(userFacingError(error))
    } finally {
      setExporting(false)
    }
  }
  const submit = () => {
    setApplied(draft)
    setBounds(windowFor(rangeKey))
    setPage(1)
  }
  const reset = () => {
    setRequestId('')
    setExtra({})
    setBounds(auditWindowParams(DEFAULT_AUDIT_RANGE_KEY))
    setUserName('')
    setResourceName('')
    setEventName('')
    setStatus(undefined)
    setRangeKey(DEFAULT_AUDIT_RANGE_KEY)
    setApplied(DEFAULT_FILTERS)
    setSortAsc(false)
    setPage(1)
  }
  const requestLink = ({ id, raw }: AuditRow) =>
    value(raw, 'RequestId', 'requestId', 'id') ? (
      <div className="flex min-w-0 flex-wrap items-center gap-1">
        <Typography.Text className="min-w-0 break-all" code copyable>
          {id}
        </Typography.Text>
        <Button
          type="link"
          size="small"
          onClick={() => {
            setRequestId(id)
            setApplied({ ...draft, eventRequestId: id })
            setPage(1)
            setBounds(windowFor(rangeKey))
          }}
        >
          {msg('追踪请求')}
        </Button>
      </div>
    ) : (
      '—'
    )
  const statusBadge = (row: AuditRow) => <StatusBadge status={row.status}>{row.statusLabel}</StatusBadge>
  const compactColumns: TableColumnsType<AuditRow> = [
    {
      title: msg('操作与来源'),
      key: 'event',
      render: (_, row) => (
        <div className="grid grid-cols-1 gap-1 [overflow-wrap:anywhere]">
          <div className="flex flex-wrap items-center gap-2">
            <strong>{row.action}</strong>
            {row.method && <span className="text-xs text-ink-weak">{row.method}</span>}
            {statusBadge(row)}
          </div>
          <span className="text-xs text-ink-weak">{formatDate(row.timestamp, true)}</span>
          <span>
            {msg('账号')} {row.user}
          </span>
          <span>
            {msg('来源 IP')} {row.sourceIp}
          </span>
          <span>
            {msg('资源')} {row.resource}
          </span>
          <div>
            {msg('请求 ID')} {requestLink(row)}
          </div>
        </div>
      ),
    },
  ]
  const columns: TableColumnsType<AuditRow> = [
    { title: msg('账号'), dataIndex: 'user', key: 'user', width: 140 },
    {
      title: msg('时间'),
      dataIndex: 'timestamp',
      key: 'timestamp',
      width: 178,
      render: (timestamp: string) => formatDate(timestamp, true),
    },
    { title: msg('来源 IP'), dataIndex: 'sourceIp', key: 'sourceIp', width: 140 },
    {
      title: msg('操作'),
      key: 'action',
      minWidth: 180,
      render: (_value, row) => (
        <span>
          <strong className="block">{row.action}</strong>
          {row.method ? <Typography.Text type="secondary">{row.method}</Typography.Text> : null}
        </span>
      ),
    },
    { title: msg('资源'), dataIndex: 'resource', key: 'resource', minWidth: 240 },
    {
      title: msg('状态'),
      key: 'status',
      width: 120,
      render: (_value, row) => statusBadge(row),
    },
    {
      title: msg('请求 ID'),
      dataIndex: 'id',
      key: 'id',
      minWidth: 190,
      render: (_, row) => requestLink(row),
    },
  ]

  return (
    <div>
      {holder}
      <PageHeader
        breadcrumbs={[msg('平台治理'), msg('操作审计')]}
        title={msg('操作审计')}
        description={msg('查询平台操作事件、来源与响应状态，并按当前条件导出 CSV。')}
        actions={
          <>
            <Button icon={<Download size={14} />} disabled={!canExport} loading={exporting} onClick={() => void exportCsv()}>
              {msg('导出 CSV')}
            </Button>
            <Button
              icon={<RefreshCw size={14} />}
              loading={query.isFetching}
              onClick={() => {
                const next = windowFor(applied.rangeKey)
                if (next.endTime === bounds.endTime) void query.refetch()
                else {
                  setBounds(next)
                  setPage(1)
                }
              }}
            >
              {msg('刷新')}
            </Button>
          </>
        }
      />
      {query.isError ? (
        <Alert
          className="mb-3"
          type="error"
          showIcon
          message={query.data ? msg('审计数据刷新失败，当前显示同一范围上次成功加载的数据。') : msg('审计数据加载失败')}
          action={<Button onClick={() => void query.refetch()}>{msg('重试')}</Button>}
          description={userFacingError(query.error)}
        />
      ) : null}
      <Panel className="mb-4">
        <PanelBody>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            <Field label={msg('账号')}>
              <Input value={userName} onChange={(event) => setUserName(event.target.value)} placeholder={msg('操作用户账号')} />
            </Field>
            <Field label={msg('资源名称')}>
              <Input value={resourceName} onChange={(event) => setResourceName(event.target.value)} placeholder={msg('资源名称关键词')} />
            </Field>
            <Field label={msg('操作')}>
              <Input value={eventName} onChange={(event) => setEventName(event.target.value)} placeholder={msg('操作名称关键词')} />
            </Field>
            <Field label={msg('审计请求 ID')}>
              <Input value={eventRequestId} onChange={(e) => setRequestId(e.target.value)} placeholder={msg('输入完整请求 ID')} />
            </Field>
            <Field label={msg('状态')}>
              <Select
                allowClear
                value={status}
                placeholder={msg('全部状态')}
                options={[
                  {
                    label: msg('结果类别'),
                    options: [
                      { label: msg('成功（200–399）'), value: 'success' },
                      { label: msg('失败（400 及以上）'), value: 'failed' },
                    ],
                  },
                  {
                    label: msg('HTTP 状态码'),
                    options: [200, 201, 202, 204, 301, 302, 400, 401, 403, 404, 409, 422, 429, 500, 502, 503, 504].map((code) => ({
                      value: String(code),
                      label: String(code),
                    })),
                  },
                ]}
                onChange={setStatus}
              />
            </Field>
            <Field label={msg('时间范围')}>
              <Select
                value={rangeKey}
                options={[
                  ...AUDIT_RANGES.map((entry) => ({ label: entry.label, value: entry.key })),
                  ...(custom ? [{ label: msg('链接指定时段'), value: 'custom' }] : []),
                ]}
                onChange={setRangeKey}
              />
            </Field>
            <div className="col-span-full flex flex-wrap items-center gap-2">
              <Button icon={<Search size={14} />} type="primary" onClick={submit}>
                {msg('查询')}
              </Button>
              <Button onClick={reset}>{msg('重置')}</Button>
              <Button
                onClick={() => {
                  setSortAsc((v) => !v)
                  setPage(1)
                }}
              >
                {sortAsc ? msg('切换为最新优先') : msg('切换为最早优先')}
              </Button>
            </div>
          </div>
          <details className="my-3" open={Object.keys(applied.extra ?? {}).length > 0}>
            <summary className="cursor-pointer">{msg('助手与来源筛选')}</summary>
            <div className="mt-2 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              {extraKeys.map((k) => (
                <Field key={k} label={EXTRA_FILTERS[k]}>
                  <Input
                    placeholder={EXTRA_FILTERS[k]}
                    value={extra[k] || ''}
                    onChange={(event) => setExtra({ ...extra, [k]: event.target.value })}
                  />
                </Field>
              ))}
            </div>
          </details>
          {dirty && <Alert type="warning" message={msg('筛选有待应用的修改。请点击查询后再导出。')} />}
          <div className="mt-3 grid grid-cols-1 gap-1 text-xs leading-5 text-ink-weak [overflow-wrap:anywhere]">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <strong className="text-ink">{msg('当前查询')}</strong>
              {appliedFields.map((field) => (
                <Tag key={field.key} className="!me-0 max-w-full !whitespace-normal [overflow-wrap:anywhere]">
                  <span className="text-ink-weak">{field.label}</span> {field.value}
                </Tag>
              ))}
              <Tag className="!me-0 max-w-full !whitespace-normal [overflow-wrap:anywhere]">
                <span className="text-ink-weak">{msg('时间范围')}</span> {windowText}
              </Tag>
              <Tag className="!me-0">
                <span className="text-ink-weak">{msg('排序')}</span> {sortAsc ? msg('最早优先') : msg('最新优先')}
              </Tag>
            </div>
          </div>
        </PanelBody>
      </Panel>
      {(!query.isError || query.data) && (
        <Panel>
          <PanelToolbar
            start={<SectionTitle>{msg('审计事件')}</SectionTitle>}
            end={
              <Typography.Text type="secondary">
                {msg('共')} {query.data?.total ?? 0} {msg('条记录')}
              </Typography.Text>
            }
          />
          <Table
            rowKey="id"
            loading={query.isLoading}
            columns={compact ? compactColumns : columns}
            tableLayout={compact ? 'fixed' : undefined}
            className="[overflow-wrap:anywhere]"
            dataSource={query.data?.items || []}
            scroll={compact ? undefined : { x: 1040 }}
            pagination={{
              simple: compact,
              hideOnSinglePage: compact && (query.data?.total ?? 0) <= 10,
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
            locale={{ emptyText: msg('当前筛选条件下没有审计记录') }}
          />
        </Panel>
      )}
    </div>
  )
}
