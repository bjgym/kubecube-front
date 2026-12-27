import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createAIEnvironment,
  getAIEnvironmentOptions,
  listAIEnvironments,
  startAIEnvironmentTask,
  stopAIEnvironment,
} from '@/api/agent-environment'
import { request } from '@/api/http'
import {
  AI_ENVIRONMENT_STATE_LABEL,
  aiEnvironmentQueryKey,
  aiEnvironmentTtlChoices,
  AI_ENVIRONMENT_TTL_OPTIONS,
  UNLIMITED_TTL_SECONDS,
} from '@/domain/agent-environment'

vi.mock('@/api/http', () => ({ request: vi.fn() }))

afterEach(() => {
  vi.resetAllMocks()
})

describe('AI working environment lifetime choices', () => {
  it('offers the supported durations up to seven days plus unlimited when allowed', () => {
    expect(AI_ENVIRONMENT_TTL_OPTIONS.map((choice) => choice.label)).toEqual(['2 小时', '4 小时', '8 小时', '24 小时', '7 天', '不限制'])
    expect(aiEnvironmentTtlChoices(7 * 24 * 3600, true)).toEqual([
      { seconds: 2 * 3600, label: '2 小时' },
      { seconds: 4 * 3600, label: '4 小时' },
      { seconds: 8 * 3600, label: '8 小时' },
      { seconds: 24 * 3600, label: '24 小时' },
      { seconds: 7 * 24 * 3600, label: '7 天' },
      { seconds: UNLIMITED_TTL_SECONDS, label: '不限制' },
    ])
  })

  it('respects the service limit and the caller’s permission for unlimited lifetimes', () => {
    expect(aiEnvironmentTtlChoices(8 * 3600, false)).toEqual([
      { seconds: 2 * 3600, label: '2 小时' },
      { seconds: 4 * 3600, label: '4 小时' },
      { seconds: 8 * 3600, label: '8 小时' },
    ])
  })

  it('falls back to the service limit below the shortest standard choice', () => {
    expect(aiEnvironmentTtlChoices(30 * 60, false)).toEqual([{ seconds: 30 * 60, label: '30 分钟' }])
  })

  it('labels environment states', () => {
    expect(AI_ENVIRONMENT_STATE_LABEL).toEqual({
      preparing: '准备中',
      ready: '可用',
      failed: '失败',
      stopped: '已停用',
      cleanup_pending: '待清理',
    })
  })
})

describe('independent AI working environment API', () => {
  const scope = { cluster: 'pivot-cluster', namespace: 'agentenv-workloads' }
  const base = '/api/v1/agentenv/v1/ai-environments'
  const send = vi.mocked(request)

  it('keys the list and queries options by workspace alone', async () => {
    expect(aiEnvironmentQueryKey(scope.cluster, scope.namespace)).toEqual(['agentenv', 'ai-environments', scope.cluster, scope.namespace])
    send.mockResolvedValueOnce({ items: [{ id: 'ai-1' }, { id: 'ai-2' }] })
    expect(await listAIEnvironments(scope)).toEqual([{ id: 'ai-1' }, { id: 'ai-2' }])
    const options = {
      defaultTTLSeconds: 7200,
      maxTTLSeconds: 604800,
      unlimitedAllowed: false,
      defaultTemplateId: 7,
      models: [{ provider_id: 41, provider_name: '平台模型', model: 'chat-v1' }],
      templates: [
        {
          id: 7,
          name: 'builtin-agent-runtime',
          runtime_image: 'runtime:test',
          default_ttl_minutes: 120,
          browser_enabled: false,
          llm_provider_id: 41,
          llm_model: 'chat-v1',
          model_hint: '平台默认模型',
        },
      ],
    }
    send.mockResolvedValueOnce(options)
    expect(await getAIEnvironmentOptions(scope)).toEqual(options)
    expect(send).toHaveBeenNthCalledWith(1, expect.objectContaining({ url: base, params: scope }))
    expect(send).toHaveBeenNthCalledWith(2, expect.objectContaining({ url: base + '/options', params: scope }))
  })

  it('sends the runtime template and model without any group fields and operates on the returned ID', async () => {
    const environment = {
      id: 'ai-1',
      name: 'tools',
      environment_id: 'runtime-1',
      template_id: 9,
      template_name: 'browser-tools',
      llm_provider_id: 42,
      llm_model: 'code-v2',
    }
    send.mockResolvedValue({ environment })
    const created = await createAIEnvironment({
      ...scope,
      name: 'tools',
      templateId: 9,
      ttlSeconds: 7200,
      llmProviderId: 42,
      llmModel: 'code-v2',
    })
    expect(created).toEqual(environment)
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        url: base,
        method: 'POST',
        data: { ...scope, name: 'tools', template_id: 9, ttl_seconds: 7200, llm_provider_id: 42, llm_model: 'code-v2' },
      }),
    )
    await startAIEnvironmentTask(created.id, '检查开发工具')
    await stopAIEnvironment(created.id)
    expect(send).toHaveBeenNthCalledWith(2, expect.objectContaining({ url: base + '/ai-1/tasks', data: { prompt: '检查开发工具' } }))
    expect(send).toHaveBeenNthCalledWith(3, expect.objectContaining({ url: base + '/ai-1/stop', method: 'POST' }))
  })
})
