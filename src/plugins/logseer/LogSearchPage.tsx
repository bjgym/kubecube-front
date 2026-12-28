import { useMessage } from '@/shell/i18n/messages'
import type { Context } from '@deepseek-ai/cordis'
import { useQuery } from '@tanstack/react-query'
import { Alert, Button, DatePicker, Descriptions, Input, Modal, Segmented, Select, Space, Switch, Table, Tag, Typography } from 'antd'
import type { InputRef, TableColumnsType } from 'antd'
import dayjs, { type Dayjs } from 'dayjs'
import { Clock3, Download, RefreshCw, Search, Star, Tag as TagIcon } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { logseerApi } from '@/api/logseer'
import { PageHeader } from '@/shell/components/PageHeader'
import { StatusBadge, toneTagColor } from '@/shell/components/feedback.tsx'
import { CodeBlock, Field, Panel, PanelBody, PanelToolbar } from '@/shell/components/primitives.tsx'
import { useScopeState } from '@/shell/scope-service'
import { useCompactLayout } from '@/shell/use-media-query'
import { formatDate } from '@/utils/format'
import { availableFields, normalizeHits, type LogHit } from '@/domain/log-hit'
import { LOG_PAGE_SIZES, logPageRequest, reachableTotal } from '@/domain/log-page'
import {
  logFilters,
  logLinkFilters,
  logSearchHref,
  defaultRangeMs,
  exportFileName,
  LOG_LEVELS,
  LOG_MODES,
  LOG_REFRESH_INTERVALS,
  logsToCsv,
  modePrompt,
  modeRequest,
  readSavedQueries,
  removeSavedQuery,
  SAVED_QUERY_KEY,
  searchText,
  shouldPoll,
  upsertSavedQuery,
  type LogMode,
  type SavedLogQuery,
} from '@/domain/log-query'
import {
  brushLabel,
  bucketHits,
  bucketsFromResponse,
  histogramPeak,
  searchAggregations,
  type HistogramBucket,
} from '@/domain/log-histogram'
import { record, userFacingError } from '../shared'

type RangeValue = [Dayjs | null, Dayjs | null] | null

function LogRangePicker({ value, onChange }: { value: RangeValue; onChange: (value: RangeValue) => void }) {
  const msg = useMessage()

  // The two-calendar popup needs more space than the range input itself.
  const compact = useCompactLayout(620)
  if (!compact) {
    return (
      <Field label={msg('时间范围')}>
        <DatePicker.RangePicker showTime value={value} onChange={onChange} />
      </Field>
    )
  }

  const format = 'YYYY-MM-DDTHH:mm:ss'
  return (
    <div className="grid grid-cols-1 gap-3 @min-[500px]:grid-cols-2">
      {[msg('开始时间'), msg('结束时间')].map((label, index) => (
        <Field key={label} label={label} className="grid-cols-1">
          <Input
            type="datetime-local"
            step={1}
            min={index === 1 ? value?.[0]?.format(format) : undefined}
            max={index === 0 ? value?.[1]?.format(format) : undefined}
            value={value?.[index]?.format(format) ?? ''}
            onChange={(event) => {
              const next: NonNullable<RangeValue> = [value?.[0] ?? null, value?.[1] ?? null]
              next[index] = event.target.value ? dayjs(event.target.value) : null
              onChange(next)
            }}
          />
        </Field>
      ))}
    </div>
  )
}

function LogLevel({ level }: { level: string }) {
  return <StatusBadge tone={level === 'ERROR' ? 'danger' : level === 'WARN' ? 'warning' : 'info'}>{level}</StatusBadge>
}

const compactColumns: TableColumnsType<LogHit> = [
  {
    key: 'hit',
    render: (_, row) => (
      <div className="grid grid-cols-1 gap-1 [overflow-wrap:anywhere]">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-mono text-xs">{formatDate(row.timestamp, true)}</span>
          <LogLevel level={row.level} />
        </div>
        <span className="line-clamp-3">{row.message}</span>
      </div>
    ),
  },
]

function text(value: unknown): string {
  return value === undefined || value === null ? '' : String(value)
}

function suggestionsFrom(response: unknown): string[] {
  const root = record(response)
  const values = Array.isArray(root.suggestions) ? root.suggestions : []
  return values.map((item) => (typeof item === 'string' ? item : text(record(item).text || record(item).value))).filter(Boolean)
}

export function LogSearchPage({ ctx, type }: { ctx: Context; type: string }) {
  const scope = useScopeState()
  return <LogSearchSession key={JSON.stringify([ctx.router.search, type, scope.cluster, scope.namespace])} ctx={ctx} type={type} />
}
function LogSearchSession({ ctx, type }: { ctx: Context; type: string }) {
  const msg = useMessage()

  const scope = useScopeState()
  const compact = useCompactLayout(980)
  const compactMode = useCompactLayout(315)
  const [initial] = useState(() => logLinkFilters(ctx.router.search, type))
  const mode = initial.mode
  const [keyword, setKeyword] = useState(initial.keyword)
  const [pod, setPod] = useState(initial.pod)
  const [container, setContainer] = useState(initial.container)
  const [path, setPath] = useState(initial.path)
  const [task, setTask] = useState(initial.task)
  const [level, setLevel] = useState(initial.level)
  const [autoRefresh, setAutoRefresh] = useState(initial.autoRefresh)
  const [refreshMs, setRefreshMs] = useState<number>(initial.refreshMs)
  const [visible, setVisible] = useState(() => document.visibilityState === 'visible')
  const scopeKey = JSON.stringify([scope.tenant, scope.project, scope.cluster, scope.namespace])
  const storageKey = SAVED_QUERY_KEY + ':' + scopeKey
  const [saved, setSaved] = useState<SavedLogQuery[]>(() =>
    readSavedQueries(window.localStorage.getItem(storageKey) ?? window.localStorage.getItem(SAVED_QUERY_KEY), defaultRangeMs('normal')),
  )
  const [range, setRange] = useState<RangeValue>(initial.from && initial.to ? [dayjs(initial.from), dayjs(initial.to)] : null)
  const invalidRange = !!range && (!range[0] || !range[1] || !range[0].isBefore(range[1]))
  const [suggestions, setSuggestions] = useState<string[]>([])
  const suggestID = useRef(0)
  const ready = Boolean(scope.cluster && scope.namespace && !scope.loading)
  const fieldsQuery = useQuery({
    queryKey: ['log-fields', scope.cluster, scope.namespace],
    queryFn: () => logseerApi.fields({ cluster: scope.cluster, namespace: scope.namespace }),
    enabled: ready,
    retry: false,
  })
  const [taskSearch, setTaskSearch] = useState('')
  const taskQuery = useQuery({
    queryKey: ['log-tasks', scope.cluster, scope.namespace, taskSearch],
    queryFn: async () => {
      const data = record(
        await logseerApi.configs({
          cluster: scope.cluster,
          namespace: scope.namespace,
          limit: 100,
          filterby: 'name',
          filtervalue: taskSearch,
        }),
      )
      return (Array.isArray(data.items) ? data.items : []).map((row) => text(record(row).name)).filter(Boolean)
    },
    enabled: ready,
    retry: false,
  })
  // Paged on the server: a fixed window of 200 left every older hit unreachable
  // from the console even though the header counted them.
  const [logPage, setLogPage] = useState({ page: 1, size: 20 })
  // A brushed bucket narrows the next query; the operator can clear it without
  // touching the date picker.
  const [brush, setBrush] = useState<HistogramBucket | null>(null)
  const draft = (activeBrush: HistogramBucket | null = brush): SavedLogQuery => ({
    scope: scopeKey,
    name: '',
    keyword,
    level,
    pod,
    container,
    path,
    task,
    mode,
    autoRefresh,
    refreshMs,
    rangeMs: defaultRangeMs(mode),
    from: activeBrush?.from ?? range?.[0]?.valueOf(),
    to: activeBrush?.to ?? range?.[1]?.valueOf(),
  })
  const [submitted, setSubmitted] = useState<{ query: SavedLogQuery; at: number } | null>(() =>
    initial.run && !modePrompt(mode, keyword) ? { query: draft(), at: Date.now() } : null,
  )
  const polling = shouldPoll(mode, autoRefresh, visible) && logPage.page === 1
  const searchQuery = useQuery({
    queryKey: ['log-search', scopeKey, submitted, logPage.page, logPage.size],
    queryFn: async () => {
      if (!submitted) throw new Error(msg('请先提交检索条件'))
      const query = submitted.query
      const end = query.to || (mode === 'stream' && logPage.page === 1 ? Date.now() : submitted.at)
      const start = query.from || end - query.rangeMs
      const filters = logFilters(query, scope.cluster, scope.namespace)
      const request = logPageRequest(logPage.page, logPage.size)
      const response = await logseerApi.search({
        size: request.size,
        from: request.from,
        range: { timestamp: { gte: start, lte: end } },
        // The chart is the service's own aggregation, not a client-side count
        // of the page it happens to be looking at.
        aggs: searchAggregations(start, end),
        // A trace id matches exactly, so it is quoted rather than read as full
        // text; the mode also decides the order and the page size.
        query: searchText(mode, query.keyword),
        filters,
        sort: { timestamp: mode === 'stream' ? 'desc' : modeRequest(mode).sort },
      })
      // The chart needs the range the query used and the aggregation the same
      // response carried, so both travel with the normalized hits.
      const normalized = normalizeHits(response)
      return {
        ...normalized,
        items: mode === 'stream' ? [...normalized.items].reverse() : normalized.items,
        range: { from: start, to: end },
        filters,
        expression: searchText(mode, query.keyword),
      }
    },
    enabled: Boolean(ready && submitted),
    retry: false,
    refetchInterval: polling ? refreshMs : false,
  })
  const result = searchQuery.data
  const canExport = !!result?.items.length && !result.unrecognized && !searchQuery.isFetching && !searchQuery.isError
  const fromService = !!bucketsFromResponse(result?.raw).length
  const timestamp = (ms: number) => formatDate(new Date(ms).toISOString(), true)
  const criteria = (q: SavedLogQuery) => JSON.stringify([q.mode, q.keyword, q.level, q.task, q.pod, q.container, q.path, q.from, q.to])
  const dirty = !!submitted && criteria(submitted.query) !== criteria(draft())

  const histogram = useMemo<HistogramBucket[]>(() => {
    const result = searchQuery.data
    if (!result) return []
    // The service's own buckets when it answered an aggregation; otherwise the
    // returned hits counted locally, which the chart labels as such.
    const fromService = bucketsFromResponse(result.raw, result.range)
    if (fromService.length) return fromService
    return bucketHits(
      result.items.map((row) => row.timestamp),
      result.range.from,
      result.range.to,
    )
  }, [searchQuery.data])

  useEffect(() => {
    const onVisibility = () => setVisible(document.visibilityState === 'visible')
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [])

  const changeMode = (next: LogMode) => {
    if (next !== mode)
      void ctx.router.navigate(logSearchHref(ctx.router.search, { ...draft(), mode: next, autoRefresh: next === 'stream' }))
  }

  const persistSaved = (next: SavedLogQuery[]) => {
    setSaved(next)
    window.localStorage.setItem(storageKey, JSON.stringify(next))
  }
  const saveNameRef = useRef<InputRef>(null)
  const saveCurrent = () => {
    // Modal.confirm renders away from this component's render tree, so a
    // controlled Input whose value comes from state would keep the empty value
    // the dialog opened with and onOk would read an empty closure variable;
    // the favorite silently saved nothing. Read the input DOM value through a
    // ref when the operator confirms.
    Modal.confirm({
      title: msg('收藏查询'),
      content: <Input ref={saveNameRef} placeholder={msg('例如：订单服务错误日志')} />,
      okText: msg('保存'),
      cancelText: msg('取消'),
      onOk: () => {
        const trimmed = (saveNameRef.current?.input?.value || '').trim()
        if (!trimmed) return Promise.reject(new Error(msg('请输入收藏名称')))
        persistSaved(upsertSavedQuery(saved, { ...draft(), name: trimmed }))
      },
    })
  }
  const applySaved = (query: SavedLogQuery) => {
    const target = logSearchHref(ctx.router.search, query)
    if (target !== window.location.pathname + window.location.search) {
      void ctx.router.navigate(target)
      return
    }
    setKeyword(query.keyword)
    setLevel(query.level)
    setPod(query.pod)
    setPath(query.path || '')
    setContainer(query.container || '')
    setTask(query.task || 'all')
    setRange(query.from && query.to ? [dayjs(query.from), dayjs(query.to)] : null)
    setBrush(null)
    setAutoRefresh(query.autoRefresh ?? mode === 'stream')
    setRefreshMs(query.refreshMs || LOG_REFRESH_INTERVALS[0].value)
    setLogPage((page) => ({ ...page, page: 1 }))
    setSubmitted(() => ({ query, at: Date.now() }))
  }
  const exportCsv = () => {
    const hits = searchQuery.data?.items || []
    if (!canExport) return
    const csv = logsToCsv(hits, (value) => formatDate(value, true))
    const url = URL.createObjectURL(new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' }))
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = exportFileName(mode, new Date())
    anchor.click()
    URL.revokeObjectURL(url)
  }

  const handleSearch = (activeBrush: HistogramBucket | null = brush) => {
    if (!ready || invalidRange || modePrompt(mode, keyword)) return
    setLogPage((current) => ({ ...current, page: 1 }))
    setSubmitted({ query: draft(activeBrush), at: Date.now() })
    const id = ++suggestID.current
    setSuggestions([])
    if (keyword.trim())
      void logseerApi
        .suggestions({ field: 'message', query: keyword.trim() })
        .then((response) => {
          if (id === suggestID.current) setSuggestions(suggestionsFrom(response))
        })
        .catch(() => {})
  }
  const fields = useMemo(() => availableFields(fieldsQuery.data), [fieldsQuery.data])
  const columns: TableColumnsType<LogHit> = [
    {
      title: msg('时间'),
      dataIndex: 'timestamp',
      key: 'timestamp',
      width: 178,
      render: (value: string) => <span className="font-mono">{formatDate(value, true)}</span>,
    },
    {
      title: msg('级别'),
      dataIndex: 'level',
      key: 'level',
      width: 90,
      render: (value: string) => <LogLevel level={value} />,
    },
    {
      title: msg('Pod / 容器'),
      key: 'pod',
      minWidth: 220,
      render: (_value, row) => (
        <span>
          <strong className="block">{row.pod || '—'}</strong>
          <Typography.Text type="secondary">{row.container || msg('未知容器')}</Typography.Text>
        </span>
      ),
    },
    { title: msg('日志'), dataIndex: 'message', key: 'message', ellipsis: true },
    { title: msg('路径'), dataIndex: 'path', key: 'path', minWidth: 180, ellipsis: true },
  ]

  return (
    <div>
      <PageHeader
        breadcrumbs={[msg('资源控制台'), msg('日志中心')]}
        title={type === 'trace' ? msg('全链路检索') : msg('日志查询')}
        description={msg(
          '{{0}} · {{1}}，检索容器日志并查看命中上下文。',
          scope.cluster || msg('未选择集群'),
          scope.namespace || msg('未选择空间'),
        )}
        actions={
          <Button
            type="primary"
            icon={<Search size={14} />}
            loading={searchQuery.isFetching}
            disabled={!ready || invalidRange || !!modePrompt(mode, keyword)}
            onClick={() => handleSearch()}
          >
            {msg('检索')}
          </Button>
        }
      />
      {modePrompt(mode, keyword) ? <Alert className="mb-3" type="info" showIcon message={modePrompt(mode, keyword)} /> : null}
      {fieldsQuery.isError && (
        <Alert
          type="warning"
          message={msg('日志字段建议读取失败，不影响检索')}
          description={userFacingError(fieldsQuery.error)}
          action={<Button onClick={() => void fieldsQuery.refetch()}>{msg('重试字段')}</Button>}
        />
      )}
      {searchQuery.isError && (
        <Alert
          type="error"
          message={result ? msg('日志刷新失败，仍显示此查询上次成功的数据') : msg('日志检索失败')}
          description={userFacingError(searchQuery.error)}
          action={<Button onClick={() => void searchQuery.refetch()}>{msg('重试检索')}</Button>}
        />
      )}
      {!scope.namespace && <Alert type="info" message={msg('请选择一个空间检索日志')} />}
      {dirty && <Alert type="info" message={msg('有尚未应用的条件，请点击检索更新结果。')} />}
      {mode === 'stream' && (
        <p>
          {!autoRefresh
            ? msg('已暂停')
            : !visible
              ? msg('已暂停（页面不可见）')
              : logPage.page !== 1
                ? msg('已暂停（查看历史页）')
                : !ready
                  ? msg('等待选择集群及空间')
                  : msg('实时流轮询中，每') + ' ' + refreshMs / 1000 + (' ' + msg('秒更新首页'))}{' '}
          · {searchQuery.dataUpdatedAt ? msg('上次成功刷新') + ' ' + timestamp(searchQuery.dataUpdatedAt) : msg('尚无成功刷新')}
        </p>
      )}
      {brush ? (
        <Alert
          className="mb-3"
          type="info"
          showIcon
          message={msg('已按直方图时段筛选：{{0}}', brushLabel(brush))}
          action={
            <Button
              size="small"
              onClick={() => {
                setBrush(null)
                handleSearch(null)
              }}
            >
              {msg('取消筛选')}
            </Button>
          }
        />
      ) : null}
      {histogram.length ? (
        <Panel className="mb-4">
          <PanelToolbar
            start={<Typography.Text strong>{msg('时间分布')}</Typography.Text>}
            end={
              <Typography.Text type="secondary">
                {fromService ? msg('服务端聚合分布') : msg('当前页分布')} {msg('· 时间范围内')}{' '}
                {histogram.reduce((sum, bucket) => sum + bucket.count, 0)} {msg('条，点击柱形按该时段筛选')}
              </Typography.Text>
            }
          />
          <PanelBody>
            {(() => {
              const peak = histogramPeak(histogram)
              // A bar is a hit target, so an empty bucket still gets a
              // clickable 2px floor instead of disappearing.
              return (
                <div className="flex h-28 items-end gap-[2px]" role="group" aria-label={msg('日志时间分布')}>
                  {histogram.map((bucket, index) => (
                    <button
                      key={index}
                      type="button"
                      aria-label={msg('{{0}}，{{1}} 条', brushLabel(bucket), bucket.count)}
                      title={msg('{{0}} · {{1}} 条', brushLabel(bucket), bucket.count)}
                      className="min-w-0 flex-1 cursor-pointer rounded-t-sm border-0 bg-brand p-0 transition-opacity hover:opacity-80"
                      style={{ height: peak ? `${Math.max(2, Math.round((bucket.count / peak) * 100))}%` : '2px' }}
                      onClick={() => {
                        setBrush(bucket)
                        handleSearch(bucket)
                      }}
                    />
                  ))}
                </div>
              )
            })()}
          </PanelBody>
        </Panel>
      ) : null}
      {searchQuery.data?.unrecognized ? (
        <Alert
          className="mb-3"
          type="warning"
          showIcon
          message={msg('日志服务的响应格式未被识别')}
          description={msg(
            '本次查询得到的结构不在已知的几种响应之内；页面不会把未识别的结果当作“没有命中”。请检查 Logseer 服务版本或代理配置。',
          )}
        />
      ) : null}
      <Panel className="mb-4">
        <PanelBody className="[&_.ant-tag]:max-w-full [&_.ant-tag]:!whitespace-normal [&_.ant-tag]:[overflow-wrap:anywhere]">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            {compactMode ? (
              <Select aria-label={msg('查询模式')} className="w-full" value={mode} options={LOG_MODES} onChange={changeMode} />
            ) : (
              <Segmented value={mode} options={LOG_MODES} onChange={(value) => changeMode(value as LogMode)} />
            )}
            {saved.length ? (
              <>
                <Typography.Text type="secondary">{msg('已保存查询')}</Typography.Text>
                {saved.map((query) => (
                  <Tag
                    key={query.name}
                    closable
                    color={toneTagColor('info')}
                    onClick={() => applySaved(query)}
                    onClose={(event) => {
                      event.preventDefault()
                      event.stopPropagation()
                      persistSaved(removeSavedQuery(saved, query.name))
                    }}
                  >
                    {query.name}
                  </Tag>
                ))}
              </>
            ) : null}
          </div>
          <div className="@container grid grid-cols-1 gap-3">
            <div className="grid grid-cols-1 gap-3 @min-[720px]:grid-cols-[minmax(0,1fr)_minmax(400px,1fr)]">
              <Field label={msg('关键词 / 查询语句')}>
                <Input
                  prefix={<Search size={14} />}
                  value={keyword}
                  onChange={(event) => setKeyword(event.target.value)}
                  onPressEnter={() => handleSearch()}
                  placeholder={compactMode ? msg('例如 status:500') : msg('例如 status:500 AND timeout')}
                />
              </Field>
              <LogRangePicker
                value={range}
                onChange={(next) => {
                  setRange(next)
                  setBrush(null)
                }}
              />
            </div>
            {invalidRange ? <Typography.Text type="danger">{msg('请完整选择时间，结束时间必须晚于开始时间')}</Typography.Text> : null}
            <Field label={msg('采集任务')}>
              <Select
                aria-label={msg('采集任务')}
                allowClear
                showSearch={{ filterOption: false, onSearch: setTaskSearch }}
                placeholder={msg('全部采集任务')}
                value={task === 'all' ? undefined : task}
                onChange={(value) => {
                  setTask(value || 'all')
                  setTaskSearch('')
                }}
                loading={taskQuery.isFetching}
                options={(taskQuery.data || []).map((value) => ({ label: value, value }))}
              />
            </Field>
            {taskQuery.isError && (
              <Alert
                type="warning"
                message={msg('采集任务列表不可用')}
                action={<Button onClick={() => void taskQuery.refetch()}>{msg('重试任务')}</Button>}
              />
            )}
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-ink-weak [overflow-wrap:anywhere]">
              <span>{msg('查询预览')}</span>
              <span>{searchText(mode, keyword) || msg('全部关键词')}</span>
              {logFilters(draft(), scope.cluster, scope.namespace).map((row) => (
                <span key={row.key}>
                  {row.key}={row.value}
                </span>
              ))}
            </div>
            <div className="grid grid-cols-1 gap-3 @min-[330px]:grid-cols-2 @min-[720px]:grid-cols-4">
              <Field label={msg('日志级别')}>
                <Select
                  allowClear
                  value={level || undefined}
                  placeholder={msg('全部级别')}
                  options={LOG_LEVELS.map((value) => ({ value, label: value }))}
                  onChange={(value) => setLevel(value || '')}
                />
              </Field>
              <Field label="Pod">
                <Input value={pod} onChange={(event) => setPod(event.target.value)} placeholder={msg('完整 Pod 名称')} />
              </Field>
              <Field label={msg('容器')}>
                <Input value={container} onChange={(event) => setContainer(event.target.value)} placeholder={msg('容器名称')} />
              </Field>
              <Field label={msg('日志路径')}>
                <Input value={path} onChange={(event) => setPath(event.target.value)} placeholder="/var/log/app.log" />
              </Field>
            </div>
            <div className="flex flex-wrap items-center gap-2 @max-[250px]:[&>.ant-btn]:!px-1.5">
              {mode === 'stream' ? (
                <div className="mr-auto flex flex-wrap items-center gap-2">
                  <Switch
                    aria-label={msg('自动刷新')}
                    checked={autoRefresh}
                    onChange={setAutoRefresh}
                    checkedChildren={msg('自动')}
                    unCheckedChildren={msg('暂停')}
                  />
                  <Select
                    aria-label={msg('刷新间隔')}
                    className="w-[130px]"
                    value={refreshMs}
                    disabled={!autoRefresh}
                    options={LOG_REFRESH_INTERVALS.map((option) => ({ value: option.value, label: option.label }))}
                    onChange={setRefreshMs}
                  />
                </div>
              ) : null}
              <Button
                icon={compactMode ? undefined : <Star size={14} />}
                disabled={!ready || invalidRange || !!modePrompt(mode, keyword)}
                onClick={saveCurrent}
              >
                {msg('收藏')}
              </Button>
              <Button
                icon={compactMode ? undefined : <Download size={14} />}
                disabled={!canExport}
                title={msg('仅导出当前页结果')}
                onClick={exportCsv}
              >
                {msg('导出当前页')}
                {!compactMode && searchQuery.data?.items.length ? msg('（{{0}} 条）', searchQuery.data.items.length) : ''}
              </Button>
              <Button
                icon={compactMode ? undefined : <RefreshCw size={14} />}
                onClick={() => {
                  const href = logSearchHref(ctx.router.search, { mode, refreshMs, autoRefresh })
                  if (window.location.pathname + window.location.search !== href) {
                    void ctx.router.replace(href)
                    return
                  }
                  setKeyword('')
                  setLevel('')
                  setPod('')
                  setContainer('')
                  setPath('')
                  setRange(null)
                  setTask('all')
                  setTaskSearch('')
                  setBrush(null)
                  setSuggestions([])
                  suggestID.current++
                  setLogPage({ page: 1, size: 20 })
                  const clean = logLinkFilters('', mode)
                  setSubmitted(
                    mode === 'trace'
                      ? null
                      : {
                          query: {
                            name: '',
                            keyword: '',
                            level: '',
                            pod: '',
                            container: '',
                            path: '',
                            task: 'all',
                            mode,
                            autoRefresh,
                            refreshMs,
                            scope: scopeKey,
                            rangeMs: clean.rangeMs,
                            from: undefined,
                            to: undefined,
                          },
                          at: Date.now(),
                        },
                  )
                }}
              >
                {msg('重置')}
              </Button>
            </div>
          </div>
          {fields.length ? (
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <TagIcon size={13} />
              {fields.slice(0, 14).map((field) => (
                <Tag key={field}>{field}</Tag>
              ))}
            </div>
          ) : null}
          {suggestions.length ? (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Typography.Text type="secondary">{msg('建议：')}</Typography.Text>
              {suggestions.map((suggestion) => (
                <Tag key={suggestion} color={toneTagColor('info')}>
                  {suggestion}
                </Tag>
              ))}
            </div>
          ) : null}
        </PanelBody>
      </Panel>
      <Panel>
        <PanelToolbar
          start={
            <Space>
              <Clock3 size={14} />
              <Typography.Text type="secondary">{msg('最近一次查询')}</Typography.Text>
            </Space>
          }
          end={
            <>
              {result && !result.unrecognized && (
                <div className="flex flex-wrap gap-x-3 gap-y-1 text-ink-weak">
                  <span>
                    {msg('全量命中')} {result.total} {msg('条')}
                  </span>
                  {result.total > 0 && (
                    <span>
                      {msg('当前页')} {result.items.length} {msg('条')}
                    </span>
                  )}
                  {reachableTotal(result.total, logPage.size) < result.total && (
                    <span>
                      {msg('最多可浏览')} {reachableTotal(result.total, logPage.size)} {msg('条')}
                    </span>
                  )}
                </div>
              )}
              {compact && searchQuery.data?.total ? (
                <Select
                  aria-label={msg('每页日志条数')}
                  size="small"
                  value={logPage.size}
                  options={LOG_PAGE_SIZES.map((size) => ({ value: size, label: msg('{{0}} 条/页', size) }))}
                  onChange={(size) => setLogPage({ page: 1, size })}
                />
              ) : null}
            </>
          }
        />
        {result && !result.unrecognized && (
          <PanelBody>
            <div className="flex flex-wrap gap-x-3 gap-y-1 [overflow-wrap:anywhere]">
              <strong>{msg('已应用')}</strong>
              {result.expression && <span>{result.expression}</span>}
              {result.filters.map((row) => (
                <span key={row.key}>
                  {row.key}={row.value}
                </span>
              ))}
            </div>
            <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs leading-5 text-ink-weak">
              <span className="text-balance">
                {msg('时间范围')} {timestamp(result.range.from)} {msg('至')} {timestamp(result.range.to)}
              </span>
              <span>
                {msg('检索成功于')} {timestamp(searchQuery.dataUpdatedAt)}
              </span>
            </div>
          </PanelBody>
        )}
        <Table
          rowKey="id"
          loading={searchQuery.isLoading}
          columns={compact ? compactColumns : columns}
          showHeader={!compact}
          tableLayout={compact ? 'fixed' : undefined}
          dataSource={searchQuery.data?.items || []}
          scroll={compact ? undefined : { x: 980 }}
          pagination={{
            current: logPage.page,
            pageSize: logPage.size,
            pageSizeOptions: [...LOG_PAGE_SIZES],
            simple: compact,
            showSizeChanger: !compact,
            // The total is the service's own count, capped at the window the
            // service will still answer; anything deeper cannot be asked for.
            total: reachableTotal(searchQuery.data?.total ?? 0, logPage.size),
            showTotal: compact ? undefined : (value, range) => msg('{{0}}-{{1}} / {{2}} 条', range[0], range[1], value),
            onChange: (page, size) => setLogPage({ page, size }),
          }}
          expandable={{
            expandedRowRender: (row) => (
              <Descriptions
                size="small"
                layout={compact ? 'vertical' : 'horizontal'}
                column={compact ? 1 : 2}
                className="[overflow-wrap:anywhere]"
                items={[
                  { key: 'time', label: msg('时间'), children: formatDate(row.timestamp, true) },
                  { key: 'cluster', label: msg('集群 / 空间'), children: `${row.cluster || '—'} / ${row.namespace || '—'}` },
                  { key: 'pod', label: msg('Pod / 容器'), children: `${row.pod || '—'} / ${row.container || '—'}` },
                  { key: 'path', label: msg('日志路径'), children: row.path || '—' },
                  {
                    key: 'raw',
                    label: msg('上下文'),
                    span: compact ? 1 : 2,
                    children: (
                      <CodeBlock maxHeight="18rem" wrap="anywhere">
                        {JSON.stringify(row.raw, null, 2)}
                      </CodeBlock>
                    ),
                  },
                ]}
              />
            ),
          }}
          locale={{
            emptyText: searchQuery.isError
              ? msg('检索失败，请重试')
              : result?.unrecognized
                ? msg('响应格式未知')
                : submitted
                  ? msg('当前条件下没有日志')
                  : msg('设置筛选条件后开始检索'),
          }}
        />
      </Panel>
    </div>
  )
}
