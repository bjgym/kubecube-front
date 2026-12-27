import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { agentApi } from '@/api/agent'
import { http, request } from '@/api/http'
import { mockAdapter } from '@/api/mock/adapter'
import { agentModificationPolicies, agentModificationRequests, agentSessions } from '@/api/mock/fixtures'
import type {
  AgentModificationDefaultApprovedMember,
  AgentModificationPolicy,
  AgentModificationPolicySpec,
  AgentModificationRequest,
  AgentModificationRequestView,
  AgentSession,
  AgentSessionModificationApproval,
} from '@/types/agent'

const originalAdapter = http.defaults.adapter

// The seeded rows are mutated by decisions, so each test starts from a fresh
// copy of the fixtures the mock adapter read. Tests in this file run serially.
const seededRequests = JSON.parse(JSON.stringify(agentModificationRequests)) as AgentModificationRequest[]
const seededPolicies = JSON.parse(JSON.stringify(agentModificationPolicies)) as AgentModificationPolicy[]
const seededSessions = JSON.parse(JSON.stringify(agentSessions)) as AgentSession[]

const namespace = 'online-shop'
const ownerPendingName = 'mr-1e03053fe0a7d467'
const authorityPendingName = 'mr-44c31f6d0b3bd3e7'
const appliedName = 'mr-cee380011f3d94b6'
const rejectedByPolicyName = 'mr-ee5d46ef2b278e5d'
const timedOutName = 'mr-999a778509ed6914'
const cancelledName = 'mr-118bad670d532242'
const failedName = 'mr-501c2f253bd64534'
const unknownName = 'mr-cb31f3aa60a3d9ef'
const executingName = 'mr-78b7422ed86243ca'
const foreignPendingName = 'mr-fe68749c59a417b0'
const foreignNamespace = 'data-platform'
const defaultApprovedName = 'mr-6f1c2a8d9e4b7f30'
const grainNamespace = 'vendor-prod'
const grainCluster = 'vendor-suzhou'

const policyNames = {
  tenantDigitalRetail: 'map-tenant-b1cb3f6c2883',
  tenantDataAi: 'map-tenant-faf7df0c5820',
  projectOnlineBusiness: 'map-project-7f302126fa2a',
  projectCustomerGrowth: 'map-project-55d692220b5b',
  platform: 'map-platform-d032718b4345',
}
const sessionRef = { namespace: 'online-shop', name: 'sess-audit-readonly', uid: 'sess-audit-readonly-uid' }
const defaultApprovalMessage = 'default-approved by session policy online-shop/sess-audit-readonly; executing once as admin'

const member = (overrides: Partial<AgentModificationDefaultApprovedMember> = {}): AgentModificationDefaultApprovedMember => ({
  cluster: 'production-shanghai',
  namespace: 'online-shop',
  kind: 'Deployment',
  name: 'shop-web',
  uid: '',
  tools: ['request_scale_workload'],
  ...overrides,
})

function resetFixtures() {
  agentModificationRequests.splice(
    0,
    agentModificationRequests.length,
    ...(JSON.parse(JSON.stringify(seededRequests)) as AgentModificationRequest[]),
  )
  agentModificationPolicies.splice(
    0,
    agentModificationPolicies.length,
    ...(JSON.parse(JSON.stringify(seededPolicies)) as AgentModificationPolicy[]),
  )
  agentSessions.splice(0, agentSessions.length, ...(JSON.parse(JSON.stringify(seededSessions)) as AgentSession[]))
}

beforeEach(() => {
  http.defaults.adapter = mockAdapter
  resetFixtures()
  window.localStorage.removeItem('kubecube-mock-role')
})

afterEach(() => {
  http.defaults.adapter = originalAdapter
  window.localStorage.removeItem('kubecube-mock-role')
})

async function listAll(): Promise<AgentModificationRequestView[]> {
  return (await agentApi.listModificationRequests()).items
}

function viewOf(items: AgentModificationRequestView[], name: string): AgentModificationRequestView {
  const view = items.find((entry) => entry.request.metadata.name === name)
  if (!view) throw new Error(`missing modification request ${name}`)
  return view
}

function failureOf(promise: Promise<unknown>): Promise<unknown> {
  return promise.catch((error: unknown) => error)
}

describe('modification request mock', () => {
  it('derives a view per phase and keeps terminal rows read-only', async () => {
    const items = await listAll()
    expect(items).toHaveLength(11)

    const ownerPending = viewOf(items, ownerPendingName)
    expect(ownerPending).toMatchObject({
      access: 'decide',
      decidable: true,
      canCancel: true,
      remainingApprovals: 2,
      willExecute: false,
      tenant: 'digital-retail',
      project: 'online-business',
    })
    expect(ownerPending.actions).toEqual(['consent', 'reject', 'cancel'])
    expect(ownerPending.request.spec.target).toMatchObject({
      cluster: 'production-shanghai',
      kind: 'Deployment',
      namespace: 'shop-staging',
      name: 'shop-web',
      uid: 'deployment-shop-web-staging-8c4e2f1a',
      resourceVersion: '88421',
    })
    expect(ownerPending.request.spec.preview.summary).toBe('将 shop-staging/Deployment shop-web 的副本数从 6 调整为 8')
    expect(ownerPending.request.spec.preview.changes).toEqual([{ field: 'spec.replicas', from: '6', to: '8' }])
    expect(ownerPending.request.spec.requestDigest).toMatch(/^sha256:[0-9a-f]{64}$/)
    expect(new Date(ownerPending.request.status?.decisionDeadline || 0).getTime()).toBeGreaterThan(Date.now())

    const authorityPending = viewOf(items, authorityPendingName)
    expect(authorityPending).toMatchObject({
      access: 'decide',
      decidable: true,
      canCancel: true,
      remainingApprovals: 1,
      willExecute: true,
    })
    expect(authorityPending.actions).toEqual(['approve', 'reject', 'cancel'])
    expect(authorityPending.request.status?.consent).toMatchObject({ user: 'admin', decision: 'approve' })
    expect(authorityPending.request.status?.approvals).toHaveLength(1)

    const executing = viewOf(items, executingName)
    expect(executing).toMatchObject({
      access: 'readonly',
      decidable: false,
      canCancel: false,
      remainingApprovals: 0,
      actions: [],
    })
    expect(executing.why).toContain('执行')
    expect(executing.request.status?.execution?.executor).toBe('live-tenant-admin')

    const applied = viewOf(items, appliedName)
    expect(applied).toMatchObject({ access: 'readonly', decidable: false, actions: [], remainingApprovals: 0 })
    expect(applied.request.status?.execution).toMatchObject({ outcome: 'Applied', executor: 'live-tenant-admin' })
    expect(applied.why).toContain('只读')

    const rejected = viewOf(items, rejectedByPolicyName)
    expect(rejected.request.status?.phase).toBe('Rejected')
    expect(rejected.request.status?.rejectedByPolicy).toMatchObject({ name: policyNames.projectCustomerGrowth })
    expect(rejected).toMatchObject({ access: 'readonly', decidable: false, actions: [], remainingApprovals: 0 })
    expect(rejected.why).toContain('拒绝')

    const timedOut = viewOf(items, timedOutName)
    expect(timedOut.request.status?.phase).toBe('TimedOut')
    expect(new Date(timedOut.request.status?.decisionDeadline || 0).getTime()).toBeLessThan(Date.now())
    expect(timedOut).toMatchObject({ access: 'readonly', decidable: false, actions: [], remainingApprovals: 0 })

    const cancelled = viewOf(items, cancelledName)
    expect(cancelled.request.status?.phase).toBe('Cancelled')
    expect(cancelled).toMatchObject({ access: 'readonly', decidable: false, actions: [], remainingApprovals: 0 })

    const failed = viewOf(items, failedName)
    expect(failed.request.status?.execution).toMatchObject({ outcome: 'Failed' })
    expect(failed.request.status?.execution?.executor).toBe('live-tenant-admin')

    const unknown = viewOf(items, unknownName)
    expect(unknown.request.status?.phase).toBe('Unknown')
    expect(unknown.request.status?.execution).toMatchObject({ outcome: 'Unknown' })
    expect(unknown).toMatchObject({ access: 'readonly', decidable: false, actions: [], remainingApprovals: 0 })

    // A default-approved request replaces owner consent and the authority
    // ledger: no human action exists even while the owner's write is executing.
    // The recorded policy reference is the AgentSession carrying the embedded
    // policy, and the server message states the session reference.
    const defaultApproved = viewOf(items, defaultApprovedName)
    expect(defaultApproved).toMatchObject({
      access: 'readonly',
      decidable: false,
      canCancel: false,
      remainingApprovals: 0,
      willExecute: false,
      actions: [],
    })
    expect(defaultApproved.request.status).toMatchObject({
      phase: 'Executing',
      owner: 'admin',
      requiredAuthorityApprovers: 0,
      message: defaultApprovalMessage,
    })
    expect(defaultApproved.request.status?.consent).toBeUndefined()
    expect(defaultApproved.request.status?.approvals).toBeUndefined()
    expect(defaultApproved.request.status?.defaultApproval).toEqual({
      policy: sessionRef,
      tool: 'request_scale_workload',
      owner: 'admin',
      at: expect.any(String),
      digest: defaultApproved.request.spec.requestDigest,
      message: defaultApprovalMessage,
    })
    expect(defaultApproved.request.status?.execution?.executor).toBe('admin')
    expect(defaultApproved.request.status?.policies).toEqual([
      sessionRef,
      { namespace: 'kubecube-system', name: policyNames.platform, uid: `policy-${policyNames.platform}-uid` },
      { namespace: 'kubecube-system', name: policyNames.projectOnlineBusiness, uid: `policy-${policyNames.projectOnlineBusiness}-uid` },
      { namespace: 'kubecube-system', name: policyNames.tenantDigitalRetail, uid: `policy-${policyNames.tenantDigitalRetail}-uid` },
    ])
    expect(defaultApproved.why).toContain('默认审批')

    // Another tenant's pending request is visible to the platform administrator
    // but carries no action and explains why.
    const foreign = viewOf(items, foreignPendingName)
    expect(foreign).toMatchObject({
      access: 'readonly',
      decidable: false,
      canCancel: false,
      tenant: 'data-ai',
      project: 'data-ai',
      remainingApprovals: 1,
      actions: [],
    })
    expect(foreign.why).toContain('平台管理员')
    expect(foreign.why).toContain('data-ai')
    expect(foreign.request.metadata.namespace).toBe(foreignNamespace)
  })

  it('filters the queue by namespace and phase and serves the same view on detail', async () => {
    const byPhase = await agentApi.listModificationRequests({ phase: 'PendingAuthority' })
    expect(byPhase.items.map((entry) => entry.request.metadata.name).sort()).toEqual([foreignPendingName, authorityPendingName].sort())
    expect((await agentApi.listModificationRequests({ phase: 'PendingUser' })).total).toBe(1)
    expect((await agentApi.listModificationRequests({ phase: 'Rejected' })).items.map((entry) => entry.request.metadata.name)).toEqual([
      rejectedByPolicyName,
    ])
    expect((await agentApi.listModificationRequests({ namespace })).total).toBe(10)
    expect(
      (await agentApi.listModificationRequests({ namespace: foreignNamespace })).items.map((entry) => entry.request.metadata.name),
    ).toEqual([foreignPendingName])

    const detail = await agentApi.getModificationRequest(namespace, ownerPendingName)
    expect(detail.request.metadata.name).toBe(ownerPendingName)
    expect(detail.actions).toEqual(['consent', 'reject', 'cancel'])
    const foreignDetail = await agentApi.getModificationRequest(foreignNamespace, foreignPendingName)
    expect(foreignDetail.decidable).toBe(false)
    await expect(agentApi.getModificationRequest(namespace, 'mr-missing')).rejects.toMatchObject({ status: 404 })
  })

  it('lets the owner consent, then lets the final authority approval execute once', async () => {
    const before = await agentApi.getModificationRequest(namespace, ownerPendingName)
    expect(before.willExecute).toBe(false)

    const consented = await agentApi.consentModificationRequest(namespace, ownerPendingName, 'approve')
    expect(consented).toMatchObject({
      access: 'decide',
      decidable: true,
      canCancel: true,
      remainingApprovals: 1,
      willExecute: true,
    })
    expect(consented.actions).toEqual(['approve', 'reject', 'cancel'])
    expect(consented.request.status?.phase).toBe('PendingAuthority')
    expect(consented.request.status?.consent).toMatchObject({ user: 'admin', decision: 'approve' })
    expect(consented.request.status?.approvals).toHaveLength(1)
    expect(consented.request.status?.approvals?.[0]?.user).toBe('admin')
    expect(consented.request.status?.approvals?.[0]?.digest).toBe(before.request.spec.requestDigest)
    expect(consented.request.status?.escalation?.reason).toBe('QuorumNotMet')
    expect(consented.request.status?.message).toContain('还需 1 位')
    // The queue observes the transition too, not only the mutation response.
    expect(viewOf(await listAll(), ownerPendingName).request.status?.phase).toBe('PendingAuthority')

    const applied = await agentApi.approveModificationRequest(namespace, ownerPendingName)
    expect(applied).toMatchObject({
      access: 'readonly',
      decidable: false,
      canCancel: false,
      remainingApprovals: 0,
      willExecute: false,
      actions: [],
    })
    expect(applied.request.status?.phase).toBe('Applied')
    expect(applied.request.status?.approvals?.map((approval) => approval.user)).toEqual(['admin', 'live-tenant-admin'])
    expect(applied.request.status?.execution).toMatchObject({
      executor: 'live-tenant-admin',
      outcome: 'Applied',
    })
    expect(applied.request.status?.execution?.attemptUID).toBeTruthy()
    expect(applied.request.status?.execution?.memberRequestUID).toBeTruthy()
    expect(applied.request.status?.execution?.startedAt).toBeTruthy()
    expect(applied.request.status?.execution?.finishedAt).toBeTruthy()
    expect(applied.request.status?.message).toContain('Kubernetes')
    expect(viewOf(await listAll(), ownerPendingName).request.status?.phase).toBe('Applied')

    // The one execution is spent: a second approval, consent or cancellation is
    // refused against the phase the row now has.
    await expect(agentApi.approveModificationRequest(namespace, ownerPendingName)).rejects.toMatchObject({ status: 409 })
    await expect(agentApi.consentModificationRequest(namespace, ownerPendingName, 'approve')).rejects.toMatchObject({ status: 409 })
    await expect(agentApi.cancelModificationRequest(namespace, ownerPendingName)).rejects.toMatchObject({ status: 409 })
  })

  it('executes directly from a PendingAuthority row when the caller is already counted', async () => {
    // The seeded authority row already carries the owner's counted approval.
    const applied = await agentApi.approveModificationRequest(namespace, authorityPendingName)
    expect(applied.request.status?.phase).toBe('Applied')
    expect(applied.request.status?.approvals?.map((approval) => approval.user)).toEqual(['admin', 'live-tenant-admin'])
    expect(applied.request.status?.execution).toMatchObject({ outcome: 'Applied', executor: 'live-tenant-admin' })
    expect(applied.remainingApprovals).toBe(0)
    expect(applied.actions).toEqual([])
  })

  it('records owner rejection through the consent ledger', async () => {
    const rejected = await agentApi.consentModificationRequest(namespace, ownerPendingName, 'reject', '变更窗口不合适')
    expect(rejected.request.status?.phase).toBe('Rejected')
    expect(rejected.request.status?.consent).toMatchObject({
      user: 'admin',
      decision: 'reject',
      message: '变更窗口不合适',
    })
    expect(rejected.request.status?.consent?.digest).toBe(rejected.request.spec.requestDigest)
    expect(rejected.request.status?.approvals).toEqual([])
    expect(rejected.request.status?.message).toBe('变更窗口不合适')
    expect(rejected).toMatchObject({ access: 'readonly', decidable: false, remainingApprovals: 0, actions: [] })
    expect(rejected.why).toContain('拒绝')
    expect(viewOf(await listAll(), ownerPendingName).request.status?.phase).toBe('Rejected')
  })

  it('rejects a PendingAuthority row as the target authority and keeps the consent ledger', async () => {
    const rejected = await agentApi.rejectModificationRequest(namespace, authorityPendingName, '容量不足')
    expect(rejected.request.status?.phase).toBe('Rejected')
    expect(rejected.request.status?.message).toBe('容量不足')
    expect(rejected.request.status?.consent).toMatchObject({ user: 'admin', decision: 'approve' })
    expect(rejected.request.status?.approvals).toHaveLength(1)
    expect(rejected).toMatchObject({ access: 'readonly', decidable: false, remainingApprovals: 0, actions: [] })
  })

  it('cancels pending requests and refuses cancellation once a request is terminal', async () => {
    const cancelled = await agentApi.cancelModificationRequest(namespace, ownerPendingName, '发布窗口调整')
    expect(cancelled.request.status?.phase).toBe('Cancelled')
    expect(cancelled.request.status?.message).toBe('发布窗口调整')
    expect(cancelled).toMatchObject({ access: 'readonly', decidable: false, remainingApprovals: 0, actions: [] })
    expect(cancelled.why).toContain('取消')
    await expect(agentApi.cancelModificationRequest(namespace, ownerPendingName)).rejects.toMatchObject({ status: 409 })

    const authorityCancelled = await agentApi.cancelModificationRequest(namespace, authorityPendingName)
    expect(authorityCancelled.request.status?.phase).toBe('Cancelled')
    expect(authorityCancelled.request.status?.approvals).toHaveLength(1)

    for (const name of [appliedName, rejectedByPolicyName, timedOutName, failedName, unknownName, executingName, defaultApprovedName]) {
      await expect(agentApi.cancelModificationRequest(namespace, name)).rejects.toMatchObject({ status: 409 })
    }
  })

  it('refuses actions in the wrong phase, invalid decisions, duplicates and invisible rows', async () => {
    await expect(agentApi.approveModificationRequest(namespace, ownerPendingName)).rejects.toMatchObject({ status: 409 })
    await expect(agentApi.consentModificationRequest(namespace, authorityPendingName, 'approve')).rejects.toMatchObject({
      status: 409,
    })
    await expect(agentApi.consentModificationRequest(namespace, ownerPendingName, 'maybe' as 'approve')).rejects.toMatchObject({
      status: 400,
    })
    await expect(agentApi.consentModificationRequest(namespace, ownerPendingName, 'approve', 'x'.repeat(501))).rejects.toMatchObject({
      status: 400,
    })
    await expect(agentApi.consentModificationRequest(namespace, authorityPendingName, 'approve', 'x'.repeat(501))).rejects.toMatchObject({
      status: 400,
    })

    await agentApi.consentModificationRequest(namespace, ownerPendingName, 'approve')
    await expect(agentApi.consentModificationRequest(namespace, ownerPendingName, 'approve')).rejects.toMatchObject({
      status: 409,
    })
    await expect(agentApi.rejectModificationRequest(namespace, appliedName)).rejects.toMatchObject({ status: 409 })
    await expect(agentApi.approveModificationRequest(namespace, 'mr-missing')).rejects.toMatchObject({ status: 404 })
    // A default-approved request has no human decision, even for its owner.
    for (const action of ['consent', 'approve', 'reject', 'cancel'] as const) {
      if (action === 'consent') {
        await expect(agentApi.consentModificationRequest(namespace, defaultApprovedName, 'approve')).rejects.toMatchObject({ status: 409 })
      } else if (action === 'approve') {
        await expect(agentApi.approveModificationRequest(namespace, defaultApprovedName)).rejects.toMatchObject({ status: 409 })
      } else if (action === 'reject') {
        await expect(agentApi.rejectModificationRequest(namespace, defaultApprovedName, '不应拒绝')).rejects.toMatchObject({ status: 409 })
      } else {
        await expect(agentApi.cancelModificationRequest(namespace, defaultApprovedName)).rejects.toMatchObject({ status: 409 })
      }
    }

    // The platform administrator is read-only on another tenant's request.
    await expect(agentApi.approveModificationRequest(foreignNamespace, foreignPendingName)).rejects.toMatchObject({
      status: 403,
    })
    await expect(agentApi.rejectModificationRequest(foreignNamespace, foreignPendingName)).rejects.toMatchObject({ status: 403 })
    await expect(agentApi.cancelModificationRequest(foreignNamespace, foreignPendingName)).rejects.toMatchObject({ status: 403 })
    await expect(agentApi.consentModificationRequest(foreignNamespace, foreignPendingName, 'approve')).rejects.toMatchObject({
      status: 409,
    })
  })

  it('scopes views and guardrail management by the mock role override while the owner edits the embedded policy', async () => {
    window.localStorage.setItem('kubecube-mock-role', 'user')
    const ownerOnly = await listAll()
    // The user owns the digital-retail rows but holds no authority: the foreign
    // row is absent and the pending authority row is read-only with a cancel.
    expect(ownerOnly.map((entry) => entry.request.metadata.name)).not.toContain(foreignPendingName)
    const pendingAuthority = viewOf(ownerOnly, authorityPendingName)
    expect(pendingAuthority).toMatchObject({
      access: 'readonly',
      decidable: false,
      canCancel: true,
      remainingApprovals: 1,
      willExecute: false,
      actions: ['cancel'],
    })
    expect(pendingAuthority.why).toContain('等待目标范围管理员')
    expect(viewOf(ownerOnly, ownerPendingName).actions).toEqual(['consent', 'reject', 'cancel'])
    await expect(agentApi.approveModificationRequest(namespace, authorityPendingName)).rejects.toMatchObject({ status: 403 })
    await expect(agentApi.getModificationRequest(foreignNamespace, foreignPendingName)).rejects.toMatchObject({ status: 403 })
    await expect(agentApi.getModificationRequestTechnical(foreignNamespace, foreignPendingName)).rejects.toMatchObject({ status: 403 })

    // Session policies are not guardrails: an ordinary account has no policy
    // list and cannot manage one, but may edit the policy on its own session.
    expect((await agentApi.listModificationPolicies()).items).toEqual([])
    await expect(
      agentApi.createModificationPolicy({ scope: 'tenant', tenant: 'test-retail', defaultAction: 'Manual' }),
    ).rejects.toMatchObject({ status: 403 })
    const own = await agentApi.updateSessionModificationApproval(
      'online-shop',
      'sess-audit-readonly',
      {
        defaultAction: 'Manual',
        decisionTimeout: '8m',
        allowedTools: ['request_scale_workload'],
        defaultApprovedMembers: [{ ...member(), uid: 'deployment-shop-web', tools: ['request_scale_workload'] }],
      },
      'production-shanghai',
    )
    expect(own.spec.modificationApproval?.decisionTimeout).toBe('8m')
    expect(own.spec.modificationApproval?.defaultApprovedMembers).toHaveLength(1)
    await expect(
      agentApi.updateSessionModificationApproval('online-shop', 'sess-sandbox-deploy', { decisionTimeout: '8m' }, 'production-shanghai'),
    ).rejects.toMatchObject({ status: 403 })

    window.localStorage.setItem('kubecube-mock-role', 'tenant')
    const tenantView = await listAll()
    expect(tenantView.map((entry) => entry.request.metadata.name)).not.toContain(foreignPendingName)
    expect(viewOf(tenantView, authorityPendingName)).toMatchObject({ decidable: true, actions: ['approve', 'reject', 'cancel'] })
    const tenantPolicies = await agentApi.listModificationPolicies()
    expect(tenantPolicies.items.map((policy) => policy.metadata.name).sort()).toEqual(
      [policyNames.tenantDigitalRetail, policyNames.tenantDataAi].sort(),
    )
    const created = await agentApi.createModificationPolicy({ scope: 'tenant', tenant: 'test-retail', defaultAction: 'Manual' })
    expect(created.metadata.name).toMatch(/^map-tenant-[0-9a-f]{12}$/)
    await expect(agentApi.createModificationPolicy({ scope: 'platform', defaultAction: 'Manual' })).rejects.toMatchObject({
      status: 403,
    })
    await agentApi.deleteModificationPolicy(created.metadata.name)

    window.localStorage.setItem('kubecube-mock-role', 'project')
    const projectView = await listAll()
    expect(projectView.map((entry) => entry.request.metadata.name)).not.toContain(foreignPendingName)
    expect(viewOf(projectView, authorityPendingName)).toMatchObject({ decidable: true, willExecute: true })
    const projectPolicies = await agentApi.listModificationPolicies()
    expect(projectPolicies.items.map((policy) => policy.metadata.name).sort()).toEqual(
      [policyNames.projectOnlineBusiness, policyNames.projectCustomerGrowth].sort(),
    )

    window.localStorage.setItem('kubecube-mock-role', 'reviewer')
    expect((await agentApi.listModificationPolicies()).items).toEqual([])
  })

  it('serves read-only technical YAML and diffs without server metadata or secrets', async () => {
    const technical = await agentApi.getModificationRequestTechnical(namespace, ownerPendingName)
    expect(technical.requestId).toBe(ownerPendingName)
    expect(technical.target).toMatchObject({
      cluster: 'production-shanghai',
      kind: 'Deployment',
      namespace: 'shop-staging',
      name: 'shop-web',
      uid: 'deployment-shop-web-staging-8c4e2f1a',
    })
    expect(technical.snapshot.before).toContain('apiVersion: apps/v1')
    expect(technical.snapshot.before).toContain('kind: Deployment')
    expect(technical.snapshot.before).toContain('name: shop-web')
    expect(technical.snapshot.before).toContain('namespace: shop-staging')
    expect(technical.snapshot.before).toContain('replicas: 6')
    expect(technical.snapshot.before).toContain('image: registry.example.com/shop/web:v2.8.1')
    expect(technical.snapshot.before).not.toContain('status:')
    expect(technical.snapshot.before).not.toContain('resourceVersion')
    expect(technical.snapshot.diff).toContain('--- before.yaml')
    expect(technical.snapshot.diff).toContain('+++ after.yaml')
    expect(technical.snapshot.diff).toMatch(/^-\s+replicas: 6$/m)
    expect(technical.snapshot.diff).toMatch(/^\+\s+replicas: 8$/m)
    expect(technical.snapshot.diff).not.toMatch(/^[+-].*image:/m)
    expect(technical.snapshot.truncated).toBeUndefined()
    expect(technical.note).toContain('只读快照')
    expect(technical.note).toContain('不是执行输入')

    const imageTechnical = await agentApi.getModificationRequestTechnical(namespace, authorityPendingName)
    expect(imageTechnical.snapshot.diff).toMatch(/^-\s+- image: registry\.example\.com\/shop\/web:v2\.8\.1$/m)
    expect(imageTechnical.snapshot.diff).toMatch(/^\+\s+- image: registry\.example\.com\/shop\/web:v2\.8\.2$/m)

    const restartTechnical = await agentApi.getModificationRequestTechnical(namespace, executingName)
    expect(restartTechnical.snapshot.diff).toContain('kubecube.io/modification-request')
    expect(restartTechnical.snapshot.before).not.toContain('kubecube.io/modification-request')
    expect(restartTechnical.snapshot.diff).toContain(`+        kubecube.io/modification-request: ${executingName}`)

    const foreignTechnical = await agentApi.getModificationRequestTechnical(foreignNamespace, foreignPendingName)
    expect(foreignTechnical.requestId).toBe(foreignPendingName)
    expect(foreignTechnical.snapshot.before).toContain('namespace: data-platform')

    await expect(agentApi.getModificationRequestTechnical(namespace, 'mr-missing')).rejects.toMatchObject({ status: 404 })
  })
})

describe('administrator guardrail mock', () => {
  it('lists only tenant, project and platform guardrails', async () => {
    const listed = await agentApi.listModificationPolicies()
    expect(listed.total).toBe(5)
    expect(listed.items.map((policy) => policy.metadata.name).sort()).toEqual(Object.values(policyNames).sort())
    for (const policy of listed.items) {
      expect(policy.metadata.namespace).toBe('kubecube-system')
      expect(policy.metadata.uid).toBeTruthy()
      expect(policy.metadata.creationTimestamp).toBeTruthy()
      expect(['tenant', 'project', 'platform']).toContain(policy.spec.scope)
      expect(policy.spec).not.toHaveProperty('owner')
      expect(policy.spec).not.toHaveProperty('sessionRef')
      expect(policy.spec).not.toHaveProperty('defaultApprovedMembers')
    }
    const byName = (name: string) => listed.items.find((policy) => policy.metadata.name === name)
    expect(byName(policyNames.platform)?.spec).toMatchObject({ scope: 'platform', defaultAction: 'Manual' })
    expect(byName(policyNames.platform)?.spec.decisionTimeout).toBeUndefined()
    expect(byName(policyNames.projectCustomerGrowth)?.spec).toMatchObject({
      scope: 'project',
      project: 'customer-growth',
      defaultAction: 'Reject',
      decisionTimeout: '5m',
    })
    expect(byName(policyNames.tenantDigitalRetail)?.spec).toMatchObject({
      scope: 'tenant',
      tenant: 'digital-retail',
      decisionTimeout: '12m',
    })
    expect(byName(policyNames.tenantDigitalRetail)?.spec.allowedTools).toEqual([
      'request_scale_workload',
      'request_set_container_image',
      'request_restart_workload',
    ])
    expect(listed.items.map((policy) => policy.metadata.name).join(' ')).not.toContain('session')
  })

  it('creates, updates and deletes an administrator guardrail with deterministic names', async () => {
    const tenant = 'test-retail'
    const created = await agentApi.createModificationPolicy({
      scope: 'tenant',
      tenant,
      defaultAction: 'Manual',
      decisionTimeout: '9m',
      allowedTools: ['request_scale_workload', 'request_set_container_image'],
    })
    expect(created.metadata.name).toMatch(/^map-tenant-[0-9a-f]{12}$/)
    expect(created.metadata).toMatchObject({ namespace: 'kubecube-system', resourceVersion: '1' })
    expect(created.metadata.uid).toBeTruthy()
    expect(created.metadata.creationTimestamp).toBeTruthy()
    expect(created.spec).toEqual({
      scope: 'tenant',
      tenant,
      defaultAction: 'Manual',
      decisionTimeout: '9m',
      allowedTools: ['request_scale_workload', 'request_set_container_image'],
    })
    const listedAfterCreate = await agentApi.listModificationPolicies()
    expect(listedAfterCreate.total).toBe(6)
    expect(listedAfterCreate.items.map((policy) => policy.metadata.name)).toContain(created.metadata.name)

    // One policy per scope identity: a second create is a conflict, not a
    // silently duplicated rule.
    await expect(agentApi.createModificationPolicy({ scope: 'tenant', tenant, defaultAction: 'Manual' })).rejects.toMatchObject({
      status: 409,
    })
    await expect(agentApi.createModificationPolicy({ scope: 'platform', defaultAction: 'Manual' })).rejects.toMatchObject({
      status: 409,
    })

    const updated = await agentApi.updateModificationPolicy(created.metadata.name, {
      scope: 'tenant',
      tenant,
      defaultAction: 'Reject',
      decisionTimeout: '5m',
      allowedTools: ['request_restart_workload'],
    })
    expect(updated.metadata.name).toBe(created.metadata.name)
    expect(updated.metadata.resourceVersion).toBe('2')
    expect(updated.spec).toEqual({
      scope: 'tenant',
      tenant,
      defaultAction: 'Reject',
      decisionTimeout: '5m',
      allowedTools: ['request_restart_workload'],
    })
    const listedAfterUpdate = await agentApi.listModificationPolicies()
    expect(listedAfterUpdate.items.find((policy) => policy.metadata.name === created.metadata.name)?.spec.defaultAction).toBe('Reject')

    // Scope and identity are immutable; the operator deletes and creates instead.
    await expect(
      agentApi.updateModificationPolicy(created.metadata.name, { scope: 'tenant', tenant: 'other-retail', defaultAction: 'Manual' }),
    ).rejects.toMatchObject({ status: 400 })
    await expect(
      agentApi.updateModificationPolicy(created.metadata.name, { scope: 'project', project: 'other-project', defaultAction: 'Manual' }),
    ).rejects.toMatchObject({ status: 400 })

    const deleted = await agentApi.deleteModificationPolicy(created.metadata.name)
    expect(deleted).toEqual({ deleted: true, name: created.metadata.name })
    expect((await agentApi.listModificationPolicies()).items.map((policy) => policy.metadata.name)).not.toContain(created.metadata.name)
    await expect(agentApi.deleteModificationPolicy(created.metadata.name)).rejects.toMatchObject({ status: 404 })
    await expect(
      agentApi.updateModificationPolicy(created.metadata.name, { scope: 'tenant', tenant, defaultAction: 'Manual' }),
    ).rejects.toMatchObject({
      status: 404,
    })
  })

  it('refuses session scope, legacy policy fields and invalid guardrail specs', async () => {
    const sessionLike = {
      scope: 'session',
      owner: 'admin',
      sessionRef,
      defaultAction: 'Manual',
      defaultApprovedMembers: [member({ uid: 'deployment-shop-web' })],
    }
    const invalid: Array<{ spec: unknown; message: string }> = [
      { spec: sessionLike, message: 'AgentSession' },
      { spec: { scope: 'session', defaultAction: 'Reject' }, message: 'AgentSession' },
      { spec: { scope: 'cluster', defaultAction: 'Manual' }, message: '范围' },
      { spec: { scope: 'owner', owner: 'admin', defaultAction: 'Manual' }, message: '范围' },
      { spec: { scope: 'tenant', defaultAction: 'Manual' }, message: '必须填写 tenant' },
      { spec: { scope: 'tenant', tenant: 'digital-retail', owner: 'admin', defaultAction: 'Manual' }, message: '不能填写 owner' },
      {
        spec: { scope: 'tenant', tenant: 'digital-retail', sessionRef, defaultAction: 'Manual' },
        message: '不能填写 sessionRef',
      },
      {
        spec: { scope: 'tenant', tenant: 'digital-retail', defaultAction: 'Manual', defaultApprovedMembers: [member()] },
        message: '不能填写 defaultApprovedMembers',
      },
      { spec: { scope: 'platform', owner: 'admin', defaultAction: 'Manual' }, message: '不能填写 owner' },
      { spec: { scope: 'platform', defaultAction: 'Manual', defaultApprovedMembers: [] }, message: '不能填写 defaultApprovedMembers' },
      { spec: { scope: 'tenant', tenant: 'x', defaultAction: 'Approve' }, message: '默认处理' },
      { spec: { scope: 'tenant', tenant: 'x', defaultAction: 'Manual', decisionTimeout: '30s' }, message: '1 分钟' },
      { spec: { scope: 'tenant', tenant: 'x', defaultAction: 'Manual', decisionTimeout: '25h' }, message: '24 小时' },
      { spec: { scope: 'tenant', tenant: 'x', defaultAction: 'Manual', decisionTimeout: 'soon' }, message: '格式' },
      { spec: { scope: 'tenant', tenant: 'x', defaultAction: 'Manual', allowedTools: ['resource_apply'] }, message: '非修改工具' },
      {
        spec: {
          scope: 'tenant',
          tenant: 'x',
          defaultAction: 'Manual',
          allowedTools: ['request_scale_workload', 'request_scale_workload'],
        },
        message: '重复',
      },
    ]
    for (const entry of invalid) {
      const failure = await failureOf(agentApi.createModificationPolicy(entry.spec as AgentModificationPolicySpec))
      expect(failure, JSON.stringify(entry.spec)).toMatchObject({ status: 400 })
      expect(String((failure as Error).message)).toContain(entry.message)
    }
    expect((await agentApi.listModificationPolicies()).total).toBe(5)

    // A valid spec with a mixed duration and an explicit empty allowlist is accepted.
    const created = await agentApi.createModificationPolicy({
      scope: 'tenant',
      tenant: 'validation-retail',
      defaultAction: 'Manual',
      decisionTimeout: '1h30m',
      allowedTools: [],
    })
    expect(created.spec.decisionTimeout).toBe('1h30m')
    expect(created.spec.allowedTools).toBeUndefined()
    await agentApi.deleteModificationPolicy(created.metadata.name)
  })

  it('enforces guardrail scope against the mock role and protects seeded policies from ordinary users', async () => {
    window.localStorage.setItem('kubecube-mock-role', 'user')
    await expect(
      agentApi.updateModificationPolicy(policyNames.platform, { scope: 'platform', defaultAction: 'Reject' }),
    ).rejects.toMatchObject({ status: 403 })
    await expect(agentApi.deleteModificationPolicy(policyNames.tenantDigitalRetail)).rejects.toMatchObject({ status: 403 })
    await expect(
      agentApi.createModificationPolicy({ scope: 'tenant', tenant: 'test-retail', defaultAction: 'Manual' }),
    ).rejects.toMatchObject({ status: 403 })
    expect((await agentApi.listModificationPolicies()).items).toEqual([])
  })
})

describe('embedded session modification approval mock', () => {
  it('creates a session with an embedded policy and resolves declared member UIDs', async () => {
    const created = await agentApi.createSession('online-shop', 'shop-web', {
      name: 'sess-policy-create',
      mode: 'readonly',
      modificationApproval: {
        defaultAction: 'Manual',
        decisionTimeout: '9m',
        allowedTools: ['request_scale_workload', 'request_set_container_image'],
        defaultApprovedMembers: [
          {
            cluster: 'production-shanghai',
            namespace: 'online-shop',
            kind: 'Deployment',
            name: 'shop-web',
            uid: '',
            tools: ['request_scale_workload'],
          },
        ],
      },
    })
    expect(created.spec.modificationApproval).toEqual({
      defaultAction: 'Manual',
      decisionTimeout: '9m',
      allowedTools: ['request_scale_workload', 'request_set_container_image'],
      defaultApprovedMembers: [
        {
          cluster: 'production-shanghai',
          namespace: 'online-shop',
          kind: 'Deployment',
          name: 'shop-web',
          uid: 'deployment-shop-web',
          tools: ['request_scale_workload'],
        },
      ],
    })
    expect(created.spec.modificationApproval).not.toHaveProperty('scope')
    expect(created.spec.modificationApproval).not.toHaveProperty('owner')
    expect(created.spec.modificationApproval).not.toHaveProperty('sessionRef')

    const loaded = await agentApi.getSession('online-shop', 'sess-policy-create')
    expect(loaded.spec.modificationApproval).toEqual(created.spec.modificationApproval)

    // Default-only/empty policies normalize to absent; an explicit Reject and a
    // timeout-only policy remain meaningful.
    const empty = await agentApi.createSession('online-shop', 'shop-web', {
      name: 'sess-policy-empty',
      mode: 'readonly',
      modificationApproval: {},
    })
    expect(empty.spec.modificationApproval).toBeUndefined()
    const manualOnly = await agentApi.createSession('online-shop', 'shop-web', {
      name: 'sess-policy-manual',
      mode: 'readonly',
      modificationApproval: { defaultAction: 'Manual' },
    })
    expect(manualOnly.spec.modificationApproval).toBeUndefined()
    const reject = await agentApi.createSession('online-shop', 'shop-web', {
      name: 'sess-policy-reject',
      mode: 'readonly',
      modificationApproval: { defaultAction: 'Reject' },
    })
    expect(reject.spec.modificationApproval).toEqual({ defaultAction: 'Reject' })

    // A resource-type switch travels on the session and may target declared
    // workloads of that kind, while an unlisted kind keeps the normal path.
    const autoKind = await agentApi.createSession('online-shop', 'shop-web', {
      name: 'sess-policy-auto-kind',
      mode: 'readonly',
      modificationApproval: { autoApprovedKinds: ['Deployment'] },
    })
    expect(autoKind.spec.modificationApproval).toEqual({ autoApprovedKinds: ['Deployment'] })
    expect((await agentApi.getSession('online-shop', 'sess-policy-auto-kind')).spec.modificationApproval).toEqual({
      autoApprovedKinds: ['Deployment'],
    })
  })

  it('refuses invalid embedded policies on create without storing a session', async () => {
    const before = (await agentApi.listSessions('online-shop', 'shop-web')).items.map((session) => session.metadata.name)
    const invalid: Array<{ spec: unknown; status: number; message: string }> = [
      { spec: { defaultAction: 'Approve' }, status: 400, message: '默认处理' },
      { spec: { decisionTimeout: '30s' }, status: 400, message: '1 分钟' },
      { spec: { decisionTimeout: '25h' }, status: 400, message: '24 小时' },
      { spec: { decisionTimeout: 'soon' }, status: 400, message: '格式' },
      { spec: { allowedTools: ['resource_apply'] }, status: 400, message: '非修改工具' },
      { spec: { allowedTools: ['request_scale_workload', 'request_scale_workload'] }, status: 400, message: '重复' },
      { spec: { scope: 'session', owner: 'admin', sessionRef, defaultAction: 'Reject' }, status: 400, message: '不支持字段 scope' },
      { spec: { owner: 'admin', defaultAction: 'Reject' }, status: 400, message: '不支持字段 owner' },
      { spec: { defaultAction: 'Reject', defaultApprovedMembers: [member()] }, status: 400, message: '不能配置默认审批组员' },
      { spec: { defaultAction: 'Reject', autoApprovedKinds: ['Deployment'] }, status: 400, message: '不能配置免审批资源类型' },
      { spec: { autoApprovedKinds: ['Pod'] }, status: 400, message: '仅支持 Deployment、StatefulSet 与 DaemonSet' },
      { spec: { autoApprovedKinds: ['Deployment', 'Deployment'] }, status: 400, message: '重复列出' },
      {
        spec: { allowedTools: ['request_scale_workload'], autoApprovedKinds: ['DaemonSet'] },
        status: 400,
        message: '没有可用工具',
      },
      {
        spec: { autoApprovedKinds: ['Deployment'], defaultApprovedMembers: [member()] },
        status: 400,
        message: '已设为免审批',
      },
      { spec: { defaultApprovedMembers: [member({ kind: 'ConfigMap' })] }, status: 400, message: '不受支持' },
      {
        spec: { defaultApprovedMembers: [member({ kind: 'DaemonSet', name: 'node-log-collector', tools: ['request_scale_workload'] })] },
        status: 400,
        message: '不支持工具',
      },
      { spec: { defaultApprovedMembers: [member({ tools: [] })] }, status: 400, message: '至少需要' },
      {
        spec: { allowedTools: ['request_restart_workload'], defaultApprovedMembers: [member()] },
        status: 400,
        message: '不在允许的修改工具内',
      },
      {
        spec: {
          defaultApprovedMembers: Array.from({ length: 33 }, (_, index) => member({ name: `shop-${index}` })),
        },
        status: 400,
        message: '最多配置 32',
      },
      {
        spec: { defaultApprovedMembers: [member({ name: 'not-declared' })] },
        status: 400,
        message: '不是会话所属资源组的工作负载成员',
      },
      { spec: { defaultApprovedMembers: [member({ cluster: 'other-cluster' })] }, status: 400, message: '集群或命名空间' },
      { spec: { defaultApprovedMembers: [member({ uid: 'wrong-uid' })] }, status: 409, message: 'UID' },
      {
        spec: {
          defaultApprovedMembers: [member(), member({ uid: 'deployment-shop-web' })],
        },
        status: 400,
        message: '重复列出',
      },
      {
        spec: { defaultApprovedMembers: [member({ kind: 'StatefulSet', name: 'redis-cart' })] },
        status: 400,
        message: '不是会话所属资源组的工作负载成员',
      },
    ]
    for (const [index, entry] of invalid.entries()) {
      const failure = await failureOf(
        agentApi.createSession('online-shop', 'shop-web', {
          name: `sess-invalid-${index}`,
          mode: 'readonly',
          modificationApproval: entry.spec as AgentSessionModificationApproval,
        }),
      )
      expect(failure, JSON.stringify(entry.spec)).toMatchObject({ status: entry.status })
      expect(String((failure as Error).message)).toContain(entry.message)
    }
    const after = (await agentApi.listSessions('online-shop', 'shop-web')).items.map((session) => session.metadata.name)
    expect(after).toEqual(before)
  })

  it('updates and clears the embedded policy through the session PUT and refuses invalid callers', async () => {
    const created = await agentApi.createSession('online-shop', 'shop-web', { name: 'sess-policy-put', mode: 'readonly' })
    expect(created.spec.modificationApproval).toBeUndefined()

    const updated = await agentApi.updateSessionModificationApproval(
      'online-shop',
      'sess-policy-put',
      {
        defaultAction: 'Manual',
        decisionTimeout: '8m',
        allowedTools: ['request_restart_workload'],
        defaultApprovedMembers: [{ ...member({ tools: ['request_restart_workload'] }) }],
      },
      'production-shanghai',
    )
    expect(updated.metadata.name).toBe('sess-policy-put')
    expect(updated.spec.modificationApproval).toEqual({
      defaultAction: 'Manual',
      decisionTimeout: '8m',
      allowedTools: ['request_restart_workload'],
      defaultApprovedMembers: [
        {
          cluster: 'production-shanghai',
          namespace: 'online-shop',
          kind: 'Deployment',
          name: 'shop-web',
          uid: 'deployment-shop-web',
          tools: ['request_restart_workload'],
        },
      ],
    })
    expect((await agentApi.getSession('online-shop', 'sess-policy-put')).spec.modificationApproval).toEqual(
      updated.spec.modificationApproval,
    )

    // Whole-value replacement: omitted optional fields clear.
    const rejected = await agentApi.updateSessionModificationApproval(
      'online-shop',
      'sess-policy-put',
      { defaultAction: 'Reject' },
      'production-shanghai',
    )
    expect(rejected.spec.modificationApproval).toEqual({ defaultAction: 'Reject' })

    const cleared = await agentApi.updateSessionModificationApproval('online-shop', 'sess-policy-put', {}, 'production-shanghai')
    expect(cleared.spec.modificationApproval).toBeUndefined()
    await agentApi.updateSessionModificationApproval('online-shop', 'sess-policy-put', { decisionTimeout: '7m' }, 'production-shanghai')
    const clearedNull = await agentApi.updateSessionModificationApproval('online-shop', 'sess-policy-put', null, 'production-shanghai')
    expect(clearedNull.spec.modificationApproval).toBeUndefined()

    // Owner-only, and a failed update leaves the existing policy untouched.
    const seededBefore = (await agentApi.getSession('online-shop', 'sess-audit-readonly')).spec.modificationApproval
    await expect(
      agentApi.updateSessionModificationApproval('online-shop', 'sess-sandbox-deploy', { decisionTimeout: '8m' }, 'production-shanghai'),
    ).rejects.toMatchObject({ status: 403 })
    await expect(
      agentApi.updateSessionModificationApproval('online-shop', 'sess-missing', { decisionTimeout: '8m' }, 'production-shanghai'),
    ).rejects.toMatchObject({ status: 404 })
    const missingSpec = await failureOf(
      request({
        url: '/api/v1/cube/agentsessions/online-shop/sess-audit-readonly/modification-approval',
        method: 'PUT',
        params: { cluster: 'production-shanghai' },
        data: {},
        silent: true,
      }),
    )
    expect(missingSpec).toMatchObject({ status: 400 })
    expect(String((missingSpec as Error).message)).toContain('spec')
    const legacy = await failureOf(
      agentApi.updateSessionModificationApproval(
        'online-shop',
        'sess-audit-readonly',
        { scope: 'session', owner: 'admin' } as unknown as AgentSessionModificationApproval,
        'production-shanghai',
      ),
    )
    expect(legacy).toMatchObject({ status: 400 })
    expect(String((legacy as Error).message)).toContain('不支持字段 scope')
    const badMember = await failureOf(
      agentApi.updateSessionModificationApproval(
        'online-shop',
        'sess-audit-readonly',
        { defaultApprovedMembers: [member({ name: 'not-declared' })] },
        'production-shanghai',
      ),
    )
    expect(badMember).toMatchObject({ status: 400 })
    const mismatchedUid = await failureOf(
      agentApi.updateSessionModificationApproval(
        'online-shop',
        'sess-audit-readonly',
        { defaultApprovedMembers: [member({ uid: 'wrong-uid' })] },
        'production-shanghai',
      ),
    )
    expect(mismatchedUid).toMatchObject({ status: 409 })
    expect((await agentApi.getSession('online-shop', 'sess-audit-readonly')).spec.modificationApproval).toEqual(seededBefore)

    // Grain workspaces do not expose or accept a session approval policy.
    const grainName = `grain-policy-${Date.now().toString(36)}`
    await agentApi.createSession(grainNamespace, 'vendor-portal', { name: grainName, mode: 'readonly' }, grainCluster)
    await expect(
      agentApi.updateSessionModificationApproval(grainNamespace, grainName, { decisionTimeout: '8m' }, grainCluster),
    ).rejects.toMatchObject({ status: 400 })
  })

  it('rebuilds a terminal same-name session, inherits its policy, keeps old records and returns a new UID', async () => {
    const old = await agentApi.getSession('online-shop', 'sess-audit-readonly')
    const oldPolicy = old.spec.modificationApproval
    expect(oldPolicy?.defaultApprovedMembers?.[0]?.uid).toBe('deployment-shop-web')
    await agentApi.revokeSession('online-shop', 'sess-audit-readonly')

    const rebuilt = await agentApi.createSession('online-shop', 'shop-web', {
      name: 'sess-audit-readonly',
      mode: 'readonly',
      recreate: true,
    })
    expect(rebuilt.metadata.uid).not.toBe(old.metadata.uid)
    expect(rebuilt.status?.phase).toBe('Pending')
    expect(rebuilt.spec.modificationApproval).toEqual(oldPolicy)

    const sessions = (await agentApi.listSessions('online-shop', 'shop-web')).items
    const sameName = sessions.filter((session) => session.metadata.name === 'sess-audit-readonly')
    expect(sameName).toHaveLength(1)
    expect(sameName[0]?.metadata.uid).toBe(rebuilt.metadata.uid)
    expect((await agentApi.getSession('online-shop', 'sess-audit-readonly')).metadata.uid).toBe(rebuilt.metadata.uid)

    // Old requests and grants remain; only the session record was replaced.
    const requests = await agentApi.listModificationRequests()
    expect(requests.total).toBe(11)
    expect(requests.items.find((view) => view.request.metadata.name === defaultApprovedName)?.request.spec.sessionRef).toEqual(sessionRef)
    const grants = await agentApi.listAgentPermissions('online-shop')
    expect(grants.items.some((grant) => grant.spec.sessionRef?.uid === 'sess-sandbox-deploy-uid')).toBe(true)
  })

  it('overrides, clears, refuses and falls back on rebuild as the contract specifies', async () => {
    // An active same-name session refuses recreation and stays untouched.
    await expect(
      agentApi.createSession('online-shop', 'shop-web', { name: 'sess-audit-readonly', mode: 'readonly', recreate: true }),
    ).rejects.toMatchObject({ status: 409 })
    expect((await agentApi.getSession('online-shop', 'sess-audit-readonly')).metadata.uid).toBe('sess-audit-readonly-uid')

    // Another owner's terminal session cannot be rebuilt by this caller.
    await agentApi.revokeSession('online-shop', 'sess-sandbox-deploy')
    const foreign = await failureOf(
      agentApi.createSession('online-shop', 'shop-web', { name: 'sess-sandbox-deploy', mode: 'readonly', recreate: true }),
    )
    expect(foreign).toMatchObject({ status: 409 })
    expect((await agentApi.getSession('online-shop', 'sess-sandbox-deploy')).spec.owner?.user).toBe('ai-assistant')

    // Explicit policy wins over the old one; omitted policy inherits; `{}` clears.
    await agentApi.revokeSession('online-shop', 'sess-audit-readonly')
    const overridden = await agentApi.createSession('online-shop', 'shop-web', {
      name: 'sess-audit-readonly',
      mode: 'readonly',
      recreate: true,
      modificationApproval: { defaultAction: 'Reject' },
    })
    expect(overridden.spec.modificationApproval).toEqual({ defaultAction: 'Reject' })

    const withPolicy = await agentApi.createSession('online-shop', 'shop-web', {
      name: 'sess-rebuild-clear',
      mode: 'readonly',
      modificationApproval: { defaultAction: 'Reject' },
    })
    expect(withPolicy.spec.modificationApproval).toEqual({ defaultAction: 'Reject' })
    await agentApi.revokeSession('online-shop', 'sess-rebuild-clear')
    const cleared = await agentApi.createSession('online-shop', 'shop-web', {
      name: 'sess-rebuild-clear',
      mode: 'readonly',
      recreate: true,
      modificationApproval: {},
    })
    expect(cleared.spec.modificationApproval).toBeUndefined()

    // No old session with that name: normal create, no inheritance.
    const fresh = await agentApi.createSession('online-shop', 'shop-web', {
      name: 'sess-fresh-rebuild',
      mode: 'readonly',
      recreate: true,
      modificationApproval: { decisionTimeout: '6m' },
    })
    expect(fresh.spec.modificationApproval).toEqual({ decisionTimeout: '6m' })

    // A failed explicit policy on rebuild leaves the old record in place.
    const invalidName = 'sess-invalid-rebuild'
    await agentApi.createSession('online-shop', 'shop-web', {
      name: invalidName,
      mode: 'readonly',
      modificationApproval: { defaultAction: 'Reject' },
    })
    await agentApi.revokeSession('online-shop', invalidName)
    const invalid = await failureOf(
      agentApi.createSession('online-shop', 'shop-web', {
        name: invalidName,
        mode: 'readonly',
        recreate: true,
        modificationApproval: { defaultApprovedMembers: [member({ name: 'not-declared' })] },
      }),
    )
    expect(invalid).toMatchObject({ status: 400 })
    const kept = await agentApi.getSession('online-shop', invalidName)
    expect(kept.status?.phase).toBe('Revoked')
    expect(kept.spec.modificationApproval).toEqual({ defaultAction: 'Reject' })
  })

  it('accepts an AI workbench create carrying a top-level modificationApproval', async () => {
    const payload = await request<{ session: AgentSession; preset: string; defaultTTLSeconds: number; maxTTLSeconds: number }>({
      url: '/api/v1/cube/resourcegroups/online-shop/shop-web/ai-sessions',
      method: 'POST',
      params: { cluster: 'production-shanghai' },
      data: {
        name: 'ai-sess-policy',
        preset: 'analyze',
        modificationApproval: {
          defaultAction: 'Manual',
          allowedTools: ['request_scale_workload'],
          defaultApprovedMembers: [{ ...member(), tools: ['request_scale_workload'] }],
        },
      },
      silent: true,
    })
    expect(payload.preset).toBe('analyze')
    expect(payload.session.spec.owner).toEqual({ user: 'admin', client: 'ai-workbench' })
    expect(payload.session.spec.modificationApproval).toMatchObject({
      defaultAction: 'Manual',
      allowedTools: ['request_scale_workload'],
      defaultApprovedMembers: [
        {
          cluster: 'production-shanghai',
          namespace: 'online-shop',
          kind: 'Deployment',
          name: 'shop-web',
          uid: 'deployment-shop-web',
          tools: ['request_scale_workload'],
        },
      ],
    })
    const loaded = await agentApi.getSession('online-shop', 'ai-sess-policy')
    expect(loaded.spec.modificationApproval).toEqual(payload.session.spec.modificationApproval)
  })
})
