import { describe, expect, it } from 'vitest'
import {
  AI_ENVIRONMENT_PRESET_LABEL,
  AI_ENVIRONMENT_STATE_LABEL,
  aiEnvironmentQueryKey,
  aiEnvironmentTtlChoices,
  AI_ENVIRONMENT_TTL_OPTIONS,
  agentEnvGroupLink,
  agentEnvGroupLinkQuery,
  linkedGroupUID,
  UNLIMITED_TTL_SECONDS,
} from '@/domain/agent-environment'

describe('AI working environment lifetime choices', () => {
  it('offers 2, 4, 8, 24 hours and no limit inside the platform ceiling', () => {
    expect(AI_ENVIRONMENT_TTL_OPTIONS.map((choice) => choice.label)).toEqual(['2 小时', '4 小时', '8 小时', '24 小时', '不限制'])
    expect(aiEnvironmentTtlChoices(24 * 3600, true)).toEqual([
      { seconds: 2 * 3600, label: '2 小时' },
      { seconds: 4 * 3600, label: '4 小时' },
      { seconds: 8 * 3600, label: '8 小时' },
      { seconds: 24 * 3600, label: '24 小时' },
      { seconds: UNLIMITED_TTL_SECONDS, label: '不限制' },
    ])
  })

  it('drops bounded choices above a group cap and hides no limit when the group sets that cap', () => {
    expect(aiEnvironmentTtlChoices(8 * 3600, false)).toEqual([
      { seconds: 2 * 3600, label: '2 小时' },
      { seconds: 4 * 3600, label: '4 小时' },
      { seconds: 8 * 3600, label: '8 小时' },
    ])
  })

  it('falls back to the group cap when it is below the shortest standard choice', () => {
    expect(aiEnvironmentTtlChoices(30 * 60, false)).toEqual([{ seconds: 30 * 60, label: '30 分钟' }])
  })

  it('labels environment states and presets and shares one query key per group', () => {
    expect(AI_ENVIRONMENT_STATE_LABEL).toEqual({
      preparing: '准备中',
      ready: '可用',
      failed: '失败',
      stopped: '已停用',
      cleanup_pending: '待清理',
    })
    expect(AI_ENVIRONMENT_PRESET_LABEL).toEqual({ analyze: '只读分析', sandbox: '试用副本试改' })
    expect(aiEnvironmentQueryKey('group-uid-1')).toEqual(['agent', 'ai-environment', 'group-uid-1'])
  })
})

describe('resource group deep link', () => {
  it('reads the group location the detail page writes and accepts no UID', () => {
    const link = { cluster: 'pivot-cluster', namespace: 'agentenv-workloads', name: 'ae-ai-verify' }
    const search = `?${agentEnvGroupLinkQuery(link)}`
    expect(agentEnvGroupLink(search)).toEqual(link)
    // The query carries only the location, so a UID cannot arrive from a URL.
    expect(search).not.toContain('uid')
    expect(agentEnvGroupLink(`${search}&uid=forged`)).toEqual(link)
  })

  it('falls back to the workspace cluster when the link names none', () => {
    expect(agentEnvGroupLink('?groupNamespace=ns&groupName=group', 'pivot-cluster')).toEqual({
      cluster: 'pivot-cluster',
      namespace: 'ns',
      name: 'group',
    })
  })

  it('ignores a partial link instead of widening the request', () => {
    expect(agentEnvGroupLink('')).toBeNull()
    expect(agentEnvGroupLink('?groupNamespace=ns')).toBeNull()
    expect(agentEnvGroupLink('?groupName=group')).toBeNull()
    expect(agentEnvGroupLink('?groupNamespace=ns&groupName=group')).toBeNull()
  })
})

describe('deep link identity comes from the server', () => {
  const link = { cluster: 'pivot-cluster', namespace: 'agentenv-workloads', name: 'ae-ai-verify' }

  it('uses the UID the server answered for the linked group', () => {
    expect(linkedGroupUID(link, { metadata: { uid: 'uid-real', namespace: 'agentenv-workloads', name: 'ae-ai-verify' } })).toBe('uid-real')
  })

  it('accepts the status UID when the object has no metadata UID yet', () => {
    expect(
      linkedGroupUID(link, { metadata: { namespace: 'agentenv-workloads', name: 'ae-ai-verify' }, status: { groupUID: 'uid-status' } }),
    ).toBe('uid-status')
  })

  it('refuses an answer for another group, so a link cannot act on the wrong one', () => {
    expect(linkedGroupUID(link, { metadata: { uid: 'uid-real', namespace: 'other-space', name: 'ae-ai-verify' } })).toBe('')
    expect(linkedGroupUID(link, { metadata: { uid: 'uid-real', namespace: 'agentenv-workloads', name: 'another-group' } })).toBe('')
    expect(linkedGroupUID(link, { metadata: { namespace: 'agentenv-workloads', name: 'ae-ai-verify' } })).toBe('')
    expect(linkedGroupUID(null, { metadata: { uid: 'uid-real' } })).toBe('')
    expect(linkedGroupUID(link, null)).toBe('')
  })
})
