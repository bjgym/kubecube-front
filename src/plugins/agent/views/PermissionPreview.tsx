import { Alert, Button, Descriptions, Tag, Tooltip, Typography } from 'antd'
import { useState } from 'react'
import { PERMISSION_SOURCE_LABELS } from '@/domain/agent-permission'
import type { AgentPermissionResolved } from '@/types/agent'

/**
 * 范围预览：审批人读的数量级与范围定义，不是决定本身。
 *
 * 三段分别回答三个问题，顺序也就是一个人问它们的顺序：
 * 这个范围**允许**什么（授权本身携带的事实）、它现在**够到**多少（实时读取）、
 * 具体是哪些（样例，可展开）。
 *
 * 前两段必须分开写：一条基线的「多少」是组成员快照，一条申请授权的「多少」
 * 是此刻匹配到的对象数，两者不是一个量，不能并排成一个数字。
 */
export function ResolvedPreview({ resolved }: { resolved: AgentPermissionResolved }) {
  const [expanded, setExpanded] = useState(false)
  const baseline = Boolean(resolved.members) || resolved.source === 'Baseline'

  const selector = (pairs?: Record<string, string>) =>
    pairs && Object.keys(pairs).length
      ? Object.keys(pairs)
          .map((key) => `${key}=${pairs[key]}`)
          .join('，')
      : ''

  return (
    <div data-test="resolved-preview">
      <Descriptions size="small" column={1} bordered className="!mb-3" data-test="resolved-permission">
        <Descriptions.Item label="命名空间">{String(resolved.namespaces)} 个</Descriptions.Item>
        <Descriptions.Item label="对象类型">{resolved.kinds?.length ? resolved.kinds.join('、') : '全部命名空间类型'}</Descriptions.Item>
        <Descriptions.Item label="可读工具">
          {resolved.tools?.length ? resolved.tools.join('、') : baseline ? '全部读工具' : '继承自申请'}
        </Descriptions.Item>
        {selector(resolved.matchLabels) ? <Descriptions.Item label="标签选择">{selector(resolved.matchLabels)}</Descriptions.Item> : null}
        {selector(resolved.matchAnnotations) ? (
          <Descriptions.Item label="注解选择">{selector(resolved.matchAnnotations)}</Descriptions.Item>
        ) : null}
        {resolved.ttl ? <Descriptions.Item label="有效期">{resolved.ttl}</Descriptions.Item> : null}
        {resolved.source ? (
          <Descriptions.Item label="来源">
            {PERMISSION_SOURCE_LABELS[resolved.source] || resolved.source}
            {resolved.request ? ` · 申请 ${resolved.request}` : ''}
          </Descriptions.Item>
        ) : null}
      </Descriptions>

      <Typography.Paragraph className="!mb-1" data-test="resolved-reach">
        {baseline ? (
          <>
            组成员 <Typography.Text strong>{resolved.members}</Typography.Text> 个（手动添加及其自动纳入的下级对象）
            <Tooltip title="组默认授权不保存固定范围，它的可读集合就是组成员；这里的数字是成员快照，不是实时匹配数">
              <Tag className="ml-2">成员快照</Tag>
            </Tooltip>
          </>
        ) : (
          <>
            此刻匹配 <Typography.Text strong>{resolved.objects}</Typography.Text> 个对象
          </>
        )}
        {resolved.truncated ? (
          <Tag color="warning" className="ml-2">
            已扫描上限 {resolved.scanLimit || '—'}，实际更多
          </Tag>
        ) : null}
      </Typography.Paragraph>

      {resolved.byKind && Object.keys(resolved.byKind).length ? (
        <Typography.Paragraph type="secondary" className="!mb-1 text-xs" data-test="resolved-by-kind">
          按类型：
          {Object.keys(resolved.byKind)
            .map((kind) => `${kind} ${resolved.byKind?.[kind]}`)
            .join('、')}
        </Typography.Paragraph>
      ) : null}

      {resolved.absorbedBy ? (
        <Alert
          type="info"
          showIcon
          className="!mt-2 !mb-2"
          title={`已被 ${resolved.absorbedBy} 覆盖`}
          description="更宽的授权完整覆盖了这个范围，判定以覆盖方为准；这条授权仍然保留在列表里。"
        />
      ) : null}

      {resolved.sample?.length ? (
        <div data-test="resolved-sample">
          <Typography.Text type="secondary" className="text-xs">
            样例（{resolved.sample.length} 条）
          </Typography.Text>
          <Typography.Paragraph type="secondary" className="!mb-0 text-xs">
            {(expanded ? resolved.sample : resolved.sample.slice(0, 6)).join('、')}
            {resolved.sample.length > 6 ? (
              <Button type="link" size="small" className="!px-1" onClick={() => setExpanded((was) => !was)}>
                {expanded ? '收起' : `展开其余 ${resolved.sample.length - 6} 条`}
              </Button>
            ) : null}
          </Typography.Paragraph>
        </div>
      ) : null}
    </div>
  )
}
