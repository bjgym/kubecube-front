import { useMessage } from '@/shell/i18n/messages'
import { Alert, Button, Descriptions, Grid, Table, Tag, Typography } from 'antd'
import { RefreshCw } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useMemo } from 'react'
import { StatusBadge } from '@/shell/components/feedback.tsx'
import { Section } from '@/shell/components/primitives.tsx'
import type { ApiClient } from './domain/api'
import { apiStateLabel, apiStateBlocksWrite, profileStateLabel } from './domain/coverage'
import { CoverageBanner } from './components/CoverageBanner'
import { classifyFailure } from './domain/reasons'
import type { CalicoList, Coverage } from './domain/types'
import { StateBlock } from './components/StateBlock'

export function CalicoView({ api, cluster, onCoverage }: { api: ApiClient; cluster: string; onCoverage?: (coverage: Coverage) => void }) {
  const msg = useMessage()

  const screens = Grid.useBreakpoint()
  const compact = !screens.md
  const graph = useQuery({
    queryKey: ['netmgmt', 'graph', cluster, 'cluster', undefined],
    queryFn: ({ signal }) => api.graph(cluster, { scope: 'cluster' }, signal),
  })
  const capabilities = useQuery({
    queryKey: ['netmgmt', 'capabilities', cluster],
    queryFn: ({ signal }) => api.capabilities(cluster, undefined, signal),
  })
  const globalPolicies = useQuery({
    queryKey: ['netmgmt', 'calico', cluster, 'globalnetworkpolicies'],
    queryFn: ({ signal }) => api.listCalico(cluster, 'globalnetworkpolicies', signal),
  })
  const clusterPolicies = useQuery({
    queryKey: ['netmgmt', 'calico', cluster, 'clusternetworkpolicies'],
    queryFn: ({ signal }) => api.listCalico(cluster, 'clusternetworkpolicies', signal),
  })

  useEffect(() => {
    if (graph.data) onCoverage?.(graph.data.coverage)
  }, [graph.data, onCoverage])

  const coverage = graph.data?.coverage
  const detected = useMemo(() => {
    const names = new Set(coverage?.unsupportedPolicyKinds ?? [])
    for (const state of coverage?.apiStates ?? []) {
      if (state.state === 'present') names.add(state.resource)
    }
    return [...names].sort((left, right) => left.localeCompare(right))
  }, [coverage])
  const incomplete =
    !coverage ||
    graph.isError ||
    !coverage.apiStates.length ||
    coverage.apiStates.some((s) => apiStateBlocksWrite(s.state)) ||
    [globalPolicies, clusterPolicies].some((query) => query.isError || !query.data || query.data.resourceState === 'unknown')
  const anyCalico = Boolean(
    (globalPolicies.data?.resourceState === 'present' && globalPolicies.data.total > 0) ||
    (clusterPolicies.data?.resourceState === 'present' && clusterPolicies.data.total > 0),
  )

  return (
    <section className="grid min-w-0 grid-cols-1 gap-4 [overflow-wrap:anywhere]" data-testid="calico-view">
      <div className="flex flex-wrap items-center gap-2">
        <Typography.Text strong>{msg('非标准 CNI / 策略检测')}</Typography.Text>
        <StatusBadge tone={detected.length || anyCalico || incomplete ? 'warning' : 'success'}>
          {detected.length
            ? msg('检测到 {{0}} 类', detected.length)
            : anyCalico
              ? msg('检测到 Calico 策略')
              : incomplete
                ? msg('检测尚不完整')
                : msg('未检测到其他策略')}
        </StatusBadge>
        <Button
          className="ml-auto"
          size="small"
          icon={<RefreshCw size={14} />}
          loading={graph.isFetching || capabilities.isFetching || globalPolicies.isFetching || clusterPolicies.isFetching}
          onClick={() => {
            void graph.refetch()
            void capabilities.refetch()
            void globalPolicies.refetch()
            void clusterPolicies.refetch()
          }}
        >
          {msg('刷新')}
        </Button>
      </div>

      {graph.error ? (
        <Alert type="warning" showIcon title={msg('无法更新集群检测结果')} description={classifyFailure(graph.error).message} />
      ) : null}
      {coverage ? <CoverageBanner coverage={coverage} capabilities={capabilities.data} /> : null}
      {anyCalico ? <Alert type="warning" showIcon title={msg('检测到 Calico 集群级策略，当前分析无法涵盖这些规则。')} /> : null}

      <Descriptions
        bordered
        size="small"
        layout={screens.sm ? 'horizontal' : 'vertical'}
        column={{ xs: 1, md: 2 }}
        items={[
          {
            key: 'profile',
            label: msg('策略配置档'),
            children: coverage ? `${coverage.policyProfile.name}（${profileStateLabel(coverage.policyProfile.state)}）` : msg('尚未确认'),
          },
          {
            key: 'admission',
            label: msg('写入准入'),
            children: msg('在具体策略的变更预览中检查'),
          },
          {
            key: 'unsupported',
            label: msg('未建模策略类型'),
            children: detected.length ? detected.join(msg('、')) : incomplete || anyCalico ? msg('尚未确认') : msg('无'),
          },
          {
            key: 'hostNetwork',
            label: msg('hostNetwork 端点'),
            children:
              coverage?.endpointModel.hostNetwork === 'present'
                ? msg('存在')
                : coverage?.endpointModel.hostNetwork === 'none'
                  ? msg('无')
                  : msg('未知'),
          },
        ]}
      />

      {capabilities.data ? (
        <Section title={msg('API 检测状态')}>
          <Table
            rowKey="resource"
            size="small"
            pagination={false}
            tableLayout={compact ? 'fixed' : undefined}
            dataSource={capabilities.data.apiStates}
            columns={
              compact
                ? [
                    {
                      key: 'resource',
                      title: msg('资源与状态'),
                      render: (_, item) => (
                        <div className="grid grid-cols-1 justify-items-start gap-1 [overflow-wrap:anywhere]">
                          <strong>{item.resource}</strong>
                          <Tag>{apiStateLabel(item.state)}</Tag>
                          {item.detail && <span className="text-xs text-ink-weak">{item.detail}</span>}
                        </div>
                      ),
                    },
                  ]
                : [
                    { title: msg('资源'), dataIndex: 'resource' },
                    {
                      title: msg('状态'),
                      dataIndex: 'state',
                      width: 130,
                      render: (state: Coverage['apiStates'][number]['state']) => <Tag>{apiStateLabel(state)}</Tag>,
                    },
                    { title: msg('说明'), dataIndex: 'detail' },
                  ]
            }
          />
        </Section>
      ) : capabilities.error ? (
        <Alert type="warning" showIcon message={classifyFailure(capabilities.error).message} />
      ) : null}

      <PolicyList
        title="GlobalNetworkPolicy"
        list={globalPolicies.data}
        loading={globalPolicies.isLoading}
        error={globalPolicies.error}
        onRetry={() => void globalPolicies.refetch()}
      />
      <PolicyList
        title="ClusterNetworkPolicy（Calico 3.32+）"
        list={clusterPolicies.data}
        loading={clusterPolicies.isLoading}
        error={clusterPolicies.error}
        onRetry={() => void clusterPolicies.refetch()}
      />
    </section>
  )
}

function PolicyList({
  title,
  list,
  loading,
  error,
  onRetry,
}: {
  title: string
  list?: CalicoList
  loading: boolean
  error: Error | null
  onRetry: () => void
}) {
  const msg = useMessage()

  const stateLabel =
    list?.resourceState === 'present' ? msg('资源存在') : list?.resourceState === 'absent' ? msg('CRD 未安装') : msg('状态未知')
  return (
    <Section
      title={title}
      extra={<StatusBadge tone={list?.resourceState === 'unknown' ? 'warning' : 'info'}>{stateLabel}</StatusBadge>}
      className="grid grid-cols-1 gap-2"
    >
      <StateBlock
        loading={loading}
        error={error ? classifyFailure(error) : null}
        empty={!loading && !error && list?.resourceState !== 'unknown' && (list?.items.length ?? 0) === 0}
        emptyText={list?.resourceState === 'absent' ? msg('CRD 未安装，按不存在处理') : msg('已安装但没有策略对象')}
        minHeight={140}
        onRetry={onRetry}
      >
        {list?.resourceState === 'unknown' ? (
          <Alert type="warning" showIcon message={msg('无法确认该策略 API 状态，不能将其当成“不存在”。')} />
        ) : (
          <Table
            rowKey="name"
            size="small"
            pagination={false}
            dataSource={list?.items ?? []}
            tableLayout="fixed"
            columns={[
              { title: msg('名称'), dataIndex: 'name' },
              {
                title: msg('规则数'),
                dataIndex: 'ruleCount',
                width: 80,
                render: (value: number | undefined) => (typeof value === 'number' ? <Tag>{value}</Tag> : '—'),
              },
            ]}
          />
        )}
      </StateBlock>
    </Section>
  )
}
