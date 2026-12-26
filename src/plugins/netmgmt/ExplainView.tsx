import { Alert, AutoComplete, Button, Input, Select, Space, Typography } from 'antd'
import { ArrowDownUp, Search } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { StatusBadge } from '@/shell/components/feedback.tsx'
import { Field, Panel, PanelBody, Section } from '@/shell/components/primitives.tsx'
import type { ApiClient, ExplainQueryParams } from './domain/api'
import { CoverageBanner } from './components/CoverageBanner'
import { diagnosisFailure, diagnosisForm, diagnosisSummary, prepareDiagnosis, protocols, type DiagnosisForm } from './domain/diagnosis'
import { formatWorkload } from './domain/format'
import { nodeId } from './domain/paths'
import type { DiagnosisSeed, ExplainResponse, PolicyRef, WorkloadRef } from './domain/types'
import { StateBlock } from './components/StateBlock'

const kinds = ['Deployment', 'StatefulSet', 'DaemonSet', 'ReplicaSet', 'Job', 'CronJob', 'ReplicationController', 'Pod']

export function ExplainView({
  api,
  cluster,
  namespace,
  selectedNamespace,
  seed,
  onInspect,
  onSubmitted,
  onResult,
}: {
  api: ApiClient
  cluster: string
  namespace?: string
  selectedNamespace: string
  seed?: DiagnosisSeed
  onInspect: (policy: PolicyRef) => void
  onSubmitted: (seed: DiagnosisSeed) => void
  onResult?: (result: ExplainResponse) => void
}) {
  const scopeNamespace = namespace?.trim() || selectedNamespace
  const [form, setForm] = useState(() => diagnosisForm(scopeNamespace, seed))
  const [submitted, setSubmitted] = useState<ExplainQueryParams | null>(null)
  const [stale, setStale] = useState(false)
  const [validation, setValidation] = useState('')

  // Reuse the graph's cache. Candidate discovery failing must never prevent manual diagnosis.
  const scope = scopeNamespace ? 'namespace' : 'cluster'
  const candidates = useQuery({
    queryKey: ['netmgmt', 'graph', cluster, scope, scopeNamespace || undefined],
    queryFn: ({ signal }) => api.graph(cluster, scopeNamespace ? { scope, namespace: scopeNamespace } : { scope }, signal),
    staleTime: 30_000,
    retry: false,
  })
  const workloads = useMemo(() => candidates.data?.nodes.map((node) => node.workload) ?? [], [candidates.data])
  const explanation = useQuery({
    queryKey: ['netmgmt', 'explain', cluster, submitted],
    queryFn: ({ signal }) => api.explain(cluster, submitted!, signal),
    enabled: submitted !== null,
    refetchOnWindowFocus: false,
    staleTime: 0,
    retry: false,
  })
  const result = explanation.isFetching || explanation.isError ? undefined : explanation.data
  useEffect(() => {
    if (result) onResult?.(result)
  }, [result, onResult, explanation.dataUpdatedAt])

  const change = (patch: Partial<DiagnosisForm>) => {
    setForm((current) => ({ ...current, ...patch }))
    setValidation('')
    if (submitted) {
      setSubmitted(null)
      setStale(true)
    }
  }

  const submit = () => {
    const prepared = prepareDiagnosis(form)
    if ('error' in prepared) {
      setValidation(prepared.error)
      return
    }
    setValidation('')
    setStale(false)
    setForm(prepared.values)
    onSubmitted(prepared.values)
    if (submitted) void explanation.refetch()
    else setSubmitted(prepared.query)
  }
  const fromNs = form.from.namespace.trim()
  const toNs = form.to.namespace.trim()
  const crossNamespace = fromNs && toNs && fromNs !== toNs

  return (
    <section className="grid grid-cols-1 gap-3" data-testid="explain-view">
      <Panel>
        <PanelBody>
          <form
            className="@container grid grid-cols-1 gap-3"
            onSubmit={(event) => {
              event.preventDefault()
              submit()
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Typography.Text type="secondary">
                {candidates.isError
                  ? '暂时无法读取候选，请手动填写工作负载信息。'
                  : '可从当前拓扑选择工作负载，也可手动填写其他命名空间和名称。'}
              </Typography.Text>
              <Button size="small" icon={<ArrowDownUp size={14} />} onClick={() => change({ from: form.to, to: form.from })}>
                交换两端
              </Button>
            </div>
            <WorkloadFields label="来源" value={form.from} workloads={workloads} onChange={(from) => change({ from })} />
            <WorkloadFields label="目标" value={form.to} workloads={workloads} onChange={(to) => change({ to })} />
            <div className="grid grid-cols-1 items-end gap-2 @min-[450px]:grid-cols-[minmax(180px,1fr)_110px_auto]">
              <Field label="目标端口（必填）">
                <Input
                  aria-label="目标端口"
                  value={form.port}
                  placeholder="1–65535 或命名端口，如 https"
                  onChange={(event) => change({ port: event.target.value })}
                />
              </Field>
              <Field label="协议">
                <Select
                  aria-label="诊断协议"
                  value={form.protocol}
                  options={protocols.map((protocol) => ({ value: protocol, label: protocol }))}
                  onChange={(protocol) => change({ protocol })}
                />
              </Field>
              <Button type="primary" htmlType="submit" loading={explanation.isFetching} icon={<Search size={14} />}>
                {submitted ? '重新诊断' : '诊断'}
              </Button>
            </div>
            {validation ? <Alert type="warning" showIcon title={validation} /> : null}
            <div className="flex flex-wrap items-center gap-2">
              {fromNs && toNs ? (
                <Typography.Text type="secondary">
                  {crossNamespace
                    ? '跨空间路径将使用集群级分析，需要读取集群范围内的相关资源。'
                    : '仅分析命名空间 ' + fromNs + ' 内的可见资源。'}
                </Typography.Text>
              ) : null}
              {stale ? <StatusBadge tone="warning">条件已变更，请重新诊断</StatusBadge> : null}
            </div>
          </form>
        </PanelBody>
      </Panel>

      {submitted ? (
        <StateBlock
          loading={explanation.isFetching}
          error={explanation.error ? diagnosisFailure(explanation.error) : null}
          loadingText="正在诊断连通路径"
          minHeight={100}
          onRetry={submit}
        >
          {result ? <DiagnosisResult result={result} onInspect={onInspect} /> : null}
        </StateBlock>
      ) : null}
    </section>
  )
}

function WorkloadFields({
  label,
  value,
  workloads,
  onChange,
}: {
  label: string
  value: WorkloadRef
  workloads: WorkloadRef[]
  onChange: (workload: WorkloadRef) => void
}) {
  const namespaces = [...new Set(workloads.map((w) => w.namespace))].sort()
  const options = workloads
    .filter((w) => (!value.namespace.trim() || value.namespace.trim() === w.namespace) && w.name.includes(value.name.trim().toLowerCase()))
    .map((w) => ({ value: nodeId(w), label: formatWorkload(w), workload: w }))
  return (
    <div className="grid grid-cols-1 gap-2 @min-[560px]:grid-cols-[minmax(140px,1fr)_174px_minmax(170px,1.4fr)]">
      <Field label={label + '命名空间'}>
        <AutoComplete
          aria-label={label + '命名空间'}
          value={value.namespace}
          placeholder="选择或填写命名空间"
          options={namespaces.filter((name) => name.includes(value.namespace.trim())).map((name) => ({ value: name }))}
          onChange={(namespace) => onChange({ ...value, namespace: namespace ?? '' })}
          allowClear
        />
      </Field>
      <Field label={label + '类型'}>
        <Select
          aria-label={label + '类型'}
          value={value.kind}
          options={kinds.map((kind) => ({ value: kind, label: kind }))}
          onChange={(kind) => onChange({ ...value, kind })}
        />
      </Field>
      <Field label={label + '工作负载'}>
        <AutoComplete
          aria-label={label + '工作负载名称'}
          value={value.name}
          placeholder="选择或填写名称"
          options={options}
          onChange={(name) => onChange({ ...value, name: name ?? '' })}
          onSelect={(_key, option) => onChange(option.workload)}
          allowClear
        />
      </Field>
    </div>
  )
}

function DiagnosisResult({ result, onInspect }: { result: ExplainResponse; onInspect: (policy: PolicyRef) => void }) {
  const { verdict } = result
  return (
    <div className="grid grid-cols-1 gap-3" data-testid="explain-result" aria-live="polite">
      <Alert
        showIcon
        type={verdict === 'allowed' ? 'success' : verdict === 'denied' ? 'error' : 'warning'}
        title={
          <strong className="break-words">
            {verdict === 'allowed' ? '允许' : verdict === 'denied' ? '拒绝' : '未知'} · {formatWorkload(result.from)} →{' '}
            {formatWorkload(result.to)} · {result.protocol} {result.port}
          </strong>
        }
        description={diagnosisSummary(result)}
      />
      <div className="flex flex-wrap gap-2">
        <StatusBadge tone="info">仅依据可见的标准网络策略</StatusBadge>
        {result.confidence === 'partial' ? <StatusBadge tone="warning">结论仅供参考</StatusBadge> : null}
        <Typography.Text type="secondary">
          来源 {result.replicas.from} 个副本，目标 {result.replicas.to} 个副本
        </Typography.Text>
      </div>
      <CoverageBanner coverage={result.coverage} />
      <Section title="关联策略" description="以下策略选中了对应端点。当前分析无法确定由哪个方向或哪条规则决定结果。">
        <div className="grid grid-cols-1 gap-2">
          <PolicyLinks label="来源出站" policies={result.sourcePolicies} onInspect={onInspect} />
          <PolicyLinks label="目标入站" policies={result.destinationPolicies} onInspect={onInspect} />
        </div>
      </Section>
    </div>
  )
}

function PolicyLinks({ label, policies, onInspect }: { label: string; policies: PolicyRef[]; onInspect: (policy: PolicyRef) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Typography.Text strong>{label}</Typography.Text>
      {policies.length ? (
        <Space size={[4, 4]} wrap>
          {policies.map((policy) => (
            <Button key={policy.namespace + '/' + policy.name} type="link" size="small" onClick={() => onInspect(policy)}>
              {policy.namespace}/{policy.name}
            </Button>
          ))}
        </Space>
      ) : (
        <Typography.Text type="secondary">未找到选中该端点的可见策略</Typography.Text>
      )}
    </div>
  )
}
