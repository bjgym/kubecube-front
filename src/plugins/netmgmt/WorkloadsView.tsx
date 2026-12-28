import { useMessage } from '@/shell/i18n/messages'
import { Alert, Button, Collapse, Input, Table, Tag } from 'antd'
import { ArrowLeft, LogIn, LogOut, Search } from 'lucide-react'
import { useMemo, useState } from 'react'
import { StatusBadge } from '@/shell/components/feedback'
import { Section } from '@/shell/components/primitives'
import { useCompactLayout } from '@/shell/use-media-query'
import { AccessPath, Endpoint } from './components/AccessPath'
import { StateBlock } from './components/StateBlock'
import { groupWorkloads, policiesForWorkload, summarizeAccess, type Direction } from './domain/inventory'
import { nodeId } from './domain/paths'
import type { DiagnosisSeed, NamespaceInfo, PolicyListItem, PolicyRef, WorkloadItem } from './domain/types'

interface Props {
  items: WorkloadItem[]
  namespaces: NamespaceInfo[]
  policies: PolicyListItem[]
  loading: boolean
  unavailable: Set<string>
  onInspect: (ref: PolicyRef) => void
  onDiagnose: (seed: DiagnosisSeed) => void
}

export function WorkloadsView({ items, namespaces, policies, loading, unavailable, onInspect, onDiagnose }: Props) {
  const msg = useMessage()

  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState('')
  const compact = useCompactLayout(790)
  const narrow = useCompactLayout(340)
  const groups = useMemo(() => groupWorkloads(items, namespaces), [items, namespaces])
  const rows = useMemo(() => {
    const byNamespace = new Map<string, PolicyListItem[]>()
    for (const policy of policies) {
      if (!byNamespace.has(policy.namespace)) byNamespace.set(policy.namespace, [])
      byNamespace.get(policy.namespace)!.push(policy)
    }
    return items.map((item) => {
      const { namespace } = item.workload
      const related = policiesForWorkload(item, byNamespace.get(namespace) ?? [])
      return {
        ...item,
        ...related,
        host: item.pods.some((p) => p.hostNetwork),
        incomplete: related.incomplete || unavailable.has(namespace),
      }
    })
  }, [items, policies, unavailable])
  type Row = (typeof rows)[number]
  const current = rows.find((row) => nodeId(row.workload) === selected)
  const filter = search.trim().toLowerCase()
  const visible = rows.filter(
    (row) =>
      !filter ||
      nodeId(row.workload).toLowerCase().includes(filter) ||
      row.pods.some(
        (p) => p.name.includes(filter) || Object.entries(p.labels).some((pair) => pair.join('=').toLowerCase().includes(filter)),
      ),
  )
  const status = (row: Row, d: Direction) => {
    const entries = row[d]
    if (row.incomplete || row.host) return <StatusBadge tone="warning">{row.host ? msg('主机网络') : msg('待确认')}</StatusBadge>
    if (!entries.length) return <span className="text-ink-sub">{msg('未设置限制')}</span>
    const n = new Set(entries.flatMap((e) => e.pods)).size
    return (
      <span>
        {entries.length} {msg('条策略')}
        {n !== row.pods.length ? (
          <span className="ml-1 text-ink-weak">
            {msg('部分副本')} {n}/{row.pods.length}
          </span>
        ) : null}
      </span>
    )
  }
  const details = (row: Row) => (
    <Button type="link" size="small" onClick={() => setSelected(nodeId(row.workload))}>
      {msg('查看策略')}
    </Button>
  )
  const identity = (row: Row) => (
    <div className="grid min-w-0 grid-cols-1 gap-1">
      <button
        type="button"
        className="w-fit max-w-full cursor-pointer border-0 bg-transparent p-0 text-left text-info"
        onClick={() => setSelected(nodeId(row.workload))}
      >
        <Endpoint name={row.workload.name} target />
      </button>
      <div className="flex flex-wrap gap-x-2 text-xs text-ink-sub [overflow-wrap:anywhere]">
        <span>{row.workload.namespace}</span>
        <span>{row.workload.kind}</span>
        <span>
          {row.pods.length} {msg('个 Pod')}
        </span>
      </div>
      {compact ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          <span>
            {msg('入站')} {status(row, 'ingress')}
          </span>
          <span>
            {msg('出站')} {status(row, 'egress')}
          </span>
          <span className="ml-auto">{details(row)}</span>
        </div>
      ) : null}
    </div>
  )
  if (current) {
    const { workload, pods } = current
    const direction = (d: Direction) => {
      const incoming = d === 'ingress'
      return (
        <Section
          title={incoming ? msg('入站 · 谁能访问它') : msg('出站 · 它能访问谁')}
          extra={
            <Button
              size="small"
              icon={incoming ? <LogIn size={14} /> : <LogOut size={14} />}
              onClick={() => onDiagnose(incoming ? { to: workload } : { from: workload })}
            >
              {incoming ? msg('检查入站连接') : msg('检查出站连接')}
            </Button>
          }
        >
          {!current[d].length ? (
            <span className="text-ink-sub">
              {current.incomplete ? msg('无法完整读取适用策略。') : msg('没有标准策略选中这些 Pod 的这一方向。')}
            </span>
          ) : null}
          {current[d].map(({ policy, pods: matched }) => {
            const summary = summarizeAccess(policy, groups)
            return (
              <div key={policy.name} className="grid min-w-0 grid-cols-1 gap-2 border-t border-line-soft py-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="link"
                    size="small"
                    className="!h-auto max-w-full !whitespace-normal !px-0 text-left [overflow-wrap:anywhere]"
                    onClick={() => onInspect({ namespace: policy.namespace, name: policy.name })}
                  >
                    {policy.name}
                  </Button>
                  <span className="text-xs text-ink-sub">
                    {msg('匹配')} {matched.length}/{pods.length} {msg('个 Pod ·')} {summary.target}
                  </span>
                </div>
                {summary.lines
                  .filter((l) => l.direction === d)
                  .map((line, i) => (
                    <div className="flex min-w-0 flex-wrap items-center gap-2" key={i}>
                      <AccessPath line={line} />
                      <span className="text-xs">{line.ports.join(' ' + msg('或') + ' ')}</span>
                      {line.seed ? (
                        <Button
                          type="link"
                          size="small"
                          onClick={() => onDiagnose({ ...line.seed, ...(incoming ? { to: workload } : { from: workload }) })}
                        >
                          {msg('检查此连接')}
                        </Button>
                      ) : null}
                    </div>
                  ))}
              </div>
            )
          })}
        </Section>
      )
    }
    return (
      <section className="grid min-w-0 grid-cols-1 gap-3 [overflow-wrap:anywhere]" data-testid="workload-detail">
        <div className="flex flex-wrap items-center gap-2">
          <Button icon={<ArrowLeft size={14} />} type="text" onClick={() => setSelected('')}>
            {msg('返回工作负载')}
          </Button>
          <Endpoint target name={workload.name} />
          <span className="text-ink-sub">
            {workload.namespace} · {workload.kind}
          </span>
        </div>
        {current.incomplete || current.host ? (
          <Alert
            type="warning"
            showIcon
            title={
              current.host ? msg('部分 Pod 使用主机网络，请核对网络插件的处理方式。') : msg('适用策略读取不完整，以下仅显示已确认的规则。')
            }
          />
        ) : null}
        <Collapse
          size="small"
          items={[
            {
              key: 'pods',
              label: pods.length + (narrow ? ' ' + msg('个 Pod · 标签与端口') : ' ' + msg('个 Pod · 标签与容器端口')),
              children: pods.map((p) => (
                <div className="mb-2 grid min-w-0 grid-cols-1 gap-1" key={p.name}>
                  <strong className="break-all">
                    {p.name}
                    {p.hostNetwork ? ' ' + msg('· 主机网络') : ''}
                  </strong>
                  <div className="flex min-w-0 flex-wrap gap-1">
                    {Object.entries(p.labels).map(([k, v]) => (
                      <Tag key={k} className="!me-0 max-w-full !whitespace-normal [overflow-wrap:anywhere]">
                        {k}={v}
                      </Tag>
                    ))}
                    {!Object.keys(p.labels).length ? msg('无标签') : null}
                  </div>
                  <span className="text-xs text-ink-sub">
                    {p.containerPorts.map((port) => [port.name, port.protocol, port.port].filter(Boolean).join(' ')).join(msg('、')) ||
                      msg('未声明容器端口')}
                  </span>
                </div>
              )),
            },
          ]}
        />
        {direction('ingress')}
        {direction('egress')}
        <span className="text-xs text-ink-sub">{msg('同方向的许可按 Pod 合并。检查连接时还会核对另一端的策略。')}</span>
      </section>
    )
  }
  return (
    <section data-testid="workloads-view" className="grid min-w-0 grid-cols-1 gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Input
          allowClear
          className="max-w-sm"
          prefix={<Search size={14} />}
          aria-label={msg('搜索工作负载')}
          placeholder={narrow ? msg('搜索工作负载') : msg('工作负载、命名空间、Pod 或标签')}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <span className="text-xs text-ink-sub">
          {msg('按实际 Pod 的直接属主归组 ·')} {visible.length} {msg('个工作负载')}
        </span>
      </div>
      <StateBlock
        loading={loading && !items.length}
        loadingText={msg('正在读取工作负载')}
        empty={!visible.length}
        emptyText={filter ? msg('没有匹配的工作负载') : msg('当前范围没有可见的工作负载')}
        minHeight={160}
      >
        <Table<Row>
          rowKey={(r) => nodeId(r.workload)}
          size="small"
          tableLayout="fixed"
          dataSource={visible}
          pagination={{ pageSize: 20, showSizeChanger: false, hideOnSinglePage: true, simple: compact }}
          columns={[
            { title: msg('工作负载'), key: 'workload', render: (_, r) => identity(r) },
            { title: msg('入站'), key: 'in', hidden: compact, width: '22%', render: (_, r) => status(r, 'ingress') },
            { title: msg('出站'), key: 'out', hidden: compact, width: '22%', render: (_, r) => status(r, 'egress') },
            {
              title: msg('操作'),
              key: 'check',
              hidden: compact,
              width: 92,
              render: (_, r) => details(r),
            },
          ]}
        />
      </StateBlock>
    </section>
  )
}
