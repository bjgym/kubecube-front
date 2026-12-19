import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Input, Modal, Popconfirm, Segmented, Select, Space, Table, Tag, Typography, message } from 'antd'
import { Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { AgentApi } from '@/api/agent'
import { ApiError } from '@/api/http'
import {
  MODIFICATION_POLICY_SCOPE_LABELS,
  MODIFICATION_TOOL_OPTIONS,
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

interface PolicyDraft {
  scope: AgentModificationPolicyScope
  owner: string
  tenant: string
  project: string
  defaultAction: AgentModificationPolicyDefaultAction
  decisionTimeout: string
  allowedTools: AgentTool[]
}

const SCOPE_ORDER: AgentModificationPolicyScope[] = ['owner', 'tenant', 'project', 'platform']

function preferredScope(identities: RoleIdentities | undefined): AgentModificationPolicyScope {
  if (identities?.platformAdmin) return 'platform'
  if (identities?.tenantAdmin) return 'tenant'
  if (identities?.projectAdmin) return 'project'
  return 'owner'
}

function scopeOptionsFor(identities: RoleIdentities | undefined): Array<{ value: AgentModificationPolicyScope; label: string }> {
  const available = new Set<AgentModificationPolicyScope>(['owner'])
  if (identities?.tenantAdmin) available.add('tenant')
  if (identities?.projectAdmin) available.add('project')
  if (identities?.platformAdmin) available.add('platform')
  return SCOPE_ORDER.filter((scope) => available.has(scope)).map((scope) => ({
    value: scope,
    label: `${MODIFICATION_POLICY_SCOPE_LABELS[scope]}策略`,
  }))
}

function draftForCreate(identities: RoleIdentities | undefined, currentUser: string, tenant: string, project: string): PolicyDraft {
  const scope = preferredScope(identities)
  return {
    scope,
    owner: currentUser,
    tenant,
    project: project,
    defaultAction: 'Manual',
    decisionTimeout: '',
    allowedTools: [],
  }
}

function draftFromPolicy(policy: AgentModificationPolicy): PolicyDraft {
  return {
    scope: policy.spec.scope,
    owner: policy.spec.owner || '',
    tenant: policy.spec.tenant || '',
    project: policy.spec.project || '',
    defaultAction: policy.spec.defaultAction || 'Manual',
    decisionTimeout: policy.spec.decisionTimeout || '',
    allowedTools: (policy.spec.allowedTools || []).filter((tool): tool is AgentTool =>
      MODIFICATION_TOOL_OPTIONS.some((option) => option.value === tool),
    ),
  }
}

function draftToSpec(draft: PolicyDraft): AgentModificationPolicySpec {
  const spec: AgentModificationPolicySpec = {
    scope: draft.scope,
    defaultAction: draft.defaultAction,
  }
  if (draft.scope === 'owner') spec.owner = draft.owner.trim()
  if (draft.scope === 'tenant') spec.tenant = draft.tenant.trim()
  if (draft.scope === 'project') spec.project = draft.project.trim()
  const timeout = draft.decisionTimeout.trim()
  if (timeout) spec.decisionTimeout = timeout
  if (draft.allowedTools.length) spec.allowedTools = draft.allowedTools
  return spec
}

function draftIdentityError(draft: PolicyDraft): string {
  if (draft.scope === 'owner' && !draft.owner.trim()) return '缺少所有者用户名，无法保存所有者策略。'
  if (draft.scope === 'tenant' && !draft.tenant.trim()) return '请填写租户名称。'
  if (draft.scope === 'project' && !draft.project.trim()) return '请填写项目名称。'
  if (draft.decisionTimeout.trim() && !/^(\d+(\.\d+)?(ms|s|m|h))+$/.test(draft.decisionTimeout.trim())) {
    return '决策时限格式需为 1m–24h，例如 10m、1h；留空使用默认 15 分钟。'
  }
  return ''
}

/**
 * Restrictive modification approval policies the caller may manage.
 *
 * The list is server-filtered to policies this account governs. Every policy
 * can only tighten the default deny-by-timeout flow; the console does not
 * combine them itself and never claims a policy can loosen a rule.
 */
export function ModificationPoliciesView({
  api,
  identities,
  currentUser,
  tenant = '',
  project = '',
}: {
  api: AgentApi
  identities?: RoleIdentities
  currentUser: string
  tenant?: string
  project?: string
}) {
  const queryClient = useQueryClient()
  const [editing, setEditing] = useState<AgentModificationPolicy | null>(null)
  const [editorOpen, setEditorOpen] = useState(false)
  const [draft, setDraft] = useState<PolicyDraft>(() => draftForCreate(identities, currentUser, tenant, project))
  const [saveError, setSaveError] = useState('')

  const policies = useQuery({
    queryKey: ['agent', 'modification-policies'],
    queryFn: () => api.listModificationPolicies(),
    retry: false,
  })

  const scopeOptions = useMemo(() => scopeOptionsFor(identities), [identities])
  const canCreate = scopeOptions.length > 0
  const rows = useMemo(() => {
    const items = [...(policies.data?.items ?? [])]
    return items.sort((left, right) => {
      const leftScope = SCOPE_ORDER.indexOf(left.spec.scope)
      const rightScope = SCOPE_ORDER.indexOf(right.spec.scope)
      if (leftScope !== rightScope) return leftScope - rightScope
      return left.metadata.name.localeCompare(right.metadata.name)
    })
  }, [policies.data?.items])

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ['agent', 'modification-policies'] })

  const save = useMutation({
    mutationFn: (next: { policy: AgentModificationPolicy | null; spec: AgentModificationPolicySpec }) =>
      next.policy ? api.updateModificationPolicy(next.policy.metadata.name, next.spec) : api.createModificationPolicy(next.spec),
    onSuccess: (saved) => {
      setEditorOpen(false)
      setEditing(null)
      setSaveError('')
      invalidate()
      void message.success(`已保存${modificationPolicyScopeLabel(saved.spec)}策略`)
    },
    onError: (error) => setSaveError(userFacingError(error)),
  })

  const remove = useMutation({
    mutationFn: (policy: AgentModificationPolicy) => api.deleteModificationPolicy(policy.metadata.name),
    onSuccess: () => {
      void message.success('已删除修改策略')
      invalidate()
    },
    onError: (error) => void message.error(userFacingError(error)),
  })

  const openCreate = () => {
    setEditing(null)
    setDraft(draftForCreate(identities, currentUser, tenant, project))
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
  const identityLabel =
    draft.scope === 'owner' ? '所有者用户名' : draft.scope === 'tenant' ? '租户名称' : draft.scope === 'project' ? '项目名称' : ''

  return (
    <div data-test="modification-policies">
      <Alert
        className="mb-3"
        type="info"
        showIcon
        title="默认拒绝与超时兜底；策略只收紧，不会放宽"
        description="未配置策略时，修改申请须先取得所有者同意，再由目标范围管理员达到所需人数后，由最后一位审批人立即执行一次绑定写入；决策期限默认 15 分钟，超时自动进入 TimedOut。策略可改为立即拒绝、缩短期限或只允许部分修改工具；同一申请适用的多条策略取最严格组合。"
      />
      {policies.isError ? (
        policies.error instanceof ApiError && policies.error.status === 403 ? (
          <Alert
            className="mb-3"
            type="info"
            showIcon
            title="当前身份无权管理修改策略"
            description="所有者可管理自己的策略；租户、项目与平台策略分别由对应范围管理员管理。"
          />
        ) : (
          <Alert className="mb-3" type="error" showIcon title="修改策略加载失败" description={userFacingError(policies.error)} />
        )
      ) : null}
      <Panel>
        <PanelToolbar
          start={
            <Typography.Text type="secondary">
              当前可管理的策略来自服务端按所有权与治理关系过滤；新建后的策略立即参与申请组合。
            </Typography.Text>
          }
          end={
            <Space wrap>
              <Button icon={<RefreshCw size={14} />} loading={policies.isFetching} onClick={() => void policies.refetch()}>
                刷新
              </Button>
              {canCreate ? (
                <Button type="primary" icon={<Plus size={14} />} data-test="create-modification-policy" onClick={openCreate}>
                  新建修改策略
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
            emptyText: canCreate ? '尚未配置修改策略；默认按人工审批与 15 分钟期限处理。' : '当前身份没有可管理的修改策略。',
          }}
          columns={[
            {
              title: '策略与范围',
              key: 'scope',
              width: 250,
              render: (_, policy) => (
                <div className="min-w-0">
                  <Typography.Text strong>{modificationPolicyScopeLabel(policy.spec)}</Typography.Text>
                  <div className="mt-1 break-all text-xs">
                    <Typography.Text code>{policy.metadata.name}</Typography.Text>
                  </div>
                  <div className="mt-1 text-xs text-ink-weak">创建于 {formatDate(policy.metadata.creationTimestamp)}</div>
                </div>
              ),
            },
            {
              title: '默认处理',
              key: 'defaultAction',
              width: 130,
              render: (_, policy) =>
                policy.spec.defaultAction === 'Reject' ? (
                  <StatusBadge tone="danger">立即拒绝</StatusBadge>
                ) : (
                  <StatusBadge tone="neutral">人工审批</StatusBadge>
                ),
            },
            {
              title: '决策时限',
              key: 'timeout',
              width: 120,
              render: (_, policy) => <Typography.Text>{policy.spec.decisionTimeout || '默认 15 分钟'}</Typography.Text>,
            },
            {
              title: '允许的修改工具',
              key: 'allowedTools',
              render: (_, policy) =>
                policy.spec.allowedTools?.length ? (
                  <div className="flex flex-wrap gap-1">
                    {policy.spec.allowedTools.map((tool) => (
                      <Tag key={tool}>{modificationToolLabel(tool)}</Tag>
                    ))}
                  </div>
                ) : (
                  <Typography.Text type="secondary">不额外限制（全部申请工具）</Typography.Text>
                ),
            },
            {
              title: '操作',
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
                    编辑
                  </Button>
                  <Popconfirm
                    title={`删除策略 ${modificationPolicyScopeLabel(policy.spec)}？`}
                    description={
                      <div>
                        删除后该策略立即失效，覆盖的申请按其余策略与默认流程处理。
                        <div className="mt-1 break-all">
                          策略：<Typography.Text code>{policy.metadata.name}</Typography.Text>
                        </div>
                      </div>
                    }
                    okText="确认删除"
                    cancelText="取消"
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
                      删除
                    </Button>
                  </Popconfirm>
                </Space>
              ),
            },
          ]}
        />
      </Panel>
      <Modal
        title={editing ? `编辑修改策略 · ${modificationPolicyScopeLabel(editing.spec)}` : '新建修改策略'}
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
              取消
            </Button>
            <Button type="primary" loading={save.isPending} data-test="save-modification-policy" onClick={submit}>
              保存策略
            </Button>
          </Space>
        }
      >
        <div className="flex flex-col gap-4">
          <div>
            <Typography.Text strong>适用范围</Typography.Text>
            <Select
              className="mt-2 w-full"
              aria-label="策略范围"
              value={draft.scope}
              disabled={Boolean(editing)}
              options={scopeOptions}
              onChange={(scope) =>
                setDraft((current) => ({
                  ...current,
                  scope: scope as AgentModificationPolicyScope,
                  owner: current.owner || currentUser,
                  tenant: current.tenant || tenant,
                  project: current.project || project,
                }))
              }
            />
            <div className="mt-1 text-xs text-ink-weak">
              {editing
                ? '策略范围与对象创建后不可更改；如需覆盖其他对象，请新建策略。'
                : '只列出当前身份有权管理的范围；同时适用的多条策略会取更严格的组合。'}
            </div>
          </div>
          {identityRequired ? (
            <div>
              <label htmlFor="modification-policy-identity">
                <Typography.Text strong>{identityLabel}（必填）</Typography.Text>
              </label>
              <Input
                id="modification-policy-identity"
                aria-label={identityLabel}
                className="mt-2"
                value={draft.scope === 'owner' ? draft.owner : draft.scope === 'tenant' ? draft.tenant : draft.project}
                disabled={Boolean(editing) || draft.scope === 'owner'}
                placeholder={draft.scope === 'owner' ? currentUser : draft.scope === 'tenant' ? '如 digital-retail' : '如 test001'}
                onChange={(event) =>
                  setDraft((current) =>
                    current.scope === 'owner'
                      ? { ...current, owner: event.target.value }
                      : current.scope === 'tenant'
                        ? { ...current, tenant: event.target.value }
                        : { ...current, project: event.target.value },
                  )
                }
              />
              <div className="mt-1 text-xs text-ink-weak">
                {draft.scope === 'owner'
                  ? '所有者策略只覆盖当前账号发起的会话提交的修改申请。'
                  : draft.scope === 'tenant'
                    ? '租户策略覆盖该租户下的项目、空间与工作负载。'
                    : '项目策略覆盖该项目下的空间与工作负载。'}
              </div>
            </div>
          ) : (
            <Alert
              type="info"
              showIcon
              title="平台策略"
              description="平台策略覆盖未被更具体对象策略收紧的修改申请，例如归属于平台的空间。"
            />
          )}
          <div>
            <Typography.Text strong>默认处理</Typography.Text>
            <div className="mt-2">
              <Segmented
                block
                value={draft.defaultAction}
                options={[
                  { value: 'Manual', label: '人工审批（默认）' },
                  { value: 'Reject', label: '立即拒绝' },
                ]}
                onChange={(value) => setDraft((current) => ({ ...current, defaultAction: value as AgentModificationPolicyDefaultAction }))}
              />
            </div>
            <div className="mt-1 text-xs text-ink-weak">
              立即拒绝会在提交时直接进入 Rejected，不记录所有者同意，也不会执行写入；人工审批仍受绝对期限约束。
            </div>
          </div>
          <div>
            <label htmlFor="modification-policy-timeout">
              <Typography.Text strong>决策时限（可选）</Typography.Text>
            </label>
            <Input
              id="modification-policy-timeout"
              aria-label="决策时限"
              className="mt-2"
              placeholder="例如 10m、1h；留空使用默认 15 分钟"
              value={draft.decisionTimeout}
              onChange={(event) => setDraft((current) => ({ ...current, decisionTimeout: event.target.value }))}
            />
            <div className="mt-1 text-xs text-ink-weak">
              只能缩短，不能超过平台上限 24 小时；格式如 1m、10m、1h，最短 1 分钟。超时后申请自动进入 TimedOut。
            </div>
          </div>
          <div>
            <Typography.Text strong>允许的修改工具（可选）</Typography.Text>
            <Select
              className="mt-2 w-full"
              mode="multiple"
              aria-label="允许的修改工具"
              allowClear
              placeholder="留空表示不额外限制（仍受平台工具清单约束）"
              value={draft.allowedTools}
              options={MODIFICATION_TOOL_OPTIONS.map((option) => ({ value: option.value, label: option.label }))}
              onChange={(tools) => setDraft((current) => ({ ...current, allowedTools: tools as AgentTool[] }))}
            />
            <div className="mt-1 text-xs text-ink-weak">
              选中后，覆盖范围内只允许这些修改工具提交申请；未选中的工具会在提交时被拒绝。多条策略会取交集。
            </div>
          </div>
          {saveError ? <Alert type="error" showIcon title="保存失败" description={saveError} /> : null}
          {editing ? (
            <div className="text-xs text-ink-weak">
              当前策略：<Typography.Text code>{editing.metadata.name}</Typography.Text>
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
