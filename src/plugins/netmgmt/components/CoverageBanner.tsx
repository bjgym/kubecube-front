import { Alert, Button, Descriptions, Modal, Space, Table } from 'antd'
import { Info } from 'lucide-react'
import { useState } from 'react'
import { StatusBadge } from '@/shell/components/feedback.tsx'
import { Section } from '@/shell/components/primitives.tsx'
import {
  apiStateBlocksWrite,
  apiStateLabel,
  coverageFacts,
  coverageLabel,
  coverageSummary,
  coverageTone,
  writeBlockReasons,
  profileStateLabel,
} from '../domain/coverage'
import type { Admission, Capabilities, Coverage } from '../domain/types'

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

  const warnings = coverage.engineWarnings.filter((w) => w.severity !== 'info').length
  return (
    <section
      data-testid="coverage-banner"
      className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-md bg-lane px-3 py-1 text-xs text-ink-weak"
    >
      {title ? <strong>{title}</strong> : null}
      <StatusBadge tone={coverageTone(coverage.status)}>{coverageLabel(coverage.status)}</StatusBadge>
      <span>{coverageSummary(coverage)}</span>
      <span>
        配置档 · {coverage.policyProfile.name || '未知'}（{profileStateLabel(coverage.policyProfile.state)}）
      </span>
      <span>
        已检测策略类型 ·{' '}
        {coverage.apiStates
          .filter((item) => item.state === 'present')
          .map((item) => item.resource)
          .join('、') || '未确认'}
      </span>
      {coverage.policyProfile.state !== 'verified' ? (
        <span className="text-warning">
          请管理员核对 Helm netmgmt.policyProfile 或 NETMGMT_POLICY_PROFILE。依据 · {coverage.policyProfile.evidence.join('、') || '未提供'}
        </span>
      ) : null}
      {coverage.apiStates.some((item) => item.state === 'unreadable') ? (
        <span>部分策略读取失败，请核对读取权限与服务状态后刷新。</span>
      ) : null}
      {coverage.unsupportedPolicyKinds.length ? <span>未建模 · {coverage.unsupportedPolicyKinds.join('、')}，请核查原策略。</span> : null}
      {coverage.missingInputs.length ? <span className="text-warning">缺失 {coverage.missingInputs.length} 项输入</span> : null}
      {coverage.unsupportedPolicyKinds.length ? (
        <span className="text-warning">{coverage.unsupportedPolicyKinds.length} 类策略未参与分析</span>
      ) : null}
      {warnings ? <span className="text-warning">{warnings} 项阻断告警</span> : null}
      <Button type="link" size="small" className="ml-auto" icon={<Info size={14} />} onClick={() => setOpen(true)}>
        覆盖详情
      </Button>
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
    <Modal
      open={open}
      title={admission ? '写入预览检查' : '分析范围与数据来源'}
      width="min(860px, 96vw)"
      footer={null}
      destroyOnHidden
      onCancel={onClose}
    >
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
        {admission ? (
          <Section title="提交条件">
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
        ) : (
          <Alert type="info" showIcon title="此处仅展示分析范围。提交条件由每次变更的独立预览检查。" />
        )}
        {admission ? (
          <Section title="准入门禁">
            <Space wrap>
              <StatusBadge tone={admission.mutatingWebhookState === 'clear' ? 'success' : 'danger'}>
                变更 Webhook{' '}
                {admission.mutatingWebhookState === 'clear'
                  ? '通过'
                  : admission.mutatingWebhookState === 'unverified'
                    ? '未验证'
                    : '未通过'}
              </StatusBadge>
              <StatusBadge tone={admission.writeGate === 'clear' ? 'success' : 'danger'}>
                准入检查 {admission.writeGate === 'clear' ? '通过' : '未通过'}
              </StatusBadge>
            </Space>
          </Section>
        ) : null}
        <Section title="策略配置档与证据">
          <Descriptions
            size="small"
            bordered
            column={1}
            items={[
              {
                key: 'profile',
                label: '配置档',
                children: `${coverage.policyProfile.name}（${profileStateLabel(coverage.policyProfile.state)}）`,
              },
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
