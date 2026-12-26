import { useConsoleDraft, dismissDraft } from '@/domain/console-draft'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Form, Input, Modal, Select, Table, Tag, Tooltip, Typography, message } from 'antd'
import { ChevronRight, Plus, RefreshCw, Search } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { AgentMemberView, ResourceGroup } from '@/types/agent'
import type { AgentApi } from '@/api/agent'
import { namespaceApi } from '@/api/cluster'
import { agentGroupsQueryKey, agentListsAllNamespaces, listGroupsForScope, type AgentScope } from '../scope'
import { userFacingError } from '../../shared'
import { ErrorState, toneTagColor } from '@/shell/components/feedback.tsx'
import { Panel, PanelToolbar } from '@/shell/components/primitives.tsx'
import { useCompactLayout } from '@/shell/use-media-query'
import { cn } from '@/shell/components/cn'
import { formatDate } from '@/utils/format'
import { groupCreateDenied, memberReleaseDenied } from '@/domain/agent-access'
import { canDeclareMember, groupStatus, groupSubtitle } from '@/domain/agent-group'
import { sessionModeLabel } from '@/domain/agent-session'
import { cleanTemplatePolicy, templatePolicyIsEmpty, templatePolicyProblem } from '@/domain/agent-template-policy'
import {
  buildMemberTree,
  canRelease,
  DECLARE_MEMBER_HINT,
  DECLARE_MEMBER_RESOURCE,
  DECLARE_MEMBER_SUBRESOURCE,
  filterMemberRows,
  MEMBER_LIST_DISPLAY_HINT,
  MEMBER_API_VERSIONS,
  MEMBER_API_VERSION_BY_KIND,
  MEMBER_KINDS,
  MEMBER_OBJECT_EXPLANATION,
  memberCandidateByKey,
  memberCandidateMatches,
  memberCandidateOptions,
  memberDeclarationDenied,
  memberObjectLabel,
  memberRefsFromSelection,
  releaseMessage,
  type AgentMemberTreeRow,
} from '@/domain/agent-member'
import { useAgentAccess } from '../use-access'
import { TemplatePolicyFields } from './GroupTemplatePolicy'
import './resource-groups.css'

const environmentLabel: Record<string, string> = { prod: '生产', staging: '预发', dev: '开发' }

/**
 * The member list one expanded row carries.
 *
 * It is fetched when the row opens, because most readers only ever need one
 * group's membership and the answer walks the group's whole namespace. Declared
 * rows are the default roots: a declared row was brought in by a person, and
 * the derived rows it reached fold under it until someone expands it. The
 * console says 手动添加 and 自动纳入 for the two classes, and the overview uses
 * the same words so the counts above and the rows below answer to each other.
 */
export function MemberList({
  api,
  group,
  cluster,
  onChanged,
  showHint = true,
  className,
  restricted = false,
  onAccessResource,
}: {
  api: AgentApi
  group: ResourceGroup
  /** The workspace cluster; `<namespace>/<name>` alone is ambiguous once grain and cluster share a namespace. */
  cluster?: string
  onChanged?: () => void
  showHint?: boolean
  /** The expanded list adds its own frame; the detail page already has a panel. */
  className?: string
  /** A namespace-grain workspace runs no environment anchors; ordinary resources remain declarable. */
  restricted?: boolean
  /** Open the session wizard prefilled to one member for single-resource AI access. */
  onAccessResource?: (member: AgentMemberView) => void
}) {
  const namespace = group.metadata.namespace || ''
  const groupCluster = cluster || group.spec.cluster || ''
  const queryClient = useQueryClient()
  const defaultKind = restricted ? 'Deployment' : MEMBER_KINDS[0]
  const defaultApiVersion = MEMBER_API_VERSION_BY_KIND[defaultKind] || MEMBER_API_VERSIONS[0]
  const [declareOpen, setDeclareOpen] = useState(false)
  const [declaring, setDeclaring] = useState(false)
  const [form, setForm] = useState<{ apiVersion: string; kind: string; names: string[] }>({
    apiVersion: defaultApiVersion,
    kind: defaultKind,
    names: [],
  })
  const [formError, setFormError] = useState('')
  const [memberQuery, setMemberQuery] = useState('')
  const members = useQuery({
    queryKey: ['agent', 'members', groupCluster, namespace, group.metadata.name],
    queryFn: () => api.listMembers(namespace, group.metadata.name, groupCluster),
  })
  const readiness = canDeclareMember(group)
  const membershipAllowed = readiness.allowed
  const candidatesQuery = useQuery({
    queryKey: ['agent', 'member-candidates', groupCluster, namespace, group.metadata.name],
    queryFn: () => api.listMemberCandidates(namespace, group.metadata.name, groupCluster),
    enabled: declareOpen && membershipAllowed,
  })
  const permission = useAgentAccess({
    cluster: groupCluster,
    namespace,
    verb: 'create',
    resource: DECLARE_MEMBER_RESOURCE,
    subresource: DECLARE_MEMBER_SUBRESOURCE,
    // A group without its UID cannot be declared into at all; asking the
    // authorization gate then would only add a request that cannot help.
    enabled: membershipAllowed && Boolean(groupCluster && namespace),
  })
  const releasePermission = useAgentAccess({
    cluster: groupCluster,
    namespace,
    verb: 'delete',
    resource: DECLARE_MEMBER_RESOURCE,
    subresource: DECLARE_MEMBER_SUBRESOURCE,
    enabled: membershipAllowed && Boolean(groupCluster && namespace),
  })
  const permissionDenied = permission.data === false
  const checkingPermission = membershipAllowed && permission.isLoading
  const preparedMember = useConsoleDraft('resource_group_member_declare', { namespace, group: group.metadata.name, cluster: groupCluster })
  const blocked = !membershipAllowed || checkingPermission || permissionDenied
  const unavailableReason = !readiness.allowed ? readiness.reason : permissionDenied ? memberDeclarationDenied(namespace) : ''
  const unavailableTitle = readiness.allowed ? '没有添加成员的权限' : '暂时无法添加成员'
  const releaseDenied = releasePermission.data === false
  const releaseBlocked = !membershipAllowed || releasePermission.isLoading || releaseDenied
  const releaseBlockedReason = !readiness.allowed
    ? readiness.reason
    : releaseDenied
      ? memberReleaseDenied(namespace)
      : releasePermission.isLoading
        ? '正在检查释放权限'
        : ''
  const hasDeclared = Boolean(members.data?.declared?.length)
  const candidateItems = (candidatesQuery.data?.candidates ?? []).filter(
    (candidate) => !restricted || candidate.kind !== 'AgentEnvironment',
  )
  const candidateOptions = memberCandidateOptions(candidateItems)
  const candidateKinds = Array.from(new Set<string>([...MEMBER_KINDS, ...candidateItems.map((candidate) => candidate.kind)])).filter(
    (kind) => !restricted || kind !== 'AgentEnvironment',
  )
  const candidateApiVersions = Array.from(
    new Set<string>([...MEMBER_API_VERSIONS, ...candidateItems.map((candidate) => candidate.apiVersion)]),
  )
  const candidateHint = candidatesQuery.isLoading
    ? '正在查找命名空间中的可选对象…'
    : candidatesQuery.isError
      ? `候选对象读取失败（${userFacingError(candidatesQuery.error)}），仍可手动选择资源类型并填写对象名称。`
      : candidateItems.length > 0
        ? `可搜索或选择 ${candidateItems.length} 个尚未加入本组的对象（包括环境锚点、Kubernetes 资源与自定义资源）；支持一次添加多个，选择后自动匹配资源类型与 API 版本，也可直接输入对象名称。`
        : '没有找到可选的已有对象（下级对象通常随上级自动纳入）；仍可手动选择资源类型并填写对象名称。'

  const hintText = restricted ? `受限工作空间不运行环境锚点，可添加普通 Kubernetes 或自定义资源。${candidateHint}` : candidateHint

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

  const chooseObjects = (values: string[]) => {
    const names = [...new Set(values.map((value) => value.trim()).filter(Boolean))]
    const picked = names.map((value) => memberCandidateByKey(candidateItems, value)).find((candidate) => candidate !== undefined)
    setForm((current) => ({
      ...current,
      names,
      ...(picked ? { apiVersion: picked.apiVersion, kind: picked.kind } : {}),
    }))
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
    // Every selected tag is validated before any call is made: the API
    // rejects a malformed name with a generic 400 that gives the operator
    // nothing to correct.
    const { members, problems } = memberRefsFromSelection(form.names, candidateItems, form)
    if (problems.length) {
      setFormError(problems.join('；'))
      return
    }
    if (!members.length) {
      setFormError('请选择或输入至少一个对象名称')
      return
    }
    if (restricted && members.some((member) => member.kind === 'AgentEnvironment')) {
      setFormError('受限工作空间不运行环境锚点（AgentEnvironment），不能添加环境锚点；请添加普通 Kubernetes 资源或自定义资源')
      return
    }
    setDeclaring(true)
    try {
      const results = await Promise.allSettled(
        members.map((member) => api.declareMember(namespace, group.metadata.name, member, groupCluster)),
      )
      const added = members.filter((_, index) => results[index]?.status === 'fulfilled')
      const failed = members.flatMap((member, index) => {
        const result = results[index]
        return result?.status === 'rejected' ? [{ member, reason: userFacingError(result.reason) }] : []
      })
      if (failed.length === 0) {
        void message.success(
          added.length === 1
            ? `已添加成员 ${added[0].kind}/${added[0].name}，控制器观测后状态会更新`
            : `已添加 ${added.length} 个成员：${added.map((member) => `${member.kind}/${member.name}`).join('、')}，控制器观测后状态会更新`,
        )
        setDeclareOpen(false)
        setForm({ apiVersion: defaultApiVersion, kind: defaultKind, names: [] })
        setFormError('')
        await reload()
        onChanged?.()
        return
      }
      if (added.length > 0) {
        await reload()
        onChanged?.()
      }
      // Keep the failed tags selected so the operator can correct or retry
      // them without re-adding the anchors that already succeeded.
      const failedKeys = new Set(failed.map(({ member }) => `${member.kind}/${member.name}`))
      const failedTags = form.names.filter((value) => {
        const candidate = memberCandidateByKey(candidateItems, value)
        const kind = candidate?.kind ?? form.kind
        const name = candidate?.name ?? value.trim()
        return failedKeys.has(`${kind}/${name}`)
      })
      setForm((current) => ({ ...current, names: failedTags }))
      setFormError(failed.map(({ member, reason }) => `${member.kind}/${member.name}：${reason}`).join('；'))
      if (added.length > 0) {
        void message.warning(`已添加 ${added.length} 个成员，${failed.length} 个未添加，请修正后重试`)
      }
    } catch (error) {
      // Keep the dialog open so the selection can be corrected.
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

  const declared = members.data?.declared || []
  const derived = members.data?.derived || []
  const rows = [...declared, ...derived]
  // Any declared member can be a root, not only an environment anchor: the
  // derived rows fold under the manual member whose scope reached them.
  const visibleRows: AgentMemberTreeRow[] = memberQuery.trim() ? filterMemberRows(rows, memberQuery) : buildMemberTree(declared, derived)

  return (
    <div className={cn('member-list', className)} data-test="member-list">
      {preparedMember ? (
        <Alert
          type="info"
          title={'待添加 · ' + preparedMember.fields.kind + '/' + preparedMember.fields.name}
          action={
            <Button
              disabled={blocked || declareOpen}
              onClick={() => {
                const v = preparedMember.fields
                setForm({
                  names: v.name ? [v.name] : [],
                  kind: v.kind || defaultKind,
                  apiVersion: v.apiVersion || MEMBER_API_VERSION_BY_KIND[v.kind] || defaultApiVersion,
                })
                setDeclareOpen(true)
                dismissDraft(preparedMember)
              }}
            >
              核对添加成员草稿
            </Button>
          }
        />
      ) : null}
      <div className="member-list-toolbar mb-3 flex flex-wrap items-center justify-between gap-3">
        {showHint ? (
          <Typography.Text type="secondary" className="min-w-[min(16rem,100%)] flex-1 text-xs leading-5">
            {DECLARE_MEMBER_HINT} {MEMBER_LIST_DISPLAY_HINT}
          </Typography.Text>
        ) : (
          <span />
        )}
        <div className="flex max-w-full shrink-0 flex-wrap items-center justify-end gap-2">
          {rows.length > 0 ? (
            <Input
              allowClear
              size="small"
              prefix={<Search size={13} />}
              placeholder="搜索成员名称或类型"
              value={memberQuery}
              onChange={(event) => setMemberQuery(event.target.value)}
              className="!w-52 max-w-full shrink-0 sm:!w-56"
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
      <div className="member-list-alerts">
        {unavailableReason ? (
          <Alert
            className="mb-3"
            type={readiness.allowed ? 'warning' : 'info'}
            showIcon
            title={unavailableTitle}
            description={unavailableReason}
            action={
              membershipAllowed ? (
                <Button size="small" loading={permission.isFetching} onClick={() => void permission.refetch()}>
                  重新检查
                </Button>
              ) : undefined
            }
          />
        ) : null}
        {membershipAllowed && permission.isError ? (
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
      </div>
      {members.isLoading ? (
        <div className="member-list-state">
          <Typography.Text type="secondary">正在读取成员清单…</Typography.Text>
        </div>
      ) : rows.length === 0 ? (
        <div className="member-list-state">
          <Typography.Text type="secondary">
            该组还没有成员。用「添加成员」把一个已有的环境锚点、Kubernetes
            资源或自定义资源加入本组；它的下级对象会自动跟着进来。受限工作空间不运行环境锚点，但可以添加普通资源。
          </Typography.Text>
        </div>
      ) : (
        <Table
          className="member-table"
          rowKey={(row) => `${row.kind}/${row.name}`}
          dataSource={visibleRows}
          pagination={false}
          size="small"
          scroll={{ x: 760 }}
          expandable={{
            defaultExpandAllRows: false,
            expandRowByClick: false,
            expandIcon: ({ expanded, onExpand, record }) =>
              record.children?.length ? (
                <Button
                  type="text"
                  size="small"
                  className="resource-group-expand-button"
                  icon={<ChevronRight size={15} strokeWidth={1.8} />}
                  aria-label={`${expanded ? '收起' : '展开'} ${record.kind}/${record.name} 的自动纳入成员`}
                  aria-expanded={expanded}
                  onClick={(event) => {
                    event.stopPropagation()
                    onExpand(record, event)
                  }}
                />
              ) : null,
          }}
          locale={memberQuery.trim() ? { emptyText: `没有匹配「${memberQuery.trim()}」的成员` } : undefined}
          columns={[
            {
              title: '对象',
              key: 'object',
              width: 300,
              ellipsis: true,
              render: (_, row) => (
                <span className="flex min-w-0 items-center gap-2">
                  <span className="member-kind">{row.kind}</span>
                  <span className="truncate font-medium text-ink" title={row.name}>
                    {memberObjectLabel(row)}
                  </span>
                  {row.environmentName && row.environmentName !== row.name ? (
                    <span className="truncate font-mono text-2xs text-ink-weak" title={row.name}>
                      {row.name}
                    </span>
                  ) : null}
                </span>
              ),
            },
            {
              title: '来源',
              key: 'class',
              width: 104,
              render: (_, row) => (
                <Tag color={row.class === 'declared' ? toneTagColor('info') : 'default'} className="!mr-0 !px-1.5 text-2xs">
                  {row.class === 'declared' ? '手动添加' : '自动纳入'}
                </Tag>
              ),
            },
            {
              title: '纳入原因',
              key: 'why',
              render: (_, row) =>
                row.class === 'declared' ? (
                  <span className="text-xs text-ink-weak">手动加入：给它打上了本组标签</span>
                ) : (
                  <span className="text-xs text-ink-weak">
                    它是 <span className="member-owner">{row.derivedFrom || '上级对象'}</span> 的下级，随上级自动进入本组，无需手动添加
                  </span>
                ),
            },
            {
              title: '操作',
              key: 'actions',
              width: 130,
              render: (_, row) => (
                <div className="flex flex-wrap items-center gap-1">
                  {onAccessResource ? (
                    <Button
                      type="link"
                      size="small"
                      aria-label={'接入 AI · ' + row.kind + '/' + row.name}
                      onClick={(event) => {
                        event.stopPropagation()
                        onAccessResource(row)
                      }}
                      data-member-access={row.uid || row.kind + '/' + row.name}
                      data-test={`member-access-${row.kind}-${row.name}`}
                    >
                      {showHint ? '进入详情并接入' : '接入 AI'}
                    </Button>
                  ) : null}
                  {canRelease(row.class, row.kind) ? (
                    <Tooltip title={releaseBlockedReason || undefined}>
                      <Button
                        type="link"
                        size="small"
                        danger
                        disabled={releaseBlocked}
                        onClick={() =>
                          Modal.confirm({
                            title: '移除成员',
                            content:
                              releaseMessage(row.kind, row.name) +
                              ' 关联下级 ' +
                              (buildMemberTree(declared, derived).find((item) => item.kind === row.kind && item.name === row.name)?.children
                                ?.length ?? 0) +
                              ' 项，请核对自动纳入范围。',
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
                    // owner chain would put it back on the next reconcile. Only
                    // declared members are ever manually added or removed.
                    <Typography.Text type="secondary" className="text-xs">
                      随上级
                    </Typography.Text>
                  )}
                </div>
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
                {hintText}
              </Typography.Text>
            }
          >
            <Select
              mode="tags"
              value={form.names}
              options={candidateOptions}
              onChange={chooseObjects}
              tokenSeparators={[',', '，', '\n']}
              allowClear
              className="w-full"
              showSearch={{
                filterOption: (input, option) => {
                  const candidate = memberCandidateByKey(candidateItems, String(option?.value || ''))
                  return candidate ? memberCandidateMatches(candidate, input) : true
                },
              }}
              notFoundContent={null}
              placeholder="搜索并选择已有对象，或选择下方资源类型后输入名称回车（可添加多个）"
              data-test="declare-member-select"
              components={{ input: <input data-test="declare-member-name" /> }}
            />
          </Form.Item>
          <Form.Item
            label="资源类型"
            required
            extra="用于手动输入的对象名称。选择已有对象后会自动匹配类型与 API 版本；环境内的运行时、服务、Secret 等资源随环境锚点自动纳入，但普通资源与自定义资源也可以单独添加。"
          >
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
  templatePolicy?: {
    allowedEnvironmentTemplates?: string[]
    deniedEnvironmentTemplates?: string[]
    allowedMiddlewareTemplates?: string[]
    deniedMiddlewareTemplates?: string[]
  }
}

function GroupStatus({ group }: { group: ResourceGroup }) {
  const status = groupStatus(group)
  return (
    <span className="resource-group-status" data-test="group-status" data-phase={status.phase} data-tone={status.tone}>
      <span className="resource-group-status-dot" aria-hidden />
      <span>{status.label}</span>
    </span>
  )
}

function GroupMemberCounts({ group }: { group: ResourceGroup }) {
  const members = group.status?.members
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5 whitespace-nowrap text-xs">
      <span>
        手动 <strong className="font-semibold tabular-nums text-ink">{members?.declared ?? 0}</strong>
      </span>
      <span className="text-ink-sub">·</span>
      <span className="text-ink-weak">
        自动 <strong className="font-semibold tabular-nums text-ink">{members?.derived ?? 0}</strong>
      </span>
      {members?.unlabelledWarnings ? (
        <Tag color="warning" className="!mr-0 !ml-1">
          {members.unlabelledWarnings} 个标签丢失
        </Tag>
      ) : null}
    </span>
  )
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
  onOpenDetail: (group: ResourceGroup, focus?: string) => void
  createOpen: boolean
  onCreateOpenChange: (open: boolean) => void
}) {
  const queryClient = useQueryClient()
  // The controller advances a group's phase, conditions and counts on its own
  // pass after a membership change; poll briefly after one so the row settles
  // without an operator reload, then stop (an old empty group must not poll
  // forever).
  const [watchUntil, setWatchUntil] = useState(0)
  const prepared = useConsoleDraft('resource_group_create', { namespace: scope.namespace, cluster: scope.cluster })
  const [form] = Form.useForm<GroupForm>()
  const selectedCluster = Form.useWatch('cluster', form) || scope.cluster
  const listingAll = agentListsAllNamespaces(scope)
  const compact = useCompactLayout(850)
  const narrow = useCompactLayout(340)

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
  const crossCluster = !restricted && selectedCluster !== scope.cluster
  const lookup = useQuery({
    queryKey: ['agent', 'namespace-check', selectedCluster, scope.namespace],
    enabled: createOpen && crossCluster,
    queryFn: async () => {
      const result = await namespaceApi.list(selectedCluster, { fieldSelector: 'metadata.name=' + scope.namespace })
      return result.items.some((item) => item.metadata.name === scope.namespace)
    },
  })
  const blocked =
    createDenied ||
    createPermission.isFetching ||
    createPermission.isError ||
    (crossCluster && (lookup.data !== true || lookup.isFetching || lookup.isError || createPermission.data !== true))
  const savedKey = JSON.stringify(agentGroupsQueryKey(scope))
  const [filters, setFilters] = useState(
    () =>
      queryClient.getQueryData<{ keyword: string; pending: boolean; rows: string[]; page: number }>(['agent-view', savedKey]) ?? {
        keyword: '',
        pending: false,
        rows: [],
        page: 1,
      },
  )
  useEffect(() => {
    queryClient.setQueryData(['agent-view', savedKey], filters)
  }, [queryClient, savedKey, filters])
  const shown = groups.data?.items.filter(
    (row) =>
      (!filters.pending || groupStatus(row).phase !== 'Ready') &&
      [row.metadata.name, row.metadata.namespace, row.spec.displayName].some((text) =>
        text?.toLowerCase().includes(filters.keyword.trim().toLowerCase()),
      ),
  )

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
    if (blocked) {
      void message.error(groupCreateDenied(scope.namespace))
      return
    }
    try {
      const values = await form.validateFields()
      const policy = cleanTemplatePolicy(values.templatePolicy)
      const policyProblem = templatePolicyProblem(policy)
      if (policyProblem) {
        void message.error(policyProblem)
        return
      }
      await api.createResourceGroup({
        namespace: scope.namespace,
        name: values.name,
        displayName: values.displayName,
        description: values.description,
        cluster: restricted ? scope.cluster : values.cluster || scope.cluster,
        defaultMode: restricted ? 'readonly' : values.defaultMode,
        templatePolicy: templatePolicyIsEmpty(policy) ? undefined : policy,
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
      {prepared ? (
        <Alert
          type="info"
          title={'待创建资源组 · ' + (prepared.fields.name || '未命名')}
          description="核对集群、命名空间与默认模式后手动提交。"
          action={
            <Button
              disabled={!scope.namespace || createOpen}
              onClick={() => {
                const { name, displayName, description } = prepared.fields
                onCreateOpenChange(true)
                form.setFieldsValue({ name, displayName, description, cluster: scope.cluster })
                dismissDraft(prepared)
              }}
            >
              核对资源组草稿
            </Button>
          }
        />
      ) : null}
      {groups.isError ? (
        <Alert type="error" showIcon title="资源组列表加载失败" description={userFacingError(groups.error)} className="mb-3" />
      ) : null}
      <Panel>
        <PanelToolbar
          start={
            <Typography.Text type="secondary">
              {listingAll ? '当前显示全部空间的资源组，新建前请先选择空间。' : '点击资源组，管理成员、会话和 AI 接入。'}
            </Typography.Text>
          }
          end={
            <>
              <Button icon={compact ? undefined : <RefreshCw size={14} />} onClick={refresh} loading={groups.isFetching}>
                刷新
              </Button>
              <Button
                type="primary"
                icon={compact ? undefined : <Plus size={14} />}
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
        <div className="flex min-w-0 items-center gap-2 px-4 py-3">
          <Input
            allowClear
            className="min-w-0 !max-w-xs"
            aria-label="筛选资源组或空间"
            placeholder={narrow ? '搜索' : '组名、显示名或命名空间'}
            value={filters.keyword}
            onChange={(event) => setFilters({ ...filters, keyword: event.target.value, page: 1 })}
          />
          <Button
            className="shrink-0"
            aria-pressed={filters.pending}
            type={filters.pending ? 'primary' : 'default'}
            onClick={() => setFilters({ ...filters, pending: !filters.pending, page: 1 })}
          >
            仅未就绪
          </Button>
        </div>
        <Table<ResourceGroup>
          className={cn('resource-groups-table', compact && 'resource-groups-compact')}
          tableLayout={compact ? 'fixed' : undefined}
          rowKey={(group) => group.metadata.uid || `${group.metadata.namespace || ''}/${group.metadata.name}`}
          loading={groups.isLoading}
          dataSource={shown}
          pagination={{
            current: filters.page,
            pageSize: 20,
            simple: compact,
            hideOnSinglePage: true,
            showSizeChanger: false,
            onChange: (page) => setFilters({ ...filters, page }),
          }}
          size="small"
          locale={{ emptyText: '暂无资源组' }}
          onRow={(record) => ({
            className: 'resource-group-row',
            onClick: () => onOpenDetail(record),
          })}
          expandable={{
            // The member list is the group's own fact, so the expand icon opens
            // it beside the row for a quick look. The group's name opens the
            // group's page, where members, sessions and AI onboarding sit
            // together.
            expandedRowClassName: () => 'resource-group-members-row',
            expandedRowKeys: filters.rows,
            onExpandedRowsChange: (keys) => setFilters({ ...filters, rows: keys.map(String) }),
            expandIcon: ({ expanded, record, onExpand }) => (
              <Button
                type="text"
                size="small"
                className="resource-group-expand-button"
                icon={<ChevronRight size={15} strokeWidth={1.8} />}
                aria-label={`${expanded ? '收起' : '展开'} ${record.metadata.name} 的成员`}
                aria-expanded={expanded}
                data-test={`group-members-toggle-${record.metadata.name}`}
                onClick={(event) => {
                  event.stopPropagation()
                  onExpand(record, event)
                }}
              />
            ),
            expandedRowRender: (record) => (
              <MemberList
                api={api}
                group={record}
                cluster={record.spec.cluster || scope.cluster}
                restricted={restricted}
                className="member-list-expanded"
                onAccessResource={(row) => onOpenDetail(record, 'member:' + (row.uid || row.kind + '/' + row.name))}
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
                <div className="[overflow-wrap:anywhere]">
                  <Button
                    type="link"
                    size="small"
                    className="!h-auto max-w-full !px-0 !py-0 text-left font-semibold !whitespace-normal"
                    data-test={`group-${record.metadata.name}`}
                    onClick={(event) => {
                      event.stopPropagation()
                      onOpenDetail(record)
                    }}
                  >
                    {record.metadata.name}
                  </Button>
                  {groupSubtitle(record) ? <div className="mt-0.5 text-xs text-ink-weak">{groupSubtitle(record)}</div> : null}
                  {compact ? (
                    <div className="mt-1 grid grid-cols-1 gap-1">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <GroupStatus group={record} />
                        <GroupMemberCounts group={record} />
                      </div>
                      <div className="text-xs text-ink-weak">
                        {record.spec.cluster} / {record.metadata.namespace}
                      </div>
                      <div className="text-xs text-ink-weak">
                        {environmentLabel[record.status?.environment || ''] || '—'} · 创建于 {formatDate(record.metadata.creationTimestamp)}
                      </div>
                    </div>
                  ) : null}
                </div>
              ),
            },
            {
              title: '集群 / 命名空间',
              hidden: compact,
              key: 'location',
              render: (_, record) => (
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="truncate font-mono text-xs text-ink" title={record.spec.cluster}>
                    {record.spec.cluster}
                  </span>
                  <span className="shrink-0 text-ink-sub">/</span>
                  <span className="truncate text-ink-weak" title={record.metadata.namespace}>
                    {record.metadata.namespace}
                  </span>
                </div>
              ),
            },
            {
              title: '状态',
              key: 'phase',
              hidden: compact,
              width: 100,
              render: (_, record) => <GroupStatus group={record} />,
            },
            {
              title: '环境',
              key: 'env',
              hidden: compact,
              width: 90,
              render: (_, record) => <span className="text-ink-weak">{environmentLabel[record.status?.environment || ''] || '—'}</span>,
            },
            {
              title: '成员',
              key: 'members',
              hidden: compact,
              render: (_, record) => <GroupMemberCounts group={record} />,
            },
            {
              title: '创建时间',
              key: 'created',
              hidden: compact,
              width: 170,
              render: (_, record) => (
                <span className="whitespace-nowrap font-mono text-xs text-ink-weak">{formatDate(record.metadata.creationTimestamp)}</span>
              ),
            },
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
        okButtonProps={{ disabled: blocked }}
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
              ? `受限工作空间不运行环境锚点，不能绑定环境；创建组后可以添加普通 Kubernetes 或自定义资源，并创建只读会话。资源组将创建于受限工作空间 ${scope.cluster} / ${scope.namespace}。`
              : `把要交给 AI 使用的环境锚点、Kubernetes 资源或自定义资源加入组；例如绑定在线商城的环境锚点，环境及其资源会随锚点纳入。资源组将创建于 ${selectedCluster} / ${scope.namespace}。`
          }
        />
        {createPermission.isError || (crossCluster && blocked) ? (
          <Alert
            type="warning"
            title={'尚未确认目标空间或创建权限 · ' + selectedCluster + ' / ' + scope.namespace}
            action={
              <Button
                onClick={() => {
                  void createPermission.refetch()
                  if (crossCluster) void lookup.refetch()
                }}
              >
                重新检查
              </Button>
            }
          />
        ) : null}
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
              <div className="mb-3 rounded-md border border-line-soft p-3" data-test="group-template-policy-fields">
                <Typography.Text strong>模板策略（可选）</Typography.Text>
                <Typography.Paragraph type="secondary" className="!mt-1 !mb-2 text-xs">
                  按模板名称收取或拒绝本组环境使用的模板；模板定义在“智能体环境”中维护，允许列表留空表示不限制，禁止优先。
                </Typography.Paragraph>
                <TemplatePolicyFields />
              </div>
            </>
          )}
        </Form>
      </Modal>
    </div>
  )
}
