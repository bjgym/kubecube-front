import { describe, expect, it } from 'vitest'
import {
  AI_ENVIRONMENT_PRESET_LABEL,
  AI_ENVIRONMENT_STATE_LABEL,
  aiEnvironmentQueryKey,
  aiEnvironmentTtlChoices,
  AI_ENVIRONMENT_TTL_OPTIONS,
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
    })
    expect(AI_ENVIRONMENT_PRESET_LABEL).toEqual({ analyze: '只读分析', sandbox: '试用副本试改' })
    expect(aiEnvironmentQueryKey('group-uid-1')).toEqual(['agent', 'ai-environment', 'group-uid-1'])
  })
})
