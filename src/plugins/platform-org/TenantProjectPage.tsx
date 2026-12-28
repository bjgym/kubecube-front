import { useMessage } from '@/shell/i18n/messages'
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
import { userApi } from '@/api/auth'
import { memberRows, projectNamespace } from './member-row'
import { projectTenant } from './member-row'
import { spaceRow } from '../platform-cluster/space-row'
import { linkedSpaceNames, projectCreateResource, projectsForTenant } from './tenant-project'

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
  const msg = useMessage()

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
      if (!control) throw new Error(msg('未找到管控集群'))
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
    onSuccess: async (_, values) => {
      void message.success(
        [
          editing ? msg('名称已更新') : scopeKind === 'tenants' ? msg('租户创建成功') : msg('项目创建成功'),
          scopeKind === 'projects' ? values.tenant || (editing && projectTenant(editing)) : '',
          values.displayName.trim(),
          editing ? name(editing) : values.name.trim(),
        ]
          .filter(Boolean)
          .join(' · '),
      )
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
      void message.success(msg('资源已删除'))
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
      void message.success(msg('已请求重建 {{0}} 的命名空间', name(resource)))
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

  const ownerLabel = tab === 'project' ? msg('所属租户') : msg('命名空间')
  const owner = tab === 'project' ? projectTenant : tenantNamespace
  const [target, setTarget] = useState<{ item: KubeResource; scope: ManagementTab; cluster: string }>()
  const [typed, setTyped] = useState('')
  const confirmDelete = (item: KubeResource) => {
    setTyped('')
    setTarget({ item, scope: tab, cluster: control })
  }
  const reviewing = !!target && target.scope === tab && target.cluster === control
  const accounts = useQuery({
    queryKey: ['deletion-members', control, target?.scope, target?.item.metadata.name],
    enabled: reviewing,
    queryFn: () => userApi.list({ pageNum: 1, pageSize: 1000 }),
  })
  const id = name(target?.item)
  const tenantId = tab === 'project' && target ? projectTenant(target.item) : id
  const linkedSpaces = useQuery({
    queryKey: ['deletion-spaces', control, tenantId],
    enabled: reviewing && Boolean(tenantId),
    queryFn: () => clusterApi.subnamespaces({ tenant: tenantId, pageNum: 1, pageSize: 10000 }),
    retry: false,
  })
  const managed = linkedSpaceNames((linkedSpaces.data?.items || []).map(spaceRow), tenantId, tab === 'project' ? id : undefined)
  const inventoryPartial = !linkedSpaces.isSuccess || (linkedSpaces.data.total ?? 0) > linkedSpaces.data.items.length
  const linked = tab === 'project' ? (target ? [target.item] : []) : projects.filter((row) => projectTenant(row) === id)
  const projectIds = new Set(linked.map(name))
  const spaces = new Set(
    (namespacesQuery.data?.items || [])
      .filter(
        (ns) =>
          (tab === 'tenant' && ns.metadata.labels?.['kubecube.io/tenant'] === id) ||
          projectIds.has(ns.metadata.labels?.['kubecube.io/project'] || ''),
      )
      .map(name),
  )
  if (target && tab === 'tenant') spaces.add(tenantNamespace(target.item))
  for (const item of linked) spaces.add(projectNamespace(item))
  const relevant = [
    ...(tab === 'tenant' ? [memberRows({ users: accounts.data?.items || [], tenants, projects, scopeType: 'tenant', scopeName: id })] : []),
    ...linked.map((item) =>
      memberRows({ users: accounts.data?.items || [], tenants, projects, scopeType: 'project', scopeName: name(item) }),
    ),
  ].flat()
  const visibleMembers = [...new Set(relevant.map((m) => m.user))]
  const limited =
    inventoryPartial ||
    accounts.isError ||
    namespacesQuery.isError ||
    projectsQuery.isError ||
    (accounts.data?.total ?? 0) > (accounts.data?.items.length ?? 0) ||
    (projectsQuery.data?.total ?? 0) > projects.length
  const confirmRebuild = (resource: KubeResource) => {
    Modal.confirm({
      title: msg('重建 {{0}} 的命名空间', name(resource)),
      content: msg('将重建一个空的命名空间并重新打上归属标签。原来命名空间里的资源已经随删除消失，无法恢复。'),
      okText: msg('确认重建'),
      cancelText: msg('取消'),
      onOk: () => rebuildMutation.mutateAsync(resource),
    })
  }
  const scopeColumns = (waiting: boolean): TableColumnsType<KubeResource> => {
    const dateLabel = waiting ? msg('发现时间') : msg('创建时间')
    const date = (resource: KubeResource) => formatDate(waiting ? deletionNoticedAt(resource) : resource.metadata.creationTimestamp)
    const primary = (resource: KubeResource) =>
      waiting ? confirmRebuild(resource) : openEdit(tab === 'project' ? 'projects' : 'tenants', resource)
    const primaryLabel = waiting ? msg('重建') : msg('修改名称')
    const description = (resource: KubeResource) => String(record(resource.spec).description || '')
    return [
      {
        title: tab === 'tenant' ? msg('租户') : msg('项目'),
        key: 'name',
        render: (_value, resource) => (
          <div className="grid gap-1 [overflow-wrap:anywhere]">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <strong className="block">{displayName(resource)}</strong>
                {displayName(resource) !== name(resource) && <span className="text-xs text-ink-weak">{name(resource)}</span>}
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
                      { key: 'delete', label: msg('删除'), danger: true, onClick: () => confirmDelete(resource) },
                    ],
                  }}
                >
                  <Button type="text" size="large" aria-label={msg('{{0}} 更多操作', name(resource))} icon={<MoreHorizontal size={18} />} />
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
      {
        title: ownerLabel,
        key: 'owner',
        hidden: compact,
        className: '[overflow-wrap:anywhere]',
        render: (_value, resource) => owner(resource),
      },
      {
        title: msg('描述'),
        key: 'description',
        hidden: compact || waiting,
        className: '[overflow-wrap:anywhere]',
        render: (_value, resource) => description(resource) || '—',
      },
      { title: dateLabel, key: 'date', hidden: compact, width: 166, render: (_value, resource) => date(resource) },
      {
        title: waiting ? msg('处理') : msg('操作'),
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
              aria-label={msg('删除 {{0}}', name(resource))}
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
        breadcrumbs={[msg('平台治理'), msg('组织管理')]}
        title={msg('租户与项目')}
        description={msg('{{0}}，集中维护租户与项目的资源边界。', control ? msg('管控集群：{{0}}', control) : msg('正在加载管控集群'))}
        actions={
          <>
            <Button
              icon={<RefreshCw size={14} />}
              loading={clustersQuery.isFetching || tenantsQuery.isFetching || projectsQuery.isFetching || namespacesQuery.isFetching}
              onClick={() =>
                void Promise.all([clustersQuery.refetch(), tenantsQuery.refetch(), projectsQuery.refetch(), namespacesQuery.refetch()])
              }
            >
              {msg('刷新')}
            </Button>
            <Button type="primary" icon={<Plus size={14} />} onClick={() => openCreate(tab === 'project' ? 'projects' : 'tenants')}>
              {msg('新增{{0}}', tab === 'project' ? msg('项目') : msg('租户'))}
            </Button>
          </>
        }
      />
      <Modal
        open={reviewing}
        title={msg('删除{{0}}', tab === 'project' ? msg('项目') : msg('租户')) + ' · ' + id}
        confirmLoading={deleteScopeMutation.isPending}
        cancelText={msg('取消')}
        okText={msg('确认删除')}
        okButtonProps={{
          danger: true,
          disabled:
            !id || typed !== id || linkedSpaces.isFetching || accounts.isFetching || projectsQuery.isFetching || namespacesQuery.isFetching,
        }}
        onCancel={() => setTarget(undefined)}
        onOk={() => {
          if (reviewing && target && id && typed === id) deleteScopeMutation.mutate(target.item, { onSuccess: () => setTarget(undefined) })
        }}
      >
        <Alert
          showIcon
          type="warning"
          title={msg('删除可能同时移除关联数据，无法撤销')}
          description={[
            limited && msg('部分查询失败或列表不完整。'),
            msg('仅列当前可见的关联项。不可达集群、受限集群和空间内部资源的影响未知，请先核查。'),
          ]
            .filter(Boolean)
            .join(' ')}
        />
        <div className="max-h-60 overflow-auto [overflow-wrap:anywhere]">
          <p>
            {msg('管控集群 ·')} {control} {msg('/ 租户 ·')} {tab === 'project' && target ? projectTenant(target.item) : id}
          </p>
          <p>
            {msg('项目 ·')} {[...projectIds].join(msg('、')) || msg('未发现')}
          </p>
          <p>
            {msg('关联命名空间 ·')} {[...spaces].join(msg('、')) || msg('未发现')}
          </p>
          <p>
            {msg('跨集群纳管空间 ·')}{' '}
            {linkedSpaces.isFetching
              ? msg('查询中')
              : managed.join(msg('、')) || (inventoryPartial ? msg('未知') : msg('可见范围内未发现'))}
          </p>
          {tenantId && linkedSpaces.isError && <Button onClick={() => void linkedSpaces.refetch()}>{msg('重新读取纳管空间')}</Button>}
          <p>
            {msg('成员 ·')} {accounts.isFetching ? msg('查询中') : visibleMembers.join(msg('、')) || msg('未发现')}
          </p>
        </div>
        <label>
          {msg('输入资源标识')} {id} {msg('以确认')}
          <Input value={typed} onChange={(evt) => setTyped(evt.target.value)} />
        </label>
      </Modal>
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
            { key: 'tenant', label: msg('租户管理') },
            { key: 'project', label: msg('项目管理') },
          ]}
        />
        <PanelBody>
          {tab === 'project' ? (
            <div className="grid max-w-2xl grid-cols-[repeat(auto-fit,minmax(min(200px,100%),1fr))] gap-2">
              <Select
                showSearch
                allowClear
                value={selectedTenantName || undefined}
                placeholder={msg('全部租户')}
                options={tenants.map((tenant) => ({ label: displayName(tenant) + ' · ' + name(tenant), value: name(tenant) }))}
                onChange={setSelectedTenant}
              />
              <Input
                prefix={<Search size={14} />}
                placeholder={msg('搜索名称或标识')}
                value={keyword}
                onChange={(event) => setKeyword(event.target.value)}
              />
            </div>
          ) : (
            <Input
              className="max-w-sm"
              allowClear
              prefix={<Search size={14} />}
              placeholder={msg('搜索租户名称或标识')}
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
              className="!mb-3 max-sm:!p-3"
              message={<span className="block text-balance">{msg('有命名空间被删除，等待处理')}</span>}
              description={msg(
                '这些租户或项目自身的命名空间曾被创建，现在已不存在。里面的内容随命名空间一起被删除且无法恢复；请选择重建一个空命名空间，或删除该租户/项目。',
              )}
            />
            <Table rowKey={name} columns={scopeColumns(true)} dataSource={waitingResources} pagination={false} tableLayout="fixed" />
          </PanelBody>
        </Panel>
      ) : null}

      <Modal
        open={scopeOpen}
        title={editing ? msg('修改名称') : msg('新增{{0}}', scopeKind === 'tenants' ? msg('租户') : msg('项目'))}
        okText={editing ? msg('保存修改') : msg('创建')}
        cancelText={msg('取消')}
        confirmLoading={saveScopeMutation.isPending}
        destroyOnHidden
        onCancel={() => setScopeOpen(false)}
        onOk={() => scopeForm.submit()}
      >
        <Form form={scopeForm} layout="vertical" onFinish={(values) => saveScopeMutation.mutate(values)}>
          {scopeKind === 'projects' ? (
            <Form.Item name="tenant" label={msg('所属租户')} rules={[{ required: true, message: msg('请选择所属租户') }]}>
              <Select
                disabled={Boolean(editing)}
                options={tenants.map((tenant) => ({ label: displayName(tenant) + ' · ' + name(tenant), value: name(tenant) }))}
              />
            </Form.Item>
          ) : null}
          <Form.Item name="displayName" label={msg('展示名称')} rules={[{ required: true, message: msg('请输入展示名称') }]}>
            <Input maxLength={63} />
          </Form.Item>
          {editing ? (
            <p>
              {msg('不可变标识 ·')} {name(editing)}
            </p>
          ) : null}
          {!editing ? (
            <Form.Item
              name="name"
              label={msg('资源标识')}
              rules={[
                { required: true, message: msg('请输入资源标识') },
                { pattern: /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/, message: msg('请使用小写字母、数字或中划线') },
              ]}
            >
              <Input maxLength={63} />
            </Form.Item>
          ) : null}
          {!editing && scopeKind === 'projects' ? (
            <Form.Item name="description" label={msg('项目描述')}>
              <Input.TextArea rows={3} maxLength={128} showCount />
            </Form.Item>
          ) : null}
        </Form>
      </Modal>
    </div>
  )
}
