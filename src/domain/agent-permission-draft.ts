import { msg } from '@/shell/i18n/messages'
import { labelsByValue } from './agent-labels'
import type { AgentPermissionInput } from '@/api/agent'
import type {
  AgentPermissionExecution,
  AgentPermissionOperation,
  AgentPermissionOptionObject,
  AgentPermissionOptionPair,
  AgentPermissionTarget,
  AgentTargetObject,
} from '@/types/agent'
import { ttlProblem } from './agent-session'

/** The operations an authorization can name, in the order the form shows them. */
export const PERMISSION_OPERATIONS: Array<{
  value: AgentPermissionOperation
  label: string
  hint: string
  mutating?: boolean
}> = [
  {
    value: 'get',
    get label() {
      return msg('查看对象（含 YAML）')
    },
    get hint() {
      return msg('读取单个对象的完整内容')
    },
  },
  {
    value: 'list',
    get label() {
      return msg('列出对象')
    },
    get hint() {
      return msg('列出类型内的对象名称和标识')
    },
  },
  {
    value: 'events',
    get label() {
      return msg('查看事件')
    },
    get hint() {
      return msg('读取对象相关事件')
    },
  },
  {
    value: 'logs',
    get label() {
      return msg('查看日志')
    },
    get hint() {
      return msg('读取 Pod 日志')
    },
  },
  {
    value: 'exec',
    get label() {
      return msg('执行命令')
    },
    get hint() {
      return msg('在 Pod 容器内执行非交互命令')
    },
    mutating: true,
  },
  {
    value: 'apply',
    get label() {
      return msg('创建 / 更新对象')
    },
    get hint() {
      return msg('以服务端应用写入一个对象')
    },
    mutating: true,
  },
  {
    value: 'delete',
    get label() {
      return msg('删除对象')
    },
    get hint() {
      return msg('删除一个对象')
    },
    mutating: true,
  },
  {
    value: 'render',
    get label() {
      return msg('渲染成员')
    },
    get hint() {
      return msg('把组内成员渲染成可应用清单')
    },
  },
  {
    value: 'validate',
    get label() {
      return msg('校验变更')
    },
    get hint() {
      return msg('校验一组变更清单')
    },
  },
  {
    value: 'chart_versions',
    get label() {
      return msg('查看 Chart 版本')
    },
    get hint() {
      return msg('读取已安装 Chart 的版本')
    },
  },
]

export const OPERATION_LABELS: Record<string, string> = labelsByValue(PERMISSION_OPERATIONS)

export const MUTATING_OPERATIONS: AgentPermissionOperation[] = ['exec', 'apply', 'delete']

export const EXECUTION_LABELS: Record<AgentPermissionExecution, string> = {
  get direct() {
    return msg('直接执行（高风险）')
  },
  get sandbox() {
    return msg('仅沙箱（不启用直接工具）')
  },
  get 'change-request'() {
    return msg('仅变更单（不启用直接工具）')
  },
}

export const PERMISSION_TASKS: Array<{
  value: 'read' | 'change' | 'exec' | 'custom'
  label: string
  operations: AgentPermissionOperation[]
}> = [
  {
    value: 'read',
    get label() {
      return msg('只读查看')
    },
    operations: ['get', 'list', 'events', 'logs'],
  },
  {
    value: 'change',
    get label() {
      return msg('创建 / 删除对象')
    },
    operations: ['get', 'list', 'apply', 'delete'],
  },
  {
    value: 'exec',
    get label() {
      return msg('在容器内执行命令')
    },
    operations: ['get', 'list', 'exec'],
  },
  {
    value: 'custom',
    get label() {
      return msg('自定义能力')
    },
    operations: [],
  },
]

export function taskOfOperations(operations: readonly AgentPermissionOperation[]): 'read' | 'change' | 'exec' | 'custom' {
  if (!operations.length) return 'read'
  const key = [...operations].sort().join(',')
  const match = PERMISSION_TASKS.find((task) => task.value !== 'custom' && [...task.operations].sort().join(',') === key)
  return match?.value || 'custom'
}

export function operationsOfPermission(permission: { spec?: { operations?: string[]; tools?: string[] } }): string[] {
  const operations = permission.spec?.operations || []
  if (operations.length) return operations
  // Old tool grants keep their read-only meaning; this is the same mapping the
  // platform applies for the legacy tools field.
  const tools = permission.spec?.tools || []
  const mapped: string[] = []
  for (const tool of tools) {
    switch (tool) {
      case 'get_resource':
        mapped.push('get')
        break
      case 'list_resources':
        mapped.push('list')
        break
      case 'get_events':
        mapped.push('events')
        break
      case 'get_logs':
        mapped.push('logs')
        break
      case 'render_member':
        mapped.push('render')
        break
      case 'validate_change':
        mapped.push('validate')
        break
      case 'list_chart_versions':
        mapped.push('chart_versions')
        break
    }
  }
  return [...new Set(mapped)]
}

export function operationSummary(permission: { spec?: { operations?: string[]; tools?: string[] } }): string {
  const operations = operationsOfPermission(permission)
  return operations.length ? operations.map((operation) => OPERATION_LABELS[operation] || operation).join(msg('、')) : msg('全部读工具')
}

export function isMutatingOperation(operation: string): boolean {
  return (MUTATING_OPERATIONS as string[]).includes(operation)
}

/**
 * Parse the objects field. Each line is `namespace apiVersion Kind name [uid]`;
 * the API version has slashes, so whitespace separates the fields rather than
 * a slash that would split it.
 */
export function parseTargetObjects(value: string): { objects: AgentTargetObject[]; problem: string | null } {
  return parseTargetObjectList(value.split(/\r?\n/))
}

/** Parse exact-object entries the selector keeps as separate tags. */
export function parseTargetObjectList(entries: readonly string[]): { objects: AgentTargetObject[]; problem: string | null } {
  const objects: AgentTargetObject[] = []
  for (let index = 0; index < entries.length; index += 1) {
    const line = entries[index].trim()
    if (!line) continue
    const parts = line.split(/\s+/)
    if (parts.length < 4 || parts.length > 5) {
      return {
        objects,
        problem: msg('精确对象第 {{0}} 行请写成：namespace apiVersion Kind name [uid]', index + 1),
      }
    }
    const [namespace, apiVersion, kind, name, uid] = parts
    if (!namespace || !apiVersion || !kind || !name) {
      return { objects, problem: msg('精确对象第 {{0}} 行不完整', index + 1) }
    }
    objects.push({ namespace, apiVersion, kind, name, ...(uid ? { uid } : {}) })
  }
  return { objects, problem: null }
}

/** Friendly names for the kinds the picker most often offers. */
export const KIND_DISPLAY_NAMES: Record<string, string> = {
  get Deployment() {
    return msg('无状态应用')
  },
  get StatefulSet() {
    return msg('有状态应用')
  },
  get DaemonSet() {
    return msg('守护进程集')
  },
  get Job() {
    return msg('任务')
  },
  get CronJob() {
    return msg('定时任务')
  },
  Pod: 'Pod',
  get Service() {
    return msg('服务')
  },
  get ConfigMap() {
    return msg('配置项')
  },
  get Ingress() {
    return msg('路由')
  },
  get NetworkPolicy() {
    return msg('网络策略')
  },
  get PersistentVolumeClaim() {
    return msg('存储卷声明')
  },
}

/** The canonical target spelling for one selectable API type. */
export function permissionKindValue(apiVersion: string, kind: string): string {
  return `${apiVersion}/${kind}`
}

/**
 * The select label for one API type: the Chinese role name when the console
 * knows it, then the exact kind and API version the saved object will carry.
 */
export function permissionKindLabel(apiVersion: string, kind: string): string {
  const friendly = KIND_DISPLAY_NAMES[kind]
  return friendly && friendly !== kind ? `${friendly}（${kind} · ${apiVersion}）` : `${kind}（${apiVersion}）`
}

/**
 * Whether a type is written in the CRD's `v1/ConfigMap` or
 * `apps/v1/Deployment` spelling. The selector tags let a person paste an
 * unlisted type, so the form checks that pasted spelling before submit.
 */
export function isPermissionKindToken(value: string): boolean {
  const trimmed = value.trim()
  if (!trimmed || /\s/.test(trimmed)) return false
  const parts = trimmed.split('/')
  if (parts.length < 2 || parts.length > 3) return false
  return parts.every(Boolean)
}

/** The exact-object token the form parser reads. */
export function permissionObjectValue(object: AgentPermissionOptionObject): string {
  return [object.namespace || '', object.apiVersion, object.kind, object.name, ...(object.uid ? [object.uid] : [])].join(' ')
}

/** The select label for one exact object. */
export function permissionObjectLabel(object: AgentPermissionOptionObject): string {
  const kind = KIND_DISPLAY_NAMES[object.kind] || object.kind
  return object.namespace ? `${object.name}（${kind} · ${object.namespace}）` : `${object.name}（${kind}）`
}

/** The `key=value` token both metadata forms save. */
export function permissionPairValue(pair: AgentPermissionOptionPair): string {
  return `${pair.key}=${pair.value}`
}

export function parseLineList(value: string): string[] {
  return value
    .split(/\r?\n/)
    .map((item) => item.trim())
    .filter(Boolean)
}

export function parseCommaList(value: string): string[] {
  return value
    .split(/[,，\s]+/)
    .map((item) => item.trim())
    .filter(Boolean)
}

export interface PermissionDraft {
  name: string
  namespaces: string[]
  operations: AgentPermissionOperation[]
  execution?: AgentPermissionExecution | ''
  kinds?: string[]
  matchLabels?: Record<string, string>
  matchAnnotations?: Record<string, string>
  objects?: AgentTargetObject[]
  excludeKinds?: string[]
  excludeObjects?: AgentTargetObject[]
  execContainers?: string[]
  execCommands?: string[]
  execTimeout?: string
  execInteractive?: boolean
  effect?: AgentPermissionInput['effect']
  ttl?: string
  objectProblem?: string | null
  excludeObjectProblem?: string | null
}

/** Why a task-oriented or advanced authorization draft cannot be submitted. */
export function permissionDraftProblem(draft: PermissionDraft): string | null {
  if (!draft.name.trim()) return msg('请填写授权名称')
  if (!/^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/.test(draft.name.trim())) return msg('授权名称请使用小写字母、数字或中划线')
  if (!draft.namespaces.length) return msg('请至少填写一个命名空间')
  if (!draft.operations.length) return msg('请至少选择一个能力')
  if (draft.objectProblem) return draft.objectProblem
  if (draft.excludeObjectProblem) return draft.excludeObjectProblem
  const mutating = draft.operations.some(isMutatingOperation)
  if (mutating && !draft.execution) return msg('创建、删除或执行命令必须显式选择执行环境')
  if (draft.operations.includes('exec')) {
    if (draft.execTimeout && ttlProblem(draft.execTimeout, msg('执行超时'))) return ttlProblem(draft.execTimeout, msg('执行超时'))
  }
  if (draft.operations.some((operation) => !PERMISSION_OPERATIONS.some((entry) => entry.value === operation))) {
    return msg('包含未知能力')
  }
  const invalidKind = [...(draft.kinds || []), ...(draft.excludeKinds || [])].find((kind) => !isPermissionKindToken(kind))
  if (invalidKind) return msg('对象类型「{{0}}」请写成 apps/v1/Deployment 或 v1/ConfigMap', invalidKind)
  if (draft.ttl && ttlProblem(draft.ttl)) return ttlProblem(draft.ttl)
  return null
}

/** The reasons a person must confirm before this authorization is saved. */
export function permissionRiskReasons(draft: PermissionDraft): string[] {
  const reasons: string[] = []
  const mutating = draft.operations.filter(isMutatingOperation)
  if (draft.execution === 'direct' && mutating.length) {
    reasons.push(
      msg('允许直接执行 {{0}}，不经过变更单', mutating.map((operation) => OPERATION_LABELS[operation] || operation).join(msg('、'))),
    )
  }
  if (draft.effect === 'Deny') {
    reasons.push(msg('这是拒绝规则，会覆盖命中的允许规则'))
  }
  if (draft.operations.includes('exec')) {
    reasons.push(msg('允许在 Pod 容器内执行命令'))
  }
  const broad = !draft.kinds?.length && !draft.objects?.length && !Object.keys(draft.matchLabels || {}).length
  if (mutating.length && broad) {
    reasons.push(msg('权限覆盖授权范围内的全部对象类型，而不只是某一类或某一组对象'))
  }
  return reasons
}

export function targetObjectProblem(problem: string | null | undefined): string | null {
  return problem || null
}

export function targetOfDraft(draft: PermissionDraft): AgentPermissionTarget {
  return {
    ...(draft.kinds?.length ? { kinds: draft.kinds } : {}),
    ...(draft.matchLabels && Object.keys(draft.matchLabels).length ? { matchLabels: draft.matchLabels } : {}),
    ...(draft.matchAnnotations && Object.keys(draft.matchAnnotations).length ? { matchAnnotations: draft.matchAnnotations } : {}),
    ...(draft.objects?.length ? { objects: draft.objects } : {}),
    ...(draft.excludeKinds?.length ? { excludeKinds: draft.excludeKinds } : {}),
    ...(draft.excludeObjects?.length ? { excludeObjects: draft.excludeObjects } : {}),
  }
}
