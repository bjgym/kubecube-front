import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Collapse, Form, Input, Modal, Popconfirm, Select, Table, Tag, Typography, message } from 'antd'
import { Plus, RefreshCw, Trash2 } from 'lucide-react'
import { useState } from 'react'
import type { AgentApi } from '@/api/agent'
import { permissionCreateDenied } from '@/domain/agent-access'
import { PERMISSION_PHASE_LABELS, PERMISSION_SOURCE_LABELS, sessionGrantsForSession } from '@/domain/agent-permission'
import {
  denyConfirmation,
  parseKinds,
  parseMatchLabels,
  parseNamespaces,
  permissionProblem,
  PERMISSION_EFFECTS,
  TTL_OPTIONS,
} from '@/domain/agent-session'
import type { Tone } from '@/shell/components/feedback.tsx'
import { StatusBadge, toneTagColor } from '@/shell/components/feedback.tsx'
import { agentReadTools, type AgentPermission, type AgentSession, type ResourceGroup } from '@/types/agent'
import { userFacingError } from '../../shared'
import { useAgentAccess } from '../use-access'
import { agentPermissionsQueryKey, useAgentPermissions } from '../use-permissions'

const phaseTone: Record<string, Tone> = { Active: 'success', Pending: 'warning', Expired: 'neutral', Revoked: 'danger' }

function phaseBadge(permission: AgentPermission) {
  const phase = permission.status?.phase
  if (!phase) return <StatusBadge tone="neutral">未记录</StatusBadge>
  return <StatusBadge tone={phaseTone[phase] || 'neutral'}>{PERMISSION_PHASE_LABELS[phase] || phase}</StatusBadge>
}

/**
 * A session's extra read scope, beside the session that owns it.
 *
 * The group's default read scope is a property of the group and stays on the
 * group page. This dialog is only about what was added for one session, either
 * by a person or by an approved permission request.
 */
export function SessionPermissionsDialog({
  api,
  group,
  cluster,
  session,
  onClose,
}: {
  api: AgentApi
  group: ResourceGroup
  cluster: string
  session: AgentSession
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const [createOpen, setCreateOpen] = useState(false)
  const namespace = session.metadata.namespace || group.metadata.namespace || ''
  const permissions = useAgentPermissions(api, namespace)
  const grants = sessionGrantsForSession(permissions.data?.items ?? [], session)
  const invalidate = () => queryClient.invalidateQueries({ queryKey: agentPermissionsQueryKey(namespace) })

  const revoke = useMutation({
    mutationFn: (permission: AgentPermission) => api.revokeAgentPermission(namespace, permission.metadata.name),
    onSuccess: () => {
      void message.success('额外授权已撤销')
      void invalidate()
    },
    onError: (error) => void message.error(userFacingError(error)),
  })
  const remove = useMutation({
    mutationFn: (permission: AgentPermission) => api.deleteAgentPermission(namespace, permission.metadata.name),
    onSuccess: () => {
      void message.success('授权记录已删除')
      void invalidate()
    },
    onError: (error) => void message.error(userFacingError(error)),
  })

  return (
    <>
      <Modal
        open
        title={`额外授权 · ${session.metadata.name}`}
        onCancel={onClose}
        footer={<Button onClick={onClose}>关闭</Button>}
        width={920}
        destroyOnHidden
        data-test="session-permissions-modal"
      >
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <Typography.Text type="secondary">组默认范围之外，仅对当前会话生效。</Typography.Text>
          <div className="flex items-center gap-2">
            <Button size="small" icon={<RefreshCw size={14} />} loading={permissions.isFetching} onClick={() => void permissions.refetch()}>
              刷新
            </Button>
            <Button
              type="primary"
              size="small"
              icon={<Plus size={14} />}
              data-test="create-session-permission"
              onClick={() => setCreateOpen(true)}
            >
              追加授权
            </Button>
          </div>
        </div>
        {permissions.isError ? (
          <Alert className="mb-3" type="error" showIcon title="额外授权加载失败" description={userFacingError(permissions.error)} />
        ) : null}
        <Table<AgentPermission>
          rowKey={(permission) => permission.metadata.uid || `${permission.metadata.namespace || ''}/${permission.metadata.name}`}
          loading={permissions.isLoading}
          dataSource={grants}
          pagination={false}
          size="small"
          scroll={{ x: 760 }}
          locale={{ emptyText: '暂无额外授权，本会话只能读取组默认范围' }}
          columns={[
            {
              title: '授权',
              key: 'permission',
              width: 210,
              render: (_, record) => (
                <div>
                  <Typography.Text strong>{record.metadata.name}</Typography.Text>
                  <div className="mt-1 flex flex-wrap items-center gap-1">
                    <Tag>{PERMISSION_SOURCE_LABELS[record.spec.source] || record.spec.source}</Tag>
                    {record.spec.effect === 'Deny' ? <Tag color={toneTagColor('danger')}>拒绝</Tag> : null}
                    {phaseBadge(record)}
                  </div>
                </div>
              ),
            },
            {
              title: '可读范围',
              key: 'scope',
              width: 230,
              render: (_, record) => {
                const namespaces = record.spec.namespaces || []
                const kinds = record.spec.target?.kinds || []
                const labels = record.spec.target?.matchLabels || {}
                const labelText = Object.keys(labels)
                  .map((key) => `${key}=${labels[key]}`)
                  .join('，')
                return (
                  <div className="min-w-[150px]">
                    <div>{namespaces.join('、') || '—'}</div>
                    <div className="text-xs text-ink-weak">
                      {kinds.length ? kinds.join('、') : '全部类型'}
                      {labelText ? ` · ${labelText}` : ''}
                    </div>
                  </div>
                )
              },
            },
            {
              title: '工具',
              key: 'tools',
              width: 190,
              render: (_, record) => <span className="text-xs">{(record.spec.tools || []).join('、') || '全部读工具'}</span>,
            },
            {
              title: '有效期',
              key: 'ttl',
              width: 90,
              render: (_, record) => record.spec.ttl || '不限制',
            },
            {
              title: '操作',
              key: 'actions',
              width: 90,
              render: (_, record) => {
                const terminal = record.status?.phase === 'Revoked' || record.status?.phase === 'Expired'
                return terminal ? (
                  <Popconfirm
                    title={`删除授权记录 ${record.metadata.name}？`}
                    description="只移除这条记录；已经撤销或过期的授权不再参与任何判定。"
                    okText="删除"
                    okButtonProps={{ danger: true }}
                    cancelText="取消"
                    onConfirm={() => remove.mutate(record)}
                  >
                    <Button size="small" type="link" danger icon={<Trash2 size={13} />} data-test={`delete-grant-${record.metadata.name}`}>
                      删除
                    </Button>
                  </Popconfirm>
                ) : (
                  <Popconfirm
                    title={`撤销授权 ${record.metadata.name}？`}
                    description="撤销后，本会话立即失去这条额外授权。"
                    okText="撤销"
                    okButtonProps={{ danger: true }}
                    cancelText="取消"
                    onConfirm={() => revoke.mutate(record)}
                  >
                    <Button size="small" type="link" danger icon={<Trash2 size={13} />} data-test={`revoke-grant-${record.metadata.name}`}>
                      撤销
                    </Button>
                  </Popconfirm>
                )
              },
            },
          ]}
        />
      </Modal>
      {createOpen ? (
        <CreateSessionPermissionDialog api={api} group={group} cluster={cluster} session={session} onClose={() => setCreateOpen(false)} />
      ) : null}
    </>
  )
}

function CreateSessionPermissionDialog({
  api,
  group,
  cluster,
  session,
  onClose,
}: {
  api: AgentApi
  group: ResourceGroup
  cluster: string
  session: AgentSession
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const namespace = session.metadata.namespace || group.metadata.namespace || ''
  const [submitting, setSubmitting] = useState(false)
  const [attempted, setAttempted] = useState(false)
  const [name, setName] = useState('')
  const [namespaces, setNamespaces] = useState(namespace)
  const [tools, setTools] = useState<string[]>(['get_resource', 'get_events'])
  const [kinds, setKinds] = useState('')
  const [labels, setLabels] = useState('')
  const [effect, setEffect] = useState<'Allow' | 'Deny'>('Allow')
  const [ttl, setTtl] = useState('')

  const createPermission = useAgentAccess({
    cluster,
    namespace,
    verb: 'create',
    resource: 'agentpermissions',
  })
  const createDenied = createPermission.data === false
  const parsedNamespaces = parseNamespaces(namespaces)
  const parsedKinds = parseKinds(kinds)
  const labelParse = parseMatchLabels(labels)
  const problem =
    permissionProblem({
      name: name.trim(),
      namespaces: parsedNamespaces,
      kinds: parsedKinds,
      effect,
      ttl,
      tools,
    }) || labelParse.problem

  const submit = async () => {
    setAttempted(true)
    if (createDenied) {
      void message.error(permissionCreateDenied(namespace))
      return
    }
    if (problem) {
      void message.error(problem)
      return
    }
    if (effect === 'Deny') {
      const confirmed = await new Promise<boolean>((resolve) => {
        Modal.confirm({
          title: '创建拒绝规则',
          content: denyConfirmation({ namespaces: parsedNamespaces, kinds: parsedKinds }),
          okText: '确认创建',
          okButtonProps: { danger: true },
          cancelText: '取消',
          onOk: () => resolve(true),
          onCancel: () => resolve(false),
        })
      })
      if (!confirmed) return
    }
    setSubmitting(true)
    try {
      await api.createAgentPermission({
        namespace,
        name: name.trim(),
        cluster,
        session: {
          name: session.metadata.name,
          namespace: session.metadata.namespace || namespace,
          ...(session.metadata.uid ? { uid: String(session.metadata.uid) } : {}),
        },
        namespaces: parsedNamespaces,
        ...(parsedKinds.length ? { kinds: parsedKinds } : {}),
        matchLabels: labelParse.labels,
        tools: tools as AgentPermission['spec']['tools'],
        effect,
        ...(ttl.trim() ? { ttl: ttl.trim() } : {}),
      })
      void message.success(`额外授权 ${name.trim()} 已创建`)
      void queryClient.invalidateQueries({ queryKey: agentPermissionsQueryKey(namespace) })
      onClose()
    } catch (error) {
      void message.error(userFacingError(error))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal
      open
      title={`追加授权 · ${session.metadata.name}`}
      onOk={submit}
      onCancel={onClose}
      okText="创建"
      cancelText="取消"
      confirmLoading={submitting}
      okButtonProps={{ disabled: createDenied }}
      destroyOnHidden
      data-test="create-session-permission-modal"
    >
      {createDenied ? (
        <Alert
          className="mb-3"
          type="warning"
          showIcon
          title="没有创建授权的权限"
          description={permissionCreateDenied(namespace)}
          action={
            <Button size="small" loading={createPermission.isFetching} onClick={() => void createPermission.refetch()}>
              重新检查
            </Button>
          }
        />
      ) : null}
      {attempted && problem ? <Alert className="mb-3" type="warning" showIcon title="请检查填写" description={problem} /> : null}
      <Form layout="vertical">
        <Form.Item label="授权名称" required>
          <Input placeholder="如 perm-shop-readonly" value={name} onChange={(event) => setName(event.target.value)} />
        </Form.Item>
        <Form.Item label="可读命名空间" required extra="默认当前空间；多个用逗号分隔。">
          <Input
            placeholder="如 online-shop, shop-staging"
            value={namespaces}
            onChange={(event) => setNamespaces(event.target.value)}
            data-test="session-permission-namespaces"
          />
        </Form.Item>
        <Form.Item label="可读工具" required>
          <Select
            mode="multiple"
            value={tools}
            options={agentReadTools.map((tool) => ({ value: tool, label: tool }))}
            onChange={(values) => setTools(values)}
            data-test="session-permission-tools"
          />
        </Form.Item>
        <Form.Item label="有效期">
          <Select
            allowClear
            placeholder="不限制"
            value={ttl || undefined}
            options={TTL_OPTIONS.map((option) => ({ value: option.value, label: option.label }))}
            onChange={(value) => setTtl(value || '')}
            data-test="permission-ttl"
          />
        </Form.Item>
        <Collapse
          size="small"
          items={[
            {
              key: 'advanced',
              label: '高级范围（可选）',
              children: (
                <>
                  <Form.Item label="效果">
                    <Select
                      value={effect}
                      options={PERMISSION_EFFECTS.map((entry) => ({ value: entry.value, label: entry.label }))}
                      onChange={setEffect}
                      data-test="permission-effect"
                    />
                  </Form.Item>
                  <Form.Item label="对象类型">
                    <Input
                      placeholder="如 apps/v1/Deployment, v1/ConfigMap；留空表示全部"
                      value={kinds}
                      onChange={(event) => setKinds(event.target.value)}
                    />
                  </Form.Item>
                  <Form.Item label="标签选择">
                    <Input placeholder="如 app=shop-web" value={labels} onChange={(event) => setLabels(event.target.value)} />
                  </Form.Item>
                </>
              ),
            },
          ]}
        />
      </Form>
    </Modal>
  )
}
