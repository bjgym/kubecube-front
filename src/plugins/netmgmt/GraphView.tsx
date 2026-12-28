import { useMessage } from '@/shell/i18n/messages'
import { Alert, Button, Input, Table, Tag, Typography } from 'antd'
import { RefreshCw, Search } from 'lucide-react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { StatusBadge } from '@/shell/components/feedback.tsx'
import { Section } from '@/shell/components/primitives.tsx'
import { useCompactLayout } from '@/shell/use-media-query'
import type { ApiClient, AnalysisQuery } from './domain/api'
import { formatWorkload } from './domain/format'
import { graphStats, namespaceColors } from './domain/graph-option'
import { Topology } from './components/Topology'
import {
  filterGraph,
  nodeId,
  pathDiagnosis,
  pathId,
  pathKind,
  pathLabels,
  pathPorts,
  pathSource,
  type NetworkPath,
  type PathKind,
} from './domain/paths'
import { classifyFailure } from './domain/reasons'
import type { DiagnosisSeed, GraphResponse, WorkloadRef } from './domain/types'
import { StateBlock } from './components/StateBlock'
import { CoverageBanner } from './components/CoverageBanner'

interface PathActions {
  onDiagnose: (seed: DiagnosisSeed) => void
  onPolicies?: (namespace: string) => void
}

export function GraphView({
  api,
  cluster,
  selectedNamespace,
  onDiagnose,
  onPolicies,
}: PathActions & {
  api: ApiClient
  cluster: string
  selectedNamespace: string
}) {
  const msg = useMessage()

  const effectiveNamespace = selectedNamespace
  const queryClient = useQueryClient()

  const query: AnalysisQuery = effectiveNamespace ? { scope: 'namespace', namespace: effectiveNamespace } : { scope: 'cluster' }
  const graph = useQuery({
    queryKey: ['netmgmt', 'graph', cluster, query.scope, query.namespace],
    queryFn: ({ signal }) => api.graph(cluster, query, signal),
  })
  const error = graph.error ? classifyFailure(graph.error) : null

  return (
    <section className="grid grid-cols-1 gap-3" data-testid="graph-view">
      <div className="flex flex-wrap items-center gap-2">
        <Typography.Text type="secondary">
          {msg('当前图范围 ·')} {effectiveNamespace || msg('整个集群')} ·{' '}
          {effectiveNamespace ? msg('仅展示当前命名空间内的路径。') : msg('当前展示集群级派生连通关系。')}
        </Typography.Text>
        <Button
          className="ml-auto"
          size="small"
          icon={<RefreshCw size={14} />}
          loading={graph.isFetching}
          onClick={() => {
            void graph.refetch()
            void queryClient.invalidateQueries({ queryKey: ['netmgmt', 'exposure', cluster, query.scope, query.namespace] })
          }}
        >
          {msg('刷新')}
        </Button>
      </div>
      {graph.data && error ? (
        <Alert type="warning" title={msg('刷新失败，保留上次的分析结果')} description={error.message} showIcon />
      ) : null}
      {graph.data ? <CoverageBanner coverage={graph.data.coverage} /> : null}
      <StateBlock
        loading={graph.isLoading}
        error={graph.data ? null : error}
        empty={!!graph.data && graph.data.nodes.length === 0}
        emptyText={msg('当前作用域下没有可作为端点的工作负载')}
        loadingText={msg('正在派生连通关系')}
        minHeight={260}
        onRetry={() => void graph.refetch()}
      >
        {graph.data ? (
          <GraphExplorer key={cluster + '/' + effectiveNamespace} graph={graph.data} onDiagnose={onDiagnose} onPolicies={onPolicies} />
        ) : null}
      </StateBlock>
    </section>
  )
}

function GraphExplorer({ graph, onDiagnose, onPolicies }: PathActions & { graph: GraphResponse }) {
  const msg = useMessage()

  const compact = useCompactLayout(780)
  const [kind, setKind] = useState<PathKind | 'all'>('all')
  const [keyword, setKeyword] = useState('')
  const [focus, setFocus] = useState('')
  const [selection, setSelection] = useState('')
  const stats = useMemo(() => graphStats(graph), [graph])
  const node = graph.nodes.find((item) => nodeId(item.workload) === focus)
  const activeFocus = node ? focus : ''
  const visible = useMemo(() => filterGraph(graph, kind, keyword, activeFocus), [graph, kind, keyword, activeFocus])
  const paths = useMemo(() => [...visible.edges, ...(visible.denied ?? [])], [visible])
  const current = selection ? paths.find((path) => pathId(path) === selection) : undefined
  const colors = useMemo(() => namespaceColors(graph), [graph])
  // Never sample or drop rows when the graph exceeds the rendering limit.
  const tooManyNodes = visible.nodes.length > 120
  const filters = [
    { key: 'all', label: msg('全部路径'), count: stats.edgeCount + stats.deniedCount },
    { key: 'allowed', label: msg('允许'), count: stats.edgeCount - stats.publishedCount },
    { key: 'denied', label: msg('拒绝'), count: stats.deniedCount },
    { key: 'published', label: msg('发布路径'), count: stats.publishedCount },
  ] as const

  const focusNode = (id: string) => {
    setFocus(id)
    setSelection('')
  }
  const endpoint = (ref: WorkloadRef) => (
    <button
      type="button"
      className="grid min-w-0 max-w-full cursor-pointer grid-cols-1 border-0 bg-transparent p-0 text-left text-info hover:underline"
      onClick={() => focusNode(nodeId(ref))}
      aria-label={formatWorkload(ref)}
      title={formatWorkload(ref)}
    >
      <span className="text-balance [overflow-wrap:anywhere]">{ref.name}</span>
      <span className="flex min-w-0 flex-wrap gap-x-1 text-xs text-ink-weak [overflow-wrap:anywhere]">
        <span>{ref.kind}</span>
        <span>·&nbsp;{ref.namespace}</span>
      </span>
    </button>
  )
  const source = (path: NetworkPath) => (pathKind(path) === 'published' ? pathSource(path) : endpoint(path.src))
  const pathAction = (path: NetworkPath) => {
    const seed = pathDiagnosis(path)
    return seed ? (
      <Button type="link" size="small" onClick={() => onDiagnose(seed)}>
        {msg('诊断路径')}
      </Button>
    ) : (
      <Button type="link" size="small" onClick={() => focusNode(nodeId(path.dst))}>
        {msg('聚焦目标')}
      </Button>
    )
  }
  return (
    <div className="grid grid-cols-1 gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-2">
          <Tag>
            {msg('工作负载')} {stats.nodeCount}
          </Tag>
          <Tag>
            {msg('命名空间')} {stats.namespaceCount}
          </Tag>
        </div>
        <div className={compact ? 'grid w-full grid-cols-2 gap-2' : 'flex flex-wrap gap-2'}>
          {filters.map((filter) => (
            <Button
              key={filter.key}
              size="small"
              aria-pressed={kind === filter.key}
              type={kind === filter.key ? 'primary' : 'default'}
              onClick={() => {
                setKind(filter.key)
                setSelection('')
              }}
            >
              {filter.label} {filter.count}
            </Button>
          ))}
        </div>
        <div className={compact ? 'w-full' : 'ml-auto w-64 max-w-full'}>
          <Input
            size="small"
            allowClear
            aria-label={msg('筛选连通路径')}
            prefix={<Search size={14} />}
            placeholder={compact ? msg('来源、目标或端口') : msg('来源、目标或端口，空格分隔')}
            value={keyword}
            onChange={(event) => {
              setKeyword(event.target.value)
              setSelection('')
            }}
          />
        </div>
      </div>
      {node ? (
        <div className="flex flex-wrap items-center gap-2">
          <Tag className="max-w-full !whitespace-normal [overflow-wrap:anywhere]" closable onClose={() => focusNode('')}>
            {msg('聚焦')} {formatWorkload(node.workload)}
          </Tag>
          <Typography.Text type="secondary">
            {msg('副本')} {node.replicas}
          </Typography.Text>
          {node.hostNetwork ? <StatusBadge tone="warning">{msg('宿主机网络 · 无法推导连通性')}</StatusBadge> : null}
          <Button size="small" onClick={() => onDiagnose({ from: node.workload })}>
            {msg('作为来源')}
          </Button>
          <Button size="small" onClick={() => onDiagnose({ to: node.workload })}>
            {msg('作为目标')}
          </Button>
          {onPolicies ? (
            <Button size="small" onClick={() => onPolicies(node.namespace)}>
              {msg('查看空间策略')}
            </Button>
          ) : null}
        </div>
      ) : null}
      {tooManyNodes ? (
        <Alert showIcon type="info" title={msg('节点较多，全部路径已保留在下方列表。选择命名空间或搜索工作负载以显示拓扑。')} />
      ) : null}
      {!tooManyNodes && visible.nodes.length ? (
        <Topology
          key={JSON.stringify([activeFocus, kind, keyword])}
          graph={visible}
          colors={colors}
          focus={activeFocus}
          onFocus={focusNode}
          onSelect={setSelection}
          onPublished={() => {
            setKind('published')
            focusNode('')
          }}
        />
      ) : null}
      {current ? (
        <div className="flex flex-wrap items-center gap-2 rounded-md bg-lane p-2">
          <PathBadge path={current} />
          <Typography.Text strong>
            {pathSource(current)} → {formatWorkload(current.dst)}
          </Typography.Text>
          <span>{pathPorts(current)}</span>
          {pathAction(current)}
        </div>
      ) : null}
      <Section
        title={msg('连通路径 ·') + ' ' + paths.length}
        extra={
          keyword || activeFocus || kind !== 'all' ? (
            <Button
              type="link"
              size="small"
              onClick={() => {
                focusNode('')
                setKeyword('')
                setKind('all')
              }}
            >
              {msg('清除筛选')}
            </Button>
          ) : null
        }
      >
        <Table<NetworkPath>
          size="small"
          rowKey={pathId}
          dataSource={paths}
          pagination={{ pageSize: 12, hideOnSinglePage: true, showSizeChanger: false, simple: compact }}
          scroll={compact ? undefined : { x: 760 }}
          locale={{ emptyText: msg('当前条件下没有匹配的路径') }}
          columns={
            compact
              ? [
                  {
                    key: 'path',
                    title: msg('来源 → 目标'),
                    render: (_, path) => (
                      <div className="grid grid-cols-1 gap-1 [overflow-wrap:anywhere]">
                        <div className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-2 gap-y-1">
                          <span className="text-xs text-ink-weak">{msg('来源')}</span>
                          {source(path)}
                          <span className="text-xs text-ink-weak">{msg('目标')}</span>
                          {endpoint(path.dst)}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <PathBadge path={path} />
                          {pathPorts(path)}
                          {pathAction(path)}
                        </div>
                      </div>
                    ),
                  },
                ]
              : [
                  { title: msg('状态'), key: 'status', width: 98, render: (_, path) => <PathBadge path={path} /> },
                  { title: msg('来源'), key: 'src', render: (_, path) => source(path) },
                  { title: msg('目标'), key: 'dst', render: (_, path) => endpoint(path.dst) },
                  { title: msg('允许端口'), key: 'ports', width: 172, render: (_, path) => pathPorts(path) },
                  { title: msg('操作'), key: 'actions', fixed: 'right', width: 100, render: (_, path) => pathAction(path) },
                ]
          }
        />
      </Section>
    </div>
  )
}

function PathBadge({ path }: { path: NetworkPath }) {
  const kind = pathKind(path)
  return <StatusBadge tone={kind === 'denied' ? 'danger' : kind === 'published' ? 'info' : 'success'}>{pathLabels[kind]}</StatusBadge>
}
