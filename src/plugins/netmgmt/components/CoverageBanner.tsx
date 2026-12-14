import { Alert, Button, Descriptions, Modal, Space, Table, Tag, Tooltip, Typography } from 'antd'
import { Info } from 'lucide-react'
import { useState } from 'react'
import { StatusBadge, alertTypeOf, toneTagColor } from '@/shell/components/feedback.tsx'
import { Section } from '@/shell/components/primitives.tsx'
import {
  apiStateBlocksWrite,
  apiStateLabel,
  coverageFacts,
  coverageLabel,
  coverageSummary,
  coverageTone,
  writeBlockReasons,
  type TagTone,
} from '../domain/coverage'
import type { Admission, Capabilities, Coverage } from '../domain/types'

/**
 * The shell owns the tag palette. This file used to keep its own `TagTone` → antd colour
 * literals (`green`/`orange`/`red`/`blue`), so a palette change reached whichever plugin
 * happened to agree and missed the rest. It now only names the domain tone; the colour
 * comes from `toneTagColor`.
 */
function tagColor(tone: TagTone): string | undefined {
  return toneTagColor(tone)
}

export function CoverageBanner({
  coverage,
  admission,
  capabilities,
  title,
}: {
  coverage: Coverage
  admission?: Admission | null
  capabilities?: Capabilities | null
  title?: string
}) {
  const [open, setOpen] = useState(false)
  const blocks = writeBlockReasons(coverage, admission ?? undefined)
  const blockingWarnings = coverage.engineWarnings.filter((warning) => warning.severity !== 'info').length
  const tone = coverageTone(coverage.status)

  return (
    <section data-testid="coverage-banner">
      <Alert
        type={alertTypeOf(tone)}
        showIcon
        title={title ?? coverageSummary(coverage)}
        description={coverage.unsupportedPolicyKinds.length > 0 && blocks.length > 0 ? blocks[0] : undefined}
      />
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <Space size={[6, 6]} wrap>
          <Tag color={tagColor(tone)}>覆盖：{coverageLabel(coverage.status)}</Tag>
          <Tag>{coverage.scope === 'cluster' ? '集群级分析' : '命名空间级分析'}</Tag>
          <StatusBadge tone={coverage.writeEligible ? 'success' : 'warning'}>
            {coverage.writeEligible ? '可进入写入预览' : '只读（禁止写入）'}
          </StatusBadge>
          {coverage.pairScope !== 'cluster' ? <StatusBadge tone="warning">对端覆盖仅同命名空间</StatusBadge> : null}
          {coverage.unsupportedPolicyKinds.length > 0 ? (
            <StatusBadge tone="danger">未建模策略 {coverage.unsupportedPolicyKinds.length} 类</StatusBadge>
          ) : null}
          {coverage.missingInputs.length > 0 ? <StatusBadge tone="warning">缺失输入 {coverage.missingInputs.length} 项</StatusBadge> : null}
          {blockingWarnings > 0 ? <StatusBadge tone="danger">阻断告警 {blockingWarnings} 项</StatusBadge> : null}
          <StatusBadge tone={coverage.policyProfile.state === 'verified' ? 'success' : 'warning'}>
            配置档 {coverage.policyProfile.state}
          </StatusBadge>
          {admission && admission.writeGate !== 'clear' ? <StatusBadge tone="danger">准入门禁未通过</StatusBadge> : null}
        </Space>
        <Tooltip title="查看服务端判定覆盖与写入资格的全部事实">
          <Button type="link" size="small" icon={<Info size={14} />} onClick={() => setOpen(true)}>
            覆盖详情
          </Button>
        </Tooltip>
      </div>
      <Typography.Text type="secondary" className="mt-1 block text-xs">
        结果按配置推导，未观测真实流量；预览描述的是检查时刻的配置影响。
      </Typography.Text>
      <CoverageDetailsDialog
        open={open}
        coverage={coverage}
        admission={admission}
        capabilities={capabilities}
        onClose={() => setOpen(false)}
      />
    </section>
  )
}

function CoverageDetailsDialog({
  open,
  coverage,
  admission,
  capabilities,
  onClose,
}: {
  open: boolean
  coverage: Coverage
  admission?: Admission | null
  capabilities?: Capabilities | null
  onClose: () => void
}) {
  const blocks = writeBlockReasons(coverage, admission ?? undefined)
  return (
    <Modal open={open} title="覆盖详情与写入资格" width="min(860px, 96vw)" footer={null} destroyOnHidden onCancel={onClose}>
      <Space orientation="vertical" size={16} className="w-full">
        <Descriptions
          bordered
          size="small"
          column={{ xs: 1, md: 2 }}
          items={coverageFacts(coverage).map((fact) => ({
            key: fact.label,
            label: fact.label,
            children: fact.value,
          }))}
        />
        <Section title="不可写入的原因">
          {blocks.length ? (
            <Alert
              type="warning"
              showIcon
              description={
                <ul className="m-0 pl-5">
                  {blocks.map((reason) => (
                    <li key={reason}>{reason}</li>
                  ))}
                </ul>
              }
            />
          ) : (
            <Alert type="success" showIcon title="当前覆盖与准入门禁满足写入条件" />
          )}
        </Section>
        {admission ? (
          <Section title="准入门禁">
            <Space wrap>
              <StatusBadge tone={admission.mutatingWebhookState === 'clear' ? 'success' : 'danger'}>
                mutating webhook: {admission.mutatingWebhookState}
              </StatusBadge>
              <StatusBadge tone={admission.writeGate === 'clear' ? 'success' : 'danger'}>writeGate: {admission.writeGate}</StatusBadge>
            </Space>
          </Section>
        ) : null}
        <Section title="策略配置档与证据">
          <Descriptions
            size="small"
            bordered
            column={1}
            items={[
              { key: 'profile', label: '配置档', children: `${coverage.policyProfile.name}（${coverage.policyProfile.state}）` },
              { key: 'evidence', label: '证据', children: coverage.policyProfile.evidence.join('、') || '—' },
            ]}
          />
        </Section>
        <Section title="可选策略 API 状态">
          <Table
            rowKey="resource"
            size="small"
            pagination={false}
            dataSource={coverage.apiStates}
            columns={[
              { title: '资源', dataIndex: 'resource' },
              {
                title: '状态',
                dataIndex: 'state',
                width: 130,
                render: (state: Coverage['apiStates'][number]['state']) => (
                  <StatusBadge tone={apiStateBlocksWrite(state) ? 'danger' : 'info'}>{apiStateLabel(state)}</StatusBadge>
                ),
              },
              { title: '说明', dataIndex: 'detail' },
            ]}
          />
        </Section>
        <Section title="引擎告警">
          <Table
            rowKey="code"
            size="small"
            pagination={false}
            dataSource={coverage.engineWarnings}
            columns={[
              { title: '代码', dataIndex: 'code' },
              {
                title: '级别',
                dataIndex: 'severity',
                width: 120,
                render: (severity: string) => <StatusBadge tone={severity === 'info' ? 'info' : 'danger'}>{severity}</StatusBadge>,
              },
            ]}
          />
        </Section>
        {capabilities ? (
          <Section title="实时能力检查（SSAR）">
            <Table
              rowKey={(row) => `${row.group}/${row.resource}/${row.verb}/${row.namespace ?? ''}/${row.name ?? ''}`}
              size="small"
              pagination={false}
              dataSource={capabilities.checks}
              columns={[
                { title: '资源', dataIndex: 'resource' },
                { title: '动作', dataIndex: 'verb', width: 90 },
                {
                  title: '结果',
                  dataIndex: 'state',
                  width: 90,
                  render: (state: string) => (
                    <StatusBadge tone={state === 'allowed' ? 'success' : state === 'denied' ? 'danger' : 'warning'}>{state}</StatusBadge>
                  ),
                },
                { title: '说明', dataIndex: 'detail' },
              ]}
            />
          </Section>
        ) : null}
      </Space>
    </Modal>
  )
}
