import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Form, Input, Modal, Select, Table, Tag, Typography, message } from 'antd'
import { Plus, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import type { ResourceGroup } from '@/types/agent'
import { canCreateResource } from '@/api/auth'
import type { AgentApi } from '@/api/agent'
import type { AgentScope } from '../AgentConsole'
import { userFacingError } from '../../shared'
import type { Tone } from '@/shell/components/feedback.tsx'
import { ErrorState, StatusBadge, toneTagColor } from '@/shell/components/feedback.tsx'
import { Panel, PanelToolbar } from '@/shell/components/primitives.tsx'
import { formatDate } from '@/utils/format'
import { canDeclareMember, groupReadyExplanation } from '@/domain/agent-group'
import {
  canRelease,
  DECLARE_MEMBER_PERMISSION,
  DECLARE_MEMBER_HINT,
  MEMBER_API_VERSIONS,
  MEMBER_KINDS,
  memberFromForm,
  memberDeclarationDenied,
  releaseMessage,
  validateMemberName,
} from '@/domain/agent-member'

const groupPhaseTone: Record<string, Tone> = { Ready: 'success', Pending: 'warning', Degraded: 'danger' }
const environmentLabel: Record<string, string> = { prod: '生产', staging: '预发', dev: '开发' }

/**
 * The member list one expanded row carries.
 *
 * It is fetched when the row opens, because most readers only ever need one
 * group's membership and the answer walks the group's whole namespace. The two
 * halves stay two lists: a declared row was brought in by a person, a derived
 * row appeared because of its owner, and the table says which is which in the
 * same words the plan uses — 声明成员 and 派生成员 are the platform's own
 * vocabulary here, so the counts above and the rows below answer to each other.
 */
export function MemberList({ api, group }: { api: AgentApi; group: ResourceGroup }) {
  const namespace = group.metadata.namespace || ''
  const queryClient = useQueryClient()
  const [declareOpen, setDeclareOpen] = useState(false)
  const [declaring, setDeclaring] = useState(false)
  const [form, setForm] = useState({ apiVersion: MEMBER_API_VERSIONS[0], kind: MEMBER_KINDS[0], name: '' })
  const [formError, setFormError] = useState('')
  const members = useQuery({
    queryKey: ['agent', 'members', namespace, group.metadata.name],
    queryFn: () => api.listMembers(namespace, group.metadata.name),
  })
  const readiness = canDeclareMember(group)
  const permission = useQuery({
    queryKey: ['agent', 'declare-member-permission', group.spec.cluster, namespace],
    queryFn: () => canCreateResource(group.spec.cluster, namespace, DECLARE_MEMBER_PERMISSION),
    // A group without its UID cannot be declared into at all; asking the
    // authorization gate then would only add a request that cannot help.
    enabled: readiness.allowed && Boolean(group.spec.cluster && namespace),
    // Permission can change while the page is open, so this check is not the
    // tab's once-forever data. The operator can re-check it without a reload.
    staleTime: 0,
  })
  const permissionDenied = permission.data === false
  const checkingPermission = readiness.allowed && permission.isLoading
  const blocked = !readiness.allowed || checkingPermission || permissionDenied
  const unavailableReason = !readiness.allowed ? readiness.reason : permissionDenied ? memberDeclarationDenied(namespace) : ''

  const reload = () => queryClient.invalidateQueries({ queryKey: ['agent', 'members', namespace, group.metadata.name] })

  const declare = async () => {
    // The name is validated before the call: the API rejects a malformed name
    // with a generic 400 that gives the operator nothing to correct.
    const nameError = validateMemberName(form.name)
    if (nameError) {
      setFormError(nameError)
      return
    }
    const member = memberFromForm(form)
    if (!member) {
      setFormError('请填写完整的 API 版本、资源类型与对象名称')
      return
    }
    setDeclaring(true)
    try {
      await api.declareMember(namespace, group.metadata.name, member)
      void message.success(`已声明成员 ${member.kind}/${member.name}`)
      setDeclareOpen(false)
      setForm({ apiVersion: MEMBER_API_VERSIONS[0], kind: MEMBER_KINDS[0], name: '' })
      setFormError('')
      await reload()
    } catch (error) {
      // The request layer reports its own error; keep the dialog open so the
      // name can be corrected.
      setFormError(userFacingError(error))
    } finally {
      setDeclaring(false)
    }
  }

  const release = async (kind: string, name: string, apiVersion: string) => {
    try {
      await api.releaseMember(namespace, group.metadata.name, kind, name, apiVersion)
      void message.success(`已释放成员 ${kind}/${name}`)
      await reload()
    } catch (error) {
      void message.error(userFacingError(error))
    }
  }

  if (members.isError) {
    return <ErrorState title="成员清单读取失败" description={userFacingError(members.error)} />
  }

  const rows = [...(members.data?.declared || []), ...(members.data?.derived || [])]

  return (
    <div className="py-2" data-test="member-list">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <Typography.Text type="secondary">{DECLARE_MEMBER_HINT}</Typography.Text>
        <div className="flex items-center gap-2">
          {checkingPermission ? <Typography.Text type="secondary">正在检查声明权限…</Typography.Text> : null}
          <Button
            size="small"
            icon={<Plus size={13} />}
            disabled={blocked}
            title={unavailableReason || (checkingPermission ? '正在检查声明权限' : undefined)}
            onClick={() => setDeclareOpen(true)}
          >
            声明成员
          </Button>
        </div>
      </div>
      {unavailableReason ? (
        <Alert
          className="mb-3"
          type={readiness.allowed ? 'warning' : 'info'}
          showIcon
          title={readiness.allowed ? '没有声明成员的权限' : '暂时无法声明成员'}
          description={unavailableReason}
          action={
            readiness.allowed ? (
              <Button size="small" loading={permission.isFetching} onClick={() => void permission.refetch()}>
                重新检查
              </Button>
            ) : undefined
          }
        />
      ) : null}
      {readiness.allowed && permission.isError ? (
        <Alert
          className="mb-3"
          type="warning"
          showIcon
          title="无法确认声明成员权限"
          description="权限检查暂时失败；仍可尝试声明，服务端会再次校验。"
          action={
            <Button size="small" loading={permission.isFetching} onClick={() => void permission.refetch()}>
              重新检查
            </Button>
          }
        />
      ) : null}
      {members.isLoading ? (
        <Typography.Text type="secondary">正在读取成员清单…</Typography.Text>
      ) : rows.length === 0 ? (
        <Typography.Text type="secondary">
          该组还没有成员。用「声明成员」把一个已有对象放进组里；它的下级对象会自动跟着进来。
        </Typography.Text>
      ) : (
        <Table
          rowKey={(row) => `${row.kind}/${row.name}`}
          dataSource={rows}
          pagination={false}
          size="small"
          columns={[
            {
              title: '来源',
              key: 'class',
              width: 110,
              render: (_, row) => (
                <Tag color={row.class === 'declared' ? toneTagColor('info') : undefined}>
                  {row.class === 'declared' ? '由人声明' : '自动纳入'}
                </Tag>
              ),
            },
            {
              title: '对象',
              key: 'object',
              render: (_, row) => (
                <span>
                  <Typography.Text code>{row.kind}</Typography.Text>
                  <span className="ml-2">{row.name}</span>
                </span>
              ),
            },
            {
              title: '纳入原因',
              key: 'why',
              render: (_, row) =>
                row.class === 'declared' ? (
                  <span className="text-ink-weak">有人给它打上了本组的标签</span>
                ) : (
                  <span className="text-ink-weak">
                    它是 <Typography.Text code>{row.derivedFrom || '上级对象'}</Typography.Text> 的下级，随上级自动进入本组，无需声明
                  </span>
                ),
            },
            {
              title: '操作',
              key: 'actions',
              width: 96,
              render: (_, row) =>
                canRelease(row.class) ? (
                  <Button
                    type="link"
                    size="small"
                    danger
                    onClick={() =>
                      Modal.confirm({
                        title: '释放成员',
                        content: releaseMessage(row.kind, row.name),
                        okText: '确认释放',
                        okButtonProps: { danger: true },
                        onOk: () => release(row.kind, row.name, row.apiVersion),
                      })
                    }
                  >
                    释放
                  </Button>
                ) : (
                  // A derived member is in the group because its owner is; the
                  // owner chain would put it back on the next reconcile.
                  <Typography.Text type="secondary" className="text-xs">
                    随上级
                  </Typography.Text>
                ),
            },
          ]}
        />
      )}
      <Modal
        open={declareOpen}
        title="声明成员"
        okText="声明成员"
        cancelText="取消"
        confirmLoading={declaring}
        onCancel={() => setDeclareOpen(false)}
        onOk={() => void declare()}
      >
        <Alert className="mb-3" type="info" showIcon message={DECLARE_MEMBER_HINT} />
        <Form layout="vertical">
          <Form.Item label="API 版本" required>
            <Select
              value={form.apiVersion}
              options={MEMBER_API_VERSIONS.map((value) => ({ label: value, value }))}
              onChange={(value) => setForm((current) => ({ ...current, apiVersion: value }))}
            />
          </Form.Item>
          <Form.Item label="资源类型" required>
            <Select
              value={form.kind}
              options={MEMBER_KINDS.map((value) => ({ label: value, value }))}
              onChange={(value) => setForm((current) => ({ ...current, kind: value }))}
            />
          </Form.Item>
          <Form.Item label="对象名称" required validateStatus={formError ? 'error' : undefined} help={formError || undefined}>
            <Input
              maxLength={253}
              placeholder="已存在于资源组命名空间的对象"
              value={form.name}
              onChange={(event) => {
                setForm((current) => ({ ...current, name: event.target.value }))
                setFormError('')
              }}
              data-test="declare-member-name"
            />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  )
}

interface GroupForm {
  name: string
  displayName?: string
  description?: string
  cluster: string
  defaultMode?: 'readonly' | 'sandbox'
}

/** 资源组：一个空间内被声明为 AI 会话作用范围的对象集合。 */
export function ResourceGroupsView({
  api,
  scope,
  onOpenGroup,
}: {
  api: AgentApi
  scope: AgentScope
  onOpenGroup: (group: ResourceGroup) => void
}) {
  const queryClient = useQueryClient()
  const [createOpen, setCreateOpen] = useState(false)
  const [form] = Form.useForm<GroupForm>()

  const groups = useQuery({
    queryKey: ['agent', 'groups', scope.namespace],
    queryFn: () => api.listResourceGroups(scope.namespace),
  })

  const refresh = () => void groups.refetch()

  const submit = async () => {
    try {
      const values = await form.validateFields()
      await api.createResourceGroup({
        namespace: scope.namespace,
        name: values.name,
        displayName: values.displayName,
        description: values.description,
        cluster: values.cluster || scope.cluster,
        defaultMode: values.defaultMode,
      })
      void message.success(`资源组 ${values.name} 已创建`)
      setCreateOpen(false)
      form.resetFields()
      void queryClient.invalidateQueries({ queryKey: ['agent', 'groups'] })
    } catch (error) {
      if (error && typeof error === 'object' && 'errorFields' in error) return
      void message.error(userFacingError(error))
    }
  }

  return (
    <div>
      {groups.isError ? (
        <Alert type="error" showIcon title="资源组列表加载失败" description={userFacingError(groups.error)} className="mb-3" />
      ) : null}
      <Panel>
        <PanelToolbar
          start={
            <Typography.Text type="secondary">AI 会话只在资源组的授权范围内读取或沙箱验证；一个对象最多属于一个资源组。</Typography.Text>
          }
          end={
            <>
              <Button icon={<RefreshCw size={14} />} onClick={refresh} loading={groups.isFetching}>
                刷新
              </Button>
              <Button type="primary" icon={<Plus size={14} />} data-test="create-resource-group" onClick={() => setCreateOpen(true)}>
                新建资源组
              </Button>
            </>
          }
        />
        <Table<ResourceGroup>
          rowKey={(group) => group.metadata.uid || group.metadata.name}
          loading={groups.isLoading}
          dataSource={groups.data?.items}
          pagination={false}
          size="small"
          locale={{ emptyText: '暂无资源组' }}
          expandable={{
            // The member list is the group's own fact, so it opens beside the
            // group rather than replacing the row: a reader comparing groups
            // keeps the table while reading one group's members. The row itself
            // carries no click: the expand icon opens this list, and the group's
            // name is the way into its sessions — one control, one job, so
            // opening the list cannot throw the reader to another tab.
            expandedRowRender: (record) => <MemberList api={api} group={record} />,
            rowExpandable: () => true,
          }}
          columns={[
            {
              title: '资源组',
              dataIndex: ['metadata', 'name'],
              render: (_, record) => (
                <div>
                  <Button
                    type="link"
                    size="small"
                    className="!px-0"
                    data-test={`group-${record.metadata.name}`}
                    onClick={() => onOpenGroup(record)}
                  >
                    {record.metadata.name}
                  </Button>
                  <div className="text-xs text-ink-weak">{record.spec.displayName || record.spec.description || '—'}</div>
                </div>
              ),
            },
            {
              title: '集群 / 命名空间',
              key: 'location',
              render: (_, record) => (
                <span>
                  <Typography.Text code>{record.spec.cluster}</Typography.Text>
                  <span className="text-ink-weak"> / {record.metadata.namespace}</span>
                </span>
              ),
            },
            {
              title: '阶段',
              key: 'phase',
              width: 220,
              render: (_, record) => {
                // The condition is the reading, the phase is the summary: a
                // "Pending" word reads like the Kubernetes kind, one that moves
                // on its own, while a group's pending state ends only when
                // someone declares a member. The ready condition's message says
                // that, so the row does not leave the reader guessing.
                const explanation = groupReadyExplanation(record)
                const phase = record.status?.phase || 'Pending'
                return (
                  <div>
                    <StatusBadge tone={groupPhaseTone[phase]}>{phase}</StatusBadge>
                    {explanation ? <div className="mt-1 text-xs text-ink-weak">{explanation}</div> : null}
                  </div>
                )
              },
            },
            { title: '环境', key: 'env', width: 90, render: (_, record) => environmentLabel[record.status?.environment || ''] || '—' },
            {
              title: '成员',
              key: 'members',
              render: (_, record) => (
                <span>
                  声明 {record.status?.members?.declared ?? 0}
                  <span className="text-ink-weak"> · 派生 {record.status?.members?.derived ?? 0}</span>
                  {record.status?.members?.unlabelledWarnings ? (
                    <Tag color="warning" className="ml-1">
                      {record.status.members.unlabelledWarnings} 个标签丢失
                    </Tag>
                  ) : null}
                </span>
              ),
            },
            { title: '创建时间', key: 'created', width: 170, render: (_, record) => formatDate(record.metadata.creationTimestamp) },
          ]}
        />
      </Panel>
      <Modal
        title="新建资源组"
        open={createOpen}
        onOk={submit}
        onCancel={() => setCreateOpen(false)}
        okText="创建"
        cancelText="取消"
        destroyOnHidden
        data-test="create-resource-group-modal"
      >
        <Alert
          type="info"
          showIcon
          className="mb-3"
          title="在当前工作空间创建"
          description={`资源组将创建于 ${scope.cluster} / ${scope.namespace}；要换位置请先用页面顶部的范围选择器切换工作空间。`}
        />
        <Form form={form} layout="vertical" initialValues={{ cluster: scope.cluster, defaultMode: 'readonly' }}>
          <Form.Item name="name" label="名称" rules={[{ required: true, message: '资源组名称不能为空' }]}>
            <Input placeholder="如 shop-web" />
          </Form.Item>
          <Form.Item name="displayName" label="显示名">
            <Input placeholder="如 在线商城" />
          </Form.Item>
          <Form.Item name="description" label="描述">
            <Input.TextArea rows={2} placeholder="这个资源组供什么会话使用" />
          </Form.Item>
          <Form.Item name="cluster" label="集群" rules={[{ required: true }]}>
            <Select options={scope.clusters} placeholder="选择集群" />
          </Form.Item>
          <Form.Item name="defaultMode" label="默认会话模式">
            <Select
              options={[
                { value: 'readonly', label: '只读（readonly）' },
                { value: 'sandbox', label: '沙箱（sandbox）' },
              ]}
            />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  )
}
