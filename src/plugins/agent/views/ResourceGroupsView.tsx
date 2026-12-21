import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, AutoComplete, Button, Form, Input, Modal, Select, Table, Tag, Tooltip, Typography, message } from 'antd'
import { Plus, RefreshCw, Search } from 'lucide-react'
import { useState } from 'react'
import type { ResourceGroup } from '@/types/agent'
import type { AgentApi } from '@/api/agent'
import { agentGroupsQueryKey, agentListsAllNamespaces, listGroupsForScope, type AgentScope } from '../scope'
import { userFacingError } from '../../shared'
import type { Tone } from '@/shell/components/feedback.tsx'
import { ErrorState, StatusBadge, toneTagColor } from '@/shell/components/feedback.tsx'
import { Panel, PanelToolbar } from '@/shell/components/primitives.tsx'
import { formatDate } from '@/utils/format'
import { groupCreateDenied, memberReleaseDenied } from '@/domain/agent-access'
import { canDeclareMember, groupPhaseLabel, groupReadyExplanation, groupSubtitle } from '@/domain/agent-group'
import { sessionModeLabel } from '@/domain/agent-session'
import {
  canRelease,
  DECLARE_MEMBER_HINT,
  DECLARE_MEMBER_RESOURCE,
  DECLARE_MEMBER_SUBRESOURCE,
  filterMemberRows,
  MEMBER_API_VERSIONS,
  MEMBER_API_VERSION_BY_KIND,
  MEMBER_KINDS,
  MEMBER_OBJECT_EXPLANATION,
  memberCandidateByKey,
  memberCandidateMatches,
  memberCandidateOptions,
  memberFromForm,
  memberDeclarationDenied,
  releaseMessage,
  validateMemberName,
} from '@/domain/agent-member'
import { useAgentAccess } from '../use-access'

const groupPhaseTone: Record<string, Tone> = { Ready: 'success', Pending: 'warning', Degraded: 'danger' }
const environmentLabel: Record<string, string> = { prod: '生产', staging: '预发', dev: '开发' }

/**
 * The member list one expanded row carries.
 *
 * It is fetched when the row opens, because most readers only ever need one
 * group's membership and the answer walks the group's whole namespace. The two
 * halves stay two lists: a declared row was brought in by a person, a derived
 * row appeared because of its owner. The console says 手动添加 and 自动纳入 for
 * the two classes, and the overview uses the same words so the counts above and
 * the rows below answer to each other.
 */
export function MemberList({
  api,
  group,
  cluster,
  onChanged,
  showHint = true,
}: {
  api: AgentApi
  group: ResourceGroup
  /** The workspace cluster; `<namespace>/<name>` alone is ambiguous once grain and cluster share a namespace. */
  cluster?: string
  onChanged?: () => void
  showHint?: boolean
}) {
  const namespace = group.metadata.namespace || ''
  const groupCluster = cluster || group.spec.cluster || ''
  const queryClient = useQueryClient()
  const [declareOpen, setDeclareOpen] = useState(false)
  const [declaring, setDeclaring] = useState(false)
  const [form, setForm] = useState<{ apiVersion: string; kind: string; name: string }>({
    apiVersion: MEMBER_API_VERSIONS[0],
    kind: MEMBER_KINDS[0],
    name: '',
  })
  const [formError, setFormError] = useState('')
  const [memberQuery, setMemberQuery] = useState('')
  const members = useQuery({
    queryKey: ['agent', 'members', groupCluster, namespace, group.metadata.name],
    queryFn: () => api.listMembers(namespace, group.metadata.name, groupCluster),
  })
  const readiness = canDeclareMember(group)
  const candidatesQuery = useQuery({
    queryKey: ['agent', 'member-candidates', groupCluster, namespace, group.metadata.name],
    queryFn: () => api.listMemberCandidates(namespace, group.metadata.name, groupCluster),
    enabled: declareOpen && readiness.allowed,
  })
  const permission = useAgentAccess({
    cluster: groupCluster,
    namespace,
    verb: 'create',
    resource: DECLARE_MEMBER_RESOURCE,
    subresource: DECLARE_MEMBER_SUBRESOURCE,
    // A group without its UID cannot be declared into at all; asking the
    // authorization gate then would only add a request that cannot help.
    enabled: readiness.allowed && Boolean(groupCluster && namespace),
  })
  const releasePermission = useAgentAccess({
    cluster: groupCluster,
    namespace,
    verb: 'delete',
    resource: DECLARE_MEMBER_RESOURCE,
    subresource: DECLARE_MEMBER_SUBRESOURCE,
    enabled: readiness.allowed && Boolean(groupCluster && namespace),
  })
  const permissionDenied = permission.data === false
  const checkingPermission = readiness.allowed && permission.isLoading
  const blocked = !readiness.allowed || checkingPermission || permissionDenied
  const unavailableReason = !readiness.allowed ? readiness.reason : permissionDenied ? memberDeclarationDenied(namespace) : ''
  const releaseDenied = releasePermission.data === false
  const releaseBlocked = !readiness.allowed || releasePermission.isLoading || releaseDenied
  const releaseBlockedReason = !readiness.allowed
    ? readiness.reason
    : releaseDenied
      ? memberReleaseDenied(namespace)
      : releasePermission.isLoading
        ? '正在检查释放权限'
        : ''
  const hasDeclared = Boolean(members.data?.declared?.length)
  const candidateItems = candidatesQuery.data?.candidates ?? []
  const candidateOptions = memberCandidateOptions(candidateItems)
  const candidateKinds = Array.from(new Set<string>([...MEMBER_KINDS, ...candidateItems.map((candidate) => candidate.kind)]))
  const candidateApiVersions = Array.from(
    new Set<string>([...MEMBER_API_VERSIONS, ...candidateItems.map((candidate) => candidate.apiVersion)]),
  )
  const candidateHint = candidatesQuery.isLoading
    ? '正在查找命名空间中的可选对象…'
    : candidatesQuery.isError
      ? `候选对象读取失败（${userFacingError(candidatesQuery.error)}），仍可手动填写资源类型与名称。`
      : candidateItems.length > 0
        ? `可搜索或选择 ${candidateItems.length} 个已有对象（不含随上级自动纳入的下级对象）；选择后自动填入资源类型与 API 版本，也可直接输入名称。`
        : '没有找到可选的已有对象（Pod 等下级对象通常随上级自动纳入）；可直接填写资源类型与名称。'

  const reload = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['agent', 'members', groupCluster, namespace, group.metadata.name] }),
      queryClient.invalidateQueries({ queryKey: ['agent', 'member-candidates', groupCluster, namespace, group.metadata.name] }),
      // The controller writes the group's phase, conditions and member counts
      // from the membership change; the row and detail page read those queries,
      // so refreshing only the member list would leave both showing old state.
      queryClient.invalidateQueries({ queryKey: ['agent', 'group', groupCluster, namespace, group.metadata.name] }),
      queryClient.invalidateQueries({ queryKey: ['agent', 'groups'] }),
    ])

  const chooseObject = (value: string) => {
    const candidate = memberCandidateByKey(candidateItems, value)
    if (candidate) {
      setForm({ apiVersion: candidate.apiVersion, kind: candidate.kind, name: candidate.name })
    } else {
      setForm((current) => ({ ...current, name: value }))
    }
    setFormError('')
  }

  const changeKind = (value: string) => {
    const fallbackVersion = MEMBER_API_VERSION_BY_KIND[value] || candidateItems.find((candidate) => candidate.kind === value)?.apiVersion
    setForm((current) => ({
      ...current,
      kind: value,
      apiVersion: fallbackVersion || current.apiVersion,
    }))
  }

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
      await api.declareMember(namespace, group.metadata.name, member, groupCluster)
      void message.success(`已添加成员 ${member.kind}/${member.name}，控制器观测后状态会更新`)
      setDeclareOpen(false)
      setForm({ apiVersion: MEMBER_API_VERSIONS[0], kind: MEMBER_KINDS[0], name: '' })
      setFormError('')
      await reload()
      onChanged?.()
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
      await api.releaseMember(namespace, group.metadata.name, kind, name, apiVersion, groupCluster)
      void message.success(`已移除成员 ${kind}/${name}，控制器观测后状态会更新`)
      await reload()
      onChanged?.()
    } catch (error) {
      void message.error(userFacingError(error))
    }
  }

  if (members.isError) {
    return <ErrorState title="成员清单读取失败" description={userFacingError(members.error)} />
  }

  const rows = [...(members.data?.declared || []), ...(members.data?.derived || [])]
  const visibleRows = filterMemberRows(rows, memberQuery)

  return (
    <div className="py-2" data-test="member-list">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        {showHint ? <Typography.Text type="secondary">{DECLARE_MEMBER_HINT}</Typography.Text> : <span />}
        <div className="flex items-center gap-2">
          {rows.length > 0 ? (
            <Input
              allowClear
              size="small"
              prefix={<Search size={13} />}
              placeholder="搜索成员名称或类型"
              value={memberQuery}
              onChange={(event) => setMemberQuery(event.target.value)}
              className="w-52"
              data-test="member-search"
            />
          ) : null}
          {checkingPermission ? <Typography.Text type="secondary">正在检查添加权限…</Typography.Text> : null}
          <Button
            size="small"
            icon={<Plus size={13} />}
            disabled={blocked}
            title={unavailableReason || (checkingPermission ? '正在检查添加权限' : undefined)}
            onClick={() => {
              setFormError('')
              setDeclareOpen(true)
            }}
          >
            添加成员
          </Button>
        </div>
      </div>
      {unavailableReason ? (
        <Alert
          className="mb-3"
          type={readiness.allowed ? 'warning' : 'info'}
          showIcon
          title={readiness.allowed ? '没有添加成员的权限' : '暂时无法添加成员'}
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
          title="无法确认添加成员权限"
          description="权限检查暂时失败；仍可尝试添加，服务端会再次校验。"
          action={
            <Button size="small" loading={permission.isFetching} onClick={() => void permission.refetch()}>
              重新检查
            </Button>
          }
        />
      ) : null}
      {releaseDenied && hasDeclared ? (
        <Alert
          className="mb-3"
          type="warning"
          showIcon
          title="没有移除成员的权限"
          description={memberReleaseDenied(namespace)}
          action={
            <Button size="small" loading={releasePermission.isFetching} onClick={() => void releasePermission.refetch()}>
              重新检查
            </Button>
          }
        />
      ) : null}
      {members.isLoading ? (
        <Typography.Text type="secondary">正在读取成员清单…</Typography.Text>
      ) : rows.length === 0 ? (
        <Typography.Text type="secondary">
          该组还没有成员。用「添加成员」把一个已有对象放进组里；它的下级对象会自动跟着进来。
        </Typography.Text>
      ) : (
        <Table
          rowKey={(row) => `${row.kind}/${row.name}`}
          dataSource={visibleRows}
          pagination={false}
          size="small"
          locale={memberQuery.trim() ? { emptyText: `没有匹配「${memberQuery.trim()}」的成员` } : undefined}
          columns={[
            {
              title: '来源',
              key: 'class',
              width: 110,
              render: (_, row) => (
                <Tag color={row.class === 'declared' ? toneTagColor('info') : undefined}>
                  {row.class === 'declared' ? '手动添加' : '自动纳入'}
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
                  <span className="text-ink-weak">手动加入：给它打上了本组标签</span>
                ) : (
                  <span className="text-ink-weak">
                    它是 <Typography.Text code>{row.derivedFrom || '上级对象'}</Typography.Text> 的下级，随上级自动进入本组，无需手动添加
                  </span>
                ),
            },
            {
              title: '操作',
              key: 'actions',
              width: 96,
              render: (_, row) =>
                canRelease(row.class) ? (
                  <Tooltip title={releaseBlockedReason || undefined}>
                    <Button
                      type="link"
                      size="small"
                      danger
                      disabled={releaseBlocked}
                      onClick={() =>
                        Modal.confirm({
                          title: '移除成员',
                          content: releaseMessage(row.kind, row.name),
                          okText: '确认移除',
                          okButtonProps: { danger: true },
                          onOk: () => release(row.kind, row.name, row.apiVersion),
                        })
                      }
                    >
                      移除
                    </Button>
                  </Tooltip>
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
        title="添加成员"
        okText="添加成员"
        cancelText="取消"
        confirmLoading={declaring}
        onCancel={() => setDeclareOpen(false)}
        onOk={() => void declare()}
      >
        <Alert className="mb-3" type="info" showIcon title={DECLARE_MEMBER_HINT} description={MEMBER_OBJECT_EXPLANATION} />
        <Form layout="vertical">
          <Form.Item
            label="对象"
            required
            validateStatus={formError ? 'error' : undefined}
            help={formError || undefined}
            extra={
              <Typography.Text data-test="member-candidate-hint" type={candidatesQuery.isError ? 'warning' : 'secondary'}>
                {candidateHint}
              </Typography.Text>
            }
          >
            <AutoComplete
              value={form.name}
              options={candidateOptions}
              onChange={chooseObject}
              showSearch={{
                filterOption: (input, option) => {
                  const candidate = memberCandidateByKey(candidateItems, String(option?.value || ''))
                  return candidate ? memberCandidateMatches(candidate, input) : true
                },
              }}
            >
              <Input data-test="declare-member-name" maxLength={253} placeholder="输入名称或类型筛选，或选择已有对象" />
            </AutoComplete>
          </Form.Item>
          <Form.Item label="资源类型" required extra="选择已有对象后自动匹配；也可以手动选择类型，再输入对象名称。">
            <Select
              value={form.kind}
              options={candidateKinds.map((value) => ({ label: value, value }))}
              onChange={changeKind}
              data-test="declare-member-kind"
            />
          </Form.Item>
          <Form.Item label="API 版本" required extra="选择资源类型或已有对象后会自动匹配；一般不需要手动修改。">
            <Select
              value={form.apiVersion}
              options={candidateApiVersions.map((value) => ({ label: value, value }))}
              onChange={(value) => setForm((current) => ({ ...current, apiVersion: value }))}
              data-test="declare-member-api-version"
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

/** 资源组：一个空间内被划定为 AI 会话可用范围的对象集合。 */
export function ResourceGroupsView({
  api,
  scope,
  restricted = false,
  onOpenDetail,
  createOpen,
  onCreateOpenChange,
}: {
  api: AgentApi
  scope: AgentScope
  /** A namespace-grain workspace fixes the cluster and the readonly default mode. */
  restricted?: boolean
  onOpenDetail: (group: ResourceGroup) => void
  createOpen: boolean
  onCreateOpenChange: (open: boolean) => void
}) {
  const queryClient = useQueryClient()
  // The controller advances a group's phase, conditions and counts on its own
  // pass after a membership change; poll briefly after one so the row settles
  // without an operator reload, then stop (an old empty group must not poll
  // forever).
  const [watchUntil, setWatchUntil] = useState(0)
  const [form] = Form.useForm<GroupForm>()
  const selectedCluster = Form.useWatch('cluster', form) || scope.cluster
  const listingAll = agentListsAllNamespaces(scope)

  const groups = useQuery({
    queryKey: agentGroupsQueryKey(scope),
    queryFn: () => listGroupsForScope(api, scope),
    refetchInterval: () => (Date.now() < watchUntil ? 3000 : false),
  })
  const createPermission = useAgentAccess({
    cluster: restricted ? scope.cluster : selectedCluster,
    namespace: scope.namespace,
    verb: 'create',
    resource: 'resourcegroups',
    enabled: createOpen,
  })
  const createDenied = createPermission.data === false

  const refresh = () => {
    void groups.refetch()
    // An expanded row's member list is its own query; refreshing the table
    // refreshes what the table currently shows.
    void queryClient.invalidateQueries({ queryKey: ['agent', 'members'] })
  }

  const submit = async () => {
    if (!scope.namespace) {
      void message.error('请先选择一个空间，资源组创建在空间内')
      return
    }
    if (createDenied) {
      void message.error(groupCreateDenied(scope.namespace))
      return
    }
    try {
      const values = await form.validateFields()
      await api.createResourceGroup({
        namespace: scope.namespace,
        name: values.name,
        displayName: values.displayName,
        description: values.description,
        cluster: restricted ? scope.cluster : values.cluster || scope.cluster,
        defaultMode: restricted ? 'readonly' : values.defaultMode,
      })
      void message.success(`资源组 ${values.name} 已创建`)
      onCreateOpenChange(false)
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
            <Typography.Text type="secondary">
              {listingAll
                ? '当前显示当前范围全部空间的资源组；新建资源组前请先在页面顶部选择一个空间。点击资源组名称，进入它的组成员、会话和 AI 接入配置。'
                : '资源组圈定 AI 能读取的对象范围。点击资源组名称，进入它的组成员、会话和 AI 接入配置。'}
            </Typography.Text>
          }
          end={
            <>
              <Button icon={<RefreshCw size={14} />} onClick={refresh} loading={groups.isFetching}>
                刷新
              </Button>
              <Button
                type="primary"
                icon={<Plus size={14} />}
                data-test="create-resource-group"
                disabled={!scope.namespace}
                title={!scope.namespace ? '请先选择一个空间' : undefined}
                onClick={() => onCreateOpenChange(true)}
              >
                新建资源组
              </Button>
            </>
          }
        />
        <Table<ResourceGroup>
          rowKey={(group) => group.metadata.uid || `${group.metadata.namespace || ''}/${group.metadata.name}`}
          loading={groups.isLoading}
          dataSource={groups.data?.items}
          pagination={false}
          size="small"
          locale={{ emptyText: '暂无资源组' }}
          expandable={{
            // The member list is the group's own fact, so the expand icon opens
            // it beside the row for a quick look. The group's name opens the
            // group's page, where members, sessions and AI onboarding sit
            // together.
            expandedRowRender: (record) => (
              <MemberList
                api={api}
                group={record}
                cluster={record.spec.cluster || scope.cluster}
                onChanged={() => setWatchUntil(Date.now() + 35_000)}
              />
            ),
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
                    onClick={() => onOpenDetail(record)}
                  >
                    {record.metadata.name}
                  </Button>
                  {groupSubtitle(record) ? <div className="text-xs text-ink-weak">{groupSubtitle(record)}</div> : null}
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
              title: '状态',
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
                    <StatusBadge tone={groupPhaseTone[phase]}>{groupPhaseLabel(phase)}</StatusBadge>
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
                <span className="whitespace-nowrap">
                  手动 {record.status?.members?.declared ?? 0}
                  <span className="text-ink-weak"> · 自动 {record.status?.members?.derived ?? 0}</span>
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
        onCancel={() => onCreateOpenChange(false)}
        okText="创建"
        cancelText="取消"
        okButtonProps={{ disabled: createDenied }}
        destroyOnHidden
        data-test="create-resource-group-modal"
      >
        <Alert
          type="info"
          showIcon
          className="mb-3"
          title="资源组把要交给 AI 使用的对象圈在一起"
          description={
            restricted
              ? `例如把供应商门户的 Deployment、ConfigMap 放进同一个组。创建后还需要在组里添加成员，组才会就绪、只读会话才能读取它们。资源组将创建于受限工作空间 ${scope.cluster} / ${scope.namespace}。`
              : `例如把商城前端的 Deployment、ConfigMap 放进同一个组。创建后还需要在组里添加成员，组才会就绪、AI 会话才能读取它们。资源组将创建于 ${scope.cluster} / ${scope.namespace}。`
          }
        />
        {createDenied ? (
          <Alert
            className="mb-3"
            type="warning"
            showIcon
            title="没有创建资源组的权限"
            description={groupCreateDenied(scope.namespace)}
            action={
              <Button size="small" loading={createPermission.isFetching} onClick={() => void createPermission.refetch()}>
                重新检查
              </Button>
            }
          />
        ) : null}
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
          {restricted ? (
            <>
              <Form.Item label="集群" extra="受限工作空间固定在当前受限集群，不能切换。">
                <Typography.Text code data-test="group-cluster-fixed">
                  {scope.cluster}
                </Typography.Text>
              </Form.Item>
              <Form.Item label="默认会话模式" extra="受限工作空间只支持只读会话，不提供沙箱模式。">
                <Typography.Text data-test="group-default-mode-fixed">{`${sessionModeLabel('readonly', true)}（readonly）`}</Typography.Text>
              </Form.Item>
            </>
          ) : (
            <>
              <Form.Item name="cluster" label="集群" rules={[{ required: true }]}>
                <Select options={scope.clusters} placeholder="选择集群" popupMatchSelectWidth={false} />
              </Form.Item>
              <Form.Item name="defaultMode" label="默认会话模式">
                <Select
                  options={[
                    { value: 'readonly', label: `${sessionModeLabel('readonly')}（readonly）` },
                    { value: 'sandbox', label: '沙箱（sandbox）' },
                  ]}
                />
              </Form.Item>
            </>
          )}
        </Form>
      </Modal>
    </div>
  )
}
