import { useMessage } from '@/shell/i18n/messages'
import { Alert, AutoComplete, Button, Input, Select, Space, Typography } from 'antd'
import { ArrowLeftRight, Search, Plus } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { StatusBadge } from '@/shell/components/feedback.tsx'
import { useCompactLayout } from '@/shell/use-media-query'
import { Field, Panel, PanelBody, Section } from '@/shell/components/primitives.tsx'
import type { ApiClient, ExplainQueryParams } from './domain/api'
import { CoverageBanner } from './components/CoverageBanner'
import { diagnosisFailure, diagnosisForm, diagnosisSummary, prepareDiagnosis, protocols, type DiagnosisForm } from './domain/diagnosis'
import { formatWorkload } from './domain/format'
import { nodeId } from './domain/paths'
import type { DiagnosisSeed, DirectionVerdict, ExplainResponse, PolicyRef, WorkloadRef } from './domain/types'
import { StateBlock } from './components/StateBlock'

const kinds = ['Deployment', 'StatefulSet', 'DaemonSet', 'ReplicaSet', 'Job', 'CronJob', 'ReplicationController', 'Pod']

type Allow = (seed: Required<DiagnosisSeed>, direction: 'ingress' | 'egress') => void
export function ExplainView({
  api,
  cluster,
  namespace,
  selectedNamespace,
  seed,
  onInspect,
  onSubmitted,
  onResult,
  onAllow,
  onChangePath,
}: {
  api: ApiClient
  cluster: string
  namespace?: string
  selectedNamespace: string
  seed?: DiagnosisSeed
  onInspect: (policy: PolicyRef) => void
  onSubmitted: (seed: DiagnosisSeed) => void
  onAllow?: Allow
  onChangePath?: () => void
  onResult?: (result: ExplainResponse) => void
}) {
  const msg = useMessage()

  const scopeNamespace = namespace?.trim() || selectedNamespace
  const [form, setForm] = useState(() => diagnosisForm(scopeNamespace, seed))
  const [submitted, setSubmitted] = useState<ExplainQueryParams | null>(null)
  const [stale, setStale] = useState(false)
  const [validation, setValidation] = useState('')

  const [manual, setManual] = useState(false)
  const inventory = useQuery({
    queryKey: ['netmgmt', 'workloads', cluster, scopeNamespace],
    queryFn: ({ signal }) =>
      api.listWorkloads(cluster, scopeNamespace ? { scope: 'namespace', namespace: scopeNamespace } : { scope: 'cluster' }, signal),
    staleTime: 30000,
    retry: false,
  })
  // Graph-only servers and manually entered paths remain usable independently.
  const scope = scopeNamespace ? 'namespace' : 'cluster'
  const candidates = useQuery({
    enabled: inventory.isError,
    queryKey: ['netmgmt', 'graph', cluster, scope, scopeNamespace || undefined],
    queryFn: ({ signal }) => api.graph(cluster, scopeNamespace ? { scope, namespace: scopeNamespace } : { scope }, signal),
    staleTime: 30_000,
    retry: false,
  })
  const workloads = useMemo(
    () => (inventory.data ?? candidates.data?.nodes ?? []).map((node) => node.workload),
    [inventory.data, candidates.data],
  )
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
    onChangePath?.()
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
            <div className="grid min-w-0 grid-cols-1 items-start gap-3 @min-[520px]:grid-cols-2 @min-[790px]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_94px_120px]">
              <WorkloadFields
                manual={manual || candidates.isError}
                label={msg('来源')}
                value={form.from}
                workloads={workloads}
                onChange={(from) => change({ from })}
              />
              <WorkloadFields
                manual={manual || candidates.isError}
                label={msg('目标')}
                value={form.to}
                workloads={workloads}
                onChange={(to) => change({ to })}
              />
              <Field label={msg('协议')}>
                <Select
                  aria-label={msg('诊断协议')}
                  value={form.protocol}
                  options={protocols.map((protocol) => ({ value: protocol, label: protocol }))}
                  onChange={(protocol) => change({ protocol })}
                />
              </Field>
              <Field label={msg('目标端口')}>
                <Input
                  aria-label={msg('目标端口')}
                  value={form.port}
                  placeholder={msg('数字或名称')}
                  onChange={(event) => change({ port: event.target.value })}
                />
              </Field>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="small" type="link" icon={<ArrowLeftRight size={14} />} onClick={() => change({ from: form.to, to: form.from })}>
                {msg('交换两端')}
              </Button>
              {candidates.isError ? (
                <span className="text-xs text-ink-sub">{msg('暂时无法读取候选，请手动填写工作负载信息。')}</span>
              ) : (
                <Button size="small" type="text" onClick={() => setManual(!manual)}>
                  {manual ? msg('收起详细条件') : msg('手动输入类型和命名空间')}
                </Button>
              )}
              <Button className="ml-auto" type="primary" htmlType="submit" loading={explanation.isFetching} icon={<Search size={14} />}>
                {submitted ? msg('重新诊断') : msg('诊断')}
              </Button>
            </div>
            {validation ? <Alert type="warning" showIcon title={validation} /> : null}
            <div className="flex flex-wrap items-center gap-2">
              {fromNs && toNs ? (
                <Typography.Text type="secondary">
                  {crossNamespace
                    ? msg('跨空间路径将使用集群级分析，需要读取集群范围内的相关资源。')
                    : msg('仅分析命名空间 {{0}} 内的可见资源。', fromNs)}
                </Typography.Text>
              ) : null}
              {stale ? <StatusBadge tone="warning">{msg('条件已变更，请重新诊断')}</StatusBadge> : null}
            </div>
          </form>
        </PanelBody>
      </Panel>

      {submitted ? (
        <StateBlock
          loading={explanation.isFetching}
          error={explanation.error ? diagnosisFailure(explanation.error) : null}
          loadingText={msg('正在诊断连通路径')}
          minHeight={100}
          onRetry={submit}
        >
          {result ? <DiagnosisResult onAllow={onAllow} result={result} onInspect={onInspect} /> : null}
        </StateBlock>
      ) : null}
    </section>
  )
}

function WorkloadFields({
  manual,
  label,
  value,
  workloads,
  onChange,
}: {
  manual: boolean
  label: string
  value: WorkloadRef
  workloads: WorkloadRef[]
  onChange: (workload: WorkloadRef) => void
}) {
  const msg = useMessage()

  const namespaces = [...new Set(workloads.map((w) => w.namespace))].sort()
  const options = workloads
    .filter(
      (w) =>
        (!manual || !value.namespace.trim() || value.namespace.trim() === w.namespace) &&
        nodeId(w).toLowerCase().includes(value.name.trim().toLowerCase()),
    )
    .map((w) => ({ value: nodeId(w), label: formatWorkload(w), workload: w }))
  return (
    <div className="grid min-w-0 grid-cols-1 gap-2">
      {manual ? (
        <>
          <Field label={msg('{{0}}命名空间', label)} className="grid-cols-1">
            <AutoComplete
              className="min-w-0 w-full"
              aria-label={msg('{{0}}命名空间', label)}
              value={value.namespace}
              placeholder={msg('选择或填写命名空间')}
              options={namespaces.filter((name) => name.includes(value.namespace.trim())).map((name) => ({ value: name }))}
              onChange={(namespace) => onChange({ ...value, namespace: namespace ?? '' })}
              allowClear
            />
          </Field>
          <Field label={msg('{{0}}类型', label)} className="grid-cols-1">
            <Select
              aria-label={msg('{{0}}类型', label)}
              value={value.kind}
              options={kinds.map((kind) => ({ value: kind, label: kind }))}
              onChange={(kind) => onChange({ ...value, kind })}
            />
          </Field>
        </>
      ) : null}
      <Field label={msg('{{0}}工作负载', label)} className="grid-cols-1">
        <AutoComplete
          className="min-w-0 w-full"
          aria-label={msg('{{0}}工作负载名称', label)}
          value={value.name}
          placeholder={msg('选择或填写名称')}
          options={options}
          onChange={(name) => onChange({ ...value, name: name ?? '' })}
          onSelect={(_key, option) => onChange(option.workload)}
          allowClear
        />
      </Field>
      {!manual ? (
        <span className="break-all text-xs text-ink-sub">
          {value.namespace || msg('请选择命名空间')} · {value.kind}
        </span>
      ) : null}
    </div>
  )
}

function DiagnosisResult({
  result,
  onInspect,
  onAllow,
}: {
  onAllow?: Allow
  result: ExplainResponse
  onInspect: (policy: PolicyRef) => void
}) {
  const msg = useMessage()

  const { verdict, sourceEgress, destinationIngress, from, to, port, protocol } = result
  const compact = useCompactLayout(620)
  const verdictText = verdict === 'allowed' ? msg('允许') : verdict === 'denied' ? msg('拒绝') : msg('未知')
  const both = sourceEgress?.verdict === 'denied' && destinationIngress?.verdict === 'denied'
  const fix = (direction: 'ingress' | 'egress') => onAllow?.({ from, to, port, protocol }, direction)
  return (
    <div className="grid grid-cols-1 gap-3" data-testid="explain-result" aria-live="polite">
      <Alert
        showIcon
        className={compact ? '!p-3' : undefined}
        type={verdict === 'allowed' ? 'success' : verdict === 'denied' ? 'error' : 'warning'}
        title={
          compact ? (
            <strong>
              {verdictText} · {protocol} {port}
            </strong>
          ) : (
            <strong className="break-words">
              {verdictText} · {formatWorkload(result.from)} → {formatWorkload(result.to)} · {result.protocol} {result.port}
            </strong>
          )
        }
        description={diagnosisSummary(result)}
      />
      {compact && (
        <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-2 text-xs [overflow-wrap:anywhere]">
          <dt className="text-ink-weak">{msg('来源')}</dt>
          <dd className="m-0">{formatWorkload(from)}</dd>
          <dt className="text-ink-weak">{msg('目标')}</dt>
          <dd className="m-0">{formatWorkload(to)}</dd>
        </dl>
      )}
      <div className="flex flex-wrap gap-2">
        <StatusBadge tone="info">{msg('仅依据可见的标准网络策略')}</StatusBadge>
        {result.confidence === 'partial' ? <StatusBadge tone="warning">{msg('结论仅供参考')}</StatusBadge> : null}
        <Typography.Text type="secondary">
          {msg('来源')} {result.replicas.from} {msg('个副本，目标')} {result.replicas.to} {msg('个副本')}
        </Typography.Text>
      </div>
      <Section title={msg('关联策略')} description={msg('按两端分别合并当前可见策略。以下列出适用策略，无法确定实际命中记录。')}>
        <div className="@container">
          <div className="grid grid-cols-1 gap-3 @min-[590px]:grid-cols-2">
            <PolicyLinks label={msg('来源出站')} endpoint={sourceEgress} policies={result.sourcePolicies} onInspect={onInspect} />
            <PolicyLinks
              label={msg('目标入站')}
              endpoint={destinationIngress}
              policies={result.destinationPolicies}
              onInspect={onInspect}
            />
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="mr-auto text-xs text-ink-sub">
            {msg('按配置推导，未发送实际请求。')}
            {both ? msg('两端均需调整，请逐项预览并复核。') : ''}
          </span>
          {verdict === 'denied' && onAllow && sourceEgress?.verdict === 'denied' && (both || destinationIngress?.verdict === 'allowed') ? (
            <Button icon={<Plus size={14} />} type={both ? 'default' : 'primary'} onClick={() => fix('egress')}>
              {both ? msg('放行来源出站') : msg('放行这条连接')}
            </Button>
          ) : null}
          {verdict === 'denied' && onAllow && destinationIngress?.verdict === 'denied' && (both || sourceEgress?.verdict === 'allowed') ? (
            <Button icon={<Plus size={14} />} type="primary" onClick={() => fix('ingress')}>
              {both ? msg('放行目标入站') : msg('放行这条连接')}
            </Button>
          ) : null}
        </div>
      </Section>
      <CoverageBanner coverage={result.coverage} />
    </div>
  )
}

function PolicyLinks({
  label,
  policies,
  onInspect,
  endpoint,
}: {
  endpoint?: DirectionVerdict
  label: string
  policies: PolicyRef[]
  onInspect: (policy: PolicyRef) => void
}) {
  const msg = useMessage()

  return (
    <div className="grid min-w-0 grid-cols-1 gap-2 rounded-md bg-lane p-3">
      <div className="flex items-center justify-between">
        <Typography.Text strong>{label}</Typography.Text>
        {endpoint?.verdict === 'allowed' ? (
          <StatusBadge tone="success">{msg('允许')}</StatusBadge>
        ) : endpoint?.verdict === 'denied' ? (
          <StatusBadge tone="danger">{msg('拒绝')}</StatusBadge>
        ) : (
          <StatusBadge tone="warning">{msg('待确认')}</StatusBadge>
        )}
      </div>
      <span className="text-sm text-ink-weak">
        {
          {
            'allowed-by-rule': msg('有匹配的放行规则。'),
            unisolated: msg('没有标准策略限制此方向。'),
            'no-matching-rule': msg('适用策略中没有匹配的放行规则。'),
            unknown: msg('缺少单独判断这一方向的依据。'),
          }[endpoint?.basis ?? 'unknown']
        }
      </span>
      {policies.length ? (
        <Space size={[4, 4]} wrap>
          {policies.map((policy) => (
            <Button
              className="!h-auto max-w-full !whitespace-normal break-all"
              key={policy.namespace + '/' + policy.name}
              type="link"
              size="small"
              onClick={() => onInspect(policy)}
            >
              {policy.namespace}/{policy.name}
            </Button>
          ))}
        </Space>
      ) : (
        <Typography.Text type="secondary">{msg('未找到选中该端点的可见策略')}</Typography.Text>
      )}
    </div>
  )
}
