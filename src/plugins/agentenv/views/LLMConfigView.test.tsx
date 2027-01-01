import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AgentEnvConsole } from '../AgentEnvConsole'
import type { AgentEnvApi } from '../domain/api'
import type { AgentEnvContext } from '../domain/context'
import type { EnvironmentTemplate, LLMProvider } from '../domain/types'
import { EnvTemplatesView } from './EnvTemplatesView'
import { LLMConfigView } from './LLMConfigView'

afterEach(cleanup)

vi.setConfig({ testTimeout: 15000 })

const scope = { cluster: 'member-1', namespace: 'space-a', tenant: 'tenant-a', project: 'project-a' }

function withQueryClient(node: Parameters<typeof QueryClientProvider>[0]['children']) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return <QueryClientProvider client={client}>{node}</QueryClientProvider>
}

function renderLLM(overrides: Record<string, unknown> = {}, context: Partial<AgentEnvContext> = {}) {
  const empty = vi.fn().mockResolvedValue({ items: [], total: 0 })
  const api = {
    listEnvironments: empty,
    listLLMProviders: empty,
    listEnvLLMKeys: empty,
    fetchLLMProviderModels: vi.fn(),
    ...overrides,
  } as unknown as AgentEnvApi
  render(
    withQueryClient(
      <LLMConfigView context={{ api, scope, platformAdmin: true, ...context }} selectedEnvId="" onSelectEnvironment={vi.fn()} />,
    ),
  )
  return api
}

describe('LLMConfigView', () => {
  it('uses the new Provider labels, independent route Base URL and 1M default context window', async () => {
    renderLLM()
    expect(await screen.findByText('LLM Provider')).toBeTruthy()
    expect(screen.queryByText('全平台小助手基础环境模板')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '新增 Provider' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('新增 LLM Provider')).toBeTruthy()
    expect(within(dialog).getByText('客户端协议')).toBeTruthy()
    expect(within(dialog).getByText('默认 Base URL')).toBeTruthy()
    expect(within(dialog).getByText('默认上游格式')).toBeTruthy()
    expect(within(dialog).queryByText('默认上游协议')).toBeNull()
    expect(within(dialog).queryByText('默认上游 Base URL')).toBeNull()
    expect((within(dialog).getByPlaceholderText('1000000') as HTMLInputElement).value).toBe('1000000')
    expect((within(dialog).getByRole('button', { name: '拉取模型' }) as HTMLButtonElement).disabled).toBe(true)
    expect(within(dialog).getByText('新增 Provider 时请先填写 API Key')).toBeTruthy()

    fireEvent.click(within(dialog).getByRole('button', { name: '添加兼容路由' }))
    expect(within(dialog).queryByText('上游协议')).toBeNull()
    expect(within(dialog).queryByText('客户端格式')).toBeNull()
    expect(within(dialog).getByText('上游格式')).toBeTruthy()
    const routeBase = within(dialog).getByPlaceholderText('该协议专用 Base URL（留空复用主路由）') as HTMLInputElement
    expect(routeBase.value).toBe('')
  })

  it('fetches models into the provider form, replaces the blank row and sets the default model', async () => {
    const fetchLLMProviderModels = vi.fn().mockResolvedValue({
      items: [
        { id: 'fetched-a', display_name: 'Fetched A', context_window: 200000 },
        { id: 'fetched-b', display_name: 'Fetched B' },
      ],
      total: 2,
      endpoint: 'https://api.openai.com/v1/models',
    })
    renderLLM({ fetchLLMProviderModels })

    fireEvent.click(await screen.findByRole('button', { name: '新增 Provider' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText('主 API Key'), { target: { value: 'sk-test' } })
    const fetchButton = within(dialog).getByRole('button', { name: '拉取模型' }) as HTMLButtonElement
    await waitFor(() => expect(fetchButton.disabled).toBe(false))
    fireEvent.click(fetchButton)

    const fetchDialog = (await screen.findByText('添加所选模型')).closest('[role="dialog"]') as HTMLElement
    await within(fetchDialog).findByText('fetched-a', {}, { timeout: 5000 })
    fireEvent.click(within(fetchDialog).getByRole('button', { name: '全选当前' }))
    fireEvent.click(within(fetchDialog).getByRole('button', { name: '添加所选模型' }))

    expect(fetchLLMProviderModels).toHaveBeenCalledWith(
      expect.objectContaining({
        protocol: 'openai',
        base_url: 'https://api.openai.com',
        api_key: 'sk-test',
        provider_id: undefined,
        tenant: undefined,
      }),
      expect.anything(),
    )
    await waitFor(() => expect(within(dialog).getAllByPlaceholderText('例如 GLM-5.4')).toHaveLength(2))
    expect(within(dialog).getAllByPlaceholderText('GLM-5.4')).toHaveLength(2)
    expect(within(dialog).getByDisplayValue('fetched-a')).toBeTruthy()
    expect(within(dialog).getByDisplayValue('Fetched A')).toBeTruthy()
    expect(within(dialog).getByDisplayValue('200000')).toBeTruthy()
    expect(within(dialog).getByDisplayValue('1000000')).toBeTruthy()
    expect(within(dialog).getByTitle('Fetched A')).toBeTruthy()
  })

  it('keeps saved context windows and warns when an existing provider route origin changes', async () => {
    const provider: LLMProvider = {
      id: 5,
      name: 'legacy-provider',
      scope: 'platform',
      protocol: 'openai',
      wire_api: 'openai-chat',
      base_url: 'https://api.openai.com',
      models: [{ id: 'm1', display_name: 'M1', context_window: 64000 }],
      default_model: 'm1',
      allowed_models: ['m1'],
      routes: [],
      enabled: true,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    }
    renderLLM({ listLLMProviders: vi.fn().mockResolvedValue({ items: [provider], total: 1 }) })

    fireEvent.click(await screen.findByRole('button', { name: /编\s*辑/ }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByDisplayValue('64000')).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: '添加兼容路由' }))
    expect(within(dialog).queryByText('域名变更，保存时请重新填写主 API Key')).toBeNull()
    fireEvent.change(within(dialog).getByPlaceholderText('该协议专用 Base URL（留空复用主路由）'), {
      target: { value: 'https://other.example/v1' },
    })
    expect(await within(dialog).findByText('域名变更，保存时请重新填写主 API Key')).toBeTruthy()
    fireEvent.change(within(dialog).getByLabelText('主 API Key'), { target: { value: 'sk-new' } })
    await waitFor(() => expect(within(dialog).queryByText('域名变更，保存时请重新填写主 API Key')).toBeNull())
  })

  it('keeps legacy Gemini providers readable and blocks fetching models for them', async () => {
    const provider: LLMProvider = {
      id: 6,
      name: 'legacy-gemini',
      scope: 'platform',
      protocol: 'gemini',
      wire_api: 'gemini',
      base_url: 'https://gemini.example',
      models: [{ id: 'gemini-pro', display_name: 'Gemini Pro' }],
      default_model: 'gemini-pro',
      allowed_models: ['gemini-pro'],
      routes: [],
      enabled: true,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    }
    renderLLM({ listLLMProviders: vi.fn().mockResolvedValue({ items: [provider], total: 1 }) })

    fireEvent.click(await screen.findByRole('button', { name: /编\s*辑/ }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getAllByText('Gemini（旧版）').length).toBeGreaterThan(0)
    expect(within(dialog).getAllByText('Gemini API（旧版）').length).toBeGreaterThan(0)
    expect((within(dialog).getByRole('button', { name: '拉取模型' }) as HTMLButtonElement).disabled).toBe(true)
    expect(within(dialog).getByText('旧版 Gemini Provider 不支持拉取模型')).toBeTruthy()
  })

  it('renders the Provider section without a cluster and suppresses the console warning', async () => {
    const empty = vi.fn().mockResolvedValue({ items: [], total: 0 })
    const api = {
      listLLMProviders: empty,
      listEnvironments: empty,
      listEnvLLMKeys: empty,
    } as unknown as AgentEnvApi
    render(
      withQueryClient(
        <AgentEnvConsole api={api} activeView="llm" onNavigate={vi.fn()} scope={{ cluster: '', namespace: '', tenant: '', project: '' }} />,
      ),
    )
    expect(await screen.findByText('LLM Provider')).toBeTruthy()
    expect(screen.queryByText('请先选择集群')).toBeNull()
    expect(screen.getByText('选择集群和环境后可查看或签发虚拟 LLM Key')).toBeTruthy()
  })
})

describe('EnvTemplatesView assistant template', () => {
  it('shows the platform assistant template panel at the top of the templates tab and applies/clears it', async () => {
    const template = {
      id: 7,
      name: 'global-assistant-template',
      runtime_image: 'runtime:test',
      middleware_presets: [],
      git_config: {},
      network_policy_spec: { mode: 'standard' },
      env_schema: [],
    } as unknown as EnvironmentTemplate
    const empty = vi.fn().mockResolvedValue({ items: [], total: 0 })
    const updateSettings = vi.fn().mockResolvedValue({ items: [], total: 0 })
    const api = {
      listEnvTemplates: vi.fn().mockResolvedValue({ items: [template], total: 1 }),
      listMiddlewareInstances: empty,
      listMiddlewareTemplates: empty,
      listLLMProviders: empty,
      listSettings: vi.fn().mockResolvedValue({
        items: [{ category: 'assistant', key: 'runtime_template_id', value: '7', editable: true }],
        total: 1,
      }),
      updateSettings,
      getRuntimeDefaults: vi.fn().mockResolvedValue({ runtime_image: 'runtime:test' }),
      listRuntimeImages: empty,
      listToolSourceTools: empty,
    } as unknown as AgentEnvApi
    render(withQueryClient(<EnvTemplatesView context={{ api, scope, platformAdmin: true }} />))

    const panel = await screen.findByTestId('agentenv-assistant-template-panel')
    expect(within(panel).getByText('全平台小助手基础环境模板')).toBeTruthy()
    expect(await within(panel).findByText('当前模板 global-assistant-template')).toBeTruthy()
    const apply = within(panel).getByRole('button', { name: /应\s*用/ }) as HTMLButtonElement
    await waitFor(() => expect(apply.disabled).toBe(false))
    fireEvent.click(apply)
    await waitFor(() => expect(updateSettings).toHaveBeenCalledWith('assistant', { runtime_template_id: 7 }))
    const clear = within(panel).getByRole('button', { name: /清\s*除/ }) as HTMLButtonElement
    await waitFor(() => expect(clear.disabled).toBe(false))
    fireEvent.click(clear)
    await waitFor(() => expect(updateSettings).toHaveBeenCalledWith('assistant', { runtime_template_id: 0 }))
  })
})
