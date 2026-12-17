import { useQuery } from '@tanstack/react-query'
import { Alert, Button, Descriptions, Modal, Tag, Tooltip, Typography } from 'antd'
import { useState } from 'react'
import type { AgentApi } from '@/api/agent'
import { EXECUTION_LABELS, operationSummary, operationsOfPermission } from '@/domain/agent-permission-draft'
import { PERMISSION_SOURCE_LABELS } from '@/domain/agent-permission'
import type { AgentPermission, AgentPermissionResolved } from '@/types/agent'
import { LoadingState } from '@/shell/components/feedback.tsx'
import { userFacingError } from '../../shared'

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
export function ResolvedPreview({ resolved, permission }: { resolved: AgentPermissionResolved; permission?: AgentPermission }) {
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
        {permission ? (
          <>
            <Descriptions.Item label="能力">{operationSummary(permission)}</Descriptions.Item>
            {operationsOfPermission(permission).some((operation) => ['apply', 'delete', 'exec'].includes(operation)) ? (
              <Descriptions.Item label="执行环境">
                {permission.spec.execution
                  ? EXECUTION_LABELS[permission.spec.execution] || permission.spec.execution
                  : '未设置（直接工具会被拒绝）'}
              </Descriptions.Item>
            ) : null}
            {permission.spec.constraints?.exec ? (
              <Descriptions.Item label="执行约束">
                {[
                  permission.spec.constraints.exec.containers?.length
                    ? `容器 ${permission.spec.constraints.exec.containers.join('、')}`
                    : '',
                  permission.spec.constraints.exec.commands?.length ? `命令 ${permission.spec.constraints.exec.commands.join('；')}` : '',
                  permission.spec.constraints.exec.timeout ? `超时 ${permission.spec.constraints.exec.timeout}` : '',
                  permission.spec.constraints.exec.interactive ? '允许交互' : '',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </Descriptions.Item>
            ) : null}
            {permission.spec.target?.excludeKinds?.length || permission.spec.target?.excludeObjects?.length ? (
              <Descriptions.Item label="排除范围">
                {[
                  ...(permission.spec.target?.excludeKinds || []).map((kind) => `类型 ${kind}`),
                  ...(permission.spec.target?.excludeObjects || []).map(
                    (object) => `对象 ${object.namespace || ''}/${object.kind || ''}/${object.name || ''}`,
                  ),
                ].join('、')}
              </Descriptions.Item>
            ) : null}
          </>
        ) : null}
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

/** A saved authorization's scope preview, reading the platform's current sample. */
export function PermissionPreviewDialog({ api, permission, onClose }: { api: AgentApi; permission: AgentPermission; onClose: () => void }) {
  const namespace = permission.metadata.namespace || ''
  const name = permission.metadata.name
  const preview = useQuery({
    queryKey: ['agent', 'permission-resolved', namespace, name],
    queryFn: () => api.resolveAgentPermission(namespace, name),
    enabled: Boolean(namespace && name),
  })
  return (
    <Modal
      open
      title={`有效范围预览 · ${name}`}
      onCancel={onClose}
      footer={<Button onClick={onClose}>关闭</Button>}
      width={760}
      destroyOnHidden
      data-test="permission-preview-modal"
    >
      <Alert
        className="mb-3"
        type="info"
        showIcon
        title="预览不是判定"
        description="对象数量与样例来自当前快照；最终判定仍由平台按实时的组成员和授权记录计算。"
      />
      {preview.isLoading ? (
        <LoadingState text="正在解析授权范围" />
      ) : preview.isError ? (
        <Alert type="error" showIcon title="范围预览加载失败" description={userFacingError(preview.error)} />
      ) : preview.data ? (
        <ResolvedPreview resolved={preview.data} permission={permission} />
      ) : null}
    </Modal>
  )
}
