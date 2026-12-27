import type { Context } from '@deepseek-ai/cordis'
import { Modal } from 'antd'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { dismissDraft, matchingDraft } from '@/domain/console-draft'
import type { PlatformMcpClient } from '../domain/client'
import type { PlatformMcpTool } from '../domain/types'
import { PlatformAssistant } from './PlatformAssistant'

const tools: PlatformMcpTool[] = [
  { name: 'list_clusters', title: '查询集群', annotations: { readOnlyHint: true } },
  { name: 'update_user', title: '修改用户', annotations: { readOnlyHint: false } },
]

function fakeClient() {
  const callTool = vi.fn(async (name: string, args: Record<string, unknown>) => {
    if (name === 'list_clusters') {
      return {
        ok: true,
        tool: name,
        arguments: args,
        result: { items: [{ name: 'cluster-a' }], total: 1 },
        navigation: { path: '/platform/cluster/list', label: '集群列表' },
      }
    }
    return { ok: true, tool: name, arguments: args, result: { ok: true } }
  })
  const client = {
    initialize: vi.fn(async () => undefined),
    listTools: vi.fn(async () => tools),
    callTool,
  } as unknown as PlatformMcpClient
  return { client, callTool }
}

function fakeContext(account = '') {
  const navigate = vi.fn(async () => true)
  const ctx = { router: { navigate }, auth: { user: { AccountId: account } } } as unknown as Context
  return { ctx, navigate }
}

async function openAssistant(client: PlatformMcpClient, ctx = fakeContext().ctx) {
  render(<PlatformAssistant ctx={ctx} client={client} />)
  fireEvent.click(screen.getByRole('button', { name: '打开 KubeCube 助手' }))
  await waitFor(() => expect(client.listTools).toHaveBeenCalled())
  await waitFor(() => expect((screen.getByRole('button', { name: '查看集群' }) as HTMLButtonElement).disabled).toBe(false))
  return await screen.findByLabelText('平台助手输入')
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('PlatformAssistant', () => {
  it('calls the platform tool and opens the associated page', async () => {
    const { client, callTool } = fakeClient()
    const { ctx, navigate } = fakeContext()
    render(<PlatformAssistant ctx={ctx} client={client} />)
    fireEvent.click(screen.getByRole('button', { name: '打开 KubeCube 助手' }))
    await waitFor(() => expect(client.listTools).toHaveBeenCalled())
    await waitFor(() => expect((screen.getByRole('button', { name: '查看集群' }) as HTMLButtonElement).disabled).toBe(false))
    const input = await screen.findByLabelText('平台助手输入')

    fireEvent.change(input, { target: { value: '查看集群' } })
    fireEvent.click(screen.getByRole('button', { name: /发\s*送/ }))

    await waitFor(() => expect(callTool).toHaveBeenCalledWith('list_clusters', {}))
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/platform/cluster/list'))
  })

  it('confirms a non-read-only tool before calling the platform', async () => {
    const confirm = vi.spyOn(Modal, 'confirm')
    const { client, callTool } = fakeClient()
    const { ctx } = fakeContext()
    render(<PlatformAssistant ctx={ctx} client={client} />)
    fireEvent.click(screen.getByRole('button', { name: '打开 KubeCube 助手' }))
    await waitFor(() => expect(client.listTools).toHaveBeenCalled())
    await waitFor(() => expect((screen.getByRole('button', { name: '查看集群' }) as HTMLButtonElement).disabled).toBe(false))
    const input = await screen.findByLabelText('平台助手输入')

    fireEvent.change(input, { target: { value: '/tool update_user {"user":"alice"}' } })
    fireEvent.click(screen.getByRole('button', { name: /发\s*送/ }))

    await waitFor(() => expect(confirm).toHaveBeenCalled())
    expect(callTool).not.toHaveBeenCalled()
    const config = confirm.mock.calls[0][0]
    expect(config.title).toBe('确认执行平台操作')
    await act(async () => {
      await config.onOk?.()
    })
    await waitFor(() => expect(callTool).toHaveBeenCalledWith('update_user', { user: 'alice' }))
  })

  it('lets a runtime-backed planner supply tool intents', async () => {
    const planner = vi.fn(async () => [{ kind: 'tool' as const, tool: 'list_clusters', arguments: {} }])
    const { client, callTool } = fakeClient()
    const { ctx } = fakeContext()
    render(<PlatformAssistant ctx={ctx} client={client} planner={planner} />)
    fireEvent.click(screen.getByRole('button', { name: '打开 KubeCube 助手' }))
    await waitFor(() => expect(client.listTools).toHaveBeenCalled())
    await waitFor(() => expect((screen.getByRole('button', { name: '查看集群' }) as HTMLButtonElement).disabled).toBe(false))
    const input = await screen.findByLabelText('平台助手输入')

    fireEvent.change(input, { target: { value: '运行一次平台查询' } })
    fireEvent.click(screen.getByRole('button', { name: /发\s*送/ }))

    await waitFor(() => expect(planner).toHaveBeenCalledWith(expect.objectContaining({ message: '运行一次平台查询' })))
    await waitFor(() => expect(callTool).toHaveBeenCalledWith('list_clusters', {}))
  })

  it('reloads tools only after an explicit refresh', async () => {
    const { client } = fakeClient()
    const input = await openAssistant(client)
    expect(input).toBeTruthy()
    expect(client.listTools).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: '刷新工具' }))
    await waitFor(() => expect(client.listTools).toHaveBeenCalledTimes(2))
  })

  it('opens the console form a prepare_* tool returns and states it changed nothing', async () => {
    const tools: PlatformMcpTool[] = [{ name: 'prepare_resource_group', title: '资源组表单', annotations: { readOnlyHint: true } }]
    const callTool = vi.fn(async (name: string, args: Record<string, unknown>) => ({
      ok: true,
      tool: name,
      arguments: args,
      result: {
        required: true,
        action: 'resource_group_create',
        summary: '资源组表单',
        consolePath: '/control/agent/resource-groups',
        prefill: { name: 'web' },
        note: 'The form is completed by a human.',
      },
    }))
    const client = {
      initialize: vi.fn(async () => undefined),
      listTools: vi.fn(async () => tools),
      callTool,
    } as unknown as PlatformMcpClient
    const { ctx, navigate } = fakeContext()
    const planner = vi.fn(async () => [{ kind: 'tool' as const, tool: 'prepare_resource_group', arguments: { name: 'web' } }])
    render(<PlatformAssistant ctx={ctx} client={client} planner={planner} />)
    fireEvent.click(screen.getByRole('button', { name: '打开 KubeCube 助手' }))
    await waitFor(() => expect(client.listTools).toHaveBeenCalled())
    const input = await screen.findByLabelText('平台助手输入')

    fireEvent.change(input, { target: { value: '创建一个资源组' } })
    fireEvent.click(screen.getByRole('button', { name: /发\s*送/ }))

    await waitFor(() => expect(callTool).toHaveBeenCalledWith('prepare_resource_group', { name: 'web' }))
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/control/agent/resource-groups'))
    await waitFor(() => expect(screen.getByText(/需要人工确认/)).toBeTruthy())
  })

  it('opens and stages a legacy session draft on the same standalone page as its action link', async () => {
    const { client } = fakeClient()
    const { ctx, navigate } = fakeContext('alice')
    const tool = 'prepare_agent_session'
    const path = '/control/agent/resource-groups/demo/web?cluster=remote&tenant=shop'
    const scope = { namespace: 'demo', group: 'web', cluster: 'remote' }
    const action = 'agent_session_create'
    vi.mocked(client.listTools).mockResolvedValue([{ name: tool, annotations: { readOnlyHint: true } }])
    vi.mocked(client.callTool).mockResolvedValue({
      ok: true,
      tool,
      arguments: {},
      navigation: { path },
      result: { required: true, action, consolePath: path, prefill: { ...scope, session: 'staging' } },
    })
    const input = await openAssistant(client, ctx)
    fireEvent.change(input, { target: { value: '/tool prepare_agent_session' } })
    fireEvent.click(screen.getByRole('button', { name: /发\s*送/ }))

    const link = await screen.findByRole('button', { name: '打开目标页' })
    const destination = '/control/agent/sessions?cluster=remote&tenant=shop&view=group&namespace=demo&group=web'
    expect(navigate).toHaveBeenCalledWith(destination)
    const draft = matchingDraft('alice', '/control/agent/sessions', action, scope)
    expect(draft?.fields.session).toBe('staging')
    if (draft) dismissDraft(draft)
    fireEvent.click(link)
    expect(navigate).toHaveBeenNthCalledWith(2, destination)
    expect(matchingDraft('alice', '/control/agent/sessions', action, scope)).toBeNull()
  })

  it('shows which planner mode the runtime reported', async () => {
    const { client } = fakeClient()
    const runtime = {
      status: vi.fn(async () => ({
        available: true,
        mode: 'manual' as const,
        planner: 'kubecube-platform-assistant',
        endpoint: '/v1/assistant/plan',
        resourceSession: false,
        credentialToModel: false,
        humanConfirmation: true,
      })),
      plan: vi.fn(async () => ({ mode: 'manual' as const, planner: 'kubecube-platform-assistant', intents: [] })),
    }
    render(
      <PlatformAssistant
        ctx={fakeContext().ctx}
        client={client}
        runtime={runtime as unknown as ComponentProps<typeof PlatformAssistant>['runtime']}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '打开 KubeCube 助手' }))
    await waitFor(() => expect(runtime.status).toHaveBeenCalled())
    await waitFor(() => expect(screen.getByText('当前为本地规划模式')).toBeTruthy())
    expect(screen.getByText(/未配置可用的平台 LLM/)).toBeTruthy()
  })
  it('preserves the new draft while a previous plan is pending', async () => {
    const { client } = fakeClient()
    let finish: () => void = () => {}
    const waiting = new Promise<[]>((resolve) => {
      finish = () => resolve([])
    })
    render(<PlatformAssistant ctx={fakeContext().ctx} client={client} planner={() => waiting} />)
    fireEvent.click(screen.getByRole('button', { name: '打开 KubeCube 助手' }))
    const submit = await screen.findByRole('button', { name: '查看集群' })
    await waitFor(() => expect((submit as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(submit)
    const input = screen.getByLabelText('平台助手输入') as HTMLTextAreaElement
    fireEvent.change(input, { target: { value: 'second' } })
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter', keyCode: 13 })
    expect(input.value).toBe('second')
    await act(async () => finish())
  })
  it.each([true, false])('resumes the plan only after a positive answer (%s)', async (approval) => {
    const confirm = vi.spyOn(Modal, 'confirm').mockReturnValue({ destroy: vi.fn(), update: vi.fn() })
    const { client, callTool } = fakeClient()
    render(
      <PlatformAssistant
        ctx={fakeContext().ctx}
        client={client}
        planner={() => ['list_clusters', 'update_user', 'list_clusters'].map((tool) => ({ kind: 'tool' as const, tool, arguments: {} }))}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '打开 KubeCube 助手' }))
    const submit = await screen.findByRole('button', { name: '查看集群' })
    await waitFor(() => expect((submit as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(submit)
    await waitFor(() => expect(confirm).toHaveBeenCalled())
    expect(callTool).toHaveBeenCalledTimes(1)
    const config = confirm.mock.calls[0][0]
    await act(async () => {
      if (approval) await config.onOk?.()
      else await config.onCancel?.()
    })
    expect(callTool).toHaveBeenCalledTimes(approval ? 3 : 1)
    if (!approval) expect(await screen.findByText(/已取消调用.*后续 1 步未执行/)).toBeTruthy()
  })
})
