import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { agentApi } from '@/api/agent'
import { AgentEnvApi } from '@/plugins/agentenv/domain/api'
import { ReleaseCenter } from '@/plugins/agentenv/views/ReleaseCenter'
import {
  executionAllowed,
  canRecover,
  rollbackRequest,
  gateSummary,
  observedVersion,
  releaseControl,
  validateWaves,
  visibleTargets,
  type ReleaseDetail,
  type ReleasePlan,
  type ReleaseTarget,
} from '@/plugins/agentenv/domain/releases'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})
const app = { app_id: 7, tenant: 'tenant', project: 'orders' }
const binding = { cluster: 'cluster', namespace: 'prod', registration_uid: 'reg', cluster_uid: 'phy', channel: 'native_k8s' as const }
const target: ReleaseTarget = {
  ...app,
  ...binding,
  id: 't1',
  environment_id: 'env',
  resource_group_name: 'orders-group',
  resource_group_uid: 'uid1',
  architecture: 'amd64',
  observe_only: false,
  revision: 1,
}
const frozen = {
  ...binding,
  target_id: target.id,
  group_uid: target.resource_group_uid,
  group_name: target.resource_group_name,
  start_sha256: 'start',
  policy_sha256: 'policy',
  stable_version_id: 'stable-v1',
}
const wave = { targets: [target.id], max_parallel: 1 }
const expires = '2099-01-01T00:00:00Z'
const plan: ReleasePlan = {
  ...app,
  id: 'p1',
  created_by: 'alice',
  created_at: 'now',
  digest: 'digest',
  environment_id: 'env',
  version_id: 'candidate-v2',
  target_ids: ['t1'],
  payload: {
    request: { environment_id: 'env', version_id: 'candidate-v2', expires_at: expires, waves: [wave] },
    targets: [frozen],
    tier: 'prod',
    manifest_sha256: 'manifest',
  },
}
const receipt = { name: 'change', uid: 'c-1', namespace: 'prod', expires_at: expires, required_approvers: 2 }
const approved = { ...plan, approvals: { t1: { receipt } } }
const detail: ReleaseDetail = {
  execution: {
    ...app,
    id: 'r1',
    plan_id: 'p1',
    digest: plan.digest,
    environment_id: 'env',
    version_id: plan.version_id,
    target_ids: plan.target_ids,
    wave: 0,
    status: 'Running',
    created_at: 'now',
    updated_at: 'now',
    created_by: 'operator',
  },
  steps: [
    {
      id: 'step1',
      target_id: 't1',
      step: 'target.ready',
      release_id: 'r1',
      status: 'passed',
      actor: 'server',
      wave: 0,
      attempt: 1,
      created_at: 'now',
      payload: { version_id: plan.version_id, group_uid: 'uid1', raw: 'hidden-value' },
    },
  ],
  audit: [{ event_id: 'event1', actor: 'op', initiator: 'alice', action: 'planned', status: 'Running', created_at: 'now' }],
}
function mount({
  query = '',
  user = 'reader',
  row = plan,
  source = detail,
  role = 'reader',
  project = 'orders',
  targets = [target],
}: {
  query?: string
  user?: string
  row?: ReleasePlan
  source?: ReleaseDetail
  role?: string
  project?: string
  targets?: ReleaseTarget[]
} = {}) {
  const location = { path: '/control/baseline/releases', query: '?tenant=tenant&project=orders&app=7' + query }
  const router = { subscribe: () => () => {}, list: () => location, navigate: vi.fn() }
  const api = {
    listApplications: vi.fn().mockResolvedValue({ items: [] }),
    releasePlans: vi.fn().mockResolvedValue({
      ...app,
      project,
      items: [row],
      permissions: {
        can_plan: role === 'manager',
        can_submit_approval: role === 'manager',
        can_manage_targets: role === 'manager',
        can_execute: role === 'operator',
      },
    }),
    releasePlan: vi.fn().mockResolvedValue(row),
    logicalEnvironments: vi.fn().mockResolvedValue({ items: [{ ...app, id: 'env', tier: 'prod', name: '正式' }] }),
    releaseTargets: vi.fn().mockResolvedValue({ items: targets }),
    unbindReleaseTarget: vi.fn().mockResolvedValue(undefined),
    bindReleaseTarget: vi.fn().mockResolvedValue(target),
    releases: vi.fn().mockResolvedValue({ items: [detail.execution] }),
    releaseDetails: vi.fn().mockResolvedValue(source),
    recoveryBaseline: vi.fn().mockResolvedValue(proof),
    rollbackRelease: vi.fn().mockResolvedValue(source.execution),
    submitReleaseApproval: vi.fn(),
    executeRelease: vi.fn(),
    cancelRelease: vi.fn(),
    reconcileRelease: vi.fn(),
    resumeRelease: vi.fn(),
  }
  const context = {
    api: api as unknown as AgentEnvApi,
    currentUser: user,
    scope: { tenant: 'tenant', project: 'orders', cluster: 'cluster', registrationUID: 'reg', namespace: '__all__', namespaces: ['prod'] },
  }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  render(
    <QueryClientProvider client={client}>
      <ReleaseCenter context={context} ctx={{ router } as unknown as Context} />
    </QueryClientProvider>,
  )
  return { client, api, router }
}

describe('release target lifecycle', () => {
  const query = '&panel=topology'
  const group = { metadata: { uid: 'group2', name: 'worker-team', namespace: 'prod' }, spec: { cluster: 'cluster' } }
  const member = { kind: 'Deployment', name: 'worker', apiVersion: 'apps/v1', class: 'declared' as const, uid: 'deployment-uid' }

  async function select(label: string, choice: string) {
    fireEvent.mouseDown(screen.getByRole('combobox', { name: label }))
    fireEvent.click(await screen.findByText(choice, { selector: '.ant-select-item-option-content' }))
  }
  async function discover(groupUID = 'group2') {
    const groups = vi.spyOn(agentApi, 'listResourceGroups').mockResolvedValue({
      items: [group, { ...group, metadata: { ...group.metadata, namespace: 'other', name: 'out-of-scope', uid: 'group3' } }],
      total: 2,
    })
    const members = vi.spyOn(agentApi, 'listMembers').mockResolvedValue({
      group: 'worker-team',
      namespace: 'prod',
      groupUID,
      counts: { declared: 2, derived: 1 },
      declared: [member, { ...member, kind: 'Secret', apiVersion: 'v1', name: 'excluded' }],
      derived: [{ ...member, name: 'managed', class: 'derived' }],
    })
    const { api } = mount({ query, role: 'manager' })
    fireEvent.click(await screen.findByText('从资源组导入'))
    await select('导入资源组', 'worker-team')
    expect(screen.queryByText('out-of-scope')).toBeNull()
    expect(groups).toHaveBeenCalledWith('prod', 'cluster')
    await waitFor(() => expect(members).toHaveBeenCalledWith('prod', 'worker-team', 'cluster'))
    return api
  }
  it('pins declared members in the selected space and only writes an explicit binding', async () => {
    const api = await discover()
    await select('已声明资源', 'Deployment/worker')
    expect(screen.queryByText('Deployment/managed')).toBeNull()
    expect(screen.queryByText('Secret/excluded')).toBeNull()
    fireEvent.click(screen.getByText('填写绑定信息'))
    const component = await screen.findByLabelText(/组件名称/)
    expect(api.bindReleaseTarget).not.toHaveBeenCalled()
    fireEvent.change(component, { target: { value: 'order-worker' } })
    await select('逻辑环境', '正式 · 生产')
    await select('目标架构', 'linux/amd64')
    fireEvent.click(screen.getByRole('button', { name: /OK|确\s*定/ }))
    await waitFor(() =>
      expect(api.bindReleaseTarget).toHaveBeenCalledWith(
        7,
        expect.objectContaining({
          cluster: 'cluster',
          namespace: 'prod',
          resource_group_name: 'worker-team',
          resource_group_uid: 'group2',
          registration_uid: 'reg',
          imported: true,
          observe_only: true,
          channel: 'native_k8s',
          resources: [
            { component_name: 'order-worker', kind: 'Deployment', group: 'apps', version: 'v1', name: 'worker', uid: 'deployment-uid' },
          ],
        }),
      ),
    )
  })
  it('blocks stale membership after a group UID changes', async () => {
    const api = await discover('old')
    expect(await screen.findByText(/成员清单不可读/)).toBeTruthy()
    expect(screen.getByText('填写绑定信息').closest('button')?.disabled).toBe(true)
    expect(api.bindReleaseTarget).not.toHaveBeenCalled()
  })
  it('restricts binding, discovery and unbinding to target managers', async () => {
    mount({ query, role: 'operator' })
    expect(await screen.findByText('orders-group')).toBeTruthy()
    expect(screen.queryByText(/解除绑定|绑定目标|从资源组导入/)).toBeNull()
  })
  it('refuses to detach a busy target or a required database anchor', async () => {
    mount({
      query,
      role: 'manager',
      targets: [target, { ...second, anchor_target_id: 't1', active_execution_id: 'pending-reconciliation' }],
    })
    expect(await screen.findByText(/仍依赖此锚点/)).toBeTruthy()
    expect(screen.getByText(/pending-reconciliation 尚未结束/)).toBeTruthy()
    expect(screen.queryByText('解除绑定')).toBeNull()
  })
  it('encodes only the target association on unbind and accepts an empty 204', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }))
    const api = new AgentEnvApi('/api/v1/agentenv')
    await api.unbindReleaseTarget(7, 'a/b')
    expect(fetch).toHaveBeenCalledWith('/api/v1/agentenv/v1/applications/7/targets/a%2Fb', expect.objectContaining({ method: 'DELETE' }))
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})

describe('release control', () => {
  it('requires concrete unique targets in the selected environment', () => {
    const t2 = { ...target, id: 't2' }
    expect(validateWaves([wave, { ...wave, targets: ['t2'] }], [target, t2], 'env')).toHaveLength(2)
    for (const bad of [
      [],
      [wave, wave],
      [{ ...wave, targets: [] }],
      [{ ...wave, targets: ['__all__'] }],
      [{ ...wave, max_parallel: 33 }],
    ]) {
      expect(() => validateWaves(bad, [target], 'env')).toThrow()
    }
    for (const row of [
      { ...target, observe_only: true },
      { ...target, active_execution_id: 'r' },
      { ...target, blockers: ['drift'] },
      { ...target, environment_id: 'other' },
    ])
      expect(() => validateWaves([wave], [row], 'env')).toThrow()
  })
  it('requires fresh bindings and receipts for prod or Helm and permits unsubmitted native staging', () => {
    const now = Date.now()
    const stage = { ...plan, payload: { ...plan.payload, tier: 'staging' as const } }
    expect(visibleTargets(plan, [{ ...target, registration_uid: 'changed' }])).toHaveLength(0)
    expect(visibleTargets(plan, [{ ...target, resource_group_uid: 'new' }])).toHaveLength(0)
    expect(executionAllowed(plan, [frozen], now)).toBe(false)
    expect(executionAllowed(stage, [frozen], now)).toBe(true)
    expect(executionAllowed(stage, [{ ...frozen, channel: 'helm' }], now)).toBe(false)
    expect(executionAllowed(approved, [], now)).toBe(false)
    expect(executionAllowed(approved, [frozen], now)).toBe(true)
    expect(executionAllowed(approved, [frozen], Date.parse(expires))).toBe(false)
  })
  it('does not infer observed from a candidate or an expired gate', () => {
    expect(observedVersion(detail, frozen)).toBe(plan.version_id)
    expect(observedVersion(detail, { ...frozen, group_uid: 'wrong' })).toBeUndefined()
    const now = Date.parse('2026-12-26T16:00:00Z')
    const payload = {
      target_id: 't1',
      version_id: plan.version_id,
      sampled_at: '2026-12-26T15:59:59Z',
      expires_at: '2026-12-26T16:00:01Z',
      min_requests: 3,
      requests: 3,
      state: 'passed',
    }
    const step = { ...detail.steps[0]!, step: 'metrics', payload }
    expect(gateSummary(step, frozen, plan.version_id, now)).toContain('L3 通过')
    expect(gateSummary(step, frozen, plan.version_id, now + 1000)).toContain('已过期')
    expect(gateSummary({ ...step, payload: { ...payload, requests: 1 } }, frozen, plan.version_id, now)).toContain('样本不足')
    expect(gateSummary(step, frozen, 'wrong', now)).toContain('未知')
  })
  it('stops at a mismatched application scope before requesting topology or plan details', async () => {
    const { api } = mount({ project: 'outside', role: 'operator' })
    expect(await screen.findByText('应用不属于当前租户和项目')).toBeTruthy()
    expect(api.releaseTargets).not.toHaveBeenCalled()
    expect(api.releasePlan).not.toHaveBeenCalled()
    expect(screen.queryByText('执行发布')).toBeNull()
  })
  it('allows a scoped reader to follow the exact group and CR without write controls', async () => {
    const { router } = mount({ row: approved })
    fireEvent.click(await screen.findByText('orders-group'))
    expect(router.navigate).toHaveBeenCalledWith(expect.stringContaining('/resource-groups/prod/orders-group?tenant=tenant&project=orders'))
    fireEvent.click(screen.getByText(/查看变更单/))
    expect(router.navigate).toHaveBeenCalledWith(
      expect.stringContaining('approval=change&deliveryCR=change&deliveryNamespace=prod&deliveryUID=c-1'),
    )
    expect(screen.queryByText('执行发布')).toBeNull()
    expect(screen.queryByText('新建发布计划')).toBeNull()
  })
  it('prevents a different manager from submitting another author’s plan', async () => {
    mount({ user: 'bob', role: 'manager' })
    expect(await screen.findByText('orders-group')).toBeTruthy()
    expect(screen.queryByText('会话令牌')).toBeNull()
    expect(screen.queryByText('执行发布')).toBeNull()
  })
  it('clears session fields synchronously and never caches tokens or renders request errors', async () => {
    const { api, client } = mount({ user: 'alice', role: 'manager' })
    const secret = 'synthetic-transient-value'
    let submitted = false
    api.submitReleaseApproval.mockImplementation(async (id, digest, sessions) => {
      submitted =
        id === 'p1' && digest === 'digest' && sessions.t1.token === secret && sessions.t1.name === 'mine' && sessions.t1.uid === 'id1'
      throw new Error(secret)
    })
    fireEvent.click(await screen.findByText(/提交审批 ·/))
    for (const [label, value] of [
      ['会话名称', 'mine'],
      ['会话 UID', 'id1'],
      ['会话令牌', secret],
    ] as const)
      fireEvent.change(screen.getByLabelText(label), { target: { value } })
    const input = screen.getByLabelText('会话令牌') as HTMLInputElement
    expect(input.type).toBe('password')
    fireEvent.submit(input.form!)
    expect(input.value).toBe('')
    expect(submitted).toBe(true)
    await screen.findByText(/提审未完成/)
    expect(document.body.textContent).not.toContain(secret)
    expect(JSON.stringify(client.getQueriesData({}))).not.toContain(secret)
    expect(client.getMutationCache().getAll()).toHaveLength(0)
    expect(api.submitReleaseApproval.mock.calls[0]?.[2].t1.token).toBe('')
  })
  it('renders whitelisted evidence and audit references while suppressing actions on UID drift', async () => {
    mount({ query: '&panel=runs&record=r1', role: 'operator', targets: [{ ...target, resource_group_uid: 'changed' }] })
    expect(await screen.findByText('部分可见')).toBeTruthy()
    expect(screen.queryByText('申请取消')).toBeNull()
    expect(screen.queryByText(/step1|event1/)).toBeNull()
  })
  it('only sends a cancellation after the operator confirms a running release', async () => {
    const { api } = mount({ query: '&panel=runs&record=r1', role: 'operator' })
    expect(await screen.findByText('证据 step1')).toBeTruthy()
    expect(screen.getByText('事件 event1')).toBeTruthy()
    expect(screen.queryByText(/hidden-value/)).toBeNull()
    fireEvent.click(screen.getByText('申请取消'))
    expect(api.cancelRelease).not.toHaveBeenCalled()
    fireEvent.click(await screen.findByRole('button', { name: /OK|确\s*定/ }))
    await waitFor(() => expect(api.cancelRelease).toHaveBeenCalledWith('r1', 'digest'))
  })
})

const proof = { version_id: 'stable-v1', execution_id: 'old-run', plan_digest: 'a'.repeat(64), config_sha256: 'b'.repeat(64) }
const stopped = { ...detail, execution: { ...detail.execution, status: 'Paused', applied_targets: [target] } }
const intent = { ...detail.steps[0]!, id: 'intent1', step: 'apply.web.intent', status: 'pending' }
const afterWave = { ...stopped, steps: [intent, ...stopped.steps] }
const second = { ...target, id: 't2', namespace: 'secondary', resource_group_uid: 'uid2' }
const twoWaves = {
  ...plan,
  target_ids: ['t1', 't2'],
  payload: {
    ...plan.payload,
    request: { ...plan.payload.request, min_healthy_targets: 1, waves: [wave, { targets: ['t2'], max_parallel: 1 }] },
    targets: [frozen, { ...frozen, target_id: 't2', namespace: second.namespace, group_uid: second.resource_group_uid }],
  },
}
const beforeSecond = { ...afterWave, execution: { ...afterWave.execution, target_ids: twoWaves.target_ids, wave: 1 } }
const beforeFirst: ReleaseDetail = { ...stopped, execution: { ...stopped.execution, applied_targets: [] }, steps: [] }
const unknown = { ...detail, execution: { ...detail.execution, status: 'PausedUnknown' } }

describe('paused releases', () => {
  const query = '&panel=runs&record=r1'
  it.each([
    ['只读对账', unknown, 'reconcileRelease', plan],
    ['确认启动', beforeFirst, 'resumeRelease', plan],
    ['继续发布', beforeSecond, 'resumeRelease', twoWaves],
    ['确认完成', afterWave, 'resumeRelease', plan],
  ] as const)('requires explicit operator confirmation for %s', async (label, source, method, row) => {
    const { api } = mount({ role: 'operator', query, source, row, targets: [target, second] })
    fireEvent.click(await screen.findByText(label))
    expect(api[method]).not.toHaveBeenCalled()
    fireEvent.click(await screen.findByRole('button', { name: /OK|确\s*定/ }))
    await waitFor(() => expect(api[method]).toHaveBeenCalledWith('r1', 'digest'))
    expect(api[method === 'resumeRelease' ? 'reconcileRelease' : 'resumeRelease']).not.toHaveBeenCalled()
    expect(api.executeRelease).not.toHaveBeenCalled()
  })
  it('does not expose execution actions to a viewer', async () => {
    mount({ query, source: unknown })
    expect(await screen.findByText('已暂停，结果未知')).toBeTruthy()
    expect(screen.queryByText(/只读对账|继续发布|确认启动|确认完成/)).toBeNull()
  })
  it('blocks partial waves, invalid evidence, cancellation, expired plans and rollback', () => {
    const now = Date.now()
    const partial = {
      ...twoWaves,
      payload: { ...twoWaves.payload, request: { ...twoWaves.payload.request, waves: [{ ...wave, targets: twoWaves.target_ids }] } },
    }
    expect(releaseControl(beforeSecond, partial, now)).toBeUndefined()
    expect(
      releaseControl({ ...beforeSecond, steps: [...beforeSecond.steps, { ...intent, target_id: 't2' }] }, twoWaves, now),
    ).toBeUndefined()
    expect(
      releaseControl(
        { ...afterWave, steps: [intent, { ...detail.steps[0]!, payload: { group_uid: 'old', version_id: plan.version_id } }] },
        plan,
        now,
      ),
    ).toBeUndefined()
    expect(releaseControl({ ...unknown, audit: [{ ...detail.audit[0]!, action: 'execution.Cancelling' }] }, plan, now)).toBeUndefined()
    expect(releaseControl(beforeSecond, twoWaves, Date.parse(expires))).toBeUndefined()
    expect(
      releaseControl({ ...unknown, execution: { ...unknown.execution, payload: { rollback_plan_id: 'p2' } } }, plan, now),
    ).toBeUndefined()
  })
})
const rollback = {
  ...approved,
  id: 'rollback-plan',
  version_id: proof.version_id,
  payload: { ...approved.payload, request: rollbackRequest(stopped.execution, frozen, proof, 'slo', 60) },
}
describe('single-target recovery', () => {
  it('requires the matching target and historical baseline', () => {
    expect(canRecover(detail.execution, 't1')).toBe(false)
    expect(canRecover(stopped.execution, 'other')).toBe(false)
    expect(rollback.payload.request).toMatchObject({
      waves: [wave],
      version_id: 'stable-v1',
      rollback: { release_id: 'r1', baseline_digest: proof.plan_digest, reason: 'slo' },
    })
    expect(() => rollbackRequest(stopped.execution, frozen, { ...proof, version_id: 'other' }, 'reason', 10)).toThrow()
    expect(() => rollbackRequest(stopped.execution, frozen, proof, '中'.repeat(100), 10)).toThrow()
    const recovered = {
      ...stopped,
      execution: {
        ...stopped.execution,
        status: 'RolledBack',
        applied_targets: [{ ...target, stable_version_id: 'stable-v1' }],
        payload: { rollback_target_id: 't1' },
      },
    }
    expect(observedVersion(recovered, frozen)).toBeUndefined()
    expect(
      observedVersion(
        {
          ...recovered,
          steps: [
            ...recovered.steps,
            { ...recovered.steps[0]!, step: 'rollback.target.ready', payload: { version_id: 'stable-v1', group_uid: 'uid1' } },
          ],
        },
        frozen,
      ),
    ).toBe('stable-v1')
  })
  it('prevents both rollback and normal execution with an unknown outcome', async () => {
    const { api } = mount({
      role: 'operator',
      row: rollback,
      source: { ...stopped, execution: { ...stopped.execution, status: 'PausedUnknown' } },
    })
    expect(await screen.findByText(/原发布结果不允许回退/)).toBeTruthy()
    expect(screen.queryByText('执行发布')).toBeNull()
    expect(screen.queryByText('执行回退')).toBeNull()
    expect(api.recoveryBaseline).not.toHaveBeenCalled()
  })
  it('rechecks the baseline before explicitly confirming a separate rollback action', async () => {
    const { api } = mount({ role: 'operator', row: rollback, source: stopped })
    fireEvent.click(await screen.findByText('执行回退'))
    expect(api.rollbackRelease).not.toHaveBeenCalled()
    expect(screen.queryByText('执行发布')).toBeNull()
    fireEvent.click(await screen.findByRole('button', { name: '确认回退' }))
    await waitFor(() => expect(api.rollbackRelease).toHaveBeenCalledWith('r1', 't1', 'rollback-plan', 'digest'))
    expect(api.executeRelease).not.toHaveBeenCalled()
  })
  it('encodes release and target IDs and sends the exact confirmation payload', async () => {
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => new Response('{}', { headers: { 'Content-Type': 'application/json' } }))
    const api = new AgentEnvApi('/api/v1/agentenv')
    await api.recoveryBaseline('source/1', 'target/a')
    await api.rollbackRelease('source/1', 'target/a', 'p', 'sha')
    await api.cancelRelease('source/1', 'sha')
    await api.reconcileRelease('source/1', 'sha')
    await api.resumeRelease('source/1', 'sha')
    expect(fetch.mock.calls.map(([url, opts]) => [opts?.method, String(url).split('/releases/')[1]])).toEqual([
      ['GET', 'source%2F1/targets/target%2Fa/recovery'],
      ['POST', 'source%2F1/targets/target%2Fa:rollback'],
      ['POST', 'source%2F1:cancel'],
      ['POST', 'source%2F1:reconcile'],
      ['POST', 'source%2F1:resume'],
    ])
    expect(JSON.parse(String(fetch.mock.calls[1]?.[1]?.body))).toEqual({ confirm: true, plan_id: 'p', digest: 'sha' })
    for (const [, opts] of fetch.mock.calls.slice(2)) expect(JSON.parse(String(opts?.body))).toEqual({ digest: 'sha' })
  })
})
