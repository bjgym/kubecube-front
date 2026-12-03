import { Alert, Descriptions, Space } from 'antd'
import type { ReactNode } from 'react'
import type { Operation, WriteResponse } from '../domain/types'
import { describeWriteOutcome, hasWriteResultIds } from '../domain/write-state'
import { JsonBlock } from './JsonBlock'

export function WriteResultPanel({ response, operation, actions }: { response: WriteResponse; operation: Operation; actions?: ReactNode }) {
  const outcome = describeWriteOutcome(response, operation)
  const hasIds = hasWriteResultIds(response)
  const alertType =
    outcome.tone === 'success' ? 'success' : outcome.tone === 'warning' ? 'warning' : outcome.tone === 'danger' ? 'error' : 'info'

  return (
    <section className="grid gap-4" data-testid="write-result">
      <Alert type={alertType} showIcon message={outcome.title} description={outcome.message} />
      {outcome.mustVerify ? <Alert type="error" showIcon message="请先读取目标对象确认当前状态，不要重复提交写入请求。" /> : null}
      <Descriptions
        bordered
        size="small"
        column={{ xs: 1, md: 2 }}
        items={[
          { key: 'writeState', label: 'writeState', children: response.writeState },
          { key: 'deletionState', label: 'deletionState', children: response.deletionState },
          {
            key: 'target',
            label: '目标',
            children: `${response.target.cluster} / ${response.target.namespace} / ${response.target.name}`,
          },
          { key: 'uid', label: '目标 UID', children: response.target.uid || '—' },
          { key: 'version', label: '目标版本', children: response.target.resourceVersion || '—' },
          {
            key: 'resultVersion',
            label: '写入结果版本',
            children: hasIds ? response.writeResultResourceVersion : '—',
          },
          { key: 'resultUID', label: '写入结果 UID', span: 2, children: hasIds ? response.writeResultUID : '—' },
        ]}
      />
      {Object.keys(response.details).length > 0 ? <JsonBlock title="响应 details" value={response.details} /> : null}
      {actions ? <Space>{actions}</Space> : null}
    </section>
  )
}
