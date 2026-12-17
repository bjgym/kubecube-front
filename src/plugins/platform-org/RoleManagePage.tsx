import type { Context } from '@deepseek-ai/cordis'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Checkbox, Form, Input, Modal, Segmented, Space, Table, Tag, Typography, message } from 'antd'
import type { TableColumnsType } from 'antd'
import { Plus, RefreshCw, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { userApi } from '@/api/auth'
import { PageHeader } from '@/shell/components/PageHeader'
import { EmptyState, toneTagColor } from '@/shell/components/feedback.tsx'
import { Panel, PanelBody, PanelToolbar, SectionTitle } from '@/shell/components/primitives.tsx'
import { resourceApi, type ResourceDefinition } from '@/api/resource'
import { useScopeState } from '@/shell/scope-service.ts'
import { subjectSummary, subjectsOfRole } from '@/domain/role-bindings'
import type { KubeResource } from '@/types/api'
import { record, userFacingError } from '../shared'
import { belongsToIdentity, roleBuiltIn } from '@/domain/role-scope'

const roleBindingDefinition: ResourceDefinition = {
  plural: 'rolebindings',
  kind: 'RoleBinding',
  group: 'rbac.authorization.k8s.io',
  version: 'v1',
  namespaced: true,
}

type RoleIdentity = 'platform' | 'tenant' | 'project'
type PermissionVerb = 'read' | 'write' | 'all'

interface CatalogueItem {
  name: string
  resources: string
  levels: RoleIdentity[]
}

interface RoleDetail {
  items: Record<string, PermissionVerb>
  builtin: boolean
  holders: number
}

interface PermissionRow extends CatalogueItem {
  read: boolean
  write: boolean
}

type PermissionDraft = Record<string, { read: boolean; write: boolean }>

const identities: Array<{ value: RoleIdentity; label: string }> = [
  { value: 'platform', label: '平台角色' },
  { value: 'tenant', label: '租户角色' },
  { value: 'project', label: '项目角色' },
]

function roleName(role: KubeResource): string {
  return role.metadata?.name || String(record(role).name || '')
}

function parseCatalogue(value: unknown): CatalogueItem[] {
  const items = record(record(value).items)
  return Object.entries(items)
    .map(([name, raw]) => {
      const item = record(raw)
      return {
        name,
        resources: String(item.resources || ''),
        levels: Array.isArray(item.levels) ? (item.levels.map(String) as RoleIdentity[]) : [],
      }
    })
    .filter((item) => item.name && item.levels.length)
    .sort((a, b) => a.name.localeCompare(b.name))
}

function parseDetail(value: unknown): RoleDetail {
  const data = record(value)
  const items: Record<string, PermissionVerb> = {}
  Object.entries(record(data.items)).forEach(([name, raw]) => {
    const verb = String(record(raw).verb || raw)
    if (verb === 'read' || verb === 'write' || verb === 'all') items[name] = verb
  })
  return { items, builtin: Boolean(data.builtin), holders: Math.max(0, Number(data.holders || 0)) }
}

export function RoleManagePage({ ctx, identity }: { ctx: Context; identity: string }) {
  const currentIdentity = (identities.some((item) => item.value === identity) ? identity : 'platform') as RoleIdentity
  const queryClient = useQueryClient()
  const [selected, setSelected] = useState('')
  const [keyword, setKeyword] = useState('')
  const [draft, setDraft] = useState<{ role: string; items: PermissionDraft }>({ role: '', items: {} })
  const [createOpen, setCreateOpen] = useState(false)
  const [createForm] = Form.useForm<{ name: string; mode: 'empty' | 'inherit' }>()

  // The RoleBindings the platform materialized, so the page can name who holds a
  // role instead of only counting them.
  const scope = useScopeState()
  const control = scope.clusters.find((cluster) => !cluster.isMemberCluster)?.clusterName || scope.clusters[0]?.clusterName || ''
  const bindingsQuery = useQuery({
    queryKey: ['role-bindings', control],
    queryFn: () => resourceApi.list(roleBindingDefinition, { cluster: control }, { pageNum: 1, pageSize: 1000 }, { silent: true }),
    enabled: Boolean(control),
  })
  const bindings = bindingsQuery.data?.items || []
  const rolesQuery = useQuery({
    queryKey: ['roles', currentIdentity],
    queryFn: () => userApi.clusterRoles(currentIdentity),
  })
  const catalogueQuery = useQuery({ queryKey: ['role-catalogue'], queryFn: userApi.catalogue })
  const roles = rolesQuery.data?.items || []
  // A role appears on the page whose level it declares, or -- when it declares
  // none -- on the page whose API returned it. The previous filter compared
  // against a scope it had defaulted to platform for anything it did not
  // recognise, which hid real roles and surfaced others on the wrong page.
  const visibleRoles = roles
    .filter((role) => belongsToIdentity(role, undefined, { name: roleName(role), identity: currentIdentity }))
    .filter((role) => !keyword.trim() || roleName(role).toLowerCase().includes(keyword.trim().toLowerCase()))
    .sort((a, b) => Number(roleBuiltIn(a, undefined)) - Number(roleBuiltIn(b, undefined)) || roleName(a).localeCompare(roleName(b)))
  const catalogue = parseCatalogue(catalogueQuery.data)
  const selectedRole = visibleRoles.find((role) => roleName(role) === selected) || visibleRoles[0]
  const effectiveSelected = selectedRole ? roleName(selectedRole) : ''
  const detailQuery = useQuery({
    queryKey: ['role-detail', effectiveSelected],
    queryFn: () => userApi.roleItems(effectiveSelected),
    enabled: Boolean(effectiveSelected),
  })
  const detail = detailQuery.data ? parseDetail(detailQuery.data) : undefined
  // Edits belong to the role they were made on. If the selected role changes,
  // the old draft is not consulted for the new role's rows or its save.
  const draftItems = draft.role === effectiveSelected ? draft.items : {}
  const hasDraft = Object.keys(draftItems).length > 0
  // Who actually holds this role: the bindings are the authority, and the page
  // gives the count and the names from the same list so they cannot disagree.
  const selectedSubjects = subjectsOfRole(bindings, effectiveSelected)

  const saveMutation = useMutation({
    mutationFn: async (payload: { roleName: string; identity: RoleIdentity; detail: RoleDetail; draft: PermissionDraft }) => {
      const items: Record<string, PermissionVerb> = {}
      for (const item of catalogue.filter((entry) => entry.levels.includes(payload.identity))) {
        const verb = payload.detail.items[item.name]
        const permission = payload.draft[item.name] || {
          read: verb === 'read' || verb === 'all',
          write: verb === 'write' || verb === 'all',
        }
        if (permission?.read && permission.write) items[item.name] = 'all'
        else if (permission?.write) items[item.name] = 'write'
        else if (permission?.read) items[item.name] = 'read'
      }
      await userApi.saveRoleItems(payload.roleName, { scope: payload.identity, items })
    },
    onSuccess: async (_result, payload) => {
      void message.success('角色权限已保存')
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['roles', payload.identity] }),
        queryClient.invalidateQueries({ queryKey: ['role-detail', payload.roleName] }),
      ])
      setDraft((current) => (current.role === payload.roleName ? { role: '', items: {} } : current))
    },
  })

  const createMutation = useMutation({
    mutationFn: async (values: { name: string; mode: 'empty' | 'inherit' }) => {
      const items = values.mode === 'inherit' ? parseDetail(await userApi.roleItems(`${currentIdentity}-admin`)).items : {}
      await userApi.saveRoleItems(values.name, { scope: currentIdentity, items })
    },
    onSuccess: async (_result, values) => {
      void message.success('角色创建成功')
      setCreateOpen(false)
      createForm.resetFields()
      setSelected(values.name)
      setDraft({ role: '', items: {} })
      await queryClient.invalidateQueries({ queryKey: ['roles', currentIdentity] })
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (name: string) => userApi.deleteRole(name),
    onSuccess: async () => {
      void message.success('角色已删除')
      setSelected('')
      setDraft({ role: '', items: {} })
      await queryClient.invalidateQueries({ queryKey: ['roles', currentIdentity] })
    },
  })

  const rows: PermissionRow[] = catalogue.map((item) => {
    const verb = detail?.items[item.name]
    const permission = draftItems[item.name] || { read: verb === 'read' || verb === 'all', write: verb === 'write' || verb === 'all' }
    return { ...item, ...permission }
  })
  const columns: TableColumnsType<PermissionRow> = [
    { title: '权限项', dataIndex: 'name', key: 'name' },
    { title: '资源', dataIndex: 'resources', key: 'resources' },
    {
      title: '读取',
      width: 90,
      render: (_value, row) => (
        <Checkbox
          checked={row.read}
          disabled={!row.levels.includes(currentIdentity)}
          onChange={(event) => {
            const existing = draftItems[row.name] || { read: row.read, write: row.write }
            setDraft({
              role: effectiveSelected,
              items: {
                ...draftItems,
                [row.name]: { read: event.target.checked, write: event.target.checked ? existing.write : false },
              },
            })
          }}
        />
      ),
    },
    {
      title: '写入',
      width: 90,
      render: (_value, row) => (
        <Checkbox
          checked={row.write}
          disabled={!row.levels.includes(currentIdentity)}
          onChange={(event) => {
            const existing = draftItems[row.name] || { read: row.read, write: row.write }
            setDraft({
              role: effectiveSelected,
              items: {
                ...draftItems,
                [row.name]: { read: event.target.checked ? true : existing.read, write: event.target.checked },
              },
            })
          }}
        />
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        breadcrumbs={['平台治理', '组织管理']}
        title="角色管理"
        description="按平台、租户和项目层级维护角色与权限。"
        actions={
          <Button type="primary" icon={<Plus size={14} />} onClick={() => setCreateOpen(true)}>
            新建角色
          </Button>
        }
      />
      {ctx.auth.identities.platformAdmin ? null : (
        <Alert className="mb-3" type="info" showIcon message="角色权限仍受服务端授权范围约束。" />
      )}
      {rolesQuery.isError || catalogueQuery.isError || detailQuery.isError ? (
        <Alert
          className="mb-3"
          type="error"
          showIcon
          message={userFacingError(rolesQuery.error || catalogueQuery.error || detailQuery.error)}
          action={
            <Button onClick={() => void Promise.all([rolesQuery.refetch(), catalogueQuery.refetch(), detailQuery.refetch()])}>重试</Button>
          }
        />
      ) : null}
      <Segmented
        className="mb-4"
        value={currentIdentity}
        options={identities}
        onChange={(value) => {
          setSelected('')
          setDraft({ role: '', items: {} })
          void ctx.router.navigate(`/platform/role/${String(value)}${ctx.router.search}`)
        }}
      />
      <div className="grid gap-4 lg:grid-cols-[280px_minmax(0,1fr)]">
        <Panel>
          <PanelToolbar
            start={<Input.Search allowClear placeholder="搜索角色" value={keyword} onChange={(event) => setKeyword(event.target.value)} />}
            end={<Button icon={<RefreshCw size={14} />} loading={rolesQuery.isFetching} onClick={() => void rolesQuery.refetch()} />}
          />
          <div className="max-h-[620px] overflow-auto p-2">
            {visibleRoles.length ? (
              visibleRoles.map((role) => {
                const active = roleName(role) === selected
                return (
                  <button
                    key={roleName(role)}
                    type="button"
                    className={`flex w-full items-start justify-between gap-3 rounded-md px-3 py-3 text-left ${
                      active ? 'bg-brand-soft' : 'hover:bg-hover'
                    }`}
                    onClick={() => {
                      setSelected(roleName(role))
                      setDraft({ role: '', items: {} })
                    }}
                  >
                    <span className="min-w-0">
                      <strong className="block">{String(record(role.spec).displayName || roleName(role))}</strong>
                      <Typography.Text type="secondary">{roleName(role)}</Typography.Text>
                    </span>
                    {roleBuiltIn(role, undefined) ? <Tag>内置</Tag> : <Tag color={toneTagColor('info')}>自定义</Tag>}
                  </button>
                )
              })
            ) : (
              <EmptyState text="暂无角色" />
            )}
          </div>
        </Panel>
        <Panel>
          {selectedRole ? (
            <>
              <PanelToolbar
                start={
                  <div>
                    <SectionTitle>{String(record(selectedRole.spec).displayName || roleName(selectedRole))}</SectionTitle>
                    <Space size={6}>
                      <Typography.Text type="secondary">
                        {roleBuiltIn(selectedRole, detail) ? '内置角色只读' : subjectSummary(selectedSubjects)}
                      </Typography.Text>
                      {hasDraft ? <Tag color={toneTagColor('warning')}>未保存</Tag> : null}
                    </Space>
                  </div>
                }
                end={
                  <Space>
                    {!roleBuiltIn(selectedRole, detail) ? (
                      <Button
                        danger
                        icon={<Trash2 size={14} />}
                        disabled={!detail || selectedSubjects.length > 0}
                        loading={deleteMutation.isPending}
                        onClick={() => {
                          Modal.confirm({
                            title: '删除角色',
                            content: `确定删除角色“${roleName(selectedRole)}”吗？`,
                            okText: '确认删除',
                            okButtonProps: { danger: true },
                            cancelText: '取消',
                            onOk: () => deleteMutation.mutateAsync(roleName(selectedRole)),
                          })
                        }}
                      >
                        删除
                      </Button>
                    ) : null}
                    <Button
                      type="primary"
                      disabled={!detail || roleBuiltIn(selectedRole, detail) || !hasDraft}
                      loading={saveMutation.isPending}
                      onClick={() => {
                        if (!detail) return
                        saveMutation.mutate({
                          roleName: roleName(selectedRole),
                          identity: currentIdentity,
                          detail,
                          draft: draftItems,
                        })
                      }}
                    >
                      保存权限
                    </Button>
                  </Space>
                }
              />
              <Table
                rowKey="name"
                loading={detailQuery.isLoading || catalogueQuery.isLoading}
                dataSource={rows}
                columns={columns}
                pagination={false}
                locale={{ emptyText: '权限目录为空' }}
              />
              <div className="mt-5">
                <Typography.Text strong>当前持有成员</Typography.Text>
                <Typography.Paragraph type="secondary" className="!mb-2 text-xs">
                  删除角色前，需要先移除下列成员。
                </Typography.Paragraph>
                <Table
                  size="small"
                  rowKey={(row) => `${row.binding}-${row.kind}-${row.name}`}
                  loading={bindingsQuery.isLoading}
                  dataSource={selectedSubjects}
                  pagination={false}
                  locale={{ emptyText: '还没有绑定主体' }}
                  columns={[
                    { title: '类型', dataIndex: 'kind', width: 150 },
                    { title: '主体', dataIndex: 'name' },
                    { title: '绑定对象', dataIndex: 'binding' },
                    { title: '命名空间', dataIndex: 'namespace', render: (value: string) => value || '集群级' },
                  ]}
                />
              </div>
            </>
          ) : (
            <PanelBody className="p-8">
              <EmptyState text="请选择角色" />
            </PanelBody>
          )}
        </Panel>
      </div>

      <Modal
        open={createOpen}
        title="新建角色"
        okText="创建角色"
        cancelText="取消"
        confirmLoading={createMutation.isPending}
        destroyOnHidden
        onCancel={() => setCreateOpen(false)}
        onOk={() => createForm.submit()}
      >
        <Form form={createForm} layout="vertical" initialValues={{ mode: 'empty' }} onFinish={(values) => createMutation.mutate(values)}>
          <Form.Item
            name="name"
            label="角色名称"
            rules={[
              { required: true, message: '请输入角色名称' },
              { pattern: /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/, message: '请使用小写字母、数字或中划线' },
            ]}
          >
            <Input maxLength={63} placeholder="例如 platform-operator" />
          </Form.Item>
          <Form.Item name="mode" label="初始权限">
            <Segmented
              options={[
                { label: '空权限', value: 'empty' },
                { label: `继承 ${currentIdentity}-admin`, value: 'inherit' },
              ]}
            />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  )
}
