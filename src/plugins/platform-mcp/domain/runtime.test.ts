import { describe, expect, it, vi } from 'vitest'
import { planPlatformAssistant } from './assistant'
import { AssistantRuntime, createAssistantPlanner, type AssistantPlanResponse, type AssistantRuntimeLike } from './runtime'
import type { PlatformMcpTool } from './types'

const tools: PlatformMcpTool[] = [
  { name: 'list_clusters', annotations: { readOnlyHint: true } },
  { name: 'list_resource_groups', annotations: { readOnlyHint: true } },
  { name: 'update_user', annotations: { readOnlyHint: false } },
]

describe('AssistantRuntime', () => {
  it('plans over the agentenv runtime without sending a credential header', async () => {
    const transport = vi.fn(async (config: { url: string; method?: string; data?: unknown; headers?: Record<string, string> }) => {
      expect(config.headers?.['Authorization']).toBeUndefined()
      expect(config.url).toBe('/api/v1/agentenv/v1/assistant/plan')
      return {
        mode: 'llm',
        planner: 'kubecube-platform-assistant',
        text: '我来查询。',
        intents: [{ kind: 'tool', tool: 'list_clusters', arguments: {} }],
      }
    })
    const runtime = new AssistantRuntime(transport as never)
    const answer = await runtime.plan({
      message: '查看集群',
      tools,
      pageContext: { route: '/control/clusters?token=private-value#extra', cluster: 'pivot' },
      history: [{ role: 'user', text: '你好' }],
    })
    expect(answer.mode).toBe('llm')
    expect(answer.intents).toEqual([{ kind: 'tool', tool: 'list_clusters', arguments: {} }])
    const sent = transport.mock.calls[0][0].data as Record<string, unknown>
    expect(sent.message).toBe('查看集群')
    expect(sent.tools).toEqual([
      { name: 'list_clusters', title: undefined, description: undefined, inputSchema: undefined },
      { name: 'list_resource_groups', title: undefined, description: undefined, inputSchema: undefined },
      { name: 'update_user', title: undefined, description: undefined, inputSchema: undefined },
    ])
    expect(sent.pageContext).toEqual({ route: '/control/clusters', cluster: 'pivot' })
    expect(JSON.stringify(sent)).not.toContain('Authorization')
  })

  it('reports manual mode and the assistant invariants', async () => {
    const transport = vi.fn(async () => ({
      available: true,
      mode: 'manual',
      planner: 'kubecube-platform-assistant',
      endpoint: '/v1/assistant/plan',
      resourceSession: false,
      credentialToModel: false,
      humanConfirmation: true,
    }))
    const runtime = new AssistantRuntime(transport as never)
    await expect(runtime.status()).resolves.toEqual({
      available: true,
      mode: 'manual',
      planner: 'kubecube-platform-assistant',
      endpoint: '/v1/assistant/plan',
      resourceSession: false,
      credentialToModel: false,
      humanConfirmation: true,
    })
  })
})

describe('createAssistantPlanner', () => {
  const input = { message: '查看集群', tools, history: [] }

  it('drops intents for tools the console did not discover', async () => {
    const runtime = {
      status: vi.fn(),
      plan: vi.fn(async (): Promise<AssistantPlanResponse> => ({
        mode: 'llm',
        planner: 'kubecube-platform-assistant',
        text: '好的',
        intents: [
          { kind: 'tool', tool: 'list_clusters', arguments: {} },
          { kind: 'tool', tool: 'delete_everything', arguments: {} },
        ],
      })),
    }
    const planner = createAssistantPlanner({ runtime: runtime as unknown as AssistantRuntimeLike })
    const intents = (await planner(input)) as Array<{ kind: string; tool?: string; text?: string }>
    expect(intents.filter((intent) => intent.kind === 'tool')).toEqual([expect.objectContaining({ tool: 'list_clusters' })])
    expect(intents.some((intent) => intent.tool === 'delete_everything')).toBe(false)
  })

  it('passes the page context and falls back to the local planner on failure', async () => {
    const runtime = {
      status: vi.fn(),
      plan: vi.fn(async () => {
        throw new Error('ASSISTANT_NOT_CONFIGURED')
      }),
    }
    const planner = createAssistantPlanner({
      runtime: runtime as unknown as AssistantRuntimeLike,
      pageContext: () => ({ route: '/control/agent/resource-groups' }),
    })
    await expect(planner(input)).resolves.toEqual(planPlatformAssistant(input))
    expect(runtime.plan).toHaveBeenCalledWith(expect.objectContaining({ pageContext: { route: '/control/agent/resource-groups' } }))
  })

  it('uses the local planner when the runtime answers with nothing usable', async () => {
    const runtime = {
      status: vi.fn(),
      plan: vi.fn(async (): Promise<AssistantPlanResponse> => ({
        mode: 'manual',
        planner: 'kubecube-platform-assistant',
        intents: [{ kind: 'tool', tool: 'not_declared', arguments: {} }],
      })),
    }
    const planner = createAssistantPlanner({ runtime: runtime as unknown as AssistantRuntimeLike })
    await expect(planner(input)).resolves.toEqual(planPlatformAssistant(input))
  })

  it('surfaces the manual-mode note before the model answer', async () => {
    const runtime = {
      status: vi.fn(),
      plan: vi.fn(async (): Promise<AssistantPlanResponse> => ({
        mode: 'manual',
        planner: 'kubecube-platform-assistant',
        note: '平台 LLM 调用失败，已使用本地规划。',
        text: '我查到 2 个集群。',
        intents: [
          { kind: 'message', text: '我查到 2 个集群。' },
          { kind: 'tool', tool: 'list_clusters', arguments: {} },
        ],
      })),
    }
    const planner = createAssistantPlanner({ runtime: runtime as unknown as AssistantRuntimeLike })
    const intents = (await planner(input)) as Array<{ kind: string; text?: string; tool?: string }>
    expect(intents[0]).toEqual({ kind: 'message', text: '平台 LLM 调用失败，已使用本地规划。' })
    expect(intents[1]).toEqual({ kind: 'message', text: '我查到 2 个集群。' })
    expect(intents[2]).toEqual(expect.objectContaining({ kind: 'tool', tool: 'list_clusters' }))
  })
})
