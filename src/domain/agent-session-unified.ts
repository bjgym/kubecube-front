import { msg } from '@/shell/i18n/messages'
import { labelsByValue } from './agent-labels'
import type { AgentHelmReleaseBinding, AgentTargetObject, AgentTool } from '@/types/agent'
import type {
  AgentChangeApprovalPolicySpec,
  AgentDeploymentEnvironment,
  AgentEnvGateway,
  AgentEnvironmentCapability,
  AgentSessionApproval,
  AgentSessionApprovalAction,
  AgentSessionApprovalOperation,
  AgentSessionCapability,
  AgentSessionKindRule,
  AgentSessionPreview,
  AgentSessionPreviewItem,
  AgentSessionPreviewOutcome,
  AgentSessionResourceRule,
  AgentSessionScope,
  AgentSessionScopeLevel,
  AgentSessionSelectionMode,
  AgentSessionUnified,
  AgentSessionUnifiedSpec,
  SandboxReplica,
  SessionKindPermission,
  SessionObjectPermission,
  SessionPermissions,
} from '@/types/agent-session-unified'
import { CHANGE_APPROVAL_POLICY_NAME, DEFAULT_CHANGE_APPROVER_COUNTS, MAX_CHANGE_APPROVERS } from '@/types/agent-session-unified'
import { sessionTtlProblem } from './agent-session'
import { AGENT_ENV_USER_TOOLS, agentEnvToolPermission, isAgentEnvNativeTool } from './agent-env-tools'

export function replicaDescription(r: SandboxReplica) {
  const descriptions: Record<string, string> = {
    'unsupported or controller-owned resource': msg('资源由控制器管理或暂不支持'),
    'omitted non-tuning configuration': msg('已排除不可安全复刻的配置'),
    'no safe configuration values': msg('没有可安全复刻的配置项'),
    'service has no internal selector': msg('服务缺少内部选择器'),
    'internal service only': msg('仅保留内部服务'),
    'persistent storage needs a test substitute': msg('持久存储需要测试替代'),
    'missing pod template': msg('缺少容器组模板'),
    'volume requires isolated test data': msg('存储卷需要隔离测试数据'),
    'invalid container': msg('容器配置无效'),
    'custom command needs a safe test substitute': msg('自定义启动命令需要安全替代'),
    'environment requires test credentials': msg('环境变量需要测试凭据'),
    'environment reference needs a test substitute': msg('环境变量引用需要测试替代'),
    'cleared non-tuning environment value': msg('已清空非调优环境变量值'),
    'one replica, no workload credentials': msg('缩至单副本，移除工作负载凭据'),
    'missing or unsafe service or configuration dependency': msg('服务或配置依赖不可用或无法安全隔离'),
  }
  if (r.blocked) return msg('无法复刻') + ' · ' + (descriptions[r.blocked] ?? r.blocked)
  return [...new Set(r.notes)].map((n) => descriptions[n] ?? n).join(' · ') || msg('保留配置')
}

export { durationSeconds } from './agent-session'

/**
 * The console model for three-level resource MCP sessions.
 *
 * The field spellings follow the Go session types: `scope`, `selection.mode`
 * (`All` / `Explicit` / `Dynamic`), `capabilities`, `environmentCapabilities`,
 * `approval.kindRules` / `approval.resourceRules` and the four approval
 * actions. Quick configurations only fill this draft; the effective permission
 * shown before creation is always the server's preview answer.
 */

export const SESSION_SCOPE_LEVELS: ReadonlyArray<{ value: AgentSessionScopeLevel; label: string; hint: string }> = [
  {
    value: 'Tenant',
    get label() {
      return msg('租户级')
    },
    get hint() {
      return msg('覆盖一个租户内获得授权的资源，适合巡检、诊断与申请')
    },
  },
  {
    value: 'Project',
    get label() {
      return msg('项目级')
    },
    get hint() {
      return msg('覆盖一个项目内获得授权的资源，适合项目级排查与申请')
    },
  },
  {
    value: 'ResourceGroup',
    get label() {
      return msg('资源组级')
    },
    get hint() {
      return msg('覆盖一个资源组内选定的资源，可精细配置操作与审批')
    },
  },
]

export const SESSION_SCOPE_LEVEL_LABELS: Record<AgentSessionScopeLevel, string> = {
  get Tenant() {
    return msg('租户级')
  },
  get Project() {
    return msg('项目级')
  },
  get ResourceGroup() {
    return msg('资源组级')
  },
}

export const SESSION_SELECTION_MODE_LABELS: Record<AgentSessionSelectionMode, string> = {
  get All() {
    return msg('继承作用域内全部资源')
  },
  get Explicit() {
    return msg('仅允许指定资源')
  },
  get Dynamic() {
    return msg('按条件动态匹配')
  },
}

export const SESSION_CAPABILITY_LABELS: Record<AgentSessionCapability, string> = {
  kubernetes: 'Kubernetes',
  get environment() {
    return msg('智能体环境')
  },
  helm: 'Helm',
  get sandbox() {
    return msg('沙箱')
  },
  get database() {
    return msg('数据库')
  },
  get network() {
    return msg('网络')
  },
  get pipeline() {
    return msg('流水线')
  },
}

export const SESSION_APPROVAL_ACTION_OPTIONS: ReadonlyArray<{
  value: AgentSessionApprovalAction
  label: string
  hint: string
}> = [
  {
    value: 'Auto',
    get label() {
      return msg('免审批')
    },
    get hint() {
      return msg('满足授权后直接执行，不再逐次人工确认')
    },
  },
  {
    value: 'Manual',
    get label() {
      return msg('人工审批')
    },
    get hint() {
      return msg('提交修改申请，由人工确认后执行')
    },
  },
  {
    value: 'Deny',
    get label() {
      return msg('禁止')
    },
    get hint() {
      return msg('明确禁止该操作，更具体的规则也不能解除')
    },
  },
]

export const SESSION_APPROVAL_ACTION_LABELS: Record<AgentSessionApprovalAction, string> = {
  get Auto() {
    return msg('免审批')
  },
  get Manual() {
    return msg('人工审批')
  },
  get ChangeRequest() {
    return msg('变更单审批')
  },
  get Deny() {
    return msg('禁止')
  },
}

export const SESSION_APPROVAL_OPERATION_LABELS: Record<AgentSessionApprovalOperation, string> = {
  get get() {
    return msg('查看')
  },
  get list() {
    return msg('列出')
  },
  get events() {
    return msg('查看事件')
  },
  get logs() {
    return msg('查看日志')
  },
  get yaml() {
    return msg('查看 YAML')
  },
  get apply() {
    return msg('修改')
  },
  get create() {
    return msg('创建')
  },
  get update() {
    return msg('更新')
  },
  get delete() {
    return msg('删除')
  },
  exec: 'Exec',
  get scale() {
    return msg('扩缩容')
  },
  get restart() {
    return msg('重启')
  },
  get set_image() {
    return msg('修改镜像')
  },
  get render() {
    return msg('渲染')
  },
  get validate() {
    return msg('校验')
  },
  get chart_versions() {
    return msg('查看 Chart 版本')
  },
  get install() {
    return msg('安装')
  },
  get upgrade() {
    return msg('升级')
  },
  get rollback() {
    return msg('回滚')
  },
  get uninstall() {
    return msg('卸载')
  },
  get reset() {
    return msg('重置环境')
  },
  get mount_middleware() {
    return msg('挂载中间件')
  },
  get file_read() {
    return msg('读取文件')
  },
  get file_write() {
    return msg('修改文件')
  },
  get shell() {
    return msg('执行 Shell')
  },
  get browser() {
    return msg('使用浏览器')
  },
}

export const SESSION_PREVIEW_OUTCOMES: ReadonlyArray<{
  value: AgentSessionPreviewOutcome
  label: string
  tone: 'success' | 'warning' | 'info' | 'danger' | 'neutral'
}> = [
  {
    value: 'Allowed',
    get label() {
      return msg('可以直接执行')
    },
    tone: 'success',
  },
  {
    value: 'ApprovalRequired',
    get label() {
      return msg('需要人工审批')
    },
    tone: 'warning',
  },
  {
    value: 'ChangeRequired',
    get label() {
      return msg('需要变更单')
    },
    tone: 'info',
  },
  {
    value: 'PermissionRequired',
    get label() {
      return msg('可申请临时权限')
    },
    tone: 'warning',
  },
  {
    value: 'Denied',
    get label() {
      return msg('禁止执行')
    },
    tone: 'danger',
  },
]

export const SESSION_PREVIEW_OUTCOME_LABELS: Record<AgentSessionPreviewOutcome, string> = labelsByValue(SESSION_PREVIEW_OUTCOMES)

export const ENVIRONMENT_CAPABILITY_OPTIONS: ReadonlyArray<{
  value: AgentEnvironmentCapability
  label: string
  hint: string
  defaultEnabled: boolean
}> = [
  {
    value: 'status',
    get label() {
      return msg('查看状态')
    },
    get hint() {
      return msg('查看环境及其运行时状态')
    },
    defaultEnabled: true,
  },
  {
    value: 'access',
    get label() {
      return msg('查看访问地址')
    },
    get hint() {
      return msg('查看环境的访问入口与地址')
    },
    defaultEnabled: true,
  },
  {
    value: 'file_read',
    get label() {
      return msg('读取文件')
    },
    get hint() {
      return msg('读取环境内允许路径的文件')
    },
    defaultEnabled: true,
  },
  {
    value: 'file_write',
    get label() {
      return msg('修改文件')
    },
    get hint() {
      return msg('写入环境内文件；可与只读文件能力分开授权')
    },
    defaultEnabled: false,
  },
  {
    value: 'shell',
    get label() {
      return msg('执行 Shell')
    },
    get hint() {
      return msg('高权限能力：可执行任意命令并可能间接修改文件、启动进程')
    },
    defaultEnabled: false,
  },
  {
    value: 'process',
    get label() {
      return msg('管理进程')
    },
    get hint() {
      return msg('查看或管理环境内运行的进程')
    },
    defaultEnabled: false,
  },
  {
    value: 'browser',
    get label() {
      return msg('使用浏览器')
    },
    get hint() {
      return msg('操作环境内浏览器进行页面验证')
    },
    defaultEnabled: false,
  },
  {
    value: 'middleware_status',
    get label() {
      return msg('查看中间件状态')
    },
    get hint() {
      return msg('查看环境已挂载中间件的运行状态')
    },
    defaultEnabled: false,
  },
  {
    value: 'middleware_query',
    get label() {
      return msg('查询中间件数据')
    },
    get hint() {
      return msg('查询已挂载中间件的数据')
    },
    defaultEnabled: false,
  },
  {
    value: 'middleware_mount',
    get label() {
      return msg('挂载中间件')
    },
    get hint() {
      return msg('按环境模板挂载中间件')
    },
    defaultEnabled: false,
  },
  {
    value: 'reset',
    get label() {
      return msg('重置环境')
    },
    get hint() {
      return msg('将环境恢复到模板初始状态')
    },
    defaultEnabled: false,
  },
  {
    value: 'delete',
    get label() {
      return msg('删除环境')
    },
    get hint() {
      return msg('删除整个环境及其运行时资源')
    },
    defaultEnabled: false,
  },
  {
    value: 'expose_port',
    get label() {
      return msg('暴露外部访问端口')
    },
    get hint() {
      return msg('开放环境端口供外部访问')
    },
    defaultEnabled: false,
  },
]

const KUBERNETES_APPROVAL_KINDS = ['Deployment', 'StatefulSet', 'DaemonSet', 'Service', 'ConfigMap', 'Pod'] as const

/** The five resource verbs every listable kind has. `apply` stays its own tool. */
const ORDINARY_KIND_OPERATIONS: AgentSessionApprovalOperation[] = ['create', 'update', 'delete', 'get', 'list']

/** Kinds that differ from the ordinary verbs; everything else falls back. */
const KIND_OPERATIONS: Record<string, AgentSessionApprovalOperation[]> = {
  Deployment: [...ORDINARY_KIND_OPERATIONS, 'scale', 'restart', 'set_image'],
  StatefulSet: [...ORDINARY_KIND_OPERATIONS, 'scale', 'restart', 'set_image'],
  DaemonSet: [...ORDINARY_KIND_OPERATIONS, 'restart', 'set_image'],
  Pod: [...ORDINARY_KIND_OPERATIONS, 'exec', 'logs'],
  AgentEnvironment: ['create', 'update', 'reset', 'mount_middleware', 'delete', 'file_read', 'file_write', 'shell', 'browser'],
  ProjectRepo: ['create', 'update', 'delete'],
  ApplicationBlueprint: ['create', 'update', 'delete'],
  ApplicationEnvironment: ['create', 'update', 'delete'],
  PipelineRun: ['update'],
  HelmRelease: ['install', 'upgrade', 'rollback', 'uninstall'],
}

/** Kind-specific kinds never join the discovered custom-resource path. */
const ENVIRONMENT_KINDS = ['AgentEnvironment', 'ProjectRepo', 'ApplicationBlueprint', 'ApplicationEnvironment', 'PipelineRun']
const CAPABILITY_ONLY_KINDS = [...ENVIRONMENT_KINDS, 'HelmRelease']

/**
 * The kinds the approval table shows: the session's built-in kinds plus the
 * custom resources it discovered or selected. Unknown kinds are ordinary.
 */
export function approvalKindsForCapabilities(
  capabilities: readonly AgentSessionCapability[],
  discoveredKinds?: readonly string[],
  draft?: Pick<SessionWizardDraft, 'dynamicSelection' | 'selectionResources' | 'level'>,
): string[] {
  const kinds = new Set<string>()
  if (capabilities.includes('kubernetes') || capabilities.includes('sandbox')) {
    if (!(draft?.level === 'ResourceGroup' && discoveredKinds !== undefined)) {
      for (const kind of KUBERNETES_APPROVAL_KINDS) kinds.add(kind)
    }
    const named = [...(discoveredKinds || []), ...(draft?.dynamicSelection?.kinds || [])]
    for (const resource of draft?.selectionResources || []) {
      if (resource.kind) named.push(resource.kind)
    }
    for (const raw of named) {
      const kind = raw.trim().split('/').pop() || ''
      if (kind && !CAPABILITY_ONLY_KINDS.includes(kind)) kinds.add(kind)
    }
  }
  if (capabilities.includes('environment')) {
    for (const kind of ENVIRONMENT_KINDS) kinds.add(kind)
  }
  if (capabilities.includes('helm')) kinds.add('HelmRelease')
  return [...kinds]
}

export function operationsForApprovalKind(kind: string): AgentSessionApprovalOperation[] {
  return KIND_OPERATIONS[kind] || ORDINARY_KIND_OPERATIONS
}

/** Full API version each known kind uses; a custom kind keeps the version discovery supplied. */
const PERMISSION_KIND_API_VERSIONS: Record<string, string> = {
  Deployment: 'apps/v1',
  StatefulSet: 'apps/v1',
  DaemonSet: 'apps/v1',
  Job: 'batch/v1',
  CronJob: 'batch/v1',
  Ingress: 'networking.k8s.io/v1',
  NetworkPolicy: 'networking.k8s.io/v1',
  Service: 'v1',
  ConfigMap: 'v1',
  Pod: 'v1',
  AgentEnvironment: 'app.kubecube.io/v1',
  ProjectRepo: 'agentenv.kubecube.io/v1',
  ApplicationBlueprint: 'agentenv.kubecube.io/v1',
  ApplicationEnvironment: 'agentenv.kubecube.io/v1',
  PipelineRun: 'agentenv.kubecube.io/v1',
  HelmRelease: 'helm.sh/v3',
}

/**
 * Runtime environment switches. The management verbs stay in the shared
 * approval vocabulary; the runtime tools are named by the native tools the
 * server actually executes, so file, shell, process and browser actions can be
 * granted and denied independently.
 */
const ENVIRONMENT_PERMISSION_OPERATIONS = [
  'create',
  'reset',
  'mount_middleware',
  'delete',
  'get',
  'list',
  ...AGENT_ENV_USER_TOOLS.filter((name) =>
    /^(browser_|process_|file_|shell_|service_|env_(describe|endpoints|expose)|middleware_(status|query|reset_seed))/.test(name),
  ),
]

const PERMISSION_OPERATION_LABELS: Record<string, string> = {
  get exec() {
    return msg('执行命令')
  },
  get update() {
    return msg('修改')
  },
  get set_image() {
    return msg('更新镜像')
  },
  get file_list() {
    return msg('列出文件')
  },
  get file_read() {
    return msg('读取文件')
  },
  get file_write() {
    return msg('写入文件')
  },
  get shell_exec() {
    return msg('执行 Shell 命令')
  },
  get process_list() {
    return msg('查看进程')
  },
  get process_start() {
    return msg('启动进程')
  },
  get process_stop() {
    return msg('停止进程')
  },
  get browser_navigate() {
    return msg('访问网址')
  },
  get browser_click() {
    return msg('点击')
  },
  get browser_type() {
    return msg('输入文本')
  },
  get browser_screenshot() {
    return msg('截图')
  },
  get browser_console() {
    return msg('读取控制台')
  },
  get browser_network() {
    return msg('查看网络请求')
  },
  get browser_eval() {
    return msg('执行脚本')
  },
}

interface PermissionKindRef {
  group: string
  kind: string
  apiVersion?: string
}

/** API group and version of a resource, falling back only for a known built-in kind. */
export function permissionKindOf(raw: string): PermissionKindRef | null {
  const value = raw.trim()
  if (!value) return null
  const parts = value.split('/')
  const kind = (parts[parts.length - 1] || '').trim()
  if (!kind) return null
  if (parts.length === 1) {
    const apiVersion = PERMISSION_KIND_API_VERSIONS[kind] || ''
    return { group: groupOfApiVersion(apiVersion), kind, apiVersion }
  }
  const apiVersion = parts.slice(0, -1).join('/')
  const slash = apiVersion.lastIndexOf('/')
  return { group: slash > 0 ? apiVersion.slice(0, slash) : '', kind, apiVersion }
}

function permissionKindFromResource(resource: AgentTargetObject): PermissionKindRef | null {
  const kind = (resource.kind || '').trim()
  if (!kind) return null
  const apiVersion = (resource.apiVersion || '').trim() || PERMISSION_KIND_API_VERSIONS[kind] || ''
  return {
    group: groupOfApiVersion(apiVersion),
    kind,
    apiVersion,
  }
}

function groupOfApiVersion(apiVersion?: string): string {
  const value = (apiVersion || '').trim()
  const slash = value.lastIndexOf('/')
  return slash > 0 ? value.slice(0, slash) : ''
}

/** Group, kind, namespace and name must all match; an absent part is not a wildcard. */
export function sameTargetIdentity(left: AgentTargetObject, right: AgentTargetObject): boolean {
  const leftApiVersion = (left.apiVersion || '').trim()
  const rightApiVersion = (right.apiVersion || '').trim()
  if (!leftApiVersion || !rightApiVersion) return false
  return (
    groupOfApiVersion(leftApiVersion) === groupOfApiVersion(rightApiVersion) &&
    (left.kind || '') === (right.kind || '') &&
    (left.namespace || '') === (right.namespace || '') &&
    (left.name || '') === (right.name || '')
  )
}

export function isSpecialTarget(resource: AgentTargetObject, kind: string) {
  return resource.kind === kind && (!resource.apiVersion || resource.apiVersion === PERMISSION_KIND_API_VERSIONS[kind])
}

function capabilityKind(ref: Pick<PermissionKindRef, 'group' | 'kind'>) {
  return CAPABILITY_ONLY_KINDS.includes(ref.kind) && ref.group === groupOfApiVersion(PERMISSION_KIND_API_VERSIONS[ref.kind])
}

// Generic writes grant access only when explicitly selected.
export function permissionDefault(row: Pick<ApprovalRow, 'group' | 'kind' | 'operation'>) {
  return capabilityKind(row) || !['create', 'update', 'delete'].includes(row.operation)
}

function permissionKindRefsForDraft(
  draft: SessionWizardDraft,
  discoveredKinds?: readonly (string | PermissionKindRef)[],
): PermissionKindRef[] {
  const refs: PermissionKindRef[] = []
  const seen = new Set<string>()
  const add = (ref: PermissionKindRef | null) => {
    if (!ref?.kind) return
    const key = `${ref.group}|${ref.kind}`
    if (seen.has(key)) return
    seen.add(key)
    refs.push(ref)
  }
  if (draft.capabilities.includes('kubernetes') || draft.capabilities.includes('sandbox')) {
    if (!(draft.level === 'ResourceGroup' && discoveredKinds !== undefined)) {
      for (const kind of KUBERNETES_APPROVAL_KINDS) {
        const apiVersion = PERMISSION_KIND_API_VERSIONS[kind] || ''
        add({ group: groupOfApiVersion(apiVersion), kind, apiVersion })
      }
    }
    const selectedGroups = new Map<string, Set<string>>()
    for (const resource of draft.selectionResources) {
      const ref = permissionKindFromResource(resource)
      if (!ref) continue
      const groups = selectedGroups.get(ref.kind) || new Set<string>()
      groups.add(ref.group)
      selectedGroups.set(ref.kind, groups)
    }
    const addNamed = (raw: string) => {
      const value = raw.trim()
      if (!value) return
      if (!value.includes('/')) {
        const kind = value
        const groups = selectedGroups.get(kind)
        if (groups?.size) {
          for (const group of groups) add({ group, kind, apiVersion: PERMISSION_KIND_API_VERSIONS[kind] || '' })
          return
        }
      }
      add(permissionKindOf(value))
    }
    for (const raw of [...(discoveredKinds || []), ...(draft.dynamicSelection?.kinds || [])]) {
      const ref = typeof raw === 'string' ? permissionKindOf(raw) : raw
      if (!ref || capabilityKind(ref)) continue
      if (typeof raw === 'string') addNamed(raw)
      else add({ ...ref, apiVersion: ref.apiVersion || PERMISSION_KIND_API_VERSIONS[ref.kind] || '' })
    }
    for (const ref of draft.selectionResources.map(permissionKindFromResource)) {
      if (ref && !capabilityKind(ref)) add(ref)
    }
  }
  if (draft.capabilities.includes('environment')) {
    for (const kind of ENVIRONMENT_KINDS) {
      const apiVersion = PERMISSION_KIND_API_VERSIONS[kind] || ''
      add({ group: groupOfApiVersion(apiVersion), kind, apiVersion })
    }
  }
  if (draft.capabilities.includes('helm')) {
    for (const resource of draft.selectionResources) {
      const ref = permissionKindFromResource(resource)
      if (ref && !capabilityKind(ref)) add(ref)
    }
  }
  if (draft.tools.includes('list_chart_versions')) {
    const apiVersion = PERMISSION_KIND_API_VERSIONS.HelmRelease
    add({ group: groupOfApiVersion(apiVersion), kind: 'HelmRelease', apiVersion })
  }
  for (const row of draft.permissions?.operations || []) {
    add({
      group: row.group || '',
      kind: row.kind,
      apiVersion: PERMISSION_KIND_API_VERSIONS[row.kind] || '',
    })
  }
  return refs.filter(({ group, kind }) => {
    if (group !== 'agentenv.kubecube.io') return true
    if (kind === 'ProjectRepo' && !draft.tools.some((tool) => tool.startsWith('project_'))) return false
    if (kind === 'ApplicationBlueprint' && !draft.tools.some((tool) => tool.startsWith('app_') && !tool.startsWith('app_env_'))) {
      return false
    }
    if (kind === 'ApplicationEnvironment' && !draft.tools.some((tool) => tool.startsWith('app_env_'))) return false
    if (kind === 'PipelineRun' && !draft.tools.some((tool) => tool.startsWith('pipeline_run_'))) return false
    return true
  })
}

function permissionOperationsForRef(ref: PermissionKindRef, draft: SessionWizardDraft): string[] {
  if (ref.group === 'app.kubecube.io' && ref.kind === 'AgentEnvironment') {
    return ENVIRONMENT_PERMISSION_OPERATIONS.filter((operation) => draft.level !== 'ResourceGroup' || operation !== 'create')
  }
  if (ref.group === 'agentenv.kubecube.io' && capabilityKind(ref)) {
    return ref.kind === 'PipelineRun' ? ['get', 'logs', 'update'] : ORDINARY_KIND_OPERATIONS
  }
  if (ref.group === 'helm.sh' && ref.kind === 'HelmRelease') return draft.tools.includes('list_chart_versions') ? ['chart_versions'] : []
  const operations: string[] = [
    ...(ref.group === groupOfApiVersion(PERMISSION_KIND_API_VERSIONS[ref.kind])
      ? operationsForApprovalKind(ref.kind)
      : ORDINARY_KIND_OPERATIONS),
  ]

  if (draft.tools.includes('get_events')) operations.push('events')
  if (draft.tools.includes('render_member')) operations.push('render')
  if (draft.tools.includes('validate_change')) operations.push('validate')
  return operations
}

function permissionOperationLabel(operation: string): string {
  if (!PERMISSION_OPERATION_LABELS[operation] && isAgentEnvNativeTool(operation)) {
    const tool = agentEnvToolPermission(operation)
    return tool.resource + ' · ' + tool.operation
  }
  return (
    PERMISSION_OPERATION_LABELS[operation] || SESSION_APPROVAL_OPERATION_LABELS[operation as AgentSessionApprovalOperation] || operation
  )
}

/**
 * The permission table rows for a draft: one row per API-group/kind/operation.
 *
 * API group is part of the key so two kinds that share a Kind name stay
 * separate. Runtime environment operations use the native tool names because
 * the server evaluates them individually.
 */
export function permissionRowsForDraft(
  draft: SessionWizardDraft,
  discoveredKinds?: readonly (string | PermissionKindRef)[],
): Array<{ group: string; kind: string; operation: string; label: string; apiVersion?: string }> {
  const rows: Array<{ group: string; kind: string; operation: string; label: string; apiVersion?: string }> = []
  for (const ref of permissionKindRefsForDraft(draft, discoveredKinds)) {
    const saved = draft.permissions?.operations?.find((r) => (r.group || '') === ref.group && r.kind === ref.kind)
    for (const operation of new Set([
      ...permissionOperationsForRef(ref, draft),
      ...(ref.group === 'helm.sh' && ref.kind === 'HelmRelease' ? [] : saved?.operations || []),
    ])) {
      if (ref.group === 'app.kubecube.io' && ref.kind === 'AgentEnvironment' && operation === 'update') continue
      rows.push({
        group: ref.group,
        kind: ref.kind,
        operation,
        label: permissionOperationLabel(operation),
        ...(ref.apiVersion ? { apiVersion: ref.apiVersion } : {}),
      })
    }
  }
  return rows
}

function copySessionPermissions(permissions: SessionPermissions): SessionPermissions {
  const copy: SessionPermissions = {}
  if (permissions.operations !== undefined) {
    copy.operations = permissions.operations.map((rule): SessionKindPermission => ({
      group: rule.group,
      kind: rule.kind,
      operations: [...(rule.operations || [])],
    }))
  }
  if (permissions.additions !== undefined) {
    copy.additions = permissions.additions.map((rule): SessionObjectPermission => ({
      cluster: rule.cluster,
      target: { ...rule.target },
      operations: [...(rule.operations || [])],
    }))
  }
  if (permissions.restrictions !== undefined) {
    copy.restrictions = permissions.restrictions.map((rule): SessionObjectPermission => ({
      cluster: rule.cluster,
      target: { ...rule.target },
      operations: [...(rule.operations || [])],
    }))
  }
  return copy
}

export function approvalActionsForKindOperation(kind: string, _operation: AgentSessionApprovalOperation): AgentSessionApprovalAction[] {
  if (kind === 'HelmRelease') return ['Deny']
  return ['Auto', 'Manual', 'Deny']
}

export interface ApprovalRow {
  apiVersion?: string
  ruleKind: string
  group: string
  kind: string
  operation: string
  label: string
  action?: AgentSessionApprovalAction
  actions: AgentSessionApprovalAction[]
}

export function approvalOperationForPermission(
  row: Pick<ApprovalRow, 'group' | 'kind' | 'operation'>,
): AgentSessionApprovalOperation | undefined {
  if (['get', 'list', 'events', 'logs', 'render', 'validate', 'chart_versions'].includes(row.operation)) return undefined
  if (Object.prototype.hasOwnProperty.call(SESSION_APPROVAL_OPERATION_LABELS, row.operation)) {
    return row.operation as AgentSessionApprovalOperation
  }
  if (row.group === 'app.kubecube.io' && row.kind === 'AgentEnvironment') {
    if (row.operation === 'file_write') return 'file_write'
    if (row.operation === 'file_list' || row.operation === 'file_read') return 'file_read'
    if (row.operation === 'shell_exec') return 'shell'
    if (['process_start', 'process_stop', 'middleware_query', 'env_expose'].includes(row.operation)) return 'update'
    if (row.operation === 'middleware_reset_seed') return 'reset'
    if (row.operation.startsWith('browser_')) return 'browser'
  }
  return undefined
}

export function approvalRuleKind(ref: PermissionKindRef, refs: readonly PermissionKindRef[], rules: AgentSessionKindRule[]): string {
  const qualified = ref.apiVersion && ref.apiVersion + '/' + ref.kind
  if (
    qualified &&
    (refs.some((other) => other.kind === ref.kind && other.group !== ref.group) ||
      rules.some((rule) => rule.kind === qualified) ||
      !PERMISSION_KIND_API_VERSIONS[ref.kind] ||
      ref.group !== groupOfApiVersion(PERMISSION_KIND_API_VERSIONS[ref.kind]))
  )
    return qualified
  return ref.kind
}

export function approvalRows(draft: SessionWizardDraft, discoveredKinds?: readonly (string | PermissionKindRef)[]): ApprovalRow[] {
  const rows = permissionRowsForDraft(draft, discoveredKinds)
  return rows.map((row) => {
    const operation = approvalOperationForPermission(row)
    const ruleKind = approvalRuleKind(row, rows, draft.kindRules)
    const actions = operation ? approvalActionsForKindOperation(row.group === 'helm.sh' ? row.kind : ruleKind, operation) : []
    return {
      ...row,
      ruleKind,
      actions,
      action: operation ? (actions.length === 1 ? actions[0] : effectiveKindAction(draft, ruleKind, operation)) : undefined,
    }
  })
}

export function effectiveKindAction(
  draft: Pick<SessionWizardDraft, 'kindRules' | 'approvalDefault'>,
  kind: string,
  operation: AgentSessionApprovalOperation,
): AgentSessionApprovalAction | undefined {
  const simpleKind = kind.includes('/') ? kind.slice(kind.lastIndexOf('/') + 1) : ''
  const exact = draft.kindRules.filter((rule) => rule.kind === kind)
  const fallback = simpleKind ? draft.kindRules.filter((rule) => rule.kind === simpleKind) : []
  const resolve = (rules: typeof draft.kindRules): AgentSessionApprovalAction | undefined => {
    const specific = [...rules].reverse().find((rule) => rule.operations?.includes(operation))
    if (specific) return specific.action
    const wildcard = [...rules].reverse().find((rule) => !rule.operations?.length)
    return wildcard?.action
  }
  return resolve(exact) ?? resolve(fallback) ?? draft.approvalDefault
}

export function setKindRuleAction(
  draft: SessionWizardDraft,
  kind: string,
  operation: AgentSessionApprovalOperation,
  action: AgentSessionApprovalAction | undefined,
): SessionWizardDraft {
  // Editing one operation must not discard the other operations that rule
  // already carries: remove only this operation and keep the rest. A rule left
  // with no operation would read as the wildcard (no-operations) rule, so it
  // is dropped instead; an existing wildcard rule is never touched.
  const remaining = draft.kindRules.flatMap((rule) => {
    if (rule.kind !== kind || !rule.operations?.includes(operation)) return [rule]
    const otherOperations = rule.operations.filter((entry) => entry !== operation)
    return otherOperations.length ? [{ ...rule, operations: otherOperations }] : []
  })
  const next: SessionWizardDraft = { ...draft, kindRules: remaining }
  // Clearing the row (no action) removes the explicit rule and lets the
  // session default, or the administrator default when that is inherited, apply.
  if (action === undefined) return next
  return { ...next, kindRules: [...remaining, { kind, operations: [operation], action }] }
}

export function setApprovalDefault(draft: SessionWizardDraft, action: AgentSessionApprovalAction | undefined): SessionWizardDraft {
  return { ...draft, approvalDefault: action }
}

export function defaultEnvironmentCapabilities(): AgentEnvironmentCapability[] {
  return ENVIRONMENT_CAPABILITY_OPTIONS.filter((option) => option.defaultEnabled).map((option) => option.value)
}

export function setEnvironmentCapability(
  draft: SessionWizardDraft,
  capability: AgentEnvironmentCapability,
  enabled: boolean,
): SessionWizardDraft {
  const current = new Set(draft.environmentCapabilities)
  if (enabled) current.add(capability)
  else current.delete(capability)
  const order = ENVIRONMENT_CAPABILITY_OPTIONS.map((option) => option.value).filter((value) => current.has(value))
  return { ...draft, environmentCapabilities: order }
}

const CONTROL_TOOLS: AgentTool[] = ['list_group_resources', 'list_permissions', 'describe_group']
const READ_TOOLS: AgentTool[] = [
  ...CONTROL_TOOLS,
  'get_resource',
  'list_resources',
  'get_events',
  'get_logs',
  'render_member',
  'validate_change',
]
const RECEIPT_TOOLS: AgentTool[] = ['get_request', 'list_requests', 'await_request', 'cancel_request']
const REQUEST_TOOLS: AgentTool[] = [
  'request_scale_workload',
  'request_set_container_image',
  'request_restart_workload',
  'request_delete_workload',
]

const DIRECT_TOOLS: AgentTool[] = ['resource_apply', 'resource_delete', 'pod_exec']

const HELM_TOOLS: AgentTool[] = [
  'list_chart_versions',
  'helm_list_releases',
  'helm_get_release',
  'helm_release_history',
  'helm_release_values',
  'helm_render_release',
  'helm_release_diff',
  'helm_upgrade',
  'helm_rollback',
  'helm_uninstall',
]

/**
 * The capability each MCP tool is gated by on the platform side.
 *
 * Session-control tools name no capability; the environment family is admitted
 * through `agent_environment`. A quick configuration must not offer a tool
 * whose capability it does not carry, or the API refuses the call at execution
 * time even though the tool appears in the draft.
 */
export const AGENT_TOOL_CAPABILITY: Record<AgentTool, AgentSessionCapability | ''> = {
  list_group_resources: '',
  list_permissions: '',
  describe_group: '',
  request_permission: '',
  get_request: '',
  list_requests: '',
  await_request: '',
  cancel_request: '',
  get_resource: 'kubernetes',
  list_resources: 'kubernetes',
  get_events: 'kubernetes',
  get_logs: 'kubernetes',
  render_member: 'kubernetes',
  validate_change: 'kubernetes',
  list_chart_versions: 'helm',
  resource_apply: 'kubernetes',
  resource_delete: 'kubernetes',
  pod_exec: 'kubernetes',
  sandbox_apply: 'sandbox',
  sandbox_rollback: 'sandbox',
  run_smoke_test: 'sandbox',
  destroy_sandbox: 'sandbox',
  propose_change: 'kubernetes',
  request_scale_workload: 'kubernetes',
  request_set_container_image: 'kubernetes',
  request_restart_workload: 'kubernetes',
  request_delete_workload: 'kubernetes',
  request_create_deployment: 'kubernetes',
  agent_environment: 'environment',
  helm_list_releases: 'helm',
  helm_get_release: 'helm',
  helm_release_history: 'helm',
  helm_release_values: 'helm',
  helm_render_release: 'helm',
  helm_release_diff: 'helm',
  helm_install: 'helm',
  helm_upgrade: 'helm',
  helm_rollback: 'helm',
  helm_uninstall: 'helm',
  env_describe: 'environment',
  env_endpoints: 'environment',
  env_reset: 'environment',
  env_delete: 'environment',
  env_expose: 'environment',
  shell_exec: 'environment',
  process_start: 'environment',
  process_list: 'environment',
  process_stop: 'environment',
  service_logs: 'environment',
  file_list: 'environment',
  file_read: 'environment',
  file_write: 'environment',
  browser_navigate: 'environment',
  browser_click: 'environment',
  browser_type: 'environment',
  browser_snapshot: 'environment',
  browser_screenshot: 'environment',
  browser_console: 'environment',
  browser_network: 'environment',
  browser_eval: 'environment',
  browser_targets: 'environment',
  browser_switch: 'environment',
  browser_downloads: 'environment',
  browser_cancel_download: 'environment',
  browser_upload: 'environment',
  middleware_status: 'environment',
  middleware_query: 'environment',
  middleware_reset_seed: 'environment',
  middleware_mount: 'environment',
  app_create: 'environment',
  app_delete: 'environment',
  app_env_create: 'environment',
  app_env_delete: 'environment',
  app_env_get: 'environment',
  app_env_list: 'environment',
  app_env_rebuild: 'environment',
  app_env_runtime_start: 'environment',
  app_env_runtime_stop: 'environment',
  app_get: 'environment',
  app_list: 'environment',
  app_update: 'environment',
  env_create: 'environment',
  env_get: 'environment',
  env_list: 'environment',
  middleware_attach: 'environment',
  middleware_catalog_list: 'environment',
  middleware_create: 'environment',
  middleware_detach: 'environment',
  middleware_list: 'environment',
  pipeline_run_cancel: 'environment',
  pipeline_run_get: 'environment',
  pipeline_run_logs: 'environment',
  project_create: 'environment',
  project_delete: 'environment',
  project_get: 'environment',
  project_list: 'environment',
  project_update: 'environment',
}

function denyDeleteRules(kinds: readonly string[]): AgentSessionKindRule[] {
  return kinds.map((kind) => ({ kind, operations: ['delete'], action: 'Deny' as const }))
}

export type AgentQuickConfigId =
  'inspect' | 'troubleshoot' | 'change' | 'operate' | 'sandbox' | 'environment' | 'gateway' | 'helm' | 'custom'

export const GATEWAY_SCOPE_LABELS: Record<AgentEnvGateway['scope'], string> = {
  get user() {
    return msg('个人')
  },
  get ci() {
    return msg('CI 流水线')
  },
  get env() {
    return msg('固定环境')
  },
}

export type AgentAccessMigration =
  | { kind: 'gateway'; gateway: AgentEnvGateway }
  | { kind: 'environment'; tools: AgentTool[]; environmentCapabilities: AgentEnvironmentCapability[] }

export function gatewayPreviewMatches(requested: AgentEnvGateway, preview?: AgentEnvGateway): boolean {
  return Boolean(
    preview &&
    requested.scope === preview.scope &&
    requested.environmentID === preview.environmentID &&
    requested.tools.length === preview.tools.length &&
    requested.tools.every((tool) => preview.tools.includes(tool)),
  )
}

/**
 * Keeps the tools a fixed environment can still execute. The fixed-environment
 * catalogue is narrower than the user catalogue; ordinary Kubernetes tools stay
 * selected because the environment scope does not govern them.
 */
export function compatibleAgentEnvTools(tools: readonly AgentTool[], available: readonly string[]): AgentTool[] {
  const supported = new Set(available)
  return tools.filter((tool) => !isAgentEnvNativeTool(tool) || supported.has(tool))
}

/**
 * Confirms the server preview saw the same ordinary AgentEnv tools the wizard
 * is about to submit. A gateway session has its own, stricter check.
 */
export function ordinaryAgentEnvPreviewMatches(
  spec: Pick<AgentSessionUnifiedSpec, 'agentEnvGateway' | 'tools' | 'selection'> & Partial<Pick<AgentSessionUnifiedSpec, 'scope'>>,
  preview?: AgentSessionPreview,
): boolean {
  if (spec.agentEnvGateway) return true
  const nativeTools = (spec.tools || []).filter(isAgentEnvNativeTool)
  const selected = spec.selection?.resources?.filter((r) => isSpecialTarget(r, 'AgentEnvironment')) || []
  if (!nativeTools.length && !selected.length) return true
  if (!preview?.tools || preview.truncated) return false
  const actual = preview.selection?.resources?.filter((r) => isSpecialTarget(r, 'AgentEnvironment')) || []
  if (selected.length !== actual.length || (selected.length > 1 && spec.scope?.kind !== 'ResourceGroup')) return false
  if (
    selected.length &&
    (preview.selection?.mode !== 'Explicit' ||
      !selected.every(
        (r) =>
          r.uid && actual.some((a) => a.uid === r.uid && a.namespace === r.namespace && a.name === r.name && a.apiVersion === r.apiVersion),
      ))
  )
    return false
  const expected = new Set(spec.tools || [])
  const configured = new Set(preview.configuredTools ?? preview.tools)
  return (
    configured.size === expected.size &&
    [...expected].every((tool) => configured.has(tool)) &&
    ((spec.scope?.kind === 'ResourceGroup' && expected.has('agent_environment')) || preview.tools.every((tool) => expected.has(tool)))
  )
}

export interface AgentQuickConfigDefinition {
  id: AgentQuickConfigId
  label: string
  description: string
  levels: AgentSessionScopeLevel[]
  selectionMode: AgentSessionSelectionMode
  capabilities: AgentSessionCapability[]
  environmentCapabilities: AgentEnvironmentCapability[]
  tools: AgentTool[]
  approval: AgentSessionApproval
  target?: 'environment' | 'helm'
}

export const SESSION_QUICK_CONFIGS: ReadonlyArray<AgentQuickConfigDefinition> = [
  {
    id: 'inspect',
    get label() {
      return msg('只读巡检')
    },
    get description() {
      return msg('查看资源、事件与日志；写操作保持禁止。')
    },
    levels: ['Tenant', 'Project', 'ResourceGroup'],
    selectionMode: 'All',
    capabilities: ['kubernetes'],
    environmentCapabilities: [],
    tools: READ_TOOLS,
    approval: {},
  },
  {
    id: 'troubleshoot',
    get label() {
      return msg('故障排查')
    },
    get description() {
      return msg('增加 request_permission 临时申请。可在申请与审批中跟踪回执。')
    },
    levels: ['Tenant', 'Project', 'ResourceGroup'],
    selectionMode: 'All',
    capabilities: ['kubernetes'],
    environmentCapabilities: [],
    tools: [...READ_TOOLS, ...RECEIPT_TOOLS, 'request_permission'],
    approval: {},
  },
  {
    id: 'change',
    get label() {
      return msg('变更申请')
    },
    get description() {
      return msg('提交工作负载修改申请，最终审批通过后可立即执行。变更单另有流程。')
    },
    levels: ['Tenant', 'Project', 'ResourceGroup'],
    selectionMode: 'All',
    capabilities: ['kubernetes'],
    environmentCapabilities: [],
    tools: [...READ_TOOLS, ...RECEIPT_TOOLS, 'request_permission', ...REQUEST_TOOLS],
    approval: {},
  },
  {
    id: 'operate',
    get label() {
      return msg('日常运维')
    },
    get description() {
      return msg('仅预设 Deployment 扩缩容免审批。其余操作按审批规则处理，具体权限与执行资格仍由授权决定。')
    },
    levels: ['Tenant', 'Project', 'ResourceGroup'],
    selectionMode: 'All',
    capabilities: ['kubernetes', 'environment'],
    environmentCapabilities: defaultEnvironmentCapabilities(),
    tools: [...READ_TOOLS, ...RECEIPT_TOOLS, 'request_permission', ...REQUEST_TOOLS, ...DIRECT_TOOLS, 'agent_environment'],
    approval: {
      kindRules: [
        { kind: 'Deployment', operations: ['scale'], action: 'Auto' },
        ...denyDeleteRules(['Deployment', 'StatefulSet', 'DaemonSet', 'Service', 'ConfigMap', 'Pod', 'AgentEnvironment']),
      ],
    },
  },
  {
    id: 'sandbox',
    get label() {
      return msg('沙箱验证')
    },
    get description() {
      return msg('在独立沙箱内试跑变更，验证通过后提交变更单。')
    },
    levels: ['ResourceGroup'],
    selectionMode: 'Explicit',
    capabilities: ['kubernetes', 'sandbox'],
    environmentCapabilities: [],
    tools: [...READ_TOOLS, ...RECEIPT_TOOLS, 'sandbox_apply', 'sandbox_rollback', 'run_smoke_test', 'destroy_sandbox', 'propose_change'],
    approval: {},
  },
  {
    id: 'environment',
    get label() {
      return msg('环境开发')
    },
    get description() {
      return msg('只针对所选智能体环境，按环境能力逐项授权。')
    },
    levels: ['ResourceGroup'],
    selectionMode: 'Explicit',
    capabilities: ['environment'],
    environmentCapabilities: defaultEnvironmentCapabilities(),
    tools: [...CONTROL_TOOLS, 'agent_environment'],
    approval: {
      kindRules: [
        { kind: 'AgentEnvironment', operations: ['reset', 'mount_middleware'], action: 'Manual' },
        { kind: 'AgentEnvironment', operations: ['delete'], action: 'Deny' },
      ],
    },
    target: 'environment',
  },
  {
    id: 'gateway',
    get label() {
      return msg('智能体环境网关')
    },
    get description() {
      return msg('按工具授权环境、工程、应用和流水线操作；环境 Shell、文件与浏览器等操作沿用会话审批规则。')
    },
    levels: ['Tenant', 'Project'],
    selectionMode: 'All',
    capabilities: ['environment'],
    environmentCapabilities: [],
    tools: ['list_permissions'],
    approval: {},
  },
  {
    id: 'helm',
    get label() {
      return msg('Helm 管理')
    },
    get description() {
      return msg('查询与渲染所选 Release，升级、回滚与卸载遵循会话审批策略。')
    },
    levels: ['ResourceGroup'],
    selectionMode: 'Explicit',
    capabilities: ['helm'],
    environmentCapabilities: [],
    tools: [...CONTROL_TOOLS, ...HELM_TOOLS],
    approval: {},
    target: 'helm',
  },
  {
    id: 'custom',
    get label() {
      return msg('自定义配置')
    },
    get description() {
      return msg('从 Kubernetes 读取工具开始，可调整工具、资源范围与审批规则。')
    },
    levels: ['Tenant', 'Project', 'ResourceGroup'],
    selectionMode: 'All',
    capabilities: ['kubernetes'],
    environmentCapabilities: [],
    tools: READ_TOOLS,
    approval: {},
  },
]

export function quickConfigById(id: AgentQuickConfigId): AgentQuickConfigDefinition {
  return SESSION_QUICK_CONFIGS.find((config) => config.id === id) || SESSION_QUICK_CONFIGS[SESSION_QUICK_CONFIGS.length - 1]!
}

export function quickConfigsForLevel(level: AgentSessionScopeLevel): AgentQuickConfigDefinition[] {
  return SESSION_QUICK_CONFIGS.filter((config) => config.levels.includes(level))
}

export function quickConfigsForSessionLevel(session: AgentSessionUnified): AgentQuickConfigDefinition[] {
  return quickConfigsForLevel(scopeLevelOf(session))
}

export interface SessionWizardDraft {
  agentEnvGateway?: AgentEnvGateway
  name: string
  level: AgentSessionScopeLevel
  tenant: string
  tenantUID: string
  project: string
  projectUID: string
  groupName: string
  groupNamespace: string
  groupUID: string
  groupCluster: string
  ttl: string
  client: string
  quickConfig: AgentQuickConfigId
  selectionMode: AgentSessionSelectionMode
  dynamicSelection?: { kinds?: string[]; matchLabels?: Record<string, string> }
  selectionResources: AgentTargetObject[]
  capabilities: AgentSessionCapability[]
  environmentCapabilities: AgentEnvironmentCapability[]
  tools: AgentTool[]
  approvalDefault?: AgentSessionApprovalAction
  /** Optional override of the session's modification decision window; empty inherits. */
  decisionTimeout?: string
  kindRules: AgentSessionKindRule[]
  resourceRules: AgentSessionResourceRule[]
  /** Type-level operation switches and object-level additions/restrictions. */
  permissions?: SessionPermissions
  environmentTargets: AgentTargetObject[]
  helmTargets: AgentTargetObject[]
  sandboxEnabled: boolean
}

export interface SessionWizardSeed {
  agentEnvGateway?: AgentEnvGateway
  name?: string
  level?: AgentSessionScopeLevel
  tenant?: string
  tenantUID?: string
  project?: string
  projectUID?: string
  group?: { name: string; namespace?: string; uid?: string; cluster?: string }
  cluster?: string
  ttl?: string
  client?: string
  quickConfig?: AgentQuickConfigId
  selectionResources?: AgentTargetObject[]
  environmentTargets?: AgentTargetObject[]
}

export function applyQuickConfig(draft: SessionWizardDraft, id: AgentQuickConfigId, keepTargets = false): SessionWizardDraft {
  const config = quickConfigById(id)
  // A tenant or project session may combine a Kubernetes preset with native
  // AgentEnv tools and one fixed environment. Keep that independent selection
  // while switching the Kubernetes preset; the legacy environment presets and
  // Gateway remain separate.
  const environmentScope = draft.level === 'ResourceGroup' || config.id === 'gateway'
  const ordinaryAgentEnv = draft.level !== 'ResourceGroup' && !draft.agentEnvGateway && config.id !== 'gateway'
  const preservedTools = ordinaryAgentEnv ? draft.tools.filter(isAgentEnvNativeTool) : []
  const preservedTargets = ordinaryAgentEnv ? [...draft.environmentTargets] : []
  const capabilities = config.capabilities.filter((capability) => environmentScope || capability !== 'environment')
  const tools = [...config.tools.filter((tool) => environmentScope || AGENT_TOOL_CAPABILITY[tool] !== 'environment'), ...preservedTools]
  if (preservedTools.length || preservedTargets.length) {
    if (!capabilities.includes('environment')) capabilities.push('environment')
  }
  const next: SessionWizardDraft = {
    ...draft,
    quickConfig: config.id,
    agentEnvGateway: config.id === 'gateway' ? { scope: 'user', tools: [] } : undefined,
    selectionMode: preservedTargets.length ? 'Explicit' : config.selectionMode,
    selectionResources: [],
    capabilities,
    environmentCapabilities:
      config.target === 'environment'
        ? [...config.environmentCapabilities]
        : preservedTools.length || preservedTargets.length
          ? [...draft.environmentCapabilities]
          : [],
    tools,
    // A quick configuration only states a default when it really has one;
    // otherwise the session inherits the administrator's.
    approvalDefault: config.approval.defaultAction,
    kindRules: (config.approval.kindRules || [])
      .filter((rule) => environmentScope || rule.kind !== 'AgentEnvironment')
      .map((rule) => ({
        ...rule,
        ...(rule.operations ? { operations: [...rule.operations] } : {}),
      })),
    resourceRules: [],
    environmentTargets: config.target === 'environment' && keepTargets ? [...draft.environmentTargets] : preservedTargets,
    helmTargets: config.target === 'helm' && keepTargets ? [...draft.helmTargets] : [],
    sandboxEnabled: config.capabilities.includes('sandbox'),
  }
  return scopeDraft(next)
}

export function emptySessionWizardDraft(seed: SessionWizardSeed = {}): SessionWizardDraft {
  const quickConfig = seed.quickConfig || 'inspect'
  const seedResources = seed.selectionResources || []
  const environmentTargets =
    seed.environmentTargets?.length || quickConfig !== 'environment'
      ? seed.environmentTargets || []
      : seedResources.filter((resource) => isSpecialTarget(resource, 'AgentEnvironment'))
  const helmTargets =
    quickConfig === 'helm' && !seed.environmentTargets?.length
      ? seedResources.filter((resource) => isSpecialTarget(resource, 'HelmRelease'))
      : []
  const otherResources = seedResources.filter(
    (resource) =>
      !(quickConfig === 'environment' && isSpecialTarget(resource, 'AgentEnvironment')) &&
      !(quickConfig === 'helm' && isSpecialTarget(resource, 'HelmRelease')),
  )
  const base: SessionWizardDraft = {
    name: seed.name || '',
    level: seed.level || 'ResourceGroup',
    tenant: seed.tenant || '',
    tenantUID: seed.tenantUID || '',
    project: seed.project || '',
    projectUID: seed.projectUID || '',
    groupName: seed.group?.name || '',
    groupNamespace: seed.group?.namespace || '',
    groupUID: seed.group?.uid || '',
    groupCluster: seed.group?.cluster || seed.cluster || '',
    ttl: seed.ttl || '2h',
    client: seed.client || '',
    quickConfig,
    selectionMode: 'All',
    selectionResources: [...otherResources],
    capabilities: [],
    environmentCapabilities: [],
    tools: [],
    approvalDefault: undefined,
    decisionTimeout: '',
    kindRules: [],
    resourceRules: [],
    environmentTargets: [...environmentTargets],
    helmTargets: [...helmTargets],
    sandboxEnabled: false,
  }
  const withQuick = applyQuickConfig(base, quickConfig, true)
  if (quickConfig === 'gateway' && seed.agentEnvGateway) {
    withQuick.agentEnvGateway = { ...seed.agentEnvGateway, tools: [...seed.agentEnvGateway.tools] }
  }
  const hasExplicitSeed = Boolean(seed.selectionResources?.length || seed.environmentTargets?.length)
  if (hasExplicitSeed) {
    return {
      ...withQuick,
      selectionMode: 'Explicit',
      selectionResources: [...otherResources],
      environmentTargets: [...environmentTargets],
      helmTargets: [...helmTargets],
    }
  }
  return withQuick
}

function inferQuickConfig(session: AgentSessionUnified): AgentQuickConfigId {
  const spec = session.spec
  if (spec.agentEnvGateway) return 'gateway'
  const capabilities = spec.capabilities || []
  const tools = new Set(spec.tools || [])
  if (capabilities.includes('helm')) return 'helm'
  if (capabilities.includes('environment') && spec.selection?.mode === 'Explicit' && scopeLevelOf(session) === 'ResourceGroup')
    return 'environment'
  if (capabilities.includes('sandbox') || spec.sandbox?.enabled === true) return 'sandbox'
  if (capabilities.includes('environment')) return 'operate'
  if ((spec.approval?.defaultAction || 'Manual') === 'Deny') {
    return tools.has('request_permission') ? 'troubleshoot' : 'inspect'
  }
  if (REQUEST_TOOLS.some((tool) => tools.has(tool))) return 'change'
  return 'custom'
}

export function compatibleApproval(action: AgentSessionApprovalAction, kind?: string): AgentSessionApprovalAction {
  if (kind !== 'HelmRelease' && ['ChangeRequest', 'Change'].includes(action)) return 'Manual'
  return String(action) === 'Forbidden' ? 'Deny' : action
}

export function groupApprovalAction(operation: string, action: AgentSessionApprovalAction) {
  return compatibleApproval(
    action,
    ['chart_versions', 'install', 'upgrade', 'rollback', 'uninstall'].includes(operation) ? 'HelmRelease' : undefined,
  )
}

export function draftFromSession(session: AgentSessionUnified): SessionWizardDraft {
  const scope = session.spec.scope
  const level = scope?.kind || 'ResourceGroup'
  const ref = scope?.ref || {
    name: session.spec.groupRef?.name || '',
    uid: session.spec.groupRef?.uid,
    cluster: session.spec.groupRef?.cluster,
    namespace: session.spec.groupRef?.namespace,
  }
  const selectionResources = session.spec.selection?.resources || []
  const environmentTargets = selectionResources.filter((resource) => isSpecialTarget(resource, 'AgentEnvironment'))
  const helmTargets = selectionResources.filter((resource) => isSpecialTarget(resource, 'HelmRelease'))
  const otherResources = selectionResources.filter(
    (resource) => !isSpecialTarget(resource, 'AgentEnvironment') && !isSpecialTarget(resource, 'HelmRelease'),
  )
  const quickConfig = inferQuickConfig(session)
  const draft: SessionWizardDraft = {
    name: session.metadata.name,
    level,
    tenant: level === 'Tenant' ? ref.name : '',
    tenantUID: level === 'Tenant' ? ref.uid || '' : '',
    project: level === 'Project' ? ref.name : '',
    projectUID: level === 'Project' ? ref.uid || '' : '',
    groupName: level === 'ResourceGroup' ? ref.name : '',
    groupNamespace: level === 'ResourceGroup' ? ref.namespace || '' : '',
    groupUID: level === 'ResourceGroup' ? ref.uid || '' : '',
    groupCluster: level === 'ResourceGroup' ? ref.cluster || '' : ref.cluster || session.spec.scope?.ref.cluster || '',
    ttl: session.spec.ttl || '',
    client: session.spec.owner?.client || '',
    quickConfig,
    selectionMode: session.spec.sandbox?.enabled ? 'Explicit' : session.spec.selection?.mode || 'All',
    dynamicSelection:
      session.spec.selection?.mode === 'Dynamic'
        ? { kinds: session.spec.selection.kinds, matchLabels: session.spec.selection.matchLabels }
        : undefined,
    selectionResources: [...otherResources],
    capabilities: [...(session.spec.capabilities || ['kubernetes'])],
    environmentCapabilities: [...(session.spec.environmentCapabilities || [])],
    tools: [...(session.spec.tools || [])],
    agentEnvGateway: session.spec.agentEnvGateway && { ...session.spec.agentEnvGateway, tools: [...session.spec.agentEnvGateway.tools] },
    // A stored session without `defaultAction` inherits the administrator's,
    // so the draft keeps `undefined` instead of inventing an explicit Manual.
    approvalDefault:
      session.spec.approval?.defaultAction &&
      compatibleApproval(session.spec.approval.defaultAction, quickConfig === 'helm' ? 'HelmRelease' : undefined),
    decisionTimeout: session.spec.approval?.decisionTimeout || '',
    kindRules: (session.spec.approval?.kindRules || []).map((rule) => ({
      ...rule,
      action: compatibleApproval(rule.action, rule.kind),
      ...(rule.operations ? { operations: [...rule.operations] } : {}),
    })),
    resourceRules: (session.spec.approval?.resourceRules || []).map((rule) => ({
      ...rule,
      action: compatibleApproval(rule.action, rule.kind),
      ...(rule.operations ? { operations: [...rule.operations] } : {}),
    })),
    ...(session.spec.permissions !== undefined ? { permissions: copySessionPermissions(session.spec.permissions) } : {}),
    environmentTargets: environmentTargets.length ? [...environmentTargets] : [],
    helmTargets: helmTargets.length ? [...helmTargets] : [],
    sandboxEnabled: session.spec.sandbox?.enabled === true,
  }
  if (level === 'ResourceGroup' && !draft.groupName) {
    draft.groupName = ref.name
  }
  return draft
}

export function scopeLevelOf(session: AgentSessionUnified): AgentSessionScopeLevel {
  return session.spec.scope?.kind || (session.spec.groupRef ? 'ResourceGroup' : 'ResourceGroup')
}

/**
 * Fills missing selection UIDs from the live member list or permission options.
 *
 * An explicit selection is bound by UID. Callers may seed a resource before the
 * group's members have loaded; this resolves the UID from the same resource
 * name instead of making the operator retype it.
 */
export function enrichWizardDraft(draft: SessionWizardDraft, candidates: readonly AgentTargetObject[]): SessionWizardDraft {
  const usable = candidates.filter((candidate) => candidate.uid)
  if (!usable.length) return draft
  const fill = (resources: AgentTargetObject[]): AgentTargetObject[] =>
    resources.map((resource) => {
      if (resource.uid) return resource
      // Group, kind, namespace and name must all match, and the identity may
      // only resolve one UID. A same-named object in another group or space is
      // never guessed.
      const matches = usable.filter((candidate) => sameTargetIdentity(candidate, resource))
      const uids = new Set(matches.map((candidate) => candidate.uid))
      if (uids.size !== 1) return resource
      const match = matches[0]!
      return {
        ...resource,
        ...(match.uid ? { uid: match.uid } : {}),
        ...(resource.apiVersion || !match.apiVersion ? {} : { apiVersion: match.apiVersion }),
      }
    })
  return {
    ...draft,
    selectionResources: fill(draft.selectionResources),
    environmentTargets: fill(draft.environmentTargets),
    helmTargets: fill(draft.helmTargets),
  }
}

export function resourcesForDraft(draft: SessionWizardDraft): AgentTargetObject[] {
  if (draft.selectionMode !== 'Explicit') return []
  const resources = [...draft.environmentTargets, ...draft.helmTargets, ...draft.selectionResources]
  const seen = new Set<string>()
  const unique: AgentTargetObject[] = []
  for (const resource of resources) {
    if (!resource.kind && !resource.name) continue
    const key = [resource.apiVersion || '', resource.kind || '', resource.namespace || '', resource.name || '', resource.uid || ''].join(
      '|',
    )
    if (seen.has(key)) continue
    seen.add(key)
    unique.push({ ...resource })
  }
  return unique
}

/**
 * Expands each selected Helm Release into the actual resource set the release
 * owns. The backend checks a session's explicit selection against those
 * objects, not against a synthetic HelmRelease entry; the selected binding is
 * kept as the Release identity while every managed object joins the explicit
 * selection. A binding without resources contributes nothing, which surfaces
 * as an incomplete explicit selection instead of silently granting the group.
 */
export function helmTargetSelectionResources(draft: SessionWizardDraft, bindings: readonly AgentHelmReleaseBinding[]): AgentTargetObject[] {
  if (draft.quickConfig !== 'helm' || !draft.helmTargets.length || !bindings.length) return draft.selectionResources
  const identity = (resource: AgentTargetObject) =>
    [resource.apiVersion || '', resource.kind || '', resource.namespace || '', resource.name || ''].join('|')
  const result = draft.selectionResources.map((resource) => ({ ...resource }))
  const index = new Map<string, number>()
  result.forEach((resource, i) => index.set(identity(resource), i))
  for (const target of draft.helmTargets) {
    const binding = bindings.find(
      (entry) =>
        entry.name === target.name &&
        (!target.namespace || entry.namespace === target.namespace) &&
        (!target.uid || !entry.uid || target.uid === entry.uid),
    )
    if (!binding) continue
    for (const source of binding.resources || []) {
      const resource: AgentTargetObject = {
        ...source,
        ...(source.namespace ? {} : binding.namespace ? { namespace: binding.namespace } : {}),
      }
      const key = identity(resource)
      const existing = index.get(key)
      if (existing === undefined) {
        index.set(key, result.length)
        result.push(resource)
        continue
      }
      if (!result[existing]?.uid && resource.uid) {
        result[existing] = { ...result[existing], ...resource }
      }
    }
  }
  return result
}

export function scopeForDraft(draft: SessionWizardDraft): AgentSessionScope {
  if (draft.level === 'Tenant') {
    return {
      kind: 'Tenant',
      ref: {
        name: draft.tenant.trim(),
        ...(draft.tenantUID.trim() ? { uid: draft.tenantUID.trim() } : {}),
        ...(draft.groupCluster ? { cluster: draft.groupCluster } : {}),
      },
    }
  }
  if (draft.level === 'Project') {
    return {
      kind: 'Project',
      ref: {
        name: draft.project.trim(),
        ...(draft.projectUID.trim() ? { uid: draft.projectUID.trim() } : {}),
        ...(draft.groupCluster ? { cluster: draft.groupCluster } : {}),
        ...(draft.groupNamespace ? { namespace: draft.groupNamespace } : {}),
      },
    }
  }
  return {
    kind: 'ResourceGroup',
    ref: {
      name: draft.groupName.trim(),
      ...(draft.groupUID ? { uid: draft.groupUID } : {}),
      ...(draft.groupCluster ? { cluster: draft.groupCluster } : {}),
      ...(draft.groupNamespace ? { namespace: draft.groupNamespace } : {}),
    },
  }
}

function compactKindRules(rules: readonly AgentSessionKindRule[]): AgentSessionKindRule[] {
  const grouped = new Map<string, AgentSessionKindRule>()
  for (const rule of rules) {
    if (!rule.kind) continue
    const wildcard = !rule.operations?.length
    if (wildcard) {
      const key = `${rule.kind}|*|${rule.action}`
      if (!grouped.has(key)) grouped.set(key, { kind: rule.kind, action: rule.action })
      continue
    }
    const operations = [...new Set(rule.operations || [])]
    const key = `${rule.kind}|${operations.join(',')}|${rule.action}`
    if (!grouped.has(key)) grouped.set(key, { kind: rule.kind, operations, action: rule.action })
  }
  return [...grouped.values()]
}

function compactResourceRules(rules: readonly AgentSessionResourceRule[]): AgentSessionResourceRule[] {
  const grouped = new Map<string, AgentSessionResourceRule>()
  for (const rule of rules) {
    const uid = rule.uid.trim()
    if (!uid) continue
    const wildcard = !rule.operations?.length
    if (wildcard) {
      const key = `${uid}|*|${rule.action}`
      if (!grouped.has(key)) {
        grouped.set(key, {
          uid,
          ...(rule.apiVersion ? { apiVersion: rule.apiVersion } : {}),
          ...(rule.kind ? { kind: rule.kind } : {}),
          ...(rule.namespace ? { namespace: rule.namespace } : {}),
          ...(rule.name ? { name: rule.name } : {}),
          ...(rule.cluster ? { cluster: rule.cluster } : {}),
          action: rule.action,
        })
      }
      continue
    }
    const operations = [...new Set(rule.operations || [])]
    const key = `${uid}|${operations.join(',')}|${rule.action}`
    if (!grouped.has(key)) {
      grouped.set(key, {
        uid,
        ...(rule.apiVersion ? { apiVersion: rule.apiVersion } : {}),
        ...(rule.kind ? { kind: rule.kind } : {}),
        ...(rule.namespace ? { namespace: rule.namespace } : {}),
        ...(rule.name ? { name: rule.name } : {}),
        ...(rule.cluster ? { cluster: rule.cluster } : {}),
        operations,
        action: rule.action,
      })
    }
  }
  return [...grouped.values()]
}

export function scopeDraft(draft: SessionWizardDraft): SessionWizardDraft {
  const resourceGroup = draft.level === 'ResourceGroup'
  const environment =
    resourceGroup || Boolean(draft.agentEnvGateway) || draft.tools.some(isAgentEnvNativeTool) || draft.environmentTargets.length > 0
  return {
    ...draft,
    capabilities: draft.capabilities.filter(
      (capability) => (resourceGroup || capability !== 'sandbox') && (environment || capability !== 'environment'),
    ),
    environmentCapabilities: resourceGroup || draft.agentEnvGateway ? draft.environmentCapabilities : [],
    tools: draft.tools.filter(
      (tool) =>
        (resourceGroup || AGENT_TOOL_CAPABILITY[tool] !== 'sandbox') && (environment || AGENT_TOOL_CAPABILITY[tool] !== 'environment'),
    ),
    kindRules: environment ? draft.kindRules : draft.kindRules.filter((rule) => rule.kind !== 'AgentEnvironment'),
    sandboxEnabled: resourceGroup && draft.sandboxEnabled,
  }
}

export function buildUnifiedSpec(draft: SessionWizardDraft, user: string): AgentSessionUnifiedSpec {
  const scoped = scopeDraft(draft)
  const decisionTimeout = (draft.decisionTimeout || '').trim()
  const kindRules = compactKindRules(scoped.kindRules)
  const resourceRules = compactResourceRules(draft.resourceRules)
  // An inherited default is omitted, never written as an explicit Manual: the
  // server then keeps the administrator's approval and decision window. A
  // session that inherits everything carries no `approval` at all, because a
  // restricted workspace refuses a non-nil policy field.
  const approval: AgentSessionApproval | undefined =
    !draft.approvalDefault && !decisionTimeout && !kindRules.length && !resourceRules.length
      ? undefined
      : {
          ...(draft.approvalDefault ? { defaultAction: draft.approvalDefault } : {}),
          ...(decisionTimeout ? { decisionTimeout } : {}),
          kindRules,
          resourceRules,
        }
  const selectionMode = draft.selectionMode
  const selection =
    selectionMode === 'Explicit'
      ? { mode: 'Explicit' as const, resources: resourcesForDraft(draft) }
      : selectionMode === 'Dynamic'
        ? { mode: 'Dynamic' as const, ...draft.dynamicSelection }
        : { mode: 'All' as const }
  const ttl = draft.ttl.trim()
  const sandboxEnabled = scoped.sandboxEnabled
  const externalRead = selection.mode === 'Explicit' && selection.resources.length > 0
  const sandboxTools: AgentTool[] = [
    ...RECEIPT_TOOLS,
    'sandbox_apply',
    'sandbox_rollback',
    'run_smoke_test',
    'destroy_sandbox',
    'propose_change',
    'validate_change',
  ]
  if (externalRead) sandboxTools.push('get_resource', 'list_resources', 'get_events', 'get_logs', 'list_group_resources', 'render_member')
  return {
    owner: { user, ...(draft.client.trim() ? { client: draft.client.trim() } : {}) },
    scope: scopeForDraft(draft),
    selection: sandboxEnabled ? { mode: 'Explicit', resources: draft.selectionResources } : selection,
    capabilities: sandboxEnabled ? ['kubernetes', 'sandbox'] : scoped.capabilities.filter((c) => c !== 'sandbox'),
    ...(!sandboxEnabled && draft.agentEnvGateway
      ? { agentEnvGateway: { ...draft.agentEnvGateway, tools: [...draft.agentEnvGateway.tools] } }
      : {}),
    ...(!sandboxEnabled && scoped.environmentCapabilities.length ? { environmentCapabilities: [...scoped.environmentCapabilities] } : {}),
    tools: sandboxEnabled ? sandboxTools : scoped.tools.filter((t) => t !== 'propose_change' && AGENT_TOOL_CAPABILITY[t] !== 'sandbox'),
    ...(!sandboxEnabled && approval ? { approval } : {}),
    ...(!sandboxEnabled && draft.permissions !== undefined ? { permissions: copySessionPermissions(draft.permissions) } : {}),
    sandbox: { enabled: sandboxEnabled },
    ...(ttl ? { ttl } : {}),
  }
}

/**
 * A clone rebuilds the whole spec from the draft, including the approval policy
 * the operator edited there. The source's legacy `modificationApproval` is not
 * copied: the unified approval block is the only policy a new session carries.
 */
export function buildClonedUnifiedSpec(draft: SessionWizardDraft, user: string, _source: AgentSessionUnified): AgentSessionUnifiedSpec {
  return buildUnifiedSpec(draft, user)
}

export function sessionNameProblem(name: string): string | null {
  const trimmed = name.trim()
  if (!trimmed) return msg('请填写会话名称')
  if (!/^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/.test(trimmed)) return msg('会话名称请使用小写字母、数字或中划线')
  return null
}

export function wizardStepProblem(draft: SessionWizardDraft, step: number, groupLimit?: string): string | null {
  if (step === 0) {
    const nameProblem = sessionNameProblem(draft.name)
    if (nameProblem) return nameProblem
    if (draft.sandboxEnabled && draft.ttl === '0s') return msg('请选择有限的会话有效期')
    const ttlProblem = sessionTtlProblem(draft.ttl.trim(), groupLimit)
    if (ttlProblem) return ttlProblem
    if (draft.level === 'Tenant') {
      if (!draft.tenant.trim()) return msg('请选择所属租户')
      if (!draft.tenantUID.trim()) return msg('未能解析所属租户的 UID；请重新选择租户后再创建会话')
    } else if (draft.level === 'Project') {
      if (!draft.project.trim()) return msg('请选择所属项目')
      if (!draft.projectUID.trim()) return msg('未能解析所属项目的 UID；请重新选择项目后再创建会话')
    } else {
      if (!draft.groupName.trim()) return msg('请选择资源组')
      if (!draft.groupUID.trim()) return msg('未能解析资源组的 UID；请刷新资源组后重试')
    }
    return null
  }
  if (step === 1) {
    const config = quickConfigById(draft.quickConfig)
    if (!config.levels.includes(draft.level)) return msg('当前会话级别不支持所选的快捷配置')
    if (config.target === 'environment' && draft.environmentTargets.length === 0) return msg('请至少选择一个智能体环境')
    if (config.target === 'helm' && draft.helmTargets.length === 0) return msg('请至少选择一个 Helm Release')
    return null
  }
  if (step === 2) {
    if (draft.quickConfig === 'gateway') {
      const gateway = draft.agentEnvGateway
      if (!draft.groupCluster.trim()) return msg('请先选择目标集群')
      if (gateway?.scope === 'env' && !gateway.environmentID?.trim()) return msg('请填写固定环境 ID')
      if (!gateway?.tools.length) return msg('请至少选择一个网关工具')
    }
    const explicitResources = resourcesForDraft(draft)
    if (draft.selectionMode === 'Explicit') {
      if (!explicitResources.length && !draft.sandboxEnabled) {
        return msg('仅允许指定资源时，请至少选择一个资源；空列表不会回退为全部资源')
      }
      const incomplete = explicitResources.find((resource) => !resource.uid || !resource.kind || !resource.name)
      if (incomplete) {
        return msg(
          '指定资源 {{0}}/{{1}} 缺少对象 UID、类型或名称，无法按 UID 绑定范围',
          incomplete.kind || msg('资源'),
          incomplete.name || msg('未命名'),
        )
      }
      const seenUids = new Set<string>()
      for (const resource of explicitResources) {
        if (seenUids.has(resource.uid || '')) return msg('指定资源重复列出 UID {{0}}', resource.uid)
        seenUids.add(resource.uid || '')
      }
    }
    if (draft.sandboxEnabled) return null
    for (const rule of draft.kindRules) {
      if (!rule.kind) return msg('审批规则缺少资源类型')
      if (!rule.operations?.length) return msg('请为 {{0}} 指定至少一个操作', rule.kind)
      if (!SESSION_APPROVAL_ACTION_OPTIONS.some((option) => option.value === rule.action)) {
        return msg('资源类型 {{0}} 的审批动作不合法', rule.kind)
      }
    }
    for (const rule of draft.resourceRules) {
      if (!rule.uid.trim()) return msg('具体资源审批规则需要填写对象 UID')
      if (!rule.operations?.length) return msg('具体资源审批规则请至少选择一个操作')
      if (!SESSION_APPROVAL_ACTION_OPTIONS.some((option) => option.value === rule.action)) {
        return msg('具体资源审批规则的审批动作不合法')
      }
    }
    return null
  }
  return null
}

export function resourceRuleKey(rule: AgentSessionResourceRule): string {
  return `${rule.uid}|${(rule.operations || []).join(',')}|${rule.action}`
}

export function addResourceRule(draft: SessionWizardDraft, rule: AgentSessionResourceRule): SessionWizardDraft {
  return {
    ...draft,
    resourceRules: [...draft.resourceRules, { ...rule, ...(rule.operations ? { operations: [...rule.operations] } : {}) }],
  }
}

export function removeResourceRule(draft: SessionWizardDraft, key: string): SessionWizardDraft {
  return { ...draft, resourceRules: draft.resourceRules.filter((rule) => resourceRuleKey(rule) !== key) }
}

export function previewGroups(preview: AgentSessionPreview | undefined): Array<{
  outcome: AgentSessionPreviewOutcome
  label: string
  tone: 'success' | 'warning' | 'info' | 'danger' | 'neutral'
  items: AgentSessionPreviewItem[]
}> {
  if (!preview?.items?.length) return []
  return SESSION_PREVIEW_OUTCOMES.map((outcome) => ({
    outcome: outcome.value,
    label: outcome.label,
    tone: outcome.tone,
    items: preview.items.filter((item) => item.outcome === outcome.value),
  })).filter((group) => group.items.length > 0)
}

export function previewIsEmpty(preview: AgentSessionPreview | undefined): boolean {
  return !preview?.items?.length
}

export function sessionScopeText(session: AgentSessionUnified): string {
  const scope = session.spec.scope
  if (!scope) {
    const ref = session.spec.groupRef
    return ref ? `${SESSION_SCOPE_LEVEL_LABELS.ResourceGroup} · ${ref.name}` : SESSION_SCOPE_LEVEL_LABELS.ResourceGroup
  }
  return `${SESSION_SCOPE_LEVEL_LABELS[scope.kind] || scope.kind} · ${scope.ref.name}`
}

export function sessionSelectionText(session: AgentSessionUnified): string {
  if (session.spec.sandbox?.enabled) {
    const count = session.spec.selection?.mode === 'Explicit' ? session.spec.selection.resources?.length || 0 : 0
    return count ? msg('沙箱外只读 {{0}} 项', count) : msg('未授权外部读取')
  }
  const gateway = session.spec.agentEnvGateway
  if (gateway)
    return [GATEWAY_SCOPE_LABELS[gateway.scope], gateway.environmentID, msg('{{0}} 个工具', gateway.tools.length)]
      .filter(Boolean)
      .join(' · ')
  const selection = session.spec.selection
  const mode = selection?.mode || 'All'
  if (mode === 'Explicit') {
    const resources = selection?.resources || []
    if (!resources.length) return msg('仅指定资源（空）')
    return msg('仅指定 {{0}} 个资源', resources.length)
  }
  if (mode === 'Dynamic') return msg('动态匹配')
  return msg('继承作用域内全部资源')
}

export function sessionApprovalRuleSummary(approval?: AgentSessionApproval): string {
  const summary: string[] = []
  if (approval?.kindRules?.length) summary.push(msg('类型规则 {{0}} 条', approval.kindRules.length))
  if (approval?.resourceRules?.length) summary.push(msg('具体资源规则 {{0}} 条', approval.resourceRules.length))
  return summary.join(' · ')
}

export function sessionScenarioText(session: AgentSessionUnified, translate = msg): string {
  if (session.spec.agentEnvGateway) return translate('智能体环境网关')
  const capabilities = session.spec.capabilities || []
  if (capabilities.includes('helm')) return translate('Helm 管理')
  if (capabilities.includes('environment') && session.spec.selection?.mode === 'Explicit') return translate('环境开发')
  if (capabilities.includes('sandbox') || session.spec.sandbox?.enabled === true) return translate('沙箱验证')
  if (capabilities.includes('environment')) return translate('日常运维')
  const tools = new Set(session.spec.tools || [])
  if (REQUEST_TOOLS.some((tool) => tools.has(tool))) return translate('变更申请')
  if ((session.spec.approval?.defaultAction || 'Manual') === 'Deny') {
    return tools.has('request_permission') ? translate('故障排查') : translate('只读巡检')
  }
  return translate('自定义配置')
}

export function sessionOwnerOf(session: AgentSessionUnified): string {
  return session.spec.owner?.user || ''
}

export function isSessionPhaseTerminal(phase: string | undefined): boolean {
  return phase === 'Expired' || phase === 'Revoked'
}

export function splitSessionBuckets<T extends AgentSessionUnified>(sessions: readonly T[]): { active: T[]; trashed: T[] } {
  const active: T[] = []
  const trashed: T[] = []
  for (const session of sessions) {
    if (isSessionPhaseTerminal(session.status?.phase)) trashed.push(session)
    else active.push(session)
  }
  return { active, trashed }
}

/* ------------------------------------------------------------------------- */
/* Platform change-order approval policy                                     */
/* ------------------------------------------------------------------------- */

export const CHANGE_ENVIRONMENT_OPTIONS: ReadonlyArray<{ value: AgentDeploymentEnvironment; label: string }> = [
  {
    value: 'dev',
    get label() {
      return msg('开发环境')
    },
  },
  {
    value: 'staging',
    get label() {
      return msg('预发布环境')
    },
  },
  {
    value: 'prod',
    get label() {
      return msg('生产环境')
    },
  },
]

export type ChangeApproverCounts = Record<AgentDeploymentEnvironment, number>

export function changeApprovalCountsOf(spec: AgentChangeApprovalPolicySpec | undefined): ChangeApproverCounts {
  return {
    dev: spec?.requiredApprovers?.dev ?? DEFAULT_CHANGE_APPROVER_COUNTS.dev,
    staging: spec?.requiredApprovers?.staging ?? DEFAULT_CHANGE_APPROVER_COUNTS.staging,
    prod: spec?.requiredApprovers?.prod ?? DEFAULT_CHANGE_APPROVER_COUNTS.prod,
  }
}

export function changeApprovalCountsProblem(counts: ChangeApproverCounts): string | null {
  for (const environment of CHANGE_ENVIRONMENT_OPTIONS) {
    const value = counts[environment.value]
    if (!Number.isInteger(value) || value < 0 || value > MAX_CHANGE_APPROVERS) {
      return msg('{{0}}所需审批人数必须是 0 到 {{1}} 的整数', environment.label, MAX_CHANGE_APPROVERS)
    }
  }
  return null
}

export function changeApprovalSpecFromCounts(counts: ChangeApproverCounts): AgentChangeApprovalPolicySpec {
  return {
    requiredApprovers: {
      dev: counts.dev,
      staging: counts.staging,
      prod: counts.prod,
    },
  }
}

export function isPlatformChangeApprovalPolicy(policy: { metadata?: { name?: string } }): boolean {
  return (policy.metadata?.name || '') === CHANGE_APPROVAL_POLICY_NAME
}
