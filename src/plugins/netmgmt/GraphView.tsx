import { Alert, Button, Input, Select, Table, Tag, Typography } from 'antd'
import { RefreshCw, Search } from 'lucide-react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { StatusBadge } from '@/shell/components/feedback.tsx'
import { Panel, Section } from '@/shell/components/primitives.tsx'
import { EChart } from '@/shell/components/EChart.tsx'
import { useCompactLayout } from '@/shell/use-media-query'
import type { ApiClient, AnalysisQuery } from './domain/api'
import { formatWorkload } from './domain/format'
import { buildGraphOption, graphStats } from './domain/graph-option'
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

const ALL_NAMESPACES = '__all__'

interface PathActions {
  onDiagnose: (seed: DiagnosisSeed) => void
  onPolicies?: (namespace: string) => void
}

export function GraphView({
  api,
  cluster,
  namespace,
  selectedNamespace,
  onNamespaceChange,
  onDiagnose,
  onPolicies,
}: PathActions & {
  api: ApiClient
  cluster: string
  namespace?: string
  selectedNamespace: string
  onNamespaceChange: (namespace: string) => void
}) {
  const effectiveNamespace = namespace?.trim() || selectedNamespace
  const queryClient = useQueryClient()

  const namespaces = useQuery({
    queryKey: ['netmgmt', 'namespaces', cluster],
    queryFn: ({ signal }) => api.listNamespaces(cluster, signal),
    enabled: !namespace,
  })
  const query: AnalysisQuery = effectiveNamespace ? { scope: 'namespace', namespace: effectiveNamespace } : { scope: 'cluster' }
  const graph = useQuery({
    queryKey: ['netmgmt', 'graph', cluster, query.scope, query.namespace],
    queryFn: ({ signal }) => api.graph(cluster, query, signal),
  })
  const error = graph.error ? classifyFailure(graph.error) : null
  const namespaceOptions = useMemo(() => {
    const names = (namespaces.data ?? []).map((item) => item.name)
    if (effectiveNamespace && !names.includes(effectiveNamespace)) names.push(effectiveNamespace)
    return [
      { label: '全部命名空间', value: ALL_NAMESPACES },
      ...names.sort((left, right) => left.localeCompare(right)).map((name) => ({ label: name, value: name })),
    ]
  }, [effectiveNamespace, namespaces.data])

  return (
    <section className="grid grid-cols-1 gap-3" data-testid="graph-view">
      <div className="flex flex-wrap items-center gap-2">
        {!namespace ? (
          <Select
            allowClear
            showSearch
            size="small"
            aria-label="拓扑命名空间"
            className="w-52 max-w-full"
            placeholder="全部命名空间"
            value={effectiveNamespace || ALL_NAMESPACES}
            loading={namespaces.isLoading}
            options={namespaceOptions}
            onChange={(value) => onNamespaceChange(value === ALL_NAMESPACES ? '' : (value ?? ''))}
          />
        ) : null}
        <Typography.Text type="secondary">
          <span className="block">
            管理对象 · {cluster} / {namespace || '全部命名空间'}
          </span>
          <span className="block">
            当前图范围 · {effectiveNamespace || '整个集群'} ·{' '}
            {effectiveNamespace ? '仅展示当前命名空间内的路径。' : '当前展示集群级派生连通关系。'}
          </span>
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
          刷新
        </Button>
      </div>
      {namespaces.isError ? (
        <Alert
          type="warning"
          title="无法读取命名空间列表"
          action={
            <Button size="small" onClick={() => void namespaces.refetch()}>
              重试
            </Button>
          }
          showIcon
        />
      ) : null}
      {graph.data && error ? <Alert type="warning" title="刷新失败，保留上次的分析结果" description={error.message} showIcon /> : null}
      {graph.data ? <CoverageBanner coverage={graph.data.coverage} /> : null}
      <StateBlock
        loading={graph.isLoading}
        error={graph.data ? null : error}
        empty={!!graph.data && graph.data.nodes.length === 0}
        emptyText="当前作用域下没有可作为端点的工作负载"
        loadingText="正在派生连通关系"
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
  // The force layout becomes unreadable before the table does. Never sample or drop rows.
  const dense = visible.nodes.length > 120 || paths.length > 500
  const option = useMemo(() => (dense || !visible.nodes.length ? null : buildGraphOption(visible)), [visible, dense])
  const filters = [
    { key: 'all', label: '全部路径', count: stats.edgeCount + stats.deniedCount },
    { key: 'allowed', label: '允许', count: stats.edgeCount - stats.publishedCount },
    { key: 'denied', label: '拒绝', count: stats.deniedCount },
    { key: 'published', label: '发布路径', count: stats.publishedCount },
  ] as const

  const focusNode = (id: string) => {
    setFocus(id)
    setSelection('')
  }
  const endpoint = (ref: WorkloadRef) => (
    <button
      type="button"
      className="cursor-pointer border-0 bg-transparent p-0 break-all text-left text-info hover:underline"
      onClick={() => focusNode(nodeId(ref))}
      title="聚焦工作负载"
    >
      {formatWorkload(ref)}
    </button>
  )
  const source = (path: NetworkPath) => (pathKind(path) === 'published' ? pathSource(path) : endpoint(path.src))
  const pathAction = (path: NetworkPath) => {
    const seed = pathDiagnosis(path)
    return seed ? (
      <Button type="link" size="small" onClick={() => onDiagnose(seed)}>
        诊断路径
      </Button>
    ) : (
      <Button type="link" size="small" onClick={() => focusNode(nodeId(path.dst))}>
        聚焦目标
      </Button>
    )
  }
  return (
    <div className="grid grid-cols-1 gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Tag>工作负载 {stats.nodeCount}</Tag>
        <Tag>命名空间 {stats.namespaceCount}</Tag>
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
        <Input
          className="ml-auto w-64 max-w-full"
          size="small"
          allowClear
          aria-label="筛选连通路径"
          prefix={<Search size={14} />}
          placeholder="来源、目标或端口，空格分隔"
          value={keyword}
          onChange={(event) => {
            setKeyword(event.target.value)
            setSelection('')
          }}
        />
      </div>
      {node ? (
        <div className="flex flex-wrap items-center gap-2">
          <Tag closable onClose={() => focusNode('')}>
            聚焦 {formatWorkload(node.workload)}
          </Tag>
          <Typography.Text type="secondary">副本 {node.replicas}</Typography.Text>
          {node.hostNetwork ? <StatusBadge tone="warning">宿主机网络 · 无法推导连通性</StatusBadge> : null}
          <Button size="small" onClick={() => onDiagnose({ from: node.workload })}>
            作为来源
          </Button>
          <Button size="small" onClick={() => onDiagnose({ to: node.workload })}>
            作为目标
          </Button>
          {onPolicies ? (
            <Button size="small" onClick={() => onPolicies(node.namespace)}>
              查看空间策略
            </Button>
          ) : null}
        </div>
      ) : null}
      {dense ? <Alert showIcon type="info" title="路径较多，已完整保留在下方列表。选择命名空间或搜索工作负载以显示拓扑。" /> : null}
      {option ? (
        <Panel>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 pt-2 text-xs text-ink-weak">
            <span>实线表示允许，虚线表示拒绝</span>
            {stats.publishedCount ? <span>菱形表示推导的发布入口</span> : null}
            <span>点节点聚焦，点连线查看路径</span>
          </div>
          <EChart
            option={option}
            ariaLabel="派生连通图"
            height={visible.nodes.length > 12 ? 420 : 300}
            onClick={(raw) => {
              const { dataType, data } = raw as { dataType?: string; data?: { id?: string; virtual?: boolean } }
              if (!data?.id) return
              if (dataType === 'edge') setSelection(data.id)
              else if (data.virtual) {
                setKind('published')
                focusNode('')
              } else focusNode(data.id === activeFocus ? '' : data.id)
            }}
          />
        </Panel>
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
        title={'连通路径 · ' + paths.length}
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
              清除筛选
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
          locale={{ emptyText: '当前条件下没有匹配的路径' }}
          columns={
            compact
              ? [
                  {
                    key: 'path',
                    title: '来源 → 目标',
                    render: (_, path) => (
                      <div className="grid grid-cols-1 gap-1 break-all">
                        <div>
                          {source(path)} → {endpoint(path.dst)}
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
                  { title: '状态', key: 'status', width: 98, render: (_, path) => <PathBadge path={path} /> },
                  { title: '来源', key: 'src', render: (_, path) => source(path) },
                  { title: '目标', key: 'dst', render: (_, path) => endpoint(path.dst) },
                  { title: '允许端口', key: 'ports', width: 172, render: (_, path) => pathPorts(path) },
                  { title: '操作', key: 'actions', fixed: 'right', width: 100, render: (_, path) => pathAction(path) },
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
