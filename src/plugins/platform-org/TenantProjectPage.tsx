import type { Context } from '@deepseek-ai/cordis'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Dropdown, Form, Input, Modal, Select, Space, Table, Tabs, message } from 'antd'
import type { TableColumnsType } from 'antd'
import { MoreHorizontal, Plus, RefreshCw, Search, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { clusterApi, namespaceApi } from '@/api/cluster'
import { scopeApi } from '@/api/scope'
import { PageHeader } from '@/shell/components/PageHeader'
import { ErrorState } from '@/shell/components/feedback.tsx'
import { Panel, PanelBody } from '@/shell/components/primitives.tsx'
import { useCompactLayout } from '@/shell/use-media-query'
import type { ClusterInfo, KubeResource } from '@/types/api'
import { formatDate } from '@/utils/format'
import { record, userFacingError } from '../shared'
import { deletionNoticedAt, namespaceHealthOf, rebuildPatch } from './namespace-health'
import { projectTenant } from './member-row'
import { projectCreateResource, projectsForTenant } from './tenant-project'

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

function tenantNamespace(resource: KubeResource): string {
  return String(record(resource.spec).namespace || `kubecube-tenant-${name(resource)}`)
}

function controlCluster(clusters: ClusterInfo[]): string {
  return clusters.find((cluster) => !cluster.isMemberCluster)?.clusterName || clusters[0]?.clusterName || ''
}

export function TenantProjectPage({ ctx, tab }: { ctx: Context; tab: ManagementTab }) {
  const compact = useCompactLayout(740)
  const queryClient = useQueryClient()
  const [keyword, setKeyword] = useState('')
  const [scopeOpen, setScopeOpen] = useState(false)
  const [scopeKind, setScopeKind] = useState<ScopeKind>('tenants')
  const [editing, setEditing] = useState<KubeResource>()
  const [scopeForm] = Form.useForm<ScopeForm>()
  const [selectedTenant, setSelectedTenant] = useState(String(ctx.scope.tenant || ''))

  const clustersQuery = useQuery({ queryKey: ['scope-control-clusters'], queryFn: () => clusterApi.list({ prune: true }) })
  const control = controlCluster(clustersQuery.data?.items || []) || ctx.scope.controlCluster
  // The cluster's actual namespaces, for the one question the CR's annotations
  // cannot answer on their own: whether the namespace an object says it owns is
  // still there. It is one list per page, and it is what keeps the console from
  // going silent when the controller has not written its marker yet.
  const namespacesQuery = useQuery({
    queryKey: ['governance-namespaces', control],
    queryFn: () => namespaceApi.list(control),
    enabled: Boolean(control),
  })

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
  const selectedTenantName = selectedTenant
  const projectsInTenant = projectsForTenant(projects, selectedTenantName)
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
        await scopeApi.create(
          control,
          'projects',
          projectCreateResource({
            name: values.name,
            tenant: values.tenant || '',
            displayName: values.displayName,
            description: values.description,
          }),
        )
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

  // rebuild answers the "missing namespace" decision: clearing the marker lets the
  // controller build the namespace again on its next reconcile. The object's
  // contents are not restored — a deleted namespace takes its contents with it —
  // and the caller is told so before it confirms.
  const rebuildMutation = useMutation({
    mutationFn: (resource: KubeResource) =>
      scopeApi.patch(control, tab === 'project' ? 'projects' : 'tenants', name(resource), rebuildPatch()),
    onSuccess: async (_data, resource) => {
      void message.success(`已请求重建 ${name(resource)} 的命名空间`)
      // The namespace list is what decides the row stops waiting, so it is refetched
      // too: the controller builds it a few seconds later, and invalidating it here
      // is what lets the next poll show the row back in the ordinary table.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['governance-tenants'] }),
        queryClient.invalidateQueries({ queryKey: ['governance-projects'] }),
        queryClient.invalidateQueries({ queryKey: ['governance-namespaces'] }),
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

  const ownerLabel = tab === 'project' ? '所属租户' : '命名空间'
  const owner = tab === 'project' ? projectTenant : tenantNamespace
  const confirmDelete = (resource: KubeResource) => {
    Modal.confirm({
      title: `删除${tab === 'project' ? '项目' : '租户'}`,
      content: `删除“${name(resource)}”会同时移除关联的数据，确定继续吗？`,
      okText: '确认删除',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: () => deleteScopeMutation.mutateAsync(resource),
    })
  }
  const confirmRebuild = (resource: KubeResource) => {
    Modal.confirm({
      title: `重建 ${name(resource)} 的命名空间`,
      content: '将重建一个空的命名空间并重新打上归属标签。原来命名空间里的资源已经随删除消失，无法恢复。',
      okText: '确认重建',
      cancelText: '取消',
      onOk: () => rebuildMutation.mutateAsync(resource),
    })
  }
  const scopeColumns = (waiting: boolean): TableColumnsType<KubeResource> => {
    const dateLabel = waiting ? '发现时间' : '创建时间'
    const date = (resource: KubeResource) => formatDate(waiting ? deletionNoticedAt(resource) : resource.metadata.creationTimestamp)
    const primary = (resource: KubeResource) =>
      waiting ? confirmRebuild(resource) : openEdit(tab === 'project' ? 'projects' : 'tenants', resource)
    const primaryLabel = waiting ? '重建' : '修改名称'
    const description = (resource: KubeResource) => String(record(resource.spec).description || '')
    return [
      {
        title: tab === 'tenant' ? '租户' : '项目',
        key: 'name',
        render: (_value, resource) => (
          <div className="grid gap-1 [overflow-wrap:anywhere]">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <strong className="block">{displayName(resource)}</strong>
                <span className="text-xs text-ink-weak">{name(resource)}</span>
              </div>
              {compact && (
                <Dropdown
                  trigger={['click']}
                  menu={{
                    items: [
                      {
                        key: 'primary',
                        label: primaryLabel,
                        disabled: waiting && rebuildMutation.isPending,
                        onClick: () => primary(resource),
                      },
                      { key: 'delete', label: '删除', danger: true, onClick: () => confirmDelete(resource) },
                    ],
                  }}
                >
                  <Button type="text" size="large" aria-label={`${name(resource)} 更多操作`} icon={<MoreHorizontal size={18} />} />
                </Dropdown>
              )}
            </div>
            {compact && (
              <div className="text-xs text-ink-weak">
                <div>
                  {ownerLabel} · {owner(resource)}
                </div>
                {!waiting && description(resource) && <div>{description(resource)}</div>}
                <div>
                  {dateLabel} · {date(resource)}
                </div>
              </div>
            )}
          </div>
        ),
      },
      { title: ownerLabel, key: 'owner', hidden: compact, render: (_value, resource) => owner(resource) },
      { title: '描述', key: 'description', hidden: compact || waiting, render: (_value, resource) => description(resource) || '—' },
      { title: dateLabel, key: 'date', hidden: compact, width: 166, render: (_value, resource) => date(resource) },
      {
        title: waiting ? '处理' : '操作',
        key: 'actions',
        width: 140,
        hidden: compact,
        render: (_value, resource) => (
          <Space size={0}>
            <Button type="link" size="small" loading={waiting && rebuildMutation.isPending} onClick={() => primary(resource)}>
              {primaryLabel}
            </Button>
            <Button
              type="text"
              size="small"
              danger
              icon={<Trash2 size={13} />}
              aria-label={`删除 ${name(resource)}`}
              onClick={() => confirmDelete(resource)}
            />
          </Space>
        ),
      },
    ]
  }

  // The objects whose own namespace was built and has since gone missing. They are
  // not shown in the table above as ordinary rows: what a person has to do about
  // them is a decision, not an edit, so they get their own section and their own
  // two answers.
  //
  // The list is passed in so the answer also comes from the cluster's state, not
  // only from the marker a controller was supposed to leave: a namespace that is
  // absent from that list and has a build record is gone, whoever noticed it.
  const namespaces = new Set((namespacesQuery.data?.items || []).map((namespace) => String(namespace.metadata?.name || '')))
  const waitingResources = currentTabResources.filter(
    (resource) => namespaceHealthOf(resource, namespacesQuery.data ? namespaces : undefined) === 'missing',
  )

  return (
    <div>
      <PageHeader
        breadcrumbs={['平台治理', '组织管理']}
        title="租户与项目"
        description={`${control ? `管控集群：${control}` : '正在加载管控集群'}，集中维护租户与项目的资源边界。`}
        actions={
          <>
            <Button
              icon={<RefreshCw size={14} />}
              loading={clustersQuery.isFetching || tenantsQuery.isFetching || projectsQuery.isFetching || namespacesQuery.isFetching}
              onClick={() =>
                void Promise.all([clustersQuery.refetch(), tenantsQuery.refetch(), projectsQuery.refetch(), namespacesQuery.refetch()])
              }
            >
              刷新
            </Button>
            <Button type="primary" icon={<Plus size={14} />} onClick={() => openCreate(tab === 'project' ? 'projects' : 'tenants')}>
              新增{tab === 'project' ? '项目' : '租户'}
            </Button>
          </>
        }
      />
      {tenantsQuery.isError || projectsQuery.isError ? (
        <div className="mb-3">
          <ErrorState
            description={userFacingError(tenantsQuery.error || projectsQuery.error)}
            onRetry={() => void Promise.all([tenantsQuery.refetch(), projectsQuery.refetch()])}
          />
        </div>
      ) : null}
      <Panel>
        <Tabs
          className="!px-4"
          classNames={{ header: '!mb-0' }}
          activeKey={tab}
          onChange={(value) => void ctx.router.navigate(`/platform/tenant/${value}${ctx.router.search}`)}
          items={[
            { key: 'tenant', label: '租户管理' },
            { key: 'project', label: '项目管理' },
          ]}
        />
        <PanelBody>
          {tab === 'project' ? (
            <div className="grid max-w-2xl grid-cols-[repeat(auto-fit,minmax(min(200px,100%),1fr))] gap-2">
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
            </div>
          ) : (
            <Input
              className="max-w-sm"
              allowClear
              prefix={<Search size={14} />}
              placeholder="搜索租户名称或标识"
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
            />
          )}
        </PanelBody>
        <Table
          rowKey={name}
          loading={tenantsQuery.isLoading || projectsQuery.isLoading}
          columns={scopeColumns(false)}
          dataSource={filteredResources}
          tableLayout="fixed"
          pagination={{ simple: compact, pageSize: 10, hideOnSinglePage: true }}
        />
      </Panel>

      {waitingResources.length ? (
        <Panel className="mt-4">
          <PanelBody>
            <Alert
              type="warning"
              showIcon
              className="mb-3"
              message="有命名空间被删除，等待处理"
              description="这些租户或项目自身的命名空间曾被创建，现在已不存在。里面的内容随命名空间一起被删除且无法恢复；请选择重建一个空命名空间，或删除该租户/项目。"
            />
            <Table rowKey={name} columns={scopeColumns(true)} dataSource={waitingResources} pagination={false} tableLayout="fixed" />
          </PanelBody>
        </Panel>
      ) : null}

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
