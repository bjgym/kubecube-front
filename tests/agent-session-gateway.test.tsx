import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { sessionPreviewOf, type AgentApi } from '@/api/agent'
import {
  applyQuickConfig,
  buildUnifiedSpec,
  draftFromSession,
  emptySessionWizardDraft,
  gatewayPreviewMatches,
  sessionScenarioText,
  wizardStepProblem,
} from '@/domain/agent-session-unified'
import { SessionWizard } from '@/plugins/agent/views/SessionWizard'
import { environmentSelection, migrateEnvironmentAccess, migrateGatewayAccess } from '@/plugins/agentenv/domain/session-migration'
import type { AgentTargetObject, ResourceGroup } from '@/types/agent'
import type { EnvironmentInstance, MCPGatewayToken } from '@/plugins/agentenv/domain/types'
import type { AgentEnvGateway, AgentSessionUnified, AgentSessionUnifiedSpec } from '@/types/agent-session-unified'
import { SessionEffectivePreview } from '@/plugins/agent/views/SessionEffectivePreview'

afterEach(cleanup)

it('distinguishes an empty effective catalogue from the configured tools', () => {
  const preview = sessionPreviewOf({ tools: [], session: { tools: ['shell_exec'] } })
  expect(preview.tools).toEqual([])
  render(<SessionEffectivePreview preview={preview} />)
  expect(document.querySelector('[data-test="session-preview-agentenv"]')).toBeNull()
  expect(document.querySelector('[data-test="session-preview-unavailable"]')?.textContent).toContain('shell_exec')
})

it('shows the effective AgentEnv tools even when there are no resource rows', () => {
  render(<SessionEffectivePreview preview={sessionPreviewOf({ tools: ['list_permissions', 'shell_exec'] })} />)
  expect(document.querySelector('[data-test="session-preview-agentenv"]')).toBeTruthy()
  expect(document.querySelector('[data-test="session-preview-empty"]')).toBeNull()
})

const project = { name: 'shop', uid: 'shop-uid' }
const scope = {
  cluster: 'dev',
  namespace: 'shop-dev',
  tenant: 'team',
  project: 'shop',
  allNamespaces: false,
  clusters: [{ label: 'dev', value: 'dev' }],
  namespaces: ['shop-dev'],
  projects: [project],
  tenants: [{ name: 'team', uid: 'tenant-uid' }],
}
const env = { id: 'work', group_uid: 'group' } as EnvironmentInstance

it('shows the shared approval controls when editing a gateway session while keeping its delegation fixed', async () => {
  const gateway: AgentEnvGateway = { scope: 'user', tools: ['env_list'] }
  const sourceSession: AgentSessionUnified = {
    metadata: { name: 'gateway-edit', namespace: 'shop-dev', uid: 'gateway-edit-uid' },
    spec: {
      owner: { user: 'alice' },
      scope: { kind: 'Project', ref: { name: project.name, uid: project.uid, cluster: 'dev' } },
      selection: { mode: 'All' },
      capabilities: ['environment'],
      tools: ['list_permissions'],
      approval: { kindRules: [{ kind: 'AgentEnvironment', operations: ['shell'], action: 'Manual' }] },
      agentEnvGateway: gateway,
    },
  }
  const gatewayApi = { listGatewayTools: vi.fn().mockResolvedValue({ items: ['env_list'], total: 1 }) }
  const previewAgentSession = vi.fn(async (spec: AgentSessionUnifiedSpec) => ({ items: [], agentEnvGateway: spec.agentEnvGateway }))
  const patchAgentSession = vi.fn().mockResolvedValue(sourceSession)
  const api = { previewAgentSession, patchAgentSession } as unknown as AgentApi
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SessionWizard
        scope={scope}
        api={api}
        gatewayApi={gatewayApi}
        gatewayRoles={{ platformAdmin: true }}
        currentUser="alice"
        sourceSession={sourceSession}
        mode="edit"
        onClose={vi.fn()}
      />
    </QueryClientProvider>,
  )
  fireEvent.click(screen.getByText('下一步'))
  fireEvent.click(screen.getByText('下一步'))
  await waitFor(() => expect(document.querySelector('[data-test="wizard-approval-AgentEnvironment-shell_exec"]')).not.toBeNull())
  expect((screen.getByRole('radio', { name: '个人' }) as HTMLInputElement).disabled).toBe(true)
  expect(screen.getByText('默认审批方式')).toBeTruthy()
})

it('keeps a fixed ordinary AgentEnv environment locked when editing and asks for a rebuild', async () => {
  const fixed: AgentTargetObject = {
    apiVersion: 'app.kubecube.io/v1',
    kind: 'AgentEnvironment',
    name: 'work',
    namespace: 'shop-dev',
    uid: 'work-uid',
  }
  const sourceSession: AgentSessionUnified = {
    metadata: { name: 'fixed-edit', namespace: 'shop-dev', uid: 'fixed-edit-uid' },
    spec: {
      owner: { user: 'alice' },
      scope: { kind: 'Project', ref: { name: project.name, uid: project.uid, cluster: 'dev' } },
      selection: { mode: 'Explicit', resources: [fixed] },
      capabilities: ['kubernetes', 'environment'],
      environmentCapabilities: ['status'],
      tools: ['get_resource', 'env_describe'],
      approval: {},
    },
  }
  const gatewayApi = {
    listGatewayTools: vi.fn().mockResolvedValue({ items: ['get_resource', 'env_describe'], total: 2 }),
    listEnvironments: vi.fn().mockResolvedValue({ items: [{ ...env, name: 'work', namespace: 'shop-dev' }] }),
  }
  const previewAgentSession = vi.fn(async (spec: AgentSessionUnifiedSpec) => ({ items: [], tools: spec.tools }))
  const api = { previewAgentSession } as unknown as AgentApi
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SessionWizard
        scope={scope}
        api={api}
        gatewayApi={gatewayApi}
        currentUser="alice"
        sourceSession={sourceSession}
        mode="edit"
        onClose={vi.fn()}
      />
    </QueryClientProvider>,
  )
  fireEvent.click(screen.getByText('下一步'))
  fireEvent.click(screen.getByText('下一步'))
  await screen.findByText('固定环境在编辑时保持不变；如需更换或清除，请重建会话。')
})

it('keeps gateway names separate from resource tools through create, clone and preset changes', () => {
  const gateway: AgentEnvGateway = { scope: 'ci', tools: ['env_create', 'pipeline_run_cancel', 'app_env_rebuild'] }
  const draft = emptySessionWizardDraft({
    name: 'worker',
    level: 'Project',
    cluster: 'dev',
    project: project.name,
    projectUID: project.uid,
    quickConfig: 'gateway',
    agentEnvGateway: gateway,
  })
  const spec = buildUnifiedSpec(draft, 'alice')
  expect(spec).toMatchObject({
    scope: { kind: 'Project', ref: { ...project, cluster: 'dev' } },
    tools: ['list_permissions'],
    capabilities: ['environment'],
    selection: { mode: 'All' },
    agentEnvGateway: gateway,
  })
  expect(spec).not.toHaveProperty('approval')
  expect(spec.environmentCapabilities).toBeUndefined()
  const session = { metadata: { name: 'worker' }, spec }
  expect(sessionScenarioText(session)).toContain('网关')
  const copied = draftFromSession(session)
  expect(copied.quickConfig).toBe('gateway')
  expect(buildUnifiedSpec(copied, 'alice')).toEqual(spec)
  expect(buildUnifiedSpec(applyQuickConfig(copied, 'inspect'), 'alice')).not.toHaveProperty('agentEnvGateway')
  expect(wizardStepProblem({ ...draft, groupCluster: '' }, 2)).toContain('集群')
  expect(wizardStepProblem({ ...draft, agentEnvGateway: { scope: 'env', tools: ['file_read'] } }, 2)).toContain('环境 ID')
  expect(wizardStepProblem({ ...draft, agentEnvGateway: { scope: 'user', tools: [] } }, 2)).toContain('工具')
})

it('preserves fixed targets and exact grants without converting a read tool to the entire tool family', () => {
  const allowed = ['process_list', 'browser_snapshot']
  expect(migrateEnvironmentAccess(env, allowed)).toEqual({
    kind: 'environment',
    tools: allowed,
    environmentCapabilities: ['process', 'browser'],
  })
  const unbound = { ...env, group_uid: '' }
  expect(migrateEnvironmentAccess(unbound, allowed)).toEqual({
    kind: 'gateway',
    gateway: { scope: 'env', environmentID: 'work', tools: allowed },
  })
  const full = migrateEnvironmentAccess(unbound, [])
  expect(full.kind === 'gateway' && full.gateway.tools).toHaveLength(22)
  expect(migrateEnvironmentAccess(unbound, ['removed_tool'])).toEqual({
    kind: 'gateway',
    gateway: { scope: 'env', environmentID: 'work', tools: ['removed_tool'] },
  })
  const token = { scope_type: 'env', env_id: 'work', allowed_tools: ['app_env_get', 'file_read'] } as MCPGatewayToken
  const migrated = migrateGatewayAccess(token)
  expect(migrated).toEqual({ kind: 'gateway', gateway: { scope: 'env', environmentID: 'work', tools: token.allowed_tools } })
  expect(migrateGatewayAccess({ ...token, scope_type: 'user', allowed_tools: [] })).toEqual({
    kind: 'gateway',
    gateway: { scope: 'user', tools: [] },
  })
})

it('reads both preview response layouts and rejects a missing or expanded gateway grant', () => {
  const gateway: AgentEnvGateway = { scope: 'env', environmentID: 'work', tools: ['file_read', 'middleware_list'] }
  for (const payload of [{ agentEnvGateway: gateway }, { session: { agentEnvGateway: gateway } }])
    expect(sessionPreviewOf(payload).agentEnvGateway).toEqual(gateway)
  expect(gatewayPreviewMatches(gateway, undefined)).toBe(false)
  expect(gatewayPreviewMatches(gateway, { ...gateway, environmentID: 'another' })).toBe(false)
  expect(gatewayPreviewMatches(gateway, { ...gateway, tools: [...gateway.tools, 'file_write'] })).toBe(false)
  expect(gatewayPreviewMatches(gateway, { ...gateway, tools: [...gateway.tools].reverse() })).toBe(true)
})

it('binds a single-environment migration to the current member UID and only its original tool names', async () => {
  const instance = { ...env, namespace: scope.namespace }
  const target = environmentSelection(instance)
  const group = { metadata: { name: 'store', namespace: scope.namespace, uid: 'group' }, spec: { cluster: scope.cluster } } as ResourceGroup
  const previewAgentSession = vi.fn().mockResolvedValue({ items: [] })
  const listMembers = vi.fn().mockResolvedValue({ declared: target })
  const listPermissionOptions = vi.fn().mockResolvedValue({ objects: [{ ...target[0], uid: 'live-uid' }] })
  const api = { previewAgentSession, listMembers, listPermissionOptions } as unknown as AgentApi
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SessionWizard
        scope={scope}
        api={api}
        group={group}
        currentUser="alice"
        migration={migrateEnvironmentAccess(instance, ['process_list'])}
        initialSelection={target}
        onClose={vi.fn()}
      />
    </QueryClientProvider>,
  )
  fireEvent.change(screen.getByPlaceholderText('如 web-daily-ops'), { target: { value: 'migrated' } })
  const next = () => screen.getByText('下一步').closest('button')!
  fireEvent.click(next())
  await waitFor(() => expect(next().disabled).toBe(false))
  fireEvent.click(next())
  await waitFor(() => expect(next().disabled).toBe(false))
  fireEvent.click(next())
  await waitFor(() =>
    expect(previewAgentSession).toHaveBeenCalledWith(
      expect.objectContaining({
        selection: { mode: 'Explicit', resources: [{ ...target[0], uid: 'live-uid' }] },
        tools: ['process_list'],
        environmentCapabilities: ['process'],
      }),
      expect.objectContaining({ cluster: scope.cluster, namespace: scope.namespace }),
    ),
  )
}, 15000)

it('previews and submits exactly the selected gateway tools, keeping a migrated PAT restricted', async () => {
  const gateway: AgentEnvGateway = { scope: 'user', tools: ['project_get', 'pipeline_run_logs'] }
  const gatewayApi = { listGatewayTools: vi.fn().mockResolvedValue({ items: [...gateway.tools, 'project_delete'] }) }
  const previewAgentSession = vi.fn(async (spec: AgentSessionUnifiedSpec) => ({ items: [], agentEnvGateway: spec.agentEnvGateway }))
  const createAgentSession = vi.fn().mockResolvedValue({ metadata: { name: 'migrated' } })
  const api = { previewAgentSession, createAgentSession } as unknown as AgentApi
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SessionWizard
        scope={scope}
        api={api}
        gatewayApi={gatewayApi}
        currentUser="alice"
        initialLevel="Project"
        migration={{ kind: 'gateway', gateway }}
        onClose={vi.fn()}
      />
    </QueryClientProvider>,
  )
  fireEvent.change(screen.getByPlaceholderText('如 web-daily-ops'), { target: { value: 'migrated' } })
  const next = () => fireEvent.click(screen.getByText('下一步'))
  next()
  next()
  const all = await screen.findByText(/选中当前全部工具/)
  await waitFor(() => expect(all.closest('button')?.disabled).toBe(false))
  fireEvent.click(all)
  expect(gatewayApi.listGatewayTools).toHaveBeenCalledWith('user', expect.anything())
  next()
  const submit = await screen.findByText('创建会话')
  await waitFor(() => expect(submit.closest('button')?.disabled).toBe(false))
  fireEvent.click(submit)
  await waitFor(() => expect(createAgentSession).toHaveBeenCalledOnce())
  const sent = createAgentSession.mock.calls[0]![0].spec
  expect(sent).toEqual(previewAgentSession.mock.calls[0]![0])
  expect(sent.agentEnvGateway).toEqual(gateway)
  expect(sent.tools).toEqual(['list_permissions'])
}, 15000)

it('clears personal tools when a new session switches to a fixed AgentEnv target', async () => {
  const instance = {
    ...env,
    group_uid: undefined,
    owner_user: 'alice',
    name: 'runtime',
    cluster: scope.cluster,
    namespace: scope.namespace,
    uid: 'work-uid',
  }
  const gatewayApi = {
    listEnvironments: vi.fn().mockResolvedValue({ items: [instance], total: 1 }),
    listGatewayTools: vi.fn(async (kind: string) => ({ items: kind === 'env' ? ['file_read'] : ['env_list'], total: 1 })),
  }
  const previewAgentSession = vi.fn().mockResolvedValue({ items: [] })
  const api = { previewAgentSession } as unknown as AgentApi
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SessionWizard scope={scope} api={api} gatewayApi={gatewayApi} currentUser="alice" initialLevel="Tenant" onClose={vi.fn()} />
    </QueryClientProvider>,
  )
  fireEvent.change(screen.getByPlaceholderText('如 web-daily-ops'), { target: { value: 'new-session' } })
  fireEvent.click(screen.getByText('下一步'))
  expect(screen.getByText('智能体环境网关').closest('button')?.getAttribute('aria-pressed')).toBe('false')
  fireEvent.click(screen.getByText('下一步'))
  fireEvent.click((await screen.findByTitle('env_list')).querySelector('input')!)
  await waitFor(() => expect(previewAgentSession.mock.lastCall?.[0].tools).toContain('env_list'))
  fireEvent.mouseDown(screen.getByLabelText('固定环境'))
  fireEvent.click(await screen.findByText('runtime · work'))
  fireEvent.click((await screen.findByTitle('file_read')).querySelector('input')!)
  await waitFor(() => expect(previewAgentSession.mock.lastCall?.[0].tools).toContain('file_read'))
  const spec = previewAgentSession.mock.lastCall?.[0]
  expect(spec.tools).not.toContain('env_list')
  expect(spec.agentEnvGateway).toBeUndefined()
  expect(spec.selection).toEqual({ mode: 'Explicit', resources: [{ ...environmentSelection(instance)[0], uid: instance.uid }] })
}, 15000)

it.each(['create', 'clone'] as const)(
  'switches a personal gateway to a fixed environment, resets grants and blocks an incomplete preview in %s mode',
  async (mode) => {
    const sourceSession: AgentSessionUnified = {
      metadata: { name: 'personal-gateway' },
      spec: {
        owner: { user: 'alice' },
        scope: { kind: 'Tenant', ref: { ...scope.tenants[0], cluster: scope.cluster } },
        selection: { mode: 'All' },
        capabilities: ['environment'],
        tools: ['list_permissions'],
        agentEnvGateway: { scope: 'user', tools: ['env_list'] },
      },
    }
    const gatewayApi = {
      listGatewayTools: vi.fn(async (kind: string) => ({ items: kind === 'env' ? ['app_env_get'] : ['env_list'], total: 1 })),
    }
    const previewAgentSession = vi.fn().mockResolvedValue({ items: [] })
    const api = { previewAgentSession } as unknown as AgentApi
    render(
      <QueryClientProvider client={new QueryClient()}>
        <SessionWizard
          scope={scope}
          api={api}
          gatewayApi={gatewayApi}
          currentUser="alice"
          initialLevel="Tenant"
          mode={mode}
          sourceSession={mode === 'clone' ? sourceSession : undefined}
          onClose={vi.fn()}
        />
      </QueryClientProvider>,
    )
    fireEvent.change(screen.getByPlaceholderText('如 web-daily-ops'), { target: { value: 'new-session' } })
    const next = () => fireEvent.click(screen.getByText('下一步'))
    next()
    fireEvent.click(screen.getByText('智能体环境网关'))
    next()
    const selectRead = async () => {
      const button = screen.getByText('仅选全部只读工具')
      await waitFor(() => expect(button.closest('button')?.disabled).toBe(false))
      fireEvent.click(button)
    }
    await selectRead()
    expect((screen.getByRole('radio', { name: 'CI 流水线' }) as HTMLInputElement).disabled).toBe(true)
    fireEvent.click(screen.getByText('固定环境'))
    fireEvent.change(screen.getByLabelText('固定环境 ID'), { target: { value: 'work' } })
    expect(screen.getByText('下一步').closest('button')?.disabled).toBe(true)
    await selectRead()
    next()
    await screen.findByText(/服务端预览未确认相同的网关范围/)
    expect(previewAgentSession).toHaveBeenCalledWith(
      expect.objectContaining({
        agentEnvGateway: { scope: 'env', environmentID: 'work', tools: ['app_env_get'] },
      }),
      expect.objectContaining({ cluster: 'dev' }),
    )
    expect(screen.getByText(mode === 'clone' ? '克隆会话' : '创建会话').closest('button')?.disabled).toBe(true)
  },
  15000,
)
