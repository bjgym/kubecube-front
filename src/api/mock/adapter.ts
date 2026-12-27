import { resourceConfigs } from '@/config/resources'
import { AxiosError, type AxiosAdapter, type AxiosResponse } from 'axios'
import {
  agentChangeApprovalPolicies,
  agentChangeRequests,
  agentModificationPolicies,
  agentModificationRequests,
  agentModificationTechnicals,
  agentPermissionRequestResolved,
  agentPermissionRequests,
  agentPermissionResolved,
  agentPermissions,
  agentSessions,
  agentUnifiedSessions,
  agentDerivedMembers,
  apiKeys,
  auditItems,
  clusters,
  namespaces,
  projects,
  quotas,
  resourceGroups,
  resources,
  roleCatalogue,
  roles,
  tenants,
  users,
} from './fixtures'
import type { Subnamespace } from '@/api/cluster'
import type {
  AgentApprovalRecord,
  AgentConsentRecord,
  AgentModificationDefaultApprovedMember,
  AgentModificationPolicy,
  AgentModificationPolicyDefaultAction,
  AgentModificationPolicySpec,
  AgentModificationRequest,
  AgentModificationRequestView,
  AgentModificationTarget,
  AgentSession,
  AgentSessionModificationApproval,
  AgentTool,
  ResourceGroup,
} from '@/types/agent'
import type {
  AgentChangeApprovalPolicy,
  AgentSessionScopeLevel,
  AgentSessionUnified,
  AgentSessionUnifiedSpec,
} from '@/types/agent-session-unified'
import type { KubeResource, ListResponse } from '@/types/api'
import type { AIEnvironmentOptions, AIEnvironmentRecord, AIEnvironmentTask } from '@/api/agent-environment'
import { sessionModificationApprovalIsEmpty } from '@/domain/agent-modification'

type MockConfig = Parameters<AxiosAdapter>[0]
type ObjectRecord = Record<string, unknown>

const wait = (ms = 120) => new Promise((resolve) => setTimeout(resolve, ms))
const parseBody = (data: unknown) => {
  if (typeof data !== 'string') return data
  try {
    return JSON.parse(data) as unknown
  } catch {
    return data
  }
}
const record = (value: unknown): ObjectRecord =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as ObjectRecord) : {}
const clone = <T>(value: T): T => (value === undefined || value === null ? value : (JSON.parse(JSON.stringify(value)) as T))
const text = (value: unknown): string => (value === undefined || value === null ? '' : String(value))
const resourceName = (resource: KubeResource): string => resource.metadata?.name || text(record(resource).name)
const quotaResources = (): KubeResource[] => (resources.resourcequotas ||= [])
const logConfigItems: ObjectRecord[] = [
  {
    name: 'shop-stdout',
    cluster: 'production-shanghai',
    namespace: 'online-shop',
    labelSelector: { app: 'shop-web' },
    inputs: [
      {
        name: 'stdout',
        paths: ['stdout'],
        containerName: 'app',
        matchFields: {},
        fields: {},
        multiline: { active: false, pattern: '' },
        ignoreOlder: '24h',
        excludeFiles: [],
        cleanLogs: { retainDays: 1 },
      },
    ],
    createTime: new Date(Date.now() - 72 * 3_600_000).toISOString(),
    updateTime: new Date(Date.now() - 72 * 3_600_000).toISOString(),
    status: { status: 'loaded' },
  },
]

const mockAIEnvironments = new Map<string, AIEnvironmentRecord>()
const mockAIEnvironmentTasks = new Map<string, AIEnvironmentTask[]>()
let mockAIEnvironmentSeq = 0
let mockAIRuntimeSeq = 0
let mockAIEnvironmentTaskSeq = 0

function aiEnvironmentOptions(): AIEnvironmentOptions {
  return {
    defaultTTLSeconds: 7200,
    maxTTLSeconds: 7 * 24 * 3600,
    unlimitedAllowed: mockPlatformAdmin(),
    defaultTemplateId: 7,
    models: [
      { provider_id: 41, provider_name: '平台接入', model: 'chat-v1' },
      { provider_id: 42, provider_name: '团队接入', model: 'code-v2' },
      { provider_id: 42, provider_name: '团队接入', model: 'code-v2-mini' },
    ],
    templates: [
      {
        id: 7,
        name: 'builtin-agent-runtime',
        description: '内置开发工具和智能体命令行。',
        runtime_image: 'runtime:ubuntu',
        default_ttl_minutes: 120,
        browser_enabled: false,
        llm_provider_id: 41,
        llm_model: 'chat-v1',
        model_hint: '来自平台配置',
      },
      {
        id: 9,
        name: 'browser-tools',
        description: '包含浏览器，适合页面检查和自动化测试。',
        runtime_image: 'runtime:browser',
        default_ttl_minutes: 240,
        browser_enabled: true,
        llm_provider_id: 42,
        llm_model: 'code-v2',
        model_hint: '来自运行时模板',
      },
    ],
  }
}

function aiEnvironmentLifetime(config: MockConfig, requested: unknown) {
  const options = aiEnvironmentOptions()
  const ttl = requested === undefined || requested === 0 ? options.defaultTTLSeconds : requested
  if (ttl === -1 && !options.unlimitedAllowed) fail(config, 403, '只有平台管理员可以选择不限制有效期')
  if (typeof ttl !== 'number' || (ttl !== -1 && (!Number.isInteger(ttl) || ttl < 1 || ttl > options.maxTTLSeconds)))
    fail(config, 400, 'AI 工作环境有效期无效')
  return {
    ttl_seconds: ttl,
    expires_at: new Date(Date.now() + (ttl === -1 ? 100 * 365 * 24 * 60 : Math.ceil(ttl / 60)) * 60_000).toISOString(),
  }
}

function response<T>(config: MockConfig, data: T, status = 200): AxiosResponse<T> {
  return { data, status, statusText: 'OK', headers: {}, config }
}

function fail(config: MockConfig, status: number, message: string, reason?: string): never {
  const data = { message, ...(reason ? { reason } : {}) }
  throw new AxiosError(message, String(status), config, undefined, {
    data,
    status,
    statusText: message,
    headers: {},
    config,
  })
}

function merge(target: unknown, patch: unknown): unknown {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return clone(patch)
  const result = target && typeof target === 'object' && !Array.isArray(target) ? clone(record(target)) : {}
  Object.entries(record(patch)).forEach(([key, value]) => {
    if (value === null) delete result[key]
    else result[key] = merge(result[key], value)
  })
  return result
}

function normalizeResource(input: unknown): KubeResource {
  const source = clone(record(input))
  const metadata = record(source.metadata)
  const name = text(metadata.name || source.name)
  return {
    ...source,
    metadata: {
      ...metadata,
      name,
      uid: metadata.uid || crypto.randomUUID(),
      creationTimestamp: metadata.creationTimestamp || new Date().toISOString(),
      resourceVersion: metadata.resourceVersion || String(Date.now()),
    },
  } as KubeResource
}

function touch(resource: KubeResource): KubeResource {
  resource.metadata.resourceVersion = String(Date.now())
  return resource
}

function paginate<T extends KubeResource>(items: T[], params: ObjectRecord = {}): ListResponse<T> {
  let result = [...items]
  const selector = text(params.selector)
  const search = selector.match(/metadata\.name~(.+)/)?.[1]?.toLowerCase() || text(params.query).toLowerCase()
  if (search) result = result.filter((item) => resourceName(item).toLowerCase().includes(search))
  const labelSelector = text(params.labelSelector)
  if (labelSelector) {
    const selectors = labelSelector
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean)
    result = result.filter((item) =>
      selectors.every((selectorEntry) => {
        const match = selectorEntry.match(/^([^=]+)=(.*)$/)
        if (!match) return true
        const key = (match[1] || '').replace(/^metadata\.labels\./, '')
        return record(item.metadata.labels)[key] === match[2]
      }),
    )
  }
  const sortName = text(params.sortName)
  if (sortName) {
    result.sort((a, b) => {
      const left = sortName
        .split('.')
        .reduce<unknown>((value, key) => (value && typeof value === 'object' ? (value as ObjectRecord)[key] : undefined), a)
      const right = sortName
        .split('.')
        .reduce<unknown>((value, key) => (value && typeof value === 'object' ? (value as ObjectRecord)[key] : undefined), b)
      return String(left ?? '').localeCompare(String(right ?? ''))
    })
    if (params.sortOrder === 'desc') result.reverse()
  }
  const total = result.length
  const pageNum = Math.max(1, Number(params.pageNum) || 1)
  const pageSize = Math.max(1, Number(params.pageSize) || 10)
  return { items: result.slice((pageNum - 1) * pageSize, pageNum * pageSize), total }
}

function resourceKey(path: string): string | null {
  const keys = Object.keys(resources).sort((a, b) => b.length - a.length)
  return keys.find((key) => new RegExp(`/${key}(?:/|$)`).test(path)) || null
}

function decode(value: string | undefined): string {
  if (!value) return ''
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

function pathPart(path: string, pattern: RegExp): string {
  return decode(path.match(pattern)?.[1])
}

function clusterFromPath(path: string): string {
  return pathPart(path, /\/proxy\/clusters\/([^/]+)/)
}

function namespaceFromResourcePath(path: string): string {
  return pathPart(path, /\/(?:api\/[^/]+|apis\/[^/]+\/[^/]+)\/namespaces\/([^/]+)\/[^/]+/)
}

function roleIsBuiltin(role: KubeResource): boolean {
  return Boolean(record(role.spec).builtIn || record(role).aggregationRule)
}

function roleHolders(name: string): number {
  return users.reduce((count, user) => {
    const bindings = record(user.spec).scopeBindings
    return count + (Array.isArray(bindings) ? bindings.filter((binding) => record(binding).role === name).length : 0)
  }, 0)
}

function scopeBindings(user: KubeResource): ObjectRecord[] {
  const bindings = record(user.spec).scopeBindings
  return Array.isArray(bindings) ? bindings.map(record) : []
}

function writeScopeBindings(user: KubeResource, bindings: ObjectRecord[]) {
  user.spec = { ...record(user.spec), scopeBindings: bindings }
}

function bindingNamespace(binding: ObjectRecord): string {
  const scopeType = text(binding.scopeType)
  const scopeName = text(binding.scopeName)
  if (scopeType === 'project') {
    const project = projects.find((item) => resourceName(item) === scopeName)
    return text(record(project?.spec).namespace || `kubecube-project-${scopeName}`)
  }
  if (scopeType === 'tenant') {
    const tenant = tenants.find((item) => resourceName(item) === scopeName)
    return text(record(tenant?.spec).namespace || `kubecube-tenant-${scopeName}`)
  }
  return ''
}

function removeScopeBindings(scopeType: string, scopeName: string) {
  users.forEach((user) =>
    writeScopeBindings(
      user,
      scopeBindings(user).filter((binding) => !(binding.scopeType === scopeType && binding.scopeName === scopeName)),
    ),
  )
}

/**
 * scopeRoleBindings renders the RoleBindings the platform would materialize for
 * one namespace.
 *
 * The console reads these back instead of assuming a name, so the mock has to
 * answer with names the platform itself derives — the same shape the warden
 * controller writes — or the delete path it exercises would be the one the
 * console no longer takes.
 */
function scopeRoleBindings(namespace: string): KubeResource[] {
  const bindings: KubeResource[] = []
  users.forEach((user) => {
    scopeBindings(user)
      .filter((binding) => bindingNamespace(binding) === namespace && binding.role)
      .forEach((binding) =>
        bindings.push({
          apiVersion: 'rbac.authorization.k8s.io/v1',
          kind: 'RoleBinding',
          metadata: {
            name: bindingName(user, text(binding.role), namespace),
            namespace,
            labels: {
              'kubecube.io/rbac': 'true',
              'kubecube.io/tenant': text(
                binding.scopeType === 'tenant'
                  ? binding.scopeName
                  : record(projects.find((item) => resourceName(item) === text(binding.scopeName))?.metadata.labels)['kubecube.io/tenant'],
              ),
              ...(binding.scopeType === 'project' ? { 'kubecube.io/project': text(binding.scopeName) } : {}),
            },
          },
          roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'ClusterRole', name: text(binding.role) },
          subjects: [{ kind: 'User', name: resourceName(user) }],
        }),
      )
  })
  return bindings as KubeResource[]
}

/** bindingName mirrors the platform's derivation so reads and deletes agree. */
function bindingName(user: KubeResource, role: string, namespace: string): string {
  return `${resourceName(user)}-${role}-${namespace}`
}

function spaceView(resource: KubeResource): Subnamespace {
  const labels = record(resource.metadata.labels)
  const name = resourceName(resource)
  return {
    namespace: name,
    cluster: text(record(resource).cluster),
    tenant: text(labels['kubecube.io/namespace-tenant']),
    project: text(labels['kubecube.io/namespace-owner']).replace(/^project-/, ''),
    unmanaged: Boolean(record(resource).unmanaged),
    namespaceBody: resource,
  }
}

function saveSpace(body: ObjectRecord, onboard: boolean, config: MockConfig): KubeResource {
  const cluster = text(body.cluster)
  const space = record(body.space)
  const spaceMetadata = record(space.metadata)
  const name = text(spaceMetadata.name)
  const labels = record(spaceMetadata.labels)
  if (!cluster || !name || !labels['kubecube.io/tenant'] || !labels['kubecube.io/project'])
    fail(config, 400, '空间请求缺少集群、名称、租户或项目')
  const index = namespaces.findIndex((item) => resourceName(item) === name && record(item).cluster === cluster)
  if (onboard && index < 0) fail(config, 404, `空间 ${name} 不存在`, 'NotFound')
  if (!onboard && index >= 0) fail(config, 409, `空间 ${name} 已存在`)
  const existing = index >= 0 ? namespaces[index] : undefined
  const namespace = normalizeResource({
    ...record(existing),
    apiVersion: 'v1',
    kind: 'Namespace',
    cluster,
    unmanaged: false,
    metadata: {
      ...record(existing?.metadata),
      ...spaceMetadata,
      name,
      namespace: '',
      labels: {
        ...record(existing?.metadata.labels),
        ...labels,
        'kubecube.io/namespace-owner': `project-${labels['kubecube.io/project']}`,
        'kubecube.io/namespace-tenant': labels['kubecube.io/tenant'],
        'kubecube.io/namespace-level': 'space',
      },
    },
    status: { ...record(existing?.status), phase: 'Active' },
  })
  if (index >= 0) namespaces[index] = touch(namespace)
  else namespaces.push(namespace)

  const quotaBody = record(body.resourceQuota)
  if (Object.keys(quotaBody).length) {
    const quotaMetadata = record(quotaBody.metadata)
    const quotaName = text(quotaMetadata.name || `${cluster}.${labels['kubecube.io/tenant']}.${labels['kubecube.io/project']}.${name}`)
    const collection = quotaResources()
    const quotaIndex = collection.findIndex(
      (item) => resourceName(item) === quotaName && item.metadata.namespace === name && record(item).cluster === cluster,
    )
    const current = quotaIndex >= 0 ? collection[quotaIndex] : undefined
    const merged = current ? merge(current, quotaBody) : quotaBody
    const quota = normalizeResource({
      ...record(merged),
      cluster,
      metadata: { ...record(record(merged).metadata), name: quotaName, namespace: name },
    })
    if (quotaIndex >= 0) collection[quotaIndex] = touch(quota)
    else collection.push(quota)
  }
  return namespace
}

// releaseSpace is the mock's 取消纳管. It mirrors the handler's order — bindings,
// then the quota, then the labels — because the order is what makes a partial
// failure leave a namespace that is still managed rather than one nobody owns but
// the old project can still reach.
//
// The namespace's contents are left alone: a release changes who may reach it.
function releaseSpace(body: ObjectRecord, config: MockConfig): null {
  const cluster = text(body.cluster)
  const spaceMetadata = record(record(record(body.space).metadata))
  const name = text(spaceMetadata.name)
  if (!cluster || !name) fail(config, 400, '取消纳管请求缺少集群或空间名称')

  const index = namespaces.findIndex((item) => resourceName(item) === name && record(item).cluster === cluster)
  if (index < 0) fail(config, 404, `空间 ${name} 不存在`, 'NotFound')

  const namespace = namespaces[index]!
  const labels = record(namespace.metadata.labels)
  if (!labels['kubecube.io/namespace-owner']) fail(config, 400, `空间 ${name} 未纳管，无法取消纳管`)

  // The bindings warden spread for the project's members go with the release:
  // they are not re-derived once the namespace stops carrying a tenant and a
  // project, so leaving them would keep the old project's reach in place.
  const bindings = (resources.rolebindings ||= [])
  resources.rolebindings = bindings.filter(
    (binding) =>
      !(
        binding.metadata.namespace === name &&
        record(binding.metadata.labels)['kubecube.io/rbac'] === 'true' &&
        resourceName(binding).startsWith('gen-')
      ),
  )

  resources.resourcequotas = quotaResources().filter((quota) => !(quota.metadata.namespace === name && record(quota).cluster === cluster))

  const released: Record<string, string> = { ...(labels as Record<string, string>) }
  for (const key of [
    'kubecube.io/namespace-owner',
    'kubecube.io/namespace-tenant',
    'kubecube.io/namespace-level',
    'kubecube.io/tenant',
    'kubecube.io/project',
  ]) {
    delete released[key]
  }

  // The mock's inventory marks an unowned namespace the same way the backend
  // does: by the absence of an owner, which spaceView reads. The flag is only a
  // fixture convenience and is dropped so the released row takes the unmanaged
  // path the console asks for.
  const releasedNamespace = { ...record(namespace), unmanaged: true, metadata: { ...record(namespace.metadata), labels: released } }
  namespaces[index] = touch(normalizeResource(releasedNamespace))

  return null
}

function parseCsvLine(line: string, delimiter: string): string[] {
  const values: string[] = []
  let value = ''
  let quoted = false
  for (let index = 0; index < line.length; index++) {
    const char = line[index]
    if (char === '"') {
      if (quoted && line[index + 1] === '"') {
        value += '"'
        index++
      } else quoted = !quoted
    } else if (char === delimiter && !quoted) {
      values.push(value.trim())
      value = ''
    } else value += char
  }
  values.push(value.trim())
  return values
}

async function importUserFile(
  body: unknown,
  config: MockConfig,
): Promise<{ successCount: number; failedCount: number; failedMessageList: string[] }> {
  let content = ''
  if (body instanceof globalThis.FormData) {
    const file = body.get('userInfoFile')
    if (file && typeof file !== 'string') content = await file.text()
  } else if (typeof body === 'string') content = body
  if (!content.trim()) fail(config, 400, '请上传包含用户数据的 CSV 文件')
  const lines = content
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter((line) => line.trim())
  const delimiter = (lines[0] || '').includes(';') && !(lines[0] || '').includes(',') ? ';' : ','
  const rows = lines.map((line) => parseCsvLine(line, delimiter))
  const headers = (rows.shift() || []).map((header) => header.trim().toLowerCase())
  const indexOf = (name: string) => headers.indexOf(name.toLowerCase())
  const required = ['name', 'password', 'displayName', 'email', 'phone']
  if (required.some((name) => indexOf(name) < 0)) fail(config, 400, 'CSV 表头须包含 name、password、displayName、email、phone')
  let successCount = 0
  const failedMessageList: string[] = []
  rows.forEach((row, rowIndex) => {
    const name = row[indexOf('name')] || ''
    const password = row[indexOf('password')] || ''
    if (!name || !password) {
      failedMessageList.push(`第 ${rowIndex + 2} 行：账号或密码为空`)
      return
    }
    if (users.some((user) => resourceName(user) === name)) {
      failedMessageList.push(`${name}: 账号已存在`)
      return
    }
    const user = normalizeResource({
      name,
      metadata: { name },
      spec: {
        password,
        displayName: row[indexOf('displayName')] || name,
        email: row[indexOf('email')] || '',
        phone: row[indexOf('phone')] || '',
        loginType: 'normal',
        state: 'normal',
        scopeBindings: [],
      },
    })
    users.push(user)
    successCount++
  })
  return { successCount, failedCount: failedMessageList.length, failedMessageList }
}

/**
 * The permission switches the mock's authorization gate honours.
 *
 * Each flag stands in for a real RBAC profile the Playwright suite cannot
 * install; the gate and the write endpoints read the same predicate so a test
 * can prove both the pre-check and the server refusal.
 */
function mockAccessDenied(verb: string, resource: string, subresource?: string): boolean {
  if (typeof window === 'undefined') return false
  const full = subresource ? `${resource}/${subresource}` : resource
  const denied = (key: string) => window.localStorage.getItem(key) === '1'
  return (
    (verb === 'create' && full === 'resourcegroups/members' && denied('kubecube-mock-deny-member-declare')) ||
    (verb === 'delete' && full === 'resourcegroups/members' && denied('kubecube-mock-deny-member-release')) ||
    (verb === 'create' && full === 'resourcegroups' && denied('kubecube-mock-deny-group-create')) ||
    (verb === 'patch' && full === 'resourcegroups' && denied('kubecube-mock-deny-group-patch')) ||
    (verb === 'delete' && full === 'resourcegroups' && denied('kubecube-mock-deny-group-delete')) ||
    (verb === 'create' && full === 'agentsessions' && denied('kubecube-mock-deny-session-create')) ||
    (verb === 'create' && full === 'agentpermissions' && denied('kubecube-mock-deny-permission-create'))
  )
}

/**
 * Whether the signed-in mock account is a platform administrator.
 *
 * The namespace-grain boundary is "platform administrators only": the member
 * credential cannot impersonate a console user, so the pivot answers for it.
 * The identity override the suite uses for the other profiles is the switch
 * here too.
 */
function mockPlatformAdmin(): boolean {
  if (typeof window === 'undefined') return true
  const role = window.localStorage.getItem('kubecube-mock-role')
  return !role || !['reviewer', 'tenant', 'project', 'user'].includes(role)
}

/** The namespace-grain cluster named by a cluster query, if it is one. */
function grainClusterOf(cluster: string): (typeof clusters)[number] | undefined {
  return clusters.find((entry) => entry.clusterName === cluster && entry.accessScope === 'namespace')
}

/**
 * The namespace-grain workspace a request addresses, if any.
 *
 * A named cluster is authoritative: a normal cluster is never treated as grain
 * even when it shares a namespace name with a grain member. Without a cluster
 * query, only a namespace no normal cluster owns can identify the grain
 * workspace, which keeps every legacy normal request working unchanged.
 */
function grainWorkspaceOf(cluster: string, namespace: string): (typeof clusters)[number] | undefined {
  const direct = grainClusterOf(cluster)
  if (direct) return direct
  if (cluster || !namespace) return undefined
  return clusters.find(
    (entry) =>
      entry.accessScope === 'namespace' &&
      entry.managedNamespace === namespace &&
      !namespaces.some(
        (item) =>
          resourceName(item) === namespace && Boolean(text(record(item).cluster)) && text(record(item).cluster) !== entry.clusterName,
      ),
  )
}

function grainOperator(config: MockConfig, grain: (typeof clusters)[number]): void {
  if (!mockPlatformAdmin()) {
    fail(config, 403, `namespace-grain workspace "${grain.clusterName}" can only be used from the console by a platform administrator`)
  }
}

function grainNamespaceCheck(config: MockConfig, grain: (typeof clusters)[number], namespace: string): void {
  if (namespace && namespace !== grain.managedNamespace) {
    fail(
      config,
      400,
      `cluster "${grain.clusterName}" is namespace-grain and manages only namespace "${grain.managedNamespace}", not "${namespace}"`,
    )
  }
}

/**
 * Refuses one agent API family the namespace-grain workspaces do not offer.
 *
 * The platform refuses the whole authorization/approval family for a grain
 * workspace, naming the limitation rather than answering a bare permission
 * error. The console hides those views for grain, so this is the server half
 * of the same rule.
 */
function rejectGrainUnsupported(config: MockConfig, what: string, cluster: string, namespace = ''): void {
  const grain = grainWorkspaceOf(cluster, namespace)
  if (!grain) return
  grainOperator(config, grain)
  fail(
    config,
    400,
    `namespace-grain workspace "${grain.clusterName}" supports resource groups, declared members and readonly sessions; ${what} is not supported in this workspace`,
  )
}

/** The tools a namespace-grain readonly session may carry, mirroring the backend. */
const grainReadonlyTools = [
  'list_group_resources',
  'list_permissions',
  'describe_group',
  'get_resource',
  'get_events',
  'get_logs',
  'render_member',
  'list_chart_versions',
]

/** One mock sandbox network policy per (namespace, group, cluster). */
const mockSandboxNetworkPolicies = new Map<string, ObjectRecord>()

// ---- Modification requests and standing policies ---------------------------
//
// The console renders only the server-derived verdict: `actions`, `access`,
// `decidable`, `why`, `remainingApprovals` and `willExecute`. The mock derives
// those here the way the backend does, so no page re-derives authority or
// quorum from roles or counters.
//
// The seeded requests belong to the demo tenant digital-retail / project
// online-business and are owned by `admin`, the single mock account. The
// default mock role stands in as that tenant's authority, which is what lets
// the owner-consent and final-approval steps both be exercised from one
// browser session. The `tenant` and `project` role overrides keep authority to
// their own scope, `user` is owner-only, and the data-ai request stays
// read-only to the platform administrator because it belongs to another tenant.

type MockModificationRole = 'platform' | 'tenant' | 'project' | 'user' | 'reviewer'

const MODIFICATION_POLICY_NAMESPACE = 'kubecube-system'
const MODIFICATION_MOCK_TENANT = 'digital-retail'
const MODIFICATION_MOCK_PROJECT = 'online-business'
const MODIFICATION_REQUEST_TOOLS: readonly AgentTool[] = [
  'request_scale_workload',
  'request_set_container_image',
  'request_restart_workload',
  'request_delete_workload',
]
const MODIFICATION_TERMINAL_PHASES = ['Applied', 'Rejected', 'TimedOut', 'Cancelled', 'Failed', 'Unknown']
const MODIFICATION_AUTHORITY_ALIASES = ['live-tenant-admin', 'tenant-ops-admin', 'platform-approver']
const MODIFICATION_POLICY_SCOPE_TEXT: Record<AgentModificationPolicySpec['scope'], string> = {
  tenant: '租户',
  project: '项目',
  platform: '平台',
}

/**
 * The backend's deterministic policy names for the seeded scopes.
 *
 * The real handler derives `map-<scope>-<12 hex of sha256(scope + NUL + key)>`;
 * the mock keeps those names so editing or deleting a seeded policy addresses
 * the same object the fixture seeded. Policies for new scopes get a stable
 * 12-hex suffix in the same shape from {@link mockModificationPolicyName}.
 */
const MODIFICATION_POLICY_NAMES: Record<string, string> = {
  'tenant:digital-retail': 'map-tenant-b1cb3f6c2883',
  'tenant:data-ai': 'map-tenant-faf7df0c5820',
  'project:online-business': 'map-project-7f302126fa2a',
  'project:customer-growth': 'map-project-55d692220b5b',
  'platform:': 'map-platform-d032718b4345',
}

function mockModificationRole(): MockModificationRole {
  if (typeof window === 'undefined') return 'platform'
  const override = window.localStorage.getItem('kubecube-mock-role')
  if (override === 'tenant' || override === 'project' || override === 'user' || override === 'reviewer') return override
  return 'platform'
}

/** The account the mock signs in as; the suite logs in as `admin`. */
function mockModificationUser(): string {
  return 'admin'
}

/** The tenant/project a target namespace belongs to, read from the seeded namespace labels. */
function modificationScopeOf(target: AgentModificationTarget): { tenant: string; project: string } {
  const namespace = namespaces.find((item) => resourceName(item) === target.namespace)
  const labels = record(namespace?.metadata?.labels)
  const owner = text(labels['kubecube.io/namespace-owner'])
  // A space-level namespace records its project in the owner label
  // (`project-<name>`); a project-grain namespace may carry it explicitly.
  const project = text(labels['kubecube.io/namespace-project']) || (owner.startsWith('project-') ? owner.slice('project-'.length) : '')
  return {
    tenant: text(labels['kubecube.io/namespace-tenant']),
    project,
  }
}

/**
 * Whether a mock role holds target-scope governance for a request.
 *
 * Platform administrators govern platform-owned targets and, in the mock, the
 * demo tenant `digital-retail`; tenant administrators govern that tenant;
 * project administrators govern `online-business`; ordinary users and
 * reviewers govern nothing. Reviewers never gain modification authority, which
 * mirrors the backend's rule that a reviewer binding is not an approval role.
 */
function modificationGoverns(role: MockModificationRole, scope: { tenant: string; project: string }): boolean {
  if (role === 'platform') return !scope.tenant || scope.tenant === MODIFICATION_MOCK_TENANT
  if (role === 'tenant') return scope.tenant === MODIFICATION_MOCK_TENANT
  if (role === 'project') return scope.project === MODIFICATION_MOCK_PROJECT
  return false
}

function modificationRelationshipOf(
  request: AgentModificationRequest,
  role = mockModificationRole(),
  caller = mockModificationUser(),
): { scope: { tenant: string; project: string }; isOwner: boolean; isPlatform: boolean; governs: boolean; related: boolean } {
  const scope = modificationScopeOf(request.spec.target)
  const owner = request.status?.owner || ''
  const isOwner = owner !== '' && owner === caller
  const isPlatform = role === 'platform'
  const governs = modificationGoverns(role, scope)
  return { scope, isOwner, isPlatform, governs, related: isOwner || isPlatform || governs }
}

function modificationReadonlyWhy(phase: string, message?: string): string {
  switch (phase) {
    case 'Applied':
      return '申请已执行完毕，仅可只读查看；Kubernetes 接受写入不代表工作负载已完成滚动或就绪。'
    case 'Rejected':
      return '申请已被拒绝，仅可只读查看；不会执行任何 Kubernetes 写入。'
    case 'TimedOut':
      return '申请已超时，仅可只读查看；不会执行任何 Kubernetes 写入。'
    case 'Cancelled':
      return '申请已在执行前被取消，仅可只读查看；不会执行任何 Kubernetes 写入。'
    case 'Failed':
      return '申请执行失败，仅可只读查看；重试需重新提交新申请，平台不会自动重试。'
    case 'Unknown':
      return '执行结果未知，仅可只读查看；平台不会自动重试，请人工核对目标状态。'
    default:
      return message || '当前阶段仅可只读查看。'
  }
}

/**
 * One request as the current mock caller may see and act on it.
 *
 * `visible: false` is the backend's "no relation to this request" answer: the
 * list omits the row and the detail endpoint refuses it. Every visible row
 * still carries a reason when it is read-only, so the console can explain why
 * no action is offered.
 */
function modificationViewOf(
  request: AgentModificationRequest,
  role = mockModificationRole(),
  caller = mockModificationUser(),
): { view: AgentModificationRequestView; visible: boolean } {
  const relation = modificationRelationshipOf(request, role, caller)
  const status = request.status || {}
  const phase = status.phase || 'PendingUser'
  const required = Math.max(1, status.requiredAuthorityApprovers ?? 1)
  const approvals = status.approvals || []
  const terminal = MODIFICATION_TERMINAL_PHASES.includes(phase)
  const defaultApproved = Boolean(status.defaultApproval)
  const remaining = terminal ? 0 : Math.max(0, required - approvals.length)
  const view: AgentModificationRequestView = {
    request,
    access: 'readonly',
    ...(relation.scope.tenant ? { tenant: relation.scope.tenant } : {}),
    ...(relation.scope.tenant && relation.scope.project ? { project: relation.scope.project } : {}),
    decidable: false,
    remainingApprovals: remaining,
    willExecute: false,
    actions: [],
    canCancel: false,
  }
  if (!relation.related) return { view, visible: false }
  if (defaultApproved) {
    // A standing session-policy approval replaces owner consent and the
    // authority ledger: no human action remains, even while the owner's one
    // execution attempt is in flight.
    view.access = 'readonly'
    view.decidable = false
    view.actions = []
    view.canCancel = false
    view.willExecute = false
    view.remainingApprovals = 0
    view.why = terminal
      ? modificationReadonlyWhy(phase, status.message)
      : phase === 'Executing'
        ? '默认审批通过，正以会话所有者身份执行一次绑定写入。'
        : '默认审批通过，跳过所有者同意与管理员审批。'
    return { view, visible: true }
  }
  if (terminal) {
    view.why = modificationReadonlyWhy(phase, status.message)
    return { view, visible: true }
  }
  if (phase === 'Executing') {
    view.why = '最终审批已占用唯一一次执行尝试，当前仅可只读查看；平台不会自动重试。'
    return { view, visible: true }
  }
  if (phase === 'PendingUser') {
    if (relation.isOwner) {
      // The owner's consent counts as the first approval once it is recorded,
      // mirroring the backend's owner-eligibility path. For a quorum of one,
      // that consent would itself execute; prod requests use two.
      view.access = 'decide'
      view.decidable = true
      view.actions = ['consent', 'reject']
      view.canCancel = true
      view.willExecute = remaining <= 1
    } else if (relation.isPlatform && !relation.governs) {
      view.why = `平台管理员对租户 ${relation.scope.tenant || '目标范围'} 的修改申请仅可只读查看；需由会话所有者同意后，再由目标范围管理员审批。`
    } else {
      view.why = '等待会话所有者同意；所有者同意后由目标范围管理员审批。'
    }
  } else if (phase === 'PendingAuthority') {
    if (relation.governs) {
      view.access = 'decide'
      view.decidable = true
      view.actions = ['approve', 'reject']
      view.canCancel = true
      view.willExecute = remaining <= 1
    } else if (relation.isOwner) {
      // An owner keeps the withdrawal action while an authority decides.
      view.why = '等待目标范围管理员完成审批；作为会话所有者仍可取消申请。'
      view.canCancel = true
    } else if (relation.isPlatform) {
      view.why = `平台管理员对租户 ${relation.scope.tenant || '目标范围'} 的修改申请仅可只读查看；需由会话所有者或目标范围管理员决定。`
    } else {
      view.why = '当前身份不是该申请的所有者或目标范围管理员，仅可只读查看。'
    }
  } else {
    view.why = `申请当前处于 ${phase} 阶段，仅可只读查看。`
  }
  if (view.canCancel && !view.actions?.includes('cancel')) {
    view.actions = [...(view.actions || []), 'cancel']
  }
  return { view, visible: true }
}

/**
 * Complete the single bound member write as the final approver.
 *
 * The mock's write always succeeds, so the request goes straight to Applied
 * with an execution record and the full approval ledger; it never retries and
 * never claims rollout completion.
 */
function completeModificationExecution(
  request: AgentModificationRequest,
  executor: string,
  approvals: AgentApprovalRecord[],
  now: string,
): void {
  const previous = request.status || {}
  const message = `成员写入已由 ${executor} 执行并被 Kubernetes 接受；不代表工作负载已完成滚动或就绪。`
  request.status = {
    ...previous,
    phase: 'Applied',
    approvals,
    execution: {
      attemptUID: crypto.randomUUID(),
      executor,
      startedAt: now,
      finishedAt: now,
      outcome: 'Applied',
      memberRequestUID: crypto.randomUUID(),
      message,
    },
    message: `最终审批已通过，${executor} 的成员写入已被 Kubernetes 接受；平台不会自动重试。`,
  }
}

function modificationPolicyKey(spec: AgentModificationPolicySpec): string {
  if (spec.scope === 'tenant') return text(spec.tenant)
  if (spec.scope === 'project') return text(spec.project)
  return ''
}

function modificationPolicyIdentity(spec: AgentModificationPolicySpec): string {
  return `${spec.scope}:${modificationPolicyKey(spec)}`
}

/** A stable `map-<scope>-<12 hex>` name; seeded scopes keep the backend's exact names. */
function mockModificationPolicyName(scope: string, key: string): string {
  const known = MODIFICATION_POLICY_NAMES[`${scope}:${key}`]
  if (known) return known
  let first = 0x811c9dc5
  let second = 0x9e3779b9
  for (const char of `${scope}\u0000${key}`) {
    const code = char.charCodeAt(0)
    first = Math.imul(first ^ code, 0x01000193) >>> 0
    second = Math.imul(second + code, 0x85ebca6b) >>> 0
  }
  const suffix = `${first.toString(16).padStart(8, '0')}${second.toString(16).padStart(8, '0')}`.slice(0, 12)
  return `map-${scope}-${suffix}`
}

/**
 * Whether a mock role may manage one administrator guardrail.
 *
 * Platform scope is platform-administrator only. Tenant and project policies
 * belong to the corresponding administrator roles; the platform administrator
 * sees all of them in the mock so the seeded table can be demonstrated, which
 * is a deliberate mock simplification (the live API binds tenant/project
 * management to the user's actual RBAC bindings). Session policies are not in
 * this list; they are embedded on AgentSession and managed by their owner.
 */
function modificationPolicyCanManage(
  policy: AgentModificationPolicy,
  role = mockModificationRole(),
  _caller = mockModificationUser(),
): boolean {
  if (role === 'platform') return true
  if (role === 'tenant') return policy.spec.scope === 'tenant'
  if (role === 'project') return policy.spec.scope === 'project'
  return false
}

/** Parse `1m`, `10m`, `1h30m`, `500ms`; null when the text is not a duration. */
function modificationTimeoutMs(value: string): number | null {
  if (!/^(\d+(\.\d+)?(ms|s|m|h))+$/.test(value)) return null
  let total = 0
  for (const match of value.matchAll(/(\d+(?:\.\d+)?)(ms|s|m|h)/g)) {
    const amount = Number(match[1])
    const unit = match[2]
    total += amount * (unit === 'h' ? 3_600_000 : unit === 'm' ? 60_000 : unit === 's' ? 1_000 : 1)
  }
  return total
}

const MODIFICATION_DEFAULT_APPROVAL_KINDS = ['Deployment', 'StatefulSet', 'DaemonSet']
const SESSION_APPROVAL_FIELDS = ['defaultAction', 'decisionTimeout', 'allowedTools', 'defaultApprovedMembers']

/**
 * Validate and normalize one administrator guardrail spec.
 *
 * The rules mirror `modification.ValidatePolicy`: only tenant, project and
 * platform scopes remain; session policies are embedded on AgentSession. Each
 * scope names only its own identity, default action is Manual or Reject,
 * timeout is one minute to 24 hours, and allowed tools are request-only and
 * unique. A bad field is a 400, never silently dropped.
 */
function validateModificationPolicySpec(input: unknown): { spec: AgentModificationPolicySpec } | { error: string } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { error: '修改策略请求须包含 spec 对象。' }
  const raw = record(input)
  const scope = text(raw.scope)
  if (scope === 'session') {
    return {
      error:
        '会话默认审批策略保存在 AgentSession 的 spec.modificationApproval 上，不再是独立策略；请通过会话的 modification-approval 接口或会话创建配置。',
    }
  }
  if (!['tenant', 'project', 'platform'].includes(scope)) {
    return { error: `策略范围必须是 tenant、project 或 platform（收到 ${scope || '空'}）。` }
  }
  for (const field of ['owner', 'sessionRef', 'defaultApprovedMembers']) {
    if (raw[field] !== undefined && raw[field] !== null) {
      return { error: `范围 ${scope} 的管理员保护策略不能填写 ${field}；会话策略保存在 AgentSession 上。` }
    }
  }
  const typedScope = scope as AgentModificationPolicySpec['scope']
  const spec: AgentModificationPolicySpec = { scope: typedScope }
  const tenant = text(raw.tenant)
  const project = text(raw.project)
  if (typedScope === 'tenant') {
    if (!tenant) return { error: '租户策略必须填写 tenant。' }
    if (project) return { error: '租户策略不能填写 project。' }
    spec.tenant = tenant
  } else if (typedScope === 'project') {
    if (!project) return { error: '项目策略必须填写 project。' }
    if (tenant) return { error: '项目策略不能填写 tenant。' }
    spec.project = project
  } else if (tenant || project) {
    return { error: '平台策略不能填写 tenant 或 project。' }
  }
  const action = text(raw.defaultAction)
  if (action && action !== 'Manual' && action !== 'Reject') {
    return { error: `默认处理必须是 Manual 或 Reject（收到 ${action}）。` }
  }
  if (action) spec.defaultAction = action as AgentModificationPolicyDefaultAction
  if (raw.decisionTimeout !== undefined && raw.decisionTimeout !== null && raw.decisionTimeout !== '') {
    const timeout = text(raw.decisionTimeout).trim()
    const duration = modificationTimeoutMs(timeout)
    if (duration === null) return { error: `决策时限格式无效：${timeout}（例如 10m、1h）。` }
    if (duration < 60_000 || duration > 24 * 3_600_000) return { error: '决策时限必须在 1 分钟到 24 小时之间。' }
    spec.decisionTimeout = timeout
  }
  if (raw.allowedTools !== undefined && raw.allowedTools !== null) {
    if (!Array.isArray(raw.allowedTools)) return { error: 'allowedTools 必须是修改工具数组。' }
    const tools: AgentTool[] = []
    for (const entry of raw.allowedTools) {
      const tool = text(entry)
      if (!MODIFICATION_REQUEST_TOOLS.includes(tool as AgentTool)) {
        return { error: `allowedTools 包含非修改工具：${tool || '空'}。` }
      }
      if (tools.includes(tool as AgentTool)) return { error: `allowedTools 重复列出工具 ${tool}。` }
      tools.push(tool as AgentTool)
    }
    if (tools.length) spec.allowedTools = tools
  }
  return { spec }
}

/**
 * Parse an embedded AgentSession policy.
 *
 * `undefined`/`null` and an empty/default-only policy normalize to absent; an
 * explicit `{ defaultAction: 'Reject' }` is meaningful. Session policy fields
 * (`scope`, `owner`, `sessionRef`) are refused instead of silently ignored so an
 * old client cannot turn a legacy request into an accidental clear. A new
 * member's empty UID is resolved later by
 * {@link resolveSessionModificationApproval}.
 */
function parseSessionModificationApproval(
  input: unknown,
): { approval: AgentSessionModificationApproval | undefined } | { error: string; status?: number } {
  if (input === undefined || input === null) return { approval: undefined }
  if (typeof input !== 'object' || Array.isArray(input)) return { error: '会话审批策略必须是对象。' }
  const raw = record(input)
  for (const key of Object.keys(raw)) {
    if (!SESSION_APPROVAL_FIELDS.includes(key)) {
      return { error: `会话审批策略不支持字段 ${key}；策略保存在会话的 spec.modificationApproval 上。` }
    }
  }
  const approval: AgentSessionModificationApproval = {}
  const action = text(raw.defaultAction)
  if (action && action !== 'Manual' && action !== 'Reject') {
    return { error: `默认处理必须是 Manual 或 Reject（收到 ${action}）。` }
  }
  if (action) approval.defaultAction = action as AgentModificationPolicyDefaultAction
  if (raw.decisionTimeout !== undefined && raw.decisionTimeout !== null && raw.decisionTimeout !== '') {
    const timeout = text(raw.decisionTimeout).trim()
    const duration = modificationTimeoutMs(timeout)
    if (duration === null) return { error: `决策时限格式无效：${timeout}（例如 10m、1h）。` }
    if (duration < 60_000 || duration > 24 * 3_600_000) return { error: '决策时限必须在 1 分钟到 24 小时之间。' }
    approval.decisionTimeout = timeout
  }
  if (raw.allowedTools !== undefined && raw.allowedTools !== null) {
    if (!Array.isArray(raw.allowedTools)) return { error: 'allowedTools 必须是修改工具数组。' }
    const tools: AgentTool[] = []
    for (const entry of raw.allowedTools) {
      const tool = text(entry)
      if (!MODIFICATION_REQUEST_TOOLS.includes(tool as AgentTool)) {
        return { error: `allowedTools 包含非修改工具：${tool || '空'}。` }
      }
      if (tools.includes(tool as AgentTool)) return { error: `allowedTools 重复列出工具 ${tool}。` }
      tools.push(tool as AgentTool)
    }
    if (tools.length) approval.allowedTools = tools
  }
  if (raw.defaultApprovedMembers !== undefined && raw.defaultApprovedMembers !== null) {
    if (!Array.isArray(raw.defaultApprovedMembers)) return { error: 'defaultApprovedMembers 必须是默认审批组员数组。' }
    if (raw.defaultApprovedMembers.length > 0) {
      if (approval.defaultAction === 'Reject') {
        return { error: '默认处理为立即拒绝的会话审批策略不能配置默认审批组员。' }
      }
      if (raw.defaultApprovedMembers.length > 32) return { error: '会话审批策略最多配置 32 个默认审批组员。' }
      const members: AgentModificationDefaultApprovedMember[] = []
      const seenMembers = new Set<string>()
      for (const rawMember of raw.defaultApprovedMembers) {
        if (!rawMember || typeof rawMember !== 'object' || Array.isArray(rawMember)) {
          return { error: '默认审批组员必须是对象。' }
        }
        const entry = record(rawMember)
        const cluster = text(entry.cluster)
        const namespace = text(entry.namespace)
        const kind = text(entry.kind)
        const name = text(entry.name)
        const uid = text(entry.uid)
        if (!cluster || !namespace || !kind || !name) {
          return { error: '默认审批组员必须填写 cluster、namespace、kind 与 name。' }
        }
        if (!MODIFICATION_DEFAULT_APPROVAL_KINDS.includes(kind)) {
          return { error: `默认审批组员类型 ${kind} 不受支持；仅支持 Deployment、StatefulSet 与 DaemonSet。` }
        }
        if (entry.tools !== undefined && !Array.isArray(entry.tools)) {
          return { error: `默认审批组员 ${kind}/${name} 的 tools 必须是修改工具数组。` }
        }
        const tools: AgentTool[] = []
        for (const rawTool of Array.isArray(entry.tools) ? entry.tools : []) {
          const tool = text(rawTool)
          if (!MODIFICATION_REQUEST_TOOLS.includes(tool as AgentTool)) {
            return { error: `默认审批组员 ${kind}/${name} 包含非修改工具：${tool || '空'}。` }
          }
          if (tools.includes(tool as AgentTool)) {
            return { error: `默认审批组员 ${kind}/${name} 重复列出工具 ${tool}。` }
          }
          if (kind === 'DaemonSet' && tool === 'request_scale_workload') {
            return { error: `默认审批组员 DaemonSet/${name} 不支持工具 request_scale_workload。` }
          }
          if (approval.allowedTools?.length && !approval.allowedTools.includes(tool as AgentTool)) {
            return { error: `默认审批组员 ${kind}/${name} 的工具 ${tool} 不在允许的修改工具内。` }
          }
          tools.push(tool as AgentTool)
        }
        if (tools.length === 0) return { error: `默认审批组员 ${kind}/${name} 至少需要配置一个修改工具。` }
        const key = `${cluster}\u0000${namespace}\u0000${kind}\u0000${name}\u0000${uid}`
        if (seenMembers.has(key)) return { error: `默认审批组员 ${kind}/${name} 重复列出。` }
        seenMembers.add(key)
        members.push({ cluster, namespace, kind, name, uid, tools })
      }
      approval.defaultApprovedMembers = members
    }
  }
  return { approval: sessionModificationApprovalIsEmpty(approval) ? undefined : approval }
}

/**
 * The derived members of one group, found by walking the owner chain from its
 * live declared members.
 *
 * Environment resources are described by the fixture table because the anchor
 * is a structural node beside them; ordinary fixtures carry real
 * ownerReferences, so declaring any top-level Kubernetes or custom resource
 * reaches its children through the same graph the backend walks.
 */
function derivedMembersOfGroup(group: ResourceGroup) {
  const table = agentDerivedMembers[`${group.spec.cluster}/${group.metadata.name}`] ?? agentDerivedMembers[group.metadata.name] ?? []
  const reached = new Set((group.members || []).map((member) => `${member.kind}/${member.name}`))
  const included = new Set<number>()
  let changed = true
  while (changed) {
    changed = false
    table.forEach((member, index) => {
      if (included.has(index) || !reached.has(member.derivedFrom)) return
      included.add(index)
      reached.add(`${member.kind}/${member.name}`)
      changed = true
    })
  }
  const out: Array<{ apiVersion: string; kind: string; name: string; derivedFrom: string; environmentName?: string }> = table.filter(
    (_, index) => included.has(index),
  )

  const namespace = group.metadata.namespace || ''
  const objects = Object.values(resources)
    .flat()
    .filter((item) => item.metadata?.namespace === namespace && item.apiVersion && item.kind && resourceName(item))
  const found = new Set(out.map((member) => `${member.kind}/${member.name}`))
  // Environment resources are carried by the fixture table above; the live
  // owner graph starts from the ordinary resources a person declared directly.
  const dynamicReached = new Set(
    (group.members || []).filter((member) => member.kind !== 'AgentEnvironment').map((member) => `${member.kind}/${member.name}`),
  )
  let walking = true
  while (walking) {
    walking = false
    for (const item of objects) {
      const key = `${item.kind}/${resourceName(item)}`
      if (dynamicReached.has(key) || found.has(key)) continue
      const owners = record(item.metadata).ownerReferences
      if (!Array.isArray(owners)) continue
      for (const rawOwner of owners) {
        const owner = record(rawOwner)
        const ownerKind = text(owner.kind)
        const ownerName = text(owner.name)
        const ownerKey = `${ownerKind}/${ownerName}`
        if (!dynamicReached.has(ownerKey)) continue
        const ownerObject = objects.find((candidate) => candidate.kind === ownerKind && resourceName(candidate) === ownerName)
        const ownerUID = text(owner.uid)
        const objectUID = text(ownerObject?.metadata?.uid)
        if (ownerUID && objectUID && ownerUID !== objectUID) continue
        dynamicReached.add(key)
        found.add(key)
        out.push({
          apiVersion: item.apiVersion || '',
          kind: item.kind || '',
          name: resourceName(item),
          derivedFrom: ownerKey,
        })
        walking = true
        break
      }
    }
  }
  return out
}

/**
 * Resolve a session's embedded policy against the group's live members.
 *
 * A group member is an environment anchor (declared) and every object reached
 * through its ownerReference closure (derived). Workloads a session may
 * default-approve are therefore usually derived; a legacy declared apps/v1
 * workload stays accepted for compatibility, but an anchor or a ConfigMap is
 * not a modification target.
 */
function resolveSessionModificationApproval(
  approval: AgentSessionModificationApproval,
  group: ResourceGroup,
): { approval: AgentSessionModificationApproval } | { error: string; status?: number } {
  if (!approval.defaultApprovedMembers?.length) return { approval: clone(approval) }
  const declared = (group.members || []).map((item) => ({ ...item, class: 'declared' as const }))
  const derived = derivedMembersOfGroup(group).map((item) => ({ ...item, class: 'derived' as const }))
  const live = [...declared, ...derived]
  const groupCluster = text(group.spec.cluster)
  const groupNamespace = text(group.metadata.namespace)
  const members: AgentModificationDefaultApprovedMember[] = []
  for (const member of approval.defaultApprovedMembers) {
    const label = `${member.kind}/${member.name}`
    if (member.cluster !== groupCluster || member.namespace !== groupNamespace) {
      return { error: `默认审批组员 ${label} 的集群或命名空间与资源组不一致。`, status: 400 }
    }
    const found = live.find((item) => item.kind === member.kind && item.name === member.name)
    if (!found || found.apiVersion !== 'apps/v1') {
      return { error: `默认审批组员 ${label} 不是会话所属资源组的工作负载成员。`, status: 400 }
    }
    const resolvedUid = text(record(found).uid) || `${member.kind.toLowerCase()}-${member.name}`
    if (member.uid && member.uid !== resolvedUid) {
      return { error: `默认审批组员 ${label} 的 UID 与组成员不一致（可能已被重建）；请重新选择成员。`, status: 409 }
    }
    members.push({ ...member, uid: resolvedUid, tools: [...member.tools] })
  }
  const resolved: AgentSessionModificationApproval = { ...clone(approval), defaultApprovedMembers: members }
  // Re-validate after resolving UIDs, so two empty-UID entries naming the same
  // declared member collapse into the duplicate refusal.
  const revalidated = parseSessionModificationApproval(resolved)
  if ('error' in revalidated) return revalidated
  if (!revalidated.approval) return { approval: resolved }
  return { approval: revalidated.approval }
}

function prepareSessionModificationApproval(
  input: unknown,
  group: ResourceGroup,
): { approval: AgentSessionModificationApproval | undefined } | { error: string; status?: number } {
  const parsed = parseSessionModificationApproval(input)
  if ('error' in parsed) return parsed
  if (!parsed.approval) return { approval: undefined }
  return resolveSessionModificationApproval(parsed.approval, group)
}

/** The resource group a session belongs to, matched by name, namespace and UID/cluster. */
function findSessionGroup(session: AgentSession): ResourceGroup | undefined {
  const ref = session.spec.groupRef
  if (!ref) return undefined
  return resourceGroups.find(
    (group) =>
      group.metadata.name === ref.name &&
      (group.metadata.namespace || '') === (ref.namespace || '') &&
      (group.metadata.uid === ref.uid || group.status?.groupUID === ref.uid || text(group.spec.cluster) === ref.cluster),
  )
}

const MOCK_SESSION_OPERATION_LABELS: Record<string, string> = {
  get: '查看',
  list: '列出',
  events: '查看事件',
  logs: '查看日志',
  yaml: '查看 YAML',
  apply: '修改',
  delete: '删除',
  exec: 'Exec',
  scale: '扩缩容',
  restart: '重启',
  set_image: '修改镜像',
  render: '渲染',
  validate: '校验',
  chart_versions: '查看 Chart 版本',
  install: '安装',
  upgrade: '升级',
  rollback: '回滚',
  uninstall: '卸载',
  reset: '重置环境',
  mount_middleware: '挂载中间件',
  file_read: '读取文件',
  file_write: '修改文件',
  shell: '执行 Shell',
  browser: '使用浏览器',
}

const MOCK_SESSION_ACTION_LABELS: Record<string, string> = {
  Auto: '免审批',
  Manual: '人工审批',
  ChangeRequest: '变更单审批',
  Deny: '禁止',
}

const MOCK_ENVIRONMENT_CAPABILITY_LABELS: Record<string, string> = {
  status: '查看状态',
  access: '查看访问地址',
  file_read: '读取文件',
  file_write: '修改文件',
  shell: '执行 Shell',
  process: '管理进程',
  browser: '使用浏览器',
  middleware_status: '查看中间件状态',
  middleware_query: '查询中间件数据',
  middleware_mount: '挂载中间件',
  reset: '重置环境',
  delete: '删除环境',
  expose_port: '暴露外部访问端口',
}

function mockPreviewOutcome(action: string): string {
  if (action === 'Auto') return 'Allowed'
  if (action === 'Manual') return 'ApprovalRequired'
  if (action === 'ChangeRequest') return 'ChangeRequired'
  return 'Denied'
}

/**
 * A deterministic stand-in for the server's effective-permission preview.
 *
 * The real preview is generated by the authorization pipeline; the mock only
 * mirrors the documented grouping so the wizard's fourth step and the session
 * detail's effective-permissions viewer can be exercised locally.
 */
function unifiedSessionPreviewOf(rawSpec: unknown): ObjectRecord {
  const spec = record(rawSpec)
  if (spec.agentEnvGateway) {
    return {
      resources: [],
      scope: clone(spec.scope),
      ttl: spec.ttl,
      tools: clone(spec.tools),
      agentEnvGateway: clone(spec.agentEnvGateway),
    }
  }
  const approval = record(spec.approval)
  const defaultAction = text(approval.defaultAction) || 'Manual'
  const items: ObjectRecord[] = []
  const kindRules = Array.isArray(approval.kindRules) ? approval.kindRules.map(record) : []
  for (const rule of kindRules) {
    const kind = text(rule.kind) || '资源'
    const action = text(rule.action) || defaultAction
    const operations = Array.isArray(rule.operations) && rule.operations.length ? rule.operations.map(text) : ['全部写入操作']
    for (const operation of operations) {
      items.push({
        label: `${kind} · ${MOCK_SESSION_OPERATION_LABELS[operation] || operation}`,
        outcome: mockPreviewOutcome(action),
        reason: `${kind} 规则：${MOCK_SESSION_ACTION_LABELS[action] || action}`,
        factors: [
          { label: '资源类型审批', value: MOCK_SESSION_ACTION_LABELS[action] || action },
          { label: '最终结果', value: MOCK_SESSION_ACTION_LABELS[action] || action },
        ],
      })
    }
  }
  for (const rule of Array.isArray(approval.resourceRules) ? approval.resourceRules.map(record) : []) {
    const uid = text(rule.uid)
    const name = text(rule.name) || text(rule.kind) || uid || '具体资源'
    const action = text(rule.action) || defaultAction
    const operations = Array.isArray(rule.operations) && rule.operations.length ? rule.operations.map(text) : ['全部写入操作']
    for (const operation of operations) {
      items.push({
        label: `${name} · ${MOCK_SESSION_OPERATION_LABELS[operation] || operation}`,
        outcome: mockPreviewOutcome(action),
        reason: `具体资源审批规则优先：${MOCK_SESSION_ACTION_LABELS[action] || action}`,
        factors: [
          { label: '具体资源审批', value: MOCK_SESSION_ACTION_LABELS[action] || action },
          { label: '最终结果', value: MOCK_SESSION_ACTION_LABELS[action] || action },
        ],
      })
    }
  }
  if (!kindRules.length && !(Array.isArray(approval.resourceRules) && approval.resourceRules.length)) {
    items.push({
      label: '写操作',
      outcome: mockPreviewOutcome(defaultAction),
      reason: `会话默认规则：${MOCK_SESSION_ACTION_LABELS[defaultAction] || defaultAction}`,
    })
  }
  const selection = record(spec.selection)
  const selectionMode = text(selection.mode) || 'All'
  if (selectionMode === 'Explicit') {
    const resources = Array.isArray(selection.resources) ? selection.resources.map(record) : []
    if (!resources.length) {
      items.push({ label: '指定资源范围为空，无法访问资源', outcome: 'Denied', reason: '空指定资源不会回退为全部资源' })
    }
    for (const resource of resources) {
      const kind = text(resource.kind) || '资源'
      const name = text(resource.name) || '未命名'
      items.push({
        label: `${kind}/${name}`,
        outcome: 'Allowed',
        reason: '仅允许访问所选资源；作用域内其他资源不可见',
      })
    }
  } else if (selectionMode === 'All') {
    items.push({
      label: '继承作用域内允许的资源',
      outcome: 'Allowed',
      reason: '资源访问范围随作用域、资源组与上级授权确定',
    })
  }
  const capabilities = Array.isArray(spec.capabilities) ? spec.capabilities.map(text) : []
  const environmentCapabilities = Array.isArray(spec.environmentCapabilities) ? spec.environmentCapabilities.map(text) : []
  for (const capability of environmentCapabilities) {
    items.push({
      label: `环境能力 · ${MOCK_ENVIRONMENT_CAPABILITY_LABELS[capability] || capability}`,
      outcome: 'Allowed',
      reason: '按环境能力授权，同时受资源组环境上限约束',
    })
  }
  if (capabilities.includes('kubernetes') || capabilities.includes('sandbox')) {
    items.push({ label: '访问 Secret 内容', outcome: 'Denied', reason: '系统敏感资源保护' })
  }
  if (capabilities.includes('environment')) {
    items.push({ label: '单独修改环境下级资源', outcome: 'Denied', reason: '环境作为整体资源管理' })
  }
  if (capabilities.includes('helm')) {
    items.push({ label: 'Helm Release 修改', outcome: 'ChangeRequired', reason: 'Helm 写操作统一经过变更单' })
  }
  if (selectionMode === 'Explicit' && selection.resources === undefined) {
    items.push({ label: '指定资源范围为空，无法访问资源', outcome: 'Denied', reason: '空指定资源不会回退为全部资源' })
  }
  const previewScope = record(record(spec.scope))
  return {
    resources: items.map((item, index) => ({
      apiVersion: 'mock.kubecube.io/v1',
      kind: '资源',
      name: text(item.label) || `预览项 ${index + 1}`,
      uid: `mock-preview-${index + 1}`,
      operations: [
        {
          operation: '',
          outcome: text(item.outcome),
          allowed: text(item.outcome) === 'Allowed',
          ...(text(item.reason) ? { reason: text(item.reason) } : {}),
        },
      ],
    })),
    session: text(spec.ttl) ? { ttl: text(spec.ttl) } : {},
    scope: {
      kind: text(previewScope.kind) || 'ResourceGroup',
      ref: { name: text(record(previewScope.ref).name) },
    },
    tools: Array.isArray(spec.tools) ? spec.tools.map(text) : [],
  }
}

function findUnifiedSession(namespace: string, name: string, cluster?: string): AgentSessionUnified | undefined {
  return agentUnifiedSessions.find(
    (session) =>
      session.metadata.namespace === namespace &&
      session.metadata.name === name &&
      (!cluster ||
        session.spec.scope?.kind === 'Tenant' ||
        session.spec.scope?.kind === 'Project' ||
        !session.spec.scope?.ref.cluster ||
        session.spec.scope.ref.cluster === cluster),
  )
}

const SESSION_APPROVAL_ACTIONS = ['Auto', 'Manual', 'ChangeRequest', 'Deny', 'Change', 'Forbidden']
const SESSION_CAPABILITIES = ['kubernetes', 'environment', 'helm', 'sandbox', 'database', 'network', 'pipeline']

/**
 * Mirrors the checks the session API applies before admission, so the mock
 * refuses the same malformed payloads the real API would.
 */
function validateUnifiedSessionSpec(raw: unknown): string | null {
  const spec = record(raw)
  const scope = record(spec.scope)
  if (!scope || Object.keys(scope).length === 0) return '会话必须指定 scope'
  const ref = record(scope.ref)
  if (!text(ref.name) || !text(ref.uid)) return '会话作用域需要引用对象的名称与 UID'
  const selection = record(spec.selection)
  const mode = text(selection.mode)
  if (mode && !['All', 'Explicit', 'Dynamic', 'Inherit'].includes(mode)) return '选择范围模式必须是 All、Explicit 或 Dynamic'
  if (mode === 'Explicit') {
    const resources = Array.isArray(selection.resources) ? selection.resources.map(record) : []
    if (!resources.length) return '显式资源范围至少需要一个对象'
    const seen = new Set<string>()
    for (const resource of resources) {
      if (!text(resource.uid) || !text(resource.kind) || !text(resource.name)) {
        return '显式选择的每个资源都需要 UID、类型与名称'
      }
      if (seen.has(text(resource.uid))) return `显式资源范围重复列出 UID ${text(resource.uid)}`
      seen.add(text(resource.uid))
    }
  }
  if (mode === 'Dynamic') {
    const kinds = Array.isArray(selection.kinds) ? selection.kinds : []
    const matchLabels = record(selection.matchLabels)
    if (!kinds.length && Object.keys(matchLabels).length === 0) return '动态范围至少需要一个类型或标签条件'
  }
  const capabilities = Array.isArray(spec.capabilities) ? spec.capabilities.map(text) : []
  const seenCapabilities = new Set<string>()
  for (const capability of capabilities) {
    if (!SESSION_CAPABILITIES.includes(capability)) return `能力 ${capability} 不受支持`
    if (seenCapabilities.has(capability)) return `能力 ${capability} 重复列出`
    seenCapabilities.add(capability)
  }
  const approval = record(spec.approval)
  const defaultAction = text(approval.defaultAction)
  if (defaultAction && !SESSION_APPROVAL_ACTIONS.includes(defaultAction)) return `默认审批动作 ${defaultAction} 不合法`
  const validateRules = (entries: unknown, resource: boolean): string | null => {
    for (const entry of Array.isArray(entries) ? entries.map(record) : []) {
      if (resource && !text(entry.uid)) return '具体资源审批规则需要 UID'
      if (!resource && !text(entry.kind)) return '资源类型审批规则缺少 kind'
      const action = text(entry.action)
      if (!SESSION_APPROVAL_ACTIONS.includes(action)) return `审批动作 ${action} 不合法`
      const operations = Array.isArray(entry.operations) ? entry.operations.map(text) : []
      const seenOperations = new Set<string>()
      for (const operation of operations) {
        if (!operation) return '审批规则不能列出空操作'
        if (seenOperations.has(operation)) return `审批规则重复列出操作 ${operation}`
        seenOperations.add(operation)
      }
    }
    return null
  }
  return validateRules(approval.kindRules, false) || validateRules(approval.resourceRules, true)
}

function validateChangeApprovalPolicySpec(rawSpec: unknown): AgentChangeApprovalPolicy['spec'] | null {
  const spec = record(rawSpec)
  const required = record(spec.requiredApprovers)
  const values: Record<string, number> = {}
  for (const environment of ['dev', 'staging', 'prod']) {
    if (!(environment in required)) continue
    const value = required[environment]
    const count = Number(value)
    if (!Number.isInteger(count) || count < 0 || count > 5) return null
    values[environment] = count
  }
  return { requiredApprovers: values }
}

export const mockAdapter: AxiosAdapter = async (config) => {
  await wait()
  const url = `${config.baseURL || ''}${config.url || ''}`
  const path = (url.split('?')[0] || url).replace(/\/+$/, '') || '/'
  const method = (config.method || 'get').toUpperCase()
  const params = (config.params || {}) as ObjectRecord
  const body = parseBody(config.data)
  const data = record(body)

  if (
    typeof window !== 'undefined' &&
    window.localStorage.getItem('kubecube-mock-401') === '1' &&
    !path.includes('/login') &&
    !path.includes('/oauth/')
  )
    fail(config, 401, '会话已过期', 'Unauthorized')

  if (method === 'POST' && path === '/api/v1/cube/alerts/test') {
    const { channel, number } = record(data.target)
    return response(config, {
      requestId: data.requestId,
      phase: data.phase,
      channel,
      number,
      status: 'simulated',
      time: new Date().toISOString(),
    })
  }
  if (path === '/api/v1/cube/login')
    return response(config, { metadata: { name: text(data.name) || 'admin' }, spec: { displayName: '平台管理员' } })
  if (path === '/api/v1/cube/oauth/redirect') {
    if (typeof window !== 'undefined' && window.localStorage.getItem('kubecube-mock-oauth') === 'fail')
      fail(config, 500, '单点登录票据无效', 'Unauthorized')
    return response(config, { metadata: { name: 'admin' }, spec: { displayName: '平台管理员' } })
  }
  if (path === '/api/v1/cube/authorization/identities') {
    if (typeof window !== 'undefined' && window.localStorage.getItem('kubecube-mock-identity') === 'fail')
      fail(config, 500, '身份初始化暂时失败', 'InternalError')
    const override = typeof window === 'undefined' ? '' : window.localStorage.getItem('kubecube-mock-role')
    if (override === 'reviewer') return response(config, { platformAdmin: false, tenantAdmin: false, projectAdmin: false, reviewer: true })
    if (override === 'tenant') return response(config, { platformAdmin: false, tenantAdmin: true, projectAdmin: false })
    if (override === 'project') return response(config, { platformAdmin: false, tenantAdmin: false, projectAdmin: true })
    if (override === 'user') return response(config, { platformAdmin: false, tenantAdmin: false, projectAdmin: false })
    return response(config, { platformAdmin: true, tenantAdmin: true, projectAdmin: true })
  }
  if (path === '/api/v1/cube/authorization/tenants')
    return response(
      config,
      typeof window !== 'undefined' && window.localStorage.getItem('kubecube-mock-no-workspace') === '1'
        ? { items: [], total: 0 }
        : { items: tenants, total: tenants.length },
    )
  if (path === '/api/v1/cube/authorization/projects')
    return response(config, {
      items: projects.filter((project) => !params.tenant || record(project.metadata.labels)['kubecube.io/tenant'] === params.tenant),
      total: projects.length,
    })
  if (path === '/api/v1/cube/authorization/resources') {
    const infos = Array.isArray(data.infos) ? data.infos : []
    const requested = infos.map((info) => text(record(info).resource)).filter(Boolean)
    // Answer the gate for what was asked. The scope panel sends a fixed list;
    // the member dialog asks for the one authorization item the API will check.
    // The localStorage switch lets the Playwright suite exercise the refusal
    // without a real RBAC profile.
    const deniedMemberDeclare = typeof window !== 'undefined' && window.localStorage.getItem('kubecube-mock-deny-member-declare') === '1'
    const names = requested.length ? requested : Object.keys(resources)
    // A grain member's RBAC cannot be read for a console user; the pivot-side
    // platform-administrator boundary answers every item instead.
    if (grainClusterOf(text(data.cluster))) {
      const allowed = mockPlatformAdmin()
      return response(config, Object.fromEntries(names.map((name) => [name, allowed])))
    }
    return response(config, Object.fromEntries(names.map((name) => [name, !(deniedMemberDeclare && name === 'resourcegroups/members')])))
  }
  if (path === '/api/v1/cube/authorization/access') {
    if (grainClusterOf(text(data.cluster))) return response(config, mockPlatformAdmin())
    const verb = text(data.verb)
    const resource = text(data.resource)
    const subresource = text(data.subresource) || undefined
    return response(config, !mockAccessDenied(verb, resource, subresource))
  }

  if (path === '/api/v1/cube/authorization/catalogue') {
    if (method !== 'GET') fail(config, 501, '本地 mock 不支持修改权限目录')
    return response(config, roleCatalogue)
  }
  if (path === '/api/v1/cube/authorization/clusterroles') {
    if (method !== 'GET') fail(config, 501, '本地 mock 不支持通过列表路径修改角色')
    const level = text(params.level)
    const items = roles.filter((role) => !level || record(role.metadata.labels)['kubecube.io/role'] === level)
    return response(config, { items, total: items.length })
  }
  if (path === '/api/v1/cube/authorization/roles') {
    if (method !== 'GET') fail(config, 501, '本地 mock 不支持通过角色列表路径写入角色')
    return response(config, { items: roles, total: roles.length })
  }
  const roleMatch = path.match(/^\/api\/v1\/cube\/authorization\/roles\/([^/]+)$/)
  if (roleMatch) {
    const name = decode(roleMatch[1])
    const index = roles.findIndex((role) => resourceName(role) === name)
    const current = index >= 0 ? roles[index] : undefined
    if (method === 'GET') {
      if (!current) fail(config, 404, `角色 ${name} 不存在`, 'NotFound')
      return response(config, {
        scope: record(current.metadata.labels)['kubecube.io/role'] || '',
        items: clone(record(record(current.spec).items)),
        builtin: roleIsBuiltin(current),
        holders: roleHolders(name),
      })
    }
    if (method === 'PUT') {
      const scope = text(data.scope)
      const items = record(data.items)
      if (!['platform', 'tenant', 'project'].includes(scope) || !data.items || typeof data.items !== 'object' || Array.isArray(data.items))
        fail(config, 400, '角色请求须包含有效 scope 与 items')
      const catalogue = roleCatalogue.items as Record<string, { levels: string[] }>
      for (const [item, verb] of Object.entries(items)) {
        if (!catalogue[item] || !catalogue[item].levels.includes(scope)) fail(config, 400, `权限项 ${item} 不能在 ${scope} 层级授权`)
        if (!['read', 'write', 'all'].includes(text(verb))) fail(config, 400, `权限项 ${item} 的动词无效`)
      }
      if (current && roleIsBuiltin(current)) fail(config, 403, '内置角色为只读，不能通过 mock 修改')
      const role = normalizeResource({
        ...record(current),
        apiVersion: 'rbac.authorization.k8s.io/v1',
        kind: 'ClusterRole',
        metadata: {
          ...record(current?.metadata),
          name,
          labels: { ...record(current?.metadata.labels), 'kubecube.io/rbac': 'true', 'kubecube.io/role': scope },
          annotations: { ...record(current?.metadata.annotations), 'kubecube.io/sync': 'true' },
        },
        spec: {
          ...record(current?.spec),
          displayName: record(current?.spec).displayName || name,
          description: record(current?.spec).description || '自定义角色',
          builtIn: false,
          items: clone(items),
        },
      })
      delete role.aggregationRule
      if (index >= 0) roles[index] = touch(role)
      else roles.push(role)
      return response(config, null)
    }
    if (method === 'DELETE') {
      if (!current) fail(config, 404, `角色 ${name} 不存在`, 'NotFound')
      if (roleIsBuiltin(current)) fail(config, 400, '内置角色不能删除')
      const holders = roleHolders(name)
      if (holders) fail(config, 409, `角色仍被 ${holders} 个绑定使用，不能删除`)
      roles.splice(index, 1)
      return response(config, null)
    }
    fail(config, 501, `本地 mock 不支持角色 ${method} 操作`)
  }

  if (path === '/api/v1/cube/authorization/bindings') {
    if (method === 'POST') {
      const metadata = record(data.metadata)
      const labels = record(metadata.labels)
      const subjects = Array.isArray(data.subjects) ? data.subjects : []
      const userName = text(record(subjects[0]).name)
      const roleName = text(record(data.roleRef).name)
      const project = text(labels['kubecube.io/project'])
      const tenant = text(labels['kubecube.io/tenant'])
      const scopeType = project ? 'project' : tenant ? 'tenant' : 'platform'
      const scopeName = project || tenant || 'platform'
      const user = users.find((item) => resourceName(item) === userName)
      if (!user || !roleName || !roles.some((role) => resourceName(role) === roleName)) fail(config, 400, '绑定请求中的用户或角色不存在')
      const bindings = scopeBindings(user)
      if (!bindings.some((binding) => binding.scopeType === scopeType && binding.scopeName === scopeName && binding.role === roleName))
        bindings.push({ scopeType, scopeName, role: roleName })
      writeScopeBindings(user, bindings)
      return response(config, 'success')
    }
    if (method === 'DELETE') {
      const name = text(params.name || data.name)
      const namespace = text(params.namespace || data.namespace)
      if (!name || !namespace) fail(config, 400, '解绑请求缺少 name 或 namespace')
      let removed = false
      users.forEach((user) => {
        const userName = resourceName(user)
        // The console resolves the materialized binding name from the cluster
        // before deleting, so the mock answers both that name and the older
        // console-invented one: a delete that names either should remove the
        // binding it identifies, not fail on a naming convention.
        const remaining = scopeBindings(user).filter((binding) => {
          if (bindingNamespace(binding) !== namespace) return true
          const role = text(binding.role)
          const matches = name === bindingName(user, role, namespace) || name === `${userName}-in-${namespace}`
          if (matches) removed = true
          return !matches
        })
        writeScopeBindings(user, remaining)
      })
      if (!removed) fail(config, 404, '未找到对应的成员绑定', 'NotFound')
      return response(config, 'success')
    }
    fail(config, 501, `本地 mock 不支持绑定 ${method} 操作`)
  }

  if (path === '/api/v1/cube/user/pwd') {
    if (method !== 'PUT') fail(config, 501, '本地 mock 仅支持 PUT 修改密码')
    const userName = text(data.userName)
    const user = users.find((item) => resourceName(item) === userName)
    if (!user) fail(config, 404, `用户 ${userName} 不存在`, 'NotFound')
    const currentPassword = text(record(user.spec).password)
    if (currentPassword && currentPassword !== text(data.originPassword)) fail(config, 400, '原密码不正确')
    if (text(data.newPassword).length < 8) fail(config, 400, '新密码长度不能小于 8 位')
    user.spec = { ...record(user.spec), password: text(data.newPassword) }
    return response(config, null)
  }
  if (path === '/api/v1/cube/user/template') {
    if (method !== 'GET') fail(config, 501, '本地 mock 不支持写入用户模板')
    const csv = '\uFEFFname,password,displayName,email,phone\r\nZhangSan,ZhangSun12345,ZhangSan,zhangsan@163.com,17609873452\r\n'
    return response(config, new globalThis.Blob([csv], { type: 'text/csv;charset=utf-8' }))
  }
  if (path === '/api/v1/cube/user/users') {
    if (method !== 'POST') fail(config, 501, '本地 mock 仅支持 POST 批量导入用户')
    return response(config, await importUserFile(body, config))
  }
  if (path === '/api/v1/cube/user') {
    if (method === 'GET') return response(config, paginate(users, params))
    if (method === 'POST') {
      const user = normalizeResource(data)
      user.name = resourceName(user)
      const name = resourceName(user)
      if (!name) fail(config, 400, '用户账号不能为空')
      if (users.some((item) => resourceName(item) === name)) fail(config, 409, `用户 ${name} 已存在`)
      user.spec = { loginType: 'normal', state: 'normal', scopeBindings: [], ...record(user.spec) }
      users.push(user)
      return response(config, user)
    }
    fail(config, 501, `本地 mock 不支持用户列表 ${method} 操作`)
  }
  const userMatch = path.match(/^\/api\/v1\/cube\/user\/([^/]+)$/)
  if (userMatch) {
    const name = decode(userMatch[1])
    const index = users.findIndex((user) => resourceName(user) === name)
    if (index < 0) fail(config, 404, `用户 ${name} 不存在`, 'NotFound')
    if (method === 'GET') return response(config, users[index])
    if (method === 'PUT') {
      const updated = normalizeResource(merge(users[index], data))
      updated.name = name
      users[index] = touch(updated)
      return response(config, updated)
    }
    fail(config, 501, `本地 mock 不支持用户 ${method} 操作`)
  }

  if (path === '/api/v1/cube/key/create') {
    if (method !== 'POST') fail(config, 501, '本地 mock 仅支持 POST 创建密钥')
    if (apiKeys.length >= 5) fail(config, 400, '每个账号最多创建 5 个密钥')
    const accessKey = `ak_${crypto.randomUUID().replaceAll('-', '')}`
    const secretKey = crypto.randomUUID().replaceAll('-', '')
    const key = normalizeResource({
      apiVersion: 'user.kubecube.io/v1',
      kind: 'Key',
      name: '新建密钥',
      metadata: { name: accessKey, labels: { 'kubecube.io/user': 'admin' } },
      spec: { secretKey, user: 'admin' },
    })
    apiKeys.push(key)
    return response(config, { name: '新建密钥', accessKey, secretKey })
  }
  if (path === '/api/v1/cube/key') {
    if (method === 'GET') return response(config, { items: apiKeys, total: apiKeys.length })
    if (method === 'DELETE') {
      const accessKey = text(params.accessKey || data.accessKey)
      const index = apiKeys.findIndex((key) => resourceName(key) === accessKey)
      if (!accessKey) fail(config, 400, '删除密钥缺少 accessKey')
      if (index < 0) fail(config, 404, '密钥不存在', 'NotFound')
      apiKeys.splice(index, 1)
      return response(config, null)
    }
    fail(config, 501, `本地 mock 不支持密钥 ${method} 操作`)
  }

  const scopeCollection = path.match(/\/apis\/tenant\.kubecube\.io\/v1\/(tenants|projects)$/)
  if (scopeCollection) {
    const scope = scopeCollection[1]
    const collection = scope === 'tenants' ? tenants : projects
    if (method === 'GET') return response(config, paginate(collection, params))
    if (method === 'POST') {
      const resource = normalizeResource(data)
      const name = resourceName(resource)
      if (!name) fail(config, 400, '资源标识不能为空')
      if (collection.some((item) => resourceName(item) === name)) fail(config, 409, `${name} 已存在`)
      resource.spec = {
        ...record(resource.spec),
        namespace: text(record(resource.spec).namespace || `kubecube-${scope === 'tenants' ? 'tenant' : 'project'}-${name}`),
      }
      collection.push(resource)
      return response(config, resource)
    }
    fail(config, 501, `本地 mock 不支持 ${scope} 集合 ${method} 操作`)
  }
  const scopeItem = path.match(/\/apis\/tenant\.kubecube\.io\/v1\/(tenants|projects)\/([^/]+)$/)
  if (scopeItem) {
    const scope = scopeItem[1]
    const name = decode(scopeItem[2])
    const collection = scope === 'tenants' ? tenants : projects
    const index = collection.findIndex((item) => resourceName(item) === name)
    if (index < 0) fail(config, 404, `${name} 不存在`, 'NotFound')
    if (method === 'GET' || method === 'POST') return response(config, collection[index])
    if (method === 'PATCH') {
      collection[index] = touch(normalizeResource(merge(collection[index], data)))
      return response(config, collection[index])
    }
    if (method === 'DELETE') {
      collection.splice(index, 1)
      removeScopeBindings(scope === 'tenants' ? 'tenant' : 'project', name)
      if (scope === 'tenants') {
        const tenantProjects = projects.filter((project) => record(project.metadata.labels)['kubecube.io/tenant'] === name)
        tenantProjects.forEach((project) => removeScopeBindings('project', resourceName(project)))
        for (let projectIndex = projects.length - 1; projectIndex >= 0; projectIndex--)
          if (record(projects[projectIndex]?.metadata.labels)['kubecube.io/tenant'] === name) projects.splice(projectIndex, 1)
      }
      for (let namespaceIndex = namespaces.length - 1; namespaceIndex >= 0; namespaceIndex--) {
        const labels = record(namespaces[namespaceIndex]?.metadata.labels)
        const ownerLabel = scope === 'tenants' ? 'kubecube.io/namespace-tenant' : 'kubecube.io/namespace-owner'
        const ownerValue = scope === 'tenants' ? name : `project-${name}`
        if (labels[ownerLabel] === ownerValue) namespaces.splice(namespaceIndex, 1)
      }
      resources.resourcequotas = quotaResources().filter(
        (item) => record(item.metadata.labels)[scope === 'tenants' ? 'kubecube.io/tenant' : 'kubecube.io/project'] !== name,
      )
      if (scope === 'tenants') {
        for (let quotaIndex = quotas.length - 1; quotaIndex >= 0; quotaIndex--)
          if (record(quotas[quotaIndex]?.metadata.labels)['kubecube.io/tenant'] === name) quotas.splice(quotaIndex, 1)
      }
      return response(config, null)
    }
    fail(config, 501, `本地 mock 不支持 ${scope}/${name} ${method} 操作`)
  }

  const quotaCollection = path.match(/\/apis\/quota\.kubecube\.io\/v1\/cuberesourcequota$/)
  if (quotaCollection) {
    if (method === 'GET') return response(config, { items: quotas, total: quotas.length })
    if (method === 'POST') {
      const quota = normalizeResource(data)
      const name = resourceName(quota)
      if (!name) fail(config, 400, '配额名称不能为空')
      if (quotas.some((item) => resourceName(item) === name)) fail(config, 409, `配额 ${name} 已存在`)
      quota.status = { ...record(quota.status), hard: clone(record(record(quota.spec).hard)), used: record(quota.status).used || {} }
      quotas.push(quota)
      return response(config, quota)
    }
    fail(config, 501, `本地 mock 不支持租户配额集合 ${method} 操作`)
  }
  const quotaItem = path.match(/\/apis\/quota\.kubecube\.io\/v1\/cuberesourcequota\/([^/]+)$/)
  if (quotaItem) {
    const name = decode(quotaItem[1])
    const index = quotas.findIndex((item) => resourceName(item) === name)
    if (index < 0) fail(config, 404, `配额 ${name} 不存在`, 'NotFound')
    if (method === 'GET') return response(config, quotas[index])
    if (method === 'PATCH') {
      const updated = touch(normalizeResource(merge(quotas[index], data)))
      updated.status = { ...record(updated.status), hard: clone(record(record(updated.spec).hard)) }
      quotas[index] = updated
      return response(config, updated)
    }
    if (method === 'DELETE') {
      quotas.splice(index, 1)
      return response(config, null)
    }
    fail(config, 501, `本地 mock 不支持租户配额 ${method} 操作`)
  }

  if (path === '/api/v1/cube/clusters/subnamespaces') {
    if (method !== 'GET') fail(config, 501, '本地 mock 不支持通过空间列表路径写入')
    const requestedCluster = text(params.cluster)
    const grain = clusters.find((cluster) => cluster.clusterName === requestedCluster && cluster.accessScope === 'namespace')
    if (grain) {
      // A namespace-grain member can only inventory its managed namespace; the
      // cluster-wide namespace list would be refused. Mirror that answer here so
      // the console's scope selector and overview see the same grain workspace.
      // Only platform administrators may operate the grain, so everybody else
      // sees an empty inventory and never reaches the workspace.
      const managed = grain.managedNamespace || ''
      const items =
        managed && mockPlatformAdmin()
          ? [
              spaceView({
                apiVersion: 'v1',
                kind: 'Namespace',
                metadata: { name: managed },
                status: { phase: 'Active' },
                cluster: grain.clusterName,
                unmanaged: true,
              }),
            ]
          : []
      return response(config, { items, total: items.length })
    }
    const items = namespaces.map(spaceView)
    return response(config, { items, total: items.length })
  }
  if (path === '/api/v1/cube/clusters/nsquota' || path === '/api/v1/cube/clusters/nsquota/onboard') {
    if (method !== 'POST') fail(config, 501, '本地 mock 仅支持 POST 创建或纳管空间')
    return response(config, saveSpace(data, path.endsWith('/onboard'), config))
  }
  if (path === '/api/v1/cube/clusters/nsquota/offboard') {
    if (method !== 'POST') fail(config, 501, '本地 mock 仅支持 POST 取消纳管')
    return response(config, releaseSpace(data, config))
  }
  const namespaceMatch = path.match(/^\/api\/v1\/cube\/proxy\/clusters\/([^/]+)\/api\/v1\/namespaces(?:\/([^/]+))?$/)
  if (namespaceMatch) {
    const cluster = decode(namespaceMatch[1])
    const name = decode(namespaceMatch[2])
    const scoped = namespaces.filter((item) => record(item).cluster === cluster)
    if (!name) {
      if (method === 'GET') {
        if (typeof window !== 'undefined' && window.localStorage.getItem('kubecube-mock-no-workspace') === '1') {
          return response(config, { items: [], total: 0 })
        }
        return response(config, paginate(scoped, params))
      }
      if (method === 'POST') {
        const namespace = normalizeResource({ ...data, cluster })
        if (!resourceName(namespace)) fail(config, 400, '空间名称不能为空')
        if (scoped.some((item) => resourceName(item) === resourceName(namespace))) fail(config, 409, '空间已存在')
        namespaces.push(namespace)
        return response(config, namespace)
      }
      fail(config, 501, `本地 mock 不支持空间集合 ${method} 操作`)
    }
    const index = namespaces.findIndex((item) => record(item).cluster === cluster && resourceName(item) === name)
    if (index < 0) fail(config, 404, `空间 ${name} 不存在`, 'NotFound')
    if (method === 'GET') return response(config, namespaces[index])
    if (method === 'PUT') {
      const updated = normalizeResource({
        ...data,
        cluster,
        metadata: { ...record(namespaces[index]?.metadata), ...record(data.metadata), name },
      })
      namespaces[index] = touch(updated)
      return response(config, updated)
    }
    if (method === 'DELETE') {
      namespaces.splice(index, 1)
      resources.resourcequotas = quotaResources().filter((item) => !(record(item).cluster === cluster && item.metadata.namespace === name))
      return response(config, null)
    }
    fail(config, 501, `本地 mock 不支持空间 ${method} 操作`)
  }

  if (path === '/api/v1/cube/extend/feature-config')
    return response(config, {
      audit: 'enabled',
      logseer: 'enabled',
      'kubecube-monitoring': 'enabled',
      netmgmt: 'enabled',
      agentenv: 'enabled',
      mcp: 'enabled',
    })

  // ---- AI working environments (agentenv v1) --------------------------------
  // Mock runtimes become ready immediately. The environment ID survives a
  // restart or renewal, while the runtime and its task list are replaced.
  const aiEnvironmentPath = '/api/v1/agentenv/v1/ai-environments'
  if (path === aiEnvironmentPath || path === `${aiEnvironmentPath}/options`) {
    const scope = method === 'POST' ? data : params
    const cluster = text(scope.cluster).trim()
    const namespace = text(scope.namespace).trim()
    const listing = method === 'GET' && path === aiEnvironmentPath
    if (!cluster || (!namespace && !(listing && mockPlatformAdmin()))) fail(config, 400, '请先选择集群和空间')
    if (listing) {
      const items = Array.from(mockAIEnvironments.values())
        .filter((item) => item.cluster === cluster && (!namespace || item.namespace === namespace))
        .map((item) => clone(item))
      return response(config, { items, total: items.length })
    }
    if (grainClusterOf(cluster)) fail(config, 403, '受限工作空间不支持创建 AI 工作环境')
    if (path.endsWith('/options')) {
      if (method !== 'GET') fail(config, 501, `本地 mock 不支持 AI 工作环境选项 ${method} 操作`)
      return response(config, aiEnvironmentOptions())
    }
    if (method === 'POST') {
      const fields = ['cluster', 'namespace', 'name', 'template_id', 'llm_provider_id', 'llm_model', 'ttl_seconds']
      if (Object.keys(data).some((key) => !fields.includes(key)))
        fail(config, 400, '请提供集群、空间、环境名称、运行时模板、运行模型和有效时长')
      const options = aiEnvironmentOptions()
      const template = options.templates.find((item) => item.id === (data.template_id ?? options.defaultTemplateId))
      if (!template || template.disabled_reason) fail(config, 400, template?.disabled_reason || '运行时模板不可用，请重新选择')
      const useDefault = data.llm_provider_id === undefined && data.llm_model === undefined
      const provider = useDefault ? template.llm_provider_id : data.llm_provider_id
      const model = useDefault ? template.llm_model : data.llm_model
      const selected = options.models.find((item) => item.provider_id === provider && item.model === model)
      if (!selected) fail(config, 422, '运行模型不可用，请重新选择')
      const name = text(data.name).trim()
      if (!/^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/.test(name)) fail(config, 400, 'AI 工作环境名称无效')
      const now = new Date().toISOString()
      const environment: AIEnvironmentRecord = {
        id: `mock-ai-${++mockAIEnvironmentSeq}`,
        cluster,
        namespace,
        name,
        template_id: template.id,
        template_name: template.name,
        llm_provider_id: selected.provider_id,
        llm_model: selected.model,
        ...aiEnvironmentLifetime(config, data.ttl_seconds ?? template.default_ttl_minutes * 60),
        environment_id: `mock-runtime-${++mockAIRuntimeSeq}`,
        owner_user: 'admin',
        last_operator: 'admin',
        state: 'ready',
        created_at: now,
        updated_at: now,
      }
      mockAIEnvironments.set(environment.id, environment)
      return response(config, { environment: clone(environment) }, 202)
    }
    fail(config, 501, `本地 mock 不支持 AI 工作环境 ${method} 操作`)
  }
  if (path.startsWith(`${aiEnvironmentPath}/`)) {
    const [id, action, runID] = path
      .slice(aiEnvironmentPath.length + 1)
      .split('/')
      .map(decode)
    const current = mockAIEnvironments.get(id)
    if (!current) fail(config, 404, 'AI 工作环境不存在', 'NotFound')
    if (action === 'tasks') {
      if (current.state !== 'ready') fail(config, 409, 'AI 工作环境尚未就绪')
      const tasks = mockAIEnvironmentTasks.get(id) || []
      if (method === 'GET' && !runID) return response(config, { items: clone(tasks), total: tasks.length })
      if (method === 'GET' && runID) {
        const found = tasks.find((item) => item.id === runID)
        if (!found) fail(config, 404, '任务记录不存在', 'NotFound')
        return response(config, clone(found))
      }
      if (method === 'POST' && !runID) {
        const prompt = text(data.prompt).trim()
        if (!prompt) fail(config, 400, 'prompt is required')
        mockAIEnvironmentTaskSeq += 1
        const now = new Date().toISOString()
        const run: AIEnvironmentTask = {
          id: `mock-task-${mockAIEnvironmentTaskSeq}`,
          env_id: current.environment_id || '',
          trigger_user: 'admin',
          mode: 'async_cli',
          cli_name: text(data.cli_name) || 'claude',
          prompt_or_command: prompt,
          status: 'passed',
          exit_code: 0,
          log_summary: `mock: 已完成任务「${prompt}」`,
          created_at: now,
          started_at: now,
          finished_at: now,
        }
        tasks.unshift(run)
        mockAIEnvironmentTasks.set(id, tasks)
        return response(config, clone(run), 202)
      }
      fail(config, 501, `本地 mock 不支持 AI 工作环境任务 ${method} 操作`)
    }
    if (!action && method === 'GET') return response(config, { environment: clone(current) })
    if (current.state === 'preparing') fail(config, 409, 'AI 工作环境正在准备中，请稍后再试')
    if (!action && method === 'DELETE') {
      mockAIEnvironments.delete(id)
      mockAIEnvironmentTasks.delete(id)
      return response(config, { deleted: id })
    }
    if (method === 'POST' && ['stop', 'retry', 'renew'].includes(action)) {
      if (action === 'stop') {
        current.state = 'stopped'
        current.environment_id = undefined
        current.expires_at = undefined
        mockAIEnvironmentTasks.delete(id)
      } else {
        if (action === 'retry' && current.state !== 'failed' && current.state !== 'stopped')
          fail(config, 409, '仅可重新启动已停用或失败的 AI 工作环境')
        if (action === 'renew' && current.state !== 'ready') fail(config, 409, '仅可续期可用的 AI 工作环境')
        const ttl = action === 'renew' && data.ttl_seconds !== 0 ? (data.ttl_seconds ?? current.ttl_seconds) : current.ttl_seconds
        Object.assign(current, aiEnvironmentLifetime(config, ttl))
        current.environment_id = `mock-runtime-${++mockAIRuntimeSeq}`
        current.state = 'ready'
        mockAIEnvironmentTasks.delete(id)
      }
      current.failure_reason = undefined
      current.last_operator = 'admin'
      current.updated_at = new Date().toISOString()
      return response(config, { environment: clone(current) }, action === 'stop' ? 200 : 202)
    }
    fail(config, 501, `本地 mock 不支持 AI 工作环境 ${method} 操作`)
  }

  // The member page reads the RoleBindings a scope namespace holds, so that it
  // names the object it deletes instead of deriving a name of its own.
  const roleBindingList = path.match(
    /^\/api\/v1\/cube\/proxy\/clusters\/([^/]+)\/apis\/rbac\.authorization\.k8s\.io\/v1\/namespaces\/([^/]+)\/rolebindings$/,
  )
  if (roleBindingList) {
    if (method !== 'GET') fail(config, 501, '本地 mock 仅支持 GET 授权绑定列表')
    const items = scopeRoleBindings(decode(roleBindingList[2]))
    return response(config, { items, total: items.length })
  }
  // ---- MCP application centre (human API §4.5) ------------------------------
  // The receipt answers the phase the object still holds, which is what the
  // caller polls: a ledger that has not reached its required approvers keeps
  // the caller waiting, the controller — not this endpoint — advances the phase.
  const agentReceipt = (requestId: string, kind: string, phase: string, message?: string) =>
    response(config, {
      requestId,
      kind,
      phase,
      nextAction: phase === 'Pending' || phase === 'Accepted' ? 'await' : 'done',
      ...(message ? { message } : {}),
    })

  // Agent objects are addressed by (cluster, logical member namespace). A
  // request that names its cluster never sees another cluster's object in a
  // namespace of the same name, and a grain object is only reachable through
  // its cluster context.
  const isGrainAgentGroup = (group: (typeof resourceGroups)[number]) => Boolean(grainClusterOf(group.spec.cluster))
  const findAgentGroup = (namespace: string, name: string, cluster = '') =>
    resourceGroups.find(
      (group) =>
        group.metadata.namespace === namespace &&
        group.metadata.name === name &&
        // A grain group lives in the pivot storage namespace derived from its
        // cluster context; without that context it is not addressable.
        (cluster ? group.spec.cluster === cluster : !isGrainAgentGroup(group)),
    )
  const derivedMembersOf = (group: (typeof resourceGroups)[number]) => derivedMembersOfGroup(group)

  // The objects a person can declare into a group, so the add-member dialog can
  // offer a searchable list instead of asking them to find names elsewhere.
  const memberCandidatesMatch = path.match(/^\/api\/v1\/cube\/resourcegroups\/([^/]+)\/([^/]+)\/members\/candidates$/)
  if (memberCandidatesMatch && method === 'GET') {
    const ns = decode(memberCandidatesMatch[1])
    const groupName = decode(memberCandidatesMatch[2])
    const cluster = text(params.cluster)
    const grain = grainClusterOf(cluster)
    if (grain) {
      grainOperator(config, grain)
      grainNamespaceCheck(config, grain, ns)
    }
    const group = findAgentGroup(ns, groupName, cluster)
    if (!group) fail(config, 404, `资源组 ${groupName} 不存在`, 'NotFound')
    if (mockAccessDenied('create', 'resourcegroups', 'members') && !grain)
      fail(config, 403, 'you have no permission to declare this member', 'Forbidden')

    const taken = new Set([...(group.members || []), ...derivedMembersOf(group)].map((member) => `${member.kind}/${member.name}`))
    // The picker mirrors the backend's namespace walk: every top-level
    // namespaced object outside the platform denylist is eligible, including
    // custom resources, and an environment anchor is validated against the
    // group's template policy like the backend's Declaration.Check.
    const deniedCandidateKinds = new Set([
      'ResourceGroup',
      'AgentSession',
      'AgentPermission',
      'PermissionRequest',
      'ChangeRequest',
      'PodMetrics',
      'NodeMetrics',
      'Role',
      'RoleBinding',
      'ServiceAccount',
      'Endpoints',
      'ResourceQuota',
      'LimitRange',
      'EndpointSlice',
      'PersistentVolumeClaim',
      'Secret',
      'Event',
    ])
    const templatePolicy = group.spec.templatePolicy
    const allowsTemplate = (name: string): boolean => {
      const allowed = templatePolicy?.allowedEnvironmentTemplates ?? []
      const denied = templatePolicy?.deniedEnvironmentTemplates ?? []
      if (allowed.length && !allowed.includes(name)) return false
      return !denied.includes(name)
    }
    const allowsMiddleware = (name: string): boolean => {
      const allowed = templatePolicy?.allowedMiddlewareTemplates ?? []
      const denied = templatePolicy?.deniedMiddlewareTemplates ?? []
      if (allowed.length && !allowed.includes(name)) return false
      return !denied.includes(name)
    }
    const candidates = Object.values(resources)
      .flat()
      .filter((item) => item.metadata?.namespace === group.metadata.namespace)
      .filter((item) => Boolean(item.apiVersion && item.kind && resourceName(item)))
      .filter((item) => !deniedCandidateKinds.has(item.kind || ''))
      .filter((item) => {
        const owners = item.metadata?.ownerReferences
        return !(Array.isArray(owners) && owners.length > 0)
      })
      .filter((item) => {
        const labels = record(item.metadata?.labels)
        if (labels['kubecube.io/materialized-from']) return false
        const owner = text(labels['kubecube.io/resource-group'])
        return !owner
      })
      .filter((item) => {
        if (item.kind !== 'AgentEnvironment' || item.apiVersion !== 'app.kubecube.io/v1') return true
        const spec = record(item.spec)
        if (!allowsTemplate(text(spec.templateName))) return false
        const middlewares = spec.middlewareTemplates
        return !Array.isArray(middlewares) || middlewares.every((name) => allowsMiddleware(text(name)))
      })
      .map((item) => {
        const spec = record(item.spec)
        const anchor = item.kind === 'AgentEnvironment' && item.apiVersion === 'app.kubecube.io/v1'
        return {
          apiVersion: item.apiVersion || '',
          kind: item.kind || '',
          namespace: item.metadata?.namespace || '',
          name: resourceName(item),
          ...(anchor
            ? {
                environmentName: text(spec.environmentName) || undefined,
                templateName: text(spec.templateName) || undefined,
              }
            : {}),
        }
      })
      .filter((candidate) => !taken.has(`${candidate.kind}/${candidate.name}`))
      .sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind.localeCompare(b.kind)))
    return response(config, {
      group: group.metadata.name,
      namespace: group.metadata.namespace,
      cluster: group.spec.cluster,
      groupUID: group.status?.groupUID,
      candidates,
      count: candidates.length,
    })
  }

  // The authorization editor needs the same objects with their UIDs plus the
  // labels and annotations it can offer as selectors. The server gates this on
  // create agentpermissions and walks as the caller; the mock mirrors both the
  // gate and the bounded shape so the dialog is exercised end to end.
  const permissionOptionsMatch = path.match(/^\/api\/v1\/cube\/resourcegroups\/([^/]+)\/([^/]+)\/permission-options$/)
  if (permissionOptionsMatch && method === 'GET') {
    const ns = decode(permissionOptionsMatch[1])
    const groupName = decode(permissionOptionsMatch[2])
    const cluster = text(params.cluster)
    rejectGrainUnsupported(config, 'manual authorizations and authorization previews', cluster, ns)
    const group = findAgentGroup(ns, groupName, cluster)
    if (!group) fail(config, 404, `资源组 ${groupName} 不存在`, 'NotFound')
    if (mockAccessDenied('create', 'agentpermissions')) fail(config, 403, 'you have no permission to create authorizations', 'Forbidden')

    const requestedNamespaces = text(params.namespaces)
      .split(/[,，\s]+/)
      .map((value) => value.trim())
      .filter(Boolean)
    const namespaces = Array.from(new Set(requestedNamespaces.length ? requestedNamespaces : [group.metadata.namespace]))
    if (namespaces.length > 8) fail(config, 400, 'the permission options reach more than 8 namespaces')
    const selectedKinds = new Set(
      text(params.kinds)
        .split(/[,，\s]+/)
        .map((value) => value.trim())
        .filter(Boolean),
    )

    const defaultCandidateKinds = new Set([
      'Deployment',
      'StatefulSet',
      'DaemonSet',
      'Job',
      'CronJob',
      'ConfigMap',
      'Service',
      'Ingress',
      'NetworkPolicy',
      'Pod',
    ])
    const deniedPlatformKinds = new Set([
      'ResourceGroup',
      'AgentSession',
      'AgentPermission',
      'PermissionRequest',
      'ChangeRequest',
      'PodMetrics',
      'NodeMetrics',
      'Role',
      'RoleBinding',
      'ServiceAccount',
      'Endpoints',
      'ResourceQuota',
      'LimitRange',
      'EndpointSlice',
    ])
    const allowedKinds = group.spec.scope?.allowedKinds ?? []
    const deniedKinds = new Set(group.spec.scope?.deniedKinds ?? [])
    const scopeKind = (item: KubeResource): string => {
      const apiVersion = item.apiVersion || ''
      return apiVersion.includes('/') ? `${apiVersion.split('/')[0]}/${item.kind || ''}` : item.kind || ''
    }
    const kindKey = (item: KubeResource): string => `${item.apiVersion || ''}/${item.kind || ''}`
    const all = Object.values(resources)
      .flat()
      .filter((item) => Boolean(item.metadata?.namespace) && Boolean(item.apiVersion) && Boolean(item.kind))
      .filter((item) => item.kind !== 'Secret' && item.kind !== 'Event' && !deniedPlatformKinds.has(item.kind || ''))
      .filter((item) => !deniedKinds.has(scopeKind(item)) && !deniedKinds.has(item.kind || ''))

    const kinds = Array.from(
      new Map(all.map((item) => [`${item.apiVersion}/${item.kind}`, { apiVersion: item.apiVersion, kind: item.kind }])).values(),
    ).sort((left, right) =>
      left.kind === right.kind
        ? String(left.apiVersion).localeCompare(String(right.apiVersion))
        : String(left.kind).localeCompare(String(right.kind)),
    )

    const objects = all
      .filter((item) => namespaces.includes(item.metadata?.namespace || ''))
      .filter((item) => {
        const base = allowedKinds.length > 0 ? allowedKinds.includes(scopeKind(item)) : defaultCandidateKinds.has(item.kind || '')
        return base || selectedKinds.has(kindKey(item))
      })
      .sort((left, right) => {
        const leftKey = `${left.metadata?.namespace || ''}/${left.kind || ''}/${resourceName(left)}`
        const rightKey = `${right.metadata?.namespace || ''}/${right.kind || ''}/${resourceName(right)}`
        return leftKey.localeCompare(rightKey)
      })
    const objectsView = objects.map((item) => ({
      apiVersion: item.apiVersion || '',
      kind: item.kind || '',
      namespace: item.metadata?.namespace || '',
      name: resourceName(item),
      ...(item.metadata?.uid ? { uid: item.metadata.uid } : {}),
    }))

    const pairMap = (field: 'labels' | 'annotations') => {
      const pairs = new Map<string, { key: string; value: string }>()
      for (const item of objects) {
        const entries = field === 'labels' ? item.metadata?.labels : item.metadata?.annotations
        for (const [key, value] of Object.entries(entries || {})) {
          if (!key || !value) continue
          pairs.set(`${key}\u0000${value}`, { key, value })
        }
      }
      return Array.from(pairs.values()).sort((left, right) =>
        left.key === right.key ? left.value.localeCompare(right.value) : left.key.localeCompare(right.key),
      )
    }
    const limitPairs = (pairs: Array<{ key: string; value: string }>) => pairs.slice(0, 200)
    const labels = pairMap('labels')
    const annotations = pairMap('annotations')
    return response(config, {
      group: group.metadata.name,
      namespace: group.metadata.namespace,
      cluster: group.spec.cluster,
      groupUID: group.status?.groupUID,
      kinds,
      objects: objectsView,
      labels: limitPairs(labels),
      annotations: limitPairs(annotations),
      count: objectsView.length,
      truncated: false,
      selectorsTruncated: labels.length > 200 || annotations.length > 200,
    })
  }

  if (path === '/api/v1/cube/resourcegroups' && method === 'GET') {
    const cluster = text(params.cluster)
    let ns = text(params.namespace)
    const grain = grainClusterOf(cluster)
    if (grain) {
      grainOperator(config, grain)
      if (!ns) ns = grain.managedNamespace || ''
      grainNamespaceCheck(config, grain, ns)
    }
    const empty = typeof window !== 'undefined' && window.localStorage.getItem('kubecube-mock-no-groups') === '1'
    const items = empty
      ? []
      : resourceGroups.filter(
          (group) =>
            (!ns || group.metadata.namespace === ns) &&
            // A grain workspace is addressed by cluster + logical namespace; a
            // normal request that names its cluster must not see another
            // cluster's group sharing that namespace.
            (!cluster || group.spec.cluster === cluster) &&
            // Grain objects are addressable only through their cluster context,
            // never through the normal platform-wide list.
            (grain ? true : !isGrainAgentGroup(group)),
        )
    return response(config, { items: clone(items), total: items.length })
  }
  // A group read by name: the detail page treats a group as an object with its
  // own environment, UID, default mode and TTL, not as a list row.
  const singleGroupMatch = path.match(/^\/api\/v1\/cube\/resourcegroups\/([^/]+)\/([^/]+)$/)
  if (singleGroupMatch) {
    const ns = decode(singleGroupMatch[1])
    const name = decode(singleGroupMatch[2])
    const cluster = text(params.cluster)
    const grain = grainClusterOf(cluster)
    if (grain) {
      grainOperator(config, grain)
      grainNamespaceCheck(config, grain, ns)
    }
    const source = findAgentGroup(ns, name, cluster)
    if (method === 'GET') {
      if (!source) fail(config, 404, `资源组 ${name} 不存在`, 'NotFound')
      return response(config, clone(source))
    }
    if (method === 'PATCH') {
      if (!source) fail(config, 404, `资源组 ${name} 不存在`, 'NotFound')
      if (mockAccessDenied('patch', 'resourcegroups')) fail(config, 403, '没有编辑资源组的权限', 'Forbidden')
      const metadata = record(data.metadata)
      if (
        (metadata.uid && metadata.uid !== source.metadata.uid) ||
        (metadata.resourceVersion && metadata.resourceVersion !== source.metadata.resourceVersion)
      ) {
        fail(config, 409, '资源组已变化，请刷新后重试', 'Conflict')
      }
      if (grain) {
        const patchSpec = record(data.spec)
        if (text(patchSpec.cluster) && text(patchSpec.cluster) !== grain.clusterName)
          fail(
            config,
            400,
            `namespace-grain group in workspace ${grain.clusterName}/${grain.managedNamespace} names cluster "${text(patchSpec.cluster)}", and a group's cluster cannot change`,
          )
        const patchMode = text(record(record(patchSpec.agent)).defaultMode)
        if (patchMode && patchMode !== 'readonly')
          fail(
            config,
            400,
            `namespace-grain workspace ${grain.clusterName}/${grain.managedNamespace} supports readonly sessions only; a group cannot default to sandbox`,
          )
      }
      const patched = merge(source, data) as unknown as (typeof resourceGroups)[number]
      patched.metadata = { ...source.metadata, ...patched.metadata, name, namespace: ns }
      patched.metadata.resourceVersion = String(Number(source.metadata.resourceVersion || 0) + 1)
      if (grain) {
        const agent = { ...(patched.spec.agent || {}), defaultMode: 'readonly' as const }
        delete (agent as { sandboxQuotaCap?: unknown }).sandboxQuotaCap
        patched.spec = { ...patched.spec, cluster: grain.clusterName, agent }
      }
      const index = resourceGroups.indexOf(source)
      if (index >= 0) resourceGroups[index] = patched
      return response(config, clone(patched))
    }
    if (method === 'DELETE') {
      if (!source) fail(config, 404, `资源组 ${name} 不存在`, 'NotFound')
      if (mockAccessDenied('delete', 'resourcegroups')) fail(config, 403, '没有删除资源组的权限', 'Forbidden')
      const index = resourceGroups.indexOf(source)
      if (index >= 0) resourceGroups.splice(index, 1)
      return response(config, null)
    }
    fail(config, 501, `本地 mock 不支持资源组 ${method} 操作`)
  }
  const helmBindingsMatch = path.match(/^\/api\/v1\/cube\/resourcegroups\/([^/]+)\/([^/]+)\/helm-bindings$/)
  if (helmBindingsMatch && method === 'POST') {
    const ns = decode(helmBindingsMatch[1])
    const groupName = decode(helmBindingsMatch[2])
    const cluster = text(params.cluster)
    const grain = grainClusterOf(cluster)
    if (grain) {
      grainOperator(config, grain)
      grainNamespaceCheck(config, grain, ns)
    }
    const group = findAgentGroup(ns, groupName, cluster)
    if (!group) fail(config, 404, `资源组 ${groupName} 不存在`, 'NotFound')
    const releaseName = text(data.name).trim()
    if (!releaseName) fail(config, 400, '请填写要关联的 Helm Release 名称')
    const bindings = Array.isArray(group.spec.helmBindings) ? group.spec.helmBindings : []
    if (
      bindings.some(
        (binding) =>
          binding.cluster === group.spec.cluster && binding.namespace === group.metadata.namespace && binding.name === releaseName,
      )
    ) {
      fail(config, 409, `Helm Release ${releaseName} 已关联到资源组 ${groupName}`)
    }
    const namespace = group.metadata.namespace || ns
    const binding = {
      cluster: group.spec.cluster,
      namespace,
      name: releaseName,
      uid: `helm-release-${releaseName}-uid`,
      chartVersion: '1.0.0',
      revision: 1,
      resources: [
        {
          apiVersion: 'apps/v1',
          kind: 'Deployment',
          namespace,
          name: releaseName,
          uid: `deployment-${releaseName}-uid`,
        },
      ],
    }
    const digest = `mock-helm-digest:${binding.cluster}/${binding.namespace}/${binding.name}:${binding.uid}:${binding.revision}:${binding.chartVersion}`
    if (data.confirm === true) {
      if (text(data.digest) !== digest) {
        fail(config, 409, 'Helm Release 在预览后发生变化，请重新预览再确认')
      }
      group.spec = { ...group.spec, helmBindings: [...bindings, binding] }
      group.metadata = {
        ...group.metadata,
        resourceVersion: String(Number(group.metadata.resourceVersion || 0) + 1),
      }
    }
    return response(config, { binding, digest })
  }
  if (path === '/api/v1/cube/resourcegroups' && method === 'POST') {
    const ns = text(params.namespace) || text(record(data.metadata).namespace)
    if (!ns) fail(config, 400, '创建资源组需要 namespace 参数')
    const queryCluster = text(params.cluster)
    const bodyCluster = text(record(data.spec).cluster)
    if (!bodyCluster) fail(config, 400, 'the group names no cluster')
    if (queryCluster && queryCluster !== bodyCluster)
      fail(config, 400, `the request names cluster "${queryCluster}" and the body names "${bodyCluster}"`)
    // A namespace that belongs to a grain workspace cannot be addressed by a
    // normal cluster record: a group's cluster and namespace have to agree.
    const grain = grainClusterOf(bodyCluster) || grainWorkspaceOf('', ns)
    if (grain) {
      grainOperator(config, grain)
      grainNamespaceCheck(config, grain, ns)
      if (bodyCluster !== grain.clusterName)
        fail(
          config,
          400,
          `namespace-grain workspace ${grain.clusterName}/${grain.managedNamespace} names cluster "${bodyCluster}", and a group's cluster cannot change`,
        )
      const defaultMode = text(record(record(record(data.spec).agent)).defaultMode)
      if (defaultMode && defaultMode !== 'readonly')
        fail(
          config,
          400,
          `namespace-grain workspace ${grain.clusterName}/${grain.managedNamespace} supports readonly sessions only; a group cannot default to sandbox`,
        )
    } else if (mockAccessDenied('create', 'resourcegroups')) {
      fail(config, 403, 'you have no permission to create resource groups', 'Forbidden')
    }
    const name = text(record(data.metadata).name)
    if (!name) fail(config, 400, '资源组名称不能为空')
    if (findAgentGroup(ns, name, bodyCluster)) fail(config, 409, `资源组 ${name} 已存在`)
    const createdGroup = clone(data) as unknown as (typeof resourceGroups)[number]
    const agent = record(createdGroup.spec?.agent)
    if (grain) delete (agent as ObjectRecord).sandboxQuotaCap
    createdGroup.metadata = {
      ...record(createdGroup.metadata),
      name,
      namespace: ns,
      uid: `rg-${name}-${Date.now().toString(36)}`,
      resourceVersion: '1',
      creationTimestamp: new Date().toISOString(),
    }
    createdGroup.spec = {
      ...record(createdGroup.spec),
      cluster: bodyCluster,
      agent: { ...agent, ...(grain ? { defaultMode: 'readonly' } : {}) },
    } as unknown as typeof createdGroup.spec
    createdGroup.status = {
      phase: 'Pending',
      groupUID: createdGroup.metadata.uid,
      members: { declared: 0, derived: 0, unlabelledWarnings: 0 },
      // The controller writes the ready condition beside the phase word: the
      // message is what a reader acts on, since a Pending group does not move
      // on its own.
      conditions: [
        {
          type: 'Ready',
          status: 'False',
          reason: 'NoMembers',
          message:
            'no member is declared into this group yet, so its members reach nothing: declare a member (label an existing namespaced Kubernetes or custom resource, or bind an environment anchor) and the group becomes ready',
          lastTransitionTime: new Date().toISOString(),
        },
      ],
    }
    resourceGroups.push(createdGroup)
    return response(config, clone(createdGroup))
  }
  // The member list answers "which objects" beside the counts the group's
  // status carries. A declared row is one a person labelled; a derived row is
  // one the owner chain reached, and it names that owner.
  const groupMembersMatch = path.match(/^\/api\/v1\/cube\/resourcegroups\/([^/]+)\/([^/]+)\/members$/)
  if (groupMembersMatch && (method === 'GET' || method === 'POST')) {
    const ns = decode(groupMembersMatch[1])
    const groupName = decode(groupMembersMatch[2])
    const cluster = text(params.cluster)
    const grain = grainClusterOf(cluster)
    if (grain) {
      grainOperator(config, grain)
      grainNamespaceCheck(config, grain, ns)
    }
    const group = findAgentGroup(ns, groupName, cluster)
    if (!group) fail(config, 404, `资源组 ${groupName} 不存在`, 'NotFound')
    if (method === 'GET') {
      const memberUid = (kind: string, memberName: string): string | undefined => {
        const found = Object.values(resources)
          .flat()
          .find((item) => item.kind === kind && resourceName(item) === memberName && item.metadata?.namespace === group.metadata.namespace)
        return found?.metadata?.uid
      }
      const declared = (group.members || []).map((member) => {
        const anchor = (resources.agentenvironments ?? []).find(
          (item) => resourceName(item) === member.name && item.metadata?.namespace === group.metadata.namespace,
        )
        if (!anchor || member.kind !== 'AgentEnvironment') {
          const uid = memberUid(member.kind, member.name)
          return { ...member, class: 'declared' as const, ...(uid ? { uid } : {}) }
        }
        const spec = record(anchor.spec)
        return {
          ...member,
          class: 'declared' as const,
          namespace: anchor.metadata?.namespace,
          ...(anchor.metadata?.uid ? { uid: anchor.metadata.uid } : {}),
          environmentName: text(spec.environmentName) || undefined,
          templateName: text(spec.templateName) || undefined,
        }
      })
      const derived = derivedMembersOf(group).map((member) => {
        const uid = memberUid(member.kind, member.name)
        return {
          ...member,
          class: 'derived' as const,
          ...(uid ? { uid } : {}),
        }
      })
      return response(config, {
        group: group.metadata.name,
        namespace: group.metadata.namespace,
        groupUID: group.status?.groupUID,
        declared,
        derived,
        conflicts: [],
        counts: { declared: declared.length, derived: derived.length },
      })
    }
    if (mockAccessDenied('create', 'resourcegroups', 'members'))
      fail(config, 403, 'you have no permission to declare this member', 'Forbidden')
    const apiVersion = text(data.apiVersion)
    const kind = text(data.kind)
    const memberName = text(data.name)
    if (!apiVersion || !kind || !memberName) fail(config, 400, 'a declaration names an apiVersion, a kind and a name')
    if (grain && kind === 'AgentEnvironment') {
      fail(
        config,
        400,
        `this namespace-grain workspace manages one namespace and does not run the AgentEnvironment anchor CRD; environments and their agent environments are available only on cluster-grain members`,
      )
    }
    if (kind === 'PersistentVolumeClaim') {
      fail(config, 400, `PersistentVolumeClaim ${memberName} 不能被声明为资源组成员`, 'BadRequest')
    }
    const member = Object.values(resources)
      .flat()
      .find(
        (item) =>
          resourceName(item) === memberName &&
          item.metadata?.namespace === group.metadata.namespace &&
          item.apiVersion === apiVersion &&
          item.kind === kind,
      )
    if (!member)
      fail(
        config,
        404,
        kind === 'AgentEnvironment' && apiVersion === 'app.kubecube.io/v1'
          ? `环境锚点 ${memberName} 不存在`
          : `${kind} ${memberName} 不存在`,
        'NotFound',
      )
    const labels = record(member.metadata?.labels)
    if (labels['kubecube.io/materialized-from']) {
      fail(config, 400, `对象 ${memberName} 是平台物化的副本，不能声明为资源组成员`, 'BadRequest')
    }
    const owner = text(labels['kubecube.io/resource-group'])
    if (owner && owner !== group.status?.groupUID && owner !== group.metadata.uid) {
      fail(config, 400, `对象 ${memberName} 已属于其他资源组，一个对象最多属于一个资源组`, 'BadRequest')
    }
    // The anchor's stated template names, environment and current middleware,
    // must fit the group's template policy, like the backend's Declaration.Check.
    // Ordinary Kubernetes and custom resources have no template fields to check.
    const policy = group.spec.templatePolicy
    if (policy && kind === 'AgentEnvironment' && apiVersion === 'app.kubecube.io/v1') {
      const spec = record(member.spec)
      const templateName = text(spec.templateName)
      const allowedEnv = policy.allowedEnvironmentTemplates ?? []
      const deniedEnv = policy.deniedEnvironmentTemplates ?? []
      const allowsEnv = (name: string): boolean => !deniedEnv.includes(name) && (!allowedEnv.length || allowedEnv.includes(name))
      const allowedMw = policy.allowedMiddlewareTemplates ?? []
      const deniedMw = policy.deniedMiddlewareTemplates ?? []
      const allowsMw = (name: string): boolean => !deniedMw.includes(name) && (!allowedMw.length || allowedMw.includes(name))
      if (!templateName) {
        fail(config, 400, `环境锚点 ${memberName} 没有声明环境模板，资源组无法检查模板策略`, 'BadRequest')
      }
      if (!allowsEnv(templateName)) {
        fail(config, 400, `环境锚点 ${memberName} 使用的环境模板「${templateName}」不被本资源组允许`, 'BadRequest')
      }
      const middlewares = Array.isArray(spec.middlewareTemplates) ? spec.middlewareTemplates : []
      const denied = middlewares.map((value) => text(value)).find((name) => !name || !allowsMw(name))
      if (denied !== undefined) {
        fail(
          config,
          400,
          denied
            ? `环境锚点 ${memberName} 使用的中间件模板「${denied}」不被本资源组允许`
            : `环境锚点 ${memberName} 列出的中间件模板名为空，资源组无法检查模板策略`,
          'BadRequest',
        )
      }
    }
    const declared = [...(group.members || [])]
    if (!declared.some((member) => member.kind === kind && member.name === memberName)) {
      declared.push({ apiVersion, kind, name: memberName })
    }
    group.members = declared
    if (member.metadata) {
      member.metadata.labels = {
        ...member.metadata.labels,
        'kubecube.io/resource-group': group.status?.groupUID || group.metadata.uid || '',
      }
    }
    const derived = derivedMembersOf(group).length
    group.status = {
      ...group.status,
      phase: 'Ready',
      members: { ...(group.status?.members || {}), declared: declared.length, derived },
      conditions: [
        {
          type: 'Ready',
          status: 'True',
          reason: 'MembersDeclared',
          message: `${declared.length} declared member(s) and their owner chains are the group's reach`,
          lastTransitionTime: new Date().toISOString(),
        },
      ],
    }
    return response(config, {
      group: group.metadata.name,
      member: { apiVersion, kind, namespace: ns, name: memberName },
    })
  }
  const memberDeleteMatch = path.match(/^\/api\/v1\/cube\/resourcegroups\/([^/]+)\/([^/]+)\/members\/([^/]+)\/([^/]+)$/)
  if (memberDeleteMatch && method === 'DELETE') {
    const ns = decode(memberDeleteMatch[1])
    const groupName = decode(memberDeleteMatch[2])
    const kind = decode(memberDeleteMatch[3])
    const memberName = decode(memberDeleteMatch[4])
    const cluster = text(params.cluster)
    const grain = grainClusterOf(cluster)
    if (grain) {
      grainOperator(config, grain)
      grainNamespaceCheck(config, grain, ns)
    }
    const group = findAgentGroup(ns, groupName, cluster)
    if (!group) fail(config, 404, `资源组 ${groupName} 不存在`, 'NotFound')
    if (mockAccessDenied('delete', 'resourcegroups', 'members'))
      fail(config, 403, 'you have no permission to release this member', 'Forbidden')
    if (grain && kind === 'AgentEnvironment') {
      fail(
        config,
        400,
        `this namespace-grain workspace manages one namespace and cannot host the AgentEnvironment anchor; environments and their agent environments are available only on cluster-grain members`,
      )
    }
    const current = (group.members || []).find((member) => member.kind === kind && member.name === memberName)
    if (!current) fail(config, 409, `对象 ${kind}/${memberName} 不是资源组 ${group.metadata.name} 的成员`, 'Conflict')
    const declared = (group.members || []).filter((member) => !(member.kind === kind && member.name === memberName))
    group.members = declared
    const member = Object.values(resources)
      .flat()
      .find(
        (item) =>
          resourceName(item) === memberName &&
          item.metadata?.namespace === group.metadata.namespace &&
          item.apiVersion === current.apiVersion &&
          item.kind === kind,
      )
    if (member?.metadata?.labels) {
      delete member.metadata.labels['kubecube.io/resource-group']
    }
    const derived = derivedMembersOf(group).length
    group.status = {
      ...group.status,
      phase: declared.length ? 'Ready' : 'Pending',
      members: { ...(group.status?.members || {}), declared: declared.length, derived },
      conditions: declared.length
        ? [
            {
              type: 'Ready',
              status: 'True',
              reason: 'MembersDeclared',
              message: `${declared.length} declared member(s) and their owner chains are the group's reach`,
              lastTransitionTime: new Date().toISOString(),
            },
          ]
        : [
            {
              type: 'Ready',
              status: 'False',
              reason: 'NoMembers',
              message:
                'no member is declared into this group yet, so its members reach nothing: declare a member (label an existing namespaced Kubernetes or custom resource, or bind an environment anchor) and the group becomes ready',
              lastTransitionTime: new Date().toISOString(),
            },
          ],
    }
    return response(config, null)
  }
  const sandboxNetworkMatch = path.match(/^\/api\/v1\/cube\/resourcegroups\/([^/]+)\/([^/]+)\/sandbox-network-policy$/)
  if (sandboxNetworkMatch) {
    const ns = decode(sandboxNetworkMatch[1])
    const groupName = decode(sandboxNetworkMatch[2])
    const cluster = text(params.cluster)
    const grain = grainClusterOf(cluster)
    if (grain) {
      grainOperator(config, grain)
      rejectGrainUnsupported(config, 'sandbox network policies', cluster, ns)
    }
    if (method === 'GET' && mockAccessDenied('get', 'resourcegroups'))
      fail(config, 403, 'you have no permission to read resource groups', 'Forbidden')
    if (method !== 'GET' && method !== 'PUT' && method !== 'DELETE') fail(config, 405, `本地 mock 不支持沙箱网络策略 ${method} 操作`)
    if (method !== 'GET' && mockAccessDenied('patch', 'resourcegroups'))
      fail(config, 403, 'you have no permission to configure sandbox networks', 'Forbidden')
    const source = findAgentGroup(ns, groupName, cluster)
    if (!source) fail(config, 404, `资源组 ${groupName} 不存在`, 'NotFound')
    const sourceCluster = text(source.spec.cluster) || cluster
    const key = `${ns}/${groupName}/${sourceCluster}`
    if (method === 'GET') {
      const policy = mockSandboxNetworkPolicies.get(key)
      return response(config, { policy: policy ? clone(policy) : null })
    }
    if (method === 'DELETE') {
      mockSandboxNetworkPolicies.delete(key)
      return response(config, { deleted: true })
    }
    const egress = Array.isArray(data.egress) ? data.egress : []
    for (const [index, rawRule] of egress.entries()) {
      const rule = record(rawRule)
      if (Boolean(rule.groupNamespace) === Boolean(rule.cidr))
        fail(config, 400, `egress rule ${index} names exactly one of groupNamespace and cidr`)
      if (rule.cidr && !/^\d{1,3}(\.\d{1,3}){3}\/\d{1,2}$/.test(text(rule.cidr)))
        fail(config, 400, `egress rule ${index} has an invalid CIDR`)
    }
    const sourceUID = text(record(source.metadata).uid) || text(record(source.status || {}).groupUID)
    const policy = {
      apiVersion: 'app.kubecube.io/v1',
      kind: 'AgentSandboxNetworkPolicy',
      metadata: {
        name: `sandbox-network-${sourceUID || groupName}`.slice(0, 63),
        namespace: ns,
        uid: `sandbox-network-${groupName}`,
      },
      spec: {
        cluster: sourceCluster,
        groupRef: { name: groupName, namespace: ns, cluster: sourceCluster, uid: sourceUID },
        dnsAllowed: Boolean(data.dnsAllowed),
        allowAllEgress: Boolean(data.allowAllEgress),
        egress,
      },
    }
    mockSandboxNetworkPolicies.set(key, policy)
    return response(config, { policy: clone(policy) })
  }
  // Three-level resource sessions. The collection route lists and creates any
  // supported scope; the legacy per-group routes below keep serving sessions
  // created from a group's own page.
  if (path === '/api/v1/cube/agentsessions' && (method === 'GET' || method === 'POST')) {
    if (method === 'GET') {
      const cluster = text(params.cluster)
      const namespace = text(params.namespace)
      const owner = text(params.owner)
      const phase = text(params.phase)
      const scope = text(params.scope)
      const items = agentUnifiedSessions.filter((session) => {
        const level = session.spec.scope?.kind || 'ResourceGroup'
        const refCluster = session.spec.scope?.ref.cluster || session.spec.groupRef?.cluster || ''
        if (scope && level !== scope) return false
        if (cluster && level !== 'Tenant' && level !== 'Project' && refCluster && refCluster !== cluster) return false
        if (namespace && session.metadata.namespace !== namespace) return false
        if (owner && session.spec.owner?.user !== owner) return false
        if (phase && session.status?.phase !== phase) return false
        return true
      })
      return response(config, { items: clone(items), total: items.length })
    }
    if (mockAccessDenied('create', 'agentsessions')) fail(config, 403, 'you have no permission to create sessions', 'Forbidden')
    const name = text(record(data.metadata).name)
    if (!name) fail(config, 400, '会话名称不能为空')
    const spec = record(data.spec)
    const scope = record(spec.scope)
    const kind = text(scope.kind)
    if (!['Tenant', 'Project', 'ResourceGroup'].includes(kind)) {
      fail(config, 400, '会话必须指定 Tenant、Project 或 ResourceGroup 作用域')
    }
    const ref = record(scope.ref)
    if (!text(ref.name)) fail(config, 400, '会话作用域缺少名称')
    const scopeProblem = validateUnifiedSessionSpec(spec)
    if (scopeProblem) fail(config, 400, scopeProblem)
    const namespace =
      text(record(data.metadata).namespace) ||
      text(ref.namespace) ||
      text(params.namespace) ||
      (kind === 'ResourceGroup' ? text(record(spec.groupRef).namespace) || 'online-shop' : 'kubecube-system')
    const existingIndex = agentUnifiedSessions.findIndex(
      (session) => session.metadata.namespace === namespace && session.metadata.name === name,
    )
    const recreate = data.recreate === true
    if (existingIndex >= 0 && !recreate) fail(config, 409, `会话 ${name} 已存在`)
    if (existingIndex >= 0 && recreate) {
      const old = agentUnifiedSessions[existingIndex]
      if (!old || !['Expired', 'Revoked'].includes(old.status?.phase || '')) {
        fail(config, 409, `会话 ${name} 仍处于 ${old?.status?.phase || '进行中'} 阶段，不能重建`)
      }
    }
    const requestOwner = record(spec.owner)
    const created: AgentSessionUnified = {
      apiVersion: 'app.kubecube.io/v1',
      kind: 'AgentSession',
      metadata: {
        name,
        namespace,
        uid: `sess-${name}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        creationTimestamp: new Date().toISOString(),
      },
      spec: {
        ...(clone(spec) as unknown as AgentSessionUnifiedSpec),
        owner: {
          user: text(requestOwner.user) || 'admin',
          ...(text(requestOwner.client) ? { client: text(requestOwner.client) } : {}),
        },
        scope: {
          kind: kind as AgentSessionScopeLevel,
          ref: {
            name: text(ref.name),
            ...(text(ref.uid) ? { uid: text(ref.uid) } : {}),
            ...(text(ref.cluster) ? { cluster: text(ref.cluster) } : {}),
            ...(text(ref.namespace) ? { namespace: text(ref.namespace) } : {}),
          },
        },
      },
      status: { phase: 'Pending', actions: 0 },
    }
    if (existingIndex >= 0) agentUnifiedSessions.splice(existingIndex, 1)
    agentUnifiedSessions.push(created)
    return response(config, { session: clone(created) }, 202)
  }
  if (path === '/api/v1/cube/agentsessions/preview' && method === 'POST') {
    const spec = record(data).spec
    const problem = validateUnifiedSessionSpec(spec)
    if (problem) fail(config, 400, problem)
    return response(config, unifiedSessionPreviewOf(spec))
  }

  const groupMatch = path.match(/^\/api\/v1\/cube\/resourcegroups\/([^/]+)\/([^/]+)\/sessions$/)
  if (groupMatch) {
    const ns = decode(groupMatch[1])
    const groupName = decode(groupMatch[2])
    const cluster = text(params.cluster)
    const grain = grainClusterOf(cluster)
    if (grain) {
      grainOperator(config, grain)
      grainNamespaceCheck(config, grain, ns)
    }
    const source = findAgentGroup(ns, groupName, cluster)
    if (!source) fail(config, 404, `资源组 ${groupName} 不存在`, 'NotFound')
    const sourceCluster = text(source.spec.cluster) || cluster
    if (method === 'GET') {
      const now = Date.now()
      for (const session of agentSessions) {
        if (session.status?.phase !== 'Pending' || now - new Date(session.metadata.creationTimestamp || 0).getTime() <= 800) continue
        session.status = {
          ...session.status,
          phase: 'Ready',
          expiresAt: new Date(now + 90 * 60_000).toISOString(),
          tokenJTI: `jti-${session.metadata.name}`,
        }
      }
      const stale = typeof window !== 'undefined' && window.localStorage.getItem('kubecube-mock-stale-sessions') === '1'
      const items = agentSessions
        .filter(
          (session) =>
            session.metadata.namespace === ns &&
            session.spec.groupRef?.name === groupName &&
            (!sourceCluster || session.spec.groupRef?.cluster === sourceCluster),
        )
        .map((session, index) =>
          stale ? { ...session, status: { ...session.status, phase: index % 2 === 0 ? 'Expired' : 'Revoked' } } : session,
        )
      return response(config, { items: clone(items), total: items.length })
    }
    if (method === 'POST') {
      if (!grain && mockAccessDenied('create', 'agentsessions')) fail(config, 403, 'you have no permission to create sessions', 'Forbidden')
      const name = text(record(data.metadata).name)
      if (!name) fail(config, 400, '会话名称不能为空')
      if (data.recreate !== undefined && typeof data.recreate !== 'boolean') fail(config, 400, 'recreate 必须是布尔值')
      const recreate = data.recreate === true
      const spec = record(data.spec)
      const hasApprovalField = Object.prototype.hasOwnProperty.call(spec, 'modificationApproval') && spec.modificationApproval !== undefined
      const requestedMode = text(spec.mode)
      const requestedSandbox = record(spec.sandbox)
      const requestedTools = Array.isArray(spec.tools) ? spec.tools.map((tool) => text(tool)).filter(Boolean) : []
      if (grain) {
        if (hasApprovalField) {
          fail(config, 400, 'namespace-grain workspaces do not support session modification approval policies')
        }
        if (requestedMode && requestedMode !== 'readonly')
          fail(config, 400, 'namespace-grain workspaces support readonly sessions only; sandbox is not available')
        if (Object.keys(requestedSandbox).length)
          fail(
            config,
            400,
            "namespace-grain sessions have no sandbox, so sandbox.ttl does not apply; the session lifetime is bounded by the platform and the group's maxSessionTTL",
          )
        if (requestedTools.length) {
          const disallowed = requestedTools.filter((tool) => !grainReadonlyTools.includes(tool))
          if (disallowed.length)
            fail(
              config,
              400,
              `namespace-grain sessions support readonly tools only; the tool(s) ${disallowed.join(', ')} are not available in this workspace`,
            )
        }
      }
      const sameObjectIndex = agentSessions.findIndex(
        (session) =>
          session.metadata.namespace === ns && session.metadata.name === name && session.spec.groupRef?.cluster === sourceCluster,
      )
      const existingIndex = agentSessions.findIndex(
        (session) =>
          session.metadata.namespace === ns &&
          session.metadata.name === name &&
          session.spec.groupRef?.cluster === sourceCluster &&
          session.spec.groupRef?.name === groupName,
      )
      if (sameObjectIndex >= 0 && existingIndex < 0) {
        fail(config, 409, `会话 ${name} 已在其他资源组中存在`)
      }
      let inherited: AgentSessionModificationApproval | undefined
      let replaceIndex = -1
      if (existingIndex >= 0) {
        const old = agentSessions[existingIndex]
        if (!recreate) fail(config, 409, `会话 ${name} 已存在`)
        if (!['Expired', 'Revoked'].includes(old.status?.phase || '')) {
          fail(config, 409, `会话 ${name} 仍处于 ${old.status?.phase || '进行中'} 阶段，不能重建；请先撤销或等待过期`)
        }
        if (old.spec.owner?.user !== mockModificationUser()) {
          fail(config, 409, `会话 ${name} 属于其他用户，不能重建`)
        }
        if (!hasApprovalField && old.spec.modificationApproval) {
          const resolvedOld = resolveSessionModificationApproval(old.spec.modificationApproval, source)
          if ('error' in resolvedOld) fail(config, resolvedOld.status || 400, resolvedOld.error)
          inherited = resolvedOld.approval
        }
        replaceIndex = existingIndex
      }
      let approval = inherited
      if (hasApprovalField) {
        const prepared = prepareSessionModificationApproval(spec.modificationApproval, source)
        if ('error' in prepared) fail(config, prepared.status || 400, prepared.error)
        approval = prepared.approval
      }
      const uid = `sess-${name}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
      const client = text(record(spec.owner).client)
      const createdSession: ObjectRecord = {
        apiVersion: 'app.kubecube.io/v1',
        kind: 'AgentSession',
        metadata: { name, namespace: ns, uid, creationTimestamp: new Date().toISOString() },
        spec: {
          owner: { user: 'admin', ...(client ? { client } : {}) },
          groupRef: {
            name: source.metadata.name,
            uid: text(record(source.status || {}).groupUID) || uid,
            cluster: sourceCluster || 'production-shanghai',
            namespace: ns,
          },
          mode: grain ? 'readonly' : requestedMode || source.spec.agent?.defaultMode || 'readonly',
          ...(grain ? { tools: [...grainReadonlyTools] } : requestedTools.length ? { tools: requestedTools } : {}),
          ...(grain ? {} : Object.keys(requestedSandbox).length ? { sandbox: requestedSandbox } : {}),
          ...(approval ? { modificationApproval: approval } : {}),
        },
        status: { phase: 'Pending', actions: 0 },
      }
      if (replaceIndex >= 0) agentSessions.splice(replaceIndex, 1)
      agentSessions.push(createdSession as unknown as (typeof agentSessions)[number])
      // 202: the controller advances the phase; the token never rides this body.
      return response(config, { session: createdSession }, 202)
    }
    fail(config, 501, `本地 mock 不支持会话 ${method} 操作`)
  }
  // AI workbench sessions: the create body may carry a top-level
  // `modificationApproval` policy, mirroring the human create. The console does
  // not call this path today; the mock accepts it so the contract stays
  // exercisable and the AI workbench can start using it without another mock
  // change.
  const aiSessionGroupMatch = path.match(/^\/api\/v1\/cube\/resourcegroups\/([^/]+)\/([^/]+)\/ai-sessions$/)
  if (aiSessionGroupMatch && method === 'POST') {
    const ns = decode(aiSessionGroupMatch[1])
    const groupName = decode(aiSessionGroupMatch[2])
    const cluster = text(params.cluster)
    const grain = grainClusterOf(cluster)
    if (grain) {
      grainOperator(config, grain)
      grainNamespaceCheck(config, grain, ns)
    }
    if (mockAccessDenied('create', 'agentsessions')) fail(config, 403, 'you have no permission to create sessions', 'Forbidden')
    const source = findAgentGroup(ns, groupName, cluster)
    if (!source) fail(config, 404, `资源组 ${groupName} 不存在`, 'NotFound')
    const sourceCluster = text(source.spec.cluster) || cluster
    const name = text(data.name)
    if (!name) fail(config, 400, 'the AI session names no object')
    const preset = text(data.preset)
    if (preset !== 'analyze' && preset !== 'sandbox') {
      fail(config, 400, `the preset "${preset}" is not one of analyze or sandbox`)
    }
    if (preset === 'sandbox' && grain) {
      fail(config, 400, 'namespace-grain workspaces support readonly sessions only; the sandbox preset is not available')
    }
    if (
      agentSessions.some(
        (session) =>
          session.metadata.namespace === ns && session.metadata.name === name && session.spec.groupRef?.cluster === sourceCluster,
      )
    ) {
      fail(config, 409, `the session ${ns}/${name} already exists`)
    }
    const hasApprovalField = Object.prototype.hasOwnProperty.call(data, 'modificationApproval') && data.modificationApproval !== undefined
    if (grain && hasApprovalField) {
      fail(config, 400, 'namespace-grain workspaces do not support session modification approval policies')
    }
    let approval: AgentSessionModificationApproval | undefined
    if (hasApprovalField) {
      const prepared = prepareSessionModificationApproval(data.modificationApproval, source)
      if ('error' in prepared) fail(config, prepared.status || 400, prepared.error)
      approval = prepared.approval
    }
    const uid = `ai-sess-${name}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
    const createdSession: ObjectRecord = {
      apiVersion: 'app.kubecube.io/v1',
      kind: 'AgentSession',
      metadata: { name, namespace: ns, uid, creationTimestamp: new Date().toISOString() },
      spec: {
        owner: { user: 'admin', client: 'ai-workbench' },
        groupRef: {
          name: source.metadata.name,
          uid: text(record(source.status || {}).groupUID) || uid,
          cluster: sourceCluster || 'production-shanghai',
          namespace: ns,
        },
        mode: preset === 'sandbox' ? 'sandbox' : 'readonly',
        tools: [...grainReadonlyTools],
        ...(approval ? { modificationApproval: approval } : {}),
      },
      status: { phase: 'Pending', actions: 0 },
    }
    agentSessions.push(createdSession as unknown as (typeof agentSessions)[number])
    return response(
      config,
      {
        session: createdSession,
        preset,
        defaultTTLSeconds: 7200,
        maxTTLSeconds: 86400,
      },
      202,
    )
  }
  const sessionMatch = path.match(
    /^\/api\/v1\/cube\/agentsessions\/([^/]+)\/([^/]+)(?:\/(token|status|modification-approval|effective-permissions))?$/,
  )
  if (sessionMatch) {
    const ns = decode(sessionMatch[1])
    const name = decode(sessionMatch[2])
    const sub = sessionMatch[3]
    const cluster = text(params.cluster)
    const grain = grainClusterOf(cluster)
    if (grain) {
      grainOperator(config, grain)
      grainNamespaceCheck(config, grain, ns)
    }
    const unified = findUnifiedSession(ns, name, cluster || undefined)
    const index = agentSessions.findIndex(
      (session) =>
        session.metadata.namespace === ns &&
        session.metadata.name === name &&
        (cluster ? session.spec.groupRef?.cluster === cluster : !grainClusterOf(text(session.spec.groupRef?.cluster))),
    )
    if (index < 0 && unified) {
      if (sub === 'effective-permissions') {
        if (method !== 'GET') fail(config, 405, '有效权限仅支持 GET 查询')
        return response(config, unifiedSessionPreviewOf(unified.spec))
      }
      if (sub === 'modification-approval') {
        if (method !== 'PUT') fail(config, 405, '会话审批策略仅支持 PUT 替换')
        if (grain) fail(config, 400, 'namespace-grain workspaces do not support session modification approval policies')
        if (unified.spec.owner?.user !== mockModificationUser()) {
          fail(config, 403, '只有会话所有者本人可以修改该会话的审批策略', 'Forbidden')
        }
        if (!Object.prototype.hasOwnProperty.call(data, 'spec')) {
          fail(config, 400, '请求体必须包含 spec（传 {} 或 null 可清除策略）')
        }
        const parsed = parseSessionModificationApproval(data.spec)
        if ('error' in parsed) fail(config, parsed.status || 400, parsed.error)
        if (!parsed.approval) {
          delete unified.spec.modificationApproval
        } else {
          const approval = parsed.approval
          const scope = unified.spec.scope
          const group =
            scope?.kind === 'ResourceGroup'
              ? resourceGroups.find(
                  (entry) =>
                    entry.metadata.name === scope.ref.name &&
                    (entry.metadata.namespace || '') === (scope.ref.namespace || '') &&
                    (entry.metadata.uid === scope.ref.uid || entry.spec.cluster === scope.ref.cluster),
                )
              : undefined
          if (approval.defaultApprovedMembers?.length && !group) {
            fail(config, 400, '会话所属资源组不存在，无法解析默认审批组员')
          }
          if (group) {
            const resolved = resolveSessionModificationApproval(approval, group)
            if ('error' in resolved) fail(config, resolved.status || 400, resolved.error)
            unified.spec.modificationApproval = resolved.approval
          } else {
            unified.spec.modificationApproval = approval
          }
        }
        return response(config, { session: clone(unified) })
      }
      if (sub === 'token') {
        if (method !== 'POST') fail(config, 405, '令牌仅支持 POST 签发')
        if (unified.status?.phase !== 'Ready') {
          fail(config, 409, `会话尚未 Ready（当前 ${unified.status?.phase || 'Pending'}），不能签发令牌`)
        }
        const token = `mcp_${name.replace(/[^a-z0-9]/gi, '')}_${Date.now().toString(36)}`
        return response(config, { token, session: clone(unified) })
      }
      if (method === 'PATCH') {
        if (!Object.prototype.hasOwnProperty.call(data, 'spec')) {
          fail(config, 400, '请求体必须包含 spec')
        }
        const patchSpec = record(data.spec)
        const requestedLevel = text(record(patchSpec.scope).kind)
        if (requestedLevel && requestedLevel !== unified.spec.scope?.kind) {
          fail(config, 400, '会话作用域创建后不可更改')
        }
        unified.spec = {
          ...unified.spec,
          ...(clone(patchSpec) as unknown as AgentSessionUnifiedSpec),
          owner: unified.spec.owner,
          scope: unified.spec.scope,
        }
        unified.metadata.resourceVersion = String(Number(unified.metadata.resourceVersion || 0) + 1)
        return response(config, { session: clone(unified) })
      }
      if (method === 'GET') {
        if (unified.status?.phase === 'Pending' && Date.now() - new Date(unified.metadata.creationTimestamp || 0).getTime() > 800) {
          unified.status = {
            ...unified.status,
            phase: 'Ready',
            expiresAt: new Date(Date.now() + 90 * 60_000).toISOString(),
            tokenJTI: `jti-${name}`,
          }
        }
        return response(config, clone(unified))
      }
      if (method === 'DELETE') {
        unified.status = { ...unified.status, phase: 'Revoked' }
        return response(config, clone(unified))
      }
      fail(config, 501, `本地 mock 不支持会话 ${method} 操作`)
    }
    if (index < 0) fail(config, 404, `会话 ${name} 不存在`, 'NotFound')
    const session = agentSessions[index]!
    if (sub === 'modification-approval') {
      if (method !== 'PUT') fail(config, 405, '会话审批策略仅支持 PUT 替换')
      if (grain) fail(config, 400, 'namespace-grain workspaces do not support session modification approval policies')
      if (session.spec.owner?.user !== mockModificationUser()) {
        fail(config, 403, '只有会话所有者本人可以修改该会话的审批策略', 'Forbidden')
      }
      if (!Object.prototype.hasOwnProperty.call(data, 'spec')) {
        fail(config, 400, '请求体必须包含 spec（传 {} 或 null 可清除策略）')
      }
      const parsed = parseSessionModificationApproval(data.spec)
      if ('error' in parsed) fail(config, parsed.status || 400, parsed.error)
      if (!parsed.approval) {
        delete session.spec.modificationApproval
      } else {
        const group = findSessionGroup(session)
        if (!group) fail(config, 400, '会话所属资源组不存在，无法解析默认审批组员')
        const resolved = resolveSessionModificationApproval(parsed.approval, group)
        if ('error' in resolved) fail(config, resolved.status || 400, resolved.error)
        session.spec.modificationApproval = resolved.approval
      }
      session.metadata.resourceVersion = String(Number(session.metadata.resourceVersion || 0) + 1)
      return response(config, { session: clone(session) })
    }
    if (sub === 'token') {
      if (method !== 'POST') fail(config, 405, '令牌仅支持 POST 签发')
      if (session.status?.phase !== 'Ready') fail(config, 409, `会话尚未 Ready（当前 ${session.status?.phase || 'Pending'}），不能签发令牌`)
      const token = `mcp_${name.replace(/[^a-z0-9]/gi, '')}_${Date.now().toString(36)}`
      return response(config, { token, session: clone(session) })
    }
    if (method === 'GET') {
      // A created session turns Ready shortly after, mirroring the controller.
      if (session.status?.phase === 'Pending' && Date.now() - new Date(session.metadata.creationTimestamp || 0).getTime() > 800) {
        session.status = {
          ...session.status,
          phase: 'Ready',
          expiresAt: new Date(Date.now() + 90 * 60_000).toISOString(),
          tokenJTI: `jti-${name}`,
        }
      }
      return response(config, clone(session))
    }
    if (method === 'DELETE') {
      session.status = { ...session.status, phase: 'Revoked' }
      return response(config, clone(session))
    }
    fail(config, 501, `本地 mock 不支持会话 ${method} 操作`)
  }
  if (path === '/api/v1/cube/agentpermissions' && method === 'GET') {
    const ns = text(params.namespace)
    rejectGrainUnsupported(config, 'manual authorizations and authorization previews', text(params.cluster), ns)
    const items = agentPermissions.filter((permission) => !ns || permission.metadata.namespace === ns)
    return response(config, { items: clone(items), total: items.length })
  }
  if (path === '/api/v1/cube/agentpermissions' && method === 'POST') {
    const ns = text(params.namespace)
    rejectGrainUnsupported(config, 'manual authorizations and authorization previews', text(params.cluster), ns)
    if (mockAccessDenied('create', 'agentpermissions')) fail(config, 403, 'you have no permission to create authorizations', 'Forbidden')
    const name = text(record(data.metadata).name)
    if (!name) fail(config, 400, '授权名称不能为空')
    const spec = record(data.spec)
    if ((spec.sessionRef == null) === (spec.groupRef == null))
      fail(config, 400, 'an authorization names exactly one of a session and a group')
    const operations = Array.isArray(spec.operations) ? spec.operations.map((operation) => text(operation)).filter(Boolean) : []
    const tools = Array.isArray(spec.tools) ? spec.tools.map((tool) => text(tool)).filter(Boolean) : []
    if (!tools.length && !operations.length)
      fail(config, 400, 'an authorization names at least one tool or operation, or it grants nothing')
    if (operations.some((operation) => ['apply', 'delete', 'exec'].includes(operation)) && !text(spec.execution))
      fail(config, 400, 'an apply, delete or exec authorization has to name its execution mode')
    if (agentPermissions.some((permission) => permission.metadata.namespace === ns && permission.metadata.name === name))
      fail(config, 409, `授权 ${name} 已存在`)
    const createdPermission = clone(data) as unknown as (typeof agentPermissions)[number]
    createdPermission.metadata = {
      ...record(createdPermission.metadata),
      name,
      namespace: ns,
      uid: `perm-${name}-${Date.now().toString(36)}`,
      creationTimestamp: new Date().toISOString(),
    }
    createdPermission.status = { phase: 'Pending' }
    agentPermissions.push(createdPermission)
    return response(config, clone(createdPermission))
  }
  const permissionMatch = path.match(/^\/api\/v1\/cube\/agentpermissions\/([^/]+)\/([^/]+)(?:\/(resolved|revoke|restore))?$/)
  if (permissionMatch) {
    const ns = decode(permissionMatch[1])
    const name = decode(permissionMatch[2])
    const sub = permissionMatch[3]
    rejectGrainUnsupported(config, 'manual authorizations and authorization previews', text(params.cluster), ns)
    const permission = agentPermissions.find((entry) => entry.metadata.namespace === ns && entry.metadata.name === name)
    if (!permission) fail(config, 404, `授权 ${name} 不存在`, 'NotFound')
    if (sub === 'resolved') {
      const fixture = agentPermissionResolved[name]
      if (fixture) return response(config, clone(fixture))
      const spec = record(permission.spec)
      return response(config, {
        objects: 0,
        namespaces: Array.isArray(spec.namespaces) ? spec.namespaces.length : 0,
        truncated: false,
        tools: Array.isArray(spec.tools) ? spec.tools : [],
        ...(Array.isArray(spec.operations) ? { operations: spec.operations } : {}),
        ...(spec.execution ? { execution: spec.execution } : {}),
        source: spec.source,
      })
    }
    if (sub === 'revoke') {
      if (method !== 'POST') fail(config, 405, '撤销仅支持 POST')
      // The baseline's phase is derived, so a revocation of it is recorded
      // beside the phase rather than in it: the platform's controller reads
      // that mark before it recomputes the field. The mock states the same
      // shape, because a fixture that only moved the phase would let the
      // console keep a button that cannot work on a real install.
      if (permission.spec.source === 'Baseline') {
        permission.metadata.annotations = {
          ...(permission.metadata.annotations || {}),
          'kubecube.io/agent-baseline-paused': 'true',
        }
      }
      permission.status = { ...permission.status, phase: 'Revoked' }
      return response(config, clone(permission))
    }
    if (sub === 'restore') {
      if (method !== 'POST') fail(config, 405, '恢复仅支持 POST')
      if (permission.spec.source !== 'Baseline') fail(config, 400, '只有资源组的基线授权可以被暂停或恢复')
      const annotations = { ...(permission.metadata.annotations || {}) }
      delete annotations['kubecube.io/agent-baseline-paused']
      permission.metadata.annotations = annotations
      return response(config, clone(permission))
    }
    // A record no lifecycle pass has stamped is still revocable: the platform's
    // own handler refuses only a record that is already Revoked, and the console
    // states its buttons the same way.
    if (method === 'GET') return response(config, clone(permission))
    if (method === 'DELETE') {
      const idx = agentPermissions.indexOf(permission)
      agentPermissions.splice(idx, 1)
      return response(config, null)
    }
    fail(config, 501, `本地 mock 不支持授权 ${method} 操作`)
  }
  if (path === '/api/v1/cube/permissionrequests' && method === 'GET') {
    const ns = text(params.namespace)
    const phase = text(params.phase)
    rejectGrainUnsupported(config, 'permission requests and approvals', text(params.cluster), ns)
    // The list answers one view per request, not the bare object: the backend
    // derives "may this caller decide it?" from the scope a caller can grant, and
    // the console must read that verdict rather than re-deriving it. The mock
    // stands in for a tenant administrator, so every row in this namespace is
    // theirs to decide; the platform administrator's read-only view is what the
    // live acceptance run in the chart exercises.
    const items = agentPermissionRequests
      .filter((request) => (!ns || request.metadata.namespace === ns) && (!phase || request.status?.phase === phase))
      .map((request) => ({
        request: clone(request),
        access: 'decide',
        decidable: true,
        tenant: 'online-shop-tenant',
      }))
    return response(config, { items, total: items.length })
  }
  const permissionRequestMatch = path.match(/^\/api\/v1\/cube\/permissionrequests\/([^/]+)\/([^/]+)(?:\/(approve|reject|resolved))?$/)
  if (permissionRequestMatch) {
    const ns = decode(permissionRequestMatch[1])
    const name = decode(permissionRequestMatch[2])
    const action = permissionRequestMatch[3]
    rejectGrainUnsupported(config, 'permission requests and approvals', text(params.cluster), ns)
    const request = agentPermissionRequests.find((entry) => entry.metadata.namespace === ns && entry.metadata.name === name)
    if (!request) fail(config, 404, `权限申请 ${name} 不存在`, 'NotFound')
    if (action === 'approve') {
      if (method !== 'POST') fail(config, 405, '审批仅支持 POST')
      if (request.status?.phase !== 'Pending') fail(config, 409, `申请已处于 ${request.status?.phase} 阶段`)
      // The ledger records the second distinct approver; the requester never counts.
      const approvals = [...(request.status?.approvals || [])]
      if (approvals.some((approval) => approval.user === 'admin')) fail(config, 409, '同一审批人不能重复审批')
      approvals.push({ user: 'admin', at: new Date().toISOString() })
      const message = `已记录 ${approvals.length}/${request.status?.requiredApprovers || 1} 个审批，等待控制器推进`
      // The endpoint writes the ledger and nothing else; the phase stays Pending.
      request.status = { ...request.status, approvals, message }
      return agentReceipt(name, 'PermissionRequest', 'Pending', message)
    }
    if (action === 'reject') {
      if (method !== 'POST') fail(config, 405, '审批仅支持 POST')
      if (request.status?.phase !== 'Pending') fail(config, 409, `申请已处于 ${request.status?.phase} 阶段`)
      request.status = { ...request.status, phase: 'Rejected', message: text(data.message) || '审批人驳回' }
      return agentReceipt(name, 'PermissionRequest', 'Rejected')
    }
    if (path.endsWith('/resolved') && method === 'GET') {
      const resolved = agentPermissionRequestResolved[name]
      if (!resolved) fail(config, 404, `权限申请 ${name} 没有可解析的范围预览`, 'NotFound')
      return response(config, clone(resolved))
    }
    if (method === 'GET') {
      return response(config, {
        request: clone(request),
        access: 'decide',
        decidable: true,
        tenant: 'online-shop-tenant',
      })
    }
    fail(config, 501, `本地 mock 不支持权限申请 ${method} 操作`)
  }
  if (path === '/api/v1/cube/changerequests' && method === 'GET') {
    const ns = text(params.namespace)
    rejectGrainUnsupported(config, 'change requests', text(params.cluster), ns)
    const caller = mockModificationUser()
    const items = agentChangeRequests
      .filter((entry) => !ns || entry.metadata.namespace === ns)
      .map((entry) => ({
        ...entry,
        canApprove:
          entry.status?.phase === 'Pending' &&
          !!entry.status.requester &&
          entry.status.requester !== caller &&
          !entry.status.approvals?.some((a) => a.user === caller),
      }))
    return response(config, { items: clone(items), total: items.length })
  }
  const changeRequestMatch = path.match(/^\/api\/v1\/cube\/changerequests\/([^/]+)\/([^/]+)(?:\/(approve|reject|land|cancel))?$/)
  if (changeRequestMatch) {
    const ns = decode(changeRequestMatch[1])
    const name = decode(changeRequestMatch[2])
    const action = changeRequestMatch[3]
    rejectGrainUnsupported(config, 'change requests', text(params.cluster), ns)
    const change = agentChangeRequests.find((entry) => entry.metadata.namespace === ns && entry.metadata.name === name)
    if (!change) fail(config, 404, `变更单 ${name} 不存在`, 'NotFound')
    if (method !== 'POST' && action) fail(config, 405, '变更单操作仅支持 POST')
    if (action === 'approve') {
      if (change.status?.phase !== 'Pending') fail(config, 409, `变更单已处于 ${change.status?.phase} 阶段`)
      const approvals = [...(change.status?.approvals || [])]
      if (approvals.some((approval) => approval.user === 'admin')) fail(config, 409, '同一审批人不能重复审批')
      approvals.push({ user: 'admin', at: new Date().toISOString() })
      const message = `已记录 ${approvals.length}/${change.status?.requiredApprovers || 2} 个审批，等待控制器推进`
      // Same ledger rule as the permission request: the endpoint never advances
      // the phase. The test asserting ['Pending','Accepted'] covers both sides.
      const reached = approvals.length >= (change.status?.requiredApprovers || 2)
      const phase = reached ? 'Accepted' : 'Pending'
      change.status = { ...change.status, phase, approvals, message }
      return agentReceipt(name, 'ChangeRequest', phase, message)
    }
    if (action === 'reject') {
      if (change.status?.phase !== 'Pending') fail(config, 409, `变更单已处于 ${change.status?.phase} 阶段`)
      change.status = { ...change.status, phase: 'Rejected', message: text(data.message) || '审批人驳回' }
      return agentReceipt(name, 'ChangeRequest', 'Rejected')
    }
    if (action === 'land') {
      if (change.status?.phase !== 'Accepted') fail(config, 409, `只有 Accepted 的变更单可以落地（当前 ${change.status?.phase}）`)
      change.status = { ...change.status, phase: 'Applied', landedBy: 'admin' }
      return agentReceipt(name, 'ChangeRequest', 'Applied')
    }
    if (action === 'cancel') {
      change.status = { ...change.status, phase: 'Cancelled' }
      return agentReceipt(name, 'ChangeRequest', 'Cancelled')
    }
    if (method === 'GET') return response(config, clone(change))
    fail(config, 501, `本地 mock 不支持变更单 ${method} 操作`)
  }

  // Modification requests: owner consent, then target-scope authority approval;
  // the final approval performs the one bound member write. Every answer is a
  // server-derived view and mutations change the seeded record in place.
  if (path === '/api/v1/cube/modificationrequests' && method === 'GET') {
    const ns = text(params.namespace)
    const phase = text(params.phase)
    rejectGrainUnsupported(config, 'modification requests and approvals', text(params.cluster), ns)
    const role = mockModificationRole()
    const caller = mockModificationUser()
    const items = agentModificationRequests
      .filter((request) => (!ns || request.metadata.namespace === ns) && (!phase || (request.status?.phase || 'PendingUser') === phase))
      .map((request) => modificationViewOf(request, role, caller))
      .filter((entry) => entry.visible)
      .map((entry) => clone(entry.view))
    return response(config, { items, total: items.length })
  }

  if (path === '/api/v1/cube/changeapprovalpolicies') {
    if (method !== 'GET') fail(config, 501, `本地 mock 不支持变更单审批策略集合 ${method} 操作`)
    return response(config, { items: clone(agentChangeApprovalPolicies), total: agentChangeApprovalPolicies.length })
  }
  const changeApprovalPolicyMatch = path.match(/^\/api\/v1\/cube\/changeapprovalpolicies\/([^/]+)$/)
  if (changeApprovalPolicyMatch) {
    const policyName = decode(changeApprovalPolicyMatch[1])
    if (policyName !== 'platform') {
      fail(config, 404, 'the change approval policy is a singleton named "platform"', 'NotFound')
    }
    if (method === 'GET') {
      const existing = agentChangeApprovalPolicies.find((entry) => entry.metadata.name === 'platform')
      if (existing) return response(config, clone(existing))
      return response(config, {
        apiVersion: 'app.kubecube.io/v1',
        kind: 'ChangeApprovalPolicy',
        metadata: { name: 'platform', namespace: 'kubecube-system' },
        spec: { requiredApprovers: { dev: 0, staging: 1, prod: 2 } },
      })
    }
    if (!mockPlatformAdmin()) fail(config, 403, '只有平台管理员可以修改变更单审批人数', 'Forbidden')
    if (method === 'DELETE') {
      const index = agentChangeApprovalPolicies.findIndex((entry) => entry.metadata.name === 'platform')
      if (index < 0) fail(config, 404, '变更单审批策略尚未配置', 'NotFound')
      agentChangeApprovalPolicies.splice(index, 1)
      return response(config, { deleted: true, name: 'platform' })
    }
    if (method !== 'PUT') fail(config, 501, `本地 mock 不支持变更单审批策略 ${method} 操作`)
    const spec = validateChangeApprovalPolicySpec(record(data).spec)
    if (!spec) fail(config, 400, '变更单审批人数必须是 0 到 5 的整数')
    let policy = agentChangeApprovalPolicies.find((entry) => entry.metadata.name === 'platform')
    if (!policy) {
      policy = {
        apiVersion: 'app.kubecube.io/v1',
        kind: 'ChangeApprovalPolicy',
        metadata: {
          name: 'platform',
          namespace: 'kubecube-system',
          uid: `change-approval-platform-${Date.now().toString(36)}`,
          creationTimestamp: new Date().toISOString(),
        },
        spec,
      }
      agentChangeApprovalPolicies.push(policy)
    } else {
      policy.spec = spec
    }
    return response(config, clone(policy))
  }
  if (path === '/api/v1/cube/modificationapprovalpolicies') {
    const role = mockModificationRole()
    const caller = mockModificationUser()
    if (method === 'GET') {
      const items = agentModificationPolicies
        .filter((policy) => modificationPolicyCanManage(policy, role, caller))
        .map((policy) => clone(policy))
      return response(config, { items, total: items.length })
    }
    if (method === 'POST') {
      const validated = validateModificationPolicySpec(data.spec)
      if ('error' in validated) fail(config, 400, validated.error)
      if (!modificationPolicyCanManage({ metadata: { name: '' }, spec: validated.spec }, role, caller)) {
        fail(config, 403, `当前 mock 身份无权管理${MODIFICATION_POLICY_SCOPE_TEXT[validated.spec.scope]}策略。`, 'Forbidden')
      }
      const nextSpec = validated.spec
      const identity = modificationPolicyIdentity(nextSpec)
      if (agentModificationPolicies.some((policy) => modificationPolicyIdentity(policy.spec) === identity)) {
        fail(config, 409, `该范围（${MODIFICATION_POLICY_SCOPE_TEXT[nextSpec.scope]}）已存在策略，请直接编辑或先删除。`)
      }
      const name = mockModificationPolicyName(nextSpec.scope, modificationPolicyKey(nextSpec))
      const policy: AgentModificationPolicy = {
        apiVersion: 'app.kubecube.io/v1',
        kind: 'ModificationApprovalPolicy',
        metadata: {
          name,
          namespace: MODIFICATION_POLICY_NAMESPACE,
          uid: `policy-${name}-uid`,
          creationTimestamp: new Date().toISOString(),
          resourceVersion: '1',
        },
        spec: nextSpec,
      }
      agentModificationPolicies.push(policy)
      return response(config, clone(policy))
    }
    fail(config, 501, `本地 mock 不支持策略 ${method} 操作`)
  }

  const modificationPolicyMatch = path.match(/^\/api\/v1\/cube\/modificationapprovalpolicies\/([^/]+)$/)
  if (modificationPolicyMatch) {
    const name = decode(modificationPolicyMatch[1])
    const role = mockModificationRole()
    const caller = mockModificationUser()
    const index = agentModificationPolicies.findIndex((policy) => policy.metadata.name === name)
    if (index < 0) fail(config, 404, `修改策略 ${name} 不存在`, 'NotFound')
    const existing = agentModificationPolicies[index]
    if (method === 'PUT') {
      if (!modificationPolicyCanManage(existing, role, caller)) {
        fail(config, 403, `当前 mock 身份无权管理${MODIFICATION_POLICY_SCOPE_TEXT[existing.spec.scope]}策略。`, 'Forbidden')
      }
      const validated = validateModificationPolicySpec(data.spec)
      if ('error' in validated) fail(config, 400, validated.error)
      const nextSpec = validated.spec
      if (modificationPolicyIdentity(nextSpec) !== modificationPolicyIdentity(existing.spec)) {
        fail(config, 400, '策略的范围与对象身份不可更改；如需覆盖其他对象，请新建策略。')
      }
      const updated: AgentModificationPolicy = {
        ...existing,
        metadata: {
          ...existing.metadata,
          resourceVersion: String(Number(existing.metadata.resourceVersion || 0) + 1),
        },
        spec: nextSpec,
      }
      agentModificationPolicies[index] = updated
      return response(config, clone(updated))
    }
    if (method === 'DELETE') {
      if (!modificationPolicyCanManage(existing, role, caller)) {
        fail(config, 403, `当前 mock 身份无权管理${MODIFICATION_POLICY_SCOPE_TEXT[existing.spec.scope]}策略。`, 'Forbidden')
      }
      agentModificationPolicies.splice(index, 1)
      return response(config, { deleted: true, name: existing.metadata.name })
    }
    fail(config, 405, '策略仅支持 PUT 或 DELETE 操作')
  }

  const modificationMatch = path.match(
    /^\/api\/v1\/cube\/modificationrequests\/([^/]+)\/([^/]+)(?:\/(consent|approve|reject|cancel|technical))?$/,
  )
  if (modificationMatch) {
    const ns = decode(modificationMatch[1])
    const name = decode(modificationMatch[2])
    const action = modificationMatch[3]
    rejectGrainUnsupported(config, 'modification requests and approvals', text(params.cluster), ns)
    const index = agentModificationRequests.findIndex((entry) => entry.metadata.namespace === ns && entry.metadata.name === name)
    if (index < 0) fail(config, 404, `修改申请 ${name} 不存在`, 'NotFound')
    const request = agentModificationRequests[index]
    const role = mockModificationRole()
    const caller = mockModificationUser()
    const currentView = () => modificationViewOf(request, role, caller)
    const respondWithView = () => {
      const { view, visible } = currentView()
      if (!visible) fail(config, 403, '当前身份与该修改申请无关，不能查看该修改申请。', 'Forbidden')
      return response(config, clone(view))
    }

    if (action === 'technical') {
      if (method !== 'GET') fail(config, 405, '技术快照仅支持 GET 读取')
      const { visible } = currentView()
      if (!visible) fail(config, 403, '当前身份与该修改申请无关，不能查看技术详情。', 'Forbidden')
      const technical = agentModificationTechnicals[`${ns}/${name}`]
      if (!technical) fail(config, 409, '该修改申请没有可用的只读技术快照。')
      return response(config, clone(technical))
    }
    if (!action) {
      if (method !== 'GET') fail(config, 405, '修改申请仅支持 GET 读取')
      const { view, visible } = currentView()
      if (!visible) fail(config, 403, '当前身份与该修改申请无关，不能查看该修改申请。', 'Forbidden')
      return response(config, clone(view))
    }
    if (method !== 'POST') fail(config, 405, '修改申请操作仅支持 POST')
    if (request.status?.defaultApproval) {
      fail(config, 409, '该修改申请已由会话默认审批策略通过，无需人工同意、审批、拒绝或取消。')
    }

    const now = new Date().toISOString()
    const messageText = text(data.message)
    if (Array.from(messageText).length > 500) fail(config, 400, '说明不能超过 500 个字符。')
    const status = request.status || {}
    const phase = status.phase || 'PendingUser'
    const required = Math.max(1, status.requiredAuthorityApprovers ?? 1)
    const digest = request.spec.requestDigest

    if (action === 'consent') {
      const decision = text(data.decision)
      if (decision !== 'approve' && decision !== 'reject') fail(config, 400, '所有者决定必须是 approve 或 reject。')
      if (phase !== 'PendingUser') fail(config, 409, `申请当前处于 ${phase} 阶段，只有待所有者同意时才能记录所有者决定。`)
      if ((status.owner || '') !== caller) fail(config, 403, '只有会话所有者本人可以记录同意或拒绝。', 'Forbidden')
      if (status.consent) fail(config, 409, '所有者同意已经记录，不能重复提交。')
      const consent: AgentConsentRecord = {
        user: caller,
        decision,
        at: now,
        digest,
        ...(messageText ? { message: messageText } : {}),
      }
      if (decision === 'reject') {
        request.status = {
          ...status,
          phase: 'Rejected',
          consent,
          message: messageText || '会话所有者拒绝了该修改申请。',
        }
      } else {
        const approvals: AgentApprovalRecord[] = [...(status.approvals || []), { user: caller, at: now, digest }]
        if (approvals.length >= required) {
          request.status = { ...status, consent }
          completeModificationExecution(request, caller, approvals, now)
        } else {
          request.status = {
            ...status,
            phase: 'PendingAuthority',
            consent,
            approvals,
            escalation: { reason: 'QuorumNotMet', at: now },
            message: `所有者已同意并计入 ${approvals.length}/${required} 位审批；还需 ${required - approvals.length} 位管理员审批，最后一位审批人将立即执行一次绑定写入。`,
          }
        }
      }
      return respondWithView()
    }

    if (action === 'approve') {
      if (phase === 'PendingUser') fail(config, 409, '会话所有者尚未同意；管理员不能先于所有者审批。')
      if (phase !== 'PendingAuthority') fail(config, 409, `申请当前处于 ${phase} 阶段，不能审批。`)
      if (!status.consent || status.consent.decision !== 'approve') fail(config, 409, '会话所有者尚未同意；管理员不能审批。')
      const relation = modificationRelationshipOf(request, role, caller)
      if (!relation.governs) {
        const message =
          relation.isPlatform && relation.scope.tenant
            ? `平台管理员对租户 ${relation.scope.tenant} 的修改申请仅可只读查看，不能审批。`
            : '当前身份不是该申请的目标范围管理员，不能审批。'
        fail(config, 403, message, 'Forbidden')
      }
      const approvals: AgentApprovalRecord[] = [...(status.approvals || [])]
      let approver = caller
      if (approvals.some((approval) => approval.user === caller)) {
        // The mock signs in as one account, which may be both the owner and the
        // target authority. The owner's recorded consent already counts as one
        // approval, so let this click stand in for the remaining distinct
        // authority: record it under a deterministic authority name so the
        // ledger shows two approvers and the write runs as that authority.
        // The live E2E proves distinctness with two real accounts.
        approver = MODIFICATION_AUTHORITY_ALIASES.find((alias) => !approvals.some((approval) => approval.user === alias)) || ''
        if (!approver) fail(config, 409, '该申请已记录足够的审批人，不能重复审批。')
      }
      approvals.push({ user: approver, at: now, digest })
      if (approvals.length >= required) {
        completeModificationExecution(request, approver, approvals, now)
      } else {
        request.status = {
          ...status,
          phase: 'PendingAuthority',
          approvals,
          message: `已记录 ${approvals.length}/${required} 位管理员审批；还需 ${required - approvals.length} 位管理员审批，最后一位审批人将立即执行一次绑定写入。`,
        }
      }
      return respondWithView()
    }

    if (action === 'reject') {
      const relation = modificationRelationshipOf(request, role, caller)
      if (phase === 'PendingUser') {
        if (!relation.isOwner) fail(config, 403, '只有会话所有者可以在管理员审批前拒绝该申请。', 'Forbidden')
        request.status = {
          ...status,
          phase: 'Rejected',
          consent: {
            user: caller,
            decision: 'reject',
            at: now,
            digest,
            ...(messageText ? { message: messageText } : {}),
          },
          message: messageText || '会话所有者拒绝了该修改申请。',
        }
      } else if (phase === 'PendingAuthority') {
        if (!relation.governs) {
          const message =
            relation.isPlatform && relation.scope.tenant
              ? `平台管理员对租户 ${relation.scope.tenant} 的修改申请仅可只读查看，不能拒绝。`
              : '只有目标范围管理员可以拒绝该修改申请。'
          fail(config, 403, message, 'Forbidden')
        }
        request.status = {
          ...status,
          phase: 'Rejected',
          message: messageText || '目标范围管理员拒绝了该修改申请。',
        }
      } else {
        fail(config, 409, `申请当前处于 ${phase} 阶段，不能拒绝。`)
      }
      return respondWithView()
    }

    if (action === 'cancel') {
      if (phase !== 'PendingUser' && phase !== 'PendingAuthority') {
        fail(config, 409, `申请当前处于 ${phase} 阶段，不能取消。`)
      }
      const relation = modificationRelationshipOf(request, role, caller)
      const allowed = relation.isOwner || (phase === 'PendingAuthority' && relation.governs)
      if (!allowed) fail(config, 403, '只有会话所有者或目标范围管理员可以取消该申请。', 'Forbidden')
      request.status = {
        ...status,
        phase: 'Cancelled',
        message: messageText || '修改申请已在执行前被撤回。',
      }
      return respondWithView()
    }

    fail(config, 501, `本地 mock 不支持修改申请操作 ${action}`)
  }

  if (path === '/api/v1/cube/extend/configmap/kubecube-auth-config') return response(config, {})
  if (path === '/api/v1/cube/clusters/capabilities')
    return response(config, { pushAvailable: true, defaultMode: 'push', namespaceGrainAvailable: true })
  if (path === '/api/v1/cube/clusters/add' && method === 'POST') {
    if (clusters.some((item) => item.clusterName === text(data.clusterName))) fail(config, 409, '集群标识已存在，请更换标识。')
    if (data.accessScope === 'namespace' && !text(data.managedNamespace).trim()) fail(config, 400, '请输入目标命名空间。')
    return response(config, { message: 'success' })
  }
  const clusterRetry = path.match(/^\/api\/v1\/cube\/clusters\/([^/]+)\/retry$/)
  if (clusterRetry && method === 'POST') {
    const item = clusters.find((c) => c.clusterName === decode(clusterRetry[1]))
    if (!item) fail(config, 404, `集群 ${decode(clusterRetry[1])} 不存在`)
    item.status = 'processing'
    item.statusReason = 'manual retry requested; re-running the takeover'
    return response(config, { message: 'success' })
  }
  const clusterRemove = path.match(/^\/api\/v1\/cube\/clusters\/([^/]+)$/)
  if (clusterRemove && method === 'DELETE') {
    const name = decode(clusterRemove[1])
    const idx = clusters.findIndex((c) => c.clusterName === name)
    if (idx < 0) fail(config, 404, `集群 ${name} 不存在`)
    if (clusters[idx].clusterName === 'pivot-cluster') fail(config, 400, '管控集群的记录不能移除')
    clusters.splice(idx, 1)
    return response(config, { message: 'success' })
  }
  if (path === '/api/v1/cube/clusters/info' || path === '/api/v1/cube/clusters/namespaces')
    return response(config, { items: clusters, total: clusters.length })
  if (path === '/api/v2/logseer/extends/logconfigs') {
    if (method !== 'GET') fail(config, 501, '本地 mock 仅支持 GET 日志任务列表')
    const cluster = text(params.cluster)
    const namespace = text(params.namespace)
    const filterby = text(params.filterby) || 'name'
    const filter = text(params.filtervalue).toLowerCase()
    const all = logConfigItems.filter((item) => {
      if (cluster && item.cluster !== cluster) return false
      if (namespace && item.namespace !== namespace) return false
      return !filter || text(item[filterby]).toLowerCase().includes(filter)
    })
    const sortby = text(params.sortby)
    if (sortby) {
      const key = sortby === 'metadata.name' ? 'name' : sortby === 'metadata.creationTimestamp' ? 'createTime' : sortby
      all.sort((left, right) => text(left[key]).localeCompare(text(right[key])))
      if (!(params.asc === true || text(params.asc) === 'true')) all.reverse()
    }
    const offset = Math.max(0, Number(params.offset) || 0)
    const limit = Math.max(1, Number(params.limit) || 10)
    return response(config, { items: clone(all.slice(offset, offset + limit)), total: all.length })
  }
  const logConfigMatch = path.match(/^\/api\/v2\/logseer\/extends\/clusters\/([^/]+)\/namespaces\/([^/]+)\/logconfigs(?:\/([^/]+))?$/)
  if (logConfigMatch) {
    const cluster = decode(logConfigMatch[1])
    const namespace = decode(logConfigMatch[2])
    const name = decode(logConfigMatch[3])
    const isCollection = !name
    if (method === 'POST' && isCollection) {
      const dto = record(data)
      const configName = text(dto.name)
      if (!configName) fail(config, 400, '日志任务名称不能为空')
      if (logConfigItems.some((item) => item.name === configName && item.cluster === cluster && item.namespace === namespace))
        fail(config, 409, `日志任务 ${configName} 已存在`)
      const now = new Date().toISOString()
      const created = { ...clone(dto), name: configName, cluster, namespace, createTime: now, updateTime: now }
      logConfigItems.push(created)
      return response(config, clone(created))
    }
    const index = logConfigItems.findIndex((item) => item.name === name && item.cluster === cluster && item.namespace === namespace)
    if (method === 'GET' && !isCollection) {
      if (index < 0) fail(config, 404, `日志任务 ${name} 不存在`, 'NotFound')
      return response(config, clone(logConfigItems[index]))
    }
    if (method === 'PUT' && !isCollection) {
      if (index < 0) fail(config, 404, `日志任务 ${name} 不存在`, 'NotFound')
      const current = logConfigItems[index]!
      const updated = {
        ...clone(record(data)),
        name,
        cluster,
        namespace,
        createTime: current.createTime,
        updateTime: new Date().toISOString(),
      }
      logConfigItems[index] = updated
      return response(config, clone(updated))
    }
    if (method === 'DELETE' && !isCollection) {
      if (index < 0) fail(config, 404, `日志任务 ${name} 不存在`, 'NotFound')
      logConfigItems.splice(index, 1)
      return response(config, null)
    }
    fail(config, 501, `本地 mock 不支持日志任务 ${method} 操作`)
  }
  if (path === '/api/v1/cube/audit/enabled' || path === '/api/v1/audit/enabled') return response(config, true)
  if (path === '/api/v1/cube/audit') return response(config, { items: auditItems, total: auditItems.length })
  if (path === '/api/v1/audit/export' || path === '/api/v1/audit') {
    const startTime = Number(params.startTime) || 0
    const endTime = Number(params.endTime) || Number.MAX_SAFE_INTEGER
    const filtered = auditItems
      .filter((item) => {
        const eventTime = Date.parse(item.timestamp) / 1000
        if (eventTime < startTime || eventTime > endTime) return false
        if (params.userName && !item.user.toLowerCase().includes(text(params.userName).toLowerCase())) return false
        if (params.sourceIpAddress && !item.sourceIp.includes(text(params.sourceIpAddress))) return false
        if (params.resourceName && !text(item.resourceName).toLowerCase().includes(text(params.resourceName).toLowerCase())) return false
        if (params.eventName && !text(item.action).toLowerCase().includes(text(params.eventName).toLowerCase())) return false
        if (params.eventRequestId && item.id !== params.eventRequestId) return false
        if (
          ['requestId', 'tool', 'sessionUID', 'groupUID', 'terminalSession'].some((key) => params[key] && record(item)[key] !== params[key])
        )
          return false
        if (params.responseClass && item.status !== params.responseClass) return false
        if (params.responseStatus !== undefined && String(params.responseStatus) !== (item.status === 'success' ? '200' : '500'))
          return false
        return true
      })
      .sort((a, b) => (params.sortAsc === true ? 1 : -1) * (Date.parse(a.timestamp) - Date.parse(b.timestamp)))
    if (path === '/api/v1/audit/export') {
      if (params.preview) return response(config, { total: filtered.length, exported: filtered.length, limit: 10000, truncated: false })
      const csv = [
        'id,user,action,resourceType,resourceName,status,timestamp',
        ...filtered.map((item) =>
          [item.id, item.user, item.action, item.resourceType, item.resourceName, item.status, item.timestamp].join(','),
        ),
      ].join('\n')
      return response(config, new Blob([csv], { type: 'text/csv;charset=utf-8' }))
    }
    const page = Math.max(1, Number(params.page) || 1)
    const size = Math.max(1, Number(params.size) || 20)
    return response(config, { items: filtered.slice((page - 1) * size, page * size), total: filtered.length })
  }
  if (path.includes('/dashboards/')) {
    return response(config, {
      apiVersion: 'monitoring.kubecube.io/v1',
      kind: 'Dashboard',
      metadata: { name: path.split('/').at(-1) || 'mock-dashboard' },
      spec: {
        title: '空间资源概览',
        selectshowable: 'true',
        variables: [{ query: { name: 'instance', label: '实例', request: 'label_values(up, instance)' } }],
        rows: [
          {
            name: '核心指标',
            panels: [
              {
                singleStat: {
                  title: 'CPU 使用',
                  span: 3,
                  unit: 'cores',
                  targets: [
                    {
                      prometheus: { query: 'sum(rate(container_cpu_usage_seconds_total{instance=~"$instance"}[5m]))', legend: 'CPU 使用' },
                    },
                  ],
                },
              },
              {
                graph: {
                  title: 'CPU 使用趋势',
                  span: 9,
                  axes: { y: { unit: 'cores' } },
                  targets: [
                    {
                      prometheus: { query: 'sum(rate(container_cpu_usage_seconds_total{instance=~"$instance"}[5m]))', legend: 'CPU 使用' },
                    },
                  ],
                },
              },
              {
                table: {
                  title: '容器资源概览',
                  span: 12,
                  styles: [{ unit: 'cores', pattern: 'Value #A', alias: 'CPU' }],
                  targets: [
                    { prometheus: { query: 'sum(rate(container_cpu_usage_seconds_total{instance=~"$instance"}[5m]))', legend: 'CPU' } },
                  ],
                },
              },
            ],
          },
        ],
      },
    })
  }
  if (path === '/api/v1/series')
    return response(config, { status: 'success', data: [{ instance: 'pivot-cluster' }, { instance: 'production-shanghai' }] })
  if (path.includes('/query_range')) {
    const end = Math.floor(Date.now() / 1000)
    const values = Array.from({ length: 24 }, (_, index) => [end - (23 - index) * 300, String(45 + Math.sin(index / 2.5) * 16 + index / 3)])
    return response(config, { status: 'success', data: { resultType: 'matrix', result: [{ metric: { resource: 'CPU' }, values }] } })
  }
  if (path.includes('/query'))
    return response(config, {
      status: 'success',
      data: { resultType: 'vector', result: [{ metric: {}, value: [Date.now() / 1000, '0.68'] }] },
    })
  if (path === '/api/v1/logseer/extends/elasticsearch/availableFields') {
    if (method !== 'GET') fail(config, 501, '本地 mock 仅支持 GET 可用日志字段')
    return response(config, {
      availableFields: ['message', 'hostname', 'namespace', 'cluster_name', 'pod_name', 'container_name', 'logconfig'],
    })
  }
  if (path === '/api/v1/logseer/extends/elasticsearch/suggestions') {
    if (method !== 'POST') fail(config, 501, '本地 mock 仅支持 POST 日志字段建议')
    const field = text(data.field)
    return response(config, { suggestions: field ? [`${field}-value`] : [] })
  }
  if (path === '/api/v1/logseer/extends/elasticsearch/_search') {
    if (method !== 'POST') fail(config, 501, '本地 mock 仅支持 POST 日志查询')
    return response(config, {
      items: Array.from({ length: 20 }, (_, i) => ({
        timestamp: new Date(Date.now() - i * 5000).toISOString(),
        level: i % 6 === 0 ? 'ERROR' : 'INFO',
        message:
          i % 6 === 0 ? 'upstream request timeout, retrying request' : `request completed status=200 duration=${12 + i}ms path=/api/orders`,
        pod: `order-service-${i % 4}`,
        container: 'app',
      })),
      total: 2458,
    })
  }
  if (path.includes('/pvcworkloads/')) {
    const pvcName = pathPart(path, /\/pvcworkloads\/([^/]+)/)
    const pods = (resources.pods || []).filter((pod) => {
      const volumes = record(pod.spec).volumes
      return Array.isArray(volumes) && volumes.some((volume) => record(record(volume).persistentVolumeClaim).claimName === pvcName)
    })
    return response(config, { pods: pods.map((pod) => ({ ...pod, reason: 'Running' })), total: pods.length })
  }
  if (path.includes('/externalAccess/')) {
    const serviceName = pathPart(path, /\/externalAccess\/([^/]+)/)
    const service = (resources.services || []).find((item) => resourceName(item) === serviceName)
    if (!service) fail(config, 404, `Service ${serviceName} 不存在`, 'NotFound')
    const spec = record(service.spec)
    const ports = Array.isArray(spec.ports) ? spec.ports.map(record) : []
    if (method === 'GET')
      return response(
        config,
        ports.map((port) => ({
          protocol: port.protocol || 'TCP',
          servicePort: port.port,
          servicePortName: port.name,
          ...(port.nodePort ? { externalPort: port.nodePort } : {}),
        })),
      )
    if (method === 'POST') {
      const externalPorts = Array.isArray(data) ? data.map(record) : []
      spec.ports = ports.map((port) => {
        const external = externalPorts.find(
          (item) => item.protocol === (port.protocol || 'TCP') && Number(item.servicePort) === Number(port.port),
        )
        if (!external) return port
        const { nodePort: _nodePort, ...withoutNodePort } = port
        return external.externalPort ? { ...withoutNodePort, nodePort: Number(external.externalPort) } : withoutNodePort
      })
      service.spec = spec
      return response(config, data)
    }
    fail(config, 501, `本地 mock 不支持外部端口 ${method} 操作`)
  }
  if (method === 'POST' && path.endsWith('/yaml/deploy')) {
    if (!Array.isArray(data.objects) || !data.objects.length) fail(config, 400, '请提供待创建对象')
    for (const raw of data.objects) {
      const item = normalizeResource(raw)
      const definition = resourceConfigs.find(
        (c) => c.kind === item.kind && (c.group ? c.group + '/' + c.version : c.version) === item.apiVersion,
      )
      if (!definition) fail(config, 400, '当前模拟环境不支持此资源类型')
      if (!item.metadata.name || (definition.namespaced && !item.metadata.namespace)) fail(config, 400, '名称或空间缺失')
      const collection = resources[definition.key] ?? []
      if (collection.some((row) => row.metadata.name === item.metadata.name && row.metadata.namespace === item.metadata.namespace))
        fail(config, 409, item.metadata.name + ' 已存在')
      if (String(params.dryRun) !== 'true') resources[definition.key] = [...collection, item]
    }
    return response(config, null)
  }
  if (path.includes('/logs/')) {
    const podName = decode(path.split('/').at(-1) || '')
    const pod = (resources.pods || []).find((item) => resourceName(item) === podName)
    const spec = record(pod?.spec)
    const containers = [
      ...(Array.isArray(spec.containers) ? spec.containers.map(record) : []),
      ...(Array.isArray(spec.initContainers) ? spec.initContainers.map(record) : []),
    ]
    const requested = String(record(config.params).containerName || '')
    const containerName = containers.some((item) => item.name === requested) ? requested : String(containers[0]?.name || requested || 'app')
    const previous = String(record(config.params).previous) === 'true'
    const count = Math.min(200, Math.max(1, Math.abs(Number(record(config.params).offsetFrom) || 30)))
    const timestamp = new Date().toISOString()
    return response(config, {
      info: {
        podName,
        containerName,
        fromDate: timestamp,
        toDate: timestamp,
        truncated: false,
      },
      selection: {
        referencePoint: { timestamp: 'newest', lineNum: 0 },
        offsetFrom: -count,
        offsetTo: 0,
        logFilePosition: 'end',
      },
      logs: Array.from({ length: count }, (_, index) => ({
        timestamp: new Date(1700000000000 + index * 1000).toISOString(),
        content: `INFO ${previous ? 'previous ' : ''}container=${containerName} request completed id=req_${index + 1} status=200`,
      })),
    })
  }
  if (method === 'POST' && path.endsWith('/eviction')) {
    const podName = decode(path.split('/').at(-2))
    const namespace = namespaceFromResourcePath(path)
    const pods = (resources.pods ||= [])
    const index = pods.findIndex((item) => resourceName(item) === podName && (!namespace || item.metadata.namespace === namespace))
    if (index < 0) fail(config, 404, `Pod ${podName} 不存在`, 'NotFound')
    pods.splice(index, 1)
    return response(config, { apiVersion: 'policy/v1', kind: 'Eviction', metadata: { name: podName, namespace } }, 201)
  }

  const key = resourceKey(path)
  if (key) {
    const collection = resources[key] || (resources[key] = [])
    const cluster = clusterFromPath(path)
    const namespace = namespaceFromResourcePath(path)
    const scoped = collection.filter((item) => {
      if (namespace && item.metadata.namespace !== namespace) return false
      if (key === 'resourcequotas' && cluster && record(item).cluster !== cluster) return false
      return true
    })
    const name = decode(path.split('/').pop())
    const isCollection = name === key
    const matches = (item: KubeResource) =>
      resourceName(item) === name &&
      (!namespace || item.metadata.namespace === namespace) &&
      (key !== 'resourcequotas' || !cluster || record(item).cluster === cluster)
    if (method === 'GET') {
      if (!isCollection) {
        const item = scoped.find(matches)
        if (!item) fail(config, 404, `${name} 不存在`, 'NotFound')
        return response(config, item)
      }
      return response(config, paginate(scoped, params))
    }
    if (method === 'POST' && isCollection) {
      const item = normalizeResource({
        ...data,
        ...(cluster && key === 'resourcequotas' ? { cluster } : {}),
        metadata: { ...record(data.metadata), ...(namespace ? { namespace: record(data.metadata).namespace || namespace } : {}) },
      })
      if (!resourceName(item)) fail(config, 400, `${key} 资源名称不能为空`)
      if (
        collection.some(
          (existing) =>
            resourceName(existing) === resourceName(item) &&
            (!namespace || existing.metadata.namespace === namespace) &&
            (key !== 'resourcequotas' || record(existing).cluster === cluster),
        )
      )
        fail(config, 409, `${resourceName(item)} 已存在`)
      if (params.dryRun !== 'All') collection.push(item)
      return response(config, item)
    }
    if ((method === 'PUT' || method === 'PATCH') && !isCollection) {
      const index = collection.findIndex(matches)
      if (index < 0) fail(config, 404, `${name} 不存在`, 'NotFound')
      const current = collection[index]
      const updated =
        method === 'PATCH'
          ? normalizeResource(merge(current, data))
          : normalizeResource({
              ...data,
              ...(cluster && key === 'resourcequotas' ? { cluster } : {}),
              metadata: {
                ...record(current?.metadata),
                ...record(data.metadata),
                name,
                uid: record(current?.metadata).uid,
                creationTimestamp: record(current?.metadata).creationTimestamp,
              },
            })
      collection[index] = touch(updated)
      return response(config, updated)
    }
    if (method === 'DELETE' && !isCollection) {
      const index = collection.findIndex(matches)
      if (index < 0) fail(config, 404, `${name} 不存在`, 'NotFound')
      collection.splice(index, 1)
      return response(config, null)
    }
    fail(config, 501, `本地 mock 不支持 ${key} 的 ${method} 写操作`)
  }

  if (method !== 'GET') fail(config, 501, `本地 mock 暂不支持 ${method} ${path}`)
  return response(config, { items: [], total: 0 })
}
