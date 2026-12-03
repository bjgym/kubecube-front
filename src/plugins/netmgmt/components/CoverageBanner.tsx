import { Alert, Button, Descriptions, Modal, Space, Table, Tag, Tooltip, Typography } from 'antd'
import { Info } from 'lucide-react'
import { useState } from 'react'
import {
  apiStateBlocksWrite,
  apiStateLabel,
  coverageFacts,
  coverageLabel,
  coverageSummary,
  writeBlockReasons,
  type TagTone,
} from '../domain/coverage'
import type { Admission, Capabilities, Coverage } from '../domain/types'

function tagColor(tone: TagTone): string {
  if (tone === 'success') return 'green'
  if (tone === 'warning') return 'orange'
  if (tone === 'danger') return 'red'
  return 'blue'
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
  const alertType = coverage.status === 'complete' ? 'success' : coverage.status === 'incomplete' ? 'warning' : 'error'

  return (
    <section data-testid="coverage-banner">
      <Alert
        type={alertType}
        showIcon
        title={title ?? coverageSummary(coverage)}
        description={coverage.unsupportedPolicyKinds.length > 0 && blocks.length > 0 ? blocks[0] : undefined}
      />
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <Space size={[6, 6]} wrap>
          <Tag color={tagColor(coverage.status === 'complete' ? 'success' : coverage.status === 'incomplete' ? 'warning' : 'danger')}>
            覆盖：{coverageLabel(coverage.status)}
          </Tag>
          <Tag>{coverage.scope === 'cluster' ? '集群级分析' : '命名空间级分析'}</Tag>
          <Tag color={coverage.writeEligible ? 'green' : 'orange'}>{coverage.writeEligible ? '可进入写入预览' : '只读（禁止写入）'}</Tag>
          {coverage.pairScope !== 'cluster' ? <Tag color="orange">对端覆盖仅同命名空间</Tag> : null}
          {coverage.unsupportedPolicyKinds.length > 0 ? (
            <Tag color="red">未建模策略 {coverage.unsupportedPolicyKinds.length} 类</Tag>
          ) : null}
          {coverage.missingInputs.length > 0 ? <Tag color="orange">缺失输入 {coverage.missingInputs.length} 项</Tag> : null}
          {blockingWarnings > 0 ? <Tag color="red">阻断告警 {blockingWarnings} 项</Tag> : null}
          <Tag color={coverage.policyProfile.state === 'verified' ? 'green' : 'orange'}>配置档 {coverage.policyProfile.state}</Tag>
          {admission && admission.writeGate !== 'clear' ? <Tag color="red">准入门禁未通过</Tag> : null}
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
        <section>
          <Typography.Title level={5}>不可写入的原因</Typography.Title>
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
        </section>
        {admission ? (
          <section>
            <Typography.Title level={5}>准入门禁</Typography.Title>
            <Space wrap>
              <Tag color={admission.mutatingWebhookState === 'clear' ? 'green' : 'red'}>
                mutating webhook: {admission.mutatingWebhookState}
              </Tag>
              <Tag color={admission.writeGate === 'clear' ? 'green' : 'red'}>writeGate: {admission.writeGate}</Tag>
            </Space>
          </section>
        ) : null}
        <section>
          <Typography.Title level={5}>策略配置档与证据</Typography.Title>
          <Descriptions
            size="small"
            bordered
            column={1}
            items={[
              { key: 'profile', label: '配置档', children: `${coverage.policyProfile.name}（${coverage.policyProfile.state}）` },
              { key: 'evidence', label: '证据', children: coverage.policyProfile.evidence.join('、') || '—' },
            ]}
          />
        </section>
        <section>
          <Typography.Title level={5}>可选策略 API 状态</Typography.Title>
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
                  <Tag color={apiStateBlocksWrite(state) ? 'red' : 'blue'}>{apiStateLabel(state)}</Tag>
                ),
              },
              { title: '说明', dataIndex: 'detail' },
            ]}
          />
        </section>
        <section>
          <Typography.Title level={5}>引擎告警</Typography.Title>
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
                render: (severity: string) => <Tag color={severity === 'info' ? 'blue' : 'red'}>{severity}</Tag>,
              },
            ]}
          />
        </section>
        {capabilities ? (
          <section>
            <Typography.Title level={5}>实时能力检查（SSAR）</Typography.Title>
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
                    <Tag color={state === 'allowed' ? 'green' : state === 'denied' ? 'red' : 'orange'}>{state}</Tag>
                  ),
                },
                { title: '说明', dataIndex: 'detail' },
              ]}
            />
          </section>
        ) : null}
      </Space>
    </Modal>
  )
}
