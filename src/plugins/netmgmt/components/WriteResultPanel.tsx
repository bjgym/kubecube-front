import { Alert, Collapse, Descriptions, Space, Typography } from 'antd'
import type { ReactNode } from 'react'
import { formatWorkload } from '../domain/format'
import type { DiagnosisSeed, Operation, WriteResponse } from '../domain/types'
import { alertTypeOf } from '@/shell/components/feedback.tsx'
import { describeWriteOutcome, hasWriteResultIds } from '../domain/write-state'
import { JsonBlock } from './JsonBlock'

export function WriteResultPanel({
  response,
  operation,
  actions,
  seed,
}: {
  seed?: DiagnosisSeed
  response: WriteResponse
  operation: Operation
  actions?: ReactNode
}) {
  const outcome = describeWriteOutcome(response, operation)
  const target = response.target
  return (
    <section className="grid min-w-0 grid-cols-1 gap-3" data-testid="write-result">
      <Alert type={alertTypeOf(outcome.tone)} showIcon title={outcome.title} description={outcome.message} />
      {outcome.mustVerify ? <Typography.Text strong>先读取最新策略并核对版本，请勿重复提交。</Typography.Text> : null}
      <Typography.Text>
        目标 {target.cluster} / {target.namespace} / {target.name}
        {hasWriteResultIds(response) ? ` · 写入版本 ${response.writeResultResourceVersion}` : ''}
      </Typography.Text>
      {seed?.from && seed.to ? (
        <section className="rounded-md bg-lane px-3 py-2">
          <div className="break-all">
            <strong>待复核路径</strong> {formatWorkload(seed.from)} → {formatWorkload(seed.to)} · {seed.protocol} {seed.port}
          </div>
          <Typography.Text type="secondary">写入结果仅说明策略对象状态。请重新检查两端规则，并在应用侧验证实际连通性。</Typography.Text>
        </section>
      ) : null}
      {actions ? <Space wrap>{actions}</Space> : null}
      <Collapse
        size="small"
        items={[
          {
            key: 'details',
            label: '服务端状态与版本记录',
            children: (
              <>
                <Descriptions
                  bordered
                  size="small"
                  column={{ xs: 1, md: 2 }}
                  items={[
                    { key: 'write', label: '写入状态', children: response.writeState },
                    { key: 'delete', label: '删除状态', children: response.deletionState },
                    { key: 'uid', label: '目标 UID', children: target.uid || '—' },
                    { key: 'version', label: '原版本', children: target.resourceVersion || '—' },
                    { key: 'writeUID', label: '写入结果 UID', children: response.writeResultUID || '—' },
                    { key: 'writeVersion', label: '写入结果版本', children: response.writeResultResourceVersion || '—' },
                  ]}
                />
                {Object.keys(response.details).length ? <JsonBlock title="响应详情" value={response.details} /> : null}
              </>
            ),
          },
        ]}
      />
    </section>
  )
}
