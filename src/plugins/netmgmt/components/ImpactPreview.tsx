import { Alert, Collapse, Descriptions, Space, Table, Tag, Typography } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { StatusBadge } from '@/shell/components/feedback.tsx'
import { Section } from '@/shell/components/primitives.tsx'
import { writeBlockReasons } from '../domain/coverage'
import { formatDigest, formatPorts, formatWorkload } from '../domain/format'
import type { ConnectionChange, ExternalCIDRChange, ImpactResponse, IntraWorkloadChange } from '../domain/types'
import { CoverageBanner } from './CoverageBanner'
import { JsonBlock } from './JsonBlock'

interface ExternalRow extends ExternalCIDRChange {
  kind: '新增' | '移除' | '变化'
}

function connectionColumns(extra: ColumnsType<ConnectionChange>[number]): ColumnsType<ConnectionChange> {
  return [
    { title: '来源', key: 'src', render: (_value, row) => formatWorkload(row.src) },
    { title: '目标', key: 'dst', render: (_value, row) => formatWorkload(row.dst) },
    extra,
  ]
}

export function ImpactPreview({ preview, stale }: { preview: ImpactResponse; stale?: boolean }) {
  const blocks = writeBlockReasons(preview.coverage, preview.admission)
  const externalRows: ExternalRow[] = [
    ...preview.impact.externalCidrs.added.map((item) => ({ ...item, kind: '新增' as const })),
    ...preview.impact.externalCidrs.removed.map((item) => ({ ...item, kind: '移除' as const })),
    ...preview.impact.externalCidrs.changed.map((item) => ({ ...item, kind: '变化' as const })),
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
  const hasDiffs =
    preview.impact.added.length +
      preview.impact.removed.length +
      preview.impact.changed.length +
      preview.impact.intraWorkload.length +
      externalRows.length >
    0

  return (
    <section className="grid gap-4" data-testid="impact-preview">
      {stale ? <Alert type="warning" showIcon message="候选对象已修改，当前预览已过期，请重新预览后再写入。" /> : null}
      <CoverageBanner coverage={preview.coverage} admission={preview.admission} title="写入前覆盖检查" />
      {blocks.length ? (
        <Alert
          type="warning"
          showIcon
          message="当前预览不能写入"
          description={
            <ul className="m-0 pl-5">
              {blocks.map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
          }
        />
      ) : null}
      <Space size={[6, 6]} wrap>
        <Tag>连通对差异 {preview.impact.added.length + preview.impact.removed.length + preview.impact.changed.length}</Tag>
        <Tag>同一工作负载内差异 {preview.impact.intraWorkload.length}</Tag>
        <Tag>外部 CIDR 差异 {externalRows.length}</Tag>
      </Space>

      {!hasDiffs ? <Typography.Text type="secondary">未检测到连通性差异。</Typography.Text> : null}
      {preview.impact.added.length ? (
        <DiffSection title="新增允许的连通对" empty="无">
          <Table
            rowKey={(row) => `${formatWorkload(row.src)}-${formatWorkload(row.dst)}`}
            size="small"
            pagination={false}
            dataSource={preview.impact.added}
            columns={connectionColumns({
              title: '新增允许端口',
              key: 'after',
              render: (_value, row) => formatPorts(row.after),
            })}
          />
        </DiffSection>
      ) : null}
      {preview.impact.removed.length ? (
        <DiffSection title="移除的允许连通对" empty="无">
          <Table
            rowKey={(row) => `${formatWorkload(row.src)}-${formatWorkload(row.dst)}`}
            size="small"
            pagination={false}
            dataSource={preview.impact.removed}
            columns={connectionColumns({
              title: '移除前允许端口',
              key: 'before',
              render: (_value, row) => formatPorts(row.before),
            })}
          />
        </DiffSection>
      ) : null}
      {preview.impact.changed.length ? (
        <DiffSection title="端口变化的连通对" empty="无">
          <Table
            rowKey={(row) => `${formatWorkload(row.src)}-${formatWorkload(row.dst)}`}
            size="small"
            pagination={false}
            dataSource={preview.impact.changed}
            columns={connectionColumns({
              title: '端口变化',
              key: 'change',
              render: (_value, row) => `${formatPorts(row.before)} → ${formatPorts(row.after)}`,
            })}
          />
        </DiffSection>
      ) : null}
      {preview.impact.intraWorkload.length ? (
        <DiffSection title="同一工作负载内差异" empty="无">
          <Table<IntraWorkloadChange>
            rowKey={(row) => formatWorkload(row.workload)}
            size="small"
            pagination={false}
            dataSource={preview.impact.intraWorkload}
            columns={[
              { title: '工作负载', key: 'workload', render: (_value, row) => formatWorkload(row.workload) },
              { title: '变化前', key: 'before', render: (_value, row) => formatPorts(row.before) },
              { title: '变化后', key: 'after', render: (_value, row) => formatPorts(row.after) },
            ]}
          />
        </DiffSection>
      ) : null}
      {externalRows.length ? (
        <DiffSection title="外部 CIDR 差异" empty="无">
          <Table<ExternalRow>
            rowKey={(row) => `${row.kind}-${formatWorkload(row.workload)}-${row.direction}-${row.protocol}`}
            size="small"
            pagination={false}
            scroll={{ x: 900 }}
            dataSource={externalRows}
            columns={[
              {
                title: '变化',
                dataIndex: 'kind',
                width: 80,
                render: (kind: ExternalRow['kind']) => (
                  <StatusBadge tone={kind === '新增' ? 'success' : kind === '移除' ? 'danger' : 'warning'}>{kind}</StatusBadge>
                ),
              },
              { title: '工作负载', key: 'workload', render: (_value, row) => formatWorkload(row.workload) },
              { title: '方向', dataIndex: 'direction', width: 80 },
              { title: 'CIDR', key: 'cidrs', render: (_value, row) => row.cidrs.join('、') || '—' },
              { title: '协议', dataIndex: 'protocol', width: 80 },
              {
                title: '变化前端口',
                key: 'before',
                render: (_value, row) =>
                  formatPorts([{ protocol: row.protocol, allPorts: row.beforePorts.length === 0, ports: row.beforePorts }]),
              },
              {
                title: '变化后端口',
                key: 'after',
                render: (_value, row) =>
                  formatPorts([{ protocol: row.protocol, allPorts: row.afterPorts.length === 0, ports: row.afterPorts }]),
              },
              {
                title: 'hostNetwork',
                dataIndex: 'hostNetwork',
                width: 110,
                render: (value: boolean) => (value ? <StatusBadge tone="danger">是</StatusBadge> : '否'),
              },
            ]}
          />
        </DiffSection>
      ) : null}
      <Collapse
        size="small"
        items={[
          {
            key: 'audit',
            label: '审计详情（摘要、目标身份与回滚数据）',
            children: (
              <>
                <Section title="摘要与目标身份">
                  <Descriptions
                    bordered
                    size="small"
                    column={{ xs: 1, md: 2 }}
                    items={digestRows.map((row) => ({
                      key: row.label,
                      label: row.label,
                      children: <span className="break-all">{formatDigest(row.value)}</span>,
                    }))}
                  />
                </Section>
                <Section title="预览对象" className="mt-4 grid gap-2">
                  <JsonBlock title="提交对象 commitObject" value={preview.commitObject} />
                  {preview.targetObject ? (
                    <JsonBlock title="变更前对象 targetObject（请保存以便回滚）" value={preview.targetObject} />
                  ) : (
                    <Typography.Text type="secondary">创建操作没有变更前对象。</Typography.Text>
                  )}
                </Section>
              </>
            ),
          },
        ]}
      />
    </section>
  )
}

function DiffSection({ title, empty, children }: { title: string; empty: string; children: ReactElementLike }) {
  return <Section title={title}>{children || <Typography.Text type="secondary">{empty}</Typography.Text>}</Section>
}

type ReactElementLike = React.ReactElement
