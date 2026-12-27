import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Form, Input, Modal, Select, Table, Tooltip, Typography, message } from 'antd'
import { ChevronRight, CornerDownRight, Plus, Search } from 'lucide-react'
import type { AgentApi } from '@/api/agent'
import type { AgentMemberRef, ResourceGroup } from '@/types/agent'
import { useConsoleDraft, dismissDraft } from '@/domain/console-draft'
import { memberReleaseDenied } from '@/domain/agent-access'
import { canDeclareMember } from '@/domain/agent-group'
import {
  buildMemberTree,
  canRelease,
  DECLARE_MEMBER_RESOURCE,
  DECLARE_MEMBER_SUBRESOURCE,
  filterMemberRows,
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
  type AgentMemberTreeRow,
} from '@/domain/agent-member'
import { ErrorState } from '@/shell/components/feedback'
import { SectionTitle } from '@/shell/components/primitives'
import { useCompactLayout } from '@/shell/use-media-query'
import { userFacingError } from '../../shared'
import { useAgentAccess } from '../use-access'
import './group-resources.css'

function MemberSource({ row }: { row: AgentMemberTreeRow }) {
  if (row.class === 'derived') {
    return (
      <span className="text-xs text-ink-weak [overflow-wrap:anywhere]">
        {row.derivedFrom ? `随 ${row.derivedFrom} 自动纳入` : '自动纳入'}
      </span>
    )
  }
  return row.children?.length ? <span className="text-xs text-ink-weak">下级 {row.children.length} 项</span> : null
}

function MemberObject({
  row,
  compact,
  searching,
  expanded,
  onToggle,
}: {
  row: AgentMemberTreeRow
  compact: boolean
  searching: boolean
  expanded: boolean
  onToggle: () => void
}) {
  const identity = (
    <span className="grid min-w-0 gap-0.5 [overflow-wrap:anywhere]">
      <span className="font-medium text-ink">{memberObjectLabel(row)}</span>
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
        {row.class === 'derived' && !searching ? <CornerDownRight size={14} aria-hidden /> : null}
        {identity}
      </div>
    )
  }
  return (
    <button
      type="button"
      className="group-resource-name"
      aria-label={`${expanded ? '收起' : '展开'} ${memberCandidateKey(row)} 的自动纳入成员`}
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
  onAddOpened?: () => void
}

export function MemberList({ api, group, cluster, restricted = false, onChanged, addOnOpen, onAddOpened }: ResourceListProps) {
  const namespace = group.metadata.namespace || ''
  const groupCluster = cluster || group.spec.cluster || ''
  const queryClient = useQueryClient()
  const [memberQuery, setMemberQuery] = useState('')
  const [expandedMembers, setExpandedMembers] = useState<string[]>([])
  // Undefined until first use. Closing consumes the create-and-add request even if the URL has not changed yet.
  const [picker, setPicker] = useState<Partial<AgentMemberRef> | null>()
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

  useEffect(() => {
    if (!addOnOpen || picker !== undefined || blocked || preparedMember || permission.data !== true || permission.isFetching) return
    const task = window.setTimeout(() => {
      setPicker({})
      onAddOpened?.()
    }, 0)
    return () => window.clearTimeout(task)
  }, [addOnOpen, picker, blocked, preparedMember, permission.data, permission.isFetching, onAddOpened])

  const reload = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['agent', 'members', groupCluster, namespace, group.metadata.name] }),
      queryClient.invalidateQueries({ queryKey: ['agent', 'member-candidates', groupCluster, namespace, group.metadata.name] }),
      queryClient.invalidateQueries({ queryKey: ['agent', 'group', groupCluster, namespace, group.metadata.name] }),
      queryClient.invalidateQueries({ queryKey: ['agent', 'groups'] }),
    ])
    onChanged?.()
  }

  const declared = members.data?.declared || []
  const derived = members.data?.derived || []
  const count = declared.length + derived.length
  const tree = buildMemberTree(declared, derived)
  // The API walks the namespace as the caller. Its visible inventory can be
  // smaller than the controller's even when the request succeeds.
  const summary = group.status?.members
  const partial = members.isSuccess && (declared.length < (summary?.declared ?? 0) || derived.length < (summary?.derived ?? 0))
  // Search all descendants, even those beneath collapsed parents. Keep the full tree for release confirmations.
  const searching = Boolean(memberQuery.trim())
  const visibleRows: AgentMemberTreeRow[] = searching ? filterMemberRows([...tree, ...derived], memberQuery) : tree
  const toggleChildren = (key: string) =>
    setExpandedMembers((keys) => (keys.includes(key) ? keys.filter((item) => item !== key) : [...keys, key]))

  const confirmRelease = (row: AgentMemberTreeRow) => {
    const children = tree.find((item) => memberCandidateKey(item) === memberCandidateKey(row))?.children || []
    Modal.confirm({
      title: `从「${group.spec.displayName || group.metadata.name}」移出资源`,
      content: (
        <div className="grid gap-2 [overflow-wrap:anywhere]">
          <div>{releaseMessage(row.kind, row.name)}</div>
          <div>随该资源自动纳入的下级也将移出。</div>
          {children.length ? (
            <div>
              <strong>当前可见的下级资源（{children.length} 项）</strong>
              <ul className="mt-1 max-h-36 overflow-auto text-xs text-ink-weak">
                {children.map((item) => (
                  <li key={memberCandidateKey(item)}>{memberCandidateKey(item)}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ),
      okText: '确认移出',
      cancelText: '取消',
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await api.releaseMember(namespace, group.metadata.name, row.kind, row.name, row.apiVersion, groupCluster)
          void message.success(`已移除成员 ${memberCandidateKey(row)}，控制器观测后状态会更新`)
          await reload()
        } catch (error) {
          void message.error(userFacingError(error))
        }
      },
    })
  }

  return (
    <div className="group-resources" data-test="member-list">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <SectionTitle>组内资源</SectionTitle>
          {members.isSuccess ? (
            <span className="text-xs tabular-nums text-ink-weak">
              直接加入 {declared.length} · 自动纳入 {derived.length}
            </span>
          ) : null}
        </div>
        <div className="flex min-w-0 grow items-center justify-end gap-2">
          {count || memberQuery ? (
            <Input
              allowClear
              prefix={<Search size={14} aria-hidden />}
              aria-label="搜索组内资源"
              placeholder="搜索名称或类型"
              value={memberQuery}
              onChange={(event) => setMemberQuery(event.target.value)}
              className="min-w-0 !max-w-52"
              data-test="member-search"
            />
          ) : null}
          <Button
            type="primary"
            className="shrink-0"
            icon={<Plus size={14} />}
            loading={checkingPermission}
            disabled={blocked}
            title={unavailableReason || undefined}
            onClick={() => setPicker({})}
          >
            添加资源
          </Button>
        </div>
      </div>
      {preparedMember ? (
        <Alert
          className="mb-3"
          type="info"
          title={'待添加 · ' + preparedMember.fields.kind + '/' + preparedMember.fields.name}
          action={
            <Button
              disabled={blocked || Boolean(picker)}
              onClick={() => {
                setPicker(preparedMember.fields)
                dismissDraft(preparedMember)
              }}
            >
              核对添加成员草稿
            </Button>
          }
        />
      ) : null}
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

      {members.isError ? (
        <ErrorState
          className="mb-3"
          title="成员清单读取失败"
          description={userFacingError(members.error)}
          onRetry={() => void members.refetch()}
        />
      ) : null}
      {partial ? (
        <div className="mb-2 text-xs text-ink-weak" role="status">
          仅显示当前账号可见的资源。数量与组状态不一致，可能仍在同步。
        </div>
      ) : null}
      {members.isSuccess ? (
        <Table<AgentMemberTreeRow>
          rowKey={memberCandidateKey}
          dataSource={visibleRows}
          pagination={false}
          size="small"
          tableLayout="fixed"
          expandable={{ showExpandColumn: false, expandedRowKeys: searching ? [] : expandedMembers }}
          locale={{ emptyText: searching ? '没有匹配的资源' : partial || count ? '暂无可见的直接资源' : '当前组还没有资源' }}
          columns={[
            {
              title: searching || compact ? '资源' : '直接加入的资源',
              key: 'object',
              width: compact ? undefined : '42%',
              render: (_, row) => {
                const key = memberCandidateKey(row)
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
              title: '类型',
              key: 'kind',
              hidden: compact,
              width: '24%',
              render: (_, row) => <span className="text-xs text-ink-weak [overflow-wrap:anywhere]">{row.kind}</span>,
            },
            {
              title: '自动纳入',
              key: 'source',
              hidden: compact,
              render: (_, row) => {
                if (!row.children?.length || searching) return <MemberSource row={row} />
                const key = memberCandidateKey(row)
                return (
                  <Button type="link" size="small" aria-expanded={expandedMembers.includes(key)} onClick={() => toggleChildren(key)}>
                    下级 {row.children.length} 项
                  </Button>
                )
              },
            },
            {
              title: '操作',
              key: 'actions',
              width: 64,
              align: 'center',
              render: (_, row) =>
                canRelease(row.class, row.kind) ? (
                  <Tooltip title={releaseBlockedReason || undefined}>
                    <Button type="link" danger size="small" disabled={releaseBlocked} onClick={() => confirmRelease(row)}>
                      移出
                    </Button>
                  </Tooltip>
                ) : null,
            },
          ]}
        />
      ) : members.isLoading ? (
        <div className="py-6 text-center text-xs text-ink-weak">正在读取组内资源…</div>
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
  initial: Partial<AgentMemberRef>
  onClose: () => void
  onChanged: () => Promise<void>
}) {
  const namespace = group.metadata.namespace || ''
  const defaultKind = initial.kind || (restricted ? 'Deployment' : MEMBER_KINDS[0])
  const [declaring, setDeclaring] = useState(false)
  const [optionsOpen, setOptionsOpen] = useState(false)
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

  const byKey = new Map(candidateItems.map((candidate) => [memberCandidateKey(candidate), candidate]))
  const candidateHint = candidatesQuery.isLoading
    ? '正在查找可添加的资源…'
    : candidatesQuery.isError
      ? `资源列表读取失败（${userFacingError(candidatesQuery.error)}），可手动录入。`
      : candidateItems.length > 0
        ? `可搜索或选择 ${candidateItems.length} 项资源，支持多选。`
        : '没有找到可添加的资源，可手动录入。'

  const chooseObjects = (values: string[]) => {
    // A multi-select popup would otherwise cover the compact dialog's submit button.
    setOptionsOpen(false)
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
      const results = await Promise.allSettled(members.map((member) => api.declareMember(namespace, group.metadata.name, member, cluster)))
      const added = members.filter((_, index) => results[index]?.status === 'fulfilled')
      const failed = members.flatMap((member, index) => {
        const result = results[index]
        return result?.status === 'rejected' ? [{ member, reason: userFacingError(result.reason) }] : []
      })
      if (failed.length === 0) {
        void message.success(
          added.length === 1
            ? `已添加成员 ${added[0].kind}/${added[0].name}，控制器观测后状态会更新`
            : `已添加 ${added.length} 个成员：${added.map(memberCandidateKey).join('、')}，控制器观测后状态会更新`,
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

  return (
    <Modal
      open
      title="添加资源"
      okText="添加到本组"
      cancelText="取消"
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
              {restricted ? '受限工作空间不运行环境锚点。' : ''}
              {candidateHint}
            </Typography.Text>
          }
        >
          <Select
            mode="tags"
            aria-label="搜索可添加的资源"
            open={optionsOpen}
            onOpenChange={setOptionsOpen}
            value={form.names}
            options={candidateOptions}
            onChange={chooseObjects}
            tokenSeparators={[',', '，', '\n']}
            allowClear
            loading={candidatesQuery.isLoading}
            className="w-full"
            showSearch={{
              onSearch: (value) => {
                if (value) setOptionsOpen(true)
              },
              filterOption: (input, option) => {
                const candidate = byKey.get(String(option?.value || ''))
                return candidate ? memberCandidateMatches(candidate, input) : true
              },
            }}
            placeholder={manual ? '输入资源名称后回车' : '搜索可添加的资源'}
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
          手动录入
        </Button>
        <div hidden={!manual}>
          <div className="mb-2 text-xs text-ink-weak">类型和版本仅用于手动输入的名称。多个名称可用逗号或换行分隔。</div>
          <div className="grid gap-x-3 sm:grid-cols-2">
            <Form.Item label="资源类型" className="!mb-2 min-w-0">
              <Select
                aria-label="资源类型"
                value={form.kind}
                options={candidateKinds.map((value) => ({ label: value, value }))}
                onChange={changeKind}
                data-test="declare-member-kind"
              />
            </Form.Item>
            <Form.Item label="API 版本" className="!mb-2 min-w-0">
              <Select
                aria-label="API 版本"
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
        已选 {form.names.length} 项。下级资源将随上级自动纳入。
        {form.names.length ? '本组会话的访问范围可能扩大。' : '仅关联已有资源，不会创建新资源。'}
      </div>
    </Modal>
  )
}
