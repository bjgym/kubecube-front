import { Alert, Button, Input, Segmented, Select, Table, Typography } from 'antd'
import { Plus, RefreshCw, Search } from 'lucide-react'
import { useQueries, useQuery } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'
import { StatusBadge } from '@/shell/components/feedback.tsx'
import { useCompactLayout } from '@/shell/use-media-query'
import type { ApiClient } from './domain/api'
import { policyDirections, policyListQueue } from './domain/policy-reader'
import { classifyFailure } from './domain/reasons'
import type { PolicyListItem, PolicyRef, RuleSummary } from './domain/types'
import type { EditorLaunch } from './EditorView'
import { StateBlock } from './components/StateBlock'

const ALL_NAMESPACES = '__all__'

function Direction({ enabled, count }: { enabled: boolean; count: number }) {
  if (!enabled) return <span className="text-ink-sub">未设置</span>
  return count ? <span>允许规则 {count} 条</span> : <StatusBadge tone="warning">无允许规则</StatusBadge>
}

export function PolicyDirections({ summary }: { summary: RuleSummary }) {
  const { ingress, egress } = policyDirections(summary.policyTypes, summary.egressRuleCount)
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1">
      <span>
        入站 <Direction enabled={ingress} count={summary.ingressRuleCount} />
      </span>
      <span>
        出站 <Direction enabled={egress} count={summary.egressRuleCount} />
      </span>
    </div>
  )
}

export function PoliciesView({
  api,
  cluster,
  namespace,
  selectedNamespace,
  onNamespaceChange,
  readOnly,
  onOpenEditor,
  onInspect,
}: {
  api: ApiClient
  cluster: string
  namespace?: string
  selectedNamespace: string
  onNamespaceChange: (ns: string) => void
  readOnly: boolean
  onOpenEditor?: (launch: EditorLaunch) => void
  onInspect: (ref: PolicyRef) => void
}) {
  const [enqueue] = useState(policyListQueue)
  const fixedNamespace = namespace?.trim() || ''
  const effectiveNamespace = fixedNamespace || selectedNamespace
  const editable = !readOnly && !fixedNamespace && Boolean(onOpenEditor)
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
  const changeNamespace = (name: string) => onNamespaceChange(name === ALL_NAMESPACES ? '' : name)
  return (
    <section className="grid min-w-0 grid-cols-1 gap-3" data-testid="policies-view">
      <PolicyInventory
        items={allRows}
        onInspect={onInspect}
        onOpenEditor={editable ? onOpenEditor : undefined}
        namespace={effectiveNamespace}
        loading={loading}
        partial={partial}
        toolbarStart={
          fixedNamespace ? (
            <StatusBadge tone="info">{fixedNamespace} · 只读</StatusBadge>
          ) : namespaces.isError && !names.length ? (
            <Input.Search
              key={effectiveNamespace}
              aria-label="命名空间"
              className="w-56 max-w-full"
              defaultValue={effectiveNamespace}
              placeholder="输入命名空间"
              enterButton="查询"
              onSearch={(value) => changeNamespace(value.trim())}
            />
          ) : (
            <Select
              aria-label="命名空间"
              showSearch
              className="w-52 max-w-full"
              value={effectiveNamespace || ALL_NAMESPACES}
              loading={namespaces.isLoading}
              options={[{ value: ALL_NAMESPACES, label: '全部命名空间' }, ...names.map((name) => ({ value: name, label: name }))]}
              onChange={changeNamespace}
            />
          )
        }
        toolbarEnd={
          <>
            <Button
              icon={<RefreshCw size={14} />}
              loading={fetching || namespaces.isFetching}
              onClick={() => {
                if (!fixedNamespace) void namespaces.refetch()
                for (const result of results) void result.refetch()
              }}
            >
              刷新
            </Button>
            {editable ? (
              <Button
                type="primary"
                icon={<Plus size={14} />}
                disabled={!effectiveNamespace}
                onClick={() => onOpenEditor?.({ mode: 'create', namespace: effectiveNamespace })}
              >
                新建策略
              </Button>
            ) : null}
          </>
        }
        warnings={
          <>
            {!fixedNamespace && namespaces.error ? (
              <Alert
                type="warning"
                showIcon
                title="无法刷新命名空间"
                description={classifyFailure(namespaces.error).message}
                action={
                  <Button size="small" onClick={() => void namespaces.refetch()}>
                    重试
                  </Button>
                }
              />
            ) : null}
            {failures.length ? (
              <Alert
                type="warning"
                showIcon
                title={`${failures.length} 个命名空间读取失败，列表可能不完整`}
                description={
                  <div className="max-h-32 overflow-auto break-all">
                    {failures.map(({ name, reason, result }) => (
                      <div key={name}>
                        {name} · {reason.title}
                        {result.data ? '（显示上次结果）' : ''}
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
                    重试失败项
                  </Button>
                }
              />
            ) : null}
          </>
        }
      />
    </section>
  )
}

export function PolicyInventory({
  items: allRows,
  namespace: effectiveNamespace,
  loading = false,
  partial,
  toolbarStart,
  toolbarEnd,
  warnings,
  onInspect,
  onOpenEditor,
}: {
  items: PolicyListItem[]
  namespace?: string
  loading?: boolean
  partial?: boolean
  toolbarStart?: ReactNode
  toolbarEnd?: ReactNode
  warnings?: ReactNode
  onOpenEditor?: (launch: EditorLaunch) => void
  onInspect: (ref: PolicyRef) => void
}) {
  const editable = Boolean(onOpenEditor)
  const compact = useCompactLayout(790)
  const [search, setSearch] = useState('')
  const [direction, setDirection] = useState<'all' | 'ingress' | 'egress'>('all')
  const keyword = search.trim().toLowerCase()
  const rows = allRows.filter(({ namespace, name, ruleSummary: s }) => {
    if (direction !== 'all' && !policyDirections(s.policyTypes, s.egressRuleCount)[direction]) return false
    return !keyword || [namespace, name, s.podSelector || '本命名空间全部 Pod'].some((value) => value.toLowerCase().includes(keyword))
  })

  const actions = (row: PolicyListItem) => (
    <div className="flex flex-wrap gap-1">
      <Button size="small" type="link" onClick={() => onInspect({ namespace: row.namespace, name: row.name })}>
        查看规则
      </Button>
      {editable ? (
        <>
          <Button
            type="link"
            size="small"
            onClick={() => onOpenEditor?.({ mode: 'update', namespace: row.namespace, name: row.name, listItem: row })}
          >
            编辑并预览
          </Button>
          <Button
            type="link"
            size="small"
            danger
            onClick={() => onOpenEditor?.({ mode: 'delete', namespace: row.namespace, name: row.name, listItem: row })}
          >
            删除并预览
          </Button>
        </>
      ) : null}
    </div>
  )
  const target = ({ podSelector }: RuleSummary) =>
    podSelector === '<invalid selector>' ? '选择条件无法解析' : podSelector || '本命名空间全部 Pod'
  const identity = (row: PolicyListItem) => (
    <div className="grid min-w-0 grid-cols-1 gap-1 break-all">
      <button
        type="button"
        className="w-fit cursor-pointer border-0 bg-transparent p-0 text-left font-medium text-info hover:underline"
        onClick={() => onInspect({ namespace: row.namespace, name: row.name })}
      >
        {row.name}
      </button>
      {!effectiveNamespace ? <span className="text-xs text-ink-sub">{row.namespace}</span> : null}
      {compact ? (
        <>
          <div className="text-ink-weak">作用范围 · {target(row.ruleSummary)}</div>
          <PolicyDirections summary={row.ruleSummary} />
          {actions(row)}
        </>
      ) : null}
    </div>
  )

  return (
    <section className="grid min-w-0 grid-cols-1 gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {toolbarStart}
        <Input
          allowClear
          className={compact ? 'w-full' : 'min-w-44 flex-1'}
          aria-label="搜索策略"
          prefix={<Search size={14} />}
          value={search}
          placeholder="策略名、命名空间或标签"
          onChange={(event) => setSearch(event.target.value)}
        />

        {toolbarEnd}
      </div>
      {warnings}
      <div className="flex flex-wrap items-center gap-2">
        <Segmented
          size="small"
          value={direction}
          onChange={setDirection}
          options={[
            { value: 'all', label: '全部方向' },
            { value: 'ingress', label: '含入站' },
            { value: 'egress', label: '含出站' },
          ]}
        />
        <Typography.Text type="secondary" className="ml-auto">
          {loading || partial ? '已列出' : '共'} {rows.length} 条
        </Typography.Text>
      </div>
      <StateBlock
        loading={loading && !rows.length}
        loadingText="正在读取网络策略"
        minHeight={160}
        empty={!rows.length}
        emptyText={
          allRows.length ? '没有匹配的策略，请调整搜索词或方向' : partial ? '读取尚未完成，请重试失败项' : '当前范围内没有网络策略'
        }
      >
        <Table<PolicyListItem>
          rowKey={(row) => `${row.namespace}/${row.name}`}
          size="small"
          tableLayout="fixed"
          pagination={{ pageSize: 20, hideOnSinglePage: true, showSizeChanger: false, simple: compact }}
          dataSource={rows}
          columns={[
            { title: effectiveNamespace ? '策略名称' : '策略名称 / 命名空间', key: 'name', render: (_, row) => identity(row) },
            {
              title: '作用范围',
              key: 'target',
              hidden: compact,
              render: (_, row) => <span className="break-all">{target(row.ruleSummary)}</span>,
            },
            {
              title: '方向与规则',
              key: 'directions',
              hidden: compact,
              width: 178,
              render: (_, row) => <PolicyDirections summary={row.ruleSummary} />,
            },
            { title: '操作', key: 'actions', hidden: compact, width: editable ? 280 : 100, render: (_, row) => actions(row) },
          ]}
        />
      </StateBlock>
    </section>
  )
}
