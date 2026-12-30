import { msg, useMessage } from '@/shell/i18n/messages'
import type { Context } from '@deepseek-ai/cordis'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Collapse, Form, Input, Modal, Radio, Select, Switch, Typography, message } from 'antd'
import { useState } from 'react'
import type { AgentApi, AgentPermissionInput } from '@/api/agent'
import { permissionBody } from '@/api/agent'
import { directRequirements, permissionSample } from '@/domain/agent-permission-impact'
import { permissionCreateDenied } from '@/domain/agent-access'
import {
  EXECUTION_LABELS,
  PERMISSION_OPERATIONS,
  PERMISSION_TASKS,
  isPermissionKindToken,
  isMutatingOperation,
  parseCommaList,
  parseLineList,
  parseTargetObjectList,
  permissionKindLabel,
  permissionKindValue,
  permissionObjectLabel,
  permissionObjectValue,
  permissionPairValue,
  permissionDraftProblem,
  permissionRiskReasons,
  taskOfOperations,
  type PermissionDraft,
} from '@/domain/agent-permission-draft'
import { parseKinds, parseMatchLabelList, parseNamespaces, TTL_OPTIONS } from '@/domain/agent-session'
import type {
  AgentGroupRef,
  AgentPermission,
  AgentPermissionExecution,
  AgentPermissionOptionObject,
  AgentPermissionOptionPair,
  AgentPermissionOperation,
  AgentSession,
  ResourceGroup,
} from '@/types/agent'
import { fromYAML, toYAML, validateYAML } from '@/utils/yaml'
import { userFacingError, YamlEditorModal } from '../../shared'
import { useAgentAccess } from '../use-access'
import { agentPermissionsQueryKey } from '../use-permissions'

function confirmHighRisk(reasons: string[], spec: unknown): Promise<boolean> {
  return new Promise((resolve) => {
    Modal.confirm({
      title: msg('确认高风险授权'),
      content: (
        <div>
          <Typography.Paragraph>{msg('请核对授权对象、操作、范围和执行环境。创建后立即生效。')}</Typography.Paragraph>
          <ul className="mb-0 list-disc pl-5">
            {reasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
          <pre className="max-h-60 overflow-auto whitespace-pre-wrap">{toYAML(spec)}</pre>
        </div>
      ),
      okText: msg('确认创建'),
      okButtonProps: { danger: true },
      cancelText: msg('取消'),
      onOk: () => resolve(true),
      onCancel: () => resolve(false),
    })
  })
}

function permissionObjectChoices(objects: readonly AgentPermissionOptionObject[] | undefined): Array<{ value: string; label: string }> {
  const unique = new Map<string, { value: string; label: string }>()
  for (const object of objects ?? []) {
    if (!object.namespace || !object.apiVersion || !object.kind || !object.name) continue
    const value = permissionObjectValue(object)
    if (!unique.has(value)) unique.set(value, { value, label: permissionObjectLabel(object) })
  }
  return Array.from(unique.values())
}

function permissionPairChoices(pairs: readonly AgentPermissionOptionPair[] | undefined): Array<{ value: string; label: string }> {
  const unique = new Map<string, { value: string; label: string }>()
  for (const pair of pairs ?? []) {
    if (!pair.key || !pair.value) continue
    const value = permissionPairValue(pair)
    if (!unique.has(value)) unique.set(value, { value, label: value })
  }
  return Array.from(unique.values())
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
  scopeNamespaces,
  ctx,
  onClose,
}: {
  api: AgentApi
  namespace: string
  cluster: string
  group: ResourceGroup
  session?: AgentSession
  defaultScope?: 'session' | 'group'
  /** Namespaces the workspace scope can currently reach; manual entry stays available for others. */
  scopeNamespaces?: string[]
  ctx?: Context
  onClose: () => void
}) {
  const msg = useMessage()

  const queryClient = useQueryClient()
  const [scope, setScope] = useState<'session' | 'group'>(session ? defaultScope : 'group')
  const [name, setName] = useState('')
  const [namespaces, setNamespaces] = useState<string[]>([session?.metadata.namespace || namespace])
  const [task, setTask] = useState<'read' | 'change' | 'exec' | 'custom'>('read')
  const [operations, setOperations] = useState<AgentPermissionOperation[]>(
    PERMISSION_TASKS.find((entry) => entry.value === 'read')?.operations || [],
  )
  const [execution, setExecution] = useState<AgentPermissionExecution | ''>('')
  const [effect, setEffect] = useState<'Allow' | 'Deny'>('Allow')
  const [ttl, setTtl] = useState('')
  const [kinds, setKinds] = useState<string[]>([])
  const [labels, setLabels] = useState<string[]>([])
  const [annotations, setAnnotations] = useState<string[]>([])
  const [objects, setObjects] = useState<string[]>([])
  const [excludeKinds, setExcludeKinds] = useState<string[]>([])
  const [excludeObjects, setExcludeObjects] = useState<string[]>([])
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
  const parsedNamespaces = Array.from(new Set(namespaces.flatMap((value) => parseNamespaces(value))))
  const parsedKinds = Array.from(new Set(parseKinds(kinds.join(','))))
  const parsedExcludeKinds = Array.from(new Set(parseKinds(excludeKinds.join(','))))
  const labelParse = parseMatchLabelList(labels)
  const annotationParse = parseMatchLabelList(annotations)
  const objectsParse = parseTargetObjectList(objects)
  const excludeObjectsParse = parseTargetObjectList(excludeObjects)
  const mutating = operations.some(isMutatingOperation)
  const execSelected = operations.includes('exec')
  const optionNamespaces = [...parsedNamespaces].sort()
  const optionKinds = [...parsedKinds].filter(isPermissionKindToken).sort()

  const optionsQuery = useQuery({
    queryKey: ['agent', 'permission-options', cluster, namespace, group.metadata.name, optionNamespaces, optionKinds],
    queryFn: () =>
      api.listPermissionOptions(namespace, group.metadata.name, {
        cluster,
        namespaces: optionNamespaces,
        kinds: optionKinds,
      }),
    enabled: !createDenied && parsedNamespaces.length > 0 && Boolean(cluster && namespace),
    placeholderData: keepPreviousData,
  })

  const namespaceOptions = Array.from(new Set([...(scopeNamespaces || []), namespace, ...parsedNamespaces]))
    .filter(Boolean)
    .map((value) => ({ value, label: value }))
  const kindChoices = new Map<string, { value: string; label: string }>()
  for (const kind of optionsQuery.data?.kinds ?? []) {
    if (!kind.apiVersion || !kind.kind) continue
    const value = permissionKindValue(kind.apiVersion, kind.kind)
    if (!kindChoices.has(value)) kindChoices.set(value, { value, label: permissionKindLabel(kind.apiVersion, kind.kind) })
  }
  const kindOptions = Array.from(kindChoices.values())
  const objectOptions = permissionObjectChoices(optionsQuery.data?.objects)
  const labelOptions = permissionPairChoices(optionsQuery.data?.labels)
  const annotationOptions = permissionPairChoices(optionsQuery.data?.annotations)
  const optionsLoading = optionsQuery.isFetching && !optionsQuery.data

  const updateNamespaces = (next: string[]) => {
    setNamespaces(Array.from(new Set(next.flatMap((value) => parseNamespaces(value)))))
  }
  const updateKinds = (next: string[]) => {
    setKinds(Array.from(new Set(next.flatMap((value) => parseKinds(value)))))
  }
  const updateExcludeKinds = (next: string[]) => {
    setExcludeKinds(Array.from(new Set(next.flatMap((value) => parseKinds(value)))))
  }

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
  const samples =
    optionsQuery.data && !optionsQuery.isPlaceholderData && !optionsQuery.isError
      ? permissionSample(draft, optionsQuery.data.objects ?? [])
      : undefined
  const requirements = directRequirements(draft, scope === 'session' ? session?.spec.tools : undefined)
  const problem =
    permissionDraftProblem(draft) ||
    labelParse.problem ||
    annotationParse.problem ||
    (scope === 'session' && !session ? msg('当前上下文没有会话，无法创建会话授权') : null)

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
    if (reasons.length && !(await confirmHighRisk(reasons, permissionBody(inputOfDraft()).spec))) return
    setSubmitting(true)
    try {
      await api.createAgentPermission(inputOfDraft())
      void message.success(msg('额外授权 {{0}} 已创建', name.trim()))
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
      setYamlError(error instanceof Error ? error.message : msg('YAML 无法解析'))
      return
    }
    const metadata = (object.metadata || {}) as Record<string, unknown>
    if (!object.kind || object.kind !== 'AgentPermission') {
      setYamlError(msg('kind 必须是 AgentPermission'))
      return
    }
    const spec = (object.spec || {}) as Record<string, unknown>
    if (!(Array.isArray(spec.operations) && spec.operations.length) && !(Array.isArray(spec.tools) && spec.tools.length)) {
      setYamlError(msg('spec.operations 或 spec.tools 至少要有一项'))
      return
    }
    const yamlName = String(metadata.name || '').trim()
    if (!yamlName) {
      setYamlError(msg('metadata.name 不能为空'))
      return
    }
    const normalized = {
      ...object,
      apiVersion: object.apiVersion || 'app.kubecube.io/v1',
      metadata: { ...metadata, name: yamlName, namespace, uid: metadata.uid || undefined },
    }
    if (createDenied) {
      setYamlError(permissionCreateDenied(namespace))
      return
    }
    if (
      !(await confirmHighRisk(
        [
          msg('已按最终 YAML 核对。'),
          spec.groupRef ? msg('作用于整个资源组，包含未来会话。') : msg('仅针对列出的会话。'),
          msg('操作 ·') + ' ' + JSON.stringify(spec.operations || spec.tools),
          msg('执行 ·') + ' ' + String(spec.execution || msg('按会话规则')),
        ],
        spec,
      ))
    )
      return
    setSubmitting(true)
    try {
      await api.createAgentPermissionObject(normalized as AgentPermission)
      void message.success(msg('额外授权 {{0}} 已创建', yamlName))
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
        title={session ? msg('追加授权 · {{0}}', session.metadata.name) : msg('追加资源组授权 · {{0}}', group.metadata.name)}
        onOk={submit}
        onCancel={onClose}
        okText={msg('创建')}
        cancelText={msg('取消')}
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
            title={msg('没有创建授权的权限')}
            description={permissionCreateDenied(namespace)}
            action={
              <Button size="small" loading={createPermission.isFetching} onClick={() => void createPermission.refetch()}>
                {msg('重新检查')}
              </Button>
            }
          />
        ) : null}
        {attempted && problem ? <Alert className="mb-3" type="warning" showIcon title={msg('请检查填写')} description={problem} /> : null}
        <Form layout="vertical">
          <div className="grid gap-x-4 md:grid-cols-2">
            <Form.Item label={msg('授权名称')} required>
              <Input placeholder={msg('如 perm-shop-readonly')} value={name} onChange={(event) => setName(event.target.value)} />
            </Form.Item>
            {session ? (
              <Form.Item label={msg('授权范围')} extra={msg('全组授权会作用于该组所有会话，包括之后新建的会话。')}>
                <Radio.Group
                  value={scope}
                  onChange={(event) => setScope(event.target.value as 'session' | 'group')}
                  options={[
                    { value: 'session', label: msg('当前会话') },
                    { value: 'group', label: msg('整个资源组') },
                  ]}
                  data-test="permission-scope"
                />
              </Form.Item>
            ) : null}
          </div>
          <Form.Item
            label={msg('可操作的命名空间')}
            required
            extra={msg('从当前工作空间选择；也可以输入其他命名空间后回车。默认当前空间，多个命名空间会分别列出可选对象。')}
          >
            <Select
              mode="tags"
              value={namespaces}
              options={namespaceOptions}
              onChange={updateNamespaces}
              tokenSeparators={[',', '，', '\n']}
              placeholder={msg('如 online-shop、shop-staging')}
              optionFilterProp="label"
              data-test="permission-namespaces"
            />
          </Form.Item>
          <Form.Item label={msg('任务')} required extra={msg('任务只是快速填入能力，下面的能力列表仍可逐项调整。')}>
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
          <Alert
            type="info"
            className="mb-3"
            message={
              scope === 'group'
                ? msg('整个资源组') + ' ' + group.metadata.name + msg('，包括现有及未来会话')
                : msg('仅会话') + ' ' + session?.metadata.name
            }
            description={[
              msg('命名空间') + ' ' + (parsedNamespaces.join(msg('、')) || msg('范围未收窄')),
              msg('操作') + ' ' + (operations.join(msg('、')) || msg('待选')),
              parsedKinds.length ? msg('类型') + ' ' + parsedKinds.join(msg('、')) : msg('所有匹配类型'),
              samples && !objectsParse.problem && !excludeObjectsParse.problem
                ? msg('候选样例（最多 3 个）') + (samples.join(msg('、')) || msg('暂无，不能据此认定范围为空'))
                : '',
              labels.length || annotations.length ? msg('样例仅按类型和对象初筛，标签与注解匹配须另行核对。') : '',
              execution && execution !== 'direct' ? msg('仅记录执行意图，另需会话工具与对应权限。') : '',
              optionsQuery.data?.truncated ? msg('候选已截断，请核对选择器。') : '',
            ]
              .filter(Boolean)
              .join(' · ')}
          />
          {requirements.length > 0 && (
            <Alert
              className="mb-3"
              type="warning"
              title={msg('直接执行还需要会话工具和目标权限')}
              description={
                <>
                  {requirements.map((item) => (
                    <div key={item}>{item}</div>
                  ))}
                  {msg('授权生效后仍须符合目标范围、执行限制和集群权限。需要审批时请改走变更申请。')}
                </>
              }
            />
          )}
          <Form.Item label={msg('能力')} required extra={msg('创建、删除和执行命令都需要在下面明确选择执行环境。')}>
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
                  title={msg('请选择执行环境')}
                  description={msg('没有执行环境的创建、删除或执行授权会被平台判定为无效。')}
                />
              ) : execution === 'direct' ? (
                <Alert
                  className="mb-3"
                  type="error"
                  showIcon
                  title={msg('直接执行会写入生产')}
                  description={msg('直接执行不经过沙箱或变更单审批；请确认对象范围和能力都足够小。')}
                />
              ) : null}
              <Form.Item label={msg('执行环境')} required>
                <Radio.Group
                  value={execution || undefined}
                  onChange={(event) => setExecution(event.target.value as AgentPermissionExecution)}
                  options={(Object.keys(EXECUTION_LABELS) as AgentPermissionExecution[])
                    .filter((v) => v !== 'change-request')
                    .map((value) => ({
                      value,
                      label: EXECUTION_LABELS[value],
                    }))}
                  data-test="permission-execution"
                />
                <Typography.Paragraph type="secondary" className="!mt-1 !mb-0 text-xs">
                  {msg(
                    '只有「直接执行」会启用创建/更新、删除和 Pod exec 这些直接工具。选择「仅沙箱」当前只记录意图，不会启用这些工具，也不会改变既有沙箱写入或变更单流程。',
                  )}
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
                  label: msg('执行命令约束（建议填写）'),
                  children: (
                    <>
                      <Form.Item label={msg('允许的容器')} extra={msg('多个用逗号分隔；留空表示任意容器。')}>
                        <Input
                          placeholder={msg('如 app, sidecar')}
                          value={execContainers}
                          onChange={(event) => setExecContainers(event.target.value)}
                        />
                      </Form.Item>
                      <Form.Item label={msg('命令前缀')} extra={msg('每行一个前缀；留空表示任意命令。')}>
                        <Input.TextArea
                          rows={3}
                          placeholder={msg('如 echo kubectl get')}
                          value={execCommands}
                          onChange={(event) => setExecCommands(event.target.value)}
                        />
                      </Form.Item>
                      <div className="grid gap-x-4 md:grid-cols-2">
                        <Form.Item label={msg('超时')} extra={msg('形如 30s、2m；受授权上限约束。')}>
                          <Input placeholder="30s" value={execTimeout} onChange={(event) => setExecTimeout(event.target.value)} />
                        </Form.Item>
                        <Form.Item label={msg('交互式执行')}>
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
                label: msg('高级范围：对象、类型、标签与排除'),
                children: (
                  <>
                    {optionsQuery.isError ? (
                      <Alert
                        className="mb-3"
                        type="warning"
                        showIcon
                        title={msg('候选项加载失败')}
                        description={msg('{{0}}。仍可手动输入对象类型、标签、注解和精确对象。', userFacingError(optionsQuery.error))}
                      />
                    ) : optionsLoading ? (
                      <Typography.Paragraph type="secondary" className="!mb-3">
                        {msg('正在读取已选命名空间中的对象、类型和标签候选项…')}
                      </Typography.Paragraph>
                    ) : optionsQuery.data?.truncated || optionsQuery.data?.selectorsTruncated ? (
                      <Alert
                        className="mb-3"
                        type="info"
                        showIcon
                        title={msg('候选项较多')}
                        description={msg('对象列表或标签/注解提示已达显示上限，未列出的内容仍可手动输入。')}
                      />
                    ) : null}
                    <Form.Item label={msg('效果')}>
                      <Select
                        value={effect}
                        options={[
                          { value: 'Allow', label: msg('允许') },
                          { value: 'Deny', label: msg('拒绝（优先于允许）') },
                        ]}
                        onChange={setEffect}
                        data-test="permission-effect"
                      />
                    </Form.Item>
                    <Form.Item
                      label={msg('对象类型')}
                      extra={msg('从集群提供的命名空间类型中选择；留空表示全部命名空间类型，包括 CRD。也可输入完整写法后回车。')}
                    >
                      <Select
                        mode="tags"
                        value={kinds}
                        options={kindOptions}
                        onChange={updateKinds}
                        tokenSeparators={[',', '，', '\n']}
                        placeholder={msg('搜索并选择类型（如 Deployment）；留空表示全部')}
                        optionFilterProp="label"
                        data-test="permission-kinds"
                      />
                    </Form.Item>
                    <div className="grid gap-x-4 md:grid-cols-2">
                      <Form.Item label={msg('标签选择')} extra={msg('从已选命名空间的对象中选择；也可输入 key=value 后回车。')}>
                        <Select
                          mode="tags"
                          value={labels}
                          options={labelOptions}
                          onChange={(next: string[]) => setLabels(next)}
                          placeholder={msg('如 app=shop-web')}
                          optionFilterProp="label"
                          data-test="permission-labels"
                        />
                      </Form.Item>
                      <Form.Item label={msg('注解选择')} extra={msg('从已选命名空间的对象中选择；也可输入 key=value 后回车。')}>
                        <Select
                          mode="tags"
                          value={annotations}
                          options={annotationOptions}
                          onChange={(next: string[]) => setAnnotations(next)}
                          placeholder={msg('如 team=shop')}
                          optionFilterProp="label"
                          data-test="permission-annotations"
                        />
                      </Form.Item>
                    </div>
                    <Form.Item
                      label={msg('精确对象')}
                      extra={msg(
                        '从已选命名空间的对象中选择，自动带出命名空间、类型、名称和 UID；也可输入 namespace apiVersion Kind name [uid] 后回车。',
                      )}
                    >
                      <Select
                        mode="tags"
                        value={objects}
                        options={objectOptions}
                        onChange={(next: string[]) => setObjects(next)}
                        placeholder={msg('选择已有对象，或输入完整对象标识后回车')}
                        optionFilterProp="label"
                        data-test="permission-objects"
                      />
                    </Form.Item>
                    <Form.Item label={msg('排除对象类型')} extra={msg('从同一组类型中选择；排除优先于命中，也可输入完整写法后回车。')}>
                      <Select
                        mode="tags"
                        value={excludeKinds}
                        options={kindOptions}
                        onChange={updateExcludeKinds}
                        tokenSeparators={[',', '，', '\n']}
                        placeholder={msg('选择要排除的类型，留空表示不排除')}
                        optionFilterProp="label"
                        data-test="permission-exclude-kinds"
                      />
                    </Form.Item>
                    <Form.Item
                      label={msg('排除精确对象')}
                      extra={msg('从同一批对象中选择；也可输入 namespace apiVersion Kind name [uid] 后回车。')}
                    >
                      <Select
                        mode="tags"
                        value={excludeObjects}
                        options={objectOptions}
                        onChange={(next: string[]) => setExcludeObjects(next)}
                        placeholder={msg('选择要排除的已有对象')}
                        optionFilterProp="label"
                        data-test="permission-exclude-objects"
                      />
                    </Form.Item>
                    <Form.Item label={msg('有效期')}>
                      <Select
                        allowClear
                        placeholder={msg('不限制')}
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
            {scope === 'session'
              ? msg('创建后可在「额外授权」中点击「模拟会话权限」，检查本次授权的影响。')
              : msg('创建后可在资源组的「权限模拟器」中检查本次授权的影响。')}
          </Typography.Text>
          <Button size="small" onClick={openYaml} disabled={!ctx} data-test="permission-yaml-mode">
            {msg('YAML 模式')}
          </Button>
        </div>
      </Modal>
      {yamlOpen && ctx ? (
        <YamlEditorModal
          ctx={ctx}
          open
          title={msg('YAML 模式 · AgentPermission')}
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
