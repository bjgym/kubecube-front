import { msg, useMessage } from '@/shell/i18n/messages'
import type { Context } from '@deepseek-ai/cordis'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Modal, Popconfirm, Table, Tag, Typography, message } from 'antd'
import { Eye, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { useState } from 'react'
import type { AgentApi } from '@/api/agent'
import { EXECUTION_LABELS, operationSummary, operationsOfPermission } from '@/domain/agent-permission-draft'
import { PERMISSION_PHASE_LABELS, PERMISSION_SOURCE_LABELS, sessionGrantsForSession } from '@/domain/agent-permission'
import type { Tone } from '@/shell/components/feedback.tsx'
import { StatusBadge, toneTagColor } from '@/shell/components/feedback.tsx'
import type { AgentPermission, AgentSession, ResourceGroup } from '@/types/agent'
import { userFacingError } from '../../shared'
import { useAgentPermissions, agentPermissionsQueryKey } from '../use-permissions'
import { PermissionCreateDialog } from './PermissionEditor'
import { PermissionPreviewDialog } from './PermissionPreview'
import { PermissionSimulator } from './PermissionSimulator'

const phaseTone: Record<string, Tone> = { Active: 'success', Pending: 'warning', Expired: 'neutral', Revoked: 'danger' }

function phaseBadge(permission: AgentPermission) {
  const phase = permission.status?.phase
  if (!phase) return <StatusBadge tone="neutral">{msg('未记录')}</StatusBadge>
  return <StatusBadge tone={phaseTone[phase] || 'neutral'}>{PERMISSION_PHASE_LABELS[phase] || phase}</StatusBadge>
}

function PermissionCapabilityCell({ permission }: { permission: AgentPermission }) {
  const msg = useMessage()

  const operations = operationsOfPermission(permission)
  const mutating = operations.some((operation) => operation === 'apply' || operation === 'delete' || operation === 'exec')
  return (
    <div className="min-w-[160px]">
      <div className="text-xs">{operationSummary(permission)}</div>
      {mutating ? (
        <div className="mt-1 flex flex-wrap items-center gap-1">
          <Tag color={permission.spec.execution === 'direct' ? toneTagColor('danger') : undefined}>
            {permission.spec.execution ? EXECUTION_LABELS[permission.spec.execution] || permission.spec.execution : msg('未设置执行环境')}
          </Tag>
          {permission.spec.constraints?.exec ? <Tag>{msg('约束 exec')}</Tag> : null}
        </div>
      ) : null}
    </div>
  )
}

function permissionScopeText(permission: AgentPermission): string {
  const namespaces = permission.spec.namespaces || []
  return namespaces.join(msg('、')) || '—'
}

function permissionTargetText(permission: AgentPermission): string {
  const kinds = permission.spec.target?.kinds || []
  const labels = permission.spec.target?.matchLabels || {}
  const labelText = Object.keys(labels)
    .map((key) => `${key}=${labels[key]}`)
    .join('，')
  return `${kinds.length ? kinds.join(msg('、')) : msg('全部命名空间类型')}${labelText ? ` · ${labelText}` : ''}`
}

/**
 * A session's extra read and operation scope, beside the session that owns it.
 *
 * The group's default read scope and group-wide extra grants stay on the group
 * page. This dialog is only about what was added for one session, by a person
 * or by an approved permission request.
 */
export function SessionPermissionsDialog({
  api,
  group,
  cluster,
  scopeNamespaces,
  session,
  ctx,
  onClose,
}: {
  api: AgentApi
  group: ResourceGroup
  cluster: string
  scopeNamespaces?: string[]
  session: AgentSession
  ctx?: Context
  onClose: () => void
}) {
  const msg = useMessage()

  const queryClient = useQueryClient()
  const [createOpen, setCreateOpen] = useState(false)
  const [simulatorOpen, setSimulatorOpen] = useState(false)
  const [previewPermission, setPreviewPermission] = useState<AgentPermission | null>(null)
  const namespace = session.metadata.namespace || group.metadata.namespace || ''
  const permissions = useAgentPermissions(api, namespace)
  const grants = sessionGrantsForSession(permissions.data?.items ?? [], session)
  const invalidate = () => queryClient.invalidateQueries({ queryKey: agentPermissionsQueryKey(namespace) })

  const revoke = useMutation({
    mutationFn: (permission: AgentPermission) => api.revokeAgentPermission(namespace, permission.metadata.name),
    onSuccess: () => {
      void message.success(msg('额外授权已撤销'))
      void invalidate()
    },
    onError: (error) => void message.error(userFacingError(error)),
  })
  const remove = useMutation({
    mutationFn: (permission: AgentPermission) => api.deleteAgentPermission(namespace, permission.metadata.name),
    onSuccess: () => {
      void message.success(msg('授权记录已删除'))
      void invalidate()
    },
    onError: (error) => void message.error(userFacingError(error)),
  })

  return (
    <>
      <Modal
        open
        title={msg('额外授权 · {{0}}', session.metadata.name)}
        onCancel={onClose}
        footer={<Button onClick={onClose}>{msg('关闭')}</Button>}
        width={1080}
        destroyOnHidden
        data-test="session-permissions-modal"
      >
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <Typography.Text type="secondary">
            {msg('组默认范围之外、仅对当前会话生效的授权。全组额外授权在资源组页面管理。')}
          </Typography.Text>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="small" aria-expanded={simulatorOpen} onClick={() => setSimulatorOpen((open) => !open)}>
              {simulatorOpen ? msg('收起权限模拟') : msg('模拟会话权限')}
            </Button>
            <Button size="small" icon={<RefreshCw size={14} />} loading={permissions.isFetching} onClick={() => void permissions.refetch()}>
              {msg('刷新')}
            </Button>
            <Button
              type="primary"
              size="small"
              icon={<Plus size={14} />}
              data-test="create-session-permission"
              onClick={() => setCreateOpen(true)}
            >
              {msg('追加授权')}
            </Button>
          </div>
        </div>
        {simulatorOpen ? <PermissionSimulator api={api} group={group} cluster={cluster} session={session} /> : null}
        {permissions.isError ? (
          <Alert className="mb-3" type="error" showIcon title={msg('额外授权加载失败')} description={userFacingError(permissions.error)} />
        ) : null}
        <Table<AgentPermission>
          rowKey={(permission) => permission.metadata.uid || `${permission.metadata.namespace || ''}/${permission.metadata.name}`}
          loading={permissions.isLoading}
          dataSource={grants}
          pagination={false}
          size="small"
          scroll={{ x: 900 }}
          locale={{ emptyText: msg('暂无额外授权，本会话只能读取组默认范围') }}
          columns={[
            {
              title: msg('授权'),
              key: 'permission',
              width: 210,
              render: (_, record) => (
                <div>
                  <Typography.Text strong>{record.metadata.name}</Typography.Text>
                  <div className="mt-1 flex flex-wrap items-center gap-1">
                    <Tag>{PERMISSION_SOURCE_LABELS[record.spec.source] || record.spec.source}</Tag>
                    {record.spec.effect === 'Deny' ? <Tag color={toneTagColor('danger')}>{msg('拒绝')}</Tag> : null}
                    {phaseBadge(record)}
                  </div>
                </div>
              ),
            },
            {
              title: msg('能力与执行环境'),
              key: 'capability',
              width: 250,
              render: (_, record) => <PermissionCapabilityCell permission={record} />,
            },
            {
              title: msg('命名空间'),
              key: 'scope',
              width: 120,
              render: (_, record) => <span className="text-xs">{permissionScopeText(record)}</span>,
            },
            {
              title: msg('对象范围'),
              key: 'target',
              width: 240,
              render: (_, record) => <span className="text-xs">{permissionTargetText(record)}</span>,
            },
            {
              title: msg('有效期'),
              key: 'ttl',
              width: 90,
              render: (_, record) => record.spec.ttl || msg('不限制'),
            },
            {
              title: msg('操作'),
              key: 'actions',
              width: 150,
              render: (_, record) => {
                const terminal = record.status?.phase === 'Revoked' || record.status?.phase === 'Expired'
                return (
                  <div className="flex flex-wrap items-center gap-1">
                    <Button
                      size="small"
                      type="link"
                      icon={<Eye size={13} />}
                      onClick={() => setPreviewPermission(record)}
                      data-test={`preview-grant-${record.metadata.name}`}
                    >
                      {msg('预览')}
                    </Button>
                    {terminal ? (
                      <Popconfirm
                        title={msg('删除授权记录 {{0}}？', record.metadata.name)}
                        description={msg('只移除这条记录；已经撤销或过期的授权不再参与任何判定。')}
                        okText={msg('删除')}
                        okButtonProps={{ danger: true }}
                        cancelText={msg('取消')}
                        onConfirm={() => remove.mutate(record)}
                      >
                        <Button
                          size="small"
                          type="link"
                          danger
                          icon={<Trash2 size={13} />}
                          data-test={`delete-grant-${record.metadata.name}`}
                        >
                          {msg('删除')}
                        </Button>
                      </Popconfirm>
                    ) : (
                      <Popconfirm
                        title={msg('撤销授权 {{0}}？', record.metadata.name)}
                        description={msg('撤销后，本会话立即失去这条额外授权。')}
                        okText={msg('撤销')}
                        okButtonProps={{ danger: true }}
                        cancelText={msg('取消')}
                        onConfirm={() => revoke.mutate(record)}
                      >
                        <Button
                          size="small"
                          type="link"
                          danger
                          icon={<Trash2 size={13} />}
                          data-test={`revoke-grant-${record.metadata.name}`}
                        >
                          {msg('撤销')}
                        </Button>
                      </Popconfirm>
                    )}
                  </div>
                )
              },
            },
          ]}
        />
      </Modal>
      {createOpen ? (
        <PermissionCreateDialog
          api={api}
          namespace={namespace}
          cluster={cluster}
          group={group}
          session={session}
          scopeNamespaces={scopeNamespaces}
          ctx={ctx}
          onClose={() => setCreateOpen(false)}
        />
      ) : null}
      {previewPermission ? (
        <PermissionPreviewDialog api={api} permission={previewPermission} onClose={() => setPreviewPermission(null)} />
      ) : null}
    </>
  )
}
