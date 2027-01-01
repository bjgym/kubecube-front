import { msg, useMessage } from '@/shell/i18n/messages'
import { labelsByValue } from '@/domain/agent-labels'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Checkbox, Form, Modal, Select, Switch, Table, Typography, message } from 'antd'
import { ChevronRight, Pencil, Trash2 } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import type { AgentApi } from '@/api/agent'
import type { AgentEnvironmentPolicy, AgentOperationLimit, AgentReadPolicy, ResourceGroup } from '@/types/agent'
import {
  groupApprovalAction,
  ENVIRONMENT_CAPABILITY_OPTIONS,
  SESSION_APPROVAL_ACTION_LABELS,
  SESSION_APPROVAL_ACTION_OPTIONS,
  SESSION_APPROVAL_OPERATION_LABELS,
} from '@/domain/agent-session-unified'
import { Panel, PanelToolbar, SectionTitle } from '@/shell/components/primitives.tsx'
import { userFacingError } from '../../shared'
import { useAgentAccess } from '../use-access'
import { GroupDefaultScope } from './GroupDefaultScope'

type ReadContent = 'basic' | 'events' | 'logs' | 'yaml'
const DEFAULT_READ_CONTENTS: ReadContent[] = ['basic', 'events', 'logs']

const READ_CONTENT_OPTIONS: Array<{ value: ReadContent; label: string; hint: string }> = [
  {
    value: 'basic',
    get label() {
      return msg('基本信息')
    },
    get hint() {
      return msg('对象名称、类型、标签与状态')
    },
  },
  {
    value: 'events',
    get label() {
      return msg('事件')
    },
    get hint() {
      return msg('对象相关事件')
    },
  },
  {
    value: 'logs',
    get label() {
      return msg('日志')
    },
    get hint() {
      return msg('Pod 容器日志')
    },
  },
  {
    value: 'yaml',
    get label() {
      return msg('完整 YAML')
    },
    get hint() {
      return msg('对象的完整清单；含敏感字段时谨慎开启')
    },
  },
]

const READ_CONTENT_LABELS: Record<string, string> = labelsByValue(READ_CONTENT_OPTIONS)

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
  {
    get label() {
      return msg('读取')
    },
    operations: ['get', 'list', 'events', 'logs', 'yaml'],
  },
  {
    get label() {
      return msg('Kubernetes 变更')
    },
    operations: ['apply', 'delete', 'exec', 'scale', 'restart', 'set_image', 'render', 'validate'],
  },
  { label: 'Helm', operations: ['chart_versions', 'install', 'upgrade', 'rollback', 'uninstall'] },
  {
    get label() {
      return msg('智能体环境')
    },
    operations: ['reset', 'mount_middleware', 'file_read', 'file_write', 'shell', 'browser'],
  },
]

const OPERATION_LABELS_FOR_LIMIT: Record<string, string> = SESSION_APPROVAL_OPERATION_LABELS
const ENVIRONMENT_CAPABILITY_LABELS: Record<string, string> = labelsByValue(ENVIRONMENT_CAPABILITY_OPTIONS)

/** Empty contents inherit basic reads even when allowMembers was omitted. */
export function readPolicyFields(policy?: AgentReadPolicy) {
  if (!policy?.contents?.length) return { allowMembers: true, contents: [...DEFAULT_READ_CONTENTS] }
  return { allowMembers: Boolean(policy.allowMembers), contents: policy.contents as ReadContent[] }
}

/** A policy summary, independent of the pause state of the session baseline. */
export function groupReadSummary(group: ResourceGroup): string {
  const policy = group.spec.readPolicy
  const { allowMembers, contents } = readPolicyFields(policy)
  if (!allowMembers) return msg('不默认读取组成员')
  const labels = contents.map((value) => READ_CONTENT_LABELS[value] || value).join(msg('、'))
  return policy?.contents?.length ? labels : labels + msg('（系统默认）')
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
      return { limits, problem: msg('操作「{{0}}」不在资源组可限制的操作范围内', operation) }
    }
    if (seen.has(operation)) {
      return { limits, problem: msg('操作「{{0}}」重复设置', OPERATION_LABELS_FOR_LIMIT[operation] || operation) }
    }
    seen.add(operation)
    limits.push({ operation, action: groupApprovalAction(operation, entry.action || 'Deny') })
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
    return { policy, problem: msg('环境能力「{{0}}」不能同时出现在允许和禁止列表', label) }
  }
  return { policy, problem: null }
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
  id: 'read' | 'operations' | 'environment'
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

/** Group read defaults, operation limits and environment limits. */
export function GroupAccessPolicy({
  api,
  group,
  cluster,
  restricted = false,
}: {
  api: AgentApi
  group: ResourceGroup
  cluster: string
  /** A namespace-grain workspace: no sandbox, no member-side write webhook. */
  restricted?: boolean
}) {
  const msg = useMessage()

  const queryClient = useQueryClient()
  const namespace = group.metadata.namespace || ''
  const name = group.metadata.name
  const [error, setError] = useState('')
  const [readOpen, setReadOpen] = useState(false)
  const [limitsOpen, setLimitsOpen] = useState(false)
  const [capabilitiesOpen, setCapabilitiesOpen] = useState(false)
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
      void message.success(msg('资源组权限上限已保存'))
      invalidate()
      setReadOpen(false)
      setLimitsOpen(false)
      setCapabilitiesOpen(false)
      setError('')
    },
    onError: (err) => setError(userFacingError(err)),
  })

  const readPolicy = group.spec.readPolicy || {}
  const operationLimits = (group.spec.operationLimits || []).map((limit) => ({
    ...limit,
    action: groupApprovalAction(limit.operation, limit.action),
  }))
  const operationOptions = OPERATION_GROUPS.map((group) => ({
    label: group.label,
    options: group.operations.map((value) => ({ value, label: OPERATION_LABELS_FOR_LIMIT[value] || value })),
  }))
  const actionOptions = SESSION_APPROVAL_ACTION_OPTIONS.map((option) => ({ value: option.value, label: option.label }))
  const environmentPolicy: AgentEnvironmentPolicy = group.spec.environmentPolicy || {}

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
      title: msg('变更全组操作上限 ·') + ' ' + name,
      content: (
        <div>
          {msg('影响本组全部会话。请核对新旧上限。')}
          <pre className="max-h-72 overflow-auto whitespace-pre-wrap">
            {JSON.stringify({ [msg('原上限')]: operationLimits, [msg('新上限')]: limits }, null, 2)}
          </pre>
        </div>
      ),
      okText: msg('确认更新'),
      cancelText: msg('取消'),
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
      title: wider ? msg('允许范围将从指定能力扩大到不限') : msg('确认变更全组环境能力'),
      content: (
        <div>
          {msg('对')} {name} {msg('当前及未来的所有会话生效。拒绝项仍优先。')}
          <pre className="max-h-72 overflow-auto whitespace-pre-wrap">
            {JSON.stringify({ [msg('原规则')]: environmentPolicy, [msg('新规则')]: policy }, null, 2)}
          </pre>
        </div>
      ),
      okText: msg('确认更新'),
      okButtonProps: { danger: wider },
      cancelText: msg('取消'),
      onOk: () => save.mutateAsync({ environmentPolicy: policy }),
    })
  }

  const readOnlyText = restricted
    ? msg('受限工作空间只支持查看资源组规则。')
    : denied
      ? msg('当前账号没有修改 {{0}} 资源组的权限（resourcegroups 的 patch 权限）。', namespace)
      : undefined
  const saving = save.isPending
  const editProps = { disabled: !canWrite || saving, title: readOnlyText, size: 'small' as const }
  const allowed = environmentPolicy.allowedCapabilities || []
  const deniedCapabilities = environmentPolicy.deniedCapabilities || []
  const capabilityNames = (values: string[]) => values.map((value) => ENVIRONMENT_CAPABILITY_LABELS[value] || value).join(msg('、'))
  const environmentSummary =
    [
      allowed.length ? msg('仅允许 {{0}} 项', allowed.length) : '',
      deniedCapabilities.length ? msg('禁止 {{0}} 项', deniedCapabilities.length) : '',
    ]
      .filter(Boolean)
      .join(msg('、')) || msg('未设置限制')

  return (
    <>
      {readOnlyText ? <Alert className="mb-3" type="info" showIcon title={readOnlyText} /> : null}
      <Panel className="mb-4" data-test="group-access-policy">
        <PanelToolbar start={<SectionTitle>{msg('权限上限')}</SectionTitle>} end={saving ? msg('正在保存…') : null} />
        <Rule id="read" title={msg('默认读取')} summary={groupReadSummary(group)} open>
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-ink-weak">{msg('读取策略适用于组成员，额外授权单独生效。')}</span>
            <Button {...editProps} icon={<Pencil size={13} />} onClick={editRead} data-test="edit-group-read-policy">
              {msg('编辑读取')}
            </Button>
          </div>
          {!restricted ? <GroupDefaultScope api={api} group={group} /> : null}
        </Rule>
        <Rule
          id="operations"
          title={msg('操作上限')}
          summary={operationLimits.length ? msg('{{0}} 条规则', operationLimits.length) : msg('未设置限制')}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-ink-weak">{msg('会话可收紧审批要求，不能放宽组内限制。')}</span>
            <Button {...editProps} icon={<Pencil size={13} />} onClick={editLimits} data-test="edit-group-operation-limits">
              {msg('编辑操作上限')}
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
                  title: msg('操作'),
                  dataIndex: 'operation',
                  render: (value: string) => OPERATION_LABELS_FOR_LIMIT[value] || value,
                },
                {
                  title: msg('上限'),
                  dataIndex: 'action',
                  render: (value: string) => SESSION_APPROVAL_ACTION_LABELS[value as keyof typeof SESSION_APPROVAL_ACTION_LABELS] || value,
                },
              ]}
            />
          ) : null}
        </Rule>
        {!restricted ? (
          <Rule id="environment" title={msg('环境能力上限')} summary={environmentSummary}>
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
              <div className="grid min-w-0 gap-1 text-xs text-ink-weak [overflow-wrap:anywhere]">
                <span>{allowed.length ? msg('仅允许') + ' ' + capabilityNames(allowed) : msg('允许所有未禁止的环境能力')}</span>
                {deniedCapabilities.length ? (
                  <span>
                    {msg('禁止')} {capabilityNames(deniedCapabilities)}
                  </span>
                ) : null}
              </div>
              <Button {...editProps} icon={<Pencil size={13} />} onClick={editCapabilities} data-test="edit-group-environment-policy">
                {msg('编辑环境能力')}
              </Button>
            </div>
          </Rule>
        ) : null}
      </Panel>

      {readOpen ? (
        <Modal
          open
          width={640}
          title={msg('编辑默认读取 · {{0}}', group.spec.displayName || name)}
          okText={msg('保存')}
          cancelText={msg('取消')}
          confirmLoading={saving}
          onOk={() => void submitRead()}
          onCancel={() => setReadOpen(false)}
          data-test="edit-group-read-policy-modal"
        >
          {error ? <Alert className="mb-3" type="error" showIcon title={msg('默认读取未保存')} description={error} /> : null}
          <Form form={readForm} layout="vertical">
            <Form.Item
              name="allowMembers"
              label={msg('允许读取组成员')}
              valuePropName="checked"
              extra={msg('关闭后，本组会话不再默认读取成员。额外授权仍然生效。')}
            >
              <Switch checkedChildren={msg('允许')} unCheckedChildren={msg('不允许')} data-test="group-read-allow-members" />
            </Form.Item>
            <Form.Item
              name="contents"
              label={msg('允许读取的内容')}
              extra={readDisabled ? undefined : msg('清空选择后沿用系统默认的基本信息、事件和日志。')}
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
          title={msg('编辑操作上限 · {{0}}', group.spec.displayName || name)}
          okText={msg('保存')}
          cancelText={msg('取消')}
          confirmLoading={saving}
          onOk={() => void submitLimits()}
          onCancel={() => setLimitsOpen(false)}
          data-test="edit-group-operation-limits-modal"
        >
          {error ? <Alert className="mb-3" type="error" showIcon title={msg('操作上限未保存')} description={error} /> : null}
          <Typography.Paragraph type="secondary" className="!mb-3 text-xs">
            {msg('会话可收紧组内限制。未列出的操作遵循会话自身规则。')}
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
                        rules={[{ required: true, message: msg('请选择操作') }]}
                      >
                        <Select
                          showSearch={{ optionFilterProp: ['label', 'value'] }}
                          options={operationOptions}
                          placeholder={msg('选择操作')}
                          data-test={`operation-limit-operation-${field.name}`}
                        />
                      </Form.Item>
                      <Form.Item name={[field.name, 'action']} className="!mb-0 min-w-0 flex-1 sm:flex-none sm:!w-44">
                        <Select options={actionOptions} data-test={`operation-limit-action-${field.name}`} />
                      </Form.Item>
                      <Button
                        type="text"
                        danger
                        icon={<Trash2 size={14} />}
                        aria-label={msg('移除第 {{0}} 条操作上限', field.name + 1)}
                        onClick={() => remove(field.name)}
                      />
                    </div>
                  ))}
                  <Button size="small" onClick={() => add({ action: 'Deny' })} data-test="add-operation-limit">
                    {msg('添加操作上限')}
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
          title={msg('编辑环境能力 · {{0}}', group.spec.displayName || name)}
          okText={msg('保存')}
          cancelText={msg('取消')}
          confirmLoading={saving}
          onOk={() => void submitCapabilities()}
          onCancel={() => setCapabilitiesOpen(false)}
          data-test="edit-group-environment-policy-modal"
        >
          {error ? <Alert className="mb-3" type="error" showIcon title={msg('环境能力未保存')} description={error} /> : null}
          <Typography.Paragraph type="secondary" className="!mb-3 text-xs">
            {msg('允许列表留空表示除禁止项外不限制。Shell 与文件写入是高权限能力，开启前请确认环境隔离。')}
          </Typography.Paragraph>
          <Form form={capabilitiesForm} layout="vertical">
            <Form.Item name="allowedCapabilities" label={msg('允许的环境能力')}>
              <Select
                mode="multiple"
                allowClear
                options={ENVIRONMENT_CAPABILITY_OPTIONS.map((option) => ({ value: option.value, label: option.label }))}
                placeholder={msg('留空表示不限制')}
                data-test="group-environment-allowed"
              />
            </Form.Item>
            <Form.Item name="deniedCapabilities" label={msg('禁止的环境能力')} extra={msg('禁止优先于允许。')}>
              <Select
                mode="multiple"
                allowClear
                options={ENVIRONMENT_CAPABILITY_OPTIONS.map((option) => ({ value: option.value, label: option.label }))}
                placeholder={msg('选择要禁止的能力')}
                data-test="group-environment-denied"
              />
            </Form.Item>
          </Form>
        </Modal>
      ) : null}
    </>
  )
}
