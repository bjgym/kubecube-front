import { Alert, Button, Segmented, Select, Space, Table, Tag, Typography } from 'antd'
import { useCompactLayout } from '@/shell/use-media-query'
import { RefreshCw, ShieldAlert } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { StatusBadge, toneTagColor } from '@/shell/components/feedback.tsx'
import { Section } from '@/shell/components/primitives.tsx'
import type { ApiClient, AnalysisQuery } from './domain/api'
import { formatExposureEntry, formatWorkload } from './domain/format'
import { classifyFailure } from './domain/reasons'
import type { Coverage, ExposureEntry, WorkloadExposure } from './domain/types'
import { StateBlock } from './components/StateBlock'

type ExposureFilter = 'all' | 'unprotected' | 'hostNetwork'

export function ExposureView({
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
  const [filter, setFilter] = useState<ExposureFilter>('all')
  const compact = useCompactLayout(360)
  const query: AnalysisQuery = namespace ? { scope: 'namespace', namespace } : { scope: 'cluster' }
  const exposure = useQuery({
    queryKey: ['netmgmt', 'exposure', cluster, query.scope, query.namespace],
    queryFn: ({ signal }) => api.exposure(cluster, query, signal),
  })

  useEffect(() => {
    if (exposure.data) onCoverage?.(exposure.data.coverage)
  }, [exposure.data, onCoverage])

  const rows = exposure.data?.items ?? []
  const unknown = exposure.data?.unknown ?? []
  const unprotected = rows.filter((row) => !row.ingressProtected || !row.egressProtected)
  const hostNetwork = rows.filter((row) => row.hostNetwork)
  const filters = [
    { label: `全部 ${rows.length}`, value: 'all' },
    { label: `无保护 ${unprotected.length}`, value: 'unprotected' },
    { label: `hostNetwork ${hostNetwork.length}`, value: 'hostNetwork' },
  ]
  const visibleRows = filter === 'unprotected' ? unprotected : filter === 'hostNetwork' ? hostNetwork : rows
  const error = exposure.error ? classifyFailure(exposure.error) : null
  const highlights = rows.filter(
    (row) =>
      !row.ingressProtected ||
      !row.egressProtected ||
      row.hostNetwork ||
      row.ingressExposure.some((entry) => entry.entireCluster) ||
      row.egressExposure.some((entry) => entry.entireCluster),
  )

  return (
    <section className="grid grid-cols-1 gap-3" data-testid="exposure-view">
      <div className="flex flex-wrap items-center gap-2">
        {compact ? (
          <Select<ExposureFilter> aria-label="暴露面筛选" className="w-full" value={filter} options={filters} onChange={setFilter} />
        ) : (
          <Segmented value={filter} options={filters} onChange={(value) => setFilter(value as ExposureFilter)} />
        )}
        <StatusBadge tone="info">{readOnly ? '命名空间只读' : '集群暴露面分析'}</StatusBadge>
        <Button
          className="ml-auto"
          size="small"
          icon={<RefreshCw size={14} />}
          loading={exposure.isFetching}
          onClick={() => void exposure.refetch()}
        >
          刷新
        </Button>
      </div>

      {unknown.length ? (
        <Alert
          type="warning"
          showIcon
          message={`${unknown.length} 个工作负载的输入不完整，无法判断暴露状态`}
          description={
            <Space size={[6, 6]} wrap>
              {unknown.map((workload) => (
                <Tag key={`${workload.kind}/${workload.namespace}/${workload.name}`}>{formatWorkload(workload)}</Tag>
              ))}
            </Space>
          }
        />
      ) : null}
      {highlights.length ? (
        <Alert
          type="error"
          showIcon
          icon={<ShieldAlert size={16} />}
          message={`${highlights.length} 个工作负载存在无保护、hostNetwork 或整个集群暴露`}
          description={highlights.map((row) => formatWorkload(row.workload)).join('、')}
        />
      ) : null}

      <StateBlock
        loading={exposure.isLoading}
        error={error}
        empty={!exposure.isLoading && !error && visibleRows.length === 0 && unknown.length === 0}
        emptyText={filter === 'all' ? '当前作用域下没有可审计的工作负载' : '当前筛选条件下没有工作负载'}
        loadingText="正在审计暴露面"
        minHeight={300}
        onRetry={() => void exposure.refetch()}
      >
        <Section title="工作负载暴露面" extra={<Typography.Text type="secondary">共 {visibleRows.length} 个工作负载</Typography.Text>}>
          <Table<WorkloadExposure>
            rowKey={(row) => `${row.workload.kind}/${row.workload.namespace}/${row.workload.name}`}
            size="small"
            pagination={{ pageSize: 20, hideOnSinglePage: true }}
            dataSource={visibleRows}
            scroll={{ x: 900 }}
            columns={[
              {
                title: '工作负载',
                key: 'workload',
                minWidth: 220,
                render: (_value, row) => (
                  <Space size={[4, 4]} wrap>
                    <span>{formatWorkload(row.workload)}</span>
                    {row.hostNetwork ? <StatusBadge tone="danger">hostNetwork</StatusBadge> : null}
                  </Space>
                ),
              },
              {
                title: '入站保护',
                key: 'ingress',
                minWidth: 260,
                render: (_value, row) => <ExposureCell protected={row.ingressProtected} entries={row.ingressExposure} />,
              },
              {
                title: '出站保护',
                key: 'egress',
                minWidth: 260,
                render: (_value, row) => <ExposureCell protected={row.egressProtected} entries={row.egressExposure} />,
              },
            ]}
          />
        </Section>
      </StateBlock>
    </section>
  )
}

function ExposureCell({ protected: protectedDirection, entries }: { protected: boolean; entries: ExposureEntry[] }) {
  return (
    <Space size={[4, 4]} wrap>
      <StatusBadge tone={protectedDirection ? 'success' : 'warning'}>{protectedDirection ? '已有策略' : '无保护'}</StatusBadge>
      {entries.map((entry) => (
        <Tag key={formatExposureEntry(entry)} color={toneTagColor(entry.entireCluster ? 'danger' : 'warning')}>
          {formatExposureEntry(entry)}
        </Tag>
      ))}
      {entries.length === 0 ? <Typography.Text type="secondary">无暴露</Typography.Text> : null}
    </Space>
  )
}
