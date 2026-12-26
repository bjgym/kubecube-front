import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Checkbox, Descriptions, Form, Modal, Select, Switch, Table, Tag, Typography, message } from 'antd'
import { KeyRound, Link2, Pencil, Trash2 } from 'lucide-react'
import { useState } from 'react'
import type { AgentApi } from '@/api/agent'
import type { AgentEnvironmentPolicy, AgentHelmReleaseBinding, AgentOperationLimit, AgentReadPolicy, ResourceGroup } from '@/types/agent'
import {
  ENVIRONMENT_CAPABILITY_OPTIONS,
  SESSION_APPROVAL_ACTION_LABELS,
  SESSION_APPROVAL_ACTION_OPTIONS,
  SESSION_APPROVAL_OPERATION_LABELS,
} from '@/domain/agent-session-unified'
import { Card, Panel, PanelBody, Section } from '@/shell/components/primitives.tsx'
import { userFacingError } from '../../shared'
import { useAgentAccess } from '../use-access'
import { HelmBindingDialog } from './HelmBindingDialog'

type ReadContent = 'basic' | 'events' | 'logs' | 'yaml'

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

function readContentsOf(policy?: AgentReadPolicy): string[] {
  return (policy?.contents || []).filter((value): value is string => Boolean(value))
}

/** The read policy a form submits: every named class kept once, in the fixed order. */
export function cleanReadPolicy(input?: AgentReadPolicy | null): AgentReadPolicy {
  const allowed = new Set((input?.contents || []).map((value) => String(value)))
  return {
    allowMembers: Boolean(input?.allowMembers),
    contents: READ_CONTENT_OPTIONS.map((option) => option.value).filter((value) => allowed.has(value)),
  }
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

/**
 * The group's authorization ceiling: what sessions in it may read by default,
 * which operations they may perform at all, which environment capabilities
 * they may hold, and which Helm releases are associated with it.
 *
 * These are the policy fields on the group object that bound every session in
 * it. A session narrows them; none of them can be widened from a session, so
 * the panel states them as a ceiling rather than as an offer.
 */
export function GroupAccessPolicy({
  api,
  group,
  cluster,
  restricted = false,
  onConnectHelm,
}: {
  api: AgentApi
  group: ResourceGroup
  cluster: string
  /** A namespace-grain workspace: no sandbox, no member-side write webhook. */
  restricted?: boolean
  /** Open the session wizard for one associated release. */
  onConnectHelm?: (binding: AgentHelmReleaseBinding) => void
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
  const [limitsForm] = Form.useForm<{ limits: AgentOperationLimit[] }>()
  const [capabilitiesForm] = Form.useForm<{ allowedCapabilities: string[]; deniedCapabilities: string[] }>()

  // Writing a policy is the group's patch permission. A reader keeps the panel
  // visible but gets no edit action; the server re-checks the same verb.
  const write = useAgentAccess({
    cluster,
    namespace,
    verb: 'patch',
    resource: 'resourcegroups',
    enabled: Boolean(cluster && namespace),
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
    onError: (err) => setError(userFacingError(err)),
  })

  const readPolicy = group.spec.readPolicy || {}
  const operationLimits = group.spec.operationLimits || []
  const environmentPolicy: AgentEnvironmentPolicy = group.spec.environmentPolicy || {}
  const helmBindings = group.spec.helmBindings || []

  const editRead = () => {
    setError('')
    readForm.setFieldsValue({
      allowMembers: Boolean(readPolicy.allowMembers),
      contents: readContentsOf(readPolicy) as ReadContent[],
    })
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
    save.mutate({ readPolicy: cleanReadPolicy(values) })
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

  const writeDeniedText = `当前账号没有在命名空间 ${namespace || '—'} 修改资源组的权限（resourcegroups 的 patch 权限）。权限上限只能查看。`
  const restrictedText = `受限工作空间（${cluster || '—'} / ${namespace || '—'}）只提供只读会话，不能在控制台修改资源组权限上限。`
  const readOnlyText = restricted ? restrictedText : writeDeniedText
  const readOnly = restricted || denied
  const saving = save.isPending

  return (
    <>
      {readOnly ? <Alert className="mb-4" type="info" showIcon title="只读查看" description={readOnlyText} /> : null}
      {saving ? (
        <Alert className="mb-4" type="info" showIcon title="正在保存资源组权限上限" description="保存完成后本组所有会话按新上限生效。" />
      ) : null}
      <Panel className="mb-4" data-test="group-access-policy">
        <PanelBody>
          <Section
            title="权限上限"
            description="资源组的治理上限，本组所有会话都受它约束，会话只能进一步缩小。这里只能在本组所在的集群与命名空间内设置，不能放行跨集群或跨命名空间的对象。"
          >
            <Card className="mb-3" tone="sunken">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <Typography.Text strong>默认读取</Typography.Text>
                  <Typography.Paragraph type="secondary" className="!mt-1 !mb-0 text-xs">
                    基本信息、事件、日志与完整 YAML 分别授权。空清单沿用基本信息、事件和日志。暂停默认读取不撤销额外授权。
                  </Typography.Paragraph>
                </div>
                <Button
                  size="small"
                  icon={<Pencil size={13} />}
                  disabled={!canWrite}
                  title={readOnly ? readOnlyText : undefined}
                  onClick={editRead}
                  data-test="edit-group-read-policy"
                >
                  编辑读取
                </Button>
              </div>
              <Descriptions
                className="mt-2"
                bordered
                size="small"
                column={{ xs: 1, md: 2 }}
                items={[
                  { key: 'members', label: '读取组成员', children: readPolicy.allowMembers ? '允许' : '不允许' },
                  {
                    key: 'contents',
                    label: '读取内容',
                    children: readContentsOf(readPolicy).length ? (
                      <span className="flex flex-wrap gap-1">
                        {readContentsOf(readPolicy).map((value) => (
                          <Tag key={value} className="!mr-0">
                            {READ_CONTENT_LABELS[value] || value}
                          </Tag>
                        ))}
                      </span>
                    ) : (
                      <Typography.Text type="secondary" className="text-xs">
                        legacy 基线：基本信息、事件与日志，不含完整 YAML
                      </Typography.Text>
                    ),
                  },
                ]}
              />
            </Card>

            <Card className="mb-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <Typography.Text strong>操作上限</Typography.Text>
                  <Typography.Paragraph type="secondary" className="!mt-1 !mb-0 text-xs">
                    对具体操作的治理上限：禁止的操作不能被会话解除，强制人工审批或变更单不能被降级为免审批。
                  </Typography.Paragraph>
                </div>
                <Button
                  size="small"
                  icon={<Pencil size={13} />}
                  disabled={!canWrite}
                  title={readOnly ? readOnlyText : undefined}
                  onClick={editLimits}
                  data-test="edit-group-operation-limits"
                >
                  编辑操作上限
                </Button>
              </div>
              <Table<AgentOperationLimit>
                className="mt-2"
                size="small"
                pagination={false}
                rowKey={(limit) => limit.operation}
                dataSource={operationLimits}
                locale={{ emptyText: '未设置操作上限：会话可按自身规则申请操作' }}
                columns={[
                  {
                    title: '操作',
                    dataIndex: 'operation',
                    render: (value: string) => OPERATION_LABELS_FOR_LIMIT[value] || value,
                  },
                  {
                    title: '上限',
                    dataIndex: 'action',
                    width: 160,
                    render: (value: string) =>
                      SESSION_APPROVAL_ACTION_LABELS[value as keyof typeof SESSION_APPROVAL_ACTION_LABELS] || value,
                  },
                ]}
              />
            </Card>

            {!restricted ? (
              <Card className="mb-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <Typography.Text strong>环境能力上限</Typography.Text>
                    <Typography.Paragraph type="secondary" className="!mt-1 !mb-0 text-xs">
                      限制会话在智能体环境内可做的事（文件、Shell、进程、浏览器、中间件与生命周期）；模板策略另行限制可用的模板。
                    </Typography.Paragraph>
                  </div>
                  <Button
                    size="small"
                    icon={<Pencil size={13} />}
                    disabled={!canWrite}
                    title={readOnly ? readOnlyText : undefined}
                    onClick={editCapabilities}
                    data-test="edit-group-environment-policy"
                  >
                    编辑环境能力
                  </Button>
                </div>
                <Descriptions
                  className="mt-2"
                  bordered
                  size="small"
                  column={1}
                  items={[
                    {
                      key: 'allowed',
                      label: '允许的环境能力',
                      children: (environmentPolicy.allowedCapabilities || []).length ? (
                        <span className="flex flex-wrap gap-1">
                          {(environmentPolicy.allowedCapabilities || []).map((value) => (
                            <Tag key={value} className="!mr-0">
                              {ENVIRONMENT_CAPABILITY_LABELS[value] || value}
                            </Tag>
                          ))}
                        </span>
                      ) : (
                        <Typography.Text type="secondary" className="text-xs">
                          不限制（除下方禁止项）
                        </Typography.Text>
                      ),
                    },
                    {
                      key: 'denied',
                      label: '禁止的环境能力',
                      children: (environmentPolicy.deniedCapabilities || []).length ? (
                        <span className="flex flex-wrap gap-1">
                          {(environmentPolicy.deniedCapabilities || []).map((value) => (
                            <Tag key={value} className="!mr-0">
                              {ENVIRONMENT_CAPABILITY_LABELS[value] || value}
                            </Tag>
                          ))}
                        </span>
                      ) : (
                        <Typography.Text type="secondary" className="text-xs">
                          未禁止
                        </Typography.Text>
                      ),
                    },
                  ]}
                />
              </Card>
            ) : null}

            <Section
              title="关联的 Helm Release"
              description="资源组显式关联的 Helm Release，只能属于本组所在的集群与命名空间。移除关联不会卸载 Release，但之后不能再为该 Release 创建 Helm 管理会话。"
              extra={
                <Button
                  size="small"
                  icon={<Link2 size={13} />}
                  disabled={!canWrite || saving}
                  title={readOnly ? readOnlyText : undefined}
                  onClick={() => setBindOpen(true)}
                  data-test="bind-helm-release"
                >
                  关联已有 Release
                </Button>
              }
            >
              <Table<AgentHelmReleaseBinding>
                size="small"
                pagination={false}
                rowKey={(binding) => `${binding.cluster}/${binding.namespace}/${binding.name}`}
                dataSource={helmBindings}
                locale={{ emptyText: '还没有关联 Helm Release' }}
                columns={[
                  { title: 'Release', dataIndex: 'name' },
                  { title: '命名空间', dataIndex: 'namespace', width: 160 },
                  {
                    title: 'Chart 版本 / 修订',
                    key: 'version',
                    width: 160,
                    render: (_, binding) => `${binding.chartVersion || '—'} / ${binding.revision ?? '—'}`,
                  },
                  {
                    title: '操作',
                    key: 'actions',
                    width: 180,
                    render: (_, binding) => (
                      <div className="flex flex-wrap items-center gap-1">
                        {onConnectHelm ? (
                          <Button
                            type="link"
                            size="small"
                            icon={<KeyRound size={13} />}
                            data-test={`helm-binding-connect-${binding.name}`}
                            aria-label={'接入 AI · Helm ' + binding.name}
                            onClick={() => onConnectHelm(binding)}
                          >
                            接入 AI
                          </Button>
                        ) : null}
                        <Button
                          type="link"
                          size="small"
                          danger
                          icon={<Trash2 size={13} />}
                          disabled={!canWrite || saving}
                          title={readOnly ? readOnlyText : undefined}
                          data-test={`remove-helm-binding-${binding.name}`}
                          onClick={() =>
                            Modal.confirm({
                              title: '移除 Helm Release 关联',
                              content: `把 ${binding.namespace}/${binding.name} 从资源组 ${name} 中移除；Release 本身不会被卸载。`,
                              okText: '确认移除',
                              okButtonProps: { danger: true },
                              cancelText: '取消',
                              onOk: () => removeBinding(binding),
                            })
                          }
                        >
                          移除
                        </Button>
                      </div>
                    ),
                  },
                ]}
              />
            </Section>
          </Section>
        </PanelBody>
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
              extra="关闭后，本组会话默认不读取任何组成员，除非另有明确授权。"
            >
              <Switch checkedChildren="允许" unCheckedChildren="不允许" data-test="group-read-allow-members" />
            </Form.Item>
            <Form.Item name="contents" label="允许读取的内容" extra="每类读取单独授权；留空保持 legacy 基线（基本信息、事件与日志）。">
              <Checkbox.Group className="grid gap-2 md:grid-cols-2">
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
            上限只会收紧：禁止的操作不能被会话解除；人工审批和变更单不能降级为免审批。未列出的操作由会话自身的规则决定。
          </Typography.Paragraph>
          <Form form={limitsForm} layout="vertical">
            <Form.List name="limits">
              {(fields, { add, remove }) => (
                <div className="grid gap-2">
                  {fields.map((field) => (
                    <div key={field.key} className="flex items-start gap-2">
                      <Form.Item
                        name={[field.name, 'operation']}
                        className="!mb-0 min-w-0 flex-1"
                        rules={[{ required: true, message: '请选择操作' }]}
                      >
                        <Select
                          showSearch
                          options={OPERATION_OPTIONS}
                          placeholder="选择操作"
                          data-test={`operation-limit-operation-${field.name}`}
                        />
                      </Form.Item>
                      <Form.Item name={[field.name, 'action']} className="!mb-0 !w-44">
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
