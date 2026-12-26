import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Collapse, Table, Typography } from 'antd'
import { ArrowDownLeft, ArrowUpRight, RefreshCw } from 'lucide-react'
import { useMemo } from 'react'
import { stringify } from 'yaml'
import { resourceApi, type ResourceDefinition } from '@/api/resource'
import { clusterNetworkPolicyDefinition } from '@/plugins/platform-cluster/definitions'
import { podDefinition, userFacingError } from '@/plugins/shared'
import { StatusBadge } from '@/shell/components/feedback'
import { CodeBlock, Section } from '@/shell/components/primitives'
import { useCompactLayout } from '@/shell/use-media-query'
import type { KubeResource } from '@/types/api'
import { asRecord, asString } from '../domain/normalize'
import { policyTargets, readPolicy, widePolicySummary } from '../domain/policy-reader'
import { ApiError, type ApiClient } from '../domain/api'
import type { DiagnosisSeed, PolicyRef } from '../domain/types'

const policyDefinition = { ...clusterNetworkPolicyDefinition, namespaced: true }

type ReaderProps = {
  api?: ApiClient
  object: Record<string, unknown>
  cluster: string
  namespace: string
  onDiagnose?: (seed: DiagnosisSeed) => void
  onInspect?: (ref: PolicyRef) => void
}

function Rules({ inbound, direction }: { inbound: boolean; direction: ReturnType<typeof readPolicy>['ingress'] }) {
  const Icon = inbound ? ArrowDownLeft : ArrowUpRight
  const { active, rules } = direction
  return (
    <div className="min-w-0 border-t border-line-soft py-2">
      <div className="flex flex-wrap items-center gap-2">
        <strong className="inline-flex items-center gap-1">
          <Icon size={15} />
          {inbound ? '入站' : '出站'}
        </strong>
        {!active ? (
          <span className="text-ink-sub">本策略不限制此方向</span>
        ) : !rules.length ? (
          <StatusBadge tone="warning">本策略不放行此方向的流量</StatusBadge>
        ) : (
          <span className="text-xs text-ink-weak">
            {rules.length === 1 ? '允许以下流量' : `满足以下 ${rules.length} 条规则中的任意一条即可放行`}
          </span>
        )}
      </div>
      {active &&
        rules.map((rule, index) => (
          <div key={index} className="mt-2 flex items-start gap-3 rounded-md bg-lane px-3 py-2">
            <span className="shrink-0 text-xs text-ink-sub">#{index + 1}</span>
            <div className="grid min-w-0 grid-cols-1 gap-1 [overflow-wrap:anywhere]">
              <div>
                <span className="mr-3 text-ink-weak">{inbound ? '来源' : '目标'}</span>
                {rule.peers.join(' 或 ')}
              </div>
              <div>
                <span className="mr-3 text-ink-weak">端口</span>
                {rule.ports.join(' 或 ')}
              </div>
            </div>
          </div>
        ))}
    </div>
  )
}

export function PolicySummary({ object }: Pick<ReaderProps, 'object'>) {
  const policy = readPolicy(object)
  const namespace = asString(asRecord(object.metadata).namespace)
  return (
    <section className="min-w-0" data-testid="policy-summary">
      <div className="mb-3 flex flex-wrap items-baseline gap-2 break-all">
        <strong>作用范围</strong>
        {namespace ? <span className="text-ink-weak">{namespace}</span> : null}
        <span>{policy.target}</span>
      </div>
      <Rules direction={policy.ingress} inbound />
      <Rules direction={policy.egress} inbound={false} />
      <p className="mb-0 mt-1 text-xs text-ink-sub">
        同一条规则内，对端和端口需同时匹配。多条策略选中同一 Pod 时，同方向允许的流量取并集。
      </p>
    </section>
  )
}

// The cube resource API defaults to a short page. Never present a failed or
// incomplete read as an empty set of matches.
async function loadResources(definition: ResourceDefinition, cluster: string, namespace: string, signal: AbortSignal) {
  const rows: KubeResource[] = []
  const seen = new Set<string>()
  for (let pageNum = 1; ; pageNum++) {
    signal.throwIfAborted()
    const page = await resourceApi.list(
      definition,
      { cluster, namespace },
      { pageNum, pageSize: 500, sortName: 'metadata.name', sortOrder: 'asc', sortFunc: 'string' },
      { silent: true },
    )
    if (!Array.isArray(page.items) || page.metadata?.continue) throw new Error('列表不完整，请刷新后重试。')
    for (const item of page.items) {
      if (!item.metadata?.name || item.metadata.namespace !== namespace || seen.has(item.metadata.name))
        throw new Error('列表范围或分页已变化，请刷新后重试。')
      seen.add(item.metadata.name)
      rows.push(item)
    }
    if (page.total === undefined || rows.length >= page.total) return rows
    if (!page.items.length) throw new Error('列表不完整，请刷新后重试。')
  }
}

function useResources(definition: ResourceDefinition, cluster: string, namespace: string, enabled: boolean, api?: ApiClient) {
  const queries = useQueryClient()
  const read = async (signal: AbortSignal): Promise<KubeResource[]> => {
    if (!api) return loadResources(definition, cluster, namespace, signal)
    if (definition === podDefinition) {
      try {
        const groups = await queries.fetchQuery({
          queryKey: ['netmgmt', 'workloads', cluster, namespace],
          queryFn: ({ signal }) => api.listWorkloads(cluster, { scope: 'namespace', namespace }, signal),
          staleTime: 3000,
          retry: false,
        })
        return groups.flatMap(({ workload, pods }) =>
          pods.map((pod) => ({
            metadata: {
              namespace,
              name: pod.name,
              labels: pod.labels,
              ownerReferences: workload.kind === 'Pod' ? [] : [{ ...workload, controller: true }],
            },
            spec: { hostNetwork: pod.hostNetwork },
          })),
        )
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) return loadResources(definition, cluster, namespace, signal)
        throw e
      }
    }
    const policies = await queries.fetchQuery({
      queryKey: ['netmgmt', 'policies', cluster, namespace],
      queryFn: ({ signal }) => api.listPolicies(cluster, namespace, signal),
      staleTime: 3000,
      retry: false,
    })
    if (policies.some((p) => !p.spec)) return loadResources(definition, cluster, namespace, signal)
    return policies.map(({ name, spec }) => ({ metadata: { namespace, name }, spec }))
  }
  return useQuery({
    queryKey: ['netmgmt', 'policy-reader', cluster, namespace, definition.plural, api ? 'network' : 'resource'],
    queryFn: ({ signal }) => read(signal),
    enabled,
    retry: false,
    staleTime: 0,
  })
}

export function PolicyReach({ object, cluster, namespace, api }: Pick<ReaderProps, 'object' | 'cluster' | 'namespace' | 'api'>) {
  const pods = useResources(podDefinition, cluster, namespace, true, api)
  const matched = policyTargets(object, namespace, pods.data ?? [], [])
  const scope = widePolicySummary(object)
  return (
    <Alert
      showIcon
      type={scope.length ? 'warning' : 'info'}
      title={
        namespace + ' · ' + (pods.error ? '匹配数量未知' : pods.isLoading ? '正在核对匹配数量' : '当前匹配 ' + matched.length + ' 个 Pod')
      }
      description={scope.join(' / ') || '仅匹配所列选择器，后续新增且匹配的 Pod 也会受到影响。'}
    />
  )
}
export function TargetList({ object, cluster, namespace, onDiagnose, onInspect, api }: ReaderProps) {
  const compact = useCompactLayout(500)
  const pods = useResources(podDefinition, cluster, namespace, true, api)
  const matched = useMemo(() => policyTargets(object, namespace, pods.data ?? [], []), [object, namespace, pods.data])
  const others = useResources(policyDefinition, cluster, namespace, matched.length > 0, api)
  const rows = useMemo(
    () => (others.data ? policyTargets(object, namespace, pods.data ?? [], others.data) : matched),
    [object, namespace, pods.data, others.data, matched],
  )
  const count = new Set(rows.map(({ workload }) => `${workload.kind}/${workload.name}`)).size
  const summary = readPolicy(object)
  const otherPolicies = (row: (typeof rows)[number]) => {
    if (!others.data) return others.isLoading ? '读取中…' : '未知'
    if (!row.policies.length) return '无'
    return (
      <div className="grid grid-cols-1 gap-1 break-all">
        {row.policies.map((p) => (
          <div key={p.name}>
            {onInspect ? (
              <button
                type="button"
                className="max-w-full cursor-pointer border-0 bg-transparent p-0 text-left text-info hover:underline"
                onClick={() => onInspect({ namespace, name: p.name })}
              >
                {p.name}
              </button>
            ) : (
              p.name
            )}
            <span className="ml-1 text-xs text-ink-weak">
              {[p.directions.ingress && '入站', p.directions.egress && '出站'].filter(Boolean).join(' / ')}
            </span>
          </div>
        ))}
      </div>
    )
  }
  return (
    <Section
      title="当前选中的 Pod"
      extra={
        <Button
          size="small"
          icon={<RefreshCw size={13} />}
          loading={pods.isFetching || others.isFetching}
          onClick={() => {
            void pods.refetch()
            if (matched.length) void others.refetch()
          }}
        >
          刷新匹配
        </Button>
      }
    >
      <div className="grid min-w-0 grid-cols-1 gap-2">
        {pods.error ? (
          <Alert
            type="warning"
            showIcon
            title={pods.data ? 'Pod 刷新失败，显示上次的匹配结果' : '无法读取 Pod，匹配情况未知'}
            description={userFacingError(pods.error)}
          />
        ) : null}
        {pods.isLoading ? <Typography.Text type="secondary">正在匹配 Pod…</Typography.Text> : null}
        {pods.data && !rows.length ? (
          <Typography.Text type="secondary">当前没有 Pod 符合条件，后续符合条件的 Pod 仍会被选中。</Typography.Text>
        ) : null}
        {rows.length ? (
          <>
            <div className="text-xs text-ink-weak">
              共 {rows.length} 个 Pod，涉及 {count} 个工作负载。按 Pod 的直接控制者归类，独立 Pod 单列。
            </div>
            {others.error ? (
              <Alert
                type="warning"
                showIcon
                title={others.data ? '其他策略刷新失败，显示上次读取的策略' : '无法确认还有哪些策略选中这些 Pod'}
                description={userFacingError(others.error)}
              />
            ) : null}
            <Table
              size="small"
              tableLayout="fixed"
              rowKey="name"
              pagination={{ pageSize: 6, showSizeChanger: false, hideOnSinglePage: true, simple: true }}
              dataSource={rows}
              columns={[
                {
                  title: 'Pod / 工作负载',
                  key: 'workload',
                  render: (_, row) => (
                    <div className="grid min-w-0 grid-cols-1 gap-1 break-all">
                      <span>{row.name}</span>
                      <details className="text-xs text-ink-sub">
                        <summary className="cursor-pointer">Pod 标签</summary>
                        {Object.entries(row.labels).map(([k, v]) => (
                          <div key={k}>
                            {k}={v}
                          </div>
                        ))}
                        {Object.keys(row.labels).length === 0 ? '无标签' : null}
                      </details>
                      {row.workload.kind !== 'Pod' ? (
                        <span className="text-xs text-ink-sub">
                          {row.workload.kind} / {row.workload.name}
                        </span>
                      ) : null}
                      {row.hostNetwork ? (
                        <span className="text-xs text-warning">使用主机网络，策略效果不确定</span>
                      ) : onDiagnose ? (
                        <div className="flex flex-wrap">
                          {summary.ingress.active ? (
                            <Button type="link" size="small" onClick={() => onDiagnose({ to: row.workload })}>
                              诊断入站
                            </Button>
                          ) : null}
                          {summary.egress.active ? (
                            <Button type="link" size="small" onClick={() => onDiagnose({ from: row.workload })}>
                              诊断出站
                            </Button>
                          ) : null}
                        </div>
                      ) : null}
                      {compact && (
                        <div className="flex flex-wrap items-center gap-1 text-xs">
                          <span className="text-ink-weak">同时选中的其他策略</span>
                          {otherPolicies(row)}
                        </div>
                      )}
                    </div>
                  ),
                },
                {
                  title: '同时选中的其他策略',
                  key: 'policies',
                  hidden: compact,
                  render: (_, row) => otherPolicies(row),
                },
              ]}
            />
          </>
        ) : null}
      </div>
    </Section>
  )
}

function Source({ object }: Pick<ReaderProps, 'object'>) {
  return <CodeBlock wrap="anywhere">{stringify(object)}</CodeBlock>
}

export function PolicyReader(props: ReaderProps) {
  const { object, cluster, namespace } = props
  const metadata = asRecord(object.metadata)
  const ready = cluster && namespace && (!metadata.namespace || metadata.namespace === namespace)
  return (
    <div className="grid min-w-0 grid-cols-1 gap-4" data-testid="policy-reader">
      {object.spec ? (
        <>
          <PolicySummary object={object} />
          {ready ? (
            <TargetList key={asString(metadata.name)} {...props} />
          ) : (
            <Alert type="warning" showIcon title="无法确定策略范围，未查询关联对象" />
          )}
        </>
      ) : (
        <Alert type="warning" showIcon title="策略缺少规则定义，无法判断作用范围" />
      )}
      <Collapse size="small" items={[{ key: 'yaml', label: '查看策略 YAML', children: <Source object={object} /> }]} />
    </div>
  )
}
