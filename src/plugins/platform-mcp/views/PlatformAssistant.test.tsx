import type { Context } from '@deepseek-ai/cordis'
import { Modal } from 'antd'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { dismissDraft, matchingDraft } from '@/domain/console-draft'
import type { PlatformMcpClient } from '../domain/client'
import type { AssistantRuntimeLike, AssistantRuntimeStatus, AssistantSession, AssistantSessionHandlers } from '../domain/runtime'
import type { PlatformMcpTool, PlatformMcpToolResult } from '../domain/types'
import { PlatformAssistant } from './PlatformAssistant'

const tools: PlatformMcpTool[] = [
  {
    name: 'list_clusters',
    title: '查询集群',
    inputSchema: { type: 'object', properties: { cluster: { type: 'string' } } },
    annotations: { readOnlyHint: true },
  },
  { name: 'update_user', title: '修改用户', annotations: { readOnlyHint: false } },
]

const rawResult: PlatformMcpToolResult = {
  content: [{ type: 'text', text: '{"items":[]}' }],
  isError: false,
  structuredContent: { result: { items: [] } },
}

function fakeClient() {
  const callToolWithResult = vi.fn(async (name: string, args: Record<string, unknown>) => {
    if (name === 'list_clusters') {
      return {
        result: rawResult,
        outcome: {
          ok: true,
          tool: name,
          arguments: args,
          result: { items: [{ name: 'cluster-a' }], total: 1 },
          navigation: { path: '/platform/cluster/list', label: '集群列表' },
        },
      }
    }
    return {
      result: rawResult,
      outcome: { ok: true, tool: name, arguments: args, result: { ok: true } },
    }
  })
  const client = {
    initialize: vi.fn(async () => undefined),
    listTools: vi.fn(async () => tools),
    callToolWithResult,
  } as unknown as PlatformMcpClient
  return { client, callToolWithResult }
}

const status: AssistantRuntimeStatus = {
  available: true,
  mode: 'llm',
  planner: 'dsh',
  provider: 'platform-openai',
  model: 'gpt-4.1',
  endpoint: '/v1/assistant',
  resourceSession: false,
  credentialToModel: false,
  humanConfirmation: true,
}

function fakeRuntime(initial = status) {
  let handlers: AssistantSessionHandlers | undefined
  const session = {
    sendPrompt: vi.fn(),
    close: vi.fn(),
  } as unknown as AssistantSession
  const runtime: AssistantRuntimeLike = {
    status: vi.fn(async () => initial),
    connect: vi.fn((next) => {
      handlers = next
      return session
    }),
  }
  return {
    runtime,
    session,
    handlers: () => {
      if (!handlers) throw new Error('the algorithm has not connected yet')
      return handlers
    },
  }
}

function fakeContext(account = '') {
  const navigate = vi.fn(async () => true)
  const ctx = { router: { navigate }, auth: { user: { AccountId: account } } } as unknown as Context
  return { ctx, navigate }
}

async function openAssistant(client: PlatformMcpClient, runtime: AssistantRuntimeLike, ctx = fakeContext().ctx) {
  render(
    <PlatformAssistant ctx={ctx} client={client} runtime={runtime} pageContext={() => ({ route: '/control/clusters', cluster: 'c1' })} />,
  )
  fireEvent.click(screen.getByRole('button', { name: '打开 KubeCube 助手' }))
  await waitFor(() => expect(client.listTools).toHaveBeenCalled())
  await waitFor(() => expect((screen.getByRole('button', { name: '查看集群' }) as HTMLButtonElement).disabled).toBe(false))
  return await screen.findByLabelText('平台助手输入')
}

function sendQuestion(input: HTMLElement, text: string) {
  fireEvent.change(input, { target: { value: text } })
  fireEvent.click(screen.getByRole('button', { name: /发\s*送/ }))
}

function emitTool(runtime: ReturnType<typeof fakeRuntime>, id: string, name: string, args: Record<string, unknown> = {}) {
  const reply = vi.fn()
  runtime.handlers().onTool({ id, name, arguments: args }, reply)
  return reply
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('PlatformAssistant', () => {
  it('connects on the first question, relays the raw MCP result and opens the page', async () => {
    const { client, callToolWithResult } = fakeClient()
    const { ctx, navigate } = fakeContext()
    const rt = fakeRuntime()
    const input = await openAssistant(client, rt.runtime, ctx)
    expect(rt.runtime.connect).not.toHaveBeenCalled()

    sendQuestion(input, '查看集群')
    await waitFor(() => expect(rt.session.sendPrompt).toHaveBeenCalledTimes(1))
    expect(rt.runtime.connect).toHaveBeenCalledTimes(1)
    expect(rt.session.sendPrompt).toHaveBeenCalledWith('查看集群', { route: '/control/clusters', cluster: 'c1' }, tools)

    const reply = emitTool(rt, 'call-1', 'list_clusters')
    await waitFor(() => expect(callToolWithResult).toHaveBeenCalledWith('list_clusters', {}))
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/platform/cluster/list'))
    await waitFor(() => expect(reply).toHaveBeenCalledWith(rawResult, false))

    await act(async () => {
      rt.handlers().onDone()
    })
    sendQuestion(input, '再查一次')
    await waitFor(() => expect(rt.session.sendPrompt).toHaveBeenCalledTimes(2))
    expect(rt.runtime.connect).toHaveBeenCalledTimes(1)
  })

  it('refuses a tool outside the discovered directory and returns an MCP error result', async () => {
    const { client, callToolWithResult } = fakeClient()
    const rt = fakeRuntime()
    const input = await openAssistant(client, rt.runtime)
    sendQuestion(input, '删除所有用户')
    await waitFor(() => expect(rt.session.sendPrompt).toHaveBeenCalled())

    const reply = emitTool(rt, 'call-1', 'delete_everything')
    await waitFor(() => expect(reply).toHaveBeenCalled())
    expect(callToolWithResult).not.toHaveBeenCalled()
    expect(reply.mock.calls[0][1]).toBe(true)
    expect(reply.mock.calls[0][0].isError).toBe(true)
    expect(await screen.findByText(/当前平台没有提供工具/)).toBeTruthy()
  })

  it('confirms a non-read-only tool before calling the platform', async () => {
    const confirm = vi.spyOn(Modal, 'confirm')
    const { client, callToolWithResult } = fakeClient()
    const rt = fakeRuntime()
    const input = await openAssistant(client, rt.runtime)
    sendQuestion(input, '修改用户')
    await waitFor(() => expect(rt.session.sendPrompt).toHaveBeenCalled())

    const reply = emitTool(rt, 'call-1', 'update_user', { user: 'alice' })
    await waitFor(() => expect(confirm).toHaveBeenCalled())
    expect(callToolWithResult).not.toHaveBeenCalled()
    const config = confirm.mock.calls[0][0]
    expect(config.title).toBe('确认执行平台操作')
    await act(async () => {
      config.onOk?.()
    })
    await waitFor(() => expect(callToolWithResult).toHaveBeenCalledWith('update_user', { user: 'alice' }))
    await waitFor(() => expect(reply).toHaveBeenCalledWith(rawResult, false))
  })

  it('disconnects and stops when the person declines confirmation', async () => {
    const confirm = vi.spyOn(Modal, 'confirm')
    const { client, callToolWithResult } = fakeClient()
    const rt = fakeRuntime()
    const input = await openAssistant(client, rt.runtime)
    sendQuestion(input, '修改用户')
    await waitFor(() => expect(rt.session.sendPrompt).toHaveBeenCalled())

    const reply = emitTool(rt, 'call-1', 'update_user', { user: 'alice' })
    await waitFor(() => expect(confirm).toHaveBeenCalled())
    await act(async () => {
      confirm.mock.calls[0][0].onCancel?.()
    })
    await waitFor(() => expect(rt.session.close).toHaveBeenCalled())
    expect(callToolWithResult).not.toHaveBeenCalled()
    expect(reply).not.toHaveBeenCalled()
    expect(await screen.findByText(/已取消调用.*助手连接已断开/)).toBeTruthy()
  })

  it('keeps the browser tool directory usable for a direct platform call', async () => {
    const { client, callToolWithResult } = fakeClient()
    const rt = fakeRuntime()
    await openAssistant(client, rt.runtime)
    fireEvent.click(screen.getByText('可用平台工具（2）'))
    fireEvent.click(await screen.findByRole('button', { name: '查询集群' }))
    await waitFor(() => expect(screen.getByText('核对参数 · list_clusters')).toBeTruthy())
    fireEvent.change(screen.getByLabelText('cluster'), { target: { value: 'c1' } })
    fireEvent.click(screen.getByRole('button', { name: /继\s*续/ }))

    await waitFor(() => expect(callToolWithResult).toHaveBeenCalledWith('list_clusters', { cluster: 'c1' }))
    expect(rt.session.sendPrompt).not.toHaveBeenCalled()
  })

  it('opens the console form a prepare_* tool returns and stages its draft', async () => {
    const tool = 'prepare_agent_session'
    const path = '/control/agent/sessions?cluster=remote&tenant=shop&view=group&namespace=demo&group=web'
    const scope = { namespace: 'demo', group: 'web', cluster: 'remote' }
    const action = 'agent_session_create'
    const { client } = fakeClient()
    vi.mocked(client.listTools).mockResolvedValue([{ name: tool, annotations: { readOnlyHint: true } }])
    vi.mocked(client.callToolWithResult).mockResolvedValue({
      result: { content: [], isError: false },
      outcome: {
        ok: true,
        tool,
        arguments: {},
        navigation: { path },
        result: {
          draftId: 'draft-1',
          action,
          target: scope,
          fields: { session: 'staging' },
          missingFields: [],
          permission: { allowed: true },
          requiresHumanSubmit: true,
          form: action,
          summary: '资源会话表单',
          note: 'The session form is completed by a human.',
          consolePath: path,
        },
      },
    })
    const { ctx, navigate } = fakeContext('alice')
    const rt = fakeRuntime()
    const input = await openAssistant(client, rt.runtime, ctx)
    sendQuestion(input, '创建资源会话')
    await waitFor(() => expect(rt.session.sendPrompt).toHaveBeenCalled())

    emitTool(rt, 'call-1', tool)
    const destination = '/control/agent/sessions?cluster=remote&tenant=shop&view=group&namespace=demo&group=web'
    await waitFor(() => expect(navigate).toHaveBeenCalledWith(destination))
    await waitFor(() => expect(screen.getByText(/需要人工确认/)).toBeTruthy())
    const draft = matchingDraft('alice', '/control/agent/sessions', action, scope)
    expect(draft?.draftId).toBe('draft-1')
    expect(draft?.fields.session).toBe('staging')
    if (draft) dismissDraft(draft)
    fireEvent.click(await screen.findByRole('button', { name: '打开目标页' }))
    expect(navigate).toHaveBeenNthCalledWith(2, destination)
    expect(matchingDraft('alice', '/control/agent/sessions', action, scope)).toBeNull()
  })

  it('terminates and clears the conversation when the drawer closes', async () => {
    const { client } = fakeClient()
    const rt = fakeRuntime()
    const input = await openAssistant(client, rt.runtime)
    sendQuestion(input, 'first-question')
    await waitFor(() => expect(rt.session.sendPrompt).toHaveBeenCalled())

    const close = document.querySelector('.ant-drawer-close')
    expect(close).not.toBeNull()
    fireEvent.click(close as Element)
    expect(rt.session.close).toHaveBeenCalled()
    expect(screen.queryByText('first-question')).toBeNull()
    expect(rt.session.sendPrompt).toHaveBeenCalledTimes(1)

    act(() => {
      rt.handlers().onMessage('late-message')
    })
    expect(screen.queryByText('late-message')).toBeNull()
  })

  it('shows the status interface without a local-planning fallback', async () => {
    const { client } = fakeClient()
    const rt = fakeRuntime({ ...status, mode: 'unavailable', planner: 'dsh' })
    await openAssistant(client, rt.runtime)
    await waitFor(() => expect(rt.runtime.status).toHaveBeenCalled())
    await waitFor(() => expect(screen.getByText('小助手运行时或模型不可用，请联系平台管理员。')).toBeTruthy())
    expect(screen.getByText(/手工平台操作不受影响/)).toBeTruthy()
    expect(screen.queryByText(/本地规划/)).toBeNull()
  })

  it('reloads tools only after an explicit refresh', async () => {
    const { client } = fakeClient()
    const rt = fakeRuntime()
    await openAssistant(client, rt.runtime)
    expect(client.listTools).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: '刷新工具' }))
    await waitFor(() => expect(client.listTools).toHaveBeenCalledTimes(2))
  })
})
