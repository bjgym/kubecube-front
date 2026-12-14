import type { Context } from '@deepseek-ai/cordis'
import { useQuery } from '@tanstack/react-query'
import { Alert, Button, DatePicker, Descriptions, Input, Space, Table, Tag, Typography } from 'antd'
import type { TableColumnsType } from 'antd'
import type { Dayjs } from 'dayjs'
import { Clock3, RefreshCw, Search, Tag as TagIcon } from 'lucide-react'
import { useMemo, useState } from 'react'
import { logseerApi } from '@/api/logseer'
import { PageHeader } from '@/shell/components/PageHeader'
import { Field, Panel, PanelBody, PanelToolbar } from '@/shell/components/primitives.tsx'
import { useScopeState } from '@/shell/scope-service'
import { formatDate } from '@/utils/format'
import { record, userFacingError } from '../shared'

interface LogHit {
  id: string
  timestamp: string
  level: string
  message: string
  pod: string
  container: string
  namespace: string
  cluster: string
  path: string
  raw: Record<string, unknown>
}

type RangeValue = [Dayjs | null, Dayjs | null] | null

function text(value: unknown): string {
  return value === undefined || value === null ? '' : String(value)
}

function timestampOf(source: Record<string, unknown>): string {
  const value = source['@timestamp'] ?? source.timestamp ?? source.time
  if (typeof value === 'number') return new Date(value).toISOString()
  if (typeof value === 'string' && value) {
    const date = Date.parse(value)
    if (Number.isFinite(date)) return new Date(date).toISOString()
  }
  return new Date().toISOString()
}

function normalizeHits(response: unknown): { items: LogHit[]; total: number } {
  const root = record(response)
  const candidates: unknown[] = Array.isArray(root.items)
    ? root.items
    : Array.isArray(record(root.hits).hits)
      ? record(root.hits).hits
      : Array.isArray(record(root.data).items)
        ? record(root.data).items
        : []
  const items = candidates.map((raw, index) => {
    const wrapper = record(raw)
    const source = record(wrapper._source || wrapper.source || wrapper)
    const message = text(source.message ?? source.log ?? source.msg ?? wrapper.message) || '（空日志内容）'
    return {
      id: text(wrapper._id || wrapper.id || source.id) || `${index}-${message.slice(0, 16)}`,
      timestamp: timestampOf(source),
      level: text(source.level ?? source.severity ?? source.log_level ?? 'INFO').toUpperCase(),
      message,
      pod: text(source.pod ?? source.pod_name ?? record(source.kubernetes).pod_name),
      container: text(source.container ?? source.container_name ?? record(source.kubernetes).container_name),
      namespace: text(source.namespace ?? source.namespace_name ?? record(source.kubernetes).namespace_name),
      cluster: text(source.cluster_name ?? source.cluster ?? record(source.kubernetes).cluster_name),
      path: text(source.log_path ?? source.path ?? source.file),
      raw: source,
    }
  })
  return { items, total: Number(root.total ?? record(root.hits).total ?? items.length) || items.length }
}

function availableFields(response: unknown): string[] {
  const root = record(response)
  const values = Array.isArray(root.availableFields) ? root.availableFields : Array.isArray(root.fields) ? root.fields : []
  return values.map(String).filter(Boolean)
}

function suggestionsFrom(response: unknown): string[] {
  const root = record(response)
  const values = Array.isArray(root.suggestions) ? root.suggestions : []
  return values.map((item) => (typeof item === 'string' ? item : text(record(item).text || record(item).value))).filter(Boolean)
}

export function LogSearchPage({ ctx: _ctx, type }: { ctx: Context; type: string }) {
  const scope = useScopeState()
  const [keyword, setKeyword] = useState('')
  const [pod, setPod] = useState('')
  const [container, setContainer] = useState('')
  const [path, setPath] = useState('')
  const [range, setRange] = useState<RangeValue>(null)
  const [submitted, setSubmitted] = useState(0)
  const [suggestions, setSuggestions] = useState<string[]>([])
  const fieldsQuery = useQuery({
    queryKey: ['log-fields', scope.cluster, scope.namespace],
    queryFn: () => logseerApi.fields({ cluster: scope.cluster, namespace: scope.namespace }),
    enabled: Boolean(scope.cluster && scope.namespace),
  })
  const searchQuery = useQuery({
    queryKey: ['log-search', scope.cluster, scope.namespace, submitted],
    queryFn: async () => {
      const end = range?.[1]?.valueOf() || Date.now()
      const start = range?.[0]?.valueOf() || end - 60 * 60_000
      const filters = [
        { key: 'cluster_name', operator: 'is', value: scope.cluster },
        { key: 'namespace', operator: 'is', value: scope.namespace },
        ...(pod.trim() ? [{ key: 'pod', operator: 'is', value: pod.trim() }] : []),
        ...(container.trim() ? [{ key: 'container', operator: 'is', value: container.trim() }] : []),
        ...(path.trim() ? [{ key: 'log_path', operator: 'is', value: path.trim() }] : []),
      ]
      const response = await logseerApi.search({
        size: 200,
        from: 0,
        range: { timestamp: { gte: start, lte: end } },
        query: keyword.trim(),
        filters,
        sort: { timestamp: 'desc' },
      })
      return normalizeHits(response)
    },
    enabled: Boolean(scope.cluster && scope.namespace && submitted),
  })

  const handleSearch = () => {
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
      render: (value: string) => <span className="font-[var(--font-num)]">{formatDate(value, true)}</span>,
    },
    {
      title: '级别',
      dataIndex: 'level',
      key: 'level',
      width: 90,
      render: (value: string) => <Tag color={value === 'ERROR' ? 'red' : value === 'WARN' ? 'orange' : 'blue'}>{value}</Tag>,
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
            disabled={!scope.cluster || !scope.namespace}
            onClick={handleSearch}
          >
            检索
          </Button>
        }
      />
      {fieldsQuery.isError || searchQuery.isError ? (
        <Alert className="mb-3" type="error" showIcon message={userFacingError(fieldsQuery.error || searchQuery.error)} />
      ) : null}
      <Panel className="mb-4">
        <PanelBody>
          <div className="grid gap-3 xl:grid-cols-[minmax(220px,2fr)_minmax(150px,1fr)_minmax(150px,1fr)_minmax(150px,1fr)_minmax(240px,1.3fr)_auto]">
            <Field label="关键词 / 查询语句">
              <Input
                prefix={<Search size={14} />}
                value={keyword}
                onChange={(event) => setKeyword(event.target.value)}
                onPressEnter={handleSearch}
                placeholder="例如 status:500 AND timeout"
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
            <Field label="时间范围">
              <DatePicker.RangePicker showTime value={range} onChange={(value) => setRange(value as RangeValue)} />
            </Field>
            <Space align="end">
              <Button
                icon={<RefreshCw size={14} />}
                onClick={() => {
                  setKeyword('')
                  setPod('')
                  setContainer('')
                  setPath('')
                  setRange(null)
                }}
              >
                重置
              </Button>
            </Space>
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
                <Tag key={suggestion} color="blue">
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
          end={<Typography.Text type="secondary">{searchQuery.data?.total ?? 0} 条命中</Typography.Text>}
        />
        <Table
          rowKey="id"
          loading={searchQuery.isLoading}
          columns={columns}
          dataSource={searchQuery.data?.items || []}
          scroll={{ x: 980 }}
          pagination={{ pageSize: 20, hideOnSinglePage: true }}
          expandable={{
            expandedRowRender: (row) => (
              <Descriptions
                size="small"
                column={{ xs: 1, md: 2 }}
                items={[
                  { key: 'time', label: '时间', children: formatDate(row.timestamp, true) },
                  { key: 'cluster', label: '集群 / 空间', children: `${row.cluster || '—'} / ${row.namespace || '—'}` },
                  { key: 'pod', label: 'Pod / 容器', children: `${row.pod || '—'} / ${row.container || '—'}` },
                  { key: 'path', label: '日志路径', children: row.path || '—' },
                  {
                    key: 'raw',
                    label: '上下文',
                    span: 2,
                    children: (
                      <pre className="m-0 max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-md border border-line-soft bg-lane p-3 font-mono text-xs text-ink">
                        {JSON.stringify(row.raw, null, 2)}
                      </pre>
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
