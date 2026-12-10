import type { Context } from '@deepseek-ai/cordis'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Form, Input, Modal, Select, Space, Table, Tabs, Typography, message } from 'antd'
import type { TableColumnsType } from 'antd'
import { Plus, RefreshCw, Search, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { clusterApi } from '@/api/cluster'
import { scopeApi } from '@/api/scope'
import { PageHeader } from '@/shell/components/PageHeader'
import type { ClusterInfo, KubeResource } from '@/types/api'
import { formatDate } from '@/utils/format'
import { record, userFacingError } from '../shared'

type ManagementTab = 'tenant' | 'project'
type ScopeKind = 'tenants' | 'projects'

interface ScopeForm {
  name: string
  displayName: string
  description?: string
  tenant?: string
}

function name(resource?: KubeResource): string {
  return resource?.metadata?.name || ''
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

function controlCluster(clusters: ClusterInfo[]): string {
  return clusters.find((cluster) => !cluster.isMemberCluster)?.clusterName || clusters[0]?.clusterName || ''
}

export function TenantProjectPage({ ctx, tab }: { ctx: Context; tab: ManagementTab }) {
  const queryClient = useQueryClient()
  const [keyword, setKeyword] = useState('')
  const [scopeOpen, setScopeOpen] = useState(false)
  const [scopeKind, setScopeKind] = useState<ScopeKind>('tenants')
  const [editing, setEditing] = useState<KubeResource>()
  const [scopeForm] = Form.useForm<ScopeForm>()
  const [selectedTenant, setSelectedTenant] = useState(String(ctx.scope.tenant || ''))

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

  const tenants = tenantsQuery.data?.items || []
  const projects = projectsQuery.data?.items || []
  const selectedTenantName = selectedTenant || name(tenants[0])
  const projectsInTenant = projects.filter((project) => projectTenant(project) === selectedTenantName)
  const currentTabResources = tab === 'project' ? projectsInTenant : tenants
  const filteredResources = currentTabResources.filter((resource) =>
    `${name(resource)} ${displayName(resource)}`.toLowerCase().includes(keyword.trim().toLowerCase()),
  )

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
    // The collection follows the page's tab, not the modal's state: a row can be
    // deleted before the create/edit modal ever opened, and that modal's kind
    // still defaults to tenants.
    mutationFn: (resource: KubeResource) => scopeApi.delete(control, tab === 'project' ? 'projects' : 'tenants', name(resource)),
    onSuccess: async () => {
      void message.success('资源已删除')
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['governance-tenants'] }),
        queryClient.invalidateQueries({ queryKey: ['governance-projects'] }),
      ])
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

  const columns: TableColumnsType<KubeResource> = [
    {
      title: tab === 'tenant' ? '租户' : '项目',
      key: 'name',
      render: (_value, resource) => (
        <span>
          <strong className="block">{displayName(resource)}</strong>
          <Typography.Text type="secondary">{name(resource)}</Typography.Text>
        </span>
      ),
    },
    tab === 'project'
      ? { title: '所属租户', key: 'tenant', render: (_value, resource) => projectTenant(resource) }
      : { title: '命名空间', key: 'namespace', render: (_value, resource) => tenantNamespace(resource) },
    { title: '描述', key: 'description', render: (_value, resource) => String(record(resource.spec).description || '—') },
    { title: '创建时间', key: 'created', width: 170, render: (_value, resource) => formatDate(resource.metadata.creationTimestamp) },
    {
      title: '操作',
      key: 'actions',
      width: 140,
      render: (_value, resource) => (
        <Space size={0}>
          <Button type="link" size="small" onClick={() => openEdit(tab === 'project' ? 'projects' : 'tenants', resource)}>
            修改名称
          </Button>
          <Button
            type="text"
            size="small"
            danger
            icon={<Trash2 size={13} />}
            aria-label={`删除 ${name(resource)}`}
            onClick={() =>
              Modal.confirm({
                title: `删除${tab === 'project' ? '项目' : '租户'}`,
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

  return (
    <div>
      <PageHeader
        breadcrumbs={['平台治理', '组织管理']}
        title="租户与项目"
        description={`${control ? `管控集群：${control}` : '正在加载管控集群'}，集中维护租户与项目的资源边界。`}
        actions={
          <>
            <Button icon={<RefreshCw size={14} />} loading={clustersQuery.isFetching} onClick={() => void clustersQuery.refetch()}>
              刷新
            </Button>
            <Button type="primary" icon={<Plus size={14} />} onClick={() => openCreate(tab === 'project' ? 'projects' : 'tenants')}>
              新增{tab === 'project' ? '项目' : '租户'}
            </Button>
          </>
        }
      />
      {tenantsQuery.isError || projectsQuery.isError ? (
        <Alert className="mb-3" type="error" showIcon message={userFacingError(tenantsQuery.error || projectsQuery.error)} />
      ) : null}
      <section className="console-panel">
        <Tabs
          activeKey={tab}
          onChange={(value) => void ctx.router.navigate(`/platform/tenant/${value}${ctx.router.search}`)}
          items={[
            { key: 'tenant', label: '租户管理' },
            { key: 'project', label: '项目管理' },
          ]}
        />
        <div className="console-panel-body">
          {tab === 'project' ? (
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
            columns={columns}
            dataSource={filteredResources}
            scroll={{ x: 900 }}
            pagination={{ pageSize: 10, hideOnSinglePage: true }}
          />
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
    </div>
  )
}
