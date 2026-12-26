import { Alert, Button, Descriptions, Segmented, Select, Space, Table, Tag, Typography } from 'antd'
import { RefreshCw } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { StatusBadge } from '@/shell/components/feedback.tsx'
import { Panel, Section } from '@/shell/components/primitives.tsx'
import type { ApiClient, AnalysisQuery } from './domain/api'
import { formatPorts, formatWorkload } from './domain/format'
import { buildGraphOption, graphStats, nodeId } from './domain/graph-option'
import { classifyFailure } from './domain/reasons'
import type { Coverage, GraphEdge, GraphNode, WorkloadPair } from './domain/types'
import { EChart } from '@/shell/components/EChart.tsx'
import { StateBlock } from './components/StateBlock'

interface EChartClick {
  dataType?: string
  data?: Record<string, unknown>
}

const ALL_NAMESPACES = '__all__'

export function GraphView({
  api,
  cluster,
  namespace,
  onCoverage,
  readOnly,
}: {
  api: ApiClient
  cluster: string
  namespace?: string
  onCoverage?: (coverage: Coverage) => void
  readOnly: boolean
}) {
  const fixedNamespace = namespace?.trim() ?? ''
  const [namespaceFilter, setNamespaceFilter] = useState(fixedNamespace)
  const [selectedNode, setSelectedNode] = useState<GraphNode | null>(null)
  const [selectedEdge, setSelectedEdge] = useState<GraphEdge | null>(null)
  const effectiveNamespace = fixedNamespace || namespaceFilter

  const namespaces = useQuery({
    queryKey: ['netmgmt', 'namespaces', cluster],
    queryFn: ({ signal }) => api.listNamespaces(cluster, signal),
    enabled: !readOnly,
  })
  const query: AnalysisQuery = effectiveNamespace ? { scope: 'namespace', namespace: effectiveNamespace } : { scope: 'cluster' }
  const graph = useQuery({
    queryKey: ['netmgmt', 'graph', cluster, query.scope, query.namespace],
    queryFn: ({ signal }) => api.graph(cluster, query, signal),
  })

  useEffect(() => {
    if (graph.data) onCoverage?.(graph.data.coverage)
  }, [graph.data, onCoverage])

  const option = useMemo(() => (graph.data ? buildGraphOption(graph.data) : null), [graph.data])
  const stats = graph.data ? graphStats(graph.data) : null
  const denied = graph.data?.denied ?? []
  const error = graph.error ? classifyFailure(graph.error) : null

  const namespaceOptions = useMemo(() => {
    const names = (namespaces.data ?? []).map((item) => item.name)
    if (fixedNamespace && !names.includes(fixedNamespace)) names.push(fixedNamespace)
    return [
      { label: '全部命名空间', value: ALL_NAMESPACES },
      ...names.sort((left, right) => left.localeCompare(right)).map((name) => ({ label: name, value: name })),
    ]
  }, [fixedNamespace, namespaces.data])

  return (
    <section className="grid grid-cols-1 gap-3" data-testid="graph-view">
      <div className="flex flex-wrap items-center gap-2">
        {!readOnly ? (
          <Segmented
            value={effectiveNamespace ? 'namespace' : 'cluster'}
            options={[
              { label: '集群（完整）', value: 'cluster' },
              { label: '命名空间', value: 'namespace', disabled: !effectiveNamespace },
            ]}
            onChange={(value) => {
              if (value === 'cluster') setNamespaceFilter('')
            }}
          />
        ) : (
          <StatusBadge tone="info">命名空间级分析 · 只读</StatusBadge>
        )}
        {!readOnly ? (
          <Select
            allowClear
            showSearch
            size="small"
            className="w-52 max-w-full"
            placeholder="全部命名空间"
            value={effectiveNamespace || ALL_NAMESPACES}
            loading={namespaces.isLoading}
            options={namespaceOptions}
            onChange={(value) => {
              setNamespaceFilter(value === ALL_NAMESPACES ? '' : (value ?? ''))
              setSelectedNode(null)
              setSelectedEdge(null)
            }}
          />
        ) : (
          <StatusBadge>{fixedNamespace}</StatusBadge>
        )}
        <Typography.Text type="secondary">集群级分析是唯一可用于写入预览的作用域，可能较慢。</Typography.Text>
        <Button
          className="ml-auto"
          size="small"
          icon={<RefreshCw size={14} />}
          loading={graph.isFetching}
          onClick={() => void graph.refetch()}
        >
          刷新
        </Button>
      </div>

      {effectiveNamespace ? null : (
        <Alert type="info" showIcon message="当前展示集群级派生连通关系；图形仅代表策略配置推导，不代表真实流量。" />
      )}

      <StateBlock
        loading={graph.isLoading}
        error={error}
        empty={!graph.isLoading && !error && (graph.data?.nodes.length ?? 0) === 0}
        emptyText="当前作用域下没有可作为端点的工作负载"
        loadingText="正在派生连通关系"
        minHeight={390}
        onRetry={() => void graph.refetch()}
      >
        {stats ? (
          <div className="grid grid-cols-1 gap-3">
            <Space size={[6, 6]} wrap>
              <Tag>工作负载 {stats.nodeCount}</Tag>
              <Tag>允许边 {stats.edgeCount}</Tag>
              <Tag>命名空间 {stats.namespaceCount}</Tag>
              {stats.deniedCount > 0 ? <StatusBadge tone="warning">已选择但拒绝 {stats.deniedCount}</StatusBadge> : null}
              <StatusBadge tone="warning">派生结果，未观测真实流量</StatusBadge>
            </Space>
            {option ? (
              <Panel>
                <EChart
                  option={option}
                  ariaLabel="派生连通图"
                  height={420}
                  onClick={(raw) => {
                    const params = raw as EChartClick
                    const data = params.data ?? {}
                    if (params.dataType === 'edge') {
                      setSelectedEdge({
                        src: data.src as GraphEdge['src'],
                        dst: data.dst as GraphEdge['dst'],
                        ports: (data.ports as GraphEdge['ports']) ?? [],
                        derived: true,
                        published: typeof data.published === 'string' ? data.published : undefined,
                      })
                      setSelectedNode(null)
                      return
                    }
                    const workload = data.workload as GraphNode['workload'] | undefined
                    if (!workload) return
                    setSelectedNode({
                      workload,
                      namespace: workload.namespace,
                      kind: workload.kind,
                      replicas: Number(data.replicas ?? 0),
                      hostNetwork: data.hostNetwork === true ? true : undefined,
                    })
                    setSelectedEdge(null)
                  }}
                />
              </Panel>
            ) : null}
            {selectedNode ? (
              <Descriptions
                title={`节点详情 · ${nodeId(selectedNode.workload)}`}
                size="small"
                bordered
                column={{ xs: 1, md: 3 }}
                items={[
                  { key: 'workload', label: '工作负载', children: formatWorkload(selectedNode.workload) },
                  { key: 'kind', label: '类型', children: selectedNode.kind },
                  { key: 'replicas', label: '副本', children: selectedNode.replicas },
                  {
                    key: 'hostNetwork',
                    label: 'hostNetwork',
                    children: selectedNode.hostNetwork ? <StatusBadge tone="danger">是</StatusBadge> : '否',
                  },
                ]}
              />
            ) : null}
            {selectedEdge ? (
              <Descriptions
                title="边详情"
                size="small"
                bordered
                column={{ xs: 1, md: 2 }}
                items={[
                  { key: 'src', label: '来源', children: formatWorkload(selectedEdge.src) },
                  { key: 'dst', label: '目标', children: formatWorkload(selectedEdge.dst) },
                  { key: 'ports', label: '允许端口', children: formatPorts(selectedEdge.ports) },
                  { key: 'published', label: '发布路径', children: selectedEdge.published || '—' },
                ]}
              />
            ) : null}
            {denied.length ? (
              <Section title="已选择但被拒绝的连通对">
                <Table<WorkloadPair>
                  rowKey={(row) => `${formatWorkload(row.src)}-${formatWorkload(row.dst)}`}
                  size="small"
                  pagination={false}
                  dataSource={denied}
                  columns={[
                    { title: '来源', key: 'src', render: (_value, row) => formatWorkload(row.src) },
                    { title: '目标', key: 'dst', render: (_value, row) => formatWorkload(row.dst) },
                  ]}
                />
              </Section>
            ) : null}
          </div>
        ) : null}
      </StateBlock>
    </section>
  )
}
