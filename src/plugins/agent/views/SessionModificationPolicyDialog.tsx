import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Input, Modal, Popconfirm, Segmented, Select, Space, Table, Tag, Typography, message } from 'antd'
import { Plus, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { AgentApi } from '@/api/agent'
import { MODIFICATION_TOOL_OPTIONS, modificationDefaultApprovedMemberError, modificationToolLabel } from '@/domain/agent-modification'
import {
  defaultApprovalMemberKey,
  defaultApprovalMemberOptions,
  defaultApprovalToolsForKinds,
  findSessionPolicy,
  sessionPolicyContextOf,
  sessionPolicyDraftError,
  sessionPolicyDraftFrom,
  sessionPolicySpecFromDraft,
  type SessionModificationPolicyDraft,
} from '@/domain/agent-session-policy'
import { LoadingState, toneTagColor } from '@/shell/components/feedback.tsx'
import type {
  AgentModificationDefaultApprovedMember,
  AgentModificationPolicySpec,
  AgentSession,
  AgentTool,
  ResourceGroup,
} from '@/types/agent'
import { userFacingError } from '../../shared'

/**
 * The per-session default-approval policy editor.
 *
 * A session owner pre-authorizes selected declared group members for selected
 * request-only modification tools on this one session. A matching request skips
 * owner consent and authority approval and executes once as the session owner,
 * still bounded by live group membership, target UID and member RBAC; the
 * administrator guardrails (Reject, shorter timeouts, tool intersections) keep
 * priority. The backend resolves a new member entry's UID and replaces the whole
 * spec on update, so omitted optional fields clear and existing UIDs are
 * preserved here.
 */
export function SessionModificationPolicyDialog({
  api,
  group,
  cluster,
  session,
  onClose,
}: {
  api: AgentApi
  group: ResourceGroup
  cluster: string
  session: AgentSession
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const groupNamespace = group.metadata.namespace || session.metadata.namespace || ''
  const groupName = group.metadata.name
  const groupCluster = cluster || group.spec.cluster || ''
  const context = useMemo(() => {
    const base = sessionPolicyContextOf(session, groupCluster)
    return { ...base, namespace: base.namespace || groupNamespace }
  }, [session, groupCluster, groupNamespace])

  const policies = useQuery({
    queryKey: ['agent', 'modification-policies'],
    queryFn: () => api.listModificationPolicies(),
    retry: false,
  })
  const members = useQuery({
    queryKey: ['agent', 'members', groupCluster, groupNamespace, groupName],
    queryFn: () => api.listMembers(groupNamespace, groupName, groupCluster),
    retry: false,
  })

  const existing = useMemo(
    () => (policies.data ? findSessionPolicy(policies.data.items, session, context.owner) : undefined),
    [policies.data, session, context.owner],
  )
  const baseDraft = useMemo(() => (policies.data ? sessionPolicyDraftFrom(existing) : null), [policies.data, existing])
  // Once the operator changes something, their draft wins over later refetches;
  // until then the editor reads straight from the loaded policy.
  const [editedDraft, setEditedDraft] = useState<SessionModificationPolicyDraft | null>(null)
  const [selectedMemberKeys, setSelectedMemberKeys] = useState<string[]>([])
  const [selectedTools, setSelectedTools] = useState<AgentTool[]>([])
  const [saveError, setSaveError] = useState('')
  const draft = editedDraft ?? baseDraft
  const updateDraft = (updater: (current: SessionModificationPolicyDraft) => SessionModificationPolicyDraft) => {
    setEditedDraft((current) => updater(current ?? baseDraft ?? sessionPolicyDraftFrom(existing)))
  }

  const declared = members.data?.declared ?? []
  const eligibleDeclared = draft ? defaultApprovalMemberOptions(declared, context, []) : []
  const eligibleOptions = draft ? defaultApprovalMemberOptions(declared, context, draft.members) : []
  const selectedOptions = eligibleOptions.filter((option) => selectedMemberKeys.includes(option.key))
  const selectedKinds = selectedOptions.map((option) => option.kind)
  const allowedTools = draft?.allowedTools ?? []
  const availableTools = defaultApprovalToolsForKinds(selectedKinds, allowedTools)
  const draftError = draft ? sessionPolicyDraftError(draft, context) : ''
  const rejectChosen = draft?.defaultAction === 'Reject'
  const memberStagingDisabled = rejectChosen || members.isLoading || members.isError

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ['agent', 'modification-policies'] })

  const save = useMutation({
    mutationFn: (spec: AgentModificationPolicySpec) =>
      existing ? api.updateModificationPolicy(existing.metadata.name, spec) : api.createModificationPolicy(spec),
    onSuccess: () => {
      invalidate()
      void message.success(existing ? '会话审批策略已更新' : '会话审批策略已创建')
      onClose()
    },
    onError: (error) => setSaveError(userFacingError(error)),
  })

  const remove = useMutation({
    mutationFn: () => {
      if (!existing) return Promise.reject(new Error('缺少要删除的会话策略'))
      return api.deleteModificationPolicy(existing.metadata.name)
    },
    onSuccess: () => {
      invalidate()
      void message.success('已删除会话审批策略')
      onClose()
    },
    onError: (error) => setSaveError(userFacingError(error)),
  })

  const close = () => {
    if (save.isPending || remove.isPending) return
    onClose()
  }

  const refreshMembers = () => {
    void members.refetch()
  }

  const changeMembers = (keys: string[]) => {
    setSelectedMemberKeys(keys)
    const kinds = eligibleOptions.filter((option) => keys.includes(option.key)).map((option) => option.kind)
    const available = defaultApprovalToolsForKinds(kinds, allowedTools)
    setSelectedTools((current) => {
      const kept = current.filter((tool) => available.includes(tool))
      return kept.length ? kept : available
    })
  }

  const changeAllowedTools = (tools: AgentTool[]) => {
    updateDraft((current) => ({ ...current, allowedTools: tools }))
    const available = defaultApprovalToolsForKinds(selectedKinds, tools)
    setSelectedTools((current) => {
      const kept = current.filter((tool) => available.includes(tool))
      return kept.length ? kept : available
    })
  }

  const addMembers = () => {
    if (!draft || rejectChosen) return
    const chosen = eligibleOptions.filter((option) => selectedMemberKeys.includes(option.key))
    const tools = selectedTools.filter((tool) => availableTools.includes(tool))
    if (!chosen.length || !tools.length) return
    const added: AgentModificationDefaultApprovedMember[] = chosen.map((option) => ({
      cluster: option.cluster,
      namespace: option.namespace,
      kind: option.kind,
      name: option.name,
      // A new entry leaves the UID to the backend, which resolves the live
      // declared member and returns the bound UID; existing entries keep theirs.
      uid: '',
      tools: [...tools],
    }))
    updateDraft((current) => ({ ...current, members: [...current.members, ...added] }))
    setSelectedMemberKeys([])
    setSelectedTools([])
  }

  const removeMember = (member: AgentModificationDefaultApprovedMember) => {
    const key = defaultApprovalMemberKey(member)
    updateDraft((current) => ({ ...current, members: current.members.filter((entry) => defaultApprovalMemberKey(entry) !== key) }))
  }

  const submit = () => {
    if (!draft || save.isPending || remove.isPending) return
    if (draftError) {
      setSaveError(draftError)
      return
    }
    setSaveError('')
    save.mutate(sessionPolicySpecFromDraft(draft, context))
  }

  const memberOptions = eligibleOptions.map((option) => ({ value: option.key, label: option.label }))
  const toolOptions = MODIFICATION_TOOL_OPTIONS.filter((option) => availableTools.includes(option.value as AgentTool)).map((option) => ({
    value: option.value,
    label: option.label,
  }))

  const emptyMembersText = rejectChosen
    ? '默认处理为立即拒绝时不能配置默认审批组员；如需按组员放行，请改回人工审批。'
    : members.isLoading
      ? '正在读取已声明成员…'
      : declared.length === 0
        ? '该资源组还没有已声明的组成员；请先到资源组页面添加成员。'
        : eligibleDeclared.length === 0
          ? '该资源组没有已声明的可默认审批工作负载成员（仅支持 Deployment、StatefulSet、DaemonSet）。'
          : eligibleOptions.length === 0 && draft?.members.length
            ? '所有已声明的可审批工作负载成员都已添加。'
            : '尚未配置默认审批组员；未命中默认审批的修改申请仍按人工审批流程处理。'

  const memberToolHint = rejectChosen
    ? '立即拒绝优先于默认审批，不能同时配置默认审批组员。'
    : selectedKinds.length === 0
      ? '先选择组员，再确认默认审批工具。'
      : availableTools.length === 0
        ? '当前「允许的修改工具」与所选组员不兼容，无法添加；请调整允许工具或选择其他组员。'
        : [
            '默认选中所选组员共同支持的全部工具，可按需取消。',
            selectedKinds.includes('DaemonSet') ? 'DaemonSet 不支持「调整工作负载副本数」，工具列表已排除。' : '',
            allowedTools.length ? '工具已按「允许的修改工具」收窄。' : '',
          ]
            .filter(Boolean)
            .join(' ')

  const loadingInitial = !draft && policies.isPending
  const loadFailed = !draft && policies.isError

  return (
    <Modal
      open
      title={`会话审批策略 · ${session.metadata.name}`}
      onCancel={close}
      closable={!save.isPending && !remove.isPending}
      mask={{ closable: !save.isPending && !remove.isPending }}
      keyboard={!save.isPending && !remove.isPending}
      width={780}
      destroyOnHidden
      data-test="session-policy-dialog"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            {existing ? (
              <Popconfirm
                title="删除当前会话的审批策略？"
                description={
                  <div>
                    删除后本会话的默认审批组员、允许工具与决策时限全部失效，修改申请恢复人工审批流程；管理员保护策略仍继续生效。
                    <div className="mt-1 break-all">
                      策略：<Typography.Text code>{existing.metadata.name}</Typography.Text>
                    </div>
                  </div>
                }
                okText="确认删除"
                cancelText="取消"
                onConfirm={() => remove.mutate()}
              >
                <Button
                  danger
                  icon={<Trash2 size={14} />}
                  loading={remove.isPending}
                  disabled={save.isPending}
                  data-test="delete-session-policy"
                >
                  删除策略
                </Button>
              </Popconfirm>
            ) : null}
          </div>
          <Space>
            <Button disabled={save.isPending || remove.isPending} onClick={close}>
              取消
            </Button>
            <Button
              type="primary"
              loading={save.isPending}
              disabled={!draft || Boolean(draftError) || remove.isPending}
              data-test="save-session-policy"
              onClick={submit}
            >
              保存策略
            </Button>
          </Space>
        </div>
      }
    >
      {loadingInitial ? (
        <LoadingState text="正在读取会话审批策略" />
      ) : loadFailed ? (
        <Alert
          type="error"
          showIcon
          title="会话审批策略加载失败"
          description={`${userFacingError(policies.error)}。请刷新后重试，避免在未知现有策略的情况下创建重复配置。`}
          action={
            <Button size="small" loading={policies.isFetching} onClick={() => void policies.refetch()}>
              重试
            </Button>
          }
        />
      ) : draft ? (
        <div className="flex flex-col gap-4">
          <Alert
            type="info"
            showIcon
            icon={<ShieldCheck size={14} />}
            title="每个会话的审批策略独立生效"
            description="这里的配置只影响当前会话。命中默认审批的修改申请会跳过所有者同意与管理员审批，以会话所有者身份执行一次绑定写入，但仍校验组成员资格、目标 UID 与实时集群 RBAC；管理员保护策略中的立即拒绝、允许工具与更短期限始终优先。其他组员或其他工具仍按人工审批流程处理。"
          />
          <div className="flex flex-wrap items-center gap-2 text-xs text-ink-weak">
            <span>
              会话 <Typography.Text code>{session.metadata.name}</Typography.Text>
            </span>
            <span>
              · 所有者 <Typography.Text code>{context.owner || '—'}</Typography.Text>
            </span>
            <span>
              · 范围 <Typography.Text code>{context.namespace}</Typography.Text>
            </span>
            {existing ? (
              <Tag color={toneTagColor('info')} className="ml-1">
                已有策略 <Typography.Text code>{existing.metadata.name}</Typography.Text>
              </Tag>
            ) : (
              <Tag className="ml-1">尚未保存</Tag>
            )}
          </div>
          {!context.owner || !context.uid ? (
            <Alert
              type="warning"
              showIcon
              title="会话信息不完整，暂时无法保存审批策略"
              description="会话策略必须绑定到所有者与具体会话 UID；请关闭后刷新会话列表再试。"
            />
          ) : null}
          <div>
            <Typography.Text strong>默认处理</Typography.Text>
            <div className="mt-2">
              <Segmented
                block
                aria-label="默认处理"
                value={draft.defaultAction}
                options={[
                  { value: 'Manual', label: '人工审批（默认）' },
                  { value: 'Reject', label: '立即拒绝' },
                ]}
                onChange={(value) => updateDraft((current) => ({ ...current, defaultAction: value as 'Manual' | 'Reject' }))}
              />
            </div>
            <div className="mt-1 text-xs text-ink-weak">
              {rejectChosen
                ? '立即拒绝该会话内的修改申请，不进入默认审批或人工审批；如需按组员放行，请改回人工审批。'
                : '未命中默认审批的修改申请仍先由所有者同意，再由目标范围管理员完成最终审批；默认处理为人工审批时不会自动同意。'}
            </div>
          </div>
          <div>
            <label htmlFor="session-policy-timeout">
              <Typography.Text strong>决策时限（可选）</Typography.Text>
            </label>
            <Input
              id="session-policy-timeout"
              aria-label="决策时限"
              className="mt-2"
              placeholder="例如 10m、1h；留空使用默认 15 分钟"
              value={draft.decisionTimeout}
              onChange={(event) => updateDraft((current) => ({ ...current, decisionTimeout: event.target.value }))}
            />
            <div className="mt-1 text-xs text-ink-weak">
              格式如 1m、10m、1h，可选 1 分钟–24 小时；留空使用平台默认 15 分钟。比 15 分钟更长的值不会放宽平台默认期限，超时后申请进入
              TimedOut。
            </div>
          </div>
          <div>
            <Typography.Text strong>允许的修改工具（可选）</Typography.Text>
            <Select
              id="session-policy-allowed-tools"
              className="mt-2 w-full"
              mode="multiple"
              aria-label="允许的修改工具"
              allowClear
              placeholder="留空表示不额外限制（仍受管理员保护策略与平台工具清单约束）"
              value={draft.allowedTools}
              options={MODIFICATION_TOOL_OPTIONS.map((option) => ({ value: option.value, label: option.label }))}
              onChange={(tools) => changeAllowedTools(tools as AgentTool[])}
            />
            <div className="mt-1 text-xs text-ink-weak">
              选中后，本会话的修改申请与默认审批组员只能使用这些工具；默认审批组员另受其工作负载类型约束（DaemonSet
              不支持调整副本数）。管理员保护策略仍会进一步取交集。
            </div>
          </div>
          <div className="rounded-md border border-line-soft p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <Typography.Text strong>默认审批组员</Typography.Text>
                <div className="mt-1 text-xs text-ink-weak">
                  仅可选择该资源组中已声明的工作负载成员（Deployment、StatefulSet、DaemonSet）。命中后跳过人工审批，以所有者身份执行一次；仍校验成员资格、目标
                  UID 与实时 RBAC。
                </div>
              </div>
              <Button
                size="small"
                icon={<RefreshCw size={13} />}
                loading={members.isFetching}
                onClick={refreshMembers}
                data-test="refresh-session-policy-members"
              >
                刷新组成员
              </Button>
            </div>
            {members.isError ? (
              <Alert
                className="mt-3"
                type="warning"
                showIcon
                title="已声明成员加载失败"
                description={`${userFacingError(members.error)}。已保存的默认审批组员仍可移除；成员列表恢复后可继续添加新组员。`}
              />
            ) : null}
            <div className="mt-3 grid gap-3">
              <div>
                <label htmlFor="session-policy-member-select">
                  <Typography.Text strong>选择组成员</Typography.Text>
                </label>
                <Select
                  id="session-policy-member-select"
                  className="mt-2 w-full"
                  mode="multiple"
                  aria-label="选择默认审批组员"
                  allowClear
                  showSearch
                  optionFilterProp="label"
                  disabled={memberStagingDisabled}
                  placeholder={
                    rejectChosen
                      ? '立即拒绝时不能配置默认审批组员'
                      : members.isLoading
                        ? '正在读取已声明成员…'
                        : eligibleOptions.length === 0
                          ? '没有可添加的已声明工作负载成员'
                          : '选择已声明的组成员（可多选）'
                  }
                  value={selectedMemberKeys}
                  options={memberOptions}
                  onChange={(keys) => changeMembers(keys as string[])}
                />
              </div>
              <div>
                <label htmlFor="session-policy-tool-select">
                  <Typography.Text strong>默认审批工具</Typography.Text>
                </label>
                <Select
                  id="session-policy-tool-select"
                  className="mt-2 w-full"
                  mode="multiple"
                  aria-label="默认审批工具"
                  allowClear
                  disabled={memberStagingDisabled || selectedKinds.length === 0 || availableTools.length === 0}
                  placeholder={
                    selectedKinds.length === 0
                      ? '先选择组员'
                      : availableTools.length === 0
                        ? '当前允许工具与所选组员不兼容'
                        : '选择默认审批工具'
                  }
                  value={selectedTools}
                  options={toolOptions}
                  onChange={(tools) => setSelectedTools(tools as AgentTool[])}
                />
                <div className="mt-1 text-xs text-ink-weak" data-test="session-policy-tool-hint">
                  {memberToolHint}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  icon={<Plus size={14} />}
                  data-test="add-session-policy-members"
                  disabled={memberStagingDisabled || selectedOptions.length === 0 || selectedTools.length === 0}
                  onClick={addMembers}
                >
                  添加默认审批组员
                </Button>
                {!rejectChosen && selectedOptions.length > 0 && selectedTools.length === 0 ? (
                  <Typography.Text type="warning">请至少选择一个默认审批工具</Typography.Text>
                ) : null}
              </div>
            </div>
            <div className="mt-3" data-test="session-policy-members">
              <Table<AgentModificationDefaultApprovedMember>
                rowKey={(member) => defaultApprovalMemberKey(member)}
                dataSource={draft.members}
                pagination={false}
                size="small"
                locale={{ emptyText: emptyMembersText }}
                columns={[
                  {
                    title: '默认审批组员',
                    key: 'member',
                    render: (_, member) => (
                      <div className="min-w-0">
                        <Typography.Text strong>
                          {member.kind} / {member.name}
                        </Typography.Text>
                        <div className="mt-1 break-all text-xs text-ink-weak">
                          {member.cluster} / {member.namespace}
                        </div>
                        <div className="mt-1 break-all text-xs text-ink-weak">
                          {member.uid ? `UID ${member.uid}` : 'UID 在保存时由服务端按已声明成员解析'}
                        </div>
                      </div>
                    ),
                  },
                  {
                    title: '默认审批工具',
                    key: 'tools',
                    render: (_, member) => (
                      <div className="flex flex-wrap gap-1">
                        {member.tools.map((tool) => (
                          <Tag key={tool}>{modificationToolLabel(tool)}</Tag>
                        ))}
                      </div>
                    ),
                  },
                  {
                    title: '操作',
                    key: 'actions',
                    width: 90,
                    render: (_, member) => {
                      const memberError = modificationDefaultApprovedMemberError(member, draft.allowedTools)
                      return (
                        <Button
                          size="small"
                          type="link"
                          danger
                          icon={<Trash2 size={12} />}
                          data-test={`remove-session-policy-member-${member.kind}-${member.name}`}
                          disabled={save.isPending || remove.isPending}
                          title={memberError || undefined}
                          onClick={() => removeMember(member)}
                        >
                          移除
                        </Button>
                      )
                    },
                  },
                ]}
              />
            </div>
          </div>
          {draftError ? (
            <Alert type="error" showIcon data-test="session-policy-error" title="当前配置无法保存" description={draftError} />
          ) : null}
          {saveError ? (
            <Alert type="error" showIcon data-test="session-policy-save-error" title="保存或删除未完成" description={saveError} />
          ) : null}
          <div className="text-xs text-ink-weak">
            {existing
              ? '保存会整体替换当前策略：移除的默认审批组员、清空的允许工具或决策时限都不会保留。'
              : '保存后立即对当前会话后续提交的修改申请生效；默认处理为人工审批时不会自动同意。'}
          </div>
        </div>
      ) : null}
    </Modal>
  )
}
