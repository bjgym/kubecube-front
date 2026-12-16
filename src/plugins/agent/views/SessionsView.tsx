import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Form, Input, Modal, Popconfirm, Select, Space, Table, Tag, Typography, message } from 'antd'
import { KeyRound, Plus, RefreshCw, RotateCcw } from 'lucide-react'
import { useState } from 'react'
import type { AgentApi } from '@/api/agent'
import type { Tone } from '@/shell/components/feedback.tsx'
import { StatusBadge, toneTagColor } from '@/shell/components/feedback.tsx'
import { Panel, PanelToolbar } from '@/shell/components/primitives.tsx'
import type { AgentSession, ResourceGroup } from '@/types/agent'
import { sessionCreateDenied } from '@/domain/agent-access'
import { sessionInput, sessionProblem, SESSION_MODES, TTL_OPTIONS, validTtl } from '@/domain/agent-session'
import { userFacingError } from '../../shared'
import { formatDate, fromNow } from '@/utils/format'
import { useAgentAccess } from '../use-access'

/**
 * The lifecycle words a session can be in. `Readonly` and `sandbox` are modes, not
 * statuses; the phases are the platform's own, so the classification stays here
 * while the colour comes from the shell's tone palette.
 */
const phaseTone: Record<string, Tone> = { Ready: 'success', Pending: 'warning', Expired: 'neutral', Revoked: 'danger' }
const modeLabel: Record<string, string> = { readonly: '只读', sandbox: '沙箱' }

interface SessionForm {
  name: string
  mode: 'readonly' | 'sandbox'
  /** The client the session is issued to; empty means the controller's default. */
  client?: string
  /** The sandbox lifetime; empty means unbounded. */
  ttl?: string
}

/** 一次性令牌弹层：字符串只显示一次，之后对象上只有 jti。 */
function TokenRevealDialog({ token, onClose }: { token: string; onClose: () => void }) {
  return (
    <Modal
      title="会话令牌（仅显示一次）"
      open
      onOk={onClose}
      onCancel={onClose}
      okText="我已保存"
      cancelText="关闭"
      data-test="token-reveal"
    >
      <Alert
        type="warning"
        showIcon
        className="mb-3"
        title="关闭后无法再次查看该令牌"
        description="请立即复制保存；平台只保留令牌的 jti 标识，不保存字符串本身。"
      />
      <Typography.Paragraph code copyable className="!mb-0 break-all">
        {token}
      </Typography.Paragraph>
    </Modal>
  )
}

/** 会话：资源组下的 AI 会话记录，Ready 后才能签发一次性令牌。 */
export function SessionsView({ api, group }: { api: AgentApi; group: ResourceGroup }) {
  const queryClient = useQueryClient()
  const [revealed, setRevealed] = useState<{ name: string; token: string } | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const [form] = Form.useForm<SessionForm>()
  const namespace = group.metadata.namespace || ''
  const name = group.metadata.name

  const sessions = useQuery({
    queryKey: ['agent', 'sessions', namespace, name],
    queryFn: () => api.listSessions(namespace, name),
  })
  const createPermission = useAgentAccess({
    cluster: group.spec.cluster,
    namespace,
    verb: 'create',
    resource: 'agentsessions',
  })
  const createDenied = createPermission.data === false

  const issueToken = useMutation({
    mutationFn: (session: AgentSession) => api.issueSessionToken(namespace, session.metadata.name),
    onSuccess: ({ token }, session) => {
      setRevealed({ name: session.metadata.name, token })
      void queryClient.invalidateQueries({ queryKey: ['agent', 'sessions', namespace, name] })
    },
    onError: (error) => void message.error(userFacingError(error)),
  })

  const revoke = useMutation({
    mutationFn: (session: AgentSession) => api.revokeSession(namespace, session.metadata.name),
    onSuccess: () => {
      void message.success('会话已撤销')
      void queryClient.invalidateQueries({ queryKey: ['agent', 'sessions', namespace, name] })
    },
    onError: (error) => void message.error(userFacingError(error)),
  })

  const create = useMutation({
    mutationFn: (values: SessionForm) => {
      const input = sessionInput(values)
      if (!input) throw new Error(sessionProblem(values) || '会话参数不完整')
      return api.createSession(namespace, name, input)
    },
    onSuccess: (session) => {
      void message.success(`会话 ${session.metadata.name} 已创建，等待控制器推进到 Ready`)
      setCreateOpen(false)
      form.resetFields()
      void queryClient.invalidateQueries({ queryKey: ['agent', 'sessions', namespace, name] })
    },
    onError: (error) => void message.error(userFacingError(error)),
  })

  const submitCreate = async () => {
    if (createDenied) {
      void message.error(sessionCreateDenied(namespace))
      return
    }
    try {
      const values = await form.validateFields()
      create.mutate(values)
    } catch {
      // 表单校验失败由 Form 自身呈现；不需要额外提示。
    }
  }

  return (
    <div>
      {sessions.isError ? (
        <Alert type="error" showIcon title="会话列表加载失败" description={userFacingError(sessions.error)} className="mb-3" />
      ) : null}
      {createDenied ? (
        <Alert
          className="mb-3"
          type="warning"
          showIcon
          title="没有新建会话的权限"
          description={sessionCreateDenied(namespace)}
          action={
            <Button size="small" loading={createPermission.isFetching} onClick={() => void createPermission.refetch()}>
              重新检查
            </Button>
          }
        />
      ) : null}
      <Panel>
        <PanelToolbar
          start={
            <Typography.Text type="secondary">
              资源组 <Typography.Text code>{name}</Typography.Text>
              下的会话；创建后的会话由控制器推进到 Ready，令牌只在 Ready 后签发一次。
            </Typography.Text>
          }
          end={
            <>
              <Button icon={<RefreshCw size={14} />} onClick={() => void sessions.refetch()} loading={sessions.isFetching}>
                刷新
              </Button>
              <Button
                type="primary"
                icon={<Plus size={14} />}
                data-test="create-session"
                disabled={createDenied}
                onClick={() => setCreateOpen(true)}
              >
                新建会话
              </Button>
            </>
          }
        />
        <Table<AgentSession>
          rowKey={(session) => session.metadata.uid || session.metadata.name}
          loading={sessions.isLoading}
          dataSource={sessions.data?.items}
          pagination={false}
          size="small"
          locale={{ emptyText: '该资源组下暂无会话' }}
          columns={[
            { title: '会话', dataIndex: ['metadata', 'name'], width: 220 },
            {
              title: '模式',
              key: 'mode',
              width: 90,
              render: (_, record) => (
                <Tag color={record.spec.mode === 'sandbox' ? toneTagColor('info') : undefined}>
                  {modeLabel[record.spec.mode || 'readonly'] || record.spec.mode}
                </Tag>
              ),
            },
            {
              title: '发起方',
              key: 'owner',
              render: (_, record) =>
                `${record.spec.owner?.user || '—'}${record.spec.owner?.client ? ` · ${record.spec.owner.client}` : ''}`,
            },
            {
              title: '阶段',
              key: 'phase',
              width: 100,
              render: (_, record) => {
                const phase = record.status?.phase || 'Pending'
                return <StatusBadge status={phase} tone={phaseTone[phase]} />
              },
            },
            {
              title: '沙箱',
              key: 'sandbox',
              render: (_, record) =>
                record.status?.sandboxNamespace || (record.spec.mode === 'sandbox' ? record.spec.sandbox?.ttl || '—' : '—'),
            },
            {
              title: '到期',
              key: 'expires',
              width: 160,
              render: (_, record) => (record.status?.expiresAt ? fromNow(record.status.expiresAt) : '—'),
            },
            { title: '调用', dataIndex: ['status', 'actions'], width: 70 },
            {
              title: '最近使用',
              key: 'lastUsed',
              width: 150,
              render: (_, record) => (record.status?.lastUsedAt ? fromNow(record.status.lastUsedAt) : '—'),
            },
            { title: '创建时间', key: 'created', width: 160, render: (_, record) => formatDate(record.metadata.creationTimestamp) },
            {
              title: '操作',
              key: 'actions',
              width: 190,
              render: (_, record) => (
                <Space>
                  <Button
                    size="small"
                    type="link"
                    icon={<KeyRound size={13} />}
                    data-test={`issue-token-${record.metadata.name}`}
                    disabled={record.status?.phase !== 'Ready'}
                    onClick={() => issueToken.mutate(record)}
                  >
                    签发令牌
                  </Button>
                  {record.status?.phase !== 'Revoked' ? (
                    <Popconfirm
                      title={`撤销会话 ${record.metadata.name}？`}
                      description="撤销后该会话的令牌立即失效。"
                      okText="撤销"
                      cancelText="取消"
                      onConfirm={() => revoke.mutate(record)}
                    >
                      <Button size="small" type="link" danger icon={<RotateCcw size={13} />}>
                        撤销
                      </Button>
                    </Popconfirm>
                  ) : null}
                </Space>
              ),
            },
          ]}
        />
      </Panel>
      {revealed ? <TokenRevealDialog token={revealed.token} onClose={() => setRevealed(null)} /> : null}
      <Modal
        title={`新建会话 · ${name}`}
        open={createOpen}
        onOk={submitCreate}
        onCancel={() => setCreateOpen(false)}
        okText="创建"
        cancelText="取消"
        confirmLoading={create.isPending}
        destroyOnHidden
        data-test="create-session-modal"
      >
        <Alert
          type="info"
          showIcon
          className="mb-3"
          title="创建回答 202，不携带令牌"
          description="会话由控制器推进到 Ready；Ready 之后才能签发令牌，令牌只显示一次。"
        />
        <Form form={form} layout="vertical" initialValues={{ mode: group.spec.agent?.defaultMode || 'readonly' }}>
          <Form.Item name="name" label="名称" rules={[{ required: true, message: '会话名称不能为空' }]}>
            <Input placeholder="如 sess-readonly-1" data-test="session-name" />
          </Form.Item>
          <Form.Item name="mode" label="模式">
            <Select options={SESSION_MODES.map((entry) => ({ value: entry.value, label: `${entry.label}：${entry.hint}` }))} />
          </Form.Item>
          <Form.Item name="client" label="属主客户端（可选）">
            <Input placeholder="例如 claude-code；留空由控制器写入默认值" />
          </Form.Item>
          <Form.Item
            name="ttl"
            label="沙箱有效期（可选）"
            rules={[
              {
                validator: async (_rule, value) => {
                  if (!validTtl(String(value || ''))) throw new Error('请选择或填写 30m、8h 这样的时长')
                },
              },
            ]}
          >
            <Select allowClear placeholder="不限制" options={TTL_OPTIONS.map((option) => ({ value: option.value, label: option.label }))} />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  )
}
