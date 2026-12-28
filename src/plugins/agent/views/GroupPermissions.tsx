import { msg, useMessage } from '@/shell/i18n/messages'
import type { Context } from '@deepseek-ai/cordis'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Popconfirm, Table, Tag, Typography, message } from 'antd'
import { Eye, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { useState } from 'react'
import type { AgentApi } from '@/api/agent'
import { EXECUTION_LABELS, operationSummary, operationsOfPermission } from '@/domain/agent-permission-draft'
import { PERMISSION_PHASE_LABELS, PERMISSION_SOURCE_LABELS, groupGrantsForGroup } from '@/domain/agent-permission'
import { Panel, PanelBody, Section } from '@/shell/components/primitives.tsx'
import { StatusBadge, toneTagColor, type Tone } from '@/shell/components/feedback.tsx'
import type { AgentPermission, ResourceGroup } from '@/types/agent'
import { userFacingError } from '../../shared'
import { agentPermissionsQueryKey, useAgentPermissions } from '../use-permissions'
import { PermissionCreateDialog } from './PermissionEditor'
import { PermissionPreviewDialog } from './PermissionPreview'

const phaseTone: Record<string, Tone> = { Active: 'success', Pending: 'warning', Expired: 'neutral', Revoked: 'danger' }

function capabilityText(permission: AgentPermission): string {
  const operations = operationsOfPermission(permission)
  const mutating = operations.some((operation) => operation === 'apply' || operation === 'delete' || operation === 'exec')
  return `${operationSummary(permission)}${mutating ? ` · ${permission.spec.execution ? EXECUTION_LABELS[permission.spec.execution] || permission.spec.execution : msg('未设置执行环境')}` : ''}`
}

function targetText(permission: AgentPermission): string {
  const namespaces = permission.spec.namespaces || []
  const kinds = permission.spec.target?.kinds || []
  const labels = permission.spec.target?.matchLabels || {}
  const labelText = Object.keys(labels)
    .map((key) => `${key}=${labels[key]}`)
    .join('，')
  return `${namespaces.join(msg('、')) || '—'} · ${kinds.length ? kinds.join(msg('、')) : msg('全部类型')}${labelText ? ` · ${labelText}` : ''}`
}

/**
 * Extra authorizations whose scope is the whole group. They are separate from
 * the group's default read baseline: a person adds them deliberately, and they
 * apply to existing and future sessions alike.
 */
export function GroupExtraPermissions({
  api,
  group,
  cluster,
  scopeNamespaces,
  ctx,
}: {
  api: AgentApi
  group: ResourceGroup
  cluster: string
  scopeNamespaces?: string[]
  ctx?: Context
}) {
  const msg = useMessage()

  const queryClient = useQueryClient()
  const [createOpen, setCreateOpen] = useState(false)
  const [previewPermission, setPreviewPermission] = useState<AgentPermission | null>(null)
  const namespace = group.metadata.namespace || ''
  const permissions = useAgentPermissions(api, namespace)
  const grants = groupGrantsForGroup(permissions.data?.items ?? [], group)
  const invalidate = () => queryClient.invalidateQueries({ queryKey: agentPermissionsQueryKey(namespace) })
  const revoke = useMutation({
    mutationFn: (permission: AgentPermission) => api.revokeAgentPermission(namespace, permission.metadata.name),
    onSuccess: () => {
      void message.success(msg('组授权已撤销'))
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
    <Panel className="mb-4" data-test="group-extra-permissions">
      <PanelBody>
        <Section
          title={msg('全组额外授权')}
          description={msg('作用于该资源组所有会话（包括之后新建的会话）的额外能力；组默认读取是另一条基线，不在此列表中。')}
          extra={
            <div className="flex items-center gap-2">
              <Button
                size="small"
                icon={<RefreshCw size={14} />}
                loading={permissions.isFetching}
                onClick={() => void permissions.refetch()}
              >
                {msg('刷新')}
              </Button>
              <Button
                size="small"
                type="primary"
                icon={<Plus size={14} />}
                data-test="create-group-permission"
                onClick={() => setCreateOpen(true)}
              >
                {msg('追加组授权')}
              </Button>
            </div>
          }
        >
          {permissions.isError ? (
            <Alert className="mb-3" type="error" showIcon title={msg('组授权加载失败')} description={userFacingError(permissions.error)} />
          ) : null}
          <Table<AgentPermission>
            rowKey={(permission) => permission.metadata.uid || `${permission.metadata.namespace || ''}/${permission.metadata.name}`}
            loading={permissions.isLoading}
            dataSource={grants}
            pagination={false}
            size="small"
            scroll={{ x: 760 }}
            locale={{ emptyText: msg('暂无全组额外授权') }}
            columns={[
              {
                title: msg('授权'),
                key: 'permission',
                width: 190,
                render: (_, record) => (
                  <div>
                    <Typography.Text strong>{record.metadata.name}</Typography.Text>
                    <div className="mt-1 flex flex-wrap items-center gap-1">
                      <Tag>{PERMISSION_SOURCE_LABELS[record.spec.source] || record.spec.source}</Tag>
                      {record.spec.effect === 'Deny' ? <Tag color={toneTagColor('danger')}>{msg('拒绝')}</Tag> : null}
                      <StatusBadge tone={phaseTone[record.status?.phase || ''] || 'neutral'}>
                        {PERMISSION_PHASE_LABELS[record.status?.phase || ''] || msg('未记录')}
                      </StatusBadge>
                    </div>
                  </div>
                ),
              },
              {
                title: msg('能力与执行环境'),
                key: 'capability',
                width: 240,
                render: (_, record) => <span className="text-xs">{capabilityText(record)}</span>,
              },
              {
                title: msg('对象范围'),
                key: 'target',
                width: 250,
                render: (_, record) => <span className="text-xs">{targetText(record)}</span>,
              },
              { title: msg('有效期'), key: 'ttl', width: 90, render: (_, record) => record.spec.ttl || msg('不限制') },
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
                        data-test={`preview-group-grant-${record.metadata.name}`}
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
                            data-test={`delete-group-grant-${record.metadata.name}`}
                          >
                            {msg('删除')}
                          </Button>
                        </Popconfirm>
                      ) : (
                        <Popconfirm
                          title={msg('撤销组授权 {{0}}？', record.metadata.name)}
                          description={msg('撤销后，该组所有会话立即失去这条授权。')}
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
                            data-test={`revoke-group-grant-${record.metadata.name}`}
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
        </Section>
      </PanelBody>
      {createOpen ? (
        <PermissionCreateDialog
          api={api}
          namespace={namespace}
          cluster={cluster}
          group={group}
          defaultScope="group"
          scopeNamespaces={scopeNamespaces}
          ctx={ctx}
          onClose={() => setCreateOpen(false)}
        />
      ) : null}
      {previewPermission ? (
        <PermissionPreviewDialog api={api} permission={previewPermission} onClose={() => setPreviewPermission(null)} />
      ) : null}
    </Panel>
  )
}
