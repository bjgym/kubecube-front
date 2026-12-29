import { useMessage } from '@/shell/i18n/messages'
import { useEffect, useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Dropdown, Form, Input, Modal, Select, Space, Table, Tooltip, Typography, message } from 'antd'
import { ChevronDown, ChevronRight, CornerDownRight, Plus, Search } from 'lucide-react'
import type { AgentApi } from '@/api/agent'
import type { AgentMemberRef, ResourceGroup } from '@/types/agent'
import { useAssistantSelection, useConsoleDraft, useOpenDraft } from '@/domain/console-draft'
import { memberReleaseDenied } from '@/domain/agent-access'
import { canDeclareMember } from '@/domain/agent-group'
import { buildGroupInventory, filterGroupInventory, type GroupInventoryRow } from '@/domain/agent-group-inventory'
import {
  canRelease,
  DECLARE_MEMBER_RESOURCE,
  DECLARE_MEMBER_SUBRESOURCE,
  MEMBER_API_VERSIONS,
  MEMBER_API_VERSION_BY_KIND,
  MEMBER_KINDS,
  memberCandidateKey,
  memberCandidateMatches,
  memberCandidateOptions,
  memberDeclarationDenied,
  memberObjectLabel,
  memberRefsFromSelection,
  releaseMessage,
} from '@/domain/agent-member'
import { ErrorState } from '@/shell/components/feedback'
import { SectionTitle } from '@/shell/components/primitives'
import { useCompactLayout } from '@/shell/use-media-query'
import { userFacingError } from '../../shared'
import { useAgentAccess } from '../use-access'
import { policyPanelWritable } from './GroupAccessPolicy'
import { HelmBindingDialog, UnbindRelease } from './HelmBindingDialog'
import { GroupTagSelect } from './GroupTagSelect'
import './group-resources.css'

function MemberSource({ row }: { row: GroupInventoryRow }) {
  const msg = useMessage()

  if (row.class === 'helm-resource') {
    const source =
      row.alsoMember === 'derived'
        ? msg('已自动纳入')
        : row.alsoMember
          ? msg('已直接加入')
          : msg('由') + ' ' + row.releaseName + (' ' + msg('管理'))
    return <span className="text-xs text-ink-weak [overflow-wrap:anywhere]">{source}</span>
  }
  if (row.class === 'helm') {
    return row.children?.length ? (
      <span className="text-xs text-ink-weak">
        {msg('关联')} {row.children.length} {msg('项')}
      </span>
    ) : null
  }
  if (row.class === 'derived') {
    return (
      <span className="text-xs text-ink-weak [overflow-wrap:anywhere]">
        {row.derivedFrom ? msg('随 {{0}} 自动纳入', row.derivedFrom) : msg('自动纳入')}
      </span>
    )
  }
  return row.children?.length ? (
    <span className="text-xs text-ink-weak">
      {msg('下级')} {row.children.length} {msg('项')}
    </span>
  ) : null
}

function MemberObject({
  row,
  compact,
  searching,
  expanded,
  onToggle,
}: {
  row: GroupInventoryRow
  compact: boolean
  searching: boolean
  expanded: boolean
  onToggle: () => void
}) {
  const msg = useMessage()

  const identity = (
    <span className="grid min-w-0 gap-0.5 [overflow-wrap:anywhere]">
      <span className="font-medium text-ink">{memberObjectLabel(row)}</span>
      {row.binding ? (
        <span className="text-2xs text-ink-weak">
          {row.namespace} · Chart {row.binding.chartVersion || '—'} {msg('· 修订')} {row.binding.revision ?? '—'}
        </span>
      ) : null}
      {row.environmentName && row.environmentName !== row.name ? (
        <span className="font-mono text-2xs text-ink-weak">{row.name}</span>
      ) : null}
      {compact ? (
        <span className="flex flex-wrap items-center gap-x-2 text-xs text-ink-weak">
          <span>{row.kind}</span>
          <MemberSource row={row} />
        </span>
      ) : null}
    </span>
  )
  if (searching || !row.children?.length) {
    return (
      <div className="group-resource-name">
        {(row.class === 'derived' || row.class === 'helm-resource') && !searching ? <CornerDownRight size={14} aria-hidden /> : null}
        {identity}
      </div>
    )
  }
  return (
    <button
      type="button"
      className="group-resource-name"
      aria-label={
        (expanded ? msg('收起') + ' ' : msg('展开') + ' ') +
        (row.binding ? row.name + (' ' + msg('的关联资源')) : memberCandidateKey(row) + (' ' + msg('的自动纳入成员')))
      }
      aria-expanded={expanded}
      onClick={onToggle}
    >
      <ChevronRight size={16} aria-hidden />
      {identity}
    </button>
  )
}

interface ResourceListProps {
  api: AgentApi
  group: ResourceGroup
  cluster?: string
  restricted?: boolean
  onChanged?: () => void
  addOnOpen?: boolean
  helmOnOpen?: boolean
  onAddOpened?: () => void
}

type Picker = Partial<AgentMemberRef> & { category?: 'kubernetes' | 'environment'; draftId?: string }

export function MemberList({ api, group, cluster, restricted = false, onChanged, addOnOpen, helmOnOpen, onAddOpened }: ResourceListProps) {
  const msg = useMessage()

  const namespace = group.metadata.namespace || ''
  const groupCluster = cluster || group.spec.cluster || ''
  const groupUID = group.metadata.uid || group.status?.groupUID || ''
  const selection = useMemo(
    () => ({ group: group.metadata.name, groupUID, namespace, cluster: groupCluster }),
    [group.metadata.name, groupUID, namespace, groupCluster],
  )
  useAssistantSelection(selection)
  const queryClient = useQueryClient()
  const [memberQuery, setMemberQuery] = useState('')
  const [expandedMembers, setExpandedMembers] = useState<string[]>([])
  // Undefined until first use. Closing consumes the create-and-add request even if the URL has not changed yet.
  const [picker, setPicker] = useState<Picker | null>()
  const [bindOpen, setBindOpen] = useState(false)
  const [releaseConfirming, setReleaseConfirming] = useState<string>()
  const compact = useCompactLayout(550)
  const members = useQuery({
    queryKey: ['agent', 'members', groupCluster, namespace, group.metadata.name, group.metadata.uid],
    queryFn: () => api.listMembers(namespace, group.metadata.name, groupCluster),
  })
  const readiness = canDeclareMember(group)
  const membershipAllowed = readiness.allowed

  const access = {
    cluster: groupCluster,
    namespace,
    resource: DECLARE_MEMBER_RESOURCE,
    subresource: DECLARE_MEMBER_SUBRESOURCE,
    enabled: membershipAllowed && Boolean(groupCluster && namespace),
  }
  const permission = useAgentAccess({ ...access, verb: 'create' })
  const releasePermission = useAgentAccess({ ...access, verb: 'delete' })
  // A release association changes the group spec. Neither members verb authorizes it.
  const patch = useAgentAccess({
    cluster: groupCluster,
    namespace,
    resource: 'resourcegroups',
    verb: 'patch',
    enabled: !restricted && Boolean(groupCluster && namespace),
  })
  const canBind = policyPanelWritable({ restricted, access: patch.data, checking: patch.isLoading })
  const helmDenied = restricted ? msg('受限工作空间仅支持查看关联') : patch.data === false ? msg('需要资源组编辑权限') : undefined
  const permissionDenied = permission.data === false
  const checkingPermission = membershipAllowed && permission.isLoading
  const declareDraft = useConsoleDraft('resource_group_member_declare', {
    namespace,
    group: group.metadata.name,
    cluster: groupCluster,
    uid: groupUID,
  })
  const releaseDraft = useConsoleDraft('resource_group_member_release', {
    namespace,
    group: group.metadata.name,
    cluster: groupCluster,
    uid: groupUID,
  })
  const blocked = !membershipAllowed || checkingPermission || permissionDenied
  const unavailableReason = !readiness.allowed ? readiness.reason : permissionDenied ? memberDeclarationDenied(namespace) : ''
  const unavailableTitle = readiness.allowed ? msg('没有添加成员的权限') : msg('暂时无法添加成员')
  const releaseDenied = releasePermission.data === false
  const releaseBlocked = !membershipAllowed || releasePermission.isLoading || releaseDenied
  const releaseBlockedReason = !readiness.allowed
    ? readiness.reason
    : releaseDenied
      ? memberReleaseDenied(namespace)
      : releasePermission.isLoading
        ? msg('正在检查释放权限')
        : ''
  const hasDeclared = Boolean(members.data?.declared?.length)

  useEffect(() => {
    if (!addOnOpen || picker !== undefined || blocked || declareDraft || releaseDraft || permission.data !== true || permission.isFetching)
      return
    const task = window.setTimeout(() => {
      setPicker({})
      onAddOpened?.()
    }, 0)
    return () => window.clearTimeout(task)
  }, [addOnOpen, picker, blocked, declareDraft, releaseDraft, permission.data, permission.isFetching, onAddOpened])

  useOpenDraft(permission.isFetching ? null : declareDraft, ({ fields, draftId }) => {
    if (!blocked && !picker && !releaseConfirming && !bindOpen && !helmOnOpen)
      setPicker({ apiVersion: fields.apiVersion, kind: fields.kind, name: fields.name, draftId })
  })

  const reload = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['agent', 'members', groupCluster, namespace, group.metadata.name] }),
      queryClient.invalidateQueries({ queryKey: ['agent', 'member-candidates', groupCluster, namespace, group.metadata.name] }),
      queryClient.invalidateQueries({ queryKey: ['agent', 'group', groupCluster, namespace, group.metadata.name] }),
      queryClient.invalidateQueries({ queryKey: ['agent', 'groups'] }),
    ])
    onChanged?.()
  }

  const inventory = buildGroupInventory(group, members.isSuccess ? members.data : undefined, restricted)
  const { declared, derived, releases, partial } = inventory
  const count = declared + derived + releases
  // Search all descendants, even those beneath collapsed parents. Keep the full tree for release confirmations.
  const searching = Boolean(memberQuery.trim())
  const visibleRows = filterGroupInventory(inventory, memberQuery)
  const toggleChildren = (key: string) =>
    setExpandedMembers((keys) => (keys.includes(key) ? keys.filter((item) => item !== key) : [...keys, key]))

  const confirmRelease = (row: GroupInventoryRow, requestedDraftId?: string) => {
    if (row.class !== 'declared' || releaseBlocked) return
    const children = row.children || []
    setReleaseConfirming(memberCandidateKey(row))
    Modal.confirm({
      title: msg('从「{{0}}」移出资源', group.spec.displayName || group.metadata.name),
      content: (
        <div className="grid gap-2 [overflow-wrap:anywhere]">
          <div>{releaseMessage(row.kind, row.name)}</div>
          <div>{msg('随该资源自动纳入的下级也将移出。')}</div>
          {children.length ? (
            <div>
              <strong>
                {msg('当前可见的下级资源（')}
                {children.length} {msg('项）')}
              </strong>
              <ul className="mt-1 max-h-36 overflow-auto text-xs text-ink-weak">
                {children.map((item) => (
                  <li key={memberCandidateKey(item)}>{memberCandidateKey(item)}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ),
      okText: msg('确认移出'),
      cancelText: msg('取消'),
      okButtonProps: { danger: true },
      afterClose: () => {
        setReleaseConfirming(undefined)
      },
      onOk: async () => {
        try {
          const draftId = requestedDraftId
          if (draftId) await api.releaseMember(namespace, group.metadata.name, row.kind, row.name, row.apiVersion, groupCluster, draftId)
          else await api.releaseMember(namespace, group.metadata.name, row.kind, row.name, row.apiVersion, groupCluster)
          void message.success(msg('已移除成员 {{0}}，控制器观测后状态会更新', memberCandidateKey(row)))
          await reload()
        } catch (error) {
          void message.error(userFacingError(error))
        }
      },
    })
  }

  useOpenDraft(releasePermission.isFetching || members.isLoading ? null : releaseDraft, ({ fields, draftId }) => {
    if (releaseBlocked || !members.isSuccess || picker || releaseConfirming || bindOpen || helmOnOpen) return
    const rows = inventory.searchRows.filter(
      (item) =>
        item.class === 'declared' && item.apiVersion === fields.apiVersion && item.kind === fields.kind && item.name === fields.name,
    )
    if (rows.length === 1) confirmRelease(rows[0], draftId)
  })

  return (
    <div className="group-resources" data-test="member-list">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <SectionTitle>{msg('组内资源')}</SectionTitle>
          {members.isSuccess || releases ? (
            <span className="text-xs tabular-nums text-ink-weak">
              {[
                ...(members.isSuccess ? [msg('直接加入') + ' ' + declared, msg('自动纳入') + ' ' + derived] : []),
                ...(releases ? ['Helm Release ' + releases] : []),
              ].join(' · ')}
            </span>
          ) : null}
        </div>
        <div className="flex min-w-0 grow items-center justify-end gap-2">
          {count || memberQuery ? (
            <Input
              allowClear
              prefix={<Search size={14} aria-hidden />}
              aria-label={msg('搜索组内资源')}
              placeholder={msg('搜索名称或类型')}
              value={memberQuery}
              onChange={(event) => setMemberQuery(event.target.value)}
              className="min-w-0 !max-w-44"
              data-test="member-search"
            />
          ) : null}
          <Space.Compact className="shrink-0">
            <Button
              type="primary"
              className="shrink-0"
              icon={<Plus size={14} />}
              loading={checkingPermission}
              disabled={blocked}
              title={unavailableReason || undefined}
              onClick={() => setPicker({})}
            >
              {msg('添加资源')}
            </Button>
            {!restricted ? (
              <Dropdown
                trigger={['click']}
                menu={{
                  items: [
                    { key: 'kubernetes', label: msg('Kubernetes 资源'), disabled: blocked, title: unavailableReason || undefined },
                    { key: 'environment', label: msg('智能体环境'), disabled: blocked, title: unavailableReason || undefined },
                    { key: 'helm', label: <span data-test="bind-helm-release">Helm Release</span>, disabled: !canBind, title: helmDenied },
                  ],
                  onClick: ({ key }) => {
                    if (key === 'helm' && canBind) setBindOpen(true)
                    if (!blocked && (key === 'kubernetes' || key === 'environment')) setPicker({ category: key })
                  },
                }}
              >
                <Button type="primary" aria-label={msg('选择添加类型')} icon={<ChevronDown size={14} />} />
              </Dropdown>
            ) : null}
          </Space.Compact>
        </div>
      </div>
      {helmOnOpen && helmDenied ? <Alert className="mb-3" showIcon type="warning" title={helmDenied} /> : null}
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
                {msg('重新检查')}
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
          title={msg('无法确认添加成员权限')}
          description={msg('权限检查暂时失败；仍可尝试添加，服务端会再次校验。')}
          action={
            <Button size="small" loading={permission.isFetching} onClick={() => void permission.refetch()}>
              {msg('重新检查')}
            </Button>
          }
        />
      ) : null}
      {releaseDenied && hasDeclared ? (
        <Alert
          className="mb-3"
          type="warning"
          showIcon
          title={msg('没有移除成员的权限')}
          description={memberReleaseDenied(namespace)}
          action={
            <Button size="small" loading={releasePermission.isFetching} onClick={() => void releasePermission.refetch()}>
              {msg('重新检查')}
            </Button>
          }
        />
      ) : null}

      {members.isError ? (
        <ErrorState
          className="mb-3"
          title={msg('成员清单读取失败')}
          description={userFacingError(members.error)}
          onRetry={() => void members.refetch()}
        />
      ) : null}
      {partial ? (
        <div className="mb-2 text-xs text-ink-weak" role="status">
          {msg('仅显示当前账号可见的资源。数量与组状态不一致，可能仍在同步。')}
        </div>
      ) : null}
      {members.isSuccess || releases ? (
        <Table<GroupInventoryRow>
          rowKey="key"
          dataSource={visibleRows}
          pagination={false}
          size="small"
          tableLayout="fixed"
          expandable={{ showExpandColumn: false, expandedRowKeys: searching ? [] : expandedMembers }}
          locale={{ emptyText: searching ? msg('没有匹配的资源') : partial || count ? msg('暂无可见的直接资源') : msg('当前组还没有资源') }}
          columns={[
            {
              title: msg('资源'),
              key: 'object',
              width: compact ? undefined : '42%',
              render: (_, row) => {
                const key = row.key
                return (
                  <MemberObject
                    row={row}
                    compact={compact}
                    searching={searching}
                    expanded={expandedMembers.includes(key)}
                    onToggle={() => toggleChildren(key)}
                  />
                )
              },
            },
            {
              title: msg('类型'),
              key: 'kind',
              hidden: compact,
              width: '24%',
              render: (_, row) => <span className="text-xs text-ink-weak [overflow-wrap:anywhere]">{row.kind}</span>,
            },
            {
              title: msg('关联资源'),
              key: 'source',
              hidden: compact,
              render: (_, row) => {
                if (!row.children?.length || searching) return <MemberSource row={row} />
                const key = row.key
                return (
                  <Button type="link" size="small" aria-expanded={expandedMembers.includes(key)} onClick={() => toggleChildren(key)}>
                    {row.binding ? msg('关联') : msg('下级')} {row.children.length} {msg('项')}
                  </Button>
                )
              },
            },
            {
              title: msg('操作'),
              key: 'actions',
              width: releases ? 90 : 64,
              align: 'center',
              render: (_, row) =>
                row.binding ? (
                  <UnbindRelease
                    api={api}
                    group={group}
                    cluster={groupCluster}
                    binding={row.binding}
                    disabled={!canBind}
                    reason={helmDenied}
                  />
                ) : row.class !== 'helm-resource' && canRelease(row.class, row.kind) ? (
                  <Tooltip title={releaseBlockedReason || undefined}>
                    <Button type="link" danger size="small" disabled={releaseBlocked} onClick={() => confirmRelease(row)}>
                      {msg('移出')}
                    </Button>
                  </Tooltip>
                ) : null,
            },
          ]}
        />
      ) : members.isLoading ? (
        <div className="py-6 text-center text-xs text-ink-weak">{msg('正在读取组内资源…')}</div>
      ) : null}
      {(bindOpen || helmOnOpen) && canBind ? (
        <HelmBindingDialog
          api={api}
          group={group}
          cluster={groupCluster}
          onClose={() => {
            setBindOpen(false)
            if (helmOnOpen) onAddOpened?.()
          }}
          onBound={() => setMemberQuery('')}
        />
      ) : null}
      {picker ? (
        <ResourcePicker
          api={api}
          group={group}
          cluster={groupCluster}
          restricted={restricted}
          blocked={blocked}
          initial={picker}
          onClose={() => setPicker(null)}
          onChanged={async () => {
            setMemberQuery('')
            await reload()
          }}
        />
      ) : null}
    </div>
  )
}

function ResourcePicker({
  api,
  group,
  cluster,
  restricted,
  blocked,
  initial,
  onClose,
  onChanged,
}: {
  api: AgentApi
  group: ResourceGroup
  cluster: string
  restricted: boolean
  blocked: boolean
  initial: Picker
  onClose: () => void
  onChanged: () => Promise<void>
}) {
  const msg = useMessage()

  const namespace = group.metadata.namespace || ''

  const onlyEnvironment = initial.category === 'environment'
  const onlyKubernetes = restricted || initial.category === 'kubernetes'
  const matchesCategory = (kind: string) => (kind === 'AgentEnvironment' ? !onlyKubernetes : !onlyEnvironment)
  const defaultKind = initial.kind || (onlyKubernetes ? 'Deployment' : MEMBER_KINDS[0])
  const [declaring, setDeclaring] = useState(false)
  const [manual, setManual] = useState(Boolean(initial.kind || initial.name))
  const [form, setForm] = useState({
    apiVersion: initial.apiVersion || MEMBER_API_VERSION_BY_KIND[defaultKind] || MEMBER_API_VERSIONS[0],
    kind: defaultKind,
    names: initial.name ? [initial.name] : [],
  })
  const [formError, setFormError] = useState('')
  const candidatesQuery = useQuery({
    queryKey: ['agent', 'member-candidates', cluster, namespace, group.metadata.name, group.metadata.uid],
    queryFn: () => api.listMemberCandidates(namespace, group.metadata.name, cluster),
    enabled: !blocked,
  })
  const candidateItems = (candidatesQuery.data?.candidates ?? []).filter((candidate) => matchesCategory(candidate.kind))
  const candidateOptions = memberCandidateOptions(candidateItems)
  const candidateKinds = Array.from(new Set<string>([...MEMBER_KINDS, ...candidateItems.map((candidate) => candidate.kind)])).filter(
    matchesCategory,
  )
  const candidateApiVersions = Array.from(
    new Set<string>([...MEMBER_API_VERSIONS, ...candidateItems.map((candidate) => candidate.apiVersion)]),
  )

  const byKey = new Map(candidateItems.map((candidate) => [memberCandidateKey(candidate), candidate]))
  const candidateHint = candidatesQuery.isLoading
    ? msg('正在查找可添加的资源…')
    : candidatesQuery.isError
      ? msg('资源列表读取失败（{{0}}），可手动录入。', userFacingError(candidatesQuery.error))
      : candidateItems.length > 0
        ? msg('可搜索或选择 {{0}} 项资源，支持多选。', candidateItems.length)
        : msg('没有找到可添加的资源，可手动录入。')

  const chooseObjects = (values: string[]) => {
    const names = [...new Set(values.map((value) => value.trim()).filter(Boolean))]
    // Do not change the type of an already typed name when adding another candidate.
    const typed = names.some((value) => !byKey.has(value))
    const picked = !typed && !manual ? byKey.get(names[0]) : undefined
    if (typed) setManual(true)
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
    if (blocked || declaring) return
    // Every selected tag is validated before any call is made: the API
    // rejects a malformed name with a generic 400 that gives the operator
    // nothing to correct.
    const { members, problems } = memberRefsFromSelection(form.names, candidateItems, form)
    if (problems.length) {
      setFormError(problems.join(msg('；')))
      return
    }
    if (!members.length) {
      setFormError(msg('请选择或输入至少一个对象名称'))
      return
    }
    if (restricted && members.some((member) => member.kind === 'AgentEnvironment')) {
      setFormError(msg('受限工作空间不运行环境锚点（AgentEnvironment），不能添加环境锚点；请添加普通 Kubernetes 资源或自定义资源'))
      return
    }
    setDeclaring(true)
    try {
      const draftId = initial.draftId
      const results = await Promise.allSettled(
        members.map((member) =>
          draftId
            ? api.declareMember(namespace, group.metadata.name, member, cluster, draftId)
            : api.declareMember(namespace, group.metadata.name, member, cluster),
        ),
      )
      const added = members.filter((_, index) => results[index]?.status === 'fulfilled')
      const failed = members.flatMap((member, index) => {
        const result = results[index]
        return result?.status === 'rejected' ? [{ member, reason: userFacingError(result.reason) }] : []
      })
      if (failed.length === 0) {
        void message.success(
          added.length === 1
            ? msg('已添加成员 {{0}}/{{1}}，控制器观测后状态会更新', added[0].kind, added[0].name)
            : msg('已添加 {{0}} 个成员：{{1}}，控制器观测后状态会更新', added.length, added.map(memberCandidateKey).join(msg('、'))),
        )
        onClose()
        await onChanged()
        return
      }
      if (added.length > 0) {
        await onChanged()
      }
      // Keep the failed tags selected so the operator can correct or retry
      // them without re-adding the resources that already succeeded.
      const failedKeys = new Set(failed.map(({ member }) => `${member.kind}/${member.name}`))
      const failedTags = form.names.filter((value) => {
        const candidate = byKey.get(value)
        const kind = candidate?.kind ?? form.kind
        const name = candidate?.name ?? value.trim()
        return failedKeys.has(`${kind}/${name}`)
      })
      setForm((current) => ({ ...current, names: failedTags }))
      setFormError(failed.map(({ member, reason }) => `${member.kind}/${member.name}：${reason}`).join(msg('；')))
      if (added.length > 0) {
        void message.warning(msg('已添加 {{0}} 个成员，{{1}} 个未添加，请修正后重试', added.length, failed.length))
      }
    } catch (error) {
      // Keep the dialog open so the selection can be corrected.
      setFormError(userFacingError(error))
    } finally {
      setDeclaring(false)
    }
  }

  return (
    <Modal
      open
      title={onlyEnvironment ? msg('添加智能体环境') : initial.category === 'kubernetes' ? msg('添加 Kubernetes 资源') : msg('添加资源')}
      okText={msg('添加到本组')}
      cancelText={msg('取消')}
      confirmLoading={declaring}
      okButtonProps={{ disabled: blocked || form.names.length === 0 }}
      cancelButtonProps={{ disabled: declaring }}
      onCancel={() => {
        if (!declaring) onClose()
      }}
      onOk={() => void declare()}
    >
      <div className="mb-3 text-xs text-ink-weak [overflow-wrap:anywhere]">
        {cluster} / {namespace} / {group.spec.displayName || group.metadata.name}
      </div>
      <Form layout="vertical" disabled={declaring}>
        <Form.Item
          className="!mb-2"
          validateStatus={formError ? 'error' : undefined}
          help={formError || undefined}
          extra={
            <Typography.Text data-test="member-candidate-hint" type={candidatesQuery.isError ? 'warning' : 'secondary'} className="text-xs">
              {restricted ? msg('受限工作空间不运行环境锚点。') : ''}
              {candidateHint}
            </Typography.Text>
          }
        >
          <GroupTagSelect
            aria-label={msg('搜索可添加的资源')}
            value={form.names}
            options={candidateOptions}
            onChange={chooseObjects}
            allowClear
            loading={candidatesQuery.isLoading}
            className="w-full"
            showSearch={{
              filterOption: (input, option) => {
                const candidate = byKey.get(String(option?.value || ''))
                return candidate ? memberCandidateMatches(candidate, input) : true
              },
            }}
            placeholder={manual ? msg('输入资源名称后回车') : msg('搜索可添加的资源')}
            data-test="declare-member-select"
            components={{ input: <input data-test="declare-member-name" /> }}
          />
        </Form.Item>
        <Button
          type="text"
          className="!px-0"
          aria-expanded={manual}
          icon={<ChevronRight size={14} className={manual ? 'rotate-90' : ''} />}
          onClick={() => setManual(!manual)}
        >
          {msg('手动录入')}
        </Button>
        <div hidden={!manual}>
          <div className="mb-2 text-xs text-ink-weak">{msg('类型和版本仅用于手动输入的名称。多个名称可用逗号或换行分隔。')}</div>
          <div className="grid gap-x-3 sm:grid-cols-2">
            <Form.Item label={msg('资源类型')} className="!mb-2 min-w-0">
              <Select
                aria-label={msg('资源类型')}
                value={form.kind}
                options={candidateKinds.map((value) => ({ label: value, value }))}
                onChange={changeKind}
                data-test="declare-member-kind"
              />
            </Form.Item>
            <Form.Item label={msg('API 版本')} className="!mb-2 min-w-0">
              <Select
                aria-label={msg('API 版本')}
                value={form.apiVersion}
                options={candidateApiVersions.map((value) => ({ label: value, value }))}
                onChange={(value) => setForm((current) => ({ ...current, apiVersion: value }))}
                data-test="declare-member-api-version"
              />
            </Form.Item>
          </div>
        </div>
      </Form>
      <div className="mt-3 border-t border-line-soft pt-3 text-xs text-ink-weak" role="status">
        {msg('已选')} {form.names.length} {msg('项。下级资源将随上级自动纳入。')}
        {form.names.length ? msg('本组会话的访问范围可能扩大。') : msg('仅关联已有资源，不会创建新资源。')}
      </div>
    </Modal>
  )
}
