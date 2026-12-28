import { useMessage } from '@/shell/i18n/messages'
import { Alert, Button, Descriptions, Grid, Modal, Space, Table } from 'antd'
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

function severityBadge(severity: string) {
  return <StatusBadge tone={severity === 'info' ? 'info' : 'danger'}>{severity}</StatusBadge>
}

function capabilityBadge(state: string) {
  return <StatusBadge tone={state === 'allowed' ? 'success' : state === 'denied' ? 'danger' : 'warning'}>{state}</StatusBadge>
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
  const msg = useMessage()

  const [open, setOpen] = useState(false)

  const warnings = coverage.engineWarnings.filter((w) => w.severity !== 'info').length
  const extensions = coverage.apiStates.filter((item) => item.state === 'present').map((item) => item.resource)
  const confirmedEmpty =
    coverage.apiStates.length > 0 &&
    !coverage.unsupportedPolicyKinds.length &&
    coverage.apiStates.every((item) => item.state === 'absent' || item.state === 'registered-empty')
  return (
    <section
      data-testid="coverage-banner"
      className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-md bg-lane px-3 py-2 text-xs text-ink-weak [overflow-wrap:anywhere]"
    >
      {title ? <strong>{title}</strong> : null}
      <StatusBadge tone={coverageTone(coverage.status)}>{coverageLabel(coverage.status)}</StatusBadge>
      <span>{coverageSummary(coverage)}</span>
      <span>
        {msg('配置档 ·')} {coverage.policyProfile.name || msg('未知')}
        {msg('（')}
        {profileStateLabel(coverage.policyProfile.state)}
        {msg('）')}
      </span>
      <span>
        {msg('扩展策略 ·')} {extensions.join(msg('、')) || (confirmedEmpty ? msg('未检测到对象') : msg('未确认'))}
      </span>
      {coverage.policyProfile.state !== 'verified' ? (
        <span className="text-warning">{msg('请管理员核对策略配置档，依据见覆盖详情。')}</span>
      ) : null}
      {coverage.apiStates.some((item) => item.state === 'unreadable') ? (
        <span>{msg('部分策略读取失败，请核对读取权限与服务状态后刷新。')}</span>
      ) : null}
      {coverage.unsupportedPolicyKinds.length ? (
        <span>
          {msg('未建模 ·')} {coverage.unsupportedPolicyKinds.join(msg('、'))}
          {msg('，请核查原策略。')}
        </span>
      ) : null}
      {coverage.missingInputs.length ? (
        <span className="text-warning">
          {msg('缺失')} {coverage.missingInputs.length} {msg('项输入')}
        </span>
      ) : null}
      {coverage.unsupportedPolicyKinds.length ? (
        <span className="text-warning">
          {coverage.unsupportedPolicyKinds.length} {msg('类策略未参与分析')}
        </span>
      ) : null}
      {warnings ? (
        <span className="text-warning">
          {warnings} {msg('项阻断告警')}
        </span>
      ) : null}
      <Button type="link" size="small" className="ml-auto" icon={<Info size={14} />} onClick={() => setOpen(true)}>
        {msg('覆盖详情')}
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
  const msg = useMessage()

  const blocks = writeBlockReasons(coverage, admission ?? undefined)
  const compact = !Grid.useBreakpoint().md
  return (
    <Modal
      open={open}
      title={admission ? msg('写入预览检查') : msg('分析范围与数据来源')}
      width="min(860px, 96vw)"
      footer={null}
      destroyOnHidden
      onCancel={onClose}
    >
      <div className="grid w-full grid-cols-1 gap-4 [overflow-wrap:anywhere]">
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
          <Section title={msg('提交条件')}>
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
              <Alert type="success" showIcon title={msg('当前覆盖与准入门禁满足写入条件')} />
            )}
          </Section>
        ) : (
          <Alert type="info" showIcon title={msg('此处仅展示分析范围。提交条件由每次变更的独立预览检查。')} />
        )}
        {admission ? (
          <Section title={msg('准入门禁')}>
            <Space wrap>
              <StatusBadge tone={admission.mutatingWebhookState === 'clear' ? 'success' : 'danger'}>
                {msg('变更 Webhook')}{' '}
                {admission.mutatingWebhookState === 'clear'
                  ? msg('通过')
                  : admission.mutatingWebhookState === 'unverified'
                    ? msg('未验证')
                    : msg('未通过')}
              </StatusBadge>
              <StatusBadge tone={admission.writeGate === 'clear' ? 'success' : 'danger'}>
                {msg('准入检查')} {admission.writeGate === 'clear' ? msg('通过') : msg('未通过')}
              </StatusBadge>
            </Space>
          </Section>
        ) : null}
        <Section title={msg('策略配置档与证据')}>
          {coverage.policyProfile.state !== 'verified' && (
            <p className="text-warning">{msg('请管理员核对 Helm netmgmt.policyProfile 或 NETMGMT_POLICY_PROFILE。')}</p>
          )}
          <Descriptions
            styles={{ label: { width: 84 } }}
            layout={compact ? 'vertical' : 'horizontal'}
            size="small"
            bordered
            column={1}
            items={[
              {
                key: 'profile',
                label: msg('配置档'),
                children: `${coverage.policyProfile.name}（${profileStateLabel(coverage.policyProfile.state)}）`,
              },
              { key: 'evidence', label: msg('证据'), children: coverage.policyProfile.evidence.join(msg('、')) || '—' },
            ]}
          />
        </Section>
        <Section title={msg('可选策略 API 状态')}>
          <Table
            rowKey="resource"
            size="small"
            pagination={false}
            dataSource={coverage.apiStates}
            tableLayout={compact ? 'fixed' : undefined}
            columns={
              compact
                ? [
                    {
                      key: 'resource',
                      title: msg('资源与状态'),
                      render: (_, item) => (
                        <div className="grid grid-cols-1 justify-items-start gap-1 [overflow-wrap:anywhere]">
                          <strong>{item.resource}</strong>
                          <StatusBadge tone={apiStateBlocksWrite(item.state) ? 'danger' : 'info'}>{apiStateLabel(item.state)}</StatusBadge>
                          {item.detail && <span className="text-xs text-ink-weak">{item.detail}</span>}
                        </div>
                      ),
                    },
                  ]
                : [
                    { title: msg('资源'), dataIndex: 'resource' },
                    {
                      title: msg('状态'),
                      dataIndex: 'state',
                      width: 130,
                      render: (state: Coverage['apiStates'][number]['state']) => (
                        <StatusBadge tone={apiStateBlocksWrite(state) ? 'danger' : 'info'}>{apiStateLabel(state)}</StatusBadge>
                      ),
                    },
                    { title: msg('说明'), dataIndex: 'detail' },
                  ]
            }
          />
        </Section>
        <Section title={msg('引擎告警')}>
          <Table
            rowKey="code"
            size="small"
            pagination={false}
            dataSource={coverage.engineWarnings}
            tableLayout={compact ? 'fixed' : undefined}
            columns={
              compact
                ? [
                    {
                      key: 'warning',
                      title: msg('代码与级别'),
                      render: (_, item) => (
                        <div className="grid grid-cols-1 justify-items-start gap-1 [overflow-wrap:anywhere]">
                          <strong>{item.code}</strong>
                          {severityBadge(item.severity)}
                        </div>
                      ),
                    },
                  ]
                : [
                    { title: msg('代码'), dataIndex: 'code' },
                    { title: msg('级别'), dataIndex: 'severity', width: 120, render: severityBadge },
                  ]
            }
          />
        </Section>
        {capabilities ? (
          <Section title={msg('实时能力检查（SSAR）')}>
            <Table
              rowKey={(row) => `${row.group}/${row.resource}/${row.verb}/${row.namespace ?? ''}/${row.name ?? ''}`}
              size="small"
              pagination={false}
              dataSource={capabilities.checks}
              tableLayout={compact ? 'fixed' : undefined}
              columns={
                compact
                  ? [
                      {
                        key: 'check',
                        title: msg('资源、动作与结果'),
                        render: (_, item) => (
                          <div className="grid grid-cols-1 gap-1 [overflow-wrap:anywhere]">
                            <strong>{item.resource}</strong>
                            <div className="flex flex-wrap items-center gap-2">
                              <span>{item.verb}</span>
                              {capabilityBadge(item.state)}
                            </div>
                            {item.detail && <span className="text-xs text-ink-weak">{item.detail}</span>}
                          </div>
                        ),
                      },
                    ]
                  : [
                      { title: msg('资源'), dataIndex: 'resource' },
                      { title: msg('动作'), dataIndex: 'verb', width: 90 },
                      { title: msg('结果'), dataIndex: 'state', width: 90, render: capabilityBadge },
                      { title: msg('说明'), dataIndex: 'detail' },
                    ]
              }
            />
          </Section>
        ) : null}
      </div>
    </Modal>
  )
}
