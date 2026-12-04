import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { http } from '@/api/http'
import { agentApi, toAgentList } from '@/api/agent'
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

  it('records an approval on the ledger and answers a 202 receipt', async () => {
    const detail = await agentApi.getPermissionRequest('online-shop', 'pr-3d91c4a0b7f18e22')
    expect(detail.status?.phase).toBe('Pending')
    expect(detail.status?.requiredApprovers).toBe(1)
    expect(detail.resolved?.objects).toBe(6)

    const receipt = await agentApi.approvePermissionRequest('online-shop', 'pr-3d91c4a0b7f18e22')
    expect(receipt.requestId).toBe('pr-3d91c4a0b7f18e22')
    expect(receipt.kind).toBe('PermissionRequest')
    expect(receipt.nextAction).toBe('await')

    const after = await agentApi.listPermissionRequests()
    const updated = after.items.find((request) => request.metadata.name === 'pr-3d91c4a0b7f18e22')
    expect(updated?.status?.approvals?.length).toBe(1)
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
