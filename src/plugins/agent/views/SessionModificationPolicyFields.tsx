import { useMessage } from '@/shell/i18n/messages'
import { useQuery } from '@tanstack/react-query'
import { Alert, Button, Input, Segmented, Select, Table, Tag, Typography } from 'antd'
import { Plus, RefreshCw, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { AgentApi } from '@/api/agent'
import { MODIFICATION_TOOL_OPTIONS, modificationDefaultApprovedMemberError, modificationToolLabel } from '@/domain/agent-modification'
import {
  defaultApprovalMemberKey,
  defaultApprovalMemberOptions,
  defaultApprovalToolsForKinds,
  type SessionModificationPolicyDraft,
} from '@/domain/agent-session-policy'
import type { AgentModificationDefaultApprovedMember, AgentTool } from '@/types/agent'
import { userFacingError } from '../../shared'

/**
 * The editable fields of a session's embedded default-approval policy.
 *
 * Shared by the session-row editor and the create/clone/rebuild dialog so the
 * two surfaces cannot drift: the same kind-aware tool filtering, member UID
 * resolution hand-off and Reject conflict apply in both.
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
}: {
  api: AgentApi
  groupName: string
  namespace: string
  cluster: string
  draft: SessionModificationPolicyDraft
  onChange: (updater: (current: SessionModificationPolicyDraft) => SessionModificationPolicyDraft) => void
  disabled?: boolean
  draftError?: string
}) {
  const msg = useMessage()

  const [selectedMemberKeys, setSelectedMemberKeys] = useState<string[]>([])
  const [selectedTools, setSelectedTools] = useState<AgentTool[]>([])

  const members = useQuery({
    queryKey: ['agent', 'members', cluster, namespace, groupName],
    queryFn: () => api.listMembers(namespace, groupName, cluster),
    retry: false,
  })

  const memberRows = useMemo(() => [...(members.data?.declared ?? []), ...(members.data?.derived ?? [])], [members.data])
  const eligibleDeclared = useMemo(
    () => defaultApprovalMemberOptions(memberRows, { cluster, namespace }, []),
    [memberRows, cluster, namespace],
  )
  const eligibleOptions = useMemo(
    () => defaultApprovalMemberOptions(memberRows, { cluster, namespace }, draft.members),
    [memberRows, cluster, namespace, draft.members],
  )
  const selectedOptions = eligibleOptions.filter((option) => selectedMemberKeys.includes(option.key))
  const selectedKinds = selectedOptions.map((option) => option.kind)
  const availableTools = defaultApprovalToolsForKinds(selectedKinds, draft.allowedTools)
  const rejectChosen = draft.defaultAction === 'Reject'
  const memberStagingDisabled = disabled || rejectChosen || members.isLoading || members.isError

  const refreshMembers = () => {
    void members.refetch()
  }

  const changeMembers = (keys: string[]) => {
    setSelectedMemberKeys(keys)
    const kinds = eligibleOptions.filter((option) => keys.includes(option.key)).map((option) => option.kind)
    const available = defaultApprovalToolsForKinds(kinds, draft.allowedTools)
    setSelectedTools((current) => {
      const kept = current.filter((tool) => available.includes(tool))
      return kept
    })
  }

  const changeAllowedTools = (tools: AgentTool[]) => {
    onChange((current) => ({ ...current, allowedTools: tools }))
    const available = defaultApprovalToolsForKinds(selectedKinds, tools)
    setSelectedTools((current) => {
      const kept = current.filter((tool) => available.includes(tool))
      return kept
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
      // A new entry leaves the UID to the backend, which resolves the live
      // declared member and returns the bound UID; existing entries keep theirs.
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
    ? msg('默认处理为立即拒绝时不能配置默认审批组员；如需按组员放行，请改回人工审批。')
    : members.isLoading
      ? msg('正在读取组成员…')
      : memberRows.length === 0
        ? msg('该资源组还没有组成员；请先在资源组页面添加一个成员。')
        : eligibleDeclared.length === 0
          ? msg('该资源组没有可默认审批的工作负载成员（仅支持 Deployment、StatefulSet、DaemonSet；环境锚点的下级资源自动属于组）。')
          : eligibleOptions.length === 0 && draft.members.length
            ? msg('所有可审批的工作负载成员都已添加。')
            : msg('尚未配置默认审批组员；未命中默认审批的修改申请仍按人工审批流程处理。')

  const memberToolHint = rejectChosen
    ? msg('立即拒绝优先于默认审批，不能同时配置默认审批组员。')
    : selectedKinds.length === 0
      ? msg('先选择组员，再确认默认审批工具。')
      : availableTools.length === 0
        ? msg('当前「允许的修改工具」与所选组员不兼容，无法添加；请调整允许工具或选择其他组员。')
        : [
            msg('默认选中所选组员共同支持的全部工具，可按需取消。'),
            selectedKinds.includes('DaemonSet') ? msg('DaemonSet 不支持「调整工作负载副本数」，工具列表已排除。') : '',
            draft.allowedTools.length ? msg('工具已按「允许的修改工具」收窄。') : '',
          ]
            .filter(Boolean)
            .join(' ')

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Typography.Text strong>{msg('默认处理')}</Typography.Text>
        <div className="mt-2">
          <Segmented
            block
            aria-label={msg('默认处理')}
            value={draft.defaultAction}
            disabled={disabled}
            options={[
              { value: 'Manual', label: msg('人工审批（默认）') },
              { value: 'Reject', label: msg('立即拒绝') },
            ]}
            onChange={(value) => onChange((current) => ({ ...current, defaultAction: value as 'Manual' | 'Reject' }))}
          />
        </div>
        <div className="mt-1 text-xs text-ink-weak">
          {rejectChosen
            ? msg('立即拒绝该会话内的修改申请，不进入默认审批或人工审批；如需按组员放行，请改回人工审批。')
            : msg('未命中默认审批的修改申请仍先由所有者同意，再由目标范围管理员完成最终审批；默认处理为人工审批时不会自动同意。')}
        </div>
      </div>
      <div>
        <label htmlFor="session-policy-timeout">
          <Typography.Text strong>{msg('决策时限（可选）')}</Typography.Text>
        </label>
        <Input
          id="session-policy-timeout"
          aria-label={msg('决策时限')}
          className="mt-2"
          disabled={disabled}
          placeholder={msg('例如 10m、1h；留空使用默认 15 分钟')}
          value={draft.decisionTimeout}
          onChange={(event) => onChange((current) => ({ ...current, decisionTimeout: event.target.value }))}
        />
        <div className="mt-1 text-xs text-ink-weak">
          {msg(
            '格式如 1m、10m、1h，可选 1 分钟–24 小时；留空使用平台默认 15 分钟。比 15 分钟更长的值不会放宽平台默认期限，超时后申请进入 TimedOut。',
          )}
        </div>
      </div>
      <div>
        <Typography.Text strong>{msg('允许的修改工具（可选）')}</Typography.Text>
        <Select
          id="session-policy-allowed-tools"
          className="mt-2 w-full"
          mode="multiple"
          aria-label={msg('允许的修改工具')}
          allowClear
          disabled={disabled}
          placeholder={msg('留空表示不额外限制（仍受管理员保护策略与平台工具清单约束）')}
          value={draft.allowedTools}
          options={MODIFICATION_TOOL_OPTIONS.map((option) => ({ value: option.value, label: option.label }))}
          onChange={(tools) => changeAllowedTools(tools as AgentTool[])}
        />
        <div className="mt-1 text-xs text-ink-weak">
          {msg(
            '选中后，本会话的修改申请与默认审批组员只能使用这些工具；默认审批组员另受其工作负载类型约束（DaemonSet 不支持调整副本数）。管理员保护策略仍会进一步取交集。',
          )}
        </div>
      </div>
      <div className="rounded-md border border-line-soft p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <Typography.Text strong>{msg('默认审批组员')}</Typography.Text>
            <div className="mt-1 text-xs text-ink-weak">
              {msg(
                '可选择该资源组中的工作负载成员（Deployment、StatefulSet、DaemonSet）：环境锚点下随锚点自动纳入的资源会列在这里。命中后跳过人工审批，以所有者身份执行一次；仍校验成员资格、目标 UID 与实时 RBAC。',
              )}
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
            {msg('刷新组成员')}
          </Button>
        </div>
        {members.isError ? (
          <Alert
            className="mt-3"
            type="warning"
            showIcon
            title={msg('组成员加载失败')}
            description={msg('{{0}}。已保存的默认审批组员仍可移除；成员列表恢复后可继续添加新组员。', userFacingError(members.error))}
          />
        ) : null}
        <div className="mt-3 grid gap-3">
          <div>
            <label htmlFor="session-policy-member-select">
              <Typography.Text strong>{msg('选择组成员')}</Typography.Text>
            </label>
            <Select
              id="session-policy-member-select"
              className="mt-2 w-full"
              mode="multiple"
              aria-label={msg('选择默认审批组员')}
              allowClear
              showSearch
              optionFilterProp="label"
              disabled={memberStagingDisabled}
              placeholder={
                rejectChosen
                  ? msg('立即拒绝时不能配置默认审批组员')
                  : members.isLoading
                    ? msg('正在读取组成员…')
                    : eligibleOptions.length === 0
                      ? msg('没有可添加的工作负载成员')
                      : msg('选择组成员（可多选）')
              }
              value={selectedMemberKeys}
              options={memberOptions}
              onChange={(keys) => changeMembers(keys as string[])}
            />
          </div>
          <div>
            <label htmlFor="session-policy-tool-select">
              <Typography.Text strong>{msg('默认审批工具')}</Typography.Text>
            </label>
            <Select
              id="session-policy-tool-select"
              className="mt-2 w-full"
              mode="multiple"
              aria-label={msg('默认审批工具')}
              allowClear
              disabled={memberStagingDisabled || selectedKinds.length === 0 || availableTools.length === 0}
              placeholder={
                selectedKinds.length === 0
                  ? msg('先选择组员')
                  : availableTools.length === 0
                    ? msg('当前允许工具与所选组员不兼容')
                    : msg('选择默认审批工具')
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
              {msg('添加默认审批组员')}
            </Button>
            {!rejectChosen && selectedOptions.length > 0 && selectedTools.length === 0 ? (
              <Typography.Text type="warning">{msg('请至少选择一个默认审批工具')}</Typography.Text>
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
                title: msg('默认审批组员'),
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
                      {member.uid ? `UID ${member.uid}` : msg('UID 在保存时由服务端按组成员解析')}
                    </div>
                  </div>
                ),
              },
              {
                title: msg('默认审批工具'),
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
                title: msg('操作'),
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
                      {msg('移除')}
                    </Button>
                  )
                },
              },
            ]}
          />
        </div>
      </div>
      {draftError ? (
        <Alert type="error" showIcon data-test="session-policy-error" title={msg('当前配置无法保存')} description={draftError} />
      ) : null}
    </div>
  )
}
