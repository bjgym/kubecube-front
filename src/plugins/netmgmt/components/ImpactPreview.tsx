import { msg, useMessage } from '@/shell/i18n/messages'
import { Alert, Collapse, Descriptions, Space, Table, Typography } from 'antd'
import type { ReactNode } from 'react'
import { StatusBadge } from '@/shell/components/feedback.tsx'
import { Section } from '@/shell/components/primitives.tsx'
import { useCompactLayout } from '@/shell/use-media-query'
import { formatDigest, formatPorts, formatWorkload } from '../domain/format'
import { nodeId } from '../domain/paths'
import { externalChanges, externalPortLabel, interruptionCount, reviewedPath } from '../domain/write-state'
import { PolicySummary } from './PolicyReader'
import type { DiagnosisSeed, Operation, ConnectionChange, ExternalCIDRChange, ImpactResponse } from '../domain/types'
import { CoverageBanner } from './CoverageBanner'
import { JsonBlock } from './JsonBlock'

type Change = '移除' | '变化' | '新增'
function category(kind: Change) {
  return <StatusBadge tone={kind === '移除' ? 'danger' : kind === '变化' ? 'warning' : 'info'}>{msg(kind)}</StatusBadge>
}

function ChangeTable<Row extends object>({
  rows,
  rowKey,
  fields,
  minWidth,
}: {
  rows: Row[]
  rowKey: (row: Row) => string
  fields: { title: string; width?: number; value: (row: Row) => ReactNode }[]
  minWidth?: number
}) {
  // Leave space for the editor and preview panels around the 790px CIDR table.
  const compact = useCompactLayout(900)
  return (
    <Table<Row>
      rowKey={rowKey}
      size="small"
      pagination={{ pageSize: 8, hideOnSinglePage: true, showSizeChanger: false, simple: compact }}
      dataSource={rows}
      showHeader={!compact}
      tableLayout={compact ? 'fixed' : undefined}
      scroll={!compact && minWidth ? { x: minWidth } : undefined}
      columns={
        compact
          ? [
              {
                key: 'details',
                render: (_, row) => (
                  <dl className="m-0 grid grid-cols-1 gap-2 [overflow-wrap:anywhere]">
                    {fields.map(({ title, value }) => (
                      <div key={title}>
                        <dt className="text-xs text-ink-weak">{title}</dt>
                        <dd className="m-0">{value(row)}</dd>
                      </div>
                    ))}
                  </dl>
                ),
              },
            ]
          : fields.map(({ title, width, value }) => ({
              key: title,
              title,
              width,
              render: (_, row) => <span className="[overflow-wrap:anywhere]">{value(row)}</span>,
            }))
      }
    />
  )
}

export function ImpactPreview({
  preview,
  stale,
  blocks,
  operation,
  seed,
}: {
  preview: ImpactResponse
  stale: boolean
  blocks: string[]
  operation: Operation
  seed?: DiagnosisSeed
}) {
  const msg = useMessage()

  const { impact } = preview
  const compactAudit = useCompactLayout(620)
  const pairs = (kind: Change, rows: ConnectionChange[]) => rows.map((row) => ({ ...row, kind }))
  const relevance = (row: ConnectionChange) => {
    if (!seed?.from || !seed.to) return 0
    if (nodeId(seed.from) === nodeId(row.src) && nodeId(seed.to) === nodeId(row.dst)) return 2
    return row.src.namespace === seed.from.namespace && row.dst.namespace === seed.to.namespace ? 1 : 0
  }
  const connections = [...pairs('移除', impact.removed), ...pairs('变化', impact.changed), ...pairs('新增', impact.added)].sort(
    (a, b) => relevance(b) - relevance(a),
  )
  const external = (kind: Change, rows: ExternalCIDRChange[]) => externalChanges(rows).map((row) => ({ ...row, kind }))
  const externalRows = [
    ...external('移除', impact.externalCidrs.removed),
    ...external('变化', impact.externalCidrs.changed),
    ...external('新增', impact.externalCidrs.added),
  ]
  const compareProtocols = externalRows.some(({ before, after }) => new Set([...before, ...after].map((p) => p.protocol)).size > 1)
  type ExternalRow = (typeof externalRows)[number]
  const digestRows = [
    { label: msg('候选对象摘要'), value: preview.candidateDigest },
    { label: msg('有效对象摘要'), value: preview.effectiveCandidateDigest },
    { label: msg('提交对象摘要'), value: preview.commitObjectDigest },
    { label: msg('语义输入摘要'), value: preview.semanticInputDigest },
    { label: msg('影响结果摘要'), value: preview.impactDigest },
    { label: msg('目标 UID'), value: preview.targetUID },
    { label: msg('目标版本'), value: preview.targetResourceVersion },
    { label: msg('目标对象摘要'), value: preview.targetObjectDigest },
  ]
  const hasDiffs = connections.length + impact.intraWorkload.length + externalRows.length > 0
  const risk = interruptionCount(impact)
  const path = seed ? reviewedPath(impact, seed) : undefined
  return (
    <section className="grid min-w-0 grid-cols-1 gap-3" data-testid="impact-preview">
      {stale ? <Alert type="warning" showIcon title={msg('预览已过期，请重新预览后再提交。')} /> : null}
      {blocks.length ? (
        <Alert
          type="warning"
          showIcon
          title={msg('当前预览不能提交')}
          description={
            <ul className="m-0 pl-5">
              {blocks.map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
          }
        />
      ) : null}
      <Alert
        type={risk ? 'warning' : 'info'}
        showIcon
        title={
          hasDiffs
            ? msg('工作负载间新增放行 {{0}} 条，全部变化中可能中断 {{1}} 条', impact.added.length, risk)
            : msg('在当前分析范围内未发现连通性差异')
        }
        description={
          <Space wrap>
            <StatusBadge tone={impact.removed.length ? 'danger' : 'info'}>
              {msg('移除允许')} {impact.removed.length}
            </StatusBadge>
            <StatusBadge tone={impact.changed.length ? 'warning' : 'info'}>
              {msg('端口变化')} {impact.changed.length}
            </StatusBadge>
            <StatusBadge tone="info">
              {msg('新增允许')} {impact.added.length}
            </StatusBadge>
            <span>
              {msg('副本间变化')} {impact.intraWorkload.length}
            </span>
            <span>
              {msg('外部网段变化')} {externalRows.length}
            </span>
          </Space>
        }
      />
      {seed?.from && seed.to ? (
        <div className="flex flex-wrap items-baseline gap-2 break-all">
          <strong>
            {formatWorkload(seed.from)} → {formatWorkload(seed.to)} · {seed.protocol} {seed.port}
          </strong>
          {path ? (
            <>
              <StatusBadge tone={path.before ? 'success' : 'danger'}>{path.before ? msg('允许') : msg('拒绝')}</StatusBadge> →
              <StatusBadge tone={path.after ? 'success' : 'danger'}>{path.after ? msg('允许') : msg('拒绝')}</StatusBadge>
              {!path.after ? (
                <Typography.Text type="warning">{msg('预计仍会被拒绝，请核对来源出站和目标入站规则。')}</Typography.Text>
              ) : null}
            </>
          ) : (
            <Typography.Text type="secondary">{msg('预览没有给出这条路径的变化，提交后请复核。')}</Typography.Text>
          )}
        </div>
      ) : null}
      {connections.length ? (
        <Section title={msg('工作负载间的访问变化')}>
          <ChangeTable
            rowKey={(row) => JSON.stringify([row.src, row.dst])}
            minWidth={660}
            rows={connections}
            fields={[
              {
                title: msg('访问变化'),
                width: 116,
                value: (row) =>
                  row.kind === '变化' ? (
                    msg('端口变化')
                  ) : (
                    <StatusBadge tone={row.kind === '移除' ? 'danger' : 'success'}>
                      {row.kind === '移除' ? msg('允许 → 拒绝') : msg('拒绝 → 允许')}
                    </StatusBadge>
                  ),
              },
              { title: msg('来源'), value: (row) => formatWorkload(row.src) },
              { title: msg('目标'), value: (row) => formatWorkload(row.dst) },
              { title: msg('变更前允许'), value: (row) => formatPorts(row.before) },
              { title: msg('变更后允许'), value: (row) => formatPorts(row.after) },
            ]}
          />
        </Section>
      ) : null}
      {impact.intraWorkload.length ? (
        <Section title={msg('同一工作负载的副本间变化')}>
          <ChangeTable
            rowKey={(row) => formatWorkload(row.workload)}
            rows={impact.intraWorkload}
            fields={[
              { title: msg('工作负载'), value: (row) => formatWorkload(row.workload) },
              { title: msg('变更前允许'), value: (row) => formatPorts(row.before) },
              { title: msg('变更后允许'), value: (row) => formatPorts(row.after) },
            ]}
          />
        </Section>
      ) : null}
      {externalRows.length ? (
        <Section title={msg('外部网段变化')}>
          <ChangeTable
            rowKey={(row) => row.kind + row.key}
            minWidth={790}
            rows={externalRows}
            fields={[
              { title: msg('变化'), width: 80, value: (row) => category(row.kind) },
              {
                title: msg('工作负载'),
                value: (row) => (
                  <>
                    {formatWorkload(row.workload)} {row.hostNetwork ? <StatusBadge tone="warning">{msg('主机网络')}</StatusBadge> : null}
                  </>
                ),
              },
              {
                title: msg('方向'),
                width: 70,
                value: ({ direction }) =>
                  ['from', 'ingress'].includes(direction.toLowerCase())
                    ? msg('入站')
                    : ['to', 'egress'].includes(direction.toLowerCase())
                      ? msg('出站')
                      : direction,
              },
              { title: msg('网段'), value: (row) => row.cidrs.join(msg('、')) || '—' },
              ...(compareProtocols
                ? [
                    { title: msg('变更前允许'), value: (row: ExternalRow) => formatPorts(row.before) },
                    { title: msg('变更后允许'), value: (row: ExternalRow) => formatPorts(row.after) },
                  ]
                : [
                    {
                      title: msg('协议'),
                      width: 70,
                      value: ({ before, after }: ExternalRow) => {
                        const protocol = (before[0] ?? after[0])?.protocol
                        return protocol === '*' ? msg('全部') : protocol
                      },
                    },
                    {
                      title: msg('变更前允许端口'),
                      value: (row: ExternalRow) => externalPortLabel(row.before.flatMap((p) => p.ports ?? [])),
                    },
                    {
                      title: msg('变更后允许端口'),
                      value: (row: ExternalRow) => externalPortLabel(row.after.flatMap((p) => p.ports ?? [])),
                    },
                  ]),
            ]}
          />
        </Section>
      ) : null}
      <details className="min-w-0 rounded-md border border-line-soft p-3">
        <summary className="cursor-pointer font-medium">{msg('规则对照与回滚材料')}</summary>
        <div className="mt-3 grid min-w-0 grid-cols-1 gap-3">
          <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="grid min-w-0 content-start gap-2">
              <Typography.Text strong>{msg('变更前')}</Typography.Text>
              {preview.targetObject ? (
                <PolicySummary object={preview.targetObject} />
              ) : operation === 'create' ? (
                msg('尚无此策略')
              ) : (
                msg('未返回原对象')
              )}
            </div>
            <div className="grid min-w-0 content-start gap-2">
              <Typography.Text strong>{msg('变更后')}</Typography.Text>
              {preview.commitObject ? (
                <PolicySummary object={preview.commitObject} />
              ) : operation === 'delete' ? (
                msg('移除策略及其全部规则。删除最后一条限制可能扩大开放范围。')
              ) : (
                msg('未返回提交对象')
              )}
            </div>
          </div>
          <Typography.Text type="secondary">
            {operation === 'create'
              ? msg('如需撤回，可先核对最新对象和删除影响，再删除新策略。')
              : msg('请导出并保存原对象和版本。需要恢复时，先核对最新状态，再按原规则重新预览。')}
          </Typography.Text>
        </div>
      </details>
      <Typography.Text type="secondary">
        {msg('结果由集群配置推导，未测量实际流量。提交前服务端会重新核对策略与分析输入。')}
      </Typography.Text>
      <Collapse
        size="small"
        items={[
          {
            key: 'coverage',
            label: msg('覆盖与准入检查'),
            children: <CoverageBanner coverage={preview.coverage} admission={preview.admission} title={msg('写入前覆盖检查')} />,
          },
          {
            key: 'audit',
            label: msg('变更前后对象与审计摘要'),
            children: (
              <div className="grid min-w-0 grid-cols-1 gap-2 [overflow-wrap:anywhere]">
                {preview.targetObject ? <JsonBlock title={msg('变更前对象')} value={preview.targetObject} /> : null}
                {preview.commitObject ? <JsonBlock title={msg('预计提交对象')} value={preview.commitObject} /> : null}
                <Descriptions
                  bordered
                  size="small"
                  column={compactAudit ? 1 : { xs: 1, md: 2 }}
                  layout={compactAudit ? 'vertical' : 'horizontal'}
                  items={digestRows
                    .filter((row) => row.value)
                    .map((row) => ({
                      key: row.label,
                      label: row.label,
                      children: (
                        <span title={row.value} className="break-all">
                          {formatDigest(row.value)}
                        </span>
                      ),
                    }))}
                />
              </div>
            ),
          },
        ]}
      />
    </section>
  )
}
