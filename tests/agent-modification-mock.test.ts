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
    expect(items).toHaveLength(10)

    const ownerPending = viewOf(items, ownerPendingName)
    expect(ownerPending).toMatchObject({
      access: 'decide',
      decidable: true,
      canCancel: true,
      remainingApprovals: 1,
      willExecute: true,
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
    expect(authorityPending.request.status?.consent).toMatchObject({ user: 'operator', decision: 'approve' })
    expect(authorityPending.request.status?.approvals).toHaveLength(0)
    expect(authorityPending.request.status?.escalation?.reason).toBe('OwnerRequested')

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

    expect(items.map((item) => item.request.metadata.name)).not.toContain(foreignPendingName)
  })

  it('filters the queue by namespace and phase and serves the same view on detail', async () => {
    const byPhase = await agentApi.listModificationRequests({ phase: 'PendingAuthority' })
    expect(byPhase.items.map((entry) => entry.request.metadata.name)).toEqual([authorityPendingName])
    expect((await agentApi.listModificationRequests({ phase: 'PendingUser' })).total).toBe(1)
    expect((await agentApi.listModificationRequests({ phase: 'Rejected' })).items.map((entry) => entry.request.metadata.name)).toEqual([
      rejectedByPolicyName,
    ])
    expect((await agentApi.listModificationRequests({ namespace })).total).toBe(10)
    expect((await agentApi.listModificationRequests({ namespace: foreignNamespace })).items).toEqual([])

    const detail = await agentApi.getModificationRequest(namespace, ownerPendingName)
    expect(detail.request.metadata.name).toBe(ownerPendingName)
    expect(detail.actions).toEqual(['consent', 'reject', 'cancel'])
    await expect(agentApi.getModificationRequest(foreignNamespace, foreignPendingName)).rejects.toMatchObject({ status: 403 })
    await expect(agentApi.getModificationRequest(namespace, 'mr-missing')).rejects.toMatchObject({ status: 404 })
  })

  it('executes a single bound write as the authorized owner without any escalation', async () => {
    const before = await agentApi.getModificationRequest(namespace, ownerPendingName)
    expect(before.willExecute).toBe(true)
    await expect(
      agentApi.consentModificationRequest(namespace, ownerPendingName, 'approve', undefined, { escalate: true }),
    ).rejects.toMatchObject({ status: 409 })
    const applied = await agentApi.consentModificationRequest(namespace, ownerPendingName, 'approve')
    expect(applied).toMatchObject({
      access: 'readonly',
      decidable: false,
      canCancel: false,
      remainingApprovals: 0,
      willExecute: false,
      actions: [],
    })
    expect(applied.request.status?.phase).toBe('Applied')
    expect(applied.request.status?.escalation).toBeUndefined()
    expect(applied.request.status?.consent).toMatchObject({ user: 'admin', decision: 'approve' })
    expect(applied.request.status?.approvals?.map((approval) => approval.user)).toEqual(['admin'])
    expect(applied.request.status?.execution).toMatchObject({
      executor: 'admin',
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

  it('keeps a pending request private until explicit forwarding, then lets a different administrator execute', async () => {
    window.localStorage.setItem('kubecube-mock-role', 'tenant')
    expect((await listAll()).map((item) => item.request.metadata.name)).not.toContain(ownerPendingName)
    await expect(agentApi.getModificationRequest(namespace, ownerPendingName)).rejects.toMatchObject({ status: 403 })
    await expect(agentApi.getModificationRequestTechnical(namespace, ownerPendingName)).rejects.toMatchObject({ status: 403 })
    window.localStorage.setItem('kubecube-mock-role', 'user')
    await expect(agentApi.consentModificationRequest(namespace, ownerPendingName, 'approve')).rejects.toMatchObject({ status: 409 })
    const forwarded = await agentApi.consentModificationRequest(namespace, ownerPendingName, 'approve', undefined, { escalate: true })
    expect(forwarded.request.status).toMatchObject({ phase: 'PendingAuthority', approvals: [], escalation: { reason: 'OwnerRequested' } })
    expect(forwarded.actions).toEqual(['cancel'])
    await expect(agentApi.approveModificationRequest(namespace, ownerPendingName)).rejects.toMatchObject({ status: 403 })
    window.localStorage.setItem('kubecube-mock-role', 'tenant')
    const applied = await agentApi.approveModificationRequest(namespace, ownerPendingName)
    expect(applied.request.status?.execution).toMatchObject({ outcome: 'Applied', executor: 'demo-tenant' })
    await expect(agentApi.approveModificationRequest(namespace, ownerPendingName)).rejects.toMatchObject({ status: 409 })
  })

  it('executes only a forwarded request as the target administrator', async () => {
    const applied = await agentApi.approveModificationRequest(namespace, authorityPendingName)
    expect(applied.request.status?.phase).toBe('Applied')
    expect(applied.request.status?.approvals?.map((approval) => approval.user)).toEqual(['admin'])
    expect(applied.request.status?.execution).toMatchObject({ outcome: 'Applied', executor: 'admin' })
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
    expect(rejected.request.status?.consent).toMatchObject({ user: 'operator', decision: 'approve' })
    expect(rejected.request.status?.approvals).toHaveLength(0)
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
    expect(authorityCancelled.request.status?.approvals).toHaveLength(0)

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

    // An unrelated administrator cannot read or act on another tenant's request.
    await expect(agentApi.approveModificationRequest(foreignNamespace, foreignPendingName)).rejects.toMatchObject({
      status: 403,
    })
    await expect(agentApi.rejectModificationRequest(foreignNamespace, foreignPendingName)).rejects.toMatchObject({ status: 403 })
    await expect(agentApi.cancelModificationRequest(foreignNamespace, foreignPendingName)).rejects.toMatchObject({ status: 403 })
    await expect(agentApi.consentModificationRequest(foreignNamespace, foreignPendingName, 'approve')).rejects.toMatchObject({
      status: 403,
    })
  })

  it('scopes views and guardrail management by the mock role override', async () => {
    window.localStorage.setItem('kubecube-mock-role', 'user')
    const ownerOnly = await listAll()
    // An ordinary owner sees their own requests only.
    expect(ownerOnly.map((entry) => entry.request.metadata.name)).not.toContain(foreignPendingName)
    expect(ownerOnly.map((entry) => entry.request.metadata.name)).not.toContain(authorityPendingName)
    expect(viewOf(ownerOnly, ownerPendingName).actions).toEqual(['escalate', 'reject', 'cancel'])
    await expect(agentApi.approveModificationRequest(namespace, authorityPendingName)).rejects.toMatchObject({ status: 403 })
    await expect(agentApi.getModificationRequest(foreignNamespace, foreignPendingName)).rejects.toMatchObject({ status: 403 })
    await expect(agentApi.getModificationRequestTechnical(foreignNamespace, foreignPendingName)).rejects.toMatchObject({ status: 403 })

    // Session policies are not guardrails: an ordinary account has no policy
    // list and cannot manage one, but may edit the policy on its own session.
    expect((await agentApi.listModificationPolicies()).items).toEqual([])
    await expect(
      agentApi.createModificationPolicy({ scope: 'tenant', tenant: 'test-retail', defaultAction: 'Manual' }),
    ).rejects.toMatchObject({ status: 403 })
    // Guardrails stay separate from sessions: an ordinary account manages
    // neither, and the session policy PUT route no longer exists.
    await expect(
      request({
        url: '/api/v1/cube/agentsessions/online-shop/sess-audit-readonly/modification-approval',
        method: 'PUT',
        data: { spec: {} },
      }),
    ).rejects.toMatchObject({ status: 501 })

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

    await expect(agentApi.getModificationRequestTechnical(foreignNamespace, foreignPendingName)).rejects.toMatchObject({ status: 403 })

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
      { spec: sessionLike, message: '会话管理' },
      { spec: { scope: 'session', defaultAction: 'Reject' }, message: '会话管理' },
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
