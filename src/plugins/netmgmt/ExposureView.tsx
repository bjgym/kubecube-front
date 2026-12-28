import { useMessage } from '@/shell/i18n/messages'
import { Alert, Button, Input, Segmented, Select, Table, Tooltip } from 'antd'
import { ArrowRight, CircleHelp, RefreshCw, Search } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { StatusBadge } from '@/shell/components/feedback'
import { useCompactLayout } from '@/shell/use-media-query'
import type { ApiClient, AnalysisQuery } from './domain/api'
import { exposureGroups, exposureRows, type ExposureFilter, type ExposureRow } from './domain/exposure'
import { formatExposureEntry, formatWorkload } from './domain/format'
import { classifyFailure } from './domain/reasons'
import type { DiagnosisSeed } from './domain/types'
import { StateBlock } from './components/StateBlock'
import { CoverageBanner } from './components/CoverageBanner'

interface ExposureProps {
  api: ApiClient
  cluster: string
  namespace?: string
  onFilter: (next: ExposureFilter) => void
}

function useExposure({ api, cluster, namespace }: ExposureProps) {
  const query: AnalysisQuery = namespace ? { scope: 'namespace', namespace } : { scope: 'cluster' }
  const response = useQuery({
    queryKey: ['netmgmt', 'exposure', cluster, query.scope, query.namespace],
    queryFn: ({ signal }) => api.exposure(cluster, query, signal),
    staleTime: 30_000,
    retry: false,
  })
  const rows = useMemo(() => exposureRows(response.data), [response.data])
  const groups = useMemo(() => exposureGroups(rows), [rows])
  return { response, rows, groups }
}

export function NetworkOverview(props: ExposureProps) {
  const msg = useMessage()

  const { response, groups } = useExposure(props)
  if (response.isError)
    return (
      <Alert
        type="warning"
        showIcon
        title={msg('工作负载暴露统计暂不可用')}
        description={classifyFailure(response.error).message}
        action={
          <Button size="small" onClick={() => void response.refetch()}>
            {msg('重试')}
          </Button>
        }
      />
    )
  return (
    <section aria-label={msg('网络概览')} className="@container min-w-0" data-testid="network-overview">
      <div className="grid grid-cols-2 gap-2 @min-[580px]:grid-cols-4">
        {groups
          .filter((g) => g.value !== 'all' && g.value !== 'hostNetwork')
          .map(({ value, label, count, description }) => (
            <button
              type="button"
              key={value}
              onClick={() => props.onFilter(value)}
              className="group flex cursor-pointer flex-col rounded-md border border-solid border-line bg-surface p-3 text-left hover:border-brand hover:bg-hover"
            >
              <span className="flex w-full items-center justify-between gap-2 text-sm text-ink-weak">
                {label}
                <ArrowRight size={14} />
              </span>
              <strong
                className={`my-1 block font-num text-xl ${count && value === 'open' ? 'text-danger' : count && value !== 'both' ? 'text-warning' : 'text-ink'}`}
              >
                {response.data ? count : '…'}
              </strong>
              <span className="hidden text-xs leading-5 text-ink-sub @min-[760px]:block">{description}</span>
            </button>
          ))}
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-ink-sub">
        <span>
          {props.namespace || msg('全部命名空间')} {msg('· 按工作负载统计，各项可能重叠')}
        </span>
        {response.data && response.data.coverage.status !== 'complete' ? (
          <StatusBadge tone="warning">{msg('仅统计可见对象')}</StatusBadge>
        ) : null}
        <Tooltip title={msg('只统计当前快照中的标准网络策略。选中工作负载的策略仍可能允许所有访问。')}>
          <CircleHelp size={14} aria-label={msg('统计口径')} tabIndex={0} />
        </Tooltip>
      </div>
    </section>
  )
}

export function ExposureView(
  props: ExposureProps & { filter: ExposureFilter; onDiagnose: (seed: DiagnosisSeed) => void; onPolicies: (namespace: string) => void },
) {
  const msg = useMessage()

  const { filter, onFilter, onDiagnose, onPolicies, namespace } = props
  const { response, rows, groups } = useExposure(props)
  const [search, setSearch] = useState('')
  const compact = useCompactLayout(730)
  const current = groups.find((g) => g.value === filter)!
  const visible = rows.filter(
    (row) => current.matches(row) && formatWorkload(row.workload).toLowerCase().includes(search.trim().toLowerCase()),
  )
  const options = groups.map((g) => ({ value: g.value, label: g.label + ' ' + (response.data ? g.count : '…') }))
  const actions = (row: ExposureRow) => (
    <div className="flex flex-wrap gap-1">
      <Button size="small" onClick={() => onDiagnose({ to: row.workload })}>
        {msg('查入站')}
      </Button>
      <Button size="small" onClick={() => onDiagnose({ from: row.workload })}>
        {msg('查出站')}
      </Button>
      <Button size="small" type="link" onClick={() => onPolicies(row.workload.namespace)}>
        {msg('空间策略')}
      </Button>
    </div>
  )
  const identity = (row: ExposureRow) => (
    <div className="grid min-w-0 grid-cols-1 justify-items-start gap-1">
      <strong>{row.workload.name}</strong>
      <span className="text-xs text-ink-sub">
        {row.workload.namespace} · {row.workload.kind}
      </span>
      {row.hostNetwork ? <StatusBadge tone="warning">{msg('主机网络')}</StatusBadge> : null}
    </div>
  )
  return (
    <section className="grid min-w-0 grid-cols-1 gap-3" data-testid="exposure-view">
      <div className="flex flex-wrap items-center gap-2">
        {compact ? (
          <Select aria-label={msg('暴露面筛选')} className="min-w-0 flex-1" value={filter} options={options} onChange={onFilter} />
        ) : (
          <Segmented value={filter} options={options} onChange={onFilter} />
        )}
        <Button
          className="ml-auto"
          size="small"
          icon={<RefreshCw size={14} />}
          loading={response.isFetching}
          onClick={() => void response.refetch()}
        >
          {msg('刷新')}
        </Button>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm text-ink-weak">
          {namespace || msg('全部命名空间')} · {current.description}
        </span>
        <div className={compact ? 'w-full' : 'w-60 max-w-full'}>
          <Input
            allowClear
            prefix={<Search size={14} />}
            placeholder={msg('搜索工作负载或命名空间')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>
      {response.data ? <CoverageBanner coverage={response.data.coverage} /> : null}
      {response.error && response.data ? <Alert type="warning" showIcon title={msg('刷新失败，当前显示上次分析结果')} /> : null}
      <StateBlock
        loading={response.isLoading}
        error={response.error && !response.data ? classifyFailure(response.error) : null}
        empty={!visible.length}
        emptyText={msg('当前条件下没有工作负载')}
        onRetry={() => void response.refetch()}
      >
        <Table<ExposureRow>
          rowKey={(row) => formatWorkload(row.workload)}
          size="small"
          className="[overflow-wrap:anywhere]"
          tableLayout="fixed"
          pagination={{ pageSize: 15, hideOnSinglePage: true, showSizeChanger: false, simple: compact }}
          dataSource={visible}
          columns={
            compact
              ? [
                  {
                    title: msg('工作负载与暴露方向'),
                    render: (_, row) => (
                      <div className="grid min-w-0 grid-cols-1 gap-2">
                        {identity(row)}
                        <ExposureCell row={row} ingress compact />
                        <ExposureCell row={row} compact />
                        {actions(row)}
                      </div>
                    ),
                  },
                ]
              : [
                  { title: msg('工作负载'), render: (_, row) => identity(row) },
                  { title: msg('入站来源'), render: (_, row) => <ExposureCell row={row} ingress /> },
                  { title: msg('出站目标'), render: (_, row) => <ExposureCell row={row} /> },
                  { title: msg('排查'), width: 202, render: (_, row) => actions(row) },
                ]
          }
        />
      </StateBlock>
    </section>
  )
}

function ExposureCell({ row, ingress = false, compact }: { row: ExposureRow; ingress?: boolean; compact?: boolean }) {
  const msg = useMessage()

  const protectedDirection = ingress ? row.ingressProtected : row.egressProtected
  const entries = ingress ? row.ingressExposure : row.egressExposure
  const uncertain = ingress ? row.ingressUnknown : row.egressUnknown
  return (
    <div className="grid min-w-0 grid-cols-1 gap-1">
      <div className="flex flex-wrap items-center gap-2">
        {compact ? <strong>{ingress ? msg('入站') : msg('出站')}</strong> : null}
        {row.missing ? null : (
          <StatusBadge tone={protectedDirection ? 'info' : 'warning'}>{protectedDirection ? msg('已有策略') : msg('缺少策略')}</StatusBadge>
        )}
      </div>
      {entries.map((entry, index) => (
        <div key={index} className={entry.entireCluster ? 'text-danger' : 'text-ink'}>
          {formatExposureEntry(entry)}
        </div>
      ))}
      {uncertain ? (
        <span className="text-warning">
          {row.hostNetwork ? msg('使用主机网络，无法判断') : entries.length ? msg('仅显示部分暴露范围') : msg('输入不完整，无法判断')}
        </span>
      ) : !entries.length ? (
        <span className="text-ink-weak">{msg('可见范围内未发现潜在暴露')}</span>
      ) : null}
    </div>
  )
}
