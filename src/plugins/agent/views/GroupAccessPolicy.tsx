import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Checkbox, Form, Modal, Select, Switch, Table, Typography, message } from 'antd'
import { ChevronRight, Link2, Pencil, Trash2 } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import type { AgentApi } from '@/api/agent'
import type { AgentEnvironmentPolicy, AgentHelmReleaseBinding, AgentOperationLimit, AgentReadPolicy, ResourceGroup } from '@/types/agent'
import {
  ENVIRONMENT_CAPABILITY_OPTIONS,
  SESSION_APPROVAL_ACTION_LABELS,
  SESSION_APPROVAL_ACTION_OPTIONS,
  SESSION_APPROVAL_OPERATION_LABELS,
} from '@/domain/agent-session-unified'
import { Panel, PanelToolbar, SectionTitle } from '@/shell/components/primitives.tsx'
import { userFacingError } from '../../shared'
import { useAgentAccess } from '../use-access'
import { GroupDefaultScope } from './GroupDefaultScope'
import { HelmBindingDialog } from './HelmBindingDialog'

type ReadContent = 'basic' | 'events' | 'logs' | 'yaml'
const DEFAULT_READ_CONTENTS: ReadContent[] = ['basic', 'events', 'logs']

const READ_CONTENT_OPTIONS: Array<{ value: ReadContent; label: string; hint: string }> = [
  { value: 'basic', label: '基本信息', hint: '对象名称、类型、标签与状态' },
  { value: 'events', label: '事件', hint: '对象相关事件' },
  { value: 'logs', label: '日志', hint: 'Pod 容器日志' },
  { value: 'yaml', label: '完整 YAML', hint: '对象的完整清单；含敏感字段时谨慎开启' },
]

const READ_CONTENT_LABELS: Record<string, string> = Object.fromEntries(READ_CONTENT_OPTIONS.map((option) => [option.value, option.label]))

/**
 * The operations a group's ceiling may name, in the order the Go type declares
 * them (`ApprovalOperation` in `session_scope_types.go`). A group may only cap
 * an operation that exists; the picker offers exactly that set.
 */
const OPERATION_VALUES = [
  'get',
  'list',
  'events',
  'logs',
  'yaml',
  'apply',
  'delete',
  'exec',
  'scale',
  'restart',
  'set_image',
  'render',
  'validate',
  'chart_versions',
  'install',
  'upgrade',
  'rollback',
  'uninstall',
  'reset',
  'mount_middleware',
  'file_read',
  'file_write',
  'shell',
  'browser',
] as const

/** The objects a group may cap: read classes, then mutating and tool operations. */
const OPERATION_GROUPS: Array<{ label: string; operations: readonly string[] }> = [
  { label: '读取', operations: ['get', 'list', 'events', 'logs', 'yaml'] },
  { label: 'Kubernetes 变更', operations: ['apply', 'delete', 'exec', 'scale', 'restart', 'set_image', 'render', 'validate'] },
  { label: 'Helm', operations: ['chart_versions', 'install', 'upgrade', 'rollback', 'uninstall'] },
  { label: '智能体环境', operations: ['reset', 'mount_middleware', 'file_read', 'file_write', 'shell', 'browser'] },
]

const OPERATION_OPTIONS = OPERATION_GROUPS.map((group) => ({
  label: group.label,
  options: group.operations.map((operation) => ({
    value: operation,
    label: SESSION_APPROVAL_OPERATION_LABELS[operation as keyof typeof SESSION_APPROVAL_OPERATION_LABELS] || operation,
  })),
}))

const OPERATION_LABELS_FOR_LIMIT: Record<string, string> = Object.fromEntries(
  [...OPERATION_VALUES].map((operation) => [
    operation,
    SESSION_APPROVAL_OPERATION_LABELS[operation as keyof typeof SESSION_APPROVAL_OPERATION_LABELS] || operation,
  ]),
)

const ENVIRONMENT_CAPABILITY_LABELS: Record<string, string> = Object.fromEntries(
  ENVIRONMENT_CAPABILITY_OPTIONS.map((option) => [option.value, option.label]),
)

const ACTION_OPTIONS = SESSION_APPROVAL_ACTION_OPTIONS.map((option) => ({ value: option.value, label: option.label }))

/** Empty contents inherit basic reads even when allowMembers was omitted. */
export function readPolicyFields(policy?: AgentReadPolicy) {
  if (!policy?.contents?.length) return { allowMembers: true, contents: [...DEFAULT_READ_CONTENTS] }
  return { allowMembers: Boolean(policy.allowMembers), contents: policy.contents as ReadContent[] }
}

/** A policy summary, independent of the pause state of the session baseline. */
export function groupReadSummary(group: ResourceGroup): string {
  const policy = group.spec.readPolicy
  const { allowMembers, contents } = readPolicyFields(policy)
  if (!allowMembers) return '不默认读取组成员'
  const labels = contents.map((value) => READ_CONTENT_LABELS[value] || value).join('、')
  return policy?.contents?.length ? labels : labels + '（系统默认）'
}

/** The read policy a form submits: every named class kept once, in the fixed order. */
export function cleanReadPolicy(input?: AgentReadPolicy | null, previous?: AgentReadPolicy): AgentReadPolicy {
  const allowed = new Set((input?.contents || []).map((value) => String(value)))
  const allowMembers = Boolean(input?.allowMembers)
  const contents = READ_CONTENT_OPTIONS.map((option) => option.value).filter((value) => allowed.has(value))
  // Saving an untouched inherited selection must keep it inherited.
  if (previous && !previous.contents?.length && allowMembers && contents.join() === DEFAULT_READ_CONTENTS.join()) {
    return { allowMembers, contents: [] }
  }
  // Only an explicit switch-off needs classes. The server ignores the switch on empty contents.
  if (input?.allowMembers === false && !contents.length) return { allowMembers, contents: [...DEFAULT_READ_CONTENTS] }
  return { allowMembers, contents }
}

/**
 * The operation ceiling a form submits, and why it cannot be submitted.
 *
 * A ceiling names each operation once; a duplicate would be refused by the
 * group validator, and a nameless row is a half-filled form rather than a
 * limit. An unknown operation is refused here for the same reason.
 */
export function cleanOperationLimits(input?: AgentOperationLimit[] | null): { limits: AgentOperationLimit[]; problem: string | null } {
  const limits: AgentOperationLimit[] = []
  const seen = new Set<string>()
  for (const entry of input || []) {
    const operation = String(entry?.operation || '').trim()
    if (!operation) continue
    if (!(OPERATION_VALUES as readonly string[]).includes(operation)) {
      return { limits, problem: `操作「${operation}」不在资源组可限制的操作范围内` }
    }
    if (seen.has(operation)) {
      return { limits, problem: `操作「${OPERATION_LABELS_FOR_LIMIT[operation] || operation}」重复设置` }
    }
    seen.add(operation)
    limits.push({ operation, action: entry.action || 'Deny' })
  }
  return { limits, problem: null }
}

/** The environment policy a form submits, and why it is inconsistent. */
export function cleanEnvironmentPolicy(input?: AgentEnvironmentPolicy | null): { policy: AgentEnvironmentPolicy; problem: string | null } {
  const allowed = [...new Set((input?.allowedCapabilities || []).map((value) => String(value)))]
  const denied = [...new Set((input?.deniedCapabilities || []).map((value) => String(value)))]
  const policy: AgentEnvironmentPolicy = { allowedCapabilities: allowed, deniedCapabilities: denied }
  const overlap = allowed.find((value) => denied.includes(value))
  if (overlap) {
    const label = ENVIRONMENT_CAPABILITY_LABELS[overlap] || overlap
    return { policy, problem: `环境能力「${label}」不能同时出现在允许和禁止列表` }
  }
  return { policy, problem: null }
}

/** The bindings left after one release is disassociated. */
export function withoutHelmBinding(
  bindings: AgentHelmReleaseBinding[] | undefined,
  removed: AgentHelmReleaseBinding,
): AgentHelmReleaseBinding[] {
  return (bindings || []).filter(
    (entry) => !(entry.cluster === removed.cluster && entry.namespace === removed.namespace && entry.name === removed.name),
  )
}

/**
 * Whether the policy panel may be written.
 *
 * A namespace-grain workspace is read-only here, and an explicit `false` from
 * the authorization check disables the actions. A check that errored or is
 * still loading is not treated as a refusal: the action stays available and the
 * server decides, exactly as the other agent panels do.
 */
export function policyPanelWritable(input: { restricted: boolean; access?: boolean; checking?: boolean }): boolean {
  if (input.restricted) return false
  if (input.access === false) return false
  return !input.checking
}

function Rule({
  id,
  title,
  summary,
  open,
  children,
}: {
  id: 'read' | 'operations' | 'environment' | 'helm'
  title: string
  summary: string
  open?: boolean
  children: ReactNode
}) {
  return (
    <details open={open} className="group border-b border-line-soft last:border-0">
      <summary
        id={'agent-group-' + id}
        data-test={'group-rule-' + id}
        className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 hover:bg-lane"
      >
        <ChevronRight size={15} aria-hidden className="shrink-0 text-ink-weak group-open:rotate-90" />
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
          <span className="font-medium text-ink sm:w-36">{title}</span>
          <span className="text-xs text-ink-weak [overflow-wrap:anywhere]">{summary}</span>
        </span>
      </summary>
      <div className="grid min-w-0 gap-3 px-4 pb-3 sm:pl-10">{children}</div>
    </details>
  )
}

/** Group read defaults, operation and environment limits, and release bindings. */
export function GroupAccessPolicy({
  api,
  group,
  cluster,
  restricted = false,
  openHelm = false,
}: {
  api: AgentApi
  group: ResourceGroup
  cluster: string
  /** A namespace-grain workspace: no sandbox, no member-side write webhook. */
  restricted?: boolean
  openHelm?: boolean
}) {
  const queryClient = useQueryClient()
  const namespace = group.metadata.namespace || ''
  const name = group.metadata.name
  const [error, setError] = useState('')
  const [readOpen, setReadOpen] = useState(false)
  const [limitsOpen, setLimitsOpen] = useState(false)
  const [capabilitiesOpen, setCapabilitiesOpen] = useState(false)
  const [bindOpen, setBindOpen] = useState(false)
  const [readForm] = Form.useForm<{ allowMembers: boolean; contents: ReadContent[] }>()
  const readDisabled = Form.useWatch('allowMembers', readForm) === false
  const [limitsForm] = Form.useForm<{ limits: AgentOperationLimit[] }>()
  const [capabilitiesForm] = Form.useForm<{ allowedCapabilities: string[]; deniedCapabilities: string[] }>()

  // Writing a policy is the group's patch permission. A reader keeps the panel
  // visible but gets no edit action; the server re-checks the same verb.
  const write = useAgentAccess({
    cluster,
    namespace,
    verb: 'patch',
    resource: 'resourcegroups',
    enabled: !restricted && Boolean(cluster && namespace),
  })
  const denied = write.data === false
  const canWrite = policyPanelWritable({ restricted, access: write.data, checking: write.isLoading })

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['agent', 'group'] })
    void queryClient.invalidateQueries({ queryKey: ['agent', 'groups'] })
  }

  const save = useMutation({
    mutationFn: (patch: Record<string, unknown>) => api.patchResourceGroup(namespace, name, { spec: patch }, cluster),
    onSuccess: () => {
      void message.success('资源组权限上限已保存')
      invalidate()
      setReadOpen(false)
      setLimitsOpen(false)
      setCapabilitiesOpen(false)
      setError('')
    },
    onError: (err, patch) => {
      if ('helmBindings' in patch) void message.error(userFacingError(err))
      else setError(userFacingError(err))
    },
  })

  const readPolicy = group.spec.readPolicy || {}
  const operationLimits = group.spec.operationLimits || []
  const environmentPolicy: AgentEnvironmentPolicy = group.spec.environmentPolicy || {}
  const helmBindings = group.spec.helmBindings || []

  const editRead = () => {
    setError('')
    readForm.setFieldsValue(readPolicyFields(readPolicy))
    setReadOpen(true)
  }
  const editLimits = () => {
    setError('')
    limitsForm.setFieldsValue({ limits: operationLimits.map((limit) => ({ ...limit })) })
    setLimitsOpen(true)
  }
  const editCapabilities = () => {
    setError('')
    capabilitiesForm.setFieldsValue({
      allowedCapabilities: [...(environmentPolicy.allowedCapabilities || [])],
      deniedCapabilities: [...(environmentPolicy.deniedCapabilities || [])],
    })
    setCapabilitiesOpen(true)
  }

  const submitRead = async () => {
    let values: { allowMembers: boolean; contents: ReadContent[] }
    try {
      values = await readForm.validateFields()
    } catch {
      return
    }
    setError('')
    save.mutate({ readPolicy: cleanReadPolicy(values, readPolicy) })
  }

  const submitLimits = async () => {
    let values: { limits: AgentOperationLimit[] }
    try {
      values = await limitsForm.validateFields()
    } catch {
      return
    }
    const { limits, problem } = cleanOperationLimits(values.limits)
    if (problem) {
      setError(problem)
      return
    }
    setError('')
    Modal.confirm({
      title: '变更全组操作上限 · ' + name,
      content: (
        <div>
          影响本组全部会话。请核对新旧上限。
          <pre className="max-h-72 overflow-auto whitespace-pre-wrap">
            {JSON.stringify({ 原上限: operationLimits, 新上限: limits }, null, 2)}
          </pre>
        </div>
      ),
      okText: '确认更新',
      cancelText: '取消',
      onOk: () => save.mutateAsync({ operationLimits: limits }),
    })
  }

  const submitCapabilities = async () => {
    let values: { allowedCapabilities: string[]; deniedCapabilities: string[] }
    try {
      values = await capabilitiesForm.validateFields()
    } catch {
      return
    }
    const { policy, problem } = cleanEnvironmentPolicy(values)
    if (problem) {
      setError(problem)
      return
    }
    setError('')
    const wider = !!environmentPolicy.allowedCapabilities?.length && !policy.allowedCapabilities?.length
    Modal.confirm({
      title: wider ? '允许范围将从指定能力扩大到不限' : '确认变更全组环境能力',
      content: (
        <div>
          对 {name} 当前及未来的所有会话生效。拒绝项仍优先。
          <pre className="max-h-72 overflow-auto whitespace-pre-wrap">
            {JSON.stringify({ 原规则: environmentPolicy, 新规则: policy }, null, 2)}
          </pre>
        </div>
      ),
      okText: '确认更新',
      okButtonProps: { danger: wider },
      cancelText: '取消',
      onOk: () => save.mutateAsync({ environmentPolicy: policy }),
    })
  }

  const removeBinding = (binding: AgentHelmReleaseBinding) => {
    save.mutate({ helmBindings: withoutHelmBinding(helmBindings, binding) })
  }

  const readOnlyText = restricted
    ? '受限工作空间只支持查看资源组规则。'
    : denied
      ? `当前账号没有修改 ${namespace} 资源组的权限（resourcegroups 的 patch 权限）。`
      : undefined
  const saving = save.isPending
  const editProps = { disabled: !canWrite || saving, title: readOnlyText, size: 'small' as const }
  const allowed = environmentPolicy.allowedCapabilities || []
  const deniedCapabilities = environmentPolicy.deniedCapabilities || []
  const capabilityNames = (values: string[]) => values.map((value) => ENVIRONMENT_CAPABILITY_LABELS[value] || value).join('、')
  const environmentSummary =
    [allowed.length ? `仅允许 ${allowed.length} 项` : '', deniedCapabilities.length ? `禁止 ${deniedCapabilities.length} 项` : '']
      .filter(Boolean)
      .join('，') || '未设置限制'

  return (
    <>
      {readOnlyText ? <Alert className="mb-3" type="info" showIcon title={readOnlyText} /> : null}
      <Panel className="mb-4" data-test="group-access-policy">
        <PanelToolbar start={<SectionTitle>权限上限</SectionTitle>} end={saving ? '正在保存…' : null} />
        <Rule id="read" title="默认读取" summary={groupReadSummary(group)} open={!openHelm}>
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-ink-weak">读取策略适用于组成员，额外授权单独生效。</span>
            <Button {...editProps} icon={<Pencil size={13} />} onClick={editRead} data-test="edit-group-read-policy">
              编辑读取
            </Button>
          </div>
          {!restricted ? <GroupDefaultScope api={api} group={group} /> : null}
        </Rule>
        <Rule id="operations" title="操作上限" summary={operationLimits.length ? `${operationLimits.length} 条规则` : '未设置限制'}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-ink-weak">会话可收紧审批要求，不能放宽组内限制。</span>
            <Button {...editProps} icon={<Pencil size={13} />} onClick={editLimits} data-test="edit-group-operation-limits">
              编辑操作上限
            </Button>
          </div>
          {operationLimits.length > 0 ? (
            <Table<AgentOperationLimit>
              size="small"
              pagination={false}
              rowKey={(limit) => limit.operation}
              dataSource={operationLimits}
              columns={[
                {
                  title: '操作',
                  dataIndex: 'operation',
                  render: (value: string) => OPERATION_LABELS_FOR_LIMIT[value] || value,
                },
                {
                  title: '上限',
                  dataIndex: 'action',
                  render: (value: string) => SESSION_APPROVAL_ACTION_LABELS[value as keyof typeof SESSION_APPROVAL_ACTION_LABELS] || value,
                },
              ]}
            />
          ) : null}
        </Rule>
        {!restricted ? (
          <Rule id="environment" title="环境能力上限" summary={environmentSummary}>
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
              <div className="grid min-w-0 gap-1 text-xs text-ink-weak [overflow-wrap:anywhere]">
                <span>{allowed.length ? '仅允许 ' + capabilityNames(allowed) : '允许所有未禁止的环境能力'}</span>
                {deniedCapabilities.length ? <span>禁止 {capabilityNames(deniedCapabilities)}</span> : null}
              </div>
              <Button {...editProps} icon={<Pencil size={13} />} onClick={editCapabilities} data-test="edit-group-environment-policy">
                编辑环境能力
              </Button>
            </div>
          </Rule>
        ) : null}
        <Rule
          id="helm"
          title="关联的 Helm Release"
          summary={helmBindings.length ? `已关联 ${helmBindings.length} 个` : '未关联'}
          open={openHelm}
        >
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-ink-weak">关联当前命名空间的 Release，供 Helm 管理会话选择。</span>
            <Button {...editProps} icon={<Link2 size={13} />} onClick={() => setBindOpen(true)} data-test="bind-helm-release">
              关联已有 Release
            </Button>
          </div>
          {helmBindings.length > 0 ? (
            <Table<AgentHelmReleaseBinding>
              size="small"
              pagination={false}
              rowKey={(binding) => `${binding.cluster}/${binding.namespace}/${binding.name}`}
              dataSource={helmBindings}
              columns={[
                {
                  title: 'Release',
                  key: 'name',
                  render: (_, binding) => (
                    <div className="grid gap-1 [overflow-wrap:anywhere]">
                      <span>{binding.name}</span>
                      <span className="text-xs text-ink-weak">{binding.namespace}</span>
                    </div>
                  ),
                },
                {
                  title: '版本 / 修订',
                  key: 'version',
                  render: (_, binding) => (
                    <span className="[overflow-wrap:anywhere]">
                      {binding.chartVersion || '—'} / {binding.revision ?? '—'}
                    </span>
                  ),
                },
                {
                  title: '操作',
                  key: 'actions',
                  width: 80,
                  render: (_, binding) => (
                    <Button
                      {...editProps}
                      type="link"
                      danger
                      icon={<Trash2 size={13} />}
                      data-test={`remove-helm-binding-${binding.name}`}
                      onClick={() =>
                        Modal.confirm({
                          title: '移除 Helm Release 关联',
                          content: `将 ${binding.namespace}/${binding.name} 从资源组 ${name} 移除后，无法再为它创建 Helm 管理会话。Release 本身会保留。`,
                          okText: '确认移除',
                          okButtonProps: { danger: true },
                          cancelText: '取消',
                          onOk: () => removeBinding(binding),
                        })
                      }
                    >
                      移除
                    </Button>
                  ),
                },
              ]}
            />
          ) : null}
        </Rule>
      </Panel>

      {readOpen ? (
        <Modal
          open
          width={640}
          title={`编辑默认读取 · ${group.spec.displayName || name}`}
          okText="保存"
          cancelText="取消"
          confirmLoading={saving}
          onOk={() => void submitRead()}
          onCancel={() => setReadOpen(false)}
          data-test="edit-group-read-policy-modal"
        >
          {error ? <Alert className="mb-3" type="error" showIcon title="默认读取未保存" description={error} /> : null}
          <Form form={readForm} layout="vertical">
            <Form.Item
              name="allowMembers"
              label="允许读取组成员"
              valuePropName="checked"
              extra="关闭后，本组会话不再默认读取成员。额外授权仍然生效。"
            >
              <Switch checkedChildren="允许" unCheckedChildren="不允许" data-test="group-read-allow-members" />
            </Form.Item>
            <Form.Item
              name="contents"
              label="允许读取的内容"
              extra={readDisabled ? undefined : '清空选择后沿用系统默认的基本信息、事件和日志。'}
            >
              <Checkbox.Group disabled={readDisabled} className="grid gap-2 md:grid-cols-2">
                {READ_CONTENT_OPTIONS.map((option) => (
                  <Checkbox key={option.value} value={option.value} data-test={`group-read-content-${option.value}`}>
                    {option.label}
                    <Typography.Text type="secondary" className="ml-1 text-2xs">
                      {option.hint}
                    </Typography.Text>
                  </Checkbox>
                ))}
              </Checkbox.Group>
            </Form.Item>
          </Form>
        </Modal>
      ) : null}

      {limitsOpen ? (
        <Modal
          open
          width={680}
          title={`编辑操作上限 · ${group.spec.displayName || name}`}
          okText="保存"
          cancelText="取消"
          confirmLoading={saving}
          onOk={() => void submitLimits()}
          onCancel={() => setLimitsOpen(false)}
          data-test="edit-group-operation-limits-modal"
        >
          {error ? <Alert className="mb-3" type="error" showIcon title="操作上限未保存" description={error} /> : null}
          <Typography.Paragraph type="secondary" className="!mb-3 text-xs">
            会话可收紧组内限制。未列出的操作遵循会话自身规则。
          </Typography.Paragraph>
          <Form form={limitsForm} layout="vertical">
            <Form.List name="limits">
              {(fields, { add, remove }) => (
                <div className="grid gap-2">
                  {fields.map((field) => (
                    <div key={field.key} className="flex min-w-0 flex-wrap items-start gap-2">
                      <Form.Item
                        name={[field.name, 'operation']}
                        className="!mb-0 min-w-0 basis-full sm:flex-1"
                        rules={[{ required: true, message: '请选择操作' }]}
                      >
                        <Select
                          showSearch={{ optionFilterProp: ['label', 'value'] }}
                          options={OPERATION_OPTIONS}
                          placeholder="选择操作"
                          data-test={`operation-limit-operation-${field.name}`}
                        />
                      </Form.Item>
                      <Form.Item name={[field.name, 'action']} className="!mb-0 min-w-0 flex-1 sm:flex-none sm:!w-44">
                        <Select options={ACTION_OPTIONS} data-test={`operation-limit-action-${field.name}`} />
                      </Form.Item>
                      <Button
                        type="text"
                        danger
                        icon={<Trash2 size={14} />}
                        aria-label={`移除第 ${field.name + 1} 条操作上限`}
                        onClick={() => remove(field.name)}
                      />
                    </div>
                  ))}
                  <Button size="small" onClick={() => add({ action: 'Deny' })} data-test="add-operation-limit">
                    添加操作上限
                  </Button>
                </div>
              )}
            </Form.List>
          </Form>
        </Modal>
      ) : null}

      {capabilitiesOpen ? (
        <Modal
          open
          width={680}
          title={`编辑环境能力 · ${group.spec.displayName || name}`}
          okText="保存"
          cancelText="取消"
          confirmLoading={saving}
          onOk={() => void submitCapabilities()}
          onCancel={() => setCapabilitiesOpen(false)}
          data-test="edit-group-environment-policy-modal"
        >
          {error ? <Alert className="mb-3" type="error" showIcon title="环境能力未保存" description={error} /> : null}
          <Typography.Paragraph type="secondary" className="!mb-3 text-xs">
            允许列表留空表示除禁止项外不限制。Shell 与文件写入是高权限能力，开启前请确认环境隔离。
          </Typography.Paragraph>
          <Form form={capabilitiesForm} layout="vertical">
            <Form.Item name="allowedCapabilities" label="允许的环境能力">
              <Select
                mode="multiple"
                allowClear
                options={ENVIRONMENT_CAPABILITY_OPTIONS.map((option) => ({ value: option.value, label: option.label }))}
                placeholder="留空表示不限制"
                data-test="group-environment-allowed"
              />
            </Form.Item>
            <Form.Item name="deniedCapabilities" label="禁止的环境能力" extra="禁止优先于允许。">
              <Select
                mode="multiple"
                allowClear
                options={ENVIRONMENT_CAPABILITY_OPTIONS.map((option) => ({ value: option.value, label: option.label }))}
                placeholder="选择要禁止的能力"
                data-test="group-environment-denied"
              />
            </Form.Item>
          </Form>
        </Modal>
      ) : null}

      {bindOpen ? (
        <HelmBindingDialog api={api} group={group} cluster={cluster} onClose={() => setBindOpen(false)} onBound={invalidate} />
      ) : null}
    </>
  )
}
