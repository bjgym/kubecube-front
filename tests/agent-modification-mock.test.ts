import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { agentApi } from '@/api/agent'
import { http } from '@/api/http'
import { mockAdapter } from '@/api/mock/adapter'
import { agentModificationPolicies, agentModificationRequests } from '@/api/mock/fixtures'
import type {
  AgentModificationPolicy,
  AgentModificationPolicySpec,
  AgentModificationRequest,
  AgentModificationRequestView,
} from '@/types/agent'

const originalAdapter = http.defaults.adapter

// The seeded rows are mutated by decisions, so each test starts from a fresh
// copy of the fixtures the mock adapter read. Tests in this file run serially.
const seededRequests = JSON.parse(JSON.stringify(agentModificationRequests)) as AgentModificationRequest[]
const seededPolicies = JSON.parse(JSON.stringify(agentModificationPolicies)) as AgentModificationPolicy[]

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
  sessionAuditReadonly: 'map-session-5c7a91e3d0b4',
  tenantDigitalRetail: 'map-tenant-b1cb3f6c2883',
  tenantDataAi: 'map-tenant-faf7df0c5820',
  projectOnlineBusiness: 'map-project-7f302126fa2a',
  projectCustomerGrowth: 'map-project-55d692220b5b',
  platform: 'map-platform-d032718b4345',
}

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
    })
    expect(defaultApproved.request.status?.consent).toBeUndefined()
    expect(defaultApproved.request.status?.approvals).toBeUndefined()
    expect(defaultApproved.request.status?.defaultApproval).toMatchObject({
      policy: {
        namespace: 'kubecube-system',
        name: policyNames.sessionAuditReadonly,
        uid: `policy-${policyNames.sessionAuditReadonly}-uid`,
      },
      tool: 'request_scale_workload',
      owner: 'admin',
      digest: defaultApproved.request.spec.requestDigest,
    })
    expect(defaultApproved.request.status?.defaultApproval?.message).toContain('默认审批')
    expect(defaultApproved.request.status?.execution?.executor).toBe('admin')
    expect(defaultApproved.request.status?.policies?.map((policy) => policy.name)).toContain(policyNames.sessionAuditReadonly)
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

  it('scopes views and policy management by the mock role override', async () => {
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
    const userPolicies = await agentApi.listModificationPolicies()
    expect(userPolicies.items.map((policy) => policy.metadata.name)).toEqual([policyNames.sessionAuditReadonly])
    await expect(
      agentApi.createModificationPolicy({ scope: 'tenant', tenant: 'test-retail', defaultAction: 'Manual' }),
    ).rejects.toMatchObject({ status: 403 })

    window.localStorage.setItem('kubecube-mock-role', 'tenant')
    const tenantView = await listAll()
    expect(tenantView.map((entry) => entry.request.metadata.name)).not.toContain(foreignPendingName)
    expect(viewOf(tenantView, authorityPendingName)).toMatchObject({ decidable: true, actions: ['approve', 'reject', 'cancel'] })
    const tenantPolicies = await agentApi.listModificationPolicies()
    expect(tenantPolicies.items.map((policy) => policy.metadata.name).sort()).toEqual(
      [policyNames.sessionAuditReadonly, policyNames.tenantDigitalRetail, policyNames.tenantDataAi].sort(),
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
      [policyNames.sessionAuditReadonly, policyNames.projectOnlineBusiness, policyNames.projectCustomerGrowth].sort(),
    )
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

describe('modification policy mock', () => {
  it('lists every seeded scope for the default mock role and exposes the table levers', async () => {
    const listed = await agentApi.listModificationPolicies()
    expect(listed.total).toBe(6)
    expect(listed.items.map((policy) => policy.metadata.name).sort()).toEqual(Object.values(policyNames).sort())
    for (const policy of listed.items) {
      expect(policy.metadata.namespace).toBe('kubecube-system')
      expect(policy.metadata.uid).toBeTruthy()
      expect(policy.metadata.creationTimestamp).toBeTruthy()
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
    expect(byName(policyNames.sessionAuditReadonly)?.spec).toMatchObject({
      scope: 'session',
      owner: 'admin',
      sessionRef: { namespace: 'online-shop', name: 'sess-audit-readonly', uid: 'sess-audit-readonly-uid' },
      defaultAction: 'Manual',
      decisionTimeout: '10m',
    })
    expect(byName(policyNames.sessionAuditReadonly)?.spec.defaultApprovedMembers).toEqual([
      {
        cluster: 'production-shanghai',
        namespace: 'online-shop',
        kind: 'Deployment',
        name: 'shop-web',
        uid: 'deployment-shop-web',
        tools: ['request_scale_workload', 'request_set_container_image'],
      },
    ])
  })

  it('creates, updates and deletes a policy with validation and deterministic names', async () => {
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
    expect(listedAfterCreate.total).toBe(7)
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

  it('refuses invalid policy specs instead of dropping a restriction', async () => {
    const valid: AgentModificationPolicySpec = { scope: 'tenant', tenant: 'validation-retail', defaultAction: 'Manual' }
    const sessionBase = {
      scope: 'session',
      owner: 'admin',
      sessionRef: { namespace: 'online-shop', name: 'sess-audit-readonly', uid: 'sess-audit-readonly-uid' },
    }
    const member = (overrides: Record<string, unknown> = {}) => ({
      cluster: 'production-shanghai',
      namespace: 'online-shop',
      kind: 'Deployment',
      name: 'shop-web',
      uid: '',
      tools: ['request_scale_workload'],
      ...overrides,
    })
    const invalid: Array<{ spec: unknown; message: string }> = [
      { spec: { scope: 'cluster', defaultAction: 'Manual' }, message: '范围' },
      { spec: { scope: 'owner', owner: 'admin', defaultAction: 'Manual' }, message: '范围' },
      { spec: { scope: 'tenant', defaultAction: 'Manual' }, message: '必须填写 tenant' },
      { spec: { scope: 'tenant', tenant: 'digital-retail', owner: 'admin', defaultAction: 'Manual' }, message: '不能填写 owner' },
      {
        spec: { scope: 'tenant', tenant: 'digital-retail', sessionRef: sessionBase.sessionRef, defaultAction: 'Manual' },
        message: '不能填写 sessionRef',
      },
      { spec: { scope: 'platform', owner: 'admin', defaultAction: 'Manual' }, message: '不能填写 owner' },
      { spec: { scope: 'session', owner: 'admin', defaultAction: 'Manual' }, message: 'sessionRef' },
      {
        spec: {
          scope: 'session',
          owner: 'admin',
          sessionRef: { namespace: 'online-shop', name: 'sess-audit-readonly' },
          defaultAction: 'Manual',
        },
        message: 'sessionRef',
      },
      { spec: { scope: 'session', owner: '', sessionRef: sessionBase.sessionRef, defaultAction: 'Manual' }, message: 'owner' },
      { spec: { ...sessionBase, tenant: 'digital-retail', defaultAction: 'Manual' }, message: '不能填写 tenant' },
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
      {
        spec: { scope: 'tenant', tenant: 'x', defaultAction: 'Manual', defaultApprovedMembers: [member()] },
        message: '只有会话策略',
      },
      {
        spec: { ...sessionBase, defaultAction: 'Reject', defaultApprovedMembers: [member()] },
        message: '不能配置默认审批组员',
      },
      {
        spec: {
          ...sessionBase,
          defaultAction: 'Manual',
          defaultApprovedMembers: [member({ kind: 'DaemonSet', name: 'node-log-collector' })],
        },
        message: '不支持工具 request_scale_workload',
      },
      {
        spec: {
          ...sessionBase,
          defaultAction: 'Manual',
          allowedTools: ['request_restart_workload'],
          defaultApprovedMembers: [member()],
        },
        message: '不在允许的修改工具内',
      },
      {
        spec: { ...sessionBase, defaultAction: 'Manual', defaultApprovedMembers: [member({ tools: [] })] },
        message: '至少需要配置一个修改工具',
      },
      {
        spec: { ...sessionBase, defaultAction: 'Manual', defaultApprovedMembers: [member({ kind: 'ConfigMap' })] },
        message: '不受支持',
      },
      {
        spec: { ...sessionBase, defaultAction: 'Manual', defaultApprovedMembers: [member(), member({ uid: 'deployment-shop-web' })] },
        message: '重复列出',
      },
      {
        spec: {
          ...sessionBase,
          defaultAction: 'Manual',
          defaultApprovedMembers: Array.from({ length: 33 }, (_, index) => member({ name: `shop-${index}` })),
        },
        message: '最多配置 32',
      },
    ]
    for (const entry of invalid) {
      const failure = await agentApi.createModificationPolicy(entry.spec as AgentModificationPolicySpec).catch((error: unknown) => error)
      expect(failure, JSON.stringify(entry.spec)).toMatchObject({ status: 400 })
      expect(String((failure as Error).message)).toContain(entry.message)
    }
    expect((await agentApi.listModificationPolicies()).total).toBe(6)

    // A valid spec with a mixed duration and an explicit empty allowlist is accepted.
    const created = await agentApi.createModificationPolicy({ ...valid, decisionTimeout: '1h30m', allowedTools: [] })
    expect(created.spec.decisionTimeout).toBe('1h30m')
    expect(created.spec.allowedTools).toBeUndefined()
    await agentApi.deleteModificationPolicy(created.metadata.name)
  })

  it('creates, resolves and updates one session policy with declared default-approved members', async () => {
    const sessionRef = { namespace: 'online-shop', name: 'sess-audit-readonly', uid: 'sess-audit-readonly-uid' }
    const spec: AgentModificationPolicySpec = {
      scope: 'session',
      owner: 'admin',
      sessionRef,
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
          tools: ['request_scale_workload', 'request_set_container_image'],
        },
      ],
    }
    // The seeded policy already owns this session's identity.
    await expect(agentApi.createModificationPolicy(spec)).rejects.toMatchObject({ status: 409 })
    await agentApi.deleteModificationPolicy(policyNames.sessionAuditReadonly)

    const created = await agentApi.createModificationPolicy(spec)
    expect(created.metadata.name).toMatch(/^map-session-[0-9a-f]{12}$/)
    expect(created.spec).toMatchObject({
      scope: 'session',
      owner: 'admin',
      sessionRef,
      defaultAction: 'Manual',
      decisionTimeout: '9m',
    })
    // The backend resolves a new entry's empty UID from the live declared member.
    expect(created.spec.defaultApprovedMembers).toEqual([
      {
        cluster: 'production-shanghai',
        namespace: 'online-shop',
        kind: 'Deployment',
        name: 'shop-web',
        uid: 'deployment-shop-web',
        tools: ['request_scale_workload', 'request_set_container_image'],
      },
    ])

    // PUT replaces the whole spec: omitted optional fields clear, while the
    // session identity is always required and immutable.
    const cleared = await agentApi.updateModificationPolicy(created.metadata.name, {
      scope: 'session',
      owner: 'admin',
      sessionRef,
      defaultAction: 'Manual',
      decisionTimeout: '7m',
    })
    expect(cleared.spec).toEqual({
      scope: 'session',
      owner: 'admin',
      sessionRef,
      defaultAction: 'Manual',
      decisionTimeout: '7m',
    })
    expect(cleared.spec.allowedTools).toBeUndefined()
    expect(cleared.spec.defaultApprovedMembers).toBeUndefined()

    // A returned member UID is preserved; a new empty UID resolves again.
    const readded = await agentApi.updateModificationPolicy(created.metadata.name, {
      ...spec,
      defaultApprovedMembers: [{ ...spec.defaultApprovedMembers![0], uid: 'deployment-shop-web' }],
    })
    expect(readded.spec.defaultApprovedMembers?.[0]?.uid).toBe('deployment-shop-web')
    const resolvedAgain = await agentApi.updateModificationPolicy(created.metadata.name, spec)
    expect(resolvedAgain.spec.defaultApprovedMembers?.[0]?.uid).toBe('deployment-shop-web')

    // A member outside the group's declared workloads is refused; so is a
    // session policy whose owner is not the session's actual owner.
    await expect(
      agentApi.updateModificationPolicy(created.metadata.name, {
        ...spec,
        defaultApprovedMembers: [{ ...spec.defaultApprovedMembers![0], kind: 'StatefulSet', name: 'not-declared' }],
      }),
    ).rejects.toMatchObject({ status: 400 })
    await expect(
      agentApi.createModificationPolicy({
        scope: 'session',
        owner: 'admin',
        sessionRef: { namespace: 'online-shop', name: 'sess-sandbox-deploy', uid: 'sess-sandbox-deploy-uid' },
        defaultAction: 'Manual',
      }),
    ).rejects.toMatchObject({ status: 400 })

    const updated = await agentApi.updateModificationPolicy(created.metadata.name, {
      ...spec,
      defaultAction: 'Manual',
      decisionTimeout: '6m',
    })
    expect(updated.metadata.resourceVersion).toBe('5')
    expect(updated.spec.decisionTimeout).toBe('6m')
    await agentApi.deleteModificationPolicy(created.metadata.name)
  })

  it('enforces policy scope against the mock role and protects seeded policies from ordinary users', async () => {
    window.localStorage.setItem('kubecube-mock-role', 'user')
    const sessionRef = { namespace: 'online-shop', name: 'sess-audit-readonly', uid: 'sess-audit-readonly-uid' }
    await expect(
      agentApi.updateModificationPolicy(policyNames.platform, { scope: 'platform', defaultAction: 'Reject' }),
    ).rejects.toMatchObject({ status: 403 })
    await expect(agentApi.deleteModificationPolicy(policyNames.tenantDigitalRetail)).rejects.toMatchObject({ status: 403 })
    await expect(
      agentApi.createModificationPolicy({ scope: 'session', owner: 'someone-else', sessionRef, defaultAction: 'Manual' }),
    ).rejects.toMatchObject({ status: 403 })
    // The caller may still edit the session policy that names them.
    const own = await agentApi.updateModificationPolicy(policyNames.sessionAuditReadonly, {
      scope: 'session',
      owner: 'admin',
      sessionRef,
      defaultAction: 'Manual',
      decisionTimeout: '8m',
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
    expect(own.spec.decisionTimeout).toBe('8m')
    expect(own.spec.defaultApprovedMembers).toHaveLength(1)

    window.localStorage.setItem('kubecube-mock-role', 'reviewer')
    expect((await agentApi.listModificationPolicies()).items.map((policy) => policy.metadata.name)).toEqual([
      policyNames.sessionAuditReadonly,
    ])
  })
})
