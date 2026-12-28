import { useMessage } from '@/shell/i18n/messages'
import { replaceGrant } from '@/domain/governance'
import type { Context } from '@deepseek-ai/cordis'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Form, Input, Modal, Select, Space, Table, Tag, Typography, message } from 'antd'
import type { TableColumnsType } from 'antd'
import { Plus, RefreshCw, Search } from 'lucide-react'
import { useState } from 'react'
import { userApi } from '@/api/auth'
import { clusterApi } from '@/api/cluster'
import { resourceApi, type ResourceDefinition } from '@/api/resource'
import { scopeApi } from '@/api/scope'
import { PageHeader } from '@/shell/components/PageHeader'
import { StatusBadge } from '@/shell/components/feedback.tsx'
import { Panel, PanelBody } from '@/shell/components/primitives.tsx'
import { useCompactLayout } from '@/shell/use-media-query'
import type { ClusterInfo, KubeResource } from '@/types/api'
import { userFacingError } from '../shared'
import {
  bindingFor,
  displayName,
  findBindingName,
  memberRows,
  name,
  projectTenant,
  scopeNamespace,
  userEnabled,
  type MemberRow,
  type MemberScope,
  userOptions,
} from './member-row'

const roleBindingDefinition: ResourceDefinition = {
  plural: 'rolebindings',
  kind: 'RoleBinding',
  group: 'rbac.authorization.k8s.io',
  version: 'v1',
  namespaced: true,
}

function controlCluster(clusters: ClusterInfo[]): string {
  return clusters.find((cluster) => !cluster.isMemberCluster)?.clusterName || clusters[0]?.clusterName || ''
}

export function MemberManagePage({ ctx }: { ctx: Context }) {
  const msg = useMessage()

  const compact = useCompactLayout(860)
  const queryClient = useQueryClient()
  const [keyword, setKeyword] = useState('')
  const [roleFilter, setRoleFilter] = useState('')
  const [memberScope, setMemberScope] = useState<MemberScope>(ctx.scope.project ? 'project' : 'tenant')
  const [selectedTenant, setSelectedTenant] = useState(String(ctx.scope.tenant || ''))
  const [selectedProject, setSelectedProject] = useState(String(ctx.scope.project || ''))
  const [memberOpen, setMemberOpen] = useState(false)
  const [editingMember, setEditingMember] = useState<MemberRow>()
  // The add and the change-role dialogs own different values, so they own
  // different forms: sharing one would carry the account picked for a new
  // member into the dialog that edits an existing one.
  const [addForm] = Form.useForm<{ user: string; role: string }>()
  const [editRoleForm] = Form.useForm<{ role: string }>()

  const clustersQuery = useQuery({ queryKey: ['scope-control-clusters'], queryFn: () => clusterApi.list({ prune: true }) })
  const control = controlCluster(clustersQuery.data?.items || []) || ctx.scope.controlCluster
  const tenantsQuery = useQuery({
    queryKey: ['governance-tenants', control],
    queryFn: () => scopeApi.list(control, 'tenants', { pageNum: 1, pageSize: 1000 }),
    enabled: Boolean(control),
  })
  const projectsQuery = useQuery({
    queryKey: ['governance-projects', control],
    queryFn: () => scopeApi.list(control, 'projects', { pageNum: 1, pageSize: 1000 }),
    enabled: Boolean(control),
  })
  const usersQuery = useQuery({ queryKey: ['governance-users'], queryFn: () => userApi.list({ pageNum: 1, pageSize: 1000 }) })
  const rolesQuery = useQuery({
    queryKey: ['governance-roles', memberScope],
    queryFn: () => userApi.clusterRoles(memberScope),
  })

  const tenants = tenantsQuery.data?.items || []
  const projects = projectsQuery.data?.items || []
  const users = usersQuery.data?.items || []
  const roles = rolesQuery.data?.items || []

  // Project members are selected by project alone: the project decides which
  // tenant the binding belongs to, so a tenant selector only adds a redundant
  // filter.
  const tenantLabel = (tenantName: string): string =>
    displayName(tenants.find((tenant) => name(tenant) === tenantName) || { metadata: { name: tenantName } })
  const sortedProjects = [...projects].sort(
    (a, b) => tenantLabel(projectTenant(a)).localeCompare(tenantLabel(projectTenant(b))) || displayName(a).localeCompare(displayName(b)),
  )
  const currentTenant = tenants.find((tenant) => name(tenant) === selectedTenant) || tenants[0]
  const currentProject = sortedProjects.find((project) => name(project) === selectedProject) || sortedProjects[0]
  const selectedTenantName = memberScope === 'tenant' ? name(currentTenant) : currentProject ? projectTenant(currentProject) : ''
  const selectedProjectName = memberScope === 'project' ? name(currentProject) : ''
  const scopeName = memberScope === 'tenant' ? selectedTenantName : selectedProjectName
  const scopeLabel = memberScope === 'tenant' ? msg('租户') : msg('项目')
  // An empty scope has nothing to list, so the picker says 无 and the table
  // keeps its own empty state instead of offering an unusable selection.
  const noSelectableScope = memberScope === 'tenant' ? tenants.length === 0 : sortedProjects.length === 0

  const namespace = scopeNamespace({
    scopeType: memberScope,
    tenant: memberScope === 'tenant' ? currentTenant : undefined,
    project: memberScope === 'project' ? currentProject : undefined,
  })

  // The RoleBindings the platform materialized for this scope. Reading them is
  // what lets 移除 and 修改角色 name the object they mean instead of guessing it
  // from a convention the platform does not follow.
  const bindingsQuery = useQuery({
    queryKey: ['governance-bindings', control, namespace],
    queryFn: () =>
      resourceApi.list(roleBindingDefinition, { cluster: control, namespace }, { pageNum: 1, pageSize: 1000 }, { silent: true }),
    enabled: Boolean(control && namespace),
  })
  const bindings = bindingsQuery.data?.items || []

  const rows = memberRows({ users, tenants, projects, scopeType: memberScope, scopeName })
  const visibleRows = rows.filter((row) => {
    if (roleFilter && row.role !== roleFilter) return false
    const query = keyword.trim().toLowerCase()
    return !query || `${row.user} ${row.displayName} ${row.role} ${row.scopeName}`.toLowerCase().includes(query)
  })
  const roleOptions = [...new Set(roles.map((role) => name(role)).filter(Boolean))].sort((a, b) => a.localeCompare(b))
  // The filter offers what is actually on this scope, so an account that holds
  // a role the catalogue does not list can still be narrowed down to.
  const memberRoleOptions = [...new Set(rows.map((row) => row.role))].sort((a, b) => a.localeCompare(b))

  /**
   * bindingNameOf resolves the RoleBinding behind one row.
   *
   * A row that cannot be resolved is refused, not deleted by guesswork: a
   * delete under a name the cluster does not hold reports success and mutates
   * nothing, which is the one failure mode that leaves the page lying about
   * what it did.
   */
  const bindingNameOf = async (member: MemberRow): Promise<string> => {
    let found = findBindingName(bindings, member.user, member.role)
    if (!found) {
      // Warden materializes the RoleBinding asynchronously after the API
      // records the user's scopeBindings. An operator who changes a role and
      // immediately removes the member would otherwise look up the stale list
      // and be refused with no visible explanation. Refetch once before
      // concluding the binding is genuinely missing.
      const refreshed = await bindingsQuery.refetch()
      found = findBindingName(refreshed.data?.items || [], member.user, member.role)
    }
    if (found) return found
    if (bindingsQuery.isLoading) throw new Error(msg('正在读取该范围的授权绑定，请稍后重试'))
    if (bindingsQuery.isError) throw new Error(msg('无法读取该范围的授权绑定，请检查权限后重试'))
    throw new Error(msg('未在{{0}}“{{1}}”中找到账号 {{2}} 的角色 {{3}} 对应绑定', scopeLabel, member.scopeName, member.user, member.role))
  }

  const deleteBinding = async (member: MemberRow) => {
    const bindingName = await bindingNameOf(member)
    await userApi.deleteBinding({ name: bindingName, namespace: member.namespace })
  }

  const addMemberMutation = useMutation({
    mutationFn: async (values: { user: string; role: string }) => {
      if (!scopeName) throw new Error(msg('请选择完整的成员授权范围'))
      if (!namespace) throw new Error(msg('无法确定该范围的命名空间'))
      if (rows.some((row) => row.user === values.user && row.role === values.role)) {
        throw new Error(msg('账号 {{0}} 在{{1}}“{{2}}”中已持有角色 {{3}}', values.user, scopeLabel, scopeName, values.role))
      }
      await userApi.createBinding(
        bindingFor(
          values.user,
          values.role,
          memberScope === 'tenant' ? scopeName : projectTenant(currentProject!),
          selectedProjectName,
          namespace,
        ),
      )
    },
    onSuccess: async () => {
      void message.success(msg('成员添加成功'))
      setMemberOpen(false)
      await invalidateMembers()
    },
  })

  const [revokedRole, setRevokedRole] = useState(false)
  const grantUser = Form.useWatch('user', addForm)
  const grantRole = Form.useWatch('role', addForm)
  const changeRoleMutation = useMutation({
    mutationFn: async (values: { user: string; role: string; previousRole: string }) => {
      const member = editingMember
      if (!member) throw new Error(msg('未选择要修改的成员'))
      if (values.role === values.previousRole) throw new Error(msg('新角色与当前角色相同，无需修改'))
      if (rows.some((row) => row.user === values.user && row.role === values.role)) {
        throw new Error(msg('账号 {{0}} 在{{1}}“{{2}}”中已持有角色 {{3}}', values.user, scopeLabel, member.scopeName, values.role))
      }
      // The backend has no verb that rewrites a binding's role, so a role change
      // is a revoke followed by a grant. Revoking first also means a failed
      // grant leaves the narrower state, never two roles at once.
      if (member.scopeName !== scopeName || member.namespace !== namespace) throw new Error(msg('成员范围已变化，请关闭后重新选择'))
      await replaceGrant(
        revokedRole,
        () => deleteBinding(member),
        () =>
          userApi.createBinding(
            bindingFor(
              values.user,
              values.role,
              memberScope === 'tenant' ? scopeName : projectTenant(currentProject!),
              selectedProjectName,
              member.namespace,
            ),
          ),
        () => setRevokedRole(true),
        invalidateMembers,
      )
    },
    onSuccess: async () => {
      void message.success(msg('成员角色已修改'))
      setRevokedRole(false)
      setEditingMember(undefined)
    },
  })

  const removeMemberMutation = useMutation({
    mutationFn: (member: MemberRow) => deleteBinding(member),
    onSuccess: async () => {
      void message.success(msg('成员已移除'))
      await invalidateMembers()
    },
  })

  /**
   * disableAccountMutation toggles the account, not the binding.
   *
   * A member has no state of its own — a scope binding is a role, nothing else
   * — so the only state the platform can persist is the account's. Disabling
   * here therefore stops that person signing in everywhere, and the
   * confirmation says so.
   */
  const disableAccountMutation = useMutation({
    mutationFn: (user: KubeResource) => userApi.update(name(user), { spec: { state: userEnabled(user) ? 'forbidden' : 'normal' } }),
    onSuccess: async (_result, user) => {
      void message.success(msg('账号 {{0}} 已{{1}}', name(user), userEnabled(user) ? msg('禁用') : msg('启用')))
      await invalidateMembers()
    },
  })

  async function invalidateMembers() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['governance-users'] }),
      queryClient.invalidateQueries({ queryKey: ['governance-bindings'] }),
    ])
  }

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['scope-control-clusters'] }),
      queryClient.invalidateQueries({ queryKey: ['governance-tenants'] }),
      queryClient.invalidateQueries({ queryKey: ['governance-projects'] }),
      queryClient.invalidateQueries({ queryKey: ['governance-users'] }),
      queryClient.invalidateQueries({ queryKey: ['governance-roles'] }),
      queryClient.invalidateQueries({ queryKey: ['governance-bindings'] }),
    ])
  }

  const userOf = (member: MemberRow): KubeResource | undefined => users.find((user) => name(user) === member.user)

  const removeMember = (member: MemberRow) => {
    Modal.confirm({
      title: msg('移除成员'),
      content: msg(
        '确定将“{{0}}（{{1}}）”从{{2}}“{{3}}”中移除吗？撤销的是角色 {{4}}。',
        member.displayName,
        member.user,
        scopeLabel,
        member.scopeName,
        member.role,
      ),
      okText: msg('确认移除'),
      okButtonProps: { danger: true },
      cancelText: msg('取消'),
      onOk: () => removeMemberMutation.mutateAsync(member),
    })
  }

  const toggleAccount = (member: MemberRow) => {
    const user = userOf(member)
    if (!user) {
      void message.error(msg('未找到账号 {{0}}', member.user))
      return
    }
    const disabling = userEnabled(user)
    Modal.confirm({
      title: disabling ? msg('禁用账号') : msg('启用账号'),
      content: disabling
        ? msg(
            '禁用后，账号“{{0}}（{{1}}）”将无法登录，并失去全部租户、项目与平台权限。这不只影响{{2}}“{{3}}”。确认继续吗？',
            member.displayName,
            member.user,
            scopeLabel,
            member.scopeName,
          )
        : msg('启用后，账号“{{0}}（{{1}}）”将恢复登录，并按当前授权绑定重新获得权限。确认继续吗？', member.displayName, member.user),
      okText: disabling ? msg('确认禁用') : msg('确认启用'),
      okButtonProps: { danger: disabling },
      cancelText: msg('取消'),
      onOk: () => disableAccountMutation.mutateAsync(user),
    })
  }

  const status = (member: MemberRow) => (
    <StatusBadge status={member.enabled ? 'enabled' : 'forbidden'}>{member.enabled ? msg('启用') : msg('禁用')}</StatusBadge>
  )
  const role = (member: MemberRow) => <Tag className="max-w-full !whitespace-normal [overflow-wrap:anywhere]">{member.role}</Tag>
  const actions = (member: MemberRow) => (
    <Space size={0} wrap>
      <Button
        type="link"
        size="small"
        onClick={() => {
          setEditingMember(member)
          editRoleForm.setFieldsValue({ role: member.role })
        }}
      >
        {msg('修改角色')}
      </Button>
      <Button type="link" size="small" onClick={() => toggleAccount(member)}>
        {member.enabled ? msg('禁用账号') : msg('启用账号')}
      </Button>
      <Button type="link" size="small" danger onClick={() => removeMember(member)}>
        {msg('移除成员')}
      </Button>
    </Space>
  )
  const columns: TableColumnsType<MemberRow> = [
    {
      title: msg('成员账号'),
      key: 'user',
      render: (_value, member) => (
        <div className="grid grid-cols-1 justify-items-start gap-1">
          <strong className="block">{member.displayName}</strong>
          {member.user !== member.displayName && <Typography.Text type="secondary">{member.user}</Typography.Text>}
          {compact && (
            <>
              <div className="flex flex-wrap items-center gap-2">
                {status(member)}
                {role(member)}
              </div>
              <span className="text-xs text-ink-weak">
                {msg('所属租户 ·')} {member.tenant}
              </span>
              <span className="text-xs text-ink-weak">
                {member.scopeType === 'project' ? msg('所属项目 ·') + ' ' + member.project : msg('命名空间 ·') + ' ' + member.namespace}
              </span>
              {actions(member)}
            </>
          )}
        </div>
      ),
    },
    { title: msg('角色'), key: 'role', render: (_, member) => role(member) },
    {
      title: msg('账号状态'),
      key: 'enabled',
      width: 92,
      render: (_, member) => status(member),
    },
    {
      title: msg('授权范围'),
      key: 'scope',
      render: (_value, member) => `${member.scopeType === 'tenant' ? msg('租户') : msg('项目')} / ${member.scopeName}`,
    },
    { title: msg('所属租户'), dataIndex: 'tenant', key: 'tenant' },
    memberScope === 'project'
      ? { title: msg('所属项目'), dataIndex: 'project', key: 'project' }
      : { title: msg('命名空间'), dataIndex: 'namespace', key: 'namespace' },
    {
      title: msg('操作'),
      key: 'actions',
      width: 250,
      render: (_, member) => actions(member),
    },
  ]

  const bindingProblem = bindingsQuery.isError ? userFacingError(bindingsQuery.error) : ''
  const queryProblem = tenantsQuery.error || projectsQuery.error || usersQuery.error || rolesQuery.error

  return (
    <div>
      <PageHeader
        breadcrumbs={[msg('平台治理'), msg('组织管理')]}
        title={msg('成员管理')}
        description={msg('{{0}}，按租户或项目维护成员与角色。', control ? msg('管控集群：{{0}}', control) : msg('正在加载管控集群'))}
        actions={
          <>
            <Button
              icon={<RefreshCw size={14} />}
              loading={tenantsQuery.isFetching || projectsQuery.isFetching || usersQuery.isFetching}
              onClick={() => void refresh()}
            >
              {msg('刷新')}
            </Button>
            <Button
              type="primary"
              icon={<Plus size={14} />}
              disabled={!scopeName}
              onClick={() => {
                setEditingMember(undefined)
                addForm.resetFields()
                setMemberOpen(true)
              }}
            >
              {msg('添加成员')}
            </Button>
          </>
        }
      />
      {queryProblem ? <Alert className="mb-3" type="error" showIcon message={userFacingError(queryProblem)} /> : null}
      {bindingsQuery.isError ? (
        <Alert
          className="mb-3"
          type="error"
          showIcon
          message={msg('角色绑定读取失败，暂时不能修改角色或移除成员。')}
          description={bindingProblem}
        />
      ) : null}
      {rolesQuery.isError ? (
        <Alert
          className="mb-3"
          type="warning"
          showIcon
          action={<Button onClick={() => void rolesQuery.refetch()}>{msg('重试角色列表')}</Button>}
          message={msg('角色选项加载失败，请重试后授权。')}
        />
      ) : null}
      <Panel>
        <PanelBody>
          <div
            className={`mb-3 grid gap-2 ${compact ? 'grid-cols-[repeat(auto-fit,minmax(min(100%,7rem),1fr))]' : 'grid-cols-[8rem_minmax(0,12rem)_minmax(0,12rem)_minmax(0,18rem)]'}`}
          >
            <Select
              aria-label={msg('成员范围')}
              value={memberScope}
              options={[
                { label: msg('租户成员'), value: 'tenant' },
                { label: msg('项目成员'), value: 'project' },
              ]}
              onChange={(value) => {
                setMemberScope(value)
                setRoleFilter('')
              }}
            />
            {memberScope === 'tenant' ? (
              <Select
                showSearch
                disabled={noSelectableScope}
                aria-label={msg('成员所属租户')}
                value={name(currentTenant) || undefined}
                placeholder={noSelectableScope ? msg('无') : msg('选择租户')}
                optionFilterProp="label"
                options={tenants.map((tenant) => ({ label: displayName(tenant), value: name(tenant) }))}
                onChange={setSelectedTenant}
              />
            ) : (
              <Select
                showSearch
                disabled={noSelectableScope}
                aria-label={msg('成员所属项目')}
                value={name(currentProject) || undefined}
                placeholder={noSelectableScope ? msg('无') : msg('选择项目')}
                optionFilterProp="label"
                options={sortedProjects.map((project) => ({ label: displayName(project), value: name(project) }))}
                onChange={setSelectedProject}
              />
            )}
            <Select
              aria-label={msg('按角色筛选')}
              value={roleFilter || undefined}
              placeholder={msg('全部角色')}
              allowClear
              optionFilterProp="label"
              options={memberRoleOptions.map((role) => ({ label: role, value: role }))}
              onChange={(value) => setRoleFilter(value || '')}
            />
            <Input
              className={compact ? 'col-span-full' : undefined}
              prefix={<Search size={14} />}
              placeholder={msg('搜索成员账号或角色')}
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
            />
          </div>
          <Table
            rowKey="id"
            loading={usersQuery.isLoading || rolesQuery.isLoading}
            columns={compact ? columns.slice(0, 1) : columns}
            tableLayout="fixed"
            className="[overflow-wrap:anywhere]"
            dataSource={visibleRows}
            pagination={false}
            locale={{
              emptyText: (
                <span className="block text-balance text-ink-weak">
                  {noSelectableScope
                    ? memberScope === 'project'
                      ? msg('暂无项目，请先在“租户与项目”中创建项目')
                      : msg('暂无租户，请先在“租户与项目”中创建租户')
                    : keyword || roleFilter
                      ? msg('没有符合筛选条件的成员，请调整角色或关键字')
                      : msg('当前{{0}}暂无成员，可点击“添加成员”授权第一个账号', scopeLabel)}
                </span>
              ),
            }}
          />
        </PanelBody>
      </Panel>

      <Modal
        open={memberOpen}
        title={msg('添加成员')}
        okText={msg('确认添加')}
        cancelText={msg('取消')}
        confirmLoading={addMemberMutation.isPending}
        destroyOnHidden
        onCancel={() => setMemberOpen(false)}
        okButtonProps={{ disabled: rolesQuery.isError || usersQuery.isError || bindingsQuery.isError }}
        onOk={() => addForm.submit()}
      >
        <Form form={addForm} layout="vertical" onFinish={(values) => addMemberMutation.mutate(values)}>
          <Form.Item label={msg('授权范围')}>
            <Input value={`${scopeLabel} / ${scopeName || msg('未选择')}`} disabled />
          </Form.Item>
          <Form.Item name="user" label={msg('成员账号')} rules={[{ required: true, message: msg('请选择成员账号') }]}>
            <Select showSearch optionFilterProp="label" placeholder={msg('选择成员账号')} options={userOptions(users)} />
          </Form.Item>
          <Form.Item name="role" label={msg('角色')} rules={[{ required: true, message: msg('请选择角色') }]}>
            <Select
              showSearch
              optionFilterProp="label"
              placeholder={msg('选择角色')}
              options={roleOptions.map((role) => ({ label: role, value: role }))}
            />
          </Form.Item>
          <Typography.Paragraph>
            {msg('将向 {{0}} 授予 {{1}} {{2}} 的 {{3}}', grantUser || msg('待选账号'), scopeLabel, scopeName, grantRole || msg('待选角色'))}
          </Typography.Paragraph>
        </Form>
      </Modal>

      <Modal
        open={Boolean(editingMember)}
        title={msg('修改成员角色')}
        okText={revokedRole ? msg('仅重试新授权') : msg('确认修改')}
        okButtonProps={{ disabled: rolesQuery.isError || bindingsQuery.isError }}
        cancelText={msg('取消')}
        confirmLoading={changeRoleMutation.isPending}
        destroyOnHidden
        onCancel={() => {
          if (!changeRoleMutation.isPending) {
            setRevokedRole(false)
            setEditingMember(undefined)
          }
        }}
        onOk={() => editRoleForm.submit()}
      >
        <Form
          form={editRoleForm}
          layout="vertical"
          onFinish={(values) =>
            changeRoleMutation.mutate({
              user: editingMember?.user || '',
              role: values.role,
              previousRole: editingMember?.role || '',
            })
          }
        >
          <Form.Item label={msg('成员账号')}>
            <Input value={`${editingMember?.displayName || ''}（${editingMember?.user || ''}）`} disabled />
          </Form.Item>
          <Form.Item label={msg('授权范围')}>
            <Input value={`${scopeLabel} / ${editingMember?.scopeName || ''}`} disabled />
          </Form.Item>
          {revokedRole && changeRoleMutation.isError && (
            <Alert
              type="error"
              showIcon
              message={msg('原角色已撤销，新角色未确认授予')}
              description={msg('已请求重新读取成员。核对后可仅重试新授权。') + ' ' + userFacingError(changeRoleMutation.error)}
            />
          )}
          <Form.Item label={revokedRole ? msg('已撤销角色') : msg('当前角色')}>
            <Input value={editingMember?.role || ''} disabled />
          </Form.Item>
          <Form.Item
            name="role"
            label={msg('新角色')}
            rules={[{ required: true, message: msg('请选择新角色') }]}
            extra={msg('修改后，该成员在此范围的角色会替换为新角色。')}
          >
            <Select showSearch optionFilterProp="label" options={roleOptions.map((role) => ({ label: role, value: role }))} />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  )
}
