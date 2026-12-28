import { useMessage } from '@/shell/i18n/messages'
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
  const msg = useMessage()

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
        <Descriptions.Item label={msg('命名空间')}>
          {String(resolved.namespaces)} {msg('个')}
        </Descriptions.Item>
        <Descriptions.Item label={msg('对象类型')}>
          {resolved.kinds?.length ? resolved.kinds.join(msg('、')) : msg('全部命名空间类型')}
        </Descriptions.Item>
        <Descriptions.Item label={msg('可读工具')}>
          {resolved.tools?.length ? resolved.tools.join(msg('、')) : baseline ? msg('全部读工具') : msg('继承自申请')}
        </Descriptions.Item>
        {permission ? (
          <>
            <Descriptions.Item label={msg('能力')}>{operationSummary(permission)}</Descriptions.Item>
            {operationsOfPermission(permission).some((operation) => ['apply', 'delete', 'exec'].includes(operation)) ? (
              <Descriptions.Item label={msg('执行环境')}>
                {permission.spec.execution
                  ? EXECUTION_LABELS[permission.spec.execution] || permission.spec.execution
                  : msg('未设置（直接工具会被拒绝）')}
              </Descriptions.Item>
            ) : null}
            {permission.spec.constraints?.exec ? (
              <Descriptions.Item label={msg('执行约束')}>
                {[
                  permission.spec.constraints.exec.containers?.length
                    ? msg('容器 {{0}}', permission.spec.constraints.exec.containers.join(msg('、')))
                    : '',
                  permission.spec.constraints.exec.commands?.length
                    ? msg('命令 {{0}}', permission.spec.constraints.exec.commands.join(msg('；')))
                    : '',
                  permission.spec.constraints.exec.timeout ? msg('超时 {{0}}', permission.spec.constraints.exec.timeout) : '',
                  permission.spec.constraints.exec.interactive ? msg('允许交互') : '',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </Descriptions.Item>
            ) : null}
            {permission.spec.target?.excludeKinds?.length || permission.spec.target?.excludeObjects?.length ? (
              <Descriptions.Item label={msg('排除范围')}>
                {[
                  ...(permission.spec.target?.excludeKinds || []).map((kind) => msg('类型 {{0}}', kind)),
                  ...(permission.spec.target?.excludeObjects || []).map((object) =>
                    msg('对象 {{0}}/{{1}}/{{2}}', object.namespace || '', object.kind || '', object.name || ''),
                  ),
                ].join(msg('、'))}
              </Descriptions.Item>
            ) : null}
          </>
        ) : null}
        {selector(resolved.matchLabels) ? (
          <Descriptions.Item label={msg('标签选择')}>{selector(resolved.matchLabels)}</Descriptions.Item>
        ) : null}
        {selector(resolved.matchAnnotations) ? (
          <Descriptions.Item label={msg('注解选择')}>{selector(resolved.matchAnnotations)}</Descriptions.Item>
        ) : null}
        {resolved.ttl ? <Descriptions.Item label={msg('有效期')}>{resolved.ttl}</Descriptions.Item> : null}
        {resolved.source ? (
          <Descriptions.Item label={msg('来源')}>
            {PERMISSION_SOURCE_LABELS[resolved.source] || resolved.source}
            {resolved.request ? ' ' + msg('· 申请 {{0}}', resolved.request) : ''}
          </Descriptions.Item>
        ) : null}
      </Descriptions>

      <Typography.Paragraph className="!mb-1" data-test="resolved-reach">
        {baseline ? (
          <>
            {msg('组成员')} <Typography.Text strong>{resolved.members}</Typography.Text> {msg('个（手动添加及其自动纳入的下级对象）')}
            <Tooltip title={msg('组默认授权不保存固定范围，它的可读集合就是组成员；这里的数字是成员快照，不是实时匹配数')}>
              <Tag className="ml-2">{msg('成员快照')}</Tag>
            </Tooltip>
          </>
        ) : (
          <>
            {msg('此刻匹配')} <Typography.Text strong>{resolved.objects}</Typography.Text> {msg('个对象')}
          </>
        )}
        {resolved.truncated ? (
          <Tag color="warning" className="ml-2">
            {msg('已扫描上限')} {resolved.scanLimit || '—'}
            {msg('，实际更多')}
          </Tag>
        ) : null}
      </Typography.Paragraph>

      {resolved.byKind && Object.keys(resolved.byKind).length ? (
        <Typography.Paragraph type="secondary" className="!mb-1 text-xs" data-test="resolved-by-kind">
          {msg('按类型：')}
          {Object.keys(resolved.byKind)
            .map((kind) => `${kind} ${resolved.byKind?.[kind]}`)
            .join(msg('、'))}
        </Typography.Paragraph>
      ) : null}

      {resolved.absorbedBy ? (
        <Alert
          type="info"
          showIcon
          className="!mt-2 !mb-2"
          title={msg('已被 {{0}} 覆盖', resolved.absorbedBy)}
          description={msg('更宽的授权完整覆盖了这个范围，判定以覆盖方为准；这条授权仍然保留在列表里。')}
        />
      ) : null}

      {resolved.sample?.length ? (
        <div data-test="resolved-sample">
          <Typography.Text type="secondary" className="text-xs">
            {msg('样例（')}
            {resolved.sample.length} {msg('条）')}
          </Typography.Text>
          <Typography.Paragraph type="secondary" className="!mb-0 text-xs">
            {(expanded ? resolved.sample : resolved.sample.slice(0, 6)).join(msg('、'))}
            {resolved.sample.length > 6 ? (
              <Button type="link" size="small" className="!px-1" onClick={() => setExpanded((was) => !was)}>
                {expanded ? msg('收起') : msg('展开其余 {{0}} 条', resolved.sample.length - 6)}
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
  const msg = useMessage()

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
      title={msg('有效范围预览 · {{0}}', name)}
      onCancel={onClose}
      footer={<Button onClick={onClose}>{msg('关闭')}</Button>}
      width={760}
      destroyOnHidden
      data-test="permission-preview-modal"
    >
      <Alert
        className="mb-3"
        type="info"
        showIcon
        title={msg('预览不是判定')}
        description={msg('对象数量与样例来自当前快照；最终判定仍由平台按实时的组成员和授权记录计算。')}
      />
      {preview.isLoading ? (
        <LoadingState text={msg('正在解析授权范围')} />
      ) : preview.isError ? (
        <Alert type="error" showIcon title={msg('范围预览加载失败')} description={userFacingError(preview.error)} />
      ) : preview.data ? (
        <ResolvedPreview resolved={preview.data} permission={permission} />
      ) : null}
    </Modal>
  )
}
