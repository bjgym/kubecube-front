import { describe, expect, it } from 'vitest'
import {
  assistantTarget,
  confirmationOf,
  describeConfirmation,
  describeToolOutcome,
  grantStatus,
  planPlatformAssistant,
  toolNeedsConfirmation,
} from './assistant'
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

describe('platform assistant planner', () => {
  it('maps common Chinese requests to declared platform tools', () => {
    expect(planPlatformAssistant({ message: '查看集群', tools, history: [] })).toEqual([
      { kind: 'tool', tool: 'list_clusters', arguments: {} },
    ])
    expect(planPlatformAssistant({ message: '查看资源组', tools, history: [] })).toEqual([
      { kind: 'tool', tool: 'list_resource_groups', arguments: {} },
    ])
    expect(planPlatformAssistant({ message: '查看权限申请', tools, history: [] })).toEqual([
      { kind: 'tool', tool: 'list_permission_requests', arguments: {} },
    ])
    expect(planPlatformAssistant({ message: '我是谁', tools, history: [] })).toEqual([{ kind: 'tool', tool: 'whoami', arguments: {} }])
  })

  it('extracts optional filters from a request', () => {
    expect(planPlatformAssistant({ message: '查看项目 tenant=digital-retail', tools, history: [] })).toEqual([
      { kind: 'tool', tool: 'list_projects', arguments: { tenant: 'digital-retail' } },
    ])
    expect(planPlatformAssistant({ message: '查看命名空间 cluster=production', tools, history: [] })).toEqual([
      { kind: 'tool', tool: 'list_namespaces', arguments: { cluster: 'production' } },
    ])
    expect(planPlatformAssistant({ message: '查看资源会话 namespace=dev group=web', tools, history: [] })).toEqual([
      { kind: 'tool', tool: 'list_agent_sessions', arguments: { namespace: 'dev', group: 'web' } },
    ])
  })

  it('accepts an explicit tool command and rejects malformed JSON', () => {
    expect(planPlatformAssistant({ message: '/tool list_clusters {"cluster":"c1"}', tools, history: [] })).toEqual([
      { kind: 'tool', tool: 'list_clusters', arguments: { cluster: 'c1' } },
    ])
    const invalid = planPlatformAssistant({ message: '/tool list_clusters nope', tools, history: [] })
    expect(invalid[0].kind).toBe('message')
    if (invalid[0].kind === 'message') expect(invalid[0].text).toContain('不是有效 JSON')
  })

  it('turns an internal console path into an explicit navigate call', () => {
    expect(planPlatformAssistant({ message: '打开 /platform/cluster/list', tools, history: [] })).toEqual([
      { kind: 'tool', tool: 'navigate', arguments: { path: '/platform/cluster/list' }, label: '打开控制台页面' },
    ])
  })

  it('requires confirmation for tools that are not explicitly read-only', () => {
    expect(toolNeedsConfirmation(tools[1])).toBe(false)
    expect(toolNeedsConfirmation(tools[8])).toBe(false)
    expect(toolNeedsConfirmation(tools[9])).toBe(true)
    expect(toolNeedsConfirmation({ name: 'delete_user', annotations: { readOnlyHint: true } })).toBe(true)
    expect(toolNeedsConfirmation({ name: 'create_grant', annotations: {} })).toBe(true)
  })
})

describe('platform assistant result helpers', () => {
  it('moves legacy session confirmations only, even when the tool returns no navigation', () => {
    const consolePath = '/control/agent/resource-groups/demo/web?cluster=remote'
    const confirmation = { required: true, action: 'agent_session_revoke', consolePath }
    expect(assistantTarget(undefined, confirmation)?.path).toBe(
      '/control/agent/sessions?cluster=remote&view=group&namespace=demo&group=web',
    )
    const current = { path: '/control/agent/sessions?session=existing' }
    expect(assistantTarget(current, confirmation)).toEqual(current)
    expect(assistantTarget(undefined, { ...confirmation, action: 'resource_group_member_declare' })?.path).toBe(consolePath)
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

  it('reports a prepare_* confirmation as a human action and opens its form', () => {
    const confirmation = confirmationOf({
      required: true,
      action: 'resource_group_member_declare',
      summary: '资源组成员表单',
      consolePath: '/control/agent/resource-groups/demo/web',
      prefill: { action: 'declare', kind: 'Deployment', name: 'frontend' },
      note: 'The member form is completed by a human.',
    })
    expect(confirmation).not.toBeNull()
    if (!confirmation) throw new Error('the confirmation must be parsed')
    expect(confirmation.consolePath).toBe('/control/agent/resource-groups/demo/web')
    expect(confirmation.prefill).toEqual({ action: 'declare', kind: 'Deployment', name: 'frontend' })
    expect(describeConfirmation(confirmation)).toContain('需要人工确认')
    expect(describeToolOutcome({ ok: true, tool: 'prepare_resource_group_member', arguments: {}, result: confirmation })).toContain(
      '助手不会自行执行',
    )
    expect(confirmationOf({ required: false })).toBeNull()
    expect(confirmationOf({ result: { items: [] } })).toBeNull()
  })
})
