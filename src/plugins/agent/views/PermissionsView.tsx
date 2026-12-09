import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Input, Modal, Popconfirm, Select, Space, Table, Tag, Tooltip, Typography, message } from 'antd'
import { Plus, RefreshCw, Trash2 } from 'lucide-react'
import { useState } from 'react'
import type { AgentApi } from '@/api/agent'
import type { AgentPermission, AgentPermissionResolved } from '@/types/agent'
import type { AgentScope } from '../AgentConsole'
import { userFacingError } from '../../shared'
import { formatDate } from '@/utils/format'

const phaseColor: Record<string, string> = { Active: 'green', Pending: 'gold', Expired: 'default', Revoked: 'red' }
const sourceLabel: Record<string, string> = { Baseline: '基线', Manual: '人工', Request: '申请' }

/** 范围预览：审批人读的数量级，不是决定本身。 */
export function ResolvedPreview({ resolved }: { resolved: AgentPermissionResolved }) {
  return (
    <div data-test="resolved-preview">
      <Typography.Paragraph className="!mb-1">
        覆盖 <Typography.Text strong>{resolved.objects}</Typography.Text> 个对象 ·{' '}
        <Typography.Text strong>{resolved.namespaces}</Typography.Text> 个命名空间
        {resolved.truncated ? (
          <Tag color="warning" className="ml-2">
            结果已截断
          </Tag>
        ) : null}
      </Typography.Paragraph>
      {resolved.sample?.length ? (
        <Typography.Paragraph type="secondary" className="!mb-0 text-xs">
          样例：{resolved.sample.slice(0, 6).join('、')}
          {resolved.sample.length > 6 ? ' 等' : ''}
        </Typography.Paragraph>
      ) : null}
    </div>
  )
}

function CreatePermissionDialog({ api, scope, open, onClose }: { api: AgentApi; scope: AgentScope; open: boolean; onClose: () => void }) {
  const queryClient = useQueryClient()
  const [submitting, setSubmitting] = useState(false)
  const [name, setName] = useState('')
  const [namespaces, setNamespaces] = useState(scope.namespace)
  const [cluster, setCluster] = useState(scope.cluster)
  const [tools, setTools] = useState('get_resource, get_events')

  const submit = async () => {
    if (!name.trim()) {
      void message.error('授权名称不能为空')
      return
    }
    setSubmitting(true)
    try {
      await api.createAgentPermission({
        namespace: scope.namespace,
        name: name.trim(),
        cluster,
        namespaces: namespaces
          .split(/[,，]/)
          .map((entry) => entry.trim())
          .filter(Boolean),
        tools: tools
          .split(/[,，]/)
          .map((entry) => entry.trim())
          .filter(Boolean) as AgentPermission['spec']['tools'],
        effect: 'Allow',
      })
      void message.success(`授权 ${name} 已创建，等待控制器生效`)
      void queryClient.invalidateQueries({ queryKey: ['agent', 'permissions'] })
      onClose()
    } catch (error) {
      void message.error(userFacingError(error))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal
      title="新建授权"
      open={open}
      onOk={submit}
      onCancel={onClose}
      okText="创建"
      cancelText="取消"
      confirmLoading={submitting}
      destroyOnHidden
      data-test="create-permission-modal"
    >
      <Alert
        type="info"
        showIcon
        className="mb-3"
        title="在当前工作空间创建"
        description={`授权挂在 ${scope.namespace}；覆盖范围由下面的命名空间与工具决定。`}
      />
      <Space direction="vertical" className="w-full">
        <Input placeholder="名称，如 perm-shop-readonly" value={name} onChange={(event) => setName(event.target.value)} />
        <Select value={cluster} onChange={setCluster} options={scope.clusters} placeholder="集群" data-test="permission-cluster" />
        <Input placeholder="命名空间，逗号分隔" value={namespaces} onChange={(event) => setNamespaces(event.target.value)} />
        <Input placeholder="工具，逗号分隔（留空 = 组内全部读工具）" value={tools} onChange={(event) => setTools(event.target.value)} />
      </Space>
    </Modal>
  )
}

/** 授权：三类判定与吸收关系在这里可见，附范围预览。 */
export function PermissionsView({ api, scope }: { api: AgentApi; scope: AgentScope }) {
  const queryClient = useQueryClient()
  const [createOpen, setCreateOpen] = useState(false)
  const [preview, setPreview] = useState<{ name: string; resolved: AgentPermissionResolved } | null>(null)

  const permissions = useQuery({ queryKey: ['agent', 'permissions'], queryFn: () => api.listAgentPermissions() })

  const resolve = useMutation({
    mutationFn: (permission: AgentPermission) => api.resolveAgentPermission(permission.metadata.namespace || '', permission.metadata.name),
    onSuccess: (resolved, permission) => setPreview({ name: permission.metadata.name, resolved }),
    onError: (error) => void message.error(userFacingError(error)),
  })

  const revoke = useMutation({
    mutationFn: (permission: AgentPermission) => api.revokeAgentPermission(permission.metadata.namespace || '', permission.metadata.name),
    onSuccess: () => {
      void message.success('授权已撤销')
      void queryClient.invalidateQueries({ queryKey: ['agent', 'permissions'] })
    },
    onError: (error) => void message.error(userFacingError(error)),
  })

  return (
    <div>
      <Space className="mb-3 w-full justify-between">
        <Typography.Text type="secondary">更宽的授权会吸收同键更窄的授权；被吸收的授权保留在列表里并标注吸收方。</Typography.Text>
        <Space>
          <Button icon={<RefreshCw size={14} />} onClick={() => void permissions.refetch()} loading={permissions.isFetching}>
            刷新
          </Button>
          <Button type="primary" icon={<Plus size={14} />} data-test="create-permission" onClick={() => setCreateOpen(true)}>
            新建授权
          </Button>
        </Space>
      </Space>
      {permissions.isError ? (
        <Alert type="error" showIcon title="授权列表加载失败" description={userFacingError(permissions.error)} className="mb-3" />
      ) : null}
      <Table<AgentPermission>
        rowKey={(permission) => permission.metadata.uid || permission.metadata.name}
        loading={permissions.isLoading}
        dataSource={permissions.data?.items}
        pagination={false}
        size="small"
        locale={{ emptyText: '暂无授权' }}
        columns={[
          { title: '授权', dataIndex: ['metadata', 'name'], width: 220 },
          {
            title: '来源',
            key: 'source',
            width: 90,
            render: (_, record) => <Tag>{sourceLabel[record.spec.source] || record.spec.source}</Tag>,
          },
          {
            title: '阶段',
            key: 'phase',
            width: 100,
            render: (_, record) => <Tag color={phaseColor[record.status?.phase || 'Pending']}>{record.status?.phase || 'Pending'}</Tag>,
          },
          {
            title: '范围',
            key: 'scope',
            render: (_, record) => (
              <span>
                {(record.spec.namespaces || []).join('、') || '—'}
                <span className="text-gray-500">
                  {' '}
                  · {(record.spec.target?.kinds || []).length || '全部'} 类
                  {(record.spec.tools || []).length ? ` · ${(record.spec.tools || []).length} 工具` : ' · 全部读工具'}
                </span>
              </span>
            ),
          },
          {
            title: '吸收',
            key: 'absorb',
            width: 160,
            render: (_, record) =>
              record.status?.absorbedBy ? (
                <Tooltip title={`本授权的范围被 ${record.status.absorbedBy} 完全覆盖，判定由吸收方作出`}>
                  <Tag color="purple">被 {record.status.absorbedBy} 吸收</Tag>
                </Tooltip>
              ) : record.status?.absorbedCount ? (
                <Tag color="purple">吸收 {record.status.absorbedCount} 条</Tag>
              ) : (
                <span className="text-gray-400">—</span>
              ),
          },
          { title: '创建时间', key: 'created', width: 160, render: (_, record) => formatDate(record.metadata.creationTimestamp) },
          {
            title: '操作',
            key: 'actions',
            width: 210,
            render: (_, record) => (
              <Space>
                <Button size="small" type="link" data-test={`resolve-${record.metadata.name}`} onClick={() => resolve.mutate(record)}>
                  范围预览
                </Button>
                {record.status?.phase === 'Active' ? (
                  <Popconfirm
                    title={`撤销授权 ${record.metadata.name}？`}
                    description="撤销后依赖它的会话立即失去对应判定。"
                    okText="撤销"
                    cancelText="取消"
                    onConfirm={() => revoke.mutate(record)}
                  >
                    <Button size="small" type="link" danger icon={<Trash2 size={13} />}>
                      撤销
                    </Button>
                  </Popconfirm>
                ) : null}
              </Space>
            ),
          },
        ]}
      />
      <CreatePermissionDialog api={api} scope={scope} open={createOpen} onClose={() => setCreateOpen(false)} />
      <Modal
        title={`范围预览 · ${preview?.name || ''}`}
        open={Boolean(preview)}
        onOk={() => setPreview(null)}
        onCancel={() => setPreview(null)}
        footer={null}
        data-test="resolved-modal"
      >
        {preview ? <ResolvedPreview resolved={preview.resolved} /> : null}
      </Modal>
    </div>
  )
}
