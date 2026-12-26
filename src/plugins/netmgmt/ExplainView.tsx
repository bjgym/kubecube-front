import { Alert, Button, Descriptions, Input, Select, Space, Tag, Typography } from 'antd'
import { RefreshCw, Search } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { StatusBadge, toneTagColor } from '@/shell/components/feedback.tsx'
import { Panel, PanelBody } from '@/shell/components/primitives.tsx'
import { workloadQueryValue, type ApiClient, type ExplainQueryParams } from './domain/api'
import { coverageTone } from './domain/coverage'
import { formatWorkload } from './domain/format'
import { classifyFailure } from './domain/reasons'
import type { Coverage } from './domain/types'
import { StateBlock } from './components/StateBlock'

const kinds = ['Deployment', 'StatefulSet', 'DaemonSet', 'ReplicaSet', 'Job', 'CronJob', 'ReplicationController']
const protocols = ['TCP', 'UDP', 'SCTP']

export function ExplainView({
  api,
  cluster,
  namespace,
  onCoverage,
}: {
  api: ApiClient
  cluster: string
  namespace?: string
  onCoverage?: (coverage: Coverage) => void
}) {
  const initialNamespace = namespace?.trim() ?? ''
  const [form, setForm] = useState({
    fromNamespace: initialNamespace,
    fromKind: 'Deployment',
    fromName: '',
    toNamespace: initialNamespace,
    toKind: 'Deployment',
    toName: '',
    port: '',
    protocol: 'TCP',
  })
  const [submitted, setSubmitted] = useState<ExplainQueryParams | null>(null)
  const [validationErrors, setValidationErrors] = useState<string[]>([])

  const explanation = useQuery({
    queryKey: ['netmgmt', 'explain', cluster, submitted],
    queryFn: ({ signal }) => api.explain(cluster, submitted!, signal),
    enabled: submitted !== null,
  })

  useEffect(() => {
    if (explanation.data) onCoverage?.(explanation.data.coverage)
  }, [explanation.data, onCoverage])

  const submit = () => {
    const errors: string[] = []
    if (!form.fromNamespace.trim()) errors.push('来源工作负载的命名空间不能为空。')
    if (!form.fromName.trim()) errors.push('来源工作负载名称不能为空。')
    if (!form.toNamespace.trim()) errors.push('目标工作负载的命名空间不能为空。')
    if (!form.toName.trim()) errors.push('目标工作负载名称不能为空。')
    if (errors.length) {
      setValidationErrors(errors)
      return
    }
    setValidationErrors([])
    setSubmitted({
      scope: 'cluster',
      from: workloadQueryValue(form.fromKind, form.fromNamespace.trim(), form.fromName.trim()),
      to: workloadQueryValue(form.toKind, form.toNamespace.trim(), form.toName.trim()),
      port: form.port.trim() || undefined,
      protocol: form.protocol,
    })
  }

  const error = explanation.error ? classifyFailure(explanation.error) : null
  const result = explanation.data
  const verdict = result?.verdict ?? 'unknown'
  const verdictLabel = verdict === 'allowed' ? '允许' : verdict === 'denied' ? '拒绝' : '未知'
  const verdictTone = verdict === 'allowed' ? 'success' : verdict === 'denied' ? 'danger' : 'warning'

  return (
    <section className="grid grid-cols-1 gap-3" data-testid="explain-view">
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge tone="info">工作负载连通性诊断</StatusBadge>
        <Typography.Text type="secondary">结论仅基于调用者可见的标准 NetworkPolicy，不对方向或具体规则做归属。</Typography.Text>
        <Button
          className="ml-auto"
          size="small"
          icon={<RefreshCw size={14} />}
          disabled={!submitted}
          loading={explanation.isFetching}
          onClick={() => void explanation.refetch()}
        >
          重新诊断
        </Button>
      </div>
      <Alert type="info" showIcon message="多副本结果不一致时返回未知；路径可跨命名空间，因此请求固定使用集群级解释。" />
      <Panel>
        <PanelBody>
          <div className="@container grid grid-cols-1 gap-3">
            <WorkloadFields
              label="来源工作负载"
              values={form}
              side="from"
              onChange={(patch) => setForm((current) => ({ ...current, ...patch }))}
            />
            <WorkloadFields
              label="目标工作负载"
              values={form}
              side="to"
              onChange={(patch) => setForm((current) => ({ ...current, ...patch }))}
            />
            <div className="grid grid-cols-1 gap-2 @min-[450px]:grid-cols-[minmax(180px,1fr)_110px_auto]">
              <Input
                value={form.port}
                placeholder="端口（可选，留空表示全部）"
                onChange={(event) => setForm((current) => ({ ...current, port: event.target.value }))}
              />
              <Select
                value={form.protocol}
                options={protocols.map((protocol) => ({ value: protocol, label: protocol }))}
                onChange={(protocol) => setForm((current) => ({ ...current, protocol }))}
              />
              <Button type="primary" icon={<Search size={14} />} onClick={submit}>
                诊断
              </Button>
            </div>
            {validationErrors.map((validationError) => (
              <Alert key={validationError} type="warning" showIcon message={validationError} />
            ))}
          </div>
        </PanelBody>
      </Panel>

      <StateBlock
        loading={explanation.isLoading}
        error={error}
        empty={!submitted && !explanation.isLoading}
        emptyText="填写来源和目标工作负载后开始诊断"
        loadingText="正在诊断连通路径"
        minHeight={240}
        onRetry={() => void explanation.refetch()}
      >
        {result ? (
          <div className="grid gap-3" data-testid="explain-result">
            <div className="flex flex-wrap items-center gap-2">
              <Tag color={toneTagColor(verdictTone)} className="text-base">
                {verdictLabel}
              </Tag>
              <Typography.Text strong>
                {formatWorkload(result.from)} → {formatWorkload(result.to)}
              </Typography.Text>
              <Typography.Text type="secondary">
                {result.protocol} {result.port || '全部端口'}
              </Typography.Text>
            </div>
            <p className="m-0">{result.summary || '没有摘要'}</p>
            <Space size={[6, 6]} wrap>
              <Tag>
                副本 {result.replicas.from} → {result.replicas.to}
              </Tag>
              <Tag>判断依据 {result.verdictBasis || '—'}</Tag>
              <Tag>置信度 {result.confidence || '—'}</Tag>
              <StatusBadge tone={coverageTone(result.clusterCoverage)}>集群覆盖 {result.clusterCoverage}</StatusBadge>
            </Space>
            <Descriptions
              bordered
              size="small"
              column={1}
              items={[
                {
                  key: 'sourcePolicies',
                  label: '来源端选中的策略',
                  children: <PolicyTags policies={result.sourcePolicies} />,
                },
                {
                  key: 'destinationPolicies',
                  label: '目标端选中的策略',
                  children: <PolicyTags policies={result.destinationPolicies} />,
                },
                {
                  key: 'reason',
                  label: '判定原因',
                  children: result.verdictBasis || result.summary || '—',
                },
              ]}
            />
          </div>
        ) : null}
      </StateBlock>
    </section>
  )
}

function WorkloadFields({
  label,
  values,
  side,
  onChange,
}: {
  label: string
  values: {
    fromNamespace: string
    fromKind: string
    fromName: string
    toNamespace: string
    toKind: string
    toName: string
  }
  side: 'from' | 'to'
  onChange: (patch: Record<string, string>) => void
}) {
  const namespace = values[`${side}Namespace`]
  const kind = values[`${side}Kind`]
  const name = values[`${side}Name`]
  return (
    <section className="@container grid grid-cols-1 gap-2">
      <Typography.Text strong>{label}</Typography.Text>
      <div className="grid grid-cols-1 gap-2 @min-[560px]:grid-cols-[minmax(180px,1fr)_180px_minmax(180px,1fr)]">
        <Input value={namespace} placeholder="命名空间" onChange={(event) => onChange({ [`${side}Namespace`]: event.target.value })} />
        <Select
          value={kind}
          options={kinds.map((item) => ({ value: item, label: item }))}
          onChange={(value) => onChange({ [`${side}Kind`]: value })}
        />
        <Input value={name} placeholder="工作负载名称" onChange={(event) => onChange({ [`${side}Name`]: event.target.value })} />
      </div>
    </section>
  )
}

function PolicyTags({ policies }: { policies: Array<{ namespace: string; name: string }> }) {
  if (!policies.length) return <Typography.Text type="secondary">无</Typography.Text>
  return (
    <Space size={[4, 4]} wrap>
      {policies.map((policy) => (
        <Tag key={`${policy.namespace}/${policy.name}`}>
          {policy.namespace}/{policy.name}
        </Tag>
      ))}
    </Space>
  )
}
