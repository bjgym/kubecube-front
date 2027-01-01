import {
  approvalKindsForCapabilities,
  compatibleApproval,
  operationsForApprovalKind,
  approvalActionsForKindOperation,
  SESSION_APPROVAL_ACTION_LABELS,
  SESSION_APPROVAL_OPERATION_LABELS,
} from '@/domain/agent-session-unified'
import type { AgentSessionApprovalAction, AgentSessionApprovalOperation } from '@/types/agent-session-unified'
import { msg, useMessage } from '@/shell/i18n/messages'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Input, Modal, Popconfirm, Segmented, Select, Space, Table, Tag, Typography, message } from 'antd'
import { Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { AgentApi } from '@/api/agent'
import { ApiError } from '@/api/http'
import {
  MODIFICATION_POLICY_SCOPE_LABELS,
  MODIFICATION_TOOL_OPTIONS,
  modificationDecisionTimeoutError,
  modificationPolicyScopeLabel,
  modificationToolLabel,
} from '@/domain/agent-modification'
import { StatusBadge, toneTagColor } from '@/shell/components/feedback.tsx'
import { Panel, PanelToolbar } from '@/shell/components/primitives.tsx'
import type {
  AgentModificationPolicy,
  AgentModificationPolicyDefaultAction,
  AgentModificationPolicyScope,
  AgentModificationPolicySpec,
  AgentTool,
} from '@/types/agent'
import type { RoleIdentities } from '@/types/api'
import { formatDate } from '@/utils/format'
import { userFacingError } from '../../shared'

/** Administrator guardrails only; session default approvals are embedded on the session row. */
type AdminPolicyScope = AgentModificationPolicyScope

interface PolicyDraft extends Pick<AgentModificationPolicySpec, 'kindRules' | 'resourceRules'> {
  scope: AdminPolicyScope
  tenant: string
  project: string
  defaultAction: AgentModificationPolicyDefaultAction
  decisionTimeout: string
  allowedTools: AgentTool[]
}

const SCOPE_ORDER: AdminPolicyScope[] = ['tenant', 'project', 'platform']

function isAdminScope(scope: AgentModificationPolicyScope): scope is AdminPolicyScope {
  return (SCOPE_ORDER as string[]).includes(scope)
}

function preferredScope(identities: RoleIdentities | undefined): AdminPolicyScope {
  if (identities?.platformAdmin) return 'platform'
  if (identities?.tenantAdmin) return 'tenant'
  if (identities?.projectAdmin) return 'project'
  return 'tenant'
}

/** The tenant/project/platform guardrail scopes this caller may manage. */
function scopeOptionsFor(identities: RoleIdentities | undefined, translate: typeof msg): Array<{ value: AdminPolicyScope; label: string }> {
  const available = new Set<AdminPolicyScope>()
  if (identities?.tenantAdmin) available.add('tenant')
  if (identities?.projectAdmin) available.add('project')
  if (identities?.platformAdmin) available.add('platform')
  return SCOPE_ORDER.filter((scope) => available.has(scope)).map((scope) => ({
    value: scope,
    label: translate('{{0}}策略', MODIFICATION_POLICY_SCOPE_LABELS[scope]),
  }))
}

function draftForCreate(identities: RoleIdentities | undefined, tenant: string, project: string): PolicyDraft {
  return {
    scope: preferredScope(identities),
    tenant,
    project,
    defaultAction: 'Manual',
    decisionTimeout: '',
    allowedTools: [],
  }
}

function draftFromPolicy(policy: AgentModificationPolicy): PolicyDraft {
  return {
    kindRules: policy.spec.kindRules?.map((r) => ({ ...r, action: compatibleApproval(r.action, r.kind) })),
    resourceRules: policy.spec.resourceRules?.map((r) => ({ ...r, action: compatibleApproval(r.action, r.kind) })),
    scope: isAdminScope(policy.spec.scope) ? policy.spec.scope : preferredScope(undefined),
    tenant: policy.spec.tenant || '',
    project: policy.spec.project || '',
    defaultAction: policy.spec.defaultAction || 'Manual',
    decisionTimeout: policy.spec.decisionTimeout || '',
    allowedTools: policy.spec.allowedTools || [],
  }
}

function draftToSpec(draft: PolicyDraft): AgentModificationPolicySpec {
  const spec: AgentModificationPolicySpec = {
    scope: draft.scope,
    defaultAction: draft.defaultAction,
  }
  if (draft.scope === 'tenant') spec.tenant = draft.tenant.trim()
  if (draft.scope === 'project') spec.project = draft.project.trim()
  const timeout = draft.decisionTimeout.trim()
  if (timeout) spec.decisionTimeout = timeout
  if (draft.allowedTools.length) spec.allowedTools = draft.allowedTools
  if (draft.kindRules?.length) spec.kindRules = draft.kindRules
  if (draft.resourceRules?.length) spec.resourceRules = draft.resourceRules
  return spec
}

function draftIdentityError(draft: PolicyDraft): string {
  if (draft.scope === 'tenant' && !draft.tenant.trim()) return msg('请填写租户名称。')
  if (draft.scope === 'project' && !draft.project.trim()) return msg('请填写项目名称。')
  return modificationDecisionTimeoutError(draft.decisionTimeout)
}

/**
 * Administrator guardrail policies the caller may manage.
 *
 * These are only the tenant, project and platform scopes. They can only
 * tighten the default deny-by-timeout flow: Reject wins, allowed tools
 * intersect and the shortest timeout wins. Session policies (including their
 * default-approved members and tools) are configured from each session row,
 * so they are filtered out of this administrator list even when the server
 * returns them beside the guardrails. The console never combines policies
 * itself and never claims a policy can loosen a rule.
 */
export function ModificationPoliciesView({
  api,
  identities,
  tenant = '',
  project = '',
}: {
  api: AgentApi
  identities?: RoleIdentities
  tenant?: string
  project?: string
}) {
  const msg = useMessage()

  const queryClient = useQueryClient()
  const [editing, setEditing] = useState<AgentModificationPolicy | null>(null)
  const [editorOpen, setEditorOpen] = useState(false)
  const [draft, setDraft] = useState<PolicyDraft>(() => draftForCreate(identities, tenant, project))
  const [saveError, setSaveError] = useState('')

  const policies = useQuery({
    queryKey: ['agent', 'modification-policies'],
    queryFn: () => api.listModificationPolicies(),
    retry: false,
  })

  const scopeOptions = useMemo(() => scopeOptionsFor(identities, msg), [identities, msg])
  const canCreate = scopeOptions.length > 0
  const allowedScopes = useMemo(() => new Set(scopeOptions.map((option) => option.value)), [scopeOptions])
  const rows = useMemo(() => {
    if (!canCreate) return []
    const items = (policies.data?.items ?? []).filter((policy) => isAdminScope(policy.spec.scope) && allowedScopes.has(policy.spec.scope))
    return items.sort((left, right) => {
      const leftScope = SCOPE_ORDER.indexOf(left.spec.scope as AdminPolicyScope)
      const rightScope = SCOPE_ORDER.indexOf(right.spec.scope as AdminPolicyScope)
      if (leftScope !== rightScope) return leftScope - rightScope
      return left.metadata.name.localeCompare(right.metadata.name)
    })
  }, [policies.data?.items, canCreate, allowedScopes])

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ['agent', 'modification-policies'] })

  const save = useMutation({
    mutationFn: (next: { policy: AgentModificationPolicy | null; spec: AgentModificationPolicySpec }) =>
      next.policy ? api.updateModificationPolicy(next.policy.metadata.name, next.spec) : api.createModificationPolicy(next.spec),
    onSuccess: (saved) => {
      setEditorOpen(false)
      setEditing(null)
      setSaveError('')
      invalidate()
      void message.success(msg('已保存会话审批策略（{{0}}）', modificationPolicyScopeLabel(saved.spec)))
    },
    onError: (error) => setSaveError(userFacingError(error)),
  })

  const remove = useMutation({
    mutationFn: (policy: AgentModificationPolicy) => api.deleteModificationPolicy(policy.metadata.name),
    onSuccess: () => {
      void message.success(msg('已删除会话审批策略'))
      invalidate()
    },
    onError: (error) => void message.error(userFacingError(error)),
  })

  const openCreate = () => {
    setEditing(null)
    setDraft(draftForCreate(identities, tenant, project))
    setSaveError('')
    setEditorOpen(true)
  }

  const openEdit = (policy: AgentModificationPolicy) => {
    setEditing(policy)
    setDraft(draftFromPolicy(policy))
    setSaveError('')
    setEditorOpen(true)
  }

  const closeEditor = () => {
    if (save.isPending) return
    setEditorOpen(false)
    setEditing(null)
    setSaveError('')
  }

  const submit = () => {
    if (save.isPending) return
    const identityError = draftIdentityError(draft)
    if (identityError) {
      setSaveError(identityError)
      return
    }
    setSaveError('')
    save.mutate({ policy: editing, spec: draftToSpec(draft) })
  }

  const identityRequired = draft.scope !== 'platform'
  const identityLabel = draft.scope === 'tenant' ? msg('租户名称') : draft.scope === 'project' ? msg('项目名称') : ''

  return (
    <div data-test="modification-policies">
      <Alert
        className="mb-3"
        type="info"
        showIcon
        title={msg('会话审批策略')}
        description={msg('会话默认继承管理员配置。具备相应权限的用户可以覆盖审批规则和决策时限，清空后恢复继承。')}
      />
      {policies.isError ? (
        policies.error instanceof ApiError && policies.error.status === 403 ? (
          <Alert
            className="mb-3"
            type="info"
            showIcon
            title={msg('当前身份无权管理会话审批策略')}
            description={msg('请联系相应范围的管理员设置默认审批规则。')}
          />
        ) : (
          <Alert className="mb-3" type="error" showIcon title={msg('会话审批策略加载失败')} description={userFacingError(policies.error)} />
        )
      ) : null}
      {!canCreate ? (
        <Alert
          className="mb-3"
          type="info"
          showIcon
          data-test="modification-policies-no-scope"
          title={msg('当前身份没有可管理的会话审批策略')}
          description={msg('请联系相应范围的管理员设置默认审批规则。')}
        />
      ) : null}
      <Panel>
        <PanelToolbar
          start={
            <Typography.Text type="secondary">{msg('按管理范围配置默认规则。未配置时使用人工审批，决策时限为 15 分钟。')}</Typography.Text>
          }
          end={
            <Space wrap>
              <Button icon={<RefreshCw size={14} />} loading={policies.isFetching} onClick={() => void policies.refetch()}>
                {msg('刷新')}
              </Button>
              {canCreate ? (
                <Button type="primary" icon={<Plus size={14} />} data-test="create-modification-policy" onClick={openCreate}>
                  {msg('新建审批策略')}
                </Button>
              ) : null}
            </Space>
          }
        />
        <Table<AgentModificationPolicy>
          rowKey={(policy) => policy.metadata.uid || policy.metadata.name}
          loading={policies.isLoading}
          dataSource={rows}
          pagination={false}
          size="small"
          locale={{
            emptyText: canCreate
              ? msg('尚未配置会话审批策略；默认按人工审批与 15 分钟期限处理。')
              : msg('当前身份没有可管理的会话审批策略。'),
          }}
          columns={[
            {
              title: msg('策略与范围'),
              key: 'scope',
              width: 250,
              render: (_, policy) => (
                <div className="min-w-0">
                  <Typography.Text strong>{modificationPolicyScopeLabel(policy.spec)}</Typography.Text>
                  <div className="mt-1 break-all text-xs">
                    <Typography.Text code>{policy.metadata.name}</Typography.Text>
                  </div>
                  <div className="mt-1 text-xs text-ink-weak">
                    {msg('创建于')} {formatDate(policy.metadata.creationTimestamp)}
                  </div>
                </div>
              ),
            },
            {
              title: msg('默认处理'),
              key: 'defaultAction',
              width: 130,
              render: (_, policy) =>
                policy.spec.defaultAction === 'Auto' ? (
                  <StatusBadge tone="neutral">{msg('免审批')}</StatusBadge>
                ) : policy.spec.defaultAction === 'Reject' ? (
                  <StatusBadge tone="danger">{msg('立即拒绝')}</StatusBadge>
                ) : (
                  <StatusBadge tone="neutral">{msg('人工审批')}</StatusBadge>
                ),
            },
            {
              title: msg('决策时限'),
              key: 'timeout',
              width: 120,
              render: (_, policy) => <Typography.Text>{policy.spec.decisionTimeout || msg('默认 15 分钟')}</Typography.Text>,
            },
            {
              title: msg('允许的修改工具'),
              key: 'allowedTools',
              render: (_, policy) =>
                policy.spec.allowedTools?.length ? (
                  <div className="flex flex-wrap gap-1">
                    {policy.spec.allowedTools.map((tool) => (
                      <Tag key={tool}>{modificationToolLabel(tool)}</Tag>
                    ))}
                  </div>
                ) : (
                  <Typography.Text type="secondary">{msg('不额外限制（全部申请工具）')}</Typography.Text>
                ),
            },
            {
              title: msg('操作'),
              key: 'actions',
              width: 145,
              render: (_, policy) => (
                <Space size={0}>
                  <Button
                    size="small"
                    type="link"
                    icon={<Pencil size={12} />}
                    data-test={`edit-modification-policy-${policy.metadata.name}`}
                    disabled={remove.isPending}
                    onClick={() => openEdit(policy)}
                  >
                    {msg('编辑')}
                  </Button>
                  <Popconfirm
                    title={msg('删除会话审批策略 {{0}}？', modificationPolicyScopeLabel(policy.spec))}
                    description={
                      <div>
                        {msg('删除后该保护策略立即失效，覆盖的申请按其余策略与默认流程处理。')}
                        <div className="mt-1 break-all">
                          {msg('策略：')}
                          <Typography.Text code>{policy.metadata.name}</Typography.Text>
                        </div>
                      </div>
                    }
                    okText={msg('确认删除')}
                    cancelText={msg('取消')}
                    onConfirm={() => remove.mutate(policy)}
                  >
                    <Button
                      size="small"
                      type="link"
                      danger
                      icon={<Trash2 size={12} />}
                      data-test={`delete-modification-policy-${policy.metadata.name}`}
                      loading={remove.isPending}
                    >
                      {msg('删除')}
                    </Button>
                  </Popconfirm>
                </Space>
              ),
            },
          ]}
        />
      </Panel>
      <Modal
        destroyOnHidden
        title={editing ? msg('编辑审批策略 · {{0}}', modificationPolicyScopeLabel(editing.spec)) : msg('新建审批策略')}
        open={editorOpen}
        onCancel={closeEditor}
        closable={!save.isPending}
        mask={{ closable: !save.isPending }}
        keyboard={!save.isPending}
        width={620}
        data-test="modification-policy-editor"
        footer={
          <Space>
            <Button disabled={save.isPending} onClick={closeEditor}>
              {msg('取消')}
            </Button>
            <Button type="primary" loading={save.isPending} data-test="save-modification-policy" onClick={submit}>
              {msg('保存策略')}
            </Button>
          </Space>
        }
      >
        <div className="flex flex-col gap-4">
          <div>
            <Typography.Text strong>{msg('适用范围')}</Typography.Text>
            <Select
              id="modification-policy-scope"
              className="mt-2 w-full"
              aria-label={msg('策略范围')}
              value={draft.scope}
              disabled={Boolean(editing)}
              options={scopeOptions}
              onChange={(scope) =>
                setDraft((current) => ({
                  ...current,
                  scope: scope as AdminPolicyScope,
                  tenant: current.tenant || tenant,
                  project: current.project || project,
                }))
              }
            />
            <div className="mt-1 text-xs text-ink-weak">
              {editing
                ? msg('策略范围与对象创建后不可更改；如需覆盖其他对象，请新建策略。')
                : msg('仅列出有权管理的范围。多个管理员策略同时匹配时，采用更严格的审批方式和更短的时限。')}
            </div>
          </div>
          {identityRequired ? (
            <div>
              <label htmlFor="modification-policy-identity">
                <Typography.Text strong>
                  {identityLabel}
                  {msg('（必填）')}
                </Typography.Text>
              </label>
              <Input
                id="modification-policy-identity"
                aria-label={identityLabel}
                className="mt-2"
                value={draft.scope === 'tenant' ? draft.tenant : draft.project}
                disabled={Boolean(editing)}
                placeholder={draft.scope === 'tenant' ? msg('如 digital-retail') : msg('如 test001')}
                onChange={(event) =>
                  setDraft((current) =>
                    current.scope === 'tenant' ? { ...current, tenant: event.target.value } : { ...current, project: event.target.value },
                  )
                }
              />
              <div className="mt-1 text-xs text-ink-weak">
                {draft.scope === 'tenant'
                  ? msg('租户保护策略覆盖该租户下的项目、空间与工作负载。')
                  : msg('项目保护策略覆盖该项目下的空间与工作负载。')}
              </div>
            </div>
          ) : (
            <Alert type="info" showIcon title={msg('平台保护策略')} description={msg('平台默认规则适用于所有租户和项目。')} />
          )}
          <div>
            <Typography.Text strong>{msg('默认处理')}</Typography.Text>
            <div className="mt-2">
              <Segmented
                block
                value={draft.defaultAction}
                options={[
                  { value: 'Manual', label: msg('人工审批（默认）') },
                  { value: 'Auto', label: msg('免审批') },
                  { value: 'Reject', label: msg('立即拒绝') },
                ]}
                onChange={(value) => setDraft((current) => ({ ...current, defaultAction: value as AgentModificationPolicyDefaultAction }))}
              />
            </div>
            <div className="mt-1 text-xs text-ink-weak">{msg('会话明确配置的规则优先。免审批操作仍需通过权限校验。')}</div>
          </div>
          <div>
            <label htmlFor="modification-policy-timeout">
              <Typography.Text strong>{msg('决策时限（可选）')}</Typography.Text>
            </label>
            <Input
              id="modification-policy-timeout"
              aria-label={msg('决策时限')}
              className="mt-2"
              placeholder={msg('例如 10m、1h；留空使用默认 15 分钟')}
              value={draft.decisionTimeout}
              onChange={(event) => setDraft((current) => ({ ...current, decisionTimeout: event.target.value }))}
            />
            <div className="mt-1 text-xs text-ink-weak">
              {msg('可填 1 分钟到 24 小时，例如 30m、1h。管理员未设置时使用 15 分钟。会话可以缩短或延长该时限。')}
            </div>
          </div>
          <PolicyRules draft={draft} update={setDraft} />
          <div>
            <Typography.Text strong>{msg('允许的修改工具（可选）')}</Typography.Text>
            <Select
              id="modification-policy-allowed-tools"
              className="mt-2 w-full"
              mode="multiple"
              aria-label={msg('允许的修改工具')}
              allowClear
              placeholder={msg('留空表示不额外限制（仍受平台工具清单约束）')}
              value={draft.allowedTools}
              options={MODIFICATION_TOOL_OPTIONS.map((option) => ({ value: option.value, label: option.label }))}
              onChange={(tools) => setDraft((current) => ({ ...current, allowedTools: tools as AgentTool[] }))}
            />
            <div className="mt-1 text-xs text-ink-weak">
              {msg('选中后，覆盖范围内只允许这些修改工具提交申请；未选中的工具会在提交时被拒绝。多条保护策略会取交集。')}
            </div>
          </div>
          {saveError ? <Alert type="error" showIcon title={msg('保存失败')} description={saveError} /> : null}
          {editing ? (
            <div className="text-xs text-ink-weak">
              {msg('当前策略：')}
              <Typography.Text code>{editing.metadata.name}</Typography.Text>
              <Tag className="ml-2" color={toneTagColor('info')}>
                {MODIFICATION_POLICY_SCOPE_LABELS[editing.spec.scope] || editing.spec.scope}
              </Tag>
            </div>
          ) : null}
        </div>
      </Modal>
    </div>
  )
}

function PolicyRules({ draft, update }: { draft: PolicyDraft; update: (value: PolicyDraft) => void }) {
  const msg = useMessage()
  const [kinds, setKinds] = useState<string[]>([])
  const [ops, setOps] = useState<AgentSessionApprovalOperation[]>([])
  const [action, setAction] = useState<AgentSessionApprovalAction>('Manual')
  const [uid, setUid] = useState('')
  const operations = (kinds.length ? operationsForApprovalKind(kinds[0]!) : []).filter((op) =>
    kinds.every((k) => operationsForApprovalKind(k).includes(op)),
  )
  const actions = (Object.keys(SESSION_APPROVAL_ACTION_LABELS) as AgentSessionApprovalAction[]).filter(
    (a) => a !== 'ChangeRequest' && kinds.every((k) => ops.every((op) => approvalActionsForKindOperation(k, op).includes(a))),
  )
  const add = () => {
    const rule = { operations: ops, action }
    if (uid.trim()) update({ ...draft, resourceRules: [...(draft.resourceRules || []), { ...rule, kind: kinds[0], uid: uid.trim() }] })
    else update({ ...draft, kindRules: [...(draft.kindRules || []), ...kinds.map((kind) => ({ ...rule, kind }))] })
    setKinds([])
    setOps([])
    setUid('')
  }
  return (
    <div className="grid gap-2">
      <Typography.Text strong>{msg('资源与操作规则')}</Typography.Text>
      <Select
        mode="tags"
        aria-label={msg('资源类型')}
        placeholder={msg('选择资源类型或输入自定义 Kind')}
        options={approvalKindsForCapabilities(['kubernetes', 'environment', 'helm']).map((value) => ({ value }))}
        value={kinds}
        onChange={(values) => {
          setKinds(values)
          setOps([])
          setUid('')
        }}
      />
      <Select
        mode="multiple"
        aria-label={msg('操作类型')}
        placeholder={msg('选择操作')}
        value={ops}
        disabled={!kinds.length}
        options={operations.map((value) => ({ value, label: SESSION_APPROVAL_OPERATION_LABELS[value] }))}
        onChange={setOps}
      />
      <Input
        aria-label={msg('资源 UID')}
        placeholder={msg('可选，填写 UID 仅匹配指定资源')}
        disabled={kinds.length !== 1}
        value={uid}
        onChange={(e) => setUid(e.target.value)}
      />
      <Space wrap>
        <Select
          aria-label={msg('规则审批方式')}
          value={actions.includes(action) ? action : undefined}
          options={actions.map((value) => ({ value, label: SESSION_APPROVAL_ACTION_LABELS[value] }))}
          onChange={setAction}
        />
        <Button data-test="add-admin-rule" disabled={!kinds.length || !ops.length || !actions.includes(action)} onClick={add}>
          {msg('添加规则')}
        </Button>
      </Space>
      {(['kindRules', 'resourceRules'] as const).map((key) =>
        draft[key]?.map((r, i) => (
          <div key={key + i} className="flex items-center justify-between gap-2">
            <span>
              {r.kind} {'uid' in r ? r.uid : ''} ·{' '}
              {r.operations?.map((op) => SESSION_APPROVAL_OPERATION_LABELS[op] || op).join('、') || msg('全部操作')} ·{' '}
              {SESSION_APPROVAL_ACTION_LABELS[r.action]}
            </span>
            <Button type="link" danger onClick={() => update({ ...draft, [key]: draft[key]?.filter((_, j) => j !== i) })}>
              {msg('移除')}
            </Button>
          </div>
        )),
      )}
    </div>
  )
}
