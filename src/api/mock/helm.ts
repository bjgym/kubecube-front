import type {
  Catalog,
  Change,
  ChartEntry,
  Decision,
  Member,
  Operation,
  Permissions,
  Policy,
  Release,
  RepoInput,
  Repository,
  Resolved,
  SourceSelection,
  Values,
} from '../helm'

type Fail = (status: number, message: string) => never
interface Space {
  history: Map<string, Release[]>
  changes: Map<string, Change>
}
const spaces = new Map<string, Space>()
const now = (minutes = 0) => new Date(Date.now() - minutes * 60000).toISOString()
const flag = (key: string) => typeof window !== 'undefined' && window.localStorage.getItem('kubecube-mock-' + key) === '1'
let seq = 0
const nextID = () => `helm-${++seq}`

const projects = ['online-business', 'customer-growth', 'data-ai']
const fixtures: Repository[] = [
  { name: 'community', type: 'https', url: 'https://charts.example.com/community', enabled: true, projects, synced: true, updated: now(8) },
  {
    name: 'retail-services',
    type: 'git',
    url: 'https://git.example.com/retail/services.git',
    enabled: true,
    projects,
    synced: true,
    updated: now(12),
    credential: 'retail-git-reader',
  },
  {
    name: 'retail-oci',
    type: 'oci',
    url: 'oci://registry.example.com/retail/storefront',
    enabled: true,
    projects,
    synced: true,
    updated: now(25),
  },
  {
    name: 'retail-offline',
    type: 'offline',
    url: '',
    digest: 'sha256:' + '4d'.repeat(32),
    enabled: true,
    projects,
    synced: true,
    updated: now(42),
  },
]
const repositories = fixtures.map((r) => ({ ...r }))
let policy: Policy = { requireApproval: false, protectedNamespaces: ['prod', 'production', '*-prod'] }
function approval(namespace: string) {
  return (
    flag('helm-approval') ||
    policy.requireApproval ||
    policy.protectedNamespaces.some((p) => new RegExp('^' + p.replaceAll('*', '.*') + '$').test(namespace))
  )
}

async function adminResource(path: string[], method: string, body: unknown, fail: Fail) {
  const [, resource, name, command] = path
  if (resource === 'policy') {
    if (method === 'PUT') {
      const input = body as Policy
      if (!Array.isArray(input.protectedNamespaces) || input.protectedNamespaces.some((p) => !/^[a-z0-9*-]+$/.test(p)))
        return fail(400, '空间规则只支持名称与 * 通配符')
      policy = input
    }
    return policy
  }
  if (resource !== 'repositories') return fail(404, '未知管理操作')
  if (!name && method === 'GET') return { items: repositories }
  const input = body as RepoInput
  const test = name === 'test' && method === 'POST' && !command
  const repo = repositories.find((r) => r.name === (test ? input.name : name))
  if (method === 'PUT' || test) {
    if (!input.name || (!test && input.name !== name)) return fail(400, '仓库名称无效')
    if (repo && (repo.url !== input.url || repo.type !== input.type || input.data))
      return fail(409, '仓库地址、类型和离线包不可覆盖，请新增仓库')
    let digest = repo?.digest
    if (input.type === 'offline') {
      if (!repo) {
        if (!input.data?.startsWith('H4s')) return fail(400, '请选择有效的离线 Chart 包')
        const bytes = Uint8Array.from(atob(input.data), (ch) => ch.charCodeAt(0))
        if (bytes.length > 950 * 1024) return fail(400, '请选择 950 KiB 以内的离线包')
        const sum = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
        digest = 'sha256:' + Array.from(sum, (byte) => byte.toString(16).padStart(2, '0')).join('')
      }
      if (input.digest && input.digest !== digest) return fail(400, '离线包摘要不匹配')
    } else {
      const scheme = input.type === 'oci' ? 'oci://' : 'https://'
      if (!input.url?.startsWith(scheme) || /[@?#\s]/.test(input.url) || input.url.includes('unreachable'))
        return fail(400, '仓库连接失败，请检查地址和凭据')
    }
    if (!test) {
      const saved: Repository = {
        name: input.name,
        type: input.type,
        url: input.url,
        projects: input.projects,
        digest,
        credential: input.credential,
        enabled: input.enabled,
        synced: true,
        updated: now(),
      }
      if (repo) Object.assign(repo, saved)
      else repositories.push(saved)
    }
  } else if (!repo) return fail(404, '未找到仓库')
  else if (command === 'sync' && method === 'POST') Object.assign(repo, { updated: now(), synced: true })
  else if (method === 'DELETE') {
    if (repo.enabled || repo.projects?.length) return fail(409, '删除前请停用仓库并撤销全部项目授权')
    for (const space of spaces.values()) {
      if (
        [...space.history.values()].some((rows) => rows[0]?.source?.repo === name) ||
        [...space.changes.values()].some((c) => c.source?.repo === name && active(c))
      )
        return fail(409, '仍有实例或进行中的变更引用该仓库')
    }
    repositories.splice(repositories.indexOf(repo), 1)
  } else return fail(405, '不支持此操作')
  return { ok: true }
}

const head = 'a87ce9143d162109d783eff42e084eb83b0754ab'
const previous = '7db4e2af3d162109d783eff42e084eb83b0754ab'
const branches = new Map([
  ['main', head],
  ['release/1.8', previous],
  ['develop', 'c6c8e97b7e242109d783eff42e084eb83b0754ab'],
  ['docs', 'fe3225232e242109d783eff42e084eb83b0754ab'],
])
const tags = new Map([
  ['v1.8.2', head],
  ['v1.8.1', previous],
])
const chart = (name: string, version: string, appVersion: string, description: string, path = ''): ChartEntry => ({
  name,
  version,
  appVersion,
  description,
  path,
  valuesFiles: path ? ['values.yaml', 'values-dev.yaml', 'values-prod.yaml'] : [],
})
function catalog(repo: Repository, q: SourceSelection, fail: Fail): Catalog {
  switch (repo.type) {
    case 'git': {
      const ref = q.ref || 'main'
      const commit = q.refType === 'commit' ? ref : (q.refType === 'tag' ? tags : branches).get(ref)
      if (!commit || ![...branches.values()].includes(commit) || (q.commit && q.commit !== commit))
        return fail(409, '分支、标签或提交不存在，请重新选择')
      return {
        ref,
        commit,
        branches: [...branches.keys()],
        tags: [...tags.keys()],
        charts:
          commit === branches.get('docs')
            ? []
            : [
                chart('orders-api', '1.8.2', commit === previous ? '2.6.1' : '2.6.2', '订单服务', 'deploy/charts/orders-api'),
                chart('storefront', '1.6.0', '4.3.1', '商城门户', 'deploy/charts/storefront'),
                chart('payment', '0.9.0', '2.1.0', '支付服务', 'services/payment/helm'),
              ],
      }
    }
    case 'oci':
      return { charts: [chart(repo.url.split('/').at(-1) || 'storefront', '1.6.0', '4.3.1', '商城门户')] }
    case 'offline':
      return { charts: [chart('report-worker', '1.1.0', '1.7.0', '报表任务')] }
    default:
      return {
        charts: [
          chart('web-api', '2.5.0', '3.2.0', 'Web 应用服务'),
          chart('web-api', '2.4.1', '3.1.4', 'Web 应用服务'),
          chart('redis', '20.1.0', '7.4.0', '缓存服务'),
        ],
      }
  }
}

// Fixture keys are stable across requests, including the second commit at the same chart version.
const artifactKeys = new Map<string, string>()
function resolve(repo: Repository, q: SourceSelection, fail: Fail): Resolved & { appVersion: string } {
  const { ref, commit, charts } = catalog(repo, q, fail)
  const entry = charts?.find((c) => c.name === q.chart && c.version === q.version && c.path === (q.path || ''))
  if (!entry || (q.valuesFile && !entry.valuesFiles?.includes(q.valuesFile))) return fail(409, '无法校验所选 Chart、提交或 Values 文件')
  const key = JSON.stringify([repo.url, repo.name, commit, entry.path, entry.name, entry.version])
  if (!artifactKeys.has(key)) artifactKeys.set(key, 'sha256:' + (artifactKeys.size + 1).toString(16).padStart(64, '0'))
  const digest = repo.digest ?? artifactKeys.get(key)
  if (q.digest && q.digest !== digest) return fail(409, '摘要已变化，请重新解析')
  const defaults = {
    replicaCount: 2,
    image: { repository: 'registry.example.com/' + entry.name, tag: entry.appVersion },
    service: { type: 'ClusterIP', port: 8080 },
    ingress: { enabled: false },
  }
  const replicaCount = q.valuesFile === 'values-prod.yaml' ? 4 : q.valuesFile === 'values-dev.yaml' ? 1 : 2
  return { selection: { ...q, ref, commit, digest }, defaults, values: { ...defaults, replicaCount }, appVersion: entry.appVersion }
}

function members(name: string, namespace: string, replicas: number): Member[] {
  return [
    { kind: 'Deployment', name, namespace, apiVersion: 'apps/v1', ready: replicas, desired: replicas, status: 'Ready' },
    { kind: 'Service', name, namespace, apiVersion: 'v1', status: 'Active' },
  ]
}
function resourceObject(member: Member) {
  const { name, namespace, apiVersion, kind } = member
  return {
    apiVersion,
    kind,
    metadata: { name, namespace, labels: { 'app.kubernetes.io/managed-by': 'Helm' } },
    spec: kind === 'Deployment' ? { replicas: member.desired } : { type: 'ClusterIP', ports: [{ port: 8080 }] },
  }
}
function release(
  name: string,
  namespace: string,
  rev: number,
  artifact: ReturnType<typeof resolve>,
  values: Values,
  updated = now(),
): Release {
  const replicas = Number(values.replicaCount ?? 1)
  const resources = members(name, namespace, replicas)
  return {
    name,
    namespace,
    revision: rev,
    source: artifact.selection,
    appVersion: artifact.appVersion,
    chart: artifact.selection.chart!,
    version: artifact.selection.version!,
    owner: 'workspace',
    status: 'deployed',
    uid: nextID(),
    updated,
    values,
    ready: replicas,
    desired: replicas,
    sourceValues: artifact.values,
    defaults: artifact.defaults,
    resources,
    manifest: resources.map((m) => JSON.stringify(resourceObject(m), null, 2)).join('\n---\n'),
  }
}

function active(c: Change) {
  return ['pending', 'approved', 'executing'].includes(c.status)
}
function seed(cluster: string, namespace: string, fail: Fail): Space {
  const space: Space = { history: new Map(), changes: new Map() }
  if (cluster !== 'production-shanghai' || namespace !== 'online-shop') return space
  const fixture = (q: SourceSelection) =>
    resolve(
      fixtures.find((r) => r.name === q.repo)!,
      q,
      fail,
    )
  const git = fixture({
    repo: 'retail-services',
    refType: 'tag',
    ref: 'v1.8.1',
    path: 'deploy/charts/orders-api',
    chart: 'orders-api',
    version: '1.8.2',
    valuesFile: 'values-prod.yaml',
  })
  const web = fixture({ repo: 'community', chart: 'web-api', path: '', version: '2.4.1' })
  for (const [name, artifact] of [
    ['orders-test', git],
    ['checkout-api', web],
  ] as const) {
    const older = release(name, namespace, 1, artifact, artifact.values!, now(1800))
    older.status = 'superseded'
    space.history.set(name, [release(name, namespace, 2, artifact, { ...artifact.values, replicaCount: 3 }, now(120)), older])
  }
  for (const [name, owner] of [
    ['review-cache', 'unmanaged'],
    ['shop-web', 'delivery'],
  ] as const) {
    const source = owner === 'delivery' ? web : fixture({ repo: 'community', chart: 'redis', version: '20.1.0' })
    space.history.set(name, [
      { ...release(name, namespace, 1, source, source.values!, now(840)), source: undefined, sourceValues: undefined, owner },
    ])
  }
  const id = nextID(),
    name = 'cart-preview'
  space.changes.set(id, {
    id,
    name,
    cluster,
    namespace,
    action: 'install',
    requester: 'demo-project',
    status: 'pending',
    revision: 0,
    source: web.selection,
    approval: true,
    created: now(30),
    updated: now(30),
    plan: {
      digest: 'sha256:' + 'c'.repeat(64),
      version: web.selection.version!,
      changes: members(name, namespace, 2).map((m) => ({ kind: m.kind, name, action: 'add' })),
      after: web.values,
    },
  })
  return space
}

function releaseSummary(r: Release) {
  return { ...r, values: undefined, sourceValues: undefined, defaults: undefined, manifest: undefined }
}
function changeSummary(c: Change, permissions: Permissions) {
  return permissions.values ? c : { ...c, plan: undefined }
}

export function mockHelm(url: string, method: string, params: Values, body: unknown, user: string, admin: boolean, fail: Fail) {
  const path = url.split('/').map(decodeURIComponent)
  const [resource, name, command] = path
  const forbidden = () => fail(403, '当前身份或工作空间无权执行此操作')
  if (resource === 'admin') return admin ? adminResource(path, method, body, fail) : forbidden()
  const { cluster, namespace, project, tenant } = params
  if (typeof cluster !== 'string' || typeof namespace !== 'string' || !namespace || !cluster) return fail(400, '请选择有效的集群和空间')
  const values = !flag('deny-helm-values')
  const permissions: Permissions = {
    admin,
    write: values && !flag('deny-helm-write'),
    values,
    approve: values && (admin || user === 'demo-reviewer'),
  }
  const key = JSON.stringify([cluster, tenant, project, namespace])
  const space = spaces.get(key) ?? seed(cluster, namespace, fail)
  spaces.set(key, space)
  const { history, changes } = space
  const canRead = (r: Repository) => r.enabled && r.synced && r.projects?.includes(String(project))
  const find = (q: SourceSelection) => repositories.find((r) => r.name === q?.repo && canRead(r)) ?? forbidden()
  const busy = (instance: string) => [...changes.values()].some((c) => c.name === instance && active(c))
  const summary = (r: Release) => (values ? r : releaseSummary(r))
  const save = (change: Change) => {
    const value = { ...change, updated: now() }
    changes.set(value.id, value)
    return value
  }
  if (resource === 'repositories' && method === 'GET')
    return { items: repositories.filter(canRead).map((r) => ({ ...r, credential: undefined, projects: undefined })) }
  if (resource === 'catalog' && method === 'POST') {
    const q = body as SourceSelection
    return catalog(find(q), q, fail)
  }
  if (resource === 'resolve' && method === 'POST') {
    const q = body as SourceSelection
    const result = resolve(find(q), q, fail)
    return values ? result : { selection: result.selection }
  }
  if (resource === 'releases') {
    if (!name && method === 'GET') return { items: [...history.values()].map((rows) => releaseSummary(rows[0])), permissions }
    const rows = history.get(name)
    const current = rows?.[0]
    if (!rows || !current) return fail(404, '当前空间没有该实例')
    if (command === 'ownership' && method === 'POST') {
      const input = body as Pick<Release, 'uid' | 'revision'> & { manage: boolean }
      if (!permissions.write || !admin || current.owner !== (input.manage ? 'unmanaged' : 'workspace')) return forbidden()
      if (current.uid !== input.uid || current.revision !== input.revision || busy(name))
        return fail(409, '存在进行中的变更或实例已变化，请刷新')
      save({
        id: nextID(),
        name,
        action: input.manage ? 'adopt' : 'detach',
        cluster,
        namespace,
        requester: user,
        revision: current.revision,
        source: current.source,
        approval: false,
        status: 'succeeded',
        created: now(),
        updated: now(),
      })
      current.owner = input.manage ? 'workspace' : 'unmanaged'
      current.source = undefined
      current.sourceValues = undefined
      return { ok: true }
    }
    if (method !== 'GET') return fail(405, '不支持此操作')
    if (command === 'history') return { items: rows.map(releaseSummary) }
    if (command === 'events')
      return {
        items: [
          { time: current.updated, type: 'Normal', reason: 'ScalingReplicaSet', message: '副本已就绪', object: 'Deployment/' + name },
        ],
      }
    if (command === 'resource') {
      const member = current.resources?.find(
        (m) => m.kind === params.kind && m.apiVersion === params.apiVersion && m.name === params.resourceName,
      )
      if (!values || !member) return forbidden()
      return { object: resourceObject(member) }
    }
    const revision = Number(params.revision)
    const r = revision ? rows.find((row) => row.revision === revision) : current
    return r ? summary(r) : fail(404, '修订不存在')
  }
  if (resource === 'preview' && method === 'POST') {
    if (!permissions.write) return forbidden()
    const op = body as Operation
    const { action, name } = op
    const rows = history.get(name)
    const current = rows?.[0]
    if (!name || name.length > 53 || !/^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/.test(name)) return fail(400, '实例名称不符合 Helm 命名要求')
    if (busy(name)) return fail(409, '该实例已有进行中的变更')
    if (action === 'install' && current) return fail(409, '同名实例已存在')
    if (action !== 'install' && (!current || op.uid !== current.uid || op.revision !== current.revision || current.owner !== 'workspace'))
      return fail(409, '实例已变化或不受管理')
    const rollback = rows?.find((r) => r.revision === op.targetRevision)
    if (action === 'rollback' && (!rollback || rollback === current)) return fail(409, '回滚目标已失效')
    const removing = action === 'uninstall'
    const fromRepo = action === 'install' || action === 'upgrade'
    const source = fromRepo ? op.source : (rollback ?? current)?.source
    let after = removing ? undefined : (rollback?.values ?? op.values ?? current?.values)
    if (fromRepo) {
      if (!source?.digest) return fail(400, '请选择已解析并锁定摘要的 Chart')
      const result = resolve(find(source), source, fail)
      const old = current?.source
      if (
        action === 'upgrade' &&
        (!old || old.repo !== source.repo || old.chart !== source.chart || (old.path || '') !== (source.path || ''))
      )
        return fail(400, '升级须沿用已安装的仓库、目录与 Chart 名称')
      if (old && old.digest === source.digest && old.valuesFile === source.valuesFile)
        return fail(400, '请选择其他 Chart 版本、提交或 Values 文件')
      after = { ...result.values, ...after }
    }
    const id = nextID()
    const changes = members(name, namespace, 1).map((m) => ({
      kind: m.kind,
      name,
      action: removing ? ('delete' as const) : current ? ('modify' as const) : ('add' as const),
    }))
    return save({
      id,
      name,
      cluster,
      namespace,
      requester: user,
      action,
      source,
      previousSource: current?.source,
      approval: removing || approval(namespace),
      revision: current?.revision ?? 0,
      targetRevision: op.targetRevision,
      created: now(),
      updated: now(),
      status: 'preview',
      plan: {
        digest: 'sha256:' + seq.toString(16).padStart(64, '0'),
        version: source?.version ?? current?.version ?? '',
        before: current?.values,
        after,
        changes,
      },
    })
  }
  if (resource === 'changes') {
    if (!name && method === 'GET') return { items: [...changes.values()].map((c) => changeSummary(c, permissions)) }
    const item = changes.get(name)
    if (!item) return fail(404, '变更记录不存在或不在当前工作空间')
    if (!command && method === 'GET') return changeSummary(item, permissions)
    if (method !== 'POST') return fail(405, '不支持此操作')
    const decision = body as Decision
    if (command === 'approve' || command === 'reject') {
      if (!permissions.approve || item.requester === user) return forbidden()
      if (item.status !== 'pending') return fail(409, '变更不在待审批状态')
      if (command === 'reject' && !decision.comment?.trim()) return fail(400, '请填写拒绝原因')
      return save({ ...item, reviewer: user, comment: decision.comment, status: command === 'approve' ? 'approved' : 'rejected' })
    }
    if (!permissions.write) return forbidden()
    const c = { ...item }
    if (command === 'submit') {
      if (c.requester !== user) return forbidden()
      if (c.status !== 'preview' || !decision.digest || decision.digest !== c.plan?.digest || busy(c.name))
        return fail(409, '请重新预览后再提交')
      if (c.action === 'uninstall' && decision.confirm !== c.name) return fail(400, '请输入实例名确认卸载')
      c.note = decision.note
      if (c.approval || approval(namespace)) return save({ ...c, approval: true, status: 'pending' })
    } else if (command !== 'execute' || c.status !== 'approved') return fail(409, '当前变更不可执行')
    const rows = history.get(c.name) ?? []
    const current = rows[0]
    if ((current?.revision ?? 0) !== c.revision || (current && current.owner !== 'workspace'))
      return save({ ...c, status: 'stale', message: '实例已变化，请重新预览' })
    if (flag('helm-fail')) return save({ ...c, status: 'failed', message: '模拟执行失败，请核对资源状态' })
    if (c.action === 'uninstall') history.delete(c.name)
    else {
      const base = rows.find((r) => r.revision === c.targetRevision) ?? current
      const artifact =
        c.source && (c.action === 'install' || c.action === 'upgrade')
          ? resolve(find(c.source), c.source, fail)
          : {
              selection: base.source ?? { repo: '', chart: base.chart, version: base.version },
              defaults: base.defaults,
              values: base.sourceValues,
              appVersion: base.appVersion,
            }
      const next = release(c.name, namespace, c.revision + 1, artifact, c.plan?.after || {})
      next.source = c.source
      if (current) current.status = 'superseded'
      history.set(c.name, [next, ...rows])
    }
    return save({ ...c, status: 'succeeded' })
  }
  return fail(404, '未找到 Helm 接口')
}
