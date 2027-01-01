import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { AgentEnvApi } from '../domain/api'
import { EnvironmentsView } from './EnvironmentsView'
import { EnvTemplatesView } from './EnvTemplatesView'

vi.mock('@/api/agent-environment', () => ({
  listAIEnvironments: vi.fn().mockResolvedValue([]),
  getAIEnvironmentOptions: vi.fn().mockResolvedValue({
    defaultTTLSeconds: 7200,
    maxTTLSeconds: 604800,
    templates: [],
    models: [],
  }),
  stopAIEnvironment: vi.fn(),
  createAIEnvironment: vi.fn(),
}))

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

async function openRuntimeDialog() {
  fireEvent.click(screen.getByRole('button', { name: '新建工作环境' }))
  const dialog = await screen.findByRole('dialog')
  fireEvent.click(within(dialog).getByText('自定义配置'))
  return dialog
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
  await openRuntimeDialog()
  fireEvent.change(await screen.findByLabelText('环境名称'), { target: { value: 'mesh-only' } })
  fireEvent.mouseDown(screen.getByLabelText('环境模板'))
  fireEvent.click(await screen.findByText(/legacy-template \(/))
  fireEvent.click(screen.getByRole('button', { name: '环境变量（可选）' }))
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

it('only lists shareable non-deleted standalone middleware instances in template shared presets', async () => {
  const empty = vi.fn().mockResolvedValue({ items: [], total: 0 })
  const instances = [
    {
      id: 7,
      name: 'redis-hand',
      cluster: 'member-1',
      namespace: 'space-a',
      template_id: 2,
      spec: {},
      status: 'running',
      resource_refs: [],
      shareable: false,
      share_scope: 'tenant',
      created_at: '2026-12-05T00:00:00Z',
      updated_at: '2026-12-05T00:00:00Z',
    },
    {
      id: 8,
      name: 'redis-shared',
      cluster: 'member-1',
      namespace: 'space-a',
      template_id: 2,
      spec: {},
      status: 'running',
      resource_refs: [],
      shareable: true,
      share_scope: 'tenant',
      created_at: '2026-12-05T00:00:00Z',
      updated_at: '2026-12-05T00:00:00Z',
    },
  ]
  const api = {
    listEnvTemplates: vi.fn().mockResolvedValue({ items: [], total: 0 }),
    listMiddlewareInstances: vi.fn().mockResolvedValue({ items: instances, total: instances.length }),
    listMiddlewareTemplates: empty,
    listLLMProviders: empty,
  } as unknown as AgentEnvApi

  render(withQueryClient(<EnvTemplatesView context={{ api, scope }} />))
  fireEvent.click(await screen.findByRole('button', { name: '新建环境模板' }))
  fireEvent.click(screen.getByRole('button', { name: '中间件预设（可选）' }))
  fireEvent.click(screen.getByRole('button', { name: '添加中间件预设' }))
  fireEvent.mouseDown(screen.getByLabelText('模式'))
  fireEvent.click(await screen.findByText('共享挂载（shared_attached）'))
  fireEvent.mouseDown(await screen.findByLabelText('共享实例'))

  expect(await screen.findByText(/redis-shared/)).toBeTruthy()
  expect(screen.queryByText(/redis-hand/)).toBeNull()
})

it('keeps environment variables collapsed below the initial middleware panel and opens on click', async () => {
  const empty = vi.fn().mockResolvedValue({ items: [], total: 0 })
  const api = {
    listEnvironments: empty,
    listEnvTemplates: vi.fn().mockResolvedValue({ items: [template], total: 1 }),
    listMiddlewareInstances: empty,
    listMiddlewareTemplates: empty,
    listLLMProviders: empty,
    listIntegrationCredentials: empty,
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
  await openRuntimeDialog()
  await screen.findByLabelText('环境名称')

  const middlewareHeader = screen.getByRole('button', { name: '初始动态中间件（可选）' })
  const envHeader = screen.getByRole('button', { name: '环境变量（可选）' })
  expect(middlewareHeader.compareDocumentPosition(envHeader) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(envHeader.getAttribute('aria-expanded')).toBe('false')

  const envVariables = screen.getByTestId('agentenv-env-variables')
  const envItem = envVariables.closest('.ant-collapse-item')
  expect(envItem).not.toBeNull()
  expect(envItem?.classList.contains('ant-collapse-item-active')).toBe(false)

  fireEvent.click(envHeader)
  await waitFor(() => expect(envHeader.getAttribute('aria-expanded')).toBe('true'))
  expect(envItem?.classList.contains('ant-collapse-item-active')).toBe(true)
  expect(envVariables.closest('.ant-collapse-item')).toBe(envItem)
})

it('renders the compact template summary above the collapsible panels', async () => {
  const empty = vi.fn().mockResolvedValue({ items: [], total: 0 })
  const summaryTemplate = {
    ...template,
    middleware_presets: [{ alias: 'mysql', mode: 'dedicated' }],
    network_policy_spec: { mode: 'strict_no_egress' },
    git_config: { repo_url: 'https://git.example/app', branch: 'main', subdir: 'app' },
    toolchain: { enabled: true, tools: { node: '22', go: '1.24' } },
  }
  const api = {
    listEnvironments: empty,
    listEnvTemplates: vi.fn().mockResolvedValue({ items: [summaryTemplate], total: 1 }),
    listMiddlewareInstances: empty,
    listMiddlewareTemplates: empty,
    listLLMProviders: empty,
    listIntegrationCredentials: empty,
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
  await openRuntimeDialog()
  fireEvent.change(await screen.findByLabelText('环境名称'), { target: { value: 'summary-runtime' } })
  fireEvent.mouseDown(screen.getByLabelText('环境模板'))
  fireEvent.click(await screen.findByText(/legacy-template \(/))

  const summary = await screen.findByTestId('agentenv-create-template-summary')
  expect(summary.textContent).toContain('模板绑定中间件')
  expect(summary.textContent).toContain('mysql')
  expect(summary.textContent).toContain('网络策略')
  expect(summary.textContent).toContain('预设 Git 仓库')
  expect(summary.textContent).toContain('https://git.example/app')
  expect(summary.textContent).toContain('开发工具链')
  expect(summary.textContent).toContain('node@22')
  expect(summary.className).toContain('rounded-lg')
  expect(summary.className).toContain('mb-3')

  const panelHeaders = [
    screen.getByRole('button', { name: 'Git 覆盖（可选）' }),
    screen.getByRole('button', { name: '模型接入（可选）' }),
    screen.getByRole('button', { name: '初始动态中间件（可选）' }),
    screen.getByRole('button', { name: '环境变量（可选）' }),
  ]
  expect(summary.compareDocumentPosition(panelHeaders[0]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  for (let index = 1; index < panelHeaders.length; index += 1) {
    expect(panelHeaders[index - 1]!.compareDocumentPosition(panelHeaders[index]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  }
})

it('submits multi-repository git_config from the runtime create modal', async () => {
  const empty = vi.fn().mockResolvedValue({ items: [], total: 0 })
  const credential = {
    id: 5,
    name: 'git-https',
    scope: 'tenant',
    tenant: 'tenant-a',
    type: 'git_https',
    metadata: { host: 'git.example' },
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  }
  const api = {
    listEnvironments: empty,
    listEnvTemplates: vi.fn().mockResolvedValue({ items: [], total: 0 }),
    listMiddlewareInstances: empty,
    listMiddlewareTemplates: empty,
    listLLMProviders: empty,
    listIntegrationCredentials: vi.fn().mockResolvedValue({ items: [credential], total: 1 }),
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
  await openRuntimeDialog()
  fireEvent.change(await screen.findByLabelText('环境名称'), { target: { value: 'multi-repo' } })
  fireEvent.click(screen.getByRole('button', { name: 'Git 覆盖（可选）' }))
  fireEvent.click(screen.getByRole('button', { name: '添加 Git 仓库' }))
  fireEvent.click(screen.getByRole('button', { name: '添加 Git 仓库' }))
  await waitFor(() => expect(screen.getAllByLabelText('Git 仓库地址')).toHaveLength(2))

  const repoUrls = screen.getAllByLabelText('Git 仓库地址')
  const branches = screen.getAllByLabelText('分支')
  const commits = screen.getAllByLabelText('Commit')
  const subdirs = screen.getAllByLabelText('子目录')
  fireEvent.change(repoUrls[0]!, { target: { value: 'https://git.example/frontend' } })
  fireEvent.change(branches[0]!, { target: { value: 'feature/ui' } })
  fireEvent.change(commits[0]!, { target: { value: '1111111' } })
  fireEvent.change(subdirs[0]!, { target: { value: 'frontend' } })
  fireEvent.change(repoUrls[1]!, { target: { value: 'https://git.example/backend' } })
  fireEvent.change(branches[1]!, { target: { value: 'main' } })
  fireEvent.change(commits[1]!, { target: { value: '2222222' } })
  fireEvent.change(subdirs[1]!, { target: { value: 'backend' } })
  const credentialSelects = await screen.findAllByLabelText('Git HTTPS 凭据（可选）')
  fireEvent.mouseDown(credentialSelects[0]!)
  fireEvent.click(await screen.findByText('git-https · git.example（匹配）'))

  fireEvent.click(screen.getByRole('button', { name: '创建并编排' }))
  await waitFor(() => expect(api.createEnvironment).toHaveBeenCalledTimes(1))
  const payload = vi.mocked(api.createEnvironment).mock.calls[0]![0]
  expect(payload.git_config).toEqual({
    repo_url: 'https://git.example/frontend',
    branch: 'feature/ui',
    commit: '1111111',
    auth_credential_id: 5,
    subdir: 'frontend',
    repos: [
      {
        repo_url: 'https://git.example/frontend',
        branch: 'feature/ui',
        commit: '1111111',
        auth_credential_id: 5,
        subdir: 'frontend',
      },
      {
        repo_url: 'https://git.example/backend',
        branch: 'main',
        commit: '2222222',
        subdir: 'backend',
      },
    ],
  })
  expect(payload).not.toHaveProperty('git_branch')
  expect(payload).not.toHaveProperty('git_commit')
})

it('shows a template-without-git notice and no add/remove controls for a preset template', async () => {
  const empty = vi.fn().mockResolvedValue({ items: [], total: 0 })
  const noGitTemplate = {
    ...template,
    id: 21,
    name: 'mesh-agent-runtime',
    env_schema: [],
    git_config: {},
  }
  const api = {
    listEnvironments: empty,
    listEnvTemplates: vi.fn().mockResolvedValue({ items: [noGitTemplate], total: 1 }),
    listMiddlewareInstances: empty,
    listMiddlewareTemplates: empty,
    listLLMProviders: empty,
    listIntegrationCredentials: empty,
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
  await openRuntimeDialog()
  await screen.findByLabelText('环境名称')
  fireEvent.mouseDown(screen.getByLabelText('环境模板'))
  fireEvent.click(await screen.findByText(/mesh-agent-runtime \(/))
  fireEvent.click(screen.getByRole('button', { name: 'Git 覆盖（可选）' }))
  const notice = await screen.findByTestId('agentenv-git-template-empty')
  expect(notice.textContent).toContain('当前环境模板未配置 Git 仓库')
  expect(notice.textContent).toContain('不预设模板（空白动态环境）')
  expect(screen.queryByRole('button', { name: /添加 Git 仓库/ })).toBeNull()
  expect(screen.queryByRole('button', { name: '移除仓库' })).toBeNull()
})

it('renders fixed branch/commit override cards for preset template repos and submits merged git_config', async () => {
  const empty = vi.fn().mockResolvedValue({ items: [], total: 0 })
  const twoRepoTemplate = {
    ...template,
    id: 22,
    name: 'mesh-multi-repo',
    env_schema: [],
    git_config: {
      repo_url: 'https://git.example/svc-a',
      branch: 'main',
      repos: [
        { repo_url: 'https://git.example/svc-a', branch: 'main', subdir: 'svc-a' },
        { repo_url: 'https://git.example/svc-b', branch: 'develop', commit: 'aaaaaaa', subdir: 'svc-b', auth_secret_name: 'git-auth' },
      ],
    },
  }
  const api = {
    listEnvironments: empty,
    listEnvTemplates: vi.fn().mockResolvedValue({ items: [twoRepoTemplate], total: 1 }),
    listMiddlewareInstances: empty,
    listMiddlewareTemplates: empty,
    listLLMProviders: empty,
    listIntegrationCredentials: empty,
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
  await openRuntimeDialog()
  fireEvent.change(await screen.findByLabelText('环境名称'), { target: { value: 'multi-repo-runtime' } })
  fireEvent.mouseDown(screen.getByLabelText('环境模板'))
  fireEvent.click(await screen.findByText(/mesh-multi-repo \(/))
  fireEvent.click(screen.getByRole('button', { name: 'Git 覆盖（可选）' }))

  const cards = await screen.findAllByTestId('agentenv-git-template-repo')
  expect(cards).toHaveLength(2)
  expect(cards[0]!.textContent).toContain('https://git.example/svc-a')
  expect(cards[0]!.textContent).toContain('子目录：svc-a')
  expect(cards[1]!.textContent).toContain('https://git.example/svc-b')
  expect(cards[1]!.textContent).toContain('子目录：svc-b')
  expect(cards[1]!.textContent).toContain('旧版 Secret：git-auth')
  expect(screen.queryByRole('button', { name: /添加 Git 仓库/ })).toBeNull()
  expect(screen.queryByRole('button', { name: '移除仓库' })).toBeNull()
  expect(screen.queryByLabelText('Git 仓库地址')).toBeNull()
  expect(screen.queryByLabelText('子目录')).toBeNull()
  expect(screen.queryByLabelText('Git 凭据 Secret')).toBeNull()

  const branches = screen.getAllByLabelText('分支') as HTMLInputElement[]
  const commits = screen.getAllByLabelText('Commit') as HTMLInputElement[]
  expect(branches).toHaveLength(2)
  expect(commits).toHaveLength(2)
  expect(branches[0]!.placeholder).toBe('main')
  expect(branches[1]!.placeholder).toBe('develop')
  expect(commits[1]!.placeholder).toBe('aaaaaaa')
  fireEvent.change(branches[0]!, { target: { value: 'feature/a' } })
  fireEvent.change(commits[0]!, { target: { value: '1111111' } })
  fireEvent.change(branches[1]!, { target: { value: 'hotfix/b' } })
  fireEvent.change(commits[1]!, { target: { value: '2222222' } })

  fireEvent.click(screen.getByRole('button', { name: '创建并编排' }))
  await waitFor(() => expect(api.createEnvironment).toHaveBeenCalledTimes(1))
  const payload = vi.mocked(api.createEnvironment).mock.calls[0]![0]
  expect(payload.git_config).toEqual({
    repo_url: 'https://git.example/svc-a',
    branch: 'feature/a',
    commit: '1111111',
    subdir: 'svc-a',
    repos: [
      { repo_url: 'https://git.example/svc-a', branch: 'feature/a', commit: '1111111', subdir: 'svc-a' },
      {
        repo_url: 'https://git.example/svc-b',
        branch: 'hotfix/b',
        commit: '2222222',
        subdir: 'svc-b',
        auth_secret_name: 'git-auth',
      },
    ],
  })
})

it('omits git_config for preset template repos when no branch or commit override is entered', async () => {
  const empty = vi.fn().mockResolvedValue({ items: [], total: 0 })
  const twoRepoTemplate = {
    ...template,
    id: 23,
    name: 'mesh-preset-only',
    env_schema: [],
    git_config: {
      repo_url: 'https://git.example/svc-a',
      branch: 'main',
      repos: [
        { repo_url: 'https://git.example/svc-a', branch: 'main', subdir: 'svc-a' },
        { repo_url: 'https://git.example/svc-b', branch: 'develop', subdir: 'svc-b' },
      ],
    },
  }
  const api = {
    listEnvironments: empty,
    listEnvTemplates: vi.fn().mockResolvedValue({ items: [twoRepoTemplate], total: 1 }),
    listMiddlewareInstances: empty,
    listMiddlewareTemplates: empty,
    listLLMProviders: empty,
    listIntegrationCredentials: empty,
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
  await openRuntimeDialog()
  fireEvent.change(await screen.findByLabelText('环境名称'), { target: { value: 'preset-only' } })
  fireEvent.mouseDown(screen.getByLabelText('环境模板'))
  fireEvent.click(await screen.findByText(/mesh-preset-only \(/))
  await screen.findAllByTestId('agentenv-git-template-repo')
  fireEvent.click(screen.getByRole('button', { name: 'Git 覆盖（可选）' }))
  fireEvent.click(screen.getByRole('button', { name: '创建并编排' }))
  await waitFor(() => expect(api.createEnvironment).toHaveBeenCalledTimes(1))
  const payload = vi.mocked(api.createEnvironment).mock.calls[0]![0]
  expect(payload).not.toHaveProperty('git_config')
})

it('keeps the repository editor when switching from a preset template back to no template', async () => {
  const empty = vi.fn().mockResolvedValue({ items: [], total: 0 })
  const templateWithRepos = {
    ...template,
    id: 24,
    name: 'mesh-switch',
    env_schema: [],
    git_config: {
      repo_url: 'https://git.example/mono',
      branch: 'main',
      repos: [
        { repo_url: 'https://git.example/mono', branch: 'main', subdir: 'frontend' },
        { repo_url: 'https://git.example/mono', branch: 'dev', subdir: 'backend' },
      ],
    },
  }
  const api = {
    listEnvironments: empty,
    listEnvTemplates: vi.fn().mockResolvedValue({ items: [templateWithRepos], total: 1 }),
    listMiddlewareInstances: empty,
    listMiddlewareTemplates: empty,
    listLLMProviders: empty,
    listIntegrationCredentials: empty,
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
  await openRuntimeDialog()
  await screen.findByLabelText('环境名称')
  fireEvent.mouseDown(screen.getByLabelText('环境模板'))
  fireEvent.click(await screen.findByText(/mesh-switch \(/))
  await screen.findAllByTestId('agentenv-git-template-repo')
  fireEvent.mouseDown(screen.getByLabelText('环境模板'))
  fireEvent.click(await screen.findByText('不预设模板（空白动态环境）'))
  await waitFor(() => expect(screen.queryAllByTestId('agentenv-git-template-repo')).toHaveLength(0))
  fireEvent.click(screen.getByRole('button', { name: 'Git 覆盖（可选）' }))
  const addButton = await screen.findByRole('button', { name: /添加 Git 仓库/ })
  fireEvent.click(addButton)
  await waitFor(() => expect(screen.getAllByLabelText('Git 仓库地址')).toHaveLength(1))
  expect(screen.getByRole('button', { name: '移除仓库' })).toBeTruthy()
})

it('shows bound integration credential labels on preset template repositories', async () => {
  const empty = vi.fn().mockResolvedValue({ items: [], total: 0 })
  const templateWithCredentials = {
    ...template,
    id: 25,
    name: 'cred-bound-template',
    env_schema: [],
    git_config: {
      repo_url: 'https://git.example/a.git',
      repos: [
        { repo_url: 'https://git.example/a.git', auth_credential_id: 5 },
        { repo_url: 'git@git.example:b.git', auth_credential_id: 6 },
        { repo_url: 'https://git.example/c.git', auth_credential_id: 7 },
      ],
    },
  }
  const api = {
    listEnvironments: empty,
    listEnvTemplates: vi.fn().mockResolvedValue({ items: [templateWithCredentials], total: 1 }),
    listMiddlewareInstances: empty,
    listMiddlewareTemplates: empty,
    listLLMProviders: empty,
    listIntegrationCredentials: vi.fn().mockResolvedValue({
      items: [
        { id: 5, name: 'osc-wx', scope: 'tenant', tenant: 'tenant-a', type: 'git_https' },
        { id: 6, name: 'ssh-cred', scope: 'platform', type: 'git_ssh' },
      ],
      total: 2,
    }),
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
  await openRuntimeDialog()
  await screen.findByLabelText('环境名称')
  fireEvent.mouseDown(screen.getByLabelText('环境模板'))
  fireEvent.click(await screen.findByText(/cred-bound-template \(/))
  fireEvent.click(screen.getByRole('button', { name: 'Git 覆盖（可选）' }))
  const cards = await screen.findAllByTestId('agentenv-git-template-repo')
  expect(cards[0]!.textContent).toContain('Git 凭据：osc-wx（HTTPS）')
  expect(cards[1]!.textContent).toContain('Git 凭据：ssh-cred（SSH）')
  expect(cards[2]!.textContent).toContain('Git 凭据：凭据 #7')
})

it('shows the legacy secret note and clears the legacy secret when a template selects an integration credential', async () => {
  const empty = vi.fn().mockResolvedValue({ items: [], total: 0 })
  const legacyTemplate = {
    ...template,
    id: 31,
    name: 'legacy-git-template',
    env_schema: [],
    git_config: { repo_url: 'https://git.example/app.git', branch: 'main', auth_secret_name: 'git-auth' },
  }
  const api = {
    listEnvTemplates: vi.fn().mockResolvedValue({ items: [legacyTemplate], total: 1 }),
    listMiddlewareInstances: empty,
    listMiddlewareTemplates: empty,
    listLLMProviders: empty,
    listIntegrationCredentials: vi.fn().mockResolvedValue({
      items: [
        {
          id: 8,
          name: 'osc-wx',
          scope: 'tenant',
          tenant: 'tenant-a',
          type: 'git_https',
          metadata: { host: 'git.example' },
          created_at: '2026-01-01T00:00:00Z',
          updated_at: '2026-01-01T00:00:00Z',
        },
      ],
      total: 1,
    }),
    updateEnvTemplate: vi.fn().mockResolvedValue({}),
  } as unknown as AgentEnvApi

  render(withQueryClient(<EnvTemplatesView context={{ api, scope }} />))
  await screen.findByText('legacy-git-template')
  fireEvent.click(screen.getByRole('button', { name: /编\s*辑/ }))
  await screen.findByText('编辑环境模板')
  fireEvent.click(screen.getByRole('button', { name: 'Git 仓库（可选）' }))
  expect(await screen.findByText('旧版模板曾引用 K8s Secret「git-auth」，保存后建议改用集成凭据。')).toBeTruthy()
  expect(screen.queryByLabelText('Git 凭据 Secret')).toBeNull()
  const select = await screen.findByLabelText('Git HTTPS 凭据（可选）')
  fireEvent.mouseDown(select)
  fireEvent.click(await screen.findByText('osc-wx · git.example（匹配）'))
  await waitFor(() => expect(screen.queryByText(/旧版模板曾引用/)).toBeNull())
  fireEvent.click(screen.getByRole('button', { name: '保存模板' }))
  await waitFor(() => expect(api.updateEnvTemplate).toHaveBeenCalledTimes(1))
  const payload = vi.mocked(api.updateEnvTemplate).mock.calls[0]![1]
  expect(payload.git_config).toEqual({
    repo_url: 'https://git.example/app.git',
    branch: 'main',
    auth_credential_id: 8,
  })
})

it('preserves a legacy git secret when saving a template without selecting an integration credential', async () => {
  const empty = vi.fn().mockResolvedValue({ items: [], total: 0 })
  const legacyTemplate = {
    ...template,
    id: 32,
    name: 'legacy-git-preserve',
    env_schema: [],
    git_config: { repo_url: 'https://git.example/app.git', branch: 'main', auth_secret_name: 'git-auth' },
  }
  const api = {
    listEnvTemplates: vi.fn().mockResolvedValue({ items: [legacyTemplate], total: 1 }),
    listMiddlewareInstances: empty,
    listMiddlewareTemplates: empty,
    listLLMProviders: empty,
    listIntegrationCredentials: empty,
    updateEnvTemplate: vi.fn().mockResolvedValue({}),
  } as unknown as AgentEnvApi

  render(withQueryClient(<EnvTemplatesView context={{ api, scope }} />))
  await screen.findByText('legacy-git-preserve')
  fireEvent.click(screen.getByRole('button', { name: /编\s*辑/ }))
  await screen.findByText('编辑环境模板')
  fireEvent.click(screen.getByRole('button', { name: '保存模板' }))
  await waitFor(() => expect(api.updateEnvTemplate).toHaveBeenCalledTimes(1))
  const payload = vi.mocked(api.updateEnvTemplate).mock.calls[0]![1]
  expect(payload.git_config).toEqual({
    repo_url: 'https://git.example/app.git',
    branch: 'main',
    auth_secret_name: 'git-auth',
  })
})

it('keeps elastic environment width and fixed compact column widths with Cloud IDE actions', async () => {
  const empty = vi.fn().mockResolvedValue({ items: [], total: 0 })
  const environment = {
    id: 'env-table',
    name: 'mesh-runtime',
    namespace: 'space-a',
    isolation_mode: 'space_shared',
    status: 'running',
    expires_at: '2026-12-05T05:00:00Z',
  }
  const api = {
    listEnvironments: vi.fn().mockResolvedValue({ items: [environment], total: 1 }),
    getEnvironmentIDE: vi.fn().mockResolvedValue({
      provider: 'vscode',
      supported_providers: ['vscode'],
      status: 'stopped',
      workspace_layout: 'managed_v1',
      workspace_persisted: true,
      same_origin_allowed: true,
      qa_locked: true,
    }),
    listEnvTemplates: empty,
    listMiddlewareInstances: empty,
    listMiddlewareTemplates: empty,
    listLLMProviders: empty,
    listIntegrationCredentials: empty,
  } as unknown as AgentEnvApi

  const { container } = render(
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
  await screen.findByText('mesh-runtime')
  const header = screen.getByRole('columnheader', { name: '环境' })
  const colWidths = Array.from(container.querySelectorAll('.ant-table col')).map((col) =>
    Number.parseFloat(col.getAttribute('style')?.match(/width:\s*([\d.]+)px/)?.[1] ?? '0'),
  )
  expect(header).toBeTruthy()
  expect(colWidths[0]).toBe(0)
  expect(colWidths.slice(1)).toEqual([114, 118, 142, 412])
  const table = container.querySelector<HTMLTableElement>('.ant-table-content table')
  expect(table).not.toBeNull()
  expect(table!.style.width).toBe('')
  const ide = screen.getByRole('button', { name: '云端 IDE' })
  await waitFor(() => expect(ide.hasAttribute('disabled')).toBe(false))
  fireEvent.click(ide)
  expect(await screen.findByText(/QA 验证锁定中/)).toBeTruthy()
  expect(screen.getByRole('button', { name: '启动 VS Code' }).hasAttribute('disabled')).toBe(true)
})

it('opens a collapsed panel when validation fails on a hidden field', async () => {
  const empty = vi.fn().mockResolvedValue({ items: [], total: 0 })
  const requiredTemplate = {
    ...template,
    env_schema: [{ key: 'API_URL', label: 'API 地址', type: 'url', required: true }],
  }
  const api = {
    listEnvironments: empty,
    listEnvTemplates: vi.fn().mockResolvedValue({ items: [requiredTemplate], total: 1 }),
    listMiddlewareInstances: empty,
    listMiddlewareTemplates: empty,
    listLLMProviders: empty,
    listIntegrationCredentials: empty,
    createEnvironment: vi.fn(),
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
  await openRuntimeDialog()
  fireEvent.change(await screen.findByLabelText('环境名称'), { target: { value: 'required-env' } })
  fireEvent.mouseDown(screen.getByLabelText('环境模板'))
  fireEvent.click(await screen.findByText(/legacy-template \(/))
  await screen.findByLabelText('API 地址')
  const envHeader = screen.getByRole('button', { name: '环境变量（可选）' })
  expect(envHeader.getAttribute('aria-expanded')).toBe('false')

  fireEvent.click(screen.getByRole('button', { name: '创建并编排' }))
  await screen.findByText('请填写API 地址')
  await waitFor(() => expect(envHeader.getAttribute('aria-expanded')).toBe('true'))
  expect(api.createEnvironment).not.toHaveBeenCalled()
})

it('splits model configuration above the toolchain and network policy panels in the template modal', async () => {
  const empty = vi.fn().mockResolvedValue({ items: [], total: 0 })
  const api = {
    listEnvTemplates: empty,
    listMiddlewareInstances: empty,
    listMiddlewareTemplates: empty,
    listLLMProviders: empty,
    listIntegrationCredentials: empty,
  } as unknown as AgentEnvApi

  render(withQueryClient(<EnvTemplatesView context={{ api, scope }} />))
  fireEvent.click(screen.getByRole('tab', { name: '镜像目录' }))
  expect(await screen.findByTestId('agentenv-runtime-images-view')).toBeTruthy()
  fireEvent.click(screen.getByRole('tab', { name: '模板列表' }))
  fireEvent.click(await screen.findByRole('button', { name: '新建环境模板' }))
  const dialog = await screen.findByRole('dialog')

  const modelHeader = within(dialog).getByRole('button', { name: '模型配置（可选）' })
  const toolchainHeader = within(dialog).getByRole('button', { name: '开发工具链（可选）' })
  const networkHeader = within(dialog).getByRole('button', { name: '网络策略（可选）' })
  expect(modelHeader.getAttribute('aria-expanded')).toBe('false')
  expect(modelHeader.compareDocumentPosition(toolchainHeader) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(within(dialog).queryByRole('button', { name: '网络策略与模型（可选）' })).toBeNull()

  fireEvent.click(modelHeader)
  expect(within(dialog).getByText('绑定 LLM Provider')).toBeTruthy()
  expect(within(dialog).getByText('允许用户自带模型密钥')).toBeTruthy()
  fireEvent.click(networkHeader)
  expect(within(dialog).getByText('Runtime Resources（JSON 对象）')).toBeTruthy()
})

it('switches to the image catalog and closes an untouched template editor via Manage images', async () => {
  const empty = vi.fn().mockResolvedValue({ items: [], total: 0 })
  const api = {
    listEnvTemplates: empty,
    listMiddlewareInstances: empty,
    listMiddlewareTemplates: empty,
    listLLMProviders: empty,
    listIntegrationCredentials: empty,
  } as unknown as AgentEnvApi

  render(withQueryClient(<EnvTemplatesView context={{ api, scope }} />))
  fireEvent.click(await screen.findByRole('button', { name: '新建环境模板' }))
  const dialog = await screen.findByRole('dialog')
  fireEvent.click(within(dialog).getByRole('button', { name: '管理镜像' }))
  expect(await screen.findByTestId('agentenv-runtime-images-view')).toBeTruthy()
  expect(screen.getByRole('tab', { name: '镜像目录' }).getAttribute('aria-selected')).toBe('true')
})
