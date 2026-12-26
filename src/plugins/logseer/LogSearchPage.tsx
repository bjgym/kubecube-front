import type { Context } from '@deepseek-ai/cordis'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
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
  // The two-calendar popup needs more space than the range input itself.
  const compact = useCompactLayout(620)
  if (!compact) {
    return (
      <Field label="时间范围">
        <DatePicker.RangePicker showTime value={value} onChange={onChange} />
      </Field>
    )
  }

  const format = 'YYYY-MM-DDTHH:mm:ss'
  return (
    <div className="grid grid-cols-1 gap-3 @min-[500px]:grid-cols-2">
      {['开始时间', '结束时间'].map((label, index) => (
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

export function LogSearchPage({ ctx: _ctx, type }: { ctx: Context; type: string }) {
  const scope = useScopeState()
  const compact = useCompactLayout(980)
  const compactMode = useCompactLayout(315)
  const [mode, setMode] = useState<LogMode>(type === 'trace' ? 'trace' : 'normal')
  const [keyword, setKeyword] = useState('')
  const [pod, setPod] = useState('')
  const [container, setContainer] = useState('')
  const [path, setPath] = useState('')
  const [level, setLevel] = useState('')
  const [autoRefresh, setAutoRefresh] = useState(false)
  const [refreshMs, setRefreshMs] = useState<number>(LOG_REFRESH_INTERVALS[0].value)
  const [visible, setVisible] = useState(true)
  const [saved, setSaved] = useState<SavedLogQuery[]>(() =>
    readSavedQueries(typeof window === 'undefined' ? null : window.localStorage.getItem(SAVED_QUERY_KEY), defaultRangeMs('normal')),
  )
  const [range, setRange] = useState<RangeValue>(null)
  const invalidRange = Boolean(range?.[0] && range[1] && range[0].isAfter(range[1]))
  const [submitted, setSubmitted] = useState(0)
  const [suggestions, setSuggestions] = useState<string[]>([])
  const fieldsQuery = useQuery({
    queryKey: ['log-fields', scope.cluster, scope.namespace],
    queryFn: () => logseerApi.fields({ cluster: scope.cluster, namespace: scope.namespace }),
    enabled: Boolean(scope.cluster && scope.namespace),
  })
  // Paged on the server: a fixed window of 200 left every older hit unreachable
  // from the console even though the header counted them.
  const [logPage, setLogPage] = useState({ page: 1, size: 20 })
  // A brushed bucket narrows the next query; the operator can clear it without
  // touching the date picker.
  const [brush, setBrush] = useState<HistogramBucket | null>(null)
  const searchQuery = useQuery({
    queryKey: ['log-search', scope.cluster, scope.namespace, submitted, logPage.page, logPage.size],
    queryFn: async () => {
      const pickedEnd = range?.[1]?.valueOf() || Date.now()
      const pickedStart = range?.[0]?.valueOf() || pickedEnd - 60 * 60_000
      // A brushed bucket is the time filter: it is narrower than the picker and
      // was chosen from the data, so it wins.
      const start = brush ? brush.from : pickedStart
      const end = brush ? brush.to : pickedEnd
      const filters = [
        { key: 'cluster_name', operator: 'is', value: scope.cluster },
        { key: 'namespace', operator: 'is', value: scope.namespace },
        ...(pod.trim() ? [{ key: 'pod', operator: 'is', value: pod.trim() }] : []),
        ...(container.trim() ? [{ key: 'container', operator: 'is', value: container.trim() }] : []),
        ...(path.trim() ? [{ key: 'log_path', operator: 'is', value: path.trim() }] : []),
        ...(level ? [{ key: 'level', operator: 'is', value: level }] : []),
      ]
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
        query: searchText(mode, keyword),
        filters,
        sort: { timestamp: modeRequest(mode).sort },
      })
      // The chart needs the range the query used and the aggregation the same
      // response carried, so both travel with the normalized hits.
      return { ...normalizeHits(response), range: { from: start, to: end } }
    },
    enabled: Boolean(scope.cluster && scope.namespace && submitted && !invalidRange),
    // A failed re-query used to blank the table: the operator lost the logs
    // they were reading to a transient error. Keeping the previous result
    // means the failure is reported beside the data, not instead of it.
    placeholderData: keepPreviousData,
  })

  const histogram = useMemo<HistogramBucket[]>(() => {
    const result = searchQuery.data
    if (!result) return []
    // The service's own buckets when it answered an aggregation; otherwise the
    // returned hits counted locally, which the chart labels as such.
    const fromService = bucketsFromResponse(result.raw)
    if (fromService.length) return fromService
    return bucketHits(
      result.items.map((row) => row.timestamp),
      result.range.from,
      result.range.to,
    )
  }, [searchQuery.data])

  // A live stream polls while the tab is visible; a background tab was not
  // polled, because that is a request per interval for nobody.
  useEffect(() => {
    if (!shouldPoll(mode, autoRefresh, visible)) return
    const handle = setInterval(() => setSubmitted((value) => value + 1), refreshMs)
    return () => clearInterval(handle)
  }, [mode, autoRefresh, visible, refreshMs])

  useEffect(() => {
    const onVisibility = () => setVisible(document.visibilityState === 'visible')
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [])

  const changeMode = (next: LogMode) => {
    setMode(next)
    setAutoRefresh(next === 'stream')
  }

  const persistSaved = (next: SavedLogQuery[]) => {
    setSaved(next)
    window.localStorage.setItem(SAVED_QUERY_KEY, JSON.stringify(next))
  }
  const saveNameRef = useRef<InputRef>(null)
  const saveCurrent = () => {
    // Modal.confirm renders away from this component's render tree, so a
    // controlled Input whose value comes from state would keep the empty value
    // the dialog opened with and onOk would read an empty closure variable;
    // the favorite silently saved nothing. Read the input DOM value through a
    // ref when the operator confirms.
    Modal.confirm({
      title: '收藏查询',
      content: <Input ref={saveNameRef} placeholder="例如：订单服务错误日志" />,
      okText: '保存',
      cancelText: '取消',
      onOk: () => {
        const trimmed = (saveNameRef.current?.input?.value || '').trim()
        if (!trimmed) return
        persistSaved(upsertSavedQuery(saved, { name: trimmed, keyword, level, pod, task: 'all', rangeMs: defaultRangeMs(mode) }))
      },
    })
  }
  const applySaved = (query: SavedLogQuery) => {
    setKeyword(query.keyword)
    setLevel(query.level)
    setPod(query.pod)
    setMode('normal')
    setAutoRefresh(false)
    setSubmitted((value) => value + 1)
  }
  const exportCsv = () => {
    const hits = searchQuery.data?.items || []
    if (!hits.length) return
    const csv = logsToCsv(hits, (value) => formatDate(value, true))
    const url = URL.createObjectURL(new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' }))
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = exportFileName(mode, new Date())
    anchor.click()
    URL.revokeObjectURL(url)
  }

  const handleSearch = () => {
    // A new query's row 3 is a different row; start from the first page.
    setLogPage((current) => ({ ...current, page: 1 }))
    setSubmitted((value) => value + 1)
    if (keyword.trim()) {
      void logseerApi
        .suggestions({ field: 'message', query: keyword.trim() })
        .then((response) => setSuggestions(suggestionsFrom(response)))
        .catch(() => setSuggestions([]))
    }
  }
  const fields = useMemo(() => availableFields(fieldsQuery.data), [fieldsQuery.data])
  const columns: TableColumnsType<LogHit> = [
    {
      title: '时间',
      dataIndex: 'timestamp',
      key: 'timestamp',
      width: 178,
      render: (value: string) => <span className="font-mono">{formatDate(value, true)}</span>,
    },
    {
      title: '级别',
      dataIndex: 'level',
      key: 'level',
      width: 90,
      render: (value: string) => <LogLevel level={value} />,
    },
    {
      title: 'Pod / 容器',
      key: 'pod',
      minWidth: 220,
      render: (_value, row) => (
        <span>
          <strong className="block">{row.pod || '—'}</strong>
          <Typography.Text type="secondary">{row.container || '未知容器'}</Typography.Text>
        </span>
      ),
    },
    { title: '日志', dataIndex: 'message', key: 'message', ellipsis: true },
    { title: '路径', dataIndex: 'path', key: 'path', minWidth: 180, ellipsis: true },
  ]

  return (
    <div>
      <PageHeader
        breadcrumbs={['资源控制台', '日志中心']}
        title={type === 'trace' ? '全链路检索' : '日志查询'}
        description={`${scope.cluster || '未选择集群'} · ${scope.namespace || '未选择空间'}，检索容器日志并查看命中上下文。`}
        actions={
          <Button
            type="primary"
            icon={<Search size={14} />}
            loading={searchQuery.isFetching}
            disabled={!scope.cluster || !scope.namespace || invalidRange}
            onClick={handleSearch}
          >
            检索
          </Button>
        }
      />
      {modePrompt(mode, keyword) ? <Alert className="mb-3" type="info" showIcon message={modePrompt(mode, keyword)} /> : null}
      {fieldsQuery.isError || searchQuery.isError ? (
        <Alert
          className="mb-3"
          type="error"
          showIcon
          message={userFacingError(fieldsQuery.error || searchQuery.error)}
          // The table still shows the previous result, so say that explicitly
          // instead of leaving the operator to wonder whether it is current.
          description="下方仍是上一次成功检索的结果，未被本次失败清除。"
        />
      ) : null}
      {brush ? (
        <Alert
          className="mb-3"
          type="info"
          showIcon
          message={`已按直方图时段筛选：${brushLabel(brush)}`}
          action={
            <Button
              size="small"
              onClick={() => {
                setBrush(null)
                handleSearch()
              }}
            >
              取消筛选
            </Button>
          }
        />
      ) : null}
      {histogram.length ? (
        <Panel className="mb-4">
          <PanelToolbar
            start={<Typography.Text strong>时间分布</Typography.Text>}
            end={
              <Typography.Text type="secondary">
                共 {histogram.reduce((sum, bucket) => sum + bucket.count, 0)} 条，点击柱形按该时段筛选
              </Typography.Text>
            }
          />
          <PanelBody>
            {(() => {
              const peak = histogramPeak(histogram)
              // A bar is a hit target, so an empty bucket still gets a
              // clickable 2px floor instead of disappearing.
              return (
                <div className="flex h-28 items-end gap-[2px]" role="group" aria-label="日志时间分布">
                  {histogram.map((bucket, index) => (
                    <button
                      key={index}
                      type="button"
                      aria-label={`${brushLabel(bucket)}，${bucket.count} 条`}
                      title={`${brushLabel(bucket)} · ${bucket.count} 条`}
                      className="min-w-0 flex-1 cursor-pointer rounded-t-sm border-0 bg-brand p-0 transition-opacity hover:opacity-80"
                      style={{ height: peak ? `${Math.max(2, Math.round((bucket.count / peak) * 100))}%` : '2px' }}
                      onClick={() => {
                        setBrush(bucket)
                        handleSearch()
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
          message="日志服务的响应格式未被识别"
          description="本次查询得到的结构不在已知的几种响应之内；页面不会把未识别的结果当作“没有命中”。请检查 Logseer 服务版本或代理配置。"
        />
      ) : null}
      <Panel className="mb-4">
        <PanelBody className="[&_.ant-tag]:max-w-full [&_.ant-tag]:!whitespace-normal [&_.ant-tag]:[overflow-wrap:anywhere]">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            {compactMode ? (
              <Select aria-label="查询模式" className="w-full" value={mode} options={LOG_MODES} onChange={changeMode} />
            ) : (
              <Segmented value={mode} options={LOG_MODES} onChange={(value) => changeMode(value as LogMode)} />
            )}
            {saved.length ? (
              <>
                <Typography.Text type="secondary">已保存查询</Typography.Text>
                {saved.map((query) => (
                  <Tag
                    key={query.name}
                    closable
                    color={toneTagColor('info')}
                    onClick={() => applySaved(query)}
                    onClose={(event) => {
                      event.preventDefault()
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
              <Field label="关键词 / 查询语句">
                <Input
                  prefix={<Search size={14} />}
                  value={keyword}
                  onChange={(event) => setKeyword(event.target.value)}
                  onPressEnter={handleSearch}
                  placeholder={compactMode ? '例如 status:500' : '例如 status:500 AND timeout'}
                />
              </Field>
              <LogRangePicker value={range} onChange={setRange} />
            </div>
            {invalidRange ? <Typography.Text type="danger">结束时间不能早于开始时间</Typography.Text> : null}
            <div className="grid grid-cols-1 gap-3 @min-[330px]:grid-cols-2 @min-[720px]:grid-cols-4">
              <Field label="日志级别">
                <Select
                  allowClear
                  value={level || undefined}
                  placeholder="全部级别"
                  options={LOG_LEVELS.map((value) => ({ value, label: value }))}
                  onChange={(value) => setLevel(value || '')}
                />
              </Field>
              <Field label="Pod">
                <Input value={pod} onChange={(event) => setPod(event.target.value)} placeholder="完整 Pod 名称" />
              </Field>
              <Field label="容器">
                <Input value={container} onChange={(event) => setContainer(event.target.value)} placeholder="容器名称" />
              </Field>
              <Field label="日志路径">
                <Input value={path} onChange={(event) => setPath(event.target.value)} placeholder="/var/log/app.log" />
              </Field>
            </div>
            <div className="flex flex-wrap items-center gap-2 @max-[250px]:[&>.ant-btn]:!px-1.5">
              {mode === 'stream' ? (
                <div className="mr-auto flex flex-wrap items-center gap-2">
                  <Switch
                    aria-label="自动刷新"
                    checked={autoRefresh}
                    onChange={setAutoRefresh}
                    checkedChildren="自动"
                    unCheckedChildren="暂停"
                  />
                  <Select
                    aria-label="刷新间隔"
                    className="w-[130px]"
                    value={refreshMs}
                    disabled={!autoRefresh}
                    options={LOG_REFRESH_INTERVALS.map((option) => ({ value: option.value, label: option.label }))}
                    onChange={setRefreshMs}
                  />
                </div>
              ) : null}
              <Button icon={compactMode ? undefined : <Star size={14} />} onClick={saveCurrent}>
                收藏
              </Button>
              <Button
                icon={compactMode ? undefined : <Download size={14} />}
                disabled={!searchQuery.data?.items.length}
                title="仅导出当前页结果"
                onClick={exportCsv}
              >
                导出当前页{!compactMode && searchQuery.data?.items.length ? `（${searchQuery.data.items.length} 条）` : ''}
              </Button>
              <Button
                icon={compactMode ? undefined : <RefreshCw size={14} />}
                onClick={() => {
                  setKeyword('')
                  setLevel('')
                  setPod('')
                  setContainer('')
                  setPath('')
                  setRange(null)
                }}
              >
                重置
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
              <Typography.Text type="secondary">建议：</Typography.Text>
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
              <Typography.Text type="secondary">最近一次查询</Typography.Text>
            </Space>
          }
          end={
            <>
              <Typography.Text type="secondary">{searchQuery.data?.total ?? 0} 条命中</Typography.Text>
              {compact && searchQuery.data?.total ? (
                <Select
                  aria-label="每页日志条数"
                  size="small"
                  value={logPage.size}
                  options={LOG_PAGE_SIZES.map((size) => ({ value: size, label: `${size} 条/页` }))}
                  onChange={(size) => setLogPage({ page: 1, size })}
                />
              ) : null}
            </>
          }
        />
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
            showTotal: compact ? undefined : (value, range) => `${range[0]}-${range[1]} / ${value} 条`,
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
                  { key: 'time', label: '时间', children: formatDate(row.timestamp, true) },
                  { key: 'cluster', label: '集群 / 空间', children: `${row.cluster || '—'} / ${row.namespace || '—'}` },
                  { key: 'pod', label: 'Pod / 容器', children: `${row.pod || '—'} / ${row.container || '—'}` },
                  { key: 'path', label: '日志路径', children: row.path || '—' },
                  {
                    key: 'raw',
                    label: '上下文',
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
          locale={{ emptyText: submitted ? '当前条件下没有日志' : '设置筛选条件后开始检索' }}
        />
      </Panel>
    </div>
  )
}
