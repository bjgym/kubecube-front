import { msg, useMessage } from '@/shell/i18n/messages'
import { allBindings } from '@/domain/governance'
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
import { useCompactLayout } from '@/shell/use-media-query'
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
  {
    value: 'platform',
    get label() {
      return msg('平台角色')
    },
  },
  {
    value: 'tenant',
    get label() {
      return msg('租户角色')
    },
  },
  {
    value: 'project',
    get label() {
      return msg('项目角色')
    },
  },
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
  const msg = useMessage()

  const compact = useCompactLayout(640)
  const stacked = useCompactLayout(960)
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
  const control = scope.clusters.find((cluster) => !cluster.isMemberCluster)?.clusterName || ''
  const bindingsQuery = useQuery({
    queryKey: ['role-bindings', control],
    queryFn: () =>
      allBindings((pageNum) =>
        resourceApi.list(roleBindingDefinition, { cluster: control }, { pageNum, pageSize: 1000 }, { silent: true }),
      ),
    enabled: Boolean(control),
  })
  const verified = !!control && bindingsQuery.isSuccess && !bindingsQuery.isFetching
  const [nextStep, setNextStep] = useState<{ go: () => void; saveOnly?: boolean }>()
  const adminQuery = useQuery({
    queryKey: ['role-detail', currentIdentity + '-admin'],
    queryFn: () => userApi.roleItems(currentIdentity + '-admin'),
    enabled: createOpen,
  })
  const template = adminQuery.data ? parseDetail(adminQuery.data).items : undefined
  const copyAdmin = Form.useWatch('mode', createForm) === 'inherit'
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
      void message.success(msg('角色权限已保存'))
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['roles', payload.identity] }),
        queryClient.invalidateQueries({ queryKey: ['role-detail', payload.roleName] }),
      ])
      setDraft((current) => (current.role === payload.roleName ? { role: '', items: {} } : current))
    },
  })

  const review = (go: () => void) => {
    if (hasDraft) setNextStep({ go })
    else go()
  }
  const changes = Object.entries(draftItems).flatMap(([key, permissions]) => {
    const before = detail?.items[key]
    return (['read', 'write'] as const)
      .filter((k) => (before === k || before === 'all') !== permissions[k])
      .map((k) => (permissions[k] ? msg('增加') + ' ' : msg('撤销') + ' ') + key + ' ' + (k === 'read' ? msg('读') : msg('写')))
  })
  const createMutation = useMutation({
    mutationFn: async (values: { name: string; mode: 'empty' | 'inherit' }) => {
      const items = values.mode === 'inherit' ? template : {}
      if (!items) throw new Error(msg('尚未读取管理员权限'))
      await userApi.saveRoleItems(values.name, { scope: currentIdentity, items })
    },
    onSuccess: async (_result, values) => {
      void message.success(msg('角色创建成功'))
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
      void message.success(msg('角色已删除'))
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
  const permissionToggle = (row: PermissionRow, key: 'read' | 'write') => {
    const label = key === 'read' ? msg('读取') : msg('写入')
    return (
      <Checkbox
        aria-label={row.name + ' ' + label}
        checked={row[key]}
        disabled={!row.levels.includes(currentIdentity)}
        onChange={(event) => {
          const checked = event.target.checked
          const next = key === 'read' ? { read: checked, write: checked && row.write } : { read: checked || row.read, write: checked }
          setDraft({ role: effectiveSelected, items: { ...draftItems, [row.name]: next } })
        }}
      >
        {compact ? label : null}
      </Checkbox>
    )
  }
  const resources = (row: PermissionRow) => row.resources.replaceAll(';', '; ')
  const columns: TableColumnsType<PermissionRow> = compact
    ? [
        {
          title: msg('权限项'),
          key: 'name',
          render: (_, row) => (
            <div className="grid grid-cols-1 gap-1">
              <strong>{row.name}</strong>
              <span className="text-xs text-ink-weak">{resources(row)}</span>
              <div className="flex flex-wrap gap-4">
                {permissionToggle(row, 'read')}
                {permissionToggle(row, 'write')}
              </div>
            </div>
          ),
        },
      ]
    : [
        { title: msg('权限项'), dataIndex: 'name', key: 'name', width: 210 },
        { title: msg('资源'), key: 'resources', render: (_, row) => resources(row) },
        { title: msg('读取'), key: 'read', width: 72, align: 'center', render: (_, row) => permissionToggle(row, 'read') },
        { title: msg('写入'), key: 'write', width: 72, align: 'center', render: (_, row) => permissionToggle(row, 'write') },
      ]

  return (
    <div>
      <PageHeader
        breadcrumbs={[msg('平台治理'), msg('组织管理')]}
        title={msg('角色管理')}
        description={msg('按平台、租户和项目层级维护角色与权限。')}
        actions={
          <Button
            type="primary"
            icon={<Plus size={14} />}
            onClick={() =>
              review(() => {
                setDraft({ role: '', items: {} })
                setCreateOpen(true)
              })
            }
          >
            {msg('新建角色')}
          </Button>
        }
      />
      {ctx.auth.identities.platformAdmin ? null : (
        <Alert className="mb-3" type="info" showIcon message={msg('角色权限仍受服务端授权范围约束。')} />
      )}
      {rolesQuery.isError || catalogueQuery.isError || detailQuery.isError ? (
        <Alert
          className="mb-3"
          type="error"
          showIcon
          message={userFacingError(rolesQuery.error || catalogueQuery.error || detailQuery.error)}
          action={
            <Button onClick={() => void Promise.all([rolesQuery.refetch(), catalogueQuery.refetch(), detailQuery.refetch()])}>
              {msg('重试')}
            </Button>
          }
        />
      ) : null}
      {!verified && (
        <Alert
          type="warning"
          showIcon
          message={msg('角色绑定尚未完整核实，不能删除角色')}
          action={
            <Button onClick={() => void bindingsQuery.refetch()} disabled={!control}>
              {msg('重试')}
            </Button>
          }
        />
      )}
      <Segmented
        className="!mb-3"
        classNames={{ label: compact ? '!px-1' : undefined }}
        block={compact}
        value={currentIdentity}
        options={identities}
        onChange={(value) =>
          review(() => {
            setSelected('')
            setDraft({ role: '', items: {} })
            void ctx.router.navigate(`/platform/role/${String(value)}${ctx.router.search}`)
          })
        }
      />
      <div className={`grid items-start gap-4 [overflow-wrap:anywhere] ${stacked ? 'grid-cols-1' : 'grid-cols-[280px_minmax(0,1fr)]'}`}>
        <Panel>
          <PanelToolbar
            className="flex-nowrap gap-2 [&>div:first-child]:flex-1"
            start={
              <Input.Search
                allowClear
                placeholder={msg('搜索角色')}
                value={keyword}
                onChange={(event) => review(() => setKeyword(event.target.value))}
              />
            }
            end={
              <Button
                aria-label={msg('刷新角色')}
                icon={<RefreshCw size={14} />}
                loading={rolesQuery.isFetching}
                onClick={() => void rolesQuery.refetch()}
              />
            }
          />
          <div className={`overflow-auto p-2 ${stacked ? 'max-h-56' : 'max-h-[620px]'}`}>
            {visibleRoles.length ? (
              visibleRoles.map((role) => {
                const active = roleName(role) === effectiveSelected
                const display = String(record(role.spec).displayName || roleName(role))
                return (
                  <button
                    key={roleName(role)}
                    type="button"
                    aria-pressed={active}
                    className={`flex w-full cursor-pointer items-center justify-between gap-3 rounded-md border-0 px-3 py-3 text-left text-ink ${
                      active ? 'bg-brand-soft' : 'bg-transparent hover:bg-hover'
                    }`}
                    onClick={() =>
                      !active &&
                      review(() => {
                        setSelected(roleName(role))
                        setDraft({ role: '', items: {} })
                      })
                    }
                  >
                    <span className="min-w-0 [overflow-wrap:anywhere]">
                      <strong className="block">{display}</strong>
                      {display !== roleName(role) && <Typography.Text type="secondary">{roleName(role)}</Typography.Text>}
                    </span>
                    {roleBuiltIn(role, undefined) ? <Tag>{msg('内置')}</Tag> : <Tag color={toneTagColor('info')}>{msg('自定义')}</Tag>}
                  </button>
                )
              })
            ) : (
              <EmptyState text={msg('暂无角色')} />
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
                    <Space size={6} wrap>
                      <Typography.Text type="secondary">
                        {roleBuiltIn(selectedRole, detail)
                          ? msg('内置角色只读')
                          : verified
                            ? subjectSummary(selectedSubjects)
                            : msg('绑定情况待核实')}
                      </Typography.Text>
                      {hasDraft ? <Tag color={toneTagColor('warning')}>{msg('未保存')}</Tag> : null}
                    </Space>
                  </div>
                }
                end={
                  <Space wrap>
                    {!roleBuiltIn(selectedRole, detail) ? (
                      <Button
                        danger
                        icon={<Trash2 size={14} />}
                        disabled={!detail || !verified || hasDraft || selectedSubjects.length > 0}
                        loading={deleteMutation.isPending}
                        onClick={() => {
                          Modal.confirm({
                            title: msg('删除角色'),
                            content: msg('确定删除角色“{{0}}”吗？', roleName(selectedRole)),
                            okText: msg('确认删除'),
                            okButtonProps: { danger: true },
                            cancelText: msg('取消'),
                            onOk: async () => {
                              const fresh = await bindingsQuery.refetch()
                              if (!fresh.isSuccess || subjectsOfRole(fresh.data.items, roleName(selectedRole)).length)
                                throw new Error(msg('无法确认没有绑定，请重新核查'))
                              await deleteMutation.mutateAsync(roleName(selectedRole))
                            },
                          })
                        }}
                      >
                        {msg('删除')}
                      </Button>
                    ) : null}
                    <Button
                      type="primary"
                      disabled={!detail || roleBuiltIn(selectedRole, detail) || !hasDraft}
                      loading={saveMutation.isPending}
                      onClick={() => setNextStep({ go: () => {}, saveOnly: true })}
                    >
                      {msg('保存权限')}
                    </Button>
                  </Space>
                }
              />
              <Table
                rowKey="name"
                loading={detailQuery.isLoading || catalogueQuery.isLoading}
                dataSource={rows}
                tableLayout="fixed"
                columns={columns}
                pagination={false}
                locale={{ emptyText: msg('权限目录为空') }}
              />
              <PanelBody>
                <Typography.Text strong>{msg('当前持有成员')}</Typography.Text>
                <Typography.Paragraph type="secondary" className="!mb-2 text-xs">
                  {msg('删除角色前，需要先移除下列成员。')}
                </Typography.Paragraph>
                <Table
                  size="small"
                  rowKey={(row) => `${row.binding}-${row.kind}-${row.name}`}
                  loading={bindingsQuery.isLoading}
                  dataSource={selectedSubjects}
                  tableLayout="fixed"
                  pagination={false}
                  locale={{ emptyText: msg('还没有绑定主体') }}
                  columns={
                    compact
                      ? [
                          {
                            title: msg('主体'),
                            key: 'name',
                            render: (_, subject) => (
                              <div className="grid grid-cols-1 gap-1">
                                <strong>
                                  {subject.kind} · {subject.name}
                                </strong>
                                <span>
                                  {msg('绑定对象 ·')} {subject.binding}
                                </span>
                                <span>
                                  {msg('命名空间 ·')} {subject.namespace || msg('集群级')}
                                </span>
                              </div>
                            ),
                          },
                        ]
                      : [
                          { title: msg('类型'), dataIndex: 'kind', width: 150 },
                          { title: msg('主体'), dataIndex: 'name' },
                          { title: msg('绑定对象'), dataIndex: 'binding' },
                          { title: msg('命名空间'), dataIndex: 'namespace', render: (value: string) => value || msg('集群级') },
                        ]
                  }
                />
              </PanelBody>
            </>
          ) : (
            <PanelBody className="p-8">
              <EmptyState text={msg('请选择角色')} />
            </PanelBody>
          )}
        </Panel>
      </div>

      <Modal
        title={msg('核对权限变更 ·') + ' ' + effectiveSelected}
        open={!!nextStep}
        confirmLoading={saveMutation.isPending}
        okText={nextStep?.saveOnly ? msg('保存权限') : msg('保存并切换')}
        cancelText={msg('继续编辑')}
        onCancel={() => {
          if (!saveMutation.isPending) setNextStep(undefined)
        }}
        okButtonProps={{ disabled: !detail || !verified || catalogueQuery.isError || roleBuiltIn(selectedRole, detail) }}
        onOk={() => {
          if (detail && nextStep)
            saveMutation.mutate(
              { roleName: effectiveSelected, identity: currentIdentity, detail, draft: draftItems },
              {
                onSuccess: () => {
                  nextStep.go()
                  setNextStep(undefined)
                },
              },
            )
        }}
      >
        <p>{changes.join(msg('、')) || msg('权限无变化')}</p>
        <p>
          {msg('受影响主体 ·')} {verified ? subjectSummary(selectedSubjects) : msg('绑定情况待核实')}
        </p>
        {!nextStep?.saveOnly && (
          <Button
            danger
            disabled={saveMutation.isPending}
            onClick={() => {
              setDraft({ role: '', items: {} })
              nextStep?.go()
              setNextStep(undefined)
            }}
          >
            {msg('丢弃并切换')}
          </Button>
        )}
      </Modal>
      <Modal
        okButtonProps={{ disabled: copyAdmin && (!template || adminQuery.isError || adminQuery.isFetching) }}
        open={createOpen}
        title={msg('新建角色')}
        okText={msg('创建角色')}
        cancelText={msg('取消')}
        confirmLoading={createMutation.isPending}
        destroyOnHidden
        onCancel={() => setCreateOpen(false)}
        onOk={() => createForm.submit()}
      >
        <Form form={createForm} layout="vertical" initialValues={{ mode: 'empty' }} onFinish={(values) => createMutation.mutate(values)}>
          <Form.Item
            name="name"
            label={msg('角色名称')}
            rules={[
              { required: true, message: msg('请输入角色名称') },
              { pattern: /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/, message: msg('请使用小写字母、数字或中划线') },
            ]}
          >
            <Input maxLength={63} placeholder={msg('例如 platform-operator')} />
          </Form.Item>
          <Form.Item name="mode" label={msg('初始权限')}>
            <Segmented
              options={[
                { label: msg('空权限'), value: 'empty' },
                { label: msg('复制 {{0}}-admin 当前权限', currentIdentity), value: 'inherit' },
              ]}
            />
          </Form.Item>
          <details>
            <summary>
              {msg('管理员权限清单（{{0}} 项），复制后不会自动同步', template ? Object.keys(template).length : msg('待加载'))}
            </summary>
            {template ? (
              Object.entries(template).map(([k, v]) => (
                <div key={k}>
                  {k} · {v === 'all' ? msg('读写') : v === 'read' ? msg('读') : msg('写')}
                </div>
              ))
            ) : (
              <Button onClick={() => void adminQuery.refetch()}>{msg('重新读取')}</Button>
            )}
          </details>
        </Form>
      </Modal>
    </div>
  )
}
