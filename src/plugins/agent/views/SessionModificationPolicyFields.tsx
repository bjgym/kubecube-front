import { useQuery } from '@tanstack/react-query'
import { Alert, Button, Collapse, Input, Segmented, Select, Table, Tag, Typography } from 'antd'
import { Plus, RefreshCw, SlidersHorizontal, Trash2 } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import type { AgentApi } from '@/api/agent'
import {
  MODIFICATION_KIND_OPTIONS,
  MODIFICATION_TOOL_OPTIONS,
  modificationDefaultApprovedMemberError,
  modificationToolLabel,
  modificationToolsForKind,
} from '@/domain/agent-modification'
import {
  defaultApprovalMemberKey,
  defaultApprovalMemberOptions,
  defaultApprovalToolsForKinds,
  type SessionModificationPolicyDraft,
} from '@/domain/agent-session-policy'
import type { AgentModificationDefaultApprovedMember, AgentTool } from '@/types/agent'
import { userFacingError } from '../../shared'

function hasAdvancedPolicy(draft: SessionModificationPolicyDraft): boolean {
  return (
    draft.defaultAction === 'Reject' || Boolean(draft.decisionTimeout.trim()) || draft.allowedTools.length > 0 || draft.members.length > 0
  )
}

/**
 * The editable fields of a session's embedded default-approval policy.
 *
 * The basic decision is per resource type: a kind left at "需要审批" follows
 * the normal owner-consent and authority-approval path, while an
 * "免审批" kind is standing-pre-approved by the session policy and still runs
 * one bound write as the owner with live membership and RBAC checks. Specific
 * declared members, tool restrictions and the timeout are advanced overrides
 * for the cases a resource-type switch cannot express.
 *
 * Shared by the session-row editor and the create/clone/rebuild dialog so the
 * two surfaces cannot drift.
 */
export function SessionModificationPolicyFields({
  api,
  groupName,
  namespace,
  cluster,
  draft,
  onChange,
  disabled = false,
  draftError = '',
  advancedExtra,
}: {
  api: AgentApi
  groupName: string
  namespace: string
  cluster: string
  draft: SessionModificationPolicyDraft
  onChange: (updater: (current: SessionModificationPolicyDraft) => SessionModificationPolicyDraft) => void
  disabled?: boolean
  draftError?: string
  /** Extra advanced controls rendered above the advanced fields (for example inheritance on create). */
  advancedExtra?: ReactNode
}) {
  const [selectedMemberKeys, setSelectedMemberKeys] = useState<string[]>([])
  const [selectedTools, setSelectedTools] = useState<AgentTool[]>([])
  const [advancedOpen, setAdvancedOpen] = useState(() => hasAdvancedPolicy(draft))

  const members = useQuery({
    queryKey: ['agent', 'members', cluster, namespace, groupName],
    queryFn: () => api.listMembers(namespace, groupName, cluster),
    retry: false,
  })

  const memberRows = useMemo(() => [...(members.data?.declared ?? []), ...(members.data?.derived ?? [])], [members.data])
  const autoApprovedKinds = draft.autoApprovedKinds
  const eligibleDeclared = useMemo(
    () =>
      defaultApprovalMemberOptions(memberRows, { cluster, namespace }, []).filter(
        (option) => !autoApprovedKinds.includes(option.kind as SessionModificationPolicyDraft['autoApprovedKinds'][number]),
      ),
    [memberRows, cluster, namespace, autoApprovedKinds],
  )
  const eligibleOptions = useMemo(
    () =>
      defaultApprovalMemberOptions(memberRows, { cluster, namespace }, draft.members).filter(
        (option) => !autoApprovedKinds.includes(option.kind as SessionModificationPolicyDraft['autoApprovedKinds'][number]),
      ),
    [memberRows, cluster, namespace, draft.members, autoApprovedKinds],
  )
  const selectedOptions = eligibleOptions.filter((option) => selectedMemberKeys.includes(option.key))
  const selectedKinds = selectedOptions.map((option) => option.kind)
  const availableTools = defaultApprovalToolsForKinds(selectedKinds, draft.allowedTools)
  const rejectChosen = draft.defaultAction === 'Reject'
  const memberStagingDisabled = disabled || rejectChosen || members.isLoading || members.isError

  const refreshMembers = () => {
    void members.refetch()
  }

  const setKindApproval = (kind: SessionModificationPolicyDraft['autoApprovedKinds'][number], auto: boolean) => {
    // A Reject policy cannot keep auto-approved types, but an existing type
    // switch must remain removable while Reject is selected.
    if (rejectChosen && auto) return
    onChange((current) => ({
      ...current,
      autoApprovedKinds: auto
        ? current.autoApprovedKinds.includes(kind)
          ? current.autoApprovedKinds
          : [...current.autoApprovedKinds, kind]
        : current.autoApprovedKinds.filter((entry) => entry !== kind),
      members: auto ? current.members.filter((member) => member.kind !== kind) : current.members,
    }))
  }

  const changeDefaultAction = (value: 'Manual' | 'Reject') => {
    onChange((current) => ({ ...current, defaultAction: value }))
  }

  const changeMembers = (keys: string[]) => {
    setSelectedMemberKeys(keys)
    const kinds = eligibleOptions.filter((option) => keys.includes(option.key)).map((option) => option.kind)
    const available = defaultApprovalToolsForKinds(kinds, draft.allowedTools)
    setSelectedTools((current) => {
      const kept = current.filter((tool) => available.includes(tool))
      return kept.length ? kept : available
    })
  }

  const changeAllowedTools = (tools: AgentTool[]) => {
    onChange((current) => ({ ...current, allowedTools: tools }))
    const available = defaultApprovalToolsForKinds(selectedKinds, tools)
    setSelectedTools((current) => {
      const kept = current.filter((tool) => available.includes(tool))
      return kept.length ? kept : available
    })
  }

  const addMembers = () => {
    if (rejectChosen) return
    const chosen = eligibleOptions.filter((option) => selectedMemberKeys.includes(option.key))
    const tools = selectedTools.filter((tool) => availableTools.includes(tool))
    if (!chosen.length || !tools.length) return
    const added: AgentModificationDefaultApprovedMember[] = chosen.map((option) => ({
      cluster: option.cluster,
      namespace: option.namespace,
      kind: option.kind,
      name: option.name,
      uid: '',
      tools: [...tools],
    }))
    onChange((current) => ({ ...current, members: [...current.members, ...added] }))
    setSelectedMemberKeys([])
    setSelectedTools([])
  }

  const removeMember = (member: AgentModificationDefaultApprovedMember) => {
    const key = defaultApprovalMemberKey(member)
    onChange((current) => ({ ...current, members: current.members.filter((entry) => defaultApprovalMemberKey(entry) !== key) }))
  }

  const memberOptions = eligibleOptions.map((option) => ({ value: option.key, label: option.label }))
  const toolOptions = MODIFICATION_TOOL_OPTIONS.filter((option) => availableTools.includes(option.value as AgentTool)).map((option) => ({
    value: option.value,
    label: option.label,
  }))

  const emptyMembersText = rejectChosen
    ? '默认处理为立即拒绝时不能配置默认审批组员；如需按具体资源放行，请改回人工审批。'
    : members.isLoading
      ? '正在读取组成员…'
      : memberRows.length === 0
        ? '该资源组还没有组成员；请先在资源组页面添加一个成员。'
        : eligibleDeclared.length === 0
          ? autoApprovedKinds.length > 0
            ? '可用的组成员都已由上面的资源类型免审批覆盖，或已添加到下方列表。'
            : '该资源组没有可配置的工作负载成员（仅支持 Deployment、StatefulSet、DaemonSet）。'
          : eligibleOptions.length === 0 && draft.members.length
            ? '所有可单独配置的成员都已添加。'
            : '未配置具体资源审批权限；未命中资源类型规则或具体资源的修改申请按正常人工审批流程处理。'

  const memberToolHint = rejectChosen
    ? '立即拒绝优先于所有默认审批，不能同时配置默认审批组员。'
    : selectedKinds.length === 0
      ? '先选择具体资源，再确认默认审批工具。'
      : availableTools.length === 0
        ? '当前「允许的修改工具」与所选资源类型不兼容，无法添加；请调整允许工具或选择其他资源。'
        : [
            '默认选中所选资源共同支持的全部工具，可按需取消。',
            selectedKinds.includes('DaemonSet') ? 'DaemonSet 不支持「调整工作负载副本数」，工具列表已排除。' : '',
            draft.allowedTools.length ? '工具已按「允许的修改工具」收窄。' : '',
          ]
            .filter(Boolean)
            .join(' ')

  const advancedSummary = hasAdvancedPolicy(draft)
    ? [
        draft.defaultAction === 'Reject' ? '立即拒绝' : '',
        draft.members.length ? `具体资源 ${draft.members.length} 项` : '',
        draft.allowedTools.length ? `允许工具 ${draft.allowedTools.length} 项` : '',
        draft.decisionTimeout.trim() ? `时限 ${draft.decisionTimeout.trim()}` : '',
      ]
        .filter(Boolean)
        .join(' · ')
    : '未配置'

  return (
    <div className="flex flex-col gap-4">
      <div data-test="session-policy-kinds">
        <Typography.Text strong>按资源类型审批</Typography.Text>
        <div className="mt-1 text-xs text-ink-weak">
          选择每类工作负载修改申请的处理方式。设为「免审批」时，命中该类型的申请跳过所有者同意与管理员审批，以会话所有者身份执行一次绑定写入；仍实时校验资源组声明成员资格、目标
          UID 与所有者 RBAC。未列出的类型按「需要审批」处理。
        </div>
        <Table
          className="mt-2"
          rowKey="kind"
          size="small"
          pagination={false}
          dataSource={MODIFICATION_KIND_OPTIONS}
          data-test="session-policy-kind-table"
          columns={[
            {
              title: '资源类型',
              key: 'kind',
              render: (_, option) => (
                <div className="min-w-0">
                  <Typography.Text strong>{option.label}</Typography.Text>
                  <div className="mt-0.5 text-xs text-ink-weak">{option.hint}</div>
                </div>
              ),
            },
            {
              title: '支持的修改工具',
              key: 'tools',
              width: 260,
              render: (_, option) => (
                <div className="flex flex-wrap gap-1">
                  {modificationToolsForKind(option.kind).map((tool) => (
                    <Tag key={tool}>{modificationToolLabel(tool)}</Tag>
                  ))}
                </div>
              ),
            },
            {
              title: '审批方式',
              key: 'approval',
              width: 180,
              render: (_, option) => (
                <Segmented
                  size="small"
                  aria-label={`${option.kind} 审批方式`}
                  data-test={`session-policy-kind-${option.kind}`}
                  value={draft.autoApprovedKinds.includes(option.kind) ? 'auto' : 'manual'}
                  disabled={disabled}
                  options={[
                    { value: 'manual', label: '需要审批' },
                    { value: 'auto', label: '免审批', disabled: rejectChosen },
                  ]}
                  onChange={(value) => setKindApproval(option.kind, value === 'auto')}
                />
              ),
            },
          ]}
        />
        {rejectChosen ? (
          <div className="mt-1 text-xs text-ink-weak">默认处理为「立即拒绝」时，所有资源类型都直接拒绝，不能配置免审批。</div>
        ) : null}
      </div>

      <Collapse
        activeKey={advancedOpen ? ['advanced'] : []}
        onChange={(keys) => setAdvancedOpen(Array.isArray(keys) ? keys.includes('advanced') : keys === 'advanced')}
        items={[
          {
            key: 'advanced',
            label: (
              <span className="inline-flex items-center gap-2">
                <SlidersHorizontal size={14} />
                <Typography.Text strong>高级设置</Typography.Text>
                <Typography.Text type="secondary" className="text-xs">
                  {advancedSummary}
                </Typography.Text>
              </span>
            ),
            children: (
              <div className="flex flex-col gap-4">
                {advancedExtra}
                <div>
                  <Typography.Text strong>未命中类型规则时的默认处理</Typography.Text>
                  <div className="mt-2">
                    <Segmented
                      block
                      aria-label="默认处理"
                      value={draft.defaultAction}
                      disabled={disabled}
                      options={[
                        { value: 'Manual', label: '人工审批（默认）' },
                        { value: 'Reject', label: '立即拒绝' },
                      ]}
                      onChange={(value) => changeDefaultAction(value as 'Manual' | 'Reject')}
                    />
                  </div>
                  <div className="mt-1 text-xs text-ink-weak">
                    {rejectChosen
                      ? '立即拒绝该会话内的修改申请，不进入类型规则或人工审批；如需按资源类型或具体资源放行，请改回人工审批。'
                      : '选择人工审批时，未命中类型免审批与具体资源配置的申请仍先由所有者同意，再由目标范围管理员完成最终审批。'}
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
                    disabled={disabled}
                    placeholder="例如 10m、1h；留空使用默认 15 分钟"
                    value={draft.decisionTimeout}
                    onChange={(event) => onChange((current) => ({ ...current, decisionTimeout: event.target.value }))}
                  />
                  <div className="mt-1 text-xs text-ink-weak">
                    格式如 1m、10m、1h，可选 1 分钟–24 小时；留空使用平台默认 15 分钟。比 15
                    分钟更长的值不会放宽平台默认期限，超时后申请进入 TimedOut。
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
                    disabled={disabled}
                    placeholder="留空表示不额外限制（仍受平台工具清单约束）"
                    value={draft.allowedTools}
                    options={MODIFICATION_TOOL_OPTIONS.map((option) => ({ value: option.value, label: option.label }))}
                    onChange={(tools) => changeAllowedTools(tools as AgentTool[])}
                  />
                  <div className="mt-1 text-xs text-ink-weak">
                    选中后，本会话的修改申请、类型免审批与具体资源默认审批只能使用这些工具。资源类型自身仍有约束（DaemonSet
                    不支持调整副本数）。
                  </div>
                </div>
                <div className="rounded-md border border-line-soft p-3" data-test="session-policy-specific">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <Typography.Text strong>具体资源审批权限（可选）</Typography.Text>
                      <div className="mt-1 text-xs text-ink-weak">
                        仅需为个别资源单独放行时配置，例如只为 shop-web
                        的扩容免审批。可选择该资源组中的工作负载成员（Deployment、StatefulSet、DaemonSet），环境锚点下随锚点自动纳入的资源也会列在这里；已设为资源类型免审批的类型无需再单独添加。
                      </div>
                    </div>
                    <Button
                      size="small"
                      icon={<RefreshCw size={13} />}
                      loading={members.isFetching}
                      disabled={disabled}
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
                      title="组成员加载失败"
                      description={`${userFacingError(members.error)}。已保存的具体资源仍可移除；成员列表恢复后可继续添加。`}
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
                            ? '立即拒绝时不能配置具体资源'
                            : members.isLoading
                              ? '正在读取组成员…'
                              : eligibleOptions.length === 0
                                ? '没有可添加的工作负载成员'
                                : '选择组成员（可多选）'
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
                        添加具体资源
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
                          title: '具体资源',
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
                                {member.uid ? `UID ${member.uid}` : 'UID 在保存时由服务端按组成员解析'}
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
                                disabled={disabled}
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
              </div>
            ),
          },
        ]}
      />
      {draftError ? (
        <Alert type="error" showIcon data-test="session-policy-error" title="当前配置无法保存" description={draftError} />
      ) : null}
    </div>
  )
}
