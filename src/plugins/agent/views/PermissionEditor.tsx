import type { Context } from '@deepseek-ai/cordis'
import { useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Collapse, Form, Input, Modal, Radio, Select, Switch, Typography, message } from 'antd'
import { useState } from 'react'
import type { AgentApi, AgentPermissionInput } from '@/api/agent'
import { permissionBody } from '@/api/agent'
import { permissionCreateDenied } from '@/domain/agent-access'
import {
  EXECUTION_LABELS,
  PERMISSION_OPERATIONS,
  PERMISSION_TASKS,
  isMutatingOperation,
  parseCommaList,
  parseLineList,
  parseTargetObjects,
  permissionDraftProblem,
  permissionRiskReasons,
  taskOfOperations,
  type PermissionDraft,
} from '@/domain/agent-permission-draft'
import { parseKinds, parseMatchLabels, parseNamespaces, TTL_OPTIONS } from '@/domain/agent-session'
import type {
  AgentGroupRef,
  AgentPermission,
  AgentPermissionExecution,
  AgentPermissionOperation,
  AgentSession,
  ResourceGroup,
} from '@/types/agent'
import { fromYAML, toYAML, validateYAML } from '@/utils/yaml'
import { userFacingError, YamlEditorModal } from '../../shared'
import { useAgentAccess } from '../use-access'
import { agentPermissionsQueryKey } from '../use-permissions'

function confirmHighRisk(reasons: string[]): Promise<boolean> {
  return new Promise((resolve) => {
    Modal.confirm({
      title: '确认高风险授权',
      content: (
        <div>
          <Typography.Paragraph>这条授权会允许以下高风险能力，创建后立即生效：</Typography.Paragraph>
          <ul className="mb-0 list-disc pl-5">
            {reasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        </div>
      ),
      okText: '确认创建',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: () => resolve(true),
      onCancel: () => resolve(false),
    })
  })
}

export function groupRefOf(group: ResourceGroup, cluster: string, namespace: string): AgentGroupRef {
  return {
    name: group.metadata.name,
    namespace: group.metadata.namespace || namespace,
    cluster: group.spec.cluster || cluster,
    uid: String(group.metadata.uid || group.status?.groupUID || ''),
  }
}

/**
 * The create form for one authorization. It starts from a task ("read",
 * "create/delete", "exec"), keeps the operation list editable for a custom
 * grant, and only asks for the high-risk execution choice when an operation
 * needs one. A YAML tab opens the same form's current object in the shell's
 * Monaco editor so an advanced user can edit the full contract directly.
 */
export function PermissionCreateDialog({
  api,
  namespace,
  cluster,
  group,
  session,
  defaultScope = session ? 'session' : 'group',
  ctx,
  onClose,
}: {
  api: AgentApi
  namespace: string
  cluster: string
  group: ResourceGroup
  session?: AgentSession
  defaultScope?: 'session' | 'group'
  ctx?: Context
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const [scope, setScope] = useState<'session' | 'group'>(session ? defaultScope : 'group')
  const [name, setName] = useState('')
  const [namespaces, setNamespaces] = useState(session?.metadata.namespace || namespace)
  const [task, setTask] = useState<'read' | 'change' | 'exec' | 'custom'>('read')
  const [operations, setOperations] = useState<AgentPermissionOperation[]>(
    PERMISSION_TASKS.find((entry) => entry.value === 'read')?.operations || [],
  )
  const [execution, setExecution] = useState<AgentPermissionExecution | ''>('')
  const [effect, setEffect] = useState<'Allow' | 'Deny'>('Allow')
  const [ttl, setTtl] = useState('')
  const [kinds, setKinds] = useState('')
  const [labels, setLabels] = useState('')
  const [annotations, setAnnotations] = useState('')
  const [objectsText, setObjectsText] = useState('')
  const [excludeKinds, setExcludeKinds] = useState('')
  const [excludeObjectsText, setExcludeObjectsText] = useState('')
  const [execContainers, setExecContainers] = useState('')
  const [execCommands, setExecCommands] = useState('')
  const [execTimeout, setExecTimeout] = useState('')
  const [execInteractive, setExecInteractive] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [attempted, setAttempted] = useState(false)
  const [yamlOpen, setYamlOpen] = useState(false)
  const [yamlValue, setYamlValue] = useState('')
  const [yamlError, setYamlError] = useState('')

  const createPermission = useAgentAccess({ cluster, namespace, verb: 'create', resource: 'agentpermissions' })
  const createDenied = createPermission.data === false
  const parsedNamespaces = parseNamespaces(namespaces)
  const parsedKinds = parseKinds(kinds)
  const parsedExcludeKinds = parseKinds(excludeKinds)
  const labelParse = parseMatchLabels(labels)
  const annotationParse = parseMatchLabels(annotations)
  const objectsParse = parseTargetObjects(objectsText)
  const excludeObjectsParse = parseTargetObjects(excludeObjectsText)
  const mutating = operations.some(isMutatingOperation)
  const execSelected = operations.includes('exec')

  const draft: PermissionDraft = {
    name: name.trim(),
    namespaces: parsedNamespaces,
    operations,
    execution,
    kinds: parsedKinds,
    matchLabels: labelParse.labels,
    matchAnnotations: annotationParse.labels,
    objects: objectsParse.objects,
    excludeKinds: parsedExcludeKinds,
    excludeObjects: excludeObjectsParse.objects,
    execContainers: parseCommaList(execContainers),
    execCommands: parseLineList(execCommands),
    execTimeout: execTimeout.trim(),
    execInteractive,
    effect,
    ttl,
    objectProblem: objectsParse.problem,
    excludeObjectProblem: excludeObjectsParse.problem,
  }
  const problem =
    permissionDraftProblem(draft) ||
    labelParse.problem ||
    annotationParse.problem ||
    (scope === 'session' && !session ? '当前上下文没有会话，无法创建会话授权' : null)

  const inputOfDraft = (): AgentPermissionInput => ({
    name: name.trim(),
    namespace,
    cluster,
    scope,
    ...(scope === 'group'
      ? { group: { ...groupRefOf(group, cluster, namespace) } }
      : session
        ? {
            session: {
              name: session.metadata.name,
              namespace: session.metadata.namespace || namespace,
              ...(session.metadata.uid ? { uid: String(session.metadata.uid) } : {}),
            },
          }
        : {}),
    namespaces: parsedNamespaces,
    kinds: parsedKinds,
    matchLabels: labelParse.labels,
    matchAnnotations: annotationParse.labels,
    objects: objectsParse.objects,
    excludeKinds: parsedExcludeKinds,
    excludeObjects: excludeObjectsParse.objects,
    operations,
    ...(execution ? { execution } : {}),
    ...(execSelected
      ? {
          constraints: {
            exec: {
              ...(parseCommaList(execContainers).length ? { containers: parseCommaList(execContainers) } : {}),
              ...(parseLineList(execCommands).length ? { commands: parseLineList(execCommands) } : {}),
              ...(execTimeout.trim() ? { timeout: execTimeout.trim() } : {}),
              ...(execInteractive ? { interactive: true } : {}),
            },
          },
        }
      : {}),
    effect,
    ...(ttl.trim() ? { ttl: ttl.trim() } : {}),
  })

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: agentPermissionsQueryKey(namespace) })
    void queryClient.invalidateQueries({ queryKey: ['agent', 'permissions', group.metadata.namespace || namespace] })
  }

  const submit = async () => {
    setAttempted(true)
    if (createDenied) {
      void message.error(permissionCreateDenied(namespace))
      return
    }
    if (problem) {
      void message.error(problem)
      return
    }
    const reasons = permissionRiskReasons(draft)
    if (reasons.length && !(await confirmHighRisk(reasons))) return
    setSubmitting(true)
    try {
      await api.createAgentPermission(inputOfDraft())
      void message.success(`额外授权 ${name.trim()} 已创建`)
      invalidate()
      onClose()
    } catch (error) {
      void message.error(userFacingError(error))
    } finally {
      setSubmitting(false)
    }
  }

  const openYaml = () => {
    setYamlError('')
    setYamlValue(toYAML(permissionBody(inputOfDraft())))
    setYamlOpen(true)
  }

  const submitYaml = async () => {
    const syntax = validateYAML(yamlValue)
    if (syntax) {
      setYamlError(syntax)
      return
    }
    let object: Record<string, unknown>
    try {
      object = fromYAML<Record<string, unknown>>(yamlValue)
    } catch (error) {
      setYamlError(error instanceof Error ? error.message : 'YAML 无法解析')
      return
    }
    const metadata = (object.metadata || {}) as Record<string, unknown>
    if (!object.kind || object.kind !== 'AgentPermission') {
      setYamlError('kind 必须是 AgentPermission')
      return
    }
    const spec = (object.spec || {}) as Record<string, unknown>
    if (!Array.isArray(spec.operations) && !Array.isArray(spec.tools)) {
      setYamlError('spec.operations 或 spec.tools 至少要有一项')
      return
    }
    const yamlName = String(metadata.name || '').trim()
    if (!yamlName) {
      setYamlError('metadata.name 不能为空')
      return
    }
    const normalized = {
      ...object,
      apiVersion: object.apiVersion || 'app.kubecube.io/v1',
      metadata: { ...metadata, name: yamlName, namespace, uid: metadata.uid || undefined },
    }
    setSubmitting(true)
    try {
      await api.createAgentPermissionObject(normalized as AgentPermission)
      void message.success(`额外授权 ${yamlName} 已创建`)
      invalidate()
      setYamlOpen(false)
      onClose()
    } catch (error) {
      setYamlError(userFacingError(error))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <>
      <Modal
        open
        title={session ? `追加授权 · ${session.metadata.name}` : `追加资源组授权 · ${group.metadata.name}`}
        onOk={submit}
        onCancel={onClose}
        okText="创建"
        cancelText="取消"
        confirmLoading={submitting}
        okButtonProps={{ disabled: createDenied }}
        width={760}
        destroyOnHidden
        data-test="create-permission-modal"
      >
        {createDenied ? (
          <Alert
            className="mb-3"
            type="warning"
            showIcon
            title="没有创建授权的权限"
            description={permissionCreateDenied(namespace)}
            action={
              <Button size="small" loading={createPermission.isFetching} onClick={() => void createPermission.refetch()}>
                重新检查
              </Button>
            }
          />
        ) : null}
        {attempted && problem ? <Alert className="mb-3" type="warning" showIcon title="请检查填写" description={problem} /> : null}
        <Form layout="vertical">
          <div className="grid gap-x-4 md:grid-cols-2">
            <Form.Item label="授权名称" required>
              <Input placeholder="如 perm-shop-readonly" value={name} onChange={(event) => setName(event.target.value)} />
            </Form.Item>
            {session ? (
              <Form.Item label="授权范围" extra="全组授权会作用于该组所有会话，包括之后新建的会话。">
                <Radio.Group
                  value={scope}
                  onChange={(event) => setScope(event.target.value as 'session' | 'group')}
                  options={[
                    { value: 'session', label: '当前会话' },
                    { value: 'group', label: '整个资源组' },
                  ]}
                  data-test="permission-scope"
                />
              </Form.Item>
            ) : null}
          </div>
          <Form.Item label="可操作的命名空间" required extra="默认当前空间；多个用逗号分隔。">
            <Input
              placeholder="如 online-shop, shop-staging"
              value={namespaces}
              onChange={(event) => setNamespaces(event.target.value)}
              data-test="permission-namespaces"
            />
          </Form.Item>
          <Form.Item label="任务" required extra="任务只是快速填入能力，下面的能力列表仍可逐项调整。">
            <Radio.Group
              value={task}
              onChange={(event) => {
                const next = event.target.value as 'read' | 'change' | 'exec' | 'custom'
                setTask(next)
                if (next !== 'custom') {
                  setOperations(PERMISSION_TASKS.find((entry) => entry.value === next)?.operations || [])
                }
              }}
              options={PERMISSION_TASKS.map((entry) => ({ value: entry.value, label: entry.label }))}
              data-test="permission-task"
            />
          </Form.Item>
          <Form.Item label="能力" required extra="创建、删除和执行命令都需要在下面明确选择执行环境。">
            <Select
              mode="multiple"
              value={operations}
              options={PERMISSION_OPERATIONS.map((operation) => ({
                value: operation.value,
                label: operation.label,
                title: operation.hint,
              }))}
              onChange={(next: AgentPermissionOperation[]) => {
                setOperations(next)
                setTask(taskOfOperations(next))
              }}
              optionFilterProp="label"
              data-test="permission-operations"
            />
          </Form.Item>
          {mutating ? (
            <>
              {execution === '' ? (
                <Alert
                  className="mb-3"
                  type="warning"
                  showIcon
                  title="请选择执行环境"
                  description="没有执行环境的创建、删除或执行授权会被平台判定为无效。"
                />
              ) : execution === 'direct' ? (
                <Alert
                  className="mb-3"
                  type="error"
                  showIcon
                  title="直接执行会写入生产"
                  description="直接执行不经过沙箱或变更单审批；请确认对象范围和能力都足够小。"
                />
              ) : null}
              <Form.Item label="执行环境" required>
                <Radio.Group
                  value={execution || undefined}
                  onChange={(event) => setExecution(event.target.value as AgentPermissionExecution)}
                  options={(Object.keys(EXECUTION_LABELS) as AgentPermissionExecution[]).map((value) => ({
                    value,
                    label: EXECUTION_LABELS[value],
                  }))}
                  data-test="permission-execution"
                />
                <Typography.Paragraph type="secondary" className="!mt-1 !mb-0 text-xs">
                  只有「直接执行」会启用创建/更新、删除和 Pod exec
                  这些直接工具。选择「仅沙箱」或「仅变更单」当前只记录意图，不会启用这些工具，也不会改变既有沙箱写入或变更单流程。
                </Typography.Paragraph>
              </Form.Item>
            </>
          ) : null}
          {execSelected ? (
            <Collapse
              size="small"
              className="mb-4"
              items={[
                {
                  key: 'exec',
                  label: '执行命令约束（建议填写）',
                  children: (
                    <>
                      <Form.Item label="允许的容器" extra="多个用逗号分隔；留空表示任意容器。">
                        <Input
                          placeholder="如 app, sidecar"
                          value={execContainers}
                          onChange={(event) => setExecContainers(event.target.value)}
                        />
                      </Form.Item>
                      <Form.Item label="命令前缀" extra="每行一个前缀；留空表示任意命令。">
                        <Input.TextArea
                          rows={3}
                          placeholder={'如 echo\nkubectl get'}
                          value={execCommands}
                          onChange={(event) => setExecCommands(event.target.value)}
                        />
                      </Form.Item>
                      <div className="grid gap-x-4 md:grid-cols-2">
                        <Form.Item label="超时" extra="形如 30s、2m；受授权上限约束。">
                          <Input placeholder="30s" value={execTimeout} onChange={(event) => setExecTimeout(event.target.value)} />
                        </Form.Item>
                        <Form.Item label="交互式执行">
                          <Switch checked={execInteractive} onChange={setExecInteractive} data-test="exec-interactive" />
                        </Form.Item>
                      </div>
                    </>
                  ),
                },
              ]}
            />
          ) : null}
          <Collapse
            size="small"
            className="mb-4"
            items={[
              {
                key: 'advanced',
                label: '高级范围：对象、类型、标签与排除',
                children: (
                  <>
                    <Form.Item label="效果">
                      <Select
                        value={effect}
                        options={[
                          { value: 'Allow', label: '允许' },
                          { value: 'Deny', label: '拒绝（优先于允许）' },
                        ]}
                        onChange={setEffect}
                        data-test="permission-effect"
                      />
                    </Form.Item>
                    <Form.Item
                      label="对象类型"
                      extra="完整写法如 apps/v1/Deployment、serving.knative.dev/v1/Service；留空表示全部命名空间类型，包括 CRD 的一类对象，无需逐个打标签。"
                    >
                      <Input
                        placeholder="如 apps/v1/Deployment, v1/ConfigMap；留空表示全部"
                        value={kinds}
                        onChange={(event) => setKinds(event.target.value)}
                      />
                    </Form.Item>
                    <div className="grid gap-x-4 md:grid-cols-2">
                      <Form.Item label="标签选择" extra="key=value，多个用逗号分隔。">
                        <Input placeholder="如 app=shop-web" value={labels} onChange={(event) => setLabels(event.target.value)} />
                      </Form.Item>
                      <Form.Item label="注解选择" extra="key=value，多个用逗号分隔。">
                        <Input placeholder="如 team=shop" value={annotations} onChange={(event) => setAnnotations(event.target.value)} />
                      </Form.Item>
                    </div>
                    <Form.Item
                      label="精确对象"
                      extra="每行一个：namespace apiVersion Kind name [uid]。建议带 UID，避免删除后同名重建的对象继承授权；可在对象详情中复制 UID。"
                    >
                      <Input.TextArea
                        rows={3}
                        placeholder={'online-shop apps/v1 Deployment web\nonline-shop v1 Pod web-0 0f5c…'}
                        value={objectsText}
                        onChange={(event) => setObjectsText(event.target.value)}
                        data-test="permission-objects"
                      />
                    </Form.Item>
                    <Form.Item label="排除对象类型" extra="完整写法；排除优先于命中。">
                      <Input placeholder="如 v1/Secret" value={excludeKinds} onChange={(event) => setExcludeKinds(event.target.value)} />
                    </Form.Item>
                    <Form.Item label="排除精确对象" extra="每行一个：namespace apiVersion Kind name [uid]。">
                      <Input.TextArea rows={2} value={excludeObjectsText} onChange={(event) => setExcludeObjectsText(event.target.value)} />
                    </Form.Item>
                    <Form.Item label="有效期">
                      <Select
                        allowClear
                        placeholder="不限制"
                        value={ttl || undefined}
                        options={TTL_OPTIONS.map((option) => ({ value: option.value, label: option.label }))}
                        onChange={(value) => setTtl(value || '')}
                        data-test="permission-ttl"
                      />
                    </Form.Item>
                  </>
                ),
              },
            ]}
          />
        </Form>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Typography.Text type="secondary" className="text-xs">
            查看有效权限和模拟结果可在创建后到资源组的「权限模拟」中验证。
          </Typography.Text>
          <Button size="small" onClick={openYaml} disabled={!ctx} data-test="permission-yaml-mode">
            YAML 模式
          </Button>
        </div>
      </Modal>
      {yamlOpen && ctx ? (
        <YamlEditorModal
          ctx={ctx}
          open
          title="YAML 模式 · AgentPermission"
          value={yamlValue}
          error={yamlError}
          submitting={submitting}
          onChange={setYamlValue}
          onCancel={() => setYamlOpen(false)}
          onSubmit={submitYaml}
        />
      ) : null}
    </>
  )
}
