import type { Context } from '@deepseek-ai/cordis'
import { useQuery } from '@tanstack/react-query'
import { Alert, Button, Card, Col, Empty, Row, Segmented, Select, Space, Statistic, Typography } from 'antd'
import { RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { monitorApi } from '@/api/observability'
import { useScopeState } from '@/shell/scope-service'
import { PageHeader } from '@/shell/components/PageHeader'
import {
  buildChartDefinitions,
  buildMetricDefinitions,
  instantValue,
  queryStep,
  resultSeries,
  type PrometheusContext,
} from '@/domain/dashboard/prometheus'
import { chartOption, formatMetric } from '@/domain/dashboard/charts'
import type { ChartDefinition, ChartState, MetricDefinition } from '@/domain/dashboard/parser'
import { userFacingError } from '../shared'
import { EChart } from './EChart'

const RANGES = [
  { label: '15 分钟', value: 15 },
  { label: '1 小时', value: 60 },
  { label: '6 小时', value: 360 },
  { label: '24 小时', value: 1440 },
  { label: '7 天', value: 10080 },
]

const REFRESH = [
  { label: '关闭', value: 0 },
  { label: '30 秒', value: 30_000 },
  { label: '1 分钟', value: 60_000 },
  { label: '5 分钟', value: 300_000 },
]

interface DashboardData {
  metrics: Array<MetricDefinition & { value: number | null }>
  charts: Array<{ definition: ChartDefinition; state: ChartState }>
}

async function queryDashboard(context: PrometheusContext, rangeMinutes: number): Promise<DashboardData> {
  const charts = buildChartDefinitions(context)
  const metrics = buildMetricDefinitions(context, charts)
  const end = Date.now()
  const start = end - rangeMinutes * 60_000
  const [metricValues, chartValues] = await Promise.all([
    Promise.all(metrics.map((metric) => monitorApi.query({ query: metric.query, time: end / 1000 }))),
    Promise.all(
      charts.map(async (definition) => {
        const query = definition.queries[0]!
        const response = await monitorApi.queryRange({
          query: query.query,
          start: start / 1000,
          end: end / 1000,
          step: queryStep(end - start),
        })
        return { definition, state: { series: resultSeries(response, query), loading: false, error: '' } }
      }),
    ),
  ])
  return {
    metrics: metrics.map((metric, index) => ({ ...metric, value: instantValue(metricValues[index]) })),
    charts: chartValues,
  }
}

export function DashboardPage({ ctx }: { ctx: Context }) {
  const scope = useScopeState()
  const [rangeMinutes, setRangeMinutes] = useState(60)
  const [refreshMs, setRefreshMs] = useState(0)
  const context: PrometheusContext = {
    contextKind: 'namespace',
    cluster: scope.cluster,
    namespace: scope.namespace,
    workload: '',
    instance: '',
    node: '',
  }
  const query = useQuery({
    queryKey: ['monitoring-dashboard', scope.cluster, scope.namespace, rangeMinutes],
    queryFn: () => queryDashboard(context, rangeMinutes),
    enabled: Boolean(scope.cluster),
    refetchInterval: refreshMs || false,
  })

  return (
    <div>
      <PageHeader
        breadcrumbs={['资源控制台', '可观测性']}
        title="资源监控"
        description={`${scope.namespace || '当前空间'} · ${scope.cluster || '未选择集群'}，查看资源用量与趋势。`}
        actions={
          <Button icon={<RefreshCw size={14} />} loading={query.isFetching} disabled={!scope.cluster} onClick={() => void query.refetch()}>
            立即刷新
          </Button>
        }
      />
      <section className="console-panel console-panel-body mb-4">
        <Space wrap>
          <Typography.Text type="secondary">时间范围</Typography.Text>
          <Segmented value={rangeMinutes} options={RANGES} onChange={(value) => setRangeMinutes(Number(value))} />
          <Typography.Text type="secondary">自动刷新</Typography.Text>
          <Select className="w-[130px]" value={refreshMs} options={REFRESH} onChange={setRefreshMs} />
        </Space>
      </section>
      {!scope.cluster ? <Alert className="mb-4" type="warning" showIcon message="请先选择集群与空间" /> : null}
      {query.isError ? (
        <Alert
          className="mb-4"
          type="error"
          showIcon
          message="监控刷新失败，当前仍显示上次成功加载的数据。"
          description={userFacingError(query.error)}
        />
      ) : null}
      <Row gutter={[12, 12]}>
        {(query.data?.metrics || []).map((metric) => {
          const formatted = formatMetric(metric.value, metric.unit)
          return (
            <Col key={metric.key} xs={24} sm={12} xl={6}>
              <Card>
                <Statistic title={metric.label} value={formatted.value} suffix={formatted.unit} loading={query.isLoading} />
                <Typography.Text type="secondary">{metric.caption}</Typography.Text>
              </Card>
            </Col>
          )
        })}
      </Row>
      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        {(query.data?.charts || []).map(({ definition, state }) => (
          <section key={definition.key} className="console-panel">
            <div className="console-panel-body">
              <Typography.Title level={4} className="!mb-0 !text-[16px]">
                {definition.title}
              </Typography.Title>
              <Typography.Text type="secondary">{definition.description}</Typography.Text>
              {state.series.length ? (
                <EChart ctx={ctx} option={chartOption(definition, state)} ariaLabel={definition.title} />
              ) : (
                <div className="grid min-h-[280px] place-items-center">
                  <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={query.isLoading ? '正在加载监控数据' : '暂无监控数据'} />
                </div>
              )}
            </div>
          </section>
        ))}
      </div>
    </div>
  )
}
