import { useMessage } from '@/shell/i18n/messages'
import { Alert, Button, Input, Select, Table, Tooltip } from 'antd'
import { Pencil, RefreshCw, Search, Trash2, ChevronRight, ArrowLeftRight } from 'lucide-react'
import { useQueries, useQuery } from '@tanstack/react-query'
import { useMemo, useState, type ReactNode } from 'react'
import { StatusBadge } from '@/shell/components/feedback'
import { useCompactLayout } from '@/shell/use-media-query'
import { ApiError, type ApiClient } from './domain/api'
import { policyDirections, policyListQueue } from './domain/policy-reader'
import { filterAccess, groupWorkloads, summarizeAccess, type Direction } from './domain/inventory'
import { classifyFailure } from './domain/reasons'
import type { DiagnosisSeed, NamespaceInfo, PolicyListItem, PolicyRef, RuleSummary, WorkloadItem } from './domain/types'
import type { EditorLaunch } from './EditorView'
import { StateBlock } from './components/StateBlock'
import { AccessPath } from './components/AccessPath'
import { WorkloadsView } from './WorkloadsView'

function Direction({ enabled, count }: { enabled: boolean; count: number }) {
  const msg = useMessage()

  if (!enabled) return <span className="text-ink-sub">{msg('未设置')}</span>
  return count ? (
    <span>
      {msg('允许规则')} {count} {msg('条')}
    </span>
  ) : (
    <StatusBadge tone="warning">{msg('无允许规则')}</StatusBadge>
  )
}

export function PolicyDirections({ summary }: { summary: RuleSummary }) {
  const msg = useMessage()

  const { ingress, egress } = policyDirections(summary.policyTypes, summary.egressRuleCount)
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1">
      <span>
        {msg('入站')} <Direction enabled={ingress} count={summary.ingressRuleCount} />
      </span>
      <span>
        {msg('出站')} <Direction enabled={egress} count={summary.egressRuleCount} />
      </span>
    </div>
  )
}

interface InventoryProps {
  items: PolicyListItem[]
  namespace?: string
  loading?: boolean
  partial?: boolean
  toolbarStart?: ReactNode
  toolbarEnd?: ReactNode
  warnings?: ReactNode
  onOpenEditor?: (launch: EditorLaunch) => void
  onInspect: (ref: PolicyRef) => void
  onDiagnose?: (seed: DiagnosisSeed) => void
  onExposure?: () => void
  workloads?: WorkloadItem[]
  namespaces?: NamespaceInfo[]
}

export function PoliciesView({
  api,
  cluster,
  namespace,
  selectedNamespace,
  tab,
  onInspect,
  onOpenEditor,
  onDiagnose,
  onExposure,
}: Pick<InventoryProps, 'onInspect' | 'onOpenEditor' | 'onDiagnose' | 'onExposure'> & {
  api: ApiClient
  cluster: string
  namespace?: string
  selectedNamespace: string
  tab: 'policies' | 'workloads'
  onDiagnose: (seed: DiagnosisSeed) => void
}) {
  const msg = useMessage()

  const [enqueue] = useState(policyListQueue)
  const fixedNamespace = namespace?.trim() || ''
  const effectiveNamespace = fixedNamespace || selectedNamespace
  const namespaces = useQuery({
    queryKey: ['netmgmt', 'namespaces', cluster],
    queryFn: ({ signal }) => api.listNamespaces(cluster, signal),
    enabled: !fixedNamespace,
  })
  const names = namespaces.data?.map((item) => item.name) ?? []
  const requested = effectiveNamespace ? [effectiveNamespace] : names
  const results = useQueries({
    queries: requested.map((name) => ({
      queryKey: ['netmgmt', 'policies', cluster, name],
      queryFn: ({ signal }: { signal: AbortSignal }) => enqueue(signal, () => api.listPolicies(cluster, name, signal)),
      retry: false,
    })),
  })
  const failures = results.flatMap((result, index) =>
    result.error ? [{ name: requested[index], result, reason: classifyFailure(result.error) }] : [],
  )
  const fetching = results.some((result) => result.isFetching)
  const loading = results.some((result) => result.isLoading) || (!effectiveNamespace && namespaces.isLoading)
  const partial = failures.length > 0 || (!effectiveNamespace && namespaces.isError)
  const allRows = results.flatMap((result) => result.data ?? [])

  const workloads = useQuery({
    queryKey: ['netmgmt', 'workloads', cluster, effectiveNamespace],
    queryFn: ({ signal }) =>
      api.listWorkloads(cluster, effectiveNamespace ? { scope: 'namespace', namespace: effectiveNamespace } : { scope: 'cluster' }, signal),
    retry: false,
    staleTime: 30000,
  })
  const refresh = (
    <Button
      aria-label={msg('刷新')}
      icon={<RefreshCw size={14} />}
      loading={fetching || namespaces.isFetching || workloads.isFetching}
      onClick={() => {
        if (!fixedNamespace) void namespaces.refetch()
        for (const result of results) void result.refetch()
        void workloads.refetch()
      }}
    >
      {msg('刷新')}
    </Button>
  )
  const warnings = (
    <>
      {failures.length ? (
        <Alert
          type="warning"
          showIcon
          title={msg('{{0}} 个命名空间读取失败，列表可能不完整', failures.length)}
          description={
            <div className="max-h-32 overflow-auto break-all">
              {failures.map(({ name, reason, result }) => (
                <div key={name}>
                  {name} · {reason.title}
                  {result.data ? msg('（显示上次结果）') : ''}
                </div>
              ))}
            </div>
          }
          action={
            <Button
              size="small"
              loading={failures.some((f) => f.result.isFetching)}
              onClick={() => failures.forEach((f) => void f.result.refetch())}
            >
              {msg('重试失败项')}
            </Button>
          }
        />
      ) : null}

      {workloads.error ? (
        <Alert
          type="warning"
          showIcon
          title={workloads.data ? msg('工作负载刷新失败，正在显示上次的结果') : msg('无法加载工作负载，匹配数量未知')}
          description={
            workloads.error instanceof ApiError && workloads.error.status === 404 && workloads.error.reason === 'HTTP_ERROR'
              ? msg('工作负载接口未找到（404）。请管理员核对网络管理服务版本。')
              : classifyFailure(workloads.error).message
          }
          action={
            <Button size="small" onClick={() => void workloads.refetch()}>
              {msg('重试')}
            </Button>
          }
        />
      ) : null}
    </>
  )
  const unavailable = new Set(requested.filter((_, i) => results[i].isError || !results[i].data))
  if (!effectiveNamespace && (!namespaces.data || namespaces.isError))
    for (const item of workloads.data ?? []) unavailable.add(item.workload.namespace)
  return (
    <section className="grid min-w-0 grid-cols-1 gap-3" data-testid="policies-view">
      {tab === 'workloads' ? (
        <>
          <div className="flex items-center justify-between gap-2">
            <strong>{msg('工作负载与适用策略')}</strong>
            {refresh}
          </div>
          {warnings}
          {workloads.data || !workloads.error ? (
            <WorkloadsView
              items={workloads.data ?? []}
              namespaces={effectiveNamespace ? [] : (namespaces.data ?? [])}
              policies={allRows}
              loading={workloads.isLoading}
              unavailable={unavailable}
              onInspect={onInspect}
              onDiagnose={onDiagnose}
            />
          ) : null}
        </>
      ) : null}
      <div hidden={tab !== 'policies'}>
        <PolicyInventory
          items={allRows}
          namespace={effectiveNamespace}
          namespaces={namespaces.data}
          workloads={workloads.data}
          onInspect={onInspect}
          onOpenEditor={onOpenEditor}
          onDiagnose={onDiagnose}
          onExposure={onExposure}
          loading={loading}
          partial={partial}
          toolbarEnd={refresh}
          warnings={warnings}
        />
      </div>
    </section>
  )
}

export function PolicyInventory({
  items,
  namespace,
  loading = false,
  partial,
  toolbarStart,
  toolbarEnd,
  warnings,
  onInspect,
  onOpenEditor,
  onDiagnose,
  onExposure,
  workloads,
  namespaces,
}: InventoryProps) {
  const msg = useMessage()

  const compact = useCompactLayout(880)
  const [search, setSearch] = useState('')
  const [direction, setDirection] = useState<Direction | 'all'>('all')
  const groups = useMemo(
    () => (workloads ? groupWorkloads(workloads, namespace ? undefined : namespaces) : undefined),
    [workloads, namespace, namespaces],
  )
  const summaries = useMemo(() => items.map((item) => summarizeAccess(item, groups)), [items, groups])
  const rows = summaries.flatMap((row) => filterAccess(row, search, direction))
  type Row = (typeof rows)[number]
  function inspect({ item }: Row) {
    onInspect({ namespace: item.namespace, name: item.name })
  }
  function actions(row: Row) {
    const { item } = row
    const ref = { namespace: item.namespace, name: item.name, listItem: item }
    const seed = row.lines[0]?.seed
    return (
      <div className="flex flex-wrap items-center gap-0.5">
        {onDiagnose && seed && row.lines.length === 1 ? (
          <Tooltip title={msg('检查此连接')}>
            <Button
              size="small"
              type="text"
              aria-label={msg('检查此连接')}
              icon={<ArrowLeftRight size={14} />}
              onClick={() => onDiagnose(seed)}
            />
          </Tooltip>
        ) : null}
        {onOpenEditor ? (
          <>
            <Tooltip title={msg('编辑并预览')}>
              <Button
                size="small"
                type="text"
                aria-label={msg('编辑并预览')}
                icon={<Pencil size={14} />}
                onClick={() => onOpenEditor({ ...ref, mode: 'update' })}
              />
            </Tooltip>
            <Tooltip title={msg('删除并预览')}>
              <Button
                size="small"
                type="text"
                danger
                aria-label={msg('删除并预览')}
                icon={<Trash2 size={14} />}
                onClick={() => onOpenEditor({ ...ref, mode: 'delete' })}
              />
            </Tooltip>
          </>
        ) : null}
        <Tooltip title={msg('查看规则')}>
          <Button size="small" aria-label={msg('查看规则')} type="text" icon={<ChevronRight size={15} />} onClick={() => inspect(row)} />
        </Tooltip>
      </div>
    )
  }
  function access(row: Row) {
    const line = row.lines[0]
    return line ? (
      <div className="grid min-w-0 grid-cols-1 gap-1">
        <AccessPath line={line} />
        {row.lines.length > 1 ? (
          <button className="w-fit cursor-pointer border-0 bg-transparent p-0 text-xs text-info" type="button" onClick={() => inspect(row)}>
            {msg('另有')} {row.lines.length - 1} {msg('项 · 查看完整规则')}
          </button>
        ) : null}
      </div>
    ) : (
      <PolicyDirections summary={row.item.ruleSummary} />
    )
  }
  function target({ target, matches }: Row) {
    return (
      <div className="grid min-w-0 grid-cols-1 gap-1 break-all">
        <span>{target}</span>
        {matches ? (
          <span className="text-xs text-ink-sub">
            {matches.reduce((n, m) => n + m.pods.length, 0)} {msg('个 Pod')}
          </span>
        ) : null}
      </div>
    )
  }
  const ports = ({ lines }: Row) => lines[0]?.ports.join(' ' + msg('或') + ' ') || '—'
  const identity = (row: Row) => {
    const { item } = row
    const directions = policyDirections(item.ruleSummary.policyTypes, item.ruleSummary.egressRuleCount)
    return (
      <div className="grid min-w-0 grid-cols-1 gap-1.5 break-all">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            className="w-fit min-w-0 cursor-pointer break-all border-0 bg-transparent p-0 text-left font-medium text-info hover:underline"
            onClick={() => inspect(row)}
          >
            {item.name}
          </button>
          {compact ? actions(row) : null}
        </div>
        <span className="text-xs text-ink-sub">
          {[directions.ingress && msg('入站'), directions.egress && msg('出站')].filter(Boolean).join(' / ')}
          {namespace ? '' : ' · ' + item.namespace}
        </span>
        {compact ? (
          <>
            {access(row)}
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              {ports(row)}
              {target(row)}
            </div>
          </>
        ) : null}
      </div>
    )
  }
  return (
    <section className="grid min-w-0 grid-cols-1 gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {toolbarStart}
        <Input
          allowClear
          aria-label={msg('搜索策略')}
          className={compact ? 'w-full' : 'min-w-44 max-w-sm flex-1'}
          prefix={<Search size={14} />}
          placeholder={msg('搜索策略、工作负载、标签或端口')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <Select
          aria-label={msg('策略方向')}
          value={direction}
          onChange={setDirection}
          options={[
            { value: 'all', label: msg('全部方向') },
            { value: 'ingress', label: msg('含入站') },
            { value: 'egress', label: msg('含出站') },
          ]}
        />
        <span className="ml-auto text-xs text-ink-sub">
          {loading || partial ? msg('已列出') : msg('共')} {rows.length} {msg('条')}
        </span>
        {toolbarEnd}
      </div>
      {warnings}
      <StateBlock
        loading={loading && !rows.length}
        loadingText={msg('正在读取网络策略')}
        minHeight={160}
        empty={!rows.length}
        emptyText={
          items.length
            ? msg('没有匹配的策略，请调整搜索词或方向')
            : partial
              ? msg('读取尚未完成，请重试失败项')
              : msg('当前范围内没有网络策略')
        }
      >
        <Table<Row>
          size="small"
          tableLayout="fixed"
          dataSource={rows}
          rowKey={(r) => r.item.namespace + '/' + r.item.name}
          pagination={{ pageSize: 20, hideOnSinglePage: true, showSizeChanger: false, simple: compact }}
          columns={[
            {
              title: namespace ? msg('策略名称 / 方向') : msg('策略 / 命名空间'),
              key: 'name',
              width: compact ? undefined : '21%',
              render: (_, row) => identity(row),
            },
            { title: msg('本策略允许的访问'), key: 'access', hidden: compact, render: (_, row) => access(row) },
            {
              title: msg('协议与端口'),
              key: 'ports',
              hidden: compact,
              width: '14%',
              render: (_, row) => <span className="break-all text-xs">{ports(row)}</span>,
            },
            { title: msg('作用对象'), key: 'target', hidden: compact, width: '18%', render: (_, row) => target(row) },
            {
              title: msg('操作'),
              key: 'actions',
              hidden: compact,
              width: onOpenEditor ? 126 : onDiagnose ? 76 : 60,
              render: (_, row) => actions(row),
            },
          ]}
        />
      </StateBlock>
      {onDiagnose ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-sub">
          <span>{msg('工作负载按当前标签匹配。单条策略的许可仍需与另一端的规则一起核对。')}</span>
          {!rows.length ? (
            <div>
              <Button type="link" size="small" onClick={() => onDiagnose({})}>
                {msg('检查连接')}
              </Button>
              {onExposure ? (
                <Button size="small" type="link" onClick={onExposure}>
                  {msg('查看暴露面')}
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}
