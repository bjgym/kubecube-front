import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { http } from '@/api/http'
import { agentApi, toAgentList } from '@/api/agent'
import { canAccessResource } from '@/api/auth'
import { mockAdapter } from '@/api/mock/adapter'

const originalAdapter = http.defaults.adapter
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

beforeEach(() => {
  http.defaults.adapter = mockAdapter
})

afterEach(() => {
  http.defaults.adapter = originalAdapter
})

describe('agent API contract', () => {
  it('accepts both the platform list envelope and a bare array', () => {
    expect(toAgentList([{ metadata: { name: 'a' } }])).toEqual({ items: [{ metadata: { name: 'a' } }], total: 1 })
    expect(toAgentList({ items: [1, 2], total: 5 })).toEqual({ items: [1, 2], total: 5 })
    expect(toAgentList(undefined)).toEqual({ items: [], total: 0 })
  })

  it('asks the authorization gate before offering a member declaration', async () => {
    const declare = {
      user: 'admin',
      cluster: 'production-shanghai',
      namespace: 'online-shop',
      verb: 'create' as const,
      resource: 'resourcegroups',
      subresource: 'members',
    }
    await expect(canAccessResource(declare)).resolves.toBe(true)
    window.localStorage.setItem('kubecube-mock-deny-member-declare', '1')
    try {
      await expect(canAccessResource(declare)).resolves.toBe(false)
    } finally {
      window.localStorage.removeItem('kubecube-mock-deny-member-declare')
    }
    window.localStorage.setItem('kubecube-mock-deny-member-release', '1')
    try {
      await expect(canAccessResource({ ...declare, verb: 'delete' })).resolves.toBe(false)
      await expect(canAccessResource(declare)).resolves.toBe(true)
    } finally {
      window.localStorage.removeItem('kubecube-mock-deny-member-release')
    }
  })

  it('lists resource groups, sessions and authorizations the console renders', async () => {
    const groups = await agentApi.listResourceGroups()
    expect(groups.items.map((group) => group.metadata.name)).toContain('shop-web')
    expect(groups.items[0]?.status?.groupUID).toBeTruthy()

    const sessions = await agentApi.listSessions('online-shop', 'shop-web')
    expect(sessions.total).toBe(2)
    expect(sessions.items.map((session) => session.spec.mode).sort()).toEqual(['readonly', 'sandbox'])

    const permissions = await agentApi.listAgentPermissions()
    const absorbed = permissions.items.find((permission) => permission.metadata.name === 'perm-shop-label')
    expect(absorbed?.status?.absorbedBy).toBe('perm-shop-wide')
    const absorbedBy = permissions.items.find((permission) => permission.metadata.name === 'perm-shop-wide')
    expect(absorbedBy?.status?.absorbedCount).toBe(1)

    const resolved = await agentApi.resolveAgentPermission('online-shop', 'perm-shop-wide')
    expect(resolved).toMatchObject({ objects: 12, namespaces: 2, truncated: false })
    expect(resolved.sample?.length).toBeGreaterThan(0)
  })

  it('creates a session with 202 and no token, then issues the token once it is Ready', async () => {
    const name = `sess-contract-${Date.now().toString(36)}`
    const created = await agentApi.createSession('online-shop', 'shop-web', { name, mode: 'readonly', client: 'vitest' })
    expect(created.metadata.name).toBe(name)
    expect(created.status?.phase).toBe('Pending')
    expect(created).not.toHaveProperty('token')

    // A Pending session refuses a token: the human API's ordering is the point.
    await expect(agentApi.issueSessionToken('online-shop', name)).rejects.toMatchObject({ status: 409 })

    await wait(1000)
    const ready = await agentApi.getSession('online-shop', name)
    expect(ready.status?.phase).toBe('Ready')

    const issued = await agentApi.issueSessionToken('online-shop', name)
    expect(issued.token).toMatch(/^mcp_/)
    expect(issued.session.status?.tokenJTI).toBeTruthy()

    // The string is never stored: a later read only carries the jti.
    const reloaded = await agentApi.getSession('online-shop', name)
    expect(JSON.stringify(reloaded)).not.toContain(issued.token)
  })

  it('answers a request view with the verdict that travels beside the object', async () => {
    // The verdict is the backend's, not the console's: the row carries the
    // request, whether this caller may decide it, and the tenant it belongs to.
    const list = await agentApi.listPermissionRequests()
    const row = list.items.find((view) => view.request.metadata.name === 'pr-3d91c4a0b7f18e22')
    expect(row?.request.status?.phase).toBe('Pending')
    expect(row?.access).toBe('decide')
    expect(row?.decidable).toBe(true)
    expect(row?.tenant).toBeTruthy()

    const detail = await agentApi.getPermissionRequest('online-shop', 'pr-3d91c4a0b7f18e22')
    expect(detail.request.status?.phase).toBe('Pending')
    expect(detail.request.status?.requiredApprovers).toBe(1)
    expect(detail.decidable).toBe(true)
  })

  it('records an approval on the ledger and answers a 202 receipt', async () => {
    const receipt = await agentApi.approvePermissionRequest('online-shop', 'pr-3d91c4a0b7f18e22')
    expect(receipt.requestId).toBe('pr-3d91c4a0b7f18e22')
    expect(receipt.kind).toBe('PermissionRequest')
    expect(receipt.nextAction).toBe('await')

    const after = await agentApi.listPermissionRequests()
    const updated = after.items.find((view) => view.request.metadata.name === 'pr-3d91c4a0b7f18e22')
    expect(updated?.request.status?.approvals?.length).toBe(1)
  })

  it('reads the request scope preview as a count and lines a reader can use', async () => {
    const preview = await agentApi.resolvePermissionRequest('online-shop', 'pr-3d91c4a0b7f18e22')
    expect(preview.objects).toBe(6)
    expect(preview.namespaces).toBe(1)
    // The backend's sample is a list of objects; the console shows lines. Both
    // spellings must normalise to the same strings.
    expect(preview.sample?.length).toBeGreaterThan(0)
    expect(preview.sample?.[0]).toBe('shop-staging/Deployment/shop-web')
  })

  it('carries the covering authorization in an authorization preview', async () => {
    // The backend has always answered `absorbedBy`; the console used to drop it,
    // which hid from a reviewer that a wider grant already covers this scope.
    const preview = await agentApi.resolveAgentPermission('online-shop', 'perm-shop-label')
    expect(preview.absorbedBy).toBe('perm-shop-wide')
  })

  it('reads both halves of a scope preview through one reader', async () => {
    // The permission half is stated as data, not left to the console's own reading
    // of the spec: "is this too wide?" is a question about the permission, and an
    // object count alone cannot answer it. Both endpoints answer the same shape,
    // and reading them through two copies of the mapping is how one of them ends
    // up without a field the other has.
    const authorization = await agentApi.resolveAgentPermission('online-shop', 'perm-shop-wide')
    expect(authorization.tools).toEqual(['get_resource', 'get_events', 'get_logs'])
    expect(authorization.kinds).toEqual(['apps/v1/Deployment', 'v1/ConfigMap'])
    expect(authorization.matchLabels).toEqual({ app: 'shop-web' })
    expect(authorization.byKind).toEqual({ Deployment: 9, ConfigMap: 3 })
    expect(authorization.source).toBe('Manual')

    const request = await agentApi.resolvePermissionRequest('online-shop', 'pr-3d91c4a0b7f18e22')
    expect(request.tools).toEqual(['get_resource'])
    expect(request.request).toBe('pr-3d91c4a0b7f18e22')
    expect(request.source).toBe('Request')
  })

  it('revokes and deletes an authorization whose phase was never written', async () => {
    // A Request-sourced authorization carries no status.phase until a lifecycle
    // pass stamps one. The console used to print a Pending it invented and to
    // hide every action behind `phase === 'Active'`, so a row like this had no
    // way out; the API accepted both calls all along.
    const listed = await agentApi.listAgentPermissions()
    const row = listed.items.find((permission) => permission.metadata.name === 'perm-shop-request')
    expect(row).toBeTruthy()
    expect(row?.status?.phase).toBeUndefined()

    const revoked = await agentApi.revokeAgentPermission('online-shop', 'perm-shop-request')
    expect(revoked.status?.phase).toBe('Revoked')

    await agentApi.deleteAgentPermission('online-shop', 'perm-shop-request')
    const after = await agentApi.listAgentPermissions()
    expect(after.items.map((permission) => permission.metadata.name)).not.toContain('perm-shop-request')
  })

  it('records a pause on the baseline instead of pretending a phase will hold', async () => {
    // The baseline's phase is derived from whether the group still has a
    // session, so a revoked phase alone is recomputed back to Active on the
    // next pass - which is what made the old button answer 200 and change
    // nothing. The decision travels in the annotation, and the console reads it.
    const listed = await agentApi.listAgentPermissions()
    const baseline = listed.items.find((permission) => permission.spec.source === 'Baseline')
    expect(baseline).toBeTruthy()

    const paused = await agentApi.revokeAgentPermission(baseline?.metadata.namespace || '', baseline?.metadata.name || '')
    expect(paused.status?.phase).toBe('Revoked')
    expect(paused.metadata.annotations?.['kubecube.io/agent-baseline-paused']).toBe('true')

    const restored = await agentApi.restoreAgentPermission(baseline?.metadata.namespace || '', baseline?.metadata.name || '')
    expect(restored.metadata.annotations?.['kubecube.io/agent-baseline-paused']).toBeUndefined()
    // The phase is left for the controller to recompute from the group, so a
    // restore does not claim Active by itself.
    expect(restored.status?.phase).toBe('Revoked')
  })

  it('keeps change-request evidence bound to its change set and answers a receipt', async () => {
    const detail = await agentApi.getChangeRequest('online-shop', 'cr-7a12c4e9d0b3')
    expect(detail.spec.changeSet.digest).toBe(detail.spec.evidence?.digest)
    expect(detail.spec.evidence?.dryRun).toBe('passed')
    expect(detail.spec.evidence?.policy).toBe('passed')
    expect(detail.spec.evidence?.smokeTest).toBe('passed')
    expect(detail.status?.requiredApprovers).toBe(2)

    const receipt = await agentApi.approveChangeRequest('online-shop', 'cr-7a12c4e9d0b3')
    expect(receipt.kind).toBe('ChangeRequest')
    expect(['Pending', 'Accepted']).toContain(receipt.phase)
  })
})
