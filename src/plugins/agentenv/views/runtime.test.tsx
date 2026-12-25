import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { AgentEnvApi } from '../domain/api'
import { EnvironmentsView } from './EnvironmentsView'
import { EnvTemplatesView } from './EnvTemplatesView'

afterEach(cleanup)

vi.setConfig({ testTimeout: 15000 })

const scope = { cluster: 'member-1', namespace: 'space-a', tenant: 'tenant-a', project: 'project-a' }

const template = {
  id: 7,
  name: 'legacy-template',
  runtime_image: 'runtime:legacy',
  middleware_presets: [],
  git_config: {},
  network_policy_spec: { mode: 'standard' },
  env_schema: [
    { key: 'MULTICA_TOKEN', label: 'Multica Token', type: 'secret', required: true, group: 'multica', credential_type: 'multica_token' },
  ],
}

function withQueryClient(node: Parameters<typeof QueryClientProvider>[0]['children']) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return <QueryClientProvider client={client}>{node}</QueryClientProvider>
}

it('copies both runtime groups and hooks into a new template without the builtin marker', async () => {
  const preset = {
    ...template,
    name: 'builtin-agent-runtime',
    agent_cli_config: { builtin: true, mesh_cli: true },
    env_schema: [
      ...template.env_schema,
      { key: 'MESH_TOKEN', label: 'Mesh Token', type: 'secret', group: 'mesh', credential_type: 'mesh_token', required: true },
    ],
    bootstrap_hooks: { bootstrap_script: 'mesh start', reset_script: 'mesh reset' },
  }
  const empty = vi.fn().mockResolvedValue({ items: [], total: 0 })
  const api = {
    listEnvTemplates: vi.fn().mockResolvedValue({ items: [preset], total: 1 }),
    listMiddlewareInstances: empty,
    listMiddlewareTemplates: empty,
    listLLMProviders: empty,
    createEnvTemplate: vi.fn().mockResolvedValue(preset),
  } as unknown as AgentEnvApi
  render(withQueryClient(<EnvTemplatesView context={{ api, scope }} />))
  await screen.findByText(preset.name)
  fireEvent.click(screen.getByRole('button', { name: '新建环境模板' }))
  fireEvent.change(await screen.findByLabelText('模板名称'), { target: { value: 'mesh-team' } })
  fireEvent.click(screen.getByRole('button', { name: '实例环境变量（可选）' }))
  fireEvent.click(screen.getByRole('button', { name: /填入 Multica 和 Mesh/ }))
  fireEvent.click(screen.getByRole('button', { name: '保存模板' }))
  await waitFor(() => expect(api.createEnvTemplate).toHaveBeenCalledTimes(1))
  const payload = vi.mocked(api.createEnvTemplate).mock.calls[0]![0]
  expect(payload.env_schema).toEqual(preset.env_schema)
  expect(payload.bootstrap_hooks).toMatchObject(preset.bootstrap_hooks)
  expect(payload.agent_cli_config?.builtin).toBeUndefined()
})

it('only submits enabled runtime groups, even after switching groups', async () => {
  const preset = {
    ...template,
    env_schema: [
      { key: 'MULTICA_SERVER_URL', label: 'Multica URL', group: 'multica', type: 'url', required: true },
      { key: 'MESH_SERVER_URL', label: 'Mesh URL', group: 'mesh', type: 'url', required: true },
    ],
  }
  const empty = vi.fn().mockResolvedValue({ items: [], total: 0 })
  const api = {
    listEnvTemplates: vi.fn().mockResolvedValue({ items: [preset], total: 1 }),
    listMiddlewareInstances: empty,
    listMiddlewareTemplates: empty,
    listLLMProviders: empty,
    listIntegrationCredentials: empty,
    listEnvironments: empty,
    createEnvironment: vi.fn().mockResolvedValue({}),
  } as unknown as AgentEnvApi
  render(
    withQueryClient(
      <EnvironmentsView
        context={{ api, scope }}
        selectedEnvId=""
        onSelectEnvironment={vi.fn()}
        onOpenCredentials={vi.fn()}
        onOpenRuns={vi.fn()}
      />,
    ),
  )
  fireEvent.click(screen.getByRole('button', { name: /新建环境/ }))
  fireEvent.change(await screen.findByLabelText('环境名称'), { target: { value: 'mesh-only' } })
  fireEvent.mouseDown(screen.getByLabelText('环境模板'))
  fireEvent.click(await screen.findByText(/legacy-template \(/))
  const multica = await screen.findByRole('checkbox', { name: 'Multica' })
  fireEvent.click(multica)
  fireEvent.change(await screen.findByLabelText('Multica URL'), { target: { value: 'https://old.test' } })
  fireEvent.click(multica)
  fireEvent.click(screen.getByRole('checkbox', { name: 'Mesh' }))
  fireEvent.change(await screen.findByLabelText('Mesh URL'), { target: { value: 'https://mesh.test' } })
  fireEvent.click(screen.getByRole('button', { name: '创建并编排' }))
  await waitFor(() => expect(api.createEnvironment).toHaveBeenCalledTimes(1))
  const payload = vi.mocked(api.createEnvironment).mock.calls[0]![0]
  expect(payload.env_groups).toEqual(['mesh'])
  expect(payload.env_overrides).toEqual({ MESH_SERVER_URL: 'https://mesh.test' })
})

it('creates an editable copy without changing the source template or carrying its identity', async () => {
  const source = {
    ...template,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-02T00:00:00Z',
    agent_cli_config: { builtin: true, mesh_cli: true, allow_secret_override: true },
    runtime_resources: { limits: { cpu: '2' } },
    llm_provider_id: 15,
    bootstrap_hooks: { bootstrap_script: 'mesh start', reset_script: 'mesh reset' },
    network_policy_spec: { mode: 'standard', allowed_namespaces: ['tools'] },
    git_config: { repo_url: 'https://git.example/app', branch: 'dev' },
    default_ttl_minutes: 120,
  }
  const empty = vi.fn().mockResolvedValue({ items: [], total: 0 })
  const api = {
    listEnvTemplates: vi.fn().mockResolvedValue({ items: [source, { ...template, id: 8, name: 'legacy-template-copy' }], total: 2 }),
    listMiddlewareInstances: empty,
    listMiddlewareTemplates: empty,
    listLLMProviders: empty,
    createEnvTemplate: vi.fn().mockResolvedValue({}),
    updateEnvTemplate: vi.fn(),
  } as unknown as AgentEnvApi
  render(withQueryClient(<EnvTemplatesView context={{ api, scope }} />))
  fireEvent.click((await screen.findAllByRole('button', { name: /复\s*制/ }))[0]!)
  expect(await screen.findByText('复制环境模板')).toBeTruthy()
  const name = screen.getByLabelText('模板名称')
  expect((name as HTMLInputElement).value).toBe('legacy-template-copy-2')
  expect(api.createEnvTemplate).not.toHaveBeenCalled()
  fireEvent.change(name, { target: { value: 'team-runtime' } })
  fireEvent.click(screen.getByRole('button', { name: '保存模板' }))
  await waitFor(() => expect(api.createEnvTemplate).toHaveBeenCalledTimes(1))
  const payload = vi.mocked(api.createEnvTemplate).mock.calls[0]![0]
  expect(payload).toMatchObject({
    name: 'team-runtime',
    tenant: scope.tenant,
    project: scope.project,
    runtime_image: source.runtime_image,
    runtime_resources: source.runtime_resources,
    env_schema: source.env_schema,
    agent_cli_config: { mesh_cli: true, allow_secret_override: true },
    git_config: source.git_config,
    bootstrap_hooks: source.bootstrap_hooks,
    network_policy_spec: source.network_policy_spec,
    llm_provider_id: 15,
    default_ttl_minutes: 120,
  })
  for (const key of ['id', 'created_at', 'updated_at']) expect(payload).not.toHaveProperty(key)
  expect(payload.agent_cli_config).not.toHaveProperty('builtin')
  expect(api.updateEnvTemplate).not.toHaveBeenCalled()
  expect(source.agent_cli_config.builtin).toBe(true)
  expect(source.name).toBe('legacy-template')
})
