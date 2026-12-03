import type { Context } from '@deepseek-ai/cordis'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Form, Input, Modal, Select, Space, Table, Tabs, Tag, Typography, message } from 'antd'
import type { TableColumnsType } from 'antd'
import { Plus, RefreshCw, Search, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { userApi } from '@/api/auth'
import { clusterApi } from '@/api/cluster'
import { scopeApi } from '@/api/scope'
import { PageHeader } from '@/shell/components/PageHeader'
import type { ClusterInfo, KubeResource } from '@/types/api'
import { formatDate } from '@/utils/format'
import { record, userFacingError } from '../shared'

type ManagementTab = 'tenant' | 'project' | 'member'
type ScopeKind = 'tenants' | 'projects'
type MemberScope = 'tenant' | 'project'

interface ScopeForm {
  name: string
  displayName: string
  description?: string
  tenant?: string
}

interface BindingPayload {
  apiVersion: 'rbac.authorization.k8s.io/v1'
  kind: 'RoleBinding'
  metadata: {
    name: string
    namespace: string
    labels: Record<string, string>
    annotations: Record<string, string>
  }
  roleRef: { apiGroup: string; kind: string; name: string }
  subjects: Array<{ kind: string; name: string }>
}

interface MemberRow {
  id: string
  user: string
  displayName: string
  role: string
  scopeType: MemberScope
  scopeName: string
  namespace: string
}

function name(resource: KubeResource): string {
  return resource.metadata?.name || ''
}

function displayName(resource: KubeResource): string {
  return String(record(resource.spec).displayName || name(resource))
}

function projectTenant(project: KubeResource): string {
  return String(project.metadata.labels?.['kubecube.io/tenant'] || record(project.spec).tenant || '')
}

function tenantNamespace(resource: KubeResource): string {
  return String(record(resource.spec).namespace || `kubecube-tenant-${name(resource)}`)
}

function projectNamespace(resource: KubeResource): string {
  return String(record(resource.spec).namespace || `kubecube-project-${name(resource)}`)
}

function controlCluster(clusters: ClusterInfo[]): string {
  return clusters.find((cluster) => !cluster.isMemberCluster)?.clusterName || clusters[0]?.clusterName || ''
}

function bindingFor(user: string, role: string, tenant: string, project: string, namespace: string): BindingPayload {
  const labels = { 'kubecube.io/rbac': 'true', 'kubecube.io/tenant': tenant, ...(project ? { 'kubecube.io/project': project } : {}) }
  return {
    apiVersion: 'rbac.authorization.k8s.io/v1',
    kind: 'RoleBinding',
    metadata: {
      name: `${user}-in-${namespace}`,
      namespace,
      labels,
      annotations: { 'kubecube.io/sync': 'true' },
    },
    roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'ClusterRole', name: role },
    subjects: [{ kind: 'User', name: user }],
  }
}

export function TenantProjectMemberPage({ ctx, tab }: { ctx: Context; tab: string }) {
  const activeTab = (tab === 'project' || tab === 'member' ? tab : 'tenant') as ManagementTab
  const queryClient = useQueryClient()
  const [keyword, setKeyword] = useState('')
  const [scopeOpen, setScopeOpen] = useState(false)
  const [scopeKind, setScopeKind] = useState<ScopeKind>('tenants')
  const [editing, setEditing] = useState<KubeResource>()
  const [scopeForm] = Form.useForm<ScopeForm>()
  const [selectedTenant, setSelectedTenant] = useState(String(ctx.scope.tenant || ''))
  const [selectedProject, setSelectedProject] = useState(String(ctx.scope.project || ''))
  const [memberScope, setMemberScope] = useState<MemberScope>(selectedProject ? 'project' : 'tenant')
  const [memberOpen, setMemberOpen] = useState(false)
  const [memberForm] = Form.useForm<{ user: string; role: string }>()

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
  const selectedTenantName = selectedTenant || name(tenants[0] || { metadata: { name: '' } })
  const projectsInTenant = projects.filter((project) => projectTenant(project) === selectedTenantName)
  const selectedProjectName = selectedProject || name(projectsInTenant[0] || { metadata: { name: '' } })
  const currentTabResources = activeTab === 'project' ? projectsInTenant : tenants
  const filteredResources = currentTabResources.filter((resource) =>
    `${name(resource)} ${displayName(resource)}`.toLowerCase().includes(keyword.trim().toLowerCase()),
  )

  const memberRows: MemberRow[] = (() => {
    const scopeName = memberScope === 'tenant' ? selectedTenantName : selectedProjectName
    if (!scopeName) return []
    return users.flatMap((user) => {
      const bindings = record(user.spec).scopeBindings
      if (!Array.isArray(bindings)) return []
      return bindings.flatMap((raw) => {
        const binding = record(raw)
        if (binding.scopeType !== memberScope || binding.scopeName !== scopeName || !binding.role) return []
        const resource =
          memberScope === 'tenant'
            ? tenants.find((item) => name(item) === selectedTenantName)
            : projects.find((item) => name(item) === selectedProjectName)
        return [
          {
            id: `${name(user)}-${memberScope}-${scopeName}-${String(binding.role)}`,
            user: name(user),
            displayName: displayName(user),
            role: String(binding.role),
            scopeType: memberScope,
            scopeName,
            namespace: resource ? (memberScope === 'tenant' ? tenantNamespace(resource) : projectNamespace(resource)) : '',
          },
        ]
      })
    })
  })()

  const saveScopeMutation = useMutation({
    mutationFn: async (values: ScopeForm) => {
      if (!control) throw new Error('未找到管控集群')
      if (editing) {
        await scopeApi.patch(control, scopeKind, name(editing), { spec: { displayName: values.displayName.trim() } })
        return
      }
      if (scopeKind === 'tenants') {
        await scopeApi.create(control, 'tenants', {
          apiVersion: 'tenant.kubecube.io/v1',
          kind: 'Tenant',
          metadata: { name: values.name.trim() },
          spec: { displayName: values.displayName.trim() },
        })
      } else {
        await scopeApi.create(control, 'projects', {
          apiVersion: 'tenant.kubecube.io/v1',
          kind: 'Project',
          metadata: { name: values.name.trim(), labels: { 'kubecube.io/tenant': values.tenant } },
          spec: { displayName: values.displayName.trim(), description: values.description || '' },
        })
      }
    },
    onSuccess: async () => {
      void message.success(editing ? '名称已更新' : `${scopeKind === 'tenants' ? '租户' : '项目'}创建成功`)
      setScopeOpen(false)
      setEditing(undefined)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['governance-tenants'] }),
        queryClient.invalidateQueries({ queryKey: ['governance-projects'] }),
      ])
    },
  })

  const deleteScopeMutation = useMutation({
    mutationFn: (resource: KubeResource) => scopeApi.delete(control, scopeKind, name(resource)),
    onSuccess: async () => {
      void message.success('资源已删除')
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['governance-tenants'] }),
        queryClient.invalidateQueries({ queryKey: ['governance-projects'] }),
      ])
    },
  })

  const addMemberMutation = useMutation({
    mutationFn: async (values: { user: string; role: string }) => {
      const resource =
        memberScope === 'tenant'
          ? tenants.find((item) => name(item) === selectedTenantName)
          : projects.find((item) => name(item) === selectedProjectName)
      if (!resource) throw new Error('请选择完整的成员授权范围')
      const namespace = memberScope === 'tenant' ? tenantNamespace(resource) : projectNamespace(resource)
      await userApi.createBinding(
        bindingFor(values.user, values.role, selectedTenantName, memberScope === 'project' ? selectedProjectName : '', namespace),
      )
    },
    onSuccess: async () => {
      void message.success('成员添加成功')
      setMemberOpen(false)
      await queryClient.invalidateQueries({ queryKey: ['governance-users'] })
    },
  })

  const removeMemberMutation = useMutation({
    mutationFn: (member: MemberRow) =>
      userApi.deleteBinding({ name: `${member.user}-in-${member.namespace}`, namespace: member.namespace }),
    onSuccess: async () => {
      void message.success('成员已移除')
      await queryClient.invalidateQueries({ queryKey: ['governance-users'] })
    },
  })

  const openCreate = (kind: ScopeKind) => {
    setScopeKind(kind)
    setEditing(undefined)
    scopeForm.setFieldsValue({ tenant: selectedTenantName })
    setScopeOpen(true)
  }

  const openEdit = (kind: ScopeKind, resource: KubeResource) => {
    setScopeKind(kind)
    setEditing(resource)
    scopeForm.setFieldsValue({
      name: name(resource),
      displayName: displayName(resource),
      description: String(record(resource.spec).description || ''),
      tenant: projectTenant(resource),
    })
    setScopeOpen(true)
  }

  const scopeColumns: TableColumnsType<KubeResource> = [
    {
      title: activeTab === 'tenant' ? '租户' : '项目',
      key: 'name',
      render: (_value, resource) => (
        <span>
          <strong className="block">{displayName(resource)}</strong>
          <Typography.Text type="secondary">{name(resource)}</Typography.Text>
        </span>
      ),
    },
    activeTab === 'project'
      ? { title: '所属租户', key: 'tenant', render: (_value, resource) => projectTenant(resource) }
      : { title: '命名空间', key: 'namespace', render: (_value, tenant) => tenantNamespace(tenant) },
    { title: '描述', key: 'description', render: (_value, resource) => String(record(resource.spec).description || '—') },
    { title: '创建时间', key: 'created', width: 170, render: (_value, resource) => formatDate(resource.metadata.creationTimestamp) },
    {
      title: '操作',
      key: 'actions',
      width: 220,
      render: (_value, resource) => (
        <Space size={0}>
          <Button type="link" size="small" onClick={() => openEdit(activeTab === 'project' ? 'projects' : 'tenants', resource)}>
            修改名称
          </Button>
          <Button
            type="link"
            size="small"
            onClick={() => {
              setMemberScope(activeTab === 'project' ? 'project' : 'tenant')
              setSelectedTenant(activeTab === 'project' ? projectTenant(resource) : name(resource))
              setSelectedProject(activeTab === 'project' ? name(resource) : '')
              void ctx.router.navigate('/platform/tenant/member')
            }}
          >
            成员
          </Button>
          <Button
            type="text"
            size="small"
            danger
            icon={<Trash2 size={13} />}
            aria-label={`删除 ${name(resource)}`}
            onClick={() =>
              Modal.confirm({
                title: `删除${activeTab === 'project' ? '项目' : '租户'}`,
                content: `删除“${name(resource)}”会同时移除关联的数据，确定继续吗？`,
                okText: '确认删除',
                okButtonProps: { danger: true },
                cancelText: '取消',
                onOk: () => deleteScopeMutation.mutateAsync(resource),
              })
            }
          />
        </Space>
      ),
    },
  ]

  const memberColumns: TableColumnsType<MemberRow> = [
    {
      title: '成员账号',
      key: 'user',
      render: (_value, member) => (
        <span>
          <strong className="block">{member.displayName}</strong>
          <Typography.Text type="secondary">{member.user}</Typography.Text>
        </span>
      ),
    },
    { title: '角色', dataIndex: 'role', key: 'role', render: (value: string) => <Tag>{value}</Tag> },
    {
      title: '授权范围',
      key: 'scope',
      render: (_value, member) => `${member.scopeType === 'tenant' ? '租户' : '项目'} / ${member.scopeName}`,
    },
    { title: '命名空间', dataIndex: 'namespace', key: 'namespace' },
    {
      title: '操作',
      key: 'actions',
      width: 120,
      render: (_value, member) => (
        <Button
          type="link"
          danger
          size="small"
          loading={removeMemberMutation.isPending}
          onClick={() => removeMemberMutation.mutate(member)}
        >
          移除成员
        </Button>
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        breadcrumbs={['平台治理', '组织管理']}
        title="租户与项目"
        description={`${control ? `管控集群：${control}` : '正在加载管控集群'}，集中维护租户、项目与成员授权。`}
        actions={
          <>
            <Button icon={<RefreshCw size={14} />} loading={clustersQuery.isFetching} onClick={() => void clustersQuery.refetch()}>
              刷新
            </Button>
            {activeTab === 'member' ? (
              <Button
                type="primary"
                icon={<Plus size={14} />}
                disabled={!selectedTenantName || (memberScope === 'project' && !selectedProjectName)}
                onClick={() => {
                  memberForm.setFieldsValue({
                    user: name(users[0] || { metadata: { name: '' } }),
                    role: name(roles.find((role) => name(role) === `${memberScope}-admin`) || roles[0] || { metadata: { name: '' } }),
                  })
                  setMemberOpen(true)
                }}
              >
                添加成员
              </Button>
            ) : (
              <Button type="primary" icon={<Plus size={14} />} onClick={() => openCreate(activeTab === 'project' ? 'projects' : 'tenants')}>
                新增{activeTab === 'project' ? '项目' : '租户'}
              </Button>
            )}
          </>
        }
      />
      {tenantsQuery.isError || projectsQuery.isError || usersQuery.isError ? (
        <Alert
          className="mb-3"
          type="error"
          showIcon
          message={userFacingError(tenantsQuery.error || projectsQuery.error || usersQuery.error)}
        />
      ) : null}
      <section className="console-panel">
        <Tabs
          activeKey={activeTab}
          onChange={(value) => void ctx.router.navigate(`/platform/tenant/${value}${ctx.router.search}`)}
          items={[
            { key: 'tenant', label: '租户管理' },
            { key: 'project', label: '项目管理' },
            { key: 'member', label: '成员管理' },
          ]}
        />
        <div className="console-panel-body">
          {activeTab === 'member' ? (
            <>
              <Space className="mb-3" wrap>
                <Select
                  value={memberScope}
                  options={[
                    { label: '租户成员', value: 'tenant' },
                    { label: '项目成员', value: 'project' },
                  ]}
                  onChange={(value) => {
                    setMemberScope(value)
                    setSelectedProject('')
                  }}
                />
                <Select
                  showSearch
                  value={selectedTenantName || undefined}
                  placeholder="选择租户"
                  options={tenants.map((tenant) => ({ label: displayName(tenant), value: name(tenant) }))}
                  onChange={(value) => {
                    setSelectedTenant(value)
                    setSelectedProject('')
                  }}
                />
                {memberScope === 'project' ? (
                  <Select
                    showSearch
                    value={selectedProjectName || undefined}
                    placeholder="选择项目"
                    options={projectsInTenant.map((project) => ({ label: displayName(project), value: name(project) }))}
                    onChange={setSelectedProject}
                  />
                ) : null}
                <Input
                  prefix={<Search size={14} />}
                  placeholder="搜索成员账号"
                  value={keyword}
                  onChange={(event) => setKeyword(event.target.value)}
                />
              </Space>
              <Table
                rowKey="id"
                loading={usersQuery.isLoading || rolesQuery.isLoading}
                columns={memberColumns}
                dataSource={memberRows}
                pagination={false}
                scroll={{ x: 720 }}
              />
            </>
          ) : (
            <>
              {activeTab === 'project' ? (
                <Space className="mb-3" wrap>
                  <Select
                    showSearch
                    allowClear
                    value={selectedTenantName || undefined}
                    placeholder="全部租户"
                    options={tenants.map((tenant) => ({ label: displayName(tenant), value: name(tenant) }))}
                    onChange={setSelectedTenant}
                  />
                  <Input
                    prefix={<Search size={14} />}
                    placeholder="搜索名称或标识"
                    value={keyword}
                    onChange={(event) => setKeyword(event.target.value)}
                  />
                </Space>
              ) : (
                <Input
                  className="mb-3"
                  allowClear
                  prefix={<Search size={14} />}
                  placeholder="搜索租户名称或标识"
                  value={keyword}
                  onChange={(event) => setKeyword(event.target.value)}
                />
              )}
              <Table
                rowKey={name}
                loading={tenantsQuery.isLoading || projectsQuery.isLoading}
                columns={scopeColumns}
                dataSource={filteredResources}
                scroll={{ x: 900 }}
                pagination={{ pageSize: 10, hideOnSinglePage: true }}
              />
            </>
          )}
        </div>
      </section>

      <Modal
        open={scopeOpen}
        title={editing ? '修改名称' : `新增${scopeKind === 'tenants' ? '租户' : '项目'}`}
        okText={editing ? '保存修改' : '创建'}
        cancelText="取消"
        confirmLoading={saveScopeMutation.isPending}
        destroyOnHidden
        onCancel={() => setScopeOpen(false)}
        onOk={() => scopeForm.submit()}
      >
        <Form form={scopeForm} layout="vertical" onFinish={(values) => saveScopeMutation.mutate(values)}>
          {scopeKind === 'projects' ? (
            <Form.Item name="tenant" label="所属租户" rules={[{ required: true, message: '请选择所属租户' }]}>
              <Select
                disabled={Boolean(editing)}
                options={tenants.map((tenant) => ({ label: displayName(tenant), value: name(tenant) }))}
              />
            </Form.Item>
          ) : null}
          <Form.Item name="displayName" label="展示名称" rules={[{ required: true, message: '请输入展示名称' }]}>
            <Input maxLength={63} />
          </Form.Item>
          {!editing ? (
            <Form.Item
              name="name"
              label="资源标识"
              rules={[
                { required: true, message: '请输入资源标识' },
                { pattern: /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/, message: '请使用小写字母、数字或中划线' },
              ]}
            >
              <Input maxLength={63} />
            </Form.Item>
          ) : null}
          {!editing && scopeKind === 'projects' ? (
            <Form.Item name="description" label="项目描述">
              <Input.TextArea rows={3} maxLength={128} showCount />
            </Form.Item>
          ) : null}
        </Form>
      </Modal>

      <Modal
        open={memberOpen}
        title="添加成员"
        okText="确认添加"
        cancelText="取消"
        confirmLoading={addMemberMutation.isPending}
        destroyOnHidden
        onCancel={() => setMemberOpen(false)}
        onOk={() => memberForm.submit()}
      >
        <Form form={memberForm} layout="vertical" onFinish={(values) => addMemberMutation.mutate(values)}>
          <Form.Item name="user" label="成员账号" rules={[{ required: true, message: '请选择成员账号' }]}>
            <Select showSearch options={users.map((user) => ({ label: `${displayName(user)} (${name(user)})`, value: name(user) }))} />
          </Form.Item>
          <Form.Item name="role" label="角色" rules={[{ required: true, message: '请选择角色' }]}>
            <Select showSearch options={roles.map((role) => ({ label: name(role), value: name(role) }))} />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  )
}
