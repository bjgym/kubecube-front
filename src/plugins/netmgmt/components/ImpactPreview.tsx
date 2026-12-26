import { Alert, Collapse, Descriptions, Space, Table, Typography } from 'antd'
import { StatusBadge } from '@/shell/components/feedback.tsx'
import { Section } from '@/shell/components/primitives.tsx'
import { formatDigest, formatPorts, formatWorkload } from '../domain/format'
import { externalPortLabel } from '../domain/write-state'
import type { ConnectionChange, ExternalCIDRChange, ImpactResponse } from '../domain/types'
import { CoverageBanner } from './CoverageBanner'
import { JsonBlock } from './JsonBlock'

type Change = '移除' | '变化' | '新增'
function category(kind: Change) {
  return <StatusBadge tone={kind === '移除' ? 'danger' : kind === '变化' ? 'warning' : 'info'}>{kind}</StatusBadge>
}
const pagination = { pageSize: 8, hideOnSinglePage: true, showSizeChanger: false }

export function ImpactPreview({ preview, stale, blocks }: { preview: ImpactResponse; stale: boolean; blocks: string[] }) {
  const { impact } = preview
  const pairs = (kind: Change, rows: ConnectionChange[]) => rows.map((row) => ({ ...row, kind }))
  const connections = [...pairs('移除', impact.removed), ...pairs('变化', impact.changed), ...pairs('新增', impact.added)]
  const external = (kind: Change, rows: ExternalCIDRChange[]) => rows.map((row) => ({ ...row, kind }))
  const externalRows = [
    ...external('移除', impact.externalCidrs.removed),
    ...external('变化', impact.externalCidrs.changed),
    ...external('新增', impact.externalCidrs.added),
  ]
  const digestRows = [
    { label: '候选对象摘要', value: preview.candidateDigest },
    { label: '有效对象摘要', value: preview.effectiveCandidateDigest },
    { label: '提交对象摘要', value: preview.commitObjectDigest },
    { label: '语义输入摘要', value: preview.semanticInputDigest },
    { label: '影响结果摘要', value: preview.impactDigest },
    { label: '目标 UID', value: preview.targetUID },
    { label: '目标版本', value: preview.targetResourceVersion },
    { label: '目标对象摘要', value: preview.targetObjectDigest },
  ]
  const hasDiffs = connections.length + impact.intraWorkload.length + externalRows.length > 0
  const risk = impact.removed.length > 0 || impact.changed.length > 0 || impact.intraWorkload.length > 0 || externalRows.length > 0
  return (
    <section className="grid min-w-0 grid-cols-1 gap-3" data-testid="impact-preview">
      {stale ? <Alert type="warning" showIcon title="预览已过期，请重新预览后再提交。" /> : null}
      {blocks.length ? (
        <Alert
          type="warning"
          showIcon
          title="当前预览不能提交"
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
        title={hasDiffs ? (risk ? '请先核对可能中断的连接和端口变化' : '请核对新增的访问范围') : '在当前分析范围内未发现连通性差异'}
        description={
          <Space wrap>
            <StatusBadge tone={impact.removed.length ? 'danger' : 'info'}>移除允许 {impact.removed.length}</StatusBadge>
            <StatusBadge tone={impact.changed.length ? 'warning' : 'info'}>端口变化 {impact.changed.length}</StatusBadge>
            <StatusBadge tone="info">新增允许 {impact.added.length}</StatusBadge>
            <span>副本间变化 {impact.intraWorkload.length}</span>
            <span>外部网段变化 {externalRows.length}</span>
          </Space>
        }
      />
      {connections.length ? (
        <Section title="工作负载间的访问变化">
          <Table
            rowKey={(row) => JSON.stringify([row.src, row.dst])}
            size="small"
            pagination={pagination}
            scroll={{ x: 660 }}
            dataSource={connections}
            columns={[
              { title: '变化', key: 'change', width: 80, render: (_, row) => category(row.kind) },
              { title: '来源', key: 'src', render: (_, row) => formatWorkload(row.src) },
              { title: '目标', key: 'dst', render: (_, row) => formatWorkload(row.dst) },
              { title: '变更前允许', key: 'before', render: (_, row) => formatPorts(row.before) },
              { title: '变更后允许', key: 'after', render: (_, row) => formatPorts(row.after) },
            ]}
          />
        </Section>
      ) : null}
      {impact.intraWorkload.length ? (
        <Section title="同一工作负载的副本间变化">
          <Table
            rowKey={(row) => formatWorkload(row.workload)}
            size="small"
            pagination={pagination}
            dataSource={impact.intraWorkload}
            columns={[
              { title: '工作负载', key: 'workload', render: (_, row) => formatWorkload(row.workload) },
              { title: '变更前允许', key: 'before', render: (_, row) => formatPorts(row.before) },
              { title: '变更后允许', key: 'after', render: (_, row) => formatPorts(row.after) },
            ]}
          />
        </Section>
      ) : null}
      {externalRows.length ? (
        <Section title="外部网段变化">
          <Table
            rowKey={(row) => JSON.stringify([row.kind, row.workload, row.direction, row.protocol, row.cidrs])}
            size="small"
            pagination={pagination}
            scroll={{ x: 790 }}
            dataSource={externalRows}
            columns={[
              { title: '变化', key: 'change', width: 80, render: (_, row) => category(row.kind) },
              {
                title: '工作负载',
                key: 'workload',
                render: (_, row) => (
                  <>
                    {formatWorkload(row.workload)} {row.hostNetwork ? <StatusBadge tone="warning">主机网络</StatusBadge> : null}
                  </>
                ),
              },
              {
                title: '方向',
                dataIndex: 'direction',
                width: 70,
                render: (value: string) =>
                  ['from', 'ingress'].includes(value.toLowerCase())
                    ? '入站'
                    : ['to', 'egress'].includes(value.toLowerCase())
                      ? '出站'
                      : value,
              },
              { title: '网段', key: 'cidrs', render: (_, row) => row.cidrs.join('、') || '—' },
              { title: '协议', dataIndex: 'protocol', width: 70, render: (value: string) => (value === '*' ? '全部' : value) },
              { title: '变更前允许端口', key: 'before', render: (_, row) => externalPortLabel(row.beforePorts) },
              { title: '变更后允许端口', key: 'after', render: (_, row) => externalPortLabel(row.afterPorts) },
            ]}
          />
        </Section>
      ) : null}
      <Typography.Text type="secondary">结果由集群配置推导，未测量实际流量。提交前服务端会重新核对策略与分析输入。</Typography.Text>
      <Collapse
        size="small"
        items={[
          {
            key: 'coverage',
            label: '覆盖与准入检查',
            children: <CoverageBanner coverage={preview.coverage} admission={preview.admission} title="写入前覆盖检查" />,
          },
          {
            key: 'audit',
            label: '变更前后对象与审计摘要',
            children: (
              <div className="grid gap-2">
                {preview.targetObject ? <JsonBlock title="变更前对象" value={preview.targetObject} /> : null}
                {preview.commitObject ? <JsonBlock title="预计提交对象" value={preview.commitObject} /> : null}
                <Descriptions
                  bordered
                  size="small"
                  column={{ xs: 1, md: 2 }}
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
