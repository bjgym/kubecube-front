import type { AgentEnvContext } from './context'

export interface AppScope {
  app_id: number
  tenant: string
  project: string
}
export interface EnvironmentSpec {
  name: string
  tier: 'dev' | 'staging' | 'prod'
  required_gates?: string[]
  predecessor_ids?: string[]
  windows?: { time_zone: string; start: string; end: string; frozen?: boolean; weekdays?: number[] }[]
}
export type LogicalEnvironment = EnvironmentSpec & AppScope & { id: string; revision: number }
export interface TargetBinding {
  environment_id: string
  cluster: string
  namespace: string
  cluster_uid: string
  registration_uid: string
  resource_group_name: string
  resource_group_uid: string
  channel: 'native_k8s' | 'helm'
  architecture: 'amd64' | 'arm64'
  os?: 'linux'
  observe_only: boolean
  imported?: boolean
  resources?: {
    component_name: string
    group?: string
    version: string
    kind: string
    name: string
    uid?: string
    image_digest?: string
    hpa_managed?: boolean
  }[]
  helm_release?: string
  helm_revision?: number
  helm_revision_uid?: string
  chart_ref?: string
  chart_sha256?: string
  database_id?: string
  schema?: string
  anchor_target_id?: string
  cron_anchor_target_id?: string
  pull_secret?: string
}
export type ReleaseTarget = AppScope &
  TargetBinding & {
    id: string
    blockers?: string[]
    stable_version_id?: string
    active_execution_id?: string
    last_reconciled_at?: string
    revision: number
  }
export interface Wave {
  targets: string[]
  max_parallel: number
}
export interface RecoveryBaseline {
  version_id: string
  plan_digest: string
  execution_id: string
  helm_revision?: number
  config_sha256: string
}
export interface PlanRequest {
  min_healthy_targets?: number
  rollback?: { release_id: string; baseline_digest: string; reason: string }
  version_id: string
  environment_id: string
  waves: Wave[]
  expires_at: string
}
export interface PlanTarget {
  target_id: string
  registration_uid: string
  cluster: string
  cluster_uid: string
  namespace: string
  group_name: string
  group_uid: string
  channel: string
  stable_version_id?: string
  start_sha256: string
  policy_sha256: string
  changes?: { component: string; phase: number; order: number; digest: string }[]
}
export interface ReleasePlan extends AppScope {
  id: string
  environment_id: string
  version_id: string
  target_ids: string[]
  digest: string
  created_by: string
  created_at: string
  payload: {
    request: PlanRequest
    tier: EnvironmentSpec['tier']
    manifest_sha256: string
    required_gates?: string[]
    targets: PlanTarget[]
    windows?: EnvironmentSpec['windows']
  }
  approvals?: Record<string, { receipt: { namespace: string; name: string; uid: string; expires_at: string; required_approvers: number } }>
}
export interface ReleasePermissions {
  can_plan: boolean
  can_submit_approval: boolean
  can_execute: boolean
  can_manage_targets: boolean
}
export interface ReleasePlans extends AppScope {
  permissions: ReleasePermissions
  items: ReleasePlan[]
}
export interface ReleaseExecution extends AppScope {
  id: string
  plan_id: string
  environment_id: string
  version_id: string
  target_ids: string[]
  digest: string
  status: string
  reason?: string
  wave: number
  created_at: string
  updated_at: string
  created_by: string
  applied_targets?: ReleaseTarget[]
  payload?: {
    rollback_plan_id?: string
    rollback_target_id?: string
    rollback_digest?: string
    operator?: string
    reason?: string
    original_status?: string
  }
}
export interface ReleaseDetail {
  execution: ReleaseExecution
  steps: {
    id: string
    release_id: string
    target_id: string
    step: string
    status: string
    actor: string
    reason?: string
    attempt: number
    wave: number
    created_at: string
    payload?: Record<string, unknown>
  }[]
  audit: {
    event_id: string
    target_id?: string
    actor: string
    initiator: string
    action: string
    status: string
    created_at: string
    approval_sha256?: string
  }[]
}
export type ApprovalSessions = Record<string, { name: string; uid: string; token: string }>

export function verifyAppScope<T extends AppScope>(value: T, context: AgentEnvContext, id: number): T {
  const { tenant, project } = context.scope
  if (!tenant || !project || value.app_id !== id || value.tenant !== tenant || value.project !== project) {
    throw new Error('应用不属于当前租户和项目')
  }
  return value
}

export function validateWaves(waves: Wave[], targets: ReleaseTarget[], environmentID: string) {
  const allowed = new Set(
    targets
      .filter((t) => t.environment_id === environmentID && !t.observe_only && !t.active_execution_id && !t.blockers?.length)
      .map((t) => t.id),
  )
  const picked = new Set<string>()
  if (!waves?.length) throw new Error('请添加至少一个发布波次')
  for (const [i, wave] of waves.entries()) {
    if (!wave.targets?.length || !Number.isInteger(wave.max_parallel) || wave.max_parallel < 1 || wave.max_parallel > 32)
      throw new Error(`第 ${i + 1} 波需要明确目标，最大并发为 1 至 32`)
    for (const id of wave.targets) {
      if (!allowed.has(id) || picked.has(id)) throw new Error(`第 ${i + 1} 波目标无效或重复`)
      picked.add(id)
    }
  }
  if (picked.size > 128) throw new Error('本次计划最多包含 128 个目标')
  return waves
}

export function sessionEntries(form: HTMLFormElement, targets: PlanTarget[]): ApprovalSessions {
  const data = new FormData(form)
  form.reset()
  const sessions: ApprovalSessions = Object.create(null)
  for (const [i, target] of targets.entries()) {
    const name = String(data.get('name' + i) ?? '').trim()
    const uid = String(data.get('uid' + i) ?? '').trim()
    const token = String(data.get('token' + i) ?? '').trim()
    if (!name || !uid || !token) throw new Error('会话信息不完整')
    sessions[target.target_id] = { name, uid, token }
  }
  return sessions
}

export const tierLabel = { dev: '开发', staging: '预发', prod: '生产' }
export const channelLabel = { native_k8s: '原生 Kubernetes', helm: 'Helm' }
export const releaseLabels: Record<string, string> = {
  Running: '运行中',
  Paused: '已暂停',
  PausedUnknown: '已暂停，结果未知',
  Failed: '失败',
  Succeeded: '成功',
  Cancelling: '取消中',
  Cancelled: '已取消',
  RollingBack: '回退中',
  RolledBack: '已回退',
  passed: '通过',
  failed: '失败',
  unknown: '未知',
  not_configured: '未配置',
  ManualIntervention: '需人工处理',
  Unknown: '未知',
  Passed: '通过',
}

export function visibleTargets(plan: ReleasePlan, targets: ReleaseTarget[]) {
  return plan.payload.targets.filter((t) =>
    targets.some(
      (current) =>
        current.id === t.target_id &&
        current.environment_id === plan.environment_id &&
        current.cluster === t.cluster &&
        current.cluster_uid === t.cluster_uid &&
        current.registration_uid === t.registration_uid &&
        current.namespace === t.namespace &&
        current.resource_group_name === t.group_name &&
        current.resource_group_uid === t.group_uid &&
        current.channel === t.channel,
    ),
  )
}

export function canRecover(run: ReleaseExecution, targetID: string) {
  return (
    ['Paused', 'Cancelled', 'Failed', 'Succeeded'].includes(run.status) &&
    !run.payload?.rollback_plan_id &&
    Boolean(run.applied_targets?.some((t) => t.id === targetID))
  )
}

export function rollbackRequest(
  run: ReleaseExecution,
  target: PlanTarget,
  proof: RecoveryBaseline,
  reason: string,
  minutes: number,
): PlanRequest {
  if (
    !canRecover(run, target.target_id) ||
    !run.target_ids.includes(target.target_id) ||
    !proof.version_id ||
    proof.version_id !== target.stable_version_id ||
    !proof.execution_id ||
    !/^[a-f0-9]{64}$/.test(proof.plan_digest)
  )
    throw new Error('回退目标或历史基线已变化')
  if (!reason.trim() || new TextEncoder().encode(reason.trim()).length > 256) throw new Error('请填写不超过 256 字节的回退原因')
  return {
    version_id: proof.version_id,
    environment_id: run.environment_id,
    expires_at: new Date(Date.now() + minutes * 60000).toISOString(),
    waves: [{ targets: [target.target_id], max_parallel: 1 }],
    rollback: { release_id: run.id, baseline_digest: proof.plan_digest, reason: reason.trim() },
  }
}

export function executionAllowed(plan: ReleasePlan, targets: PlanTarget[], now: number) {
  if (!targets.length || targets.length !== plan.target_ids.length || !(Date.parse(plan.payload.request.expires_at) > now)) return false
  const needsApproval = plan.payload.tier === 'prod' || targets.some((t) => t.channel === 'helm' || plan.approvals?.[t.target_id])
  return (
    !needsApproval ||
    targets.every((t) => {
      const receipt = plan.approvals?.[t.target_id]?.receipt
      return receipt?.uid && receipt.namespace === t.namespace && Date.parse(receipt.expires_at) > now
    })
  )
}

type Step = ReleaseDetail['steps'][number]
export function observedVersion(detail: ReleaseDetail, target: PlanTarget) {
  const { execution, steps } = detail
  const rollback = execution.payload?.rollback_target_id === target.target_id
  const version = rollback ? target.stable_version_id : execution.version_id
  if (
    !version ||
    (rollback &&
      (execution.status !== 'RolledBack' ||
        !execution.applied_targets?.some(
          (t) =>
            t.id === target.target_id &&
            t.cluster_uid === target.cluster_uid &&
            t.resource_group_uid === target.group_uid &&
            t.stable_version_id === version,
        )))
  )
    return
  return steps?.some(
    (s) =>
      s.release_id === execution.id &&
      s.target_id === target.target_id &&
      s.step === (rollback ? 'rollback.target.ready' : 'target.ready') &&
      s.status === 'passed' &&
      s.payload?.group_uid === target.group_uid &&
      s.payload.version_id === version,
  )
    ? version
    : undefined
}

// Wave numbers can advance before a dispatch. Use the journal to distinguish
// a complete prefix, a partial wave and a target that has never been touched.
export function releaseControl(detail: ReleaseDetail, plan: ReleasePlan, now: number) {
  const { execution: run } = detail
  const { request, targets } = plan.payload
  if (request.rollback || run.payload?.rollback_plan_id) return
  if (run.status === 'Running') return 'cancel'
  if (run.status !== 'Paused' && run.status !== 'PausedUnknown') return
  const steps = detail.steps ?? []
  if (
    detail.audit?.some((entry) => entry.action === 'execution.Cancelling') ||
    steps.some((s) => s.release_id !== run.id || s.step === 'target.cancel' || s.step.startsWith('rollback.'))
  )
    return
  if (run.status === 'PausedUnknown') return 'reconcile'
  if (!(Date.parse(request.expires_at) > now) || !request.waves.length || detail.steps === undefined) return
  const started = new Set(steps.filter((s) => s.step.endsWith('.intent')).map((s) => s.target_id))
  const ordered = request.waves.flatMap((w) => w.targets)
  if (ordered.length !== run.target_ids.length || ordered.some((id, i) => run.target_ids[i] !== id)) return
  if (
    steps.some((s) => !ordered.includes(s.target_id) || !started.has(s.target_id)) ||
    run.applied_targets?.some((t) => !started.has(t.id))
  )
    return
  let completed = 0
  for (const [i, wave] of request.waves.entries()) {
    if (!wave.targets.some((id) => started.has(id))) continue
    if (completed !== i) return
    for (const id of wave.targets) {
      const target = targets.find((t) => t.target_id === id)
      if (!started.has(id) || !target || observedVersion(detail, target) !== run.version_id) return
    }
    completed++
  }
  if (completed === 0) return 'start'
  return completed === request.waves.length ? 'finish' : 'resume'
}

function gateLabel(g: unknown) {
  if (
    !g ||
    typeof g !== 'object' ||
    !('state' in g) ||
    typeof g.state !== 'string' ||
    !['passed', 'failed', 'not_configured', 'unknown'].includes(g.state)
  )
    return '未知'
  const reason = 'reason' in g && typeof g.reason === 'string' && /^[a-z][a-z0-9_]{0,82}$/.test(g.reason) ? ' · ' + g.reason : ''
  return releaseLabels[g.state] + reason
}

export function gateSummary(step: Step, target: PlanTarget, version: string, now: number) {
  const p = step.payload
  if (!/^(gate\.|health\.|metrics(\.|$))/.test(step.step)) return
  if (!p || p.target_id !== target.target_id || p.version_id !== version) return '门禁未知 · 证据不匹配'
  const sampled = typeof p.sampled_at === 'string' ? Date.parse(p.sampled_at) : NaN
  if (step.step.startsWith('metrics')) {
    if (p.state === 'not_configured') return 'L3 未配置'
    const expires = typeof p.expires_at === 'string' ? Date.parse(p.expires_at) : NaN
    if (!Number.isFinite(sampled) || sampled > now || !Number.isFinite(expires)) return 'L3 未知 · 缺少有效采样'
    const state =
      expires <= now
        ? '未知 · 样本已过期'
        : p.state === 'passed' && !(Number(p.min_requests) >= 1 && Number(p.requests) >= Number(p.min_requests))
          ? '未知 · 样本不足'
          : gateLabel(p)
    return 'L3 ' + state + ' · 采样 ' + p.sampled_at
  }
  if (
    p.cluster !== target.cluster ||
    p.namespace !== target.namespace ||
    !Number.isFinite(sampled) ||
    !p.component ||
    typeof p.component !== 'string'
  )
    return 'L1 / L2 未知 · 证据不匹配'
  return p.component + ' · L1 ' + gateLabel(p.l1) + ' · L2 ' + gateLabel(p.l2) + ' · 采样 ' + p.sampled_at
}

export interface ReleaseScope {
  context: AgentEnvContext
  id: number
  envs: LogicalEnvironment[]
  targets: ReleaseTarget[]
  refresh: () => void
}
export interface ReleaseLinks {
  query: string
  navigate: (url: string) => void
}
