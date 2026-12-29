import { describe, expect, it } from 'vitest'
import { assistantTarget, describeDraftResult, describeToolOutcome, draftResultOf, grantStatus, toolNeedsConfirmation } from './assistant'
import type { PlatformMcpTool } from './types'

const tools: PlatformMcpTool[] = [
  { name: 'whoami', annotations: { readOnlyHint: true } },
  { name: 'list_clusters', annotations: { readOnlyHint: true } },
  { name: 'list_tenants', annotations: { readOnlyHint: true } },
  { name: 'list_projects', annotations: { readOnlyHint: true } },
  { name: 'list_namespaces', annotations: { readOnlyHint: true } },
  { name: 'list_resource_groups', annotations: { readOnlyHint: true } },
  { name: 'list_agent_sessions', annotations: { readOnlyHint: true } },
  { name: 'list_permission_requests', annotations: { readOnlyHint: true } },
  { name: 'navigate', annotations: { readOnlyHint: true } },
  { name: 'update_user', annotations: { readOnlyHint: false } },
]

describe('tool confirmation', () => {
  it('requires confirmation for tools that are not explicitly read-only', () => {
    expect(toolNeedsConfirmation(tools[1])).toBe(false)
    expect(toolNeedsConfirmation(tools[8])).toBe(false)
    expect(toolNeedsConfirmation(tools[9])).toBe(true)
    expect(toolNeedsConfirmation({ name: 'delete_user', annotations: { readOnlyHint: true } })).toBe(true)
    expect(toolNeedsConfirmation({ name: 'create_grant', annotations: {} })).toBe(true)
  })
})

describe('platform assistant result helpers', () => {
  it('uses the server form destination when the tool returns no navigation', () => {
    const consolePath = '/control/agent/sessions?cluster=remote&view=group&namespace=demo&group=web'
    const draft = {
      draftId: 'draft-1',
      action: 'agent_session_revoke',
      target: { namespace: 'demo', group: 'web', cluster: 'remote' },
      fields: {},
      missingFields: [],
      permission: { allowed: true as const },
      requiresHumanSubmit: true as const,
      form: 'agent_session_revoke',
      consolePath,
    }
    expect(assistantTarget(undefined, draft)?.path).toBe('/control/agent/sessions?cluster=remote&view=group&namespace=demo&group=web')
    const current = { path: '/control/agent/sessions?session=existing' }
    expect(assistantTarget(current, draft)).toEqual(current)
    expect(assistantTarget(undefined, { ...draft, action: 'resource_group_member_declare' })?.path).toBe(consolePath)
  })

  it('summarises list results without exposing a credential', () => {
    const text = describeToolOutcome({
      ok: true,
      tool: 'list_clusters',
      arguments: {},
      result: { items: [{ name: 'cluster-a' }, { name: 'cluster-b' }], total: 2 },
    })
    expect(text).toContain('已返回 2 项')
    expect(text).toContain('cluster-a')
  })

  it('derives grant status from revocation and expiry', () => {
    const base = {
      id: 'g1',
      owner: 'alice',
      client: 'vscode',
      createdAt: '2026-01-01T00:00:00Z',
      expiresAt: '2026-01-01T01:00:00Z',
      revoked: false,
    }
    expect(grantStatus(base, Date.parse('2026-01-01T00:30:00Z'))).toBe('active')
    expect(grantStatus(base, Date.parse('2026-01-01T02:00:00Z'))).toBe('expired')
    expect(grantStatus({ ...base, revoked: true }, Date.parse('2026-01-01T00:30:00Z'))).toBe('revoked')
  })

  it('parses a normalized form result as a human action and opens its form', () => {
    const result = {
      draftId: 'draft-1',
      action: 'resource_group_member_declare',
      target: { namespace: 'demo', group: 'web', cluster: 'remote' },
      fields: { kind: 'Deployment', name: 'frontend' },
      missingFields: [],
      permission: { allowed: true },
      requiresHumanSubmit: true,
      form: 'resource_group_member_declare',
      summary: '资源组成员表单',
      consolePath: '/control/agent/resource-groups/demo/web',
      note: 'The member form is completed by a human.',
    }
    const draft = draftResultOf(result)
    expect(draft).not.toBeNull()
    if (!draft) throw new Error('the form result must be parsed')
    expect(draft.consolePath).toBe('/control/agent/resource-groups/demo/web')
    expect(draft.target).toEqual({ namespace: 'demo', group: 'web', cluster: 'remote' })
    expect(draft.fields).toEqual({ kind: 'Deployment', name: 'frontend' })
    expect(draft.draftId).toBe('draft-1')
    expect(describeDraftResult(draft)).toContain('需要人工确认')
    expect(describeToolOutcome({ ok: true, tool: 'prepare_resource_group_member', arguments: {}, result })).toContain('助手不会自行执行')
    expect(draftResultOf({ required: true, action: 'resource_group_member_declare' })).toBeNull()
    expect(draftResultOf({ ...result, requiresHumanSubmit: false })).toBeNull()
    expect(draftResultOf({ ...result, permission: { allowed: false } })).toBeNull()
  })
})
