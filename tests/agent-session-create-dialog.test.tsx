import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentApi } from '@/api/agent'
import { ApiError } from '@/api/http'
import { dismissDraft, matchingDraft, stageDraft } from '@/domain/console-draft'
import { AuthContext } from '@/shell/auth-service'
import type { AgentScope } from '@/plugins/agent/scope'
import { SessionsManagementView } from '@/plugins/agent/views/SessionsManagementView'
import type { AgentMemberList, ResourceGroup } from '@/types/agent'
import type { AgentSessionUnified } from '@/types/agent-session-unified'

// The RBAC pre-check answer becomes "may create"; the hook runs on every
// render, so a hoisted switch is enough and no query cache is involved.
const access = vi.hoisted(() => ({ allowed: true }))
vi.mock('@/plugins/agent/use-access', () => ({
  useAgentAccess: () => ({ data: access.allowed, isFetching: false, refetch: vi.fn() }),
}))

const at = '2026-12-19T10:00:00Z'
const SCOPE_PATH = '/control/agent/sessions'
const GROUP_SEARCH = '?view=group&group=shop-web&namespace=online-shop&cluster=production-shanghai'

const group: ResourceGroup = {
  metadata: { name: 'shop-web', namespace: 'online-shop', uid: 'group-uid', creationTimestamp: at },
  spec: {
    displayName: '在线商城',
    cluster: 'production-shanghai',
    agent: { defaultMode: 'readonly', maxSessionTTL: '2h' },
  },
}

const members: AgentMemberList = {
  group: 'shop-web',
  namespace: 'online-shop',
  groupUID: 'group-uid',
  declared: [
    {
      apiVersion: 'app.kubecube.io/v1',
      kind: 'AgentEnvironment',
      name: 'env-shop-web-prod',
      namespace: 'online-shop',
      class: 'declared',
      environmentName: '在线商城生产环境',
    },
  ],
  derived: [
    {
      apiVersion: 'apps/v1',
      kind: 'Deployment',
      name: 'shop-web',
      namespace: 'online-shop',
      class: 'derived',
      derivedFrom: 'AgentEnvironment/env-shop-web-prod',
    },
  ],
  counts: { declared: 1, derived: 1 },
}

const account = Object.freeze({ AccountId: 'admin' })
// The auth hook compares snapshots by identity; one frozen state keeps
// `useSyncExternalStore` from re-rendering forever.
const authState = Object.freeze({ user: account, identities: {} })

function authService() {
  return {
    subscribe: () => () => {},
    list: () => authState,
    user: account,
    identities: authState.identities,
    handleUnauthorized: vi.fn(),
  }
}

function session(
  name: string,
  options: { owner?: string; phase?: 'Pending' | 'Ready' | 'Expired' | 'Revoked'; scopeKind?: 'Tenant' | 'Project' | 'ResourceGroup' } = {},
): AgentSessionUnified {
  return {
    metadata: { name, namespace: 'online-shop', uid: `${name}-uid`, creationTimestamp: at },
    spec: {
      owner: { user: options.owner || 'admin' },
      scope: {
        kind: options.scopeKind || 'ResourceGroup',
        ref: { name: 'shop-web', namespace: 'online-shop', cluster: 'production-shanghai', uid: 'group-uid' },
      },
      selection: { mode: 'All' },
      capabilities: ['kubernetes'],
      tools: ['list_group_resources'],
      approval: { defaultAction: 'Manual' },
    },
    status: { phase: options.phase || 'Ready' },
  }
}

const ownedReady = session('sess-own-ready')
const otherOwner = session('sess-other', { owner: 'ai-assistant' })
const tenantScoped = session('sess-tenant', { scopeKind: 'Tenant' })
/** The group reference these fixtures were built with. */
const groupRef = ownedReady.spec.scope!.ref

function createApi(options: { sessions?: AgentSessionUnified[]; refuse?: boolean } = {}) {
  const listed: Array<Record<string, string> | undefined> = []
  const created: Array<{ name?: string; namespace?: string; spec?: { scope?: { kind?: string } } }> = []
  const patched: Array<{ spec?: unknown }> = []
  const issued: string[] = []
  const api = {
    listAgentSessions: vi.fn(async (params?: Record<string, string>) => {
      listed.push(params)
      if (options.refuse) throw new ApiError('not allowed', 403)
      return { items: options.sessions ?? [ownedReady, otherOwner, tenantScoped], total: 3 }
    }),
    getResourceGroup: vi.fn(async () => structuredClone(group)),
    listResourceGroups: vi.fn(async () => ({ items: [structuredClone(group)], total: 1 })),
    listMembers: vi.fn(async () => structuredClone(members)),
    listPermissionOptions: vi.fn(async () => ({
      kinds: [
        { apiVersion: 'v1', kind: 'Pod' },
        { apiVersion: 'apps/v1', kind: 'Deployment' },
      ],
      objects: [
        { apiVersion: 'apps/v1', kind: 'Deployment', name: 'shop-web', namespace: 'online-shop', uid: 'deployment-shop-web' },
        { apiVersion: 'v1', kind: 'ConfigMap', name: 'shop-config', namespace: 'online-shop', uid: 'configmap-shop-config' },
      ],
    })),
    createAgentSession: vi.fn(async (input: { name?: string }) => {
      created.push(input)
      return session(input.name || 'sess-new', { phase: 'Pending' })
    }),
    patchAgentSession: vi.fn(async (input: { spec?: unknown }) => {
      patched.push(input)
      return ownedReady
    }),
    previewAgentSession: vi.fn(async () => ({ items: [{ label: '读取对象', outcome: 'Allowed' as const }] })),
    issueSessionToken: vi.fn(async (_namespace: string, name: string) => {
      issued.push(name)
      return { token: 'mcp_secret', session: session(name) }
    }),
    revokeSession: vi.fn(async () => undefined),
    getAgentSessionEffectivePermissions: vi.fn(async () => ({ items: [{ label: '读取对象', outcome: 'Allowed' as const }] })),
  }
  return { api: api as unknown as AgentApi, listed, created, patched, issued }
}

function scopeFor(overrides: Partial<AgentScope> = {}): AgentScope {
  return {
    cluster: 'production-shanghai',
    namespace: 'online-shop',
    allNamespaces: false,
    clusters: [{ value: 'production-shanghai', label: 'production-shanghai' }],
    namespaces: ['online-shop'],
    ...overrides,
  }
}

function renderView(api: AgentApi, options: { scope?: AgentScope; search?: string } = {}) {
  const navigate = vi.fn()
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false }, mutations: { retry: false } },
  })
  const auth = authService()
  render(
    <AuthContext.Provider value={auth as never}>
      <QueryClientProvider client={client}>
        <SessionsManagementView
          api={api}
          ctx={{ auth, router: { navigate } } as never}
          scope={options.scope || scopeFor()}
          search={options.search ?? ''}
          onNavigate={navigate}
        />
      </QueryClientProvider>
    </AuthContext.Provider>,
  )
  return { navigate }
}

/** Every component here exposes `data-test`; `findByTestId` would look for `data-testid`. */
function byTest(name: string): HTMLElement {
  const element = document.querySelector(`[data-test="${name}"]`)
  if (!(element instanceof HTMLElement)) throw new Error(`Missing [data-test="${name}"]`)
  return element
}

function hasTest(name: string): boolean {
  return document.querySelector(`[data-test="${name}"]`) !== null
}

async function waitForTest(name: string): Promise<HTMLElement> {
  await waitFor(() => expect(hasTest(name)).toBe(true))
  return byTest(name)
}

function inputValue(name: string): string {
  const input = byTest(name)
  if (!(input instanceof HTMLInputElement)) throw new Error(`${name} is not an input`)
  return input.value
}

function selectRoot(name: string): HTMLElement {
  const element = byTest(name)
  const root = element.classList.contains('ant-select') ? element : element.closest('.ant-select')
  if (!(root instanceof HTMLElement)) throw new Error(`Missing select ${name}`)
  return root
}

function selectDisabled(name: string): boolean {
  return selectRoot(name).querySelector('input')?.disabled ?? true
}

function buttonDisabled(name: string): boolean {
  const element = byTest(name)
  if (!(element instanceof HTMLButtonElement)) throw new Error(`${name} is not a button`)
  return element.disabled
}

async function openWizard(): Promise<void> {
  fireEvent.click(await waitForTest('create-session'))
  await waitForTest('session-wizard')
}

async function nextStep(): Promise<void> {
  const next = await waitForTest('wizard-next')
  if (!(next instanceof HTMLButtonElement)) throw new Error('wizard-next is not a button')
  await waitFor(() => expect(next.disabled).toBe(false))
  fireEvent.click(next)
}

async function setSessionName(value: string): Promise<void> {
  fireEvent.change(byTest('wizard-name'), { target: { value } })
  // The name feeds step-one validation; wait until the step can continue.
  await waitFor(() => expect(buttonDisabled('wizard-next')).toBe(false))
}

beforeEach(() => {
  // The draft store matches on `window.location.pathname`.
  window.history.replaceState({}, '', SCOPE_PATH)
})

afterEach(() => {
  cleanup()
  access.allowed = true
  const pending = matchingDraft('admin', SCOPE_PATH, 'agent_session_create')
  if (pending) dismissDraft(pending)
  window.history.replaceState({}, '', '/')
})

describe('unified session management', () => {
  it('creates a replica sandbox with an empty read selection and no approval controls', async () => {
    const { api, created } = createApi()
    vi.mocked(api.previewAgentSession).mockResolvedValue({
      items: [],
      replicas: [{ source: { kind: 'Deployment', name: 'web', uid: 'copy-1', namespace: 'online-shop' }, version: '7' }],
    })
    renderView(api, { search: GROUP_SEARCH })
    await openWizard()
    await setSessionName('sandbox-ready')
    const enable = await screen.findByRole('checkbox', { name: '启用沙箱' })
    fireEvent.click(enable)
    await screen.findByText(/预计自动复刻 1 项/)
    await nextStep()
    await waitForTest('wizard-resource-select')
    expect(hasTest('wizard-approval-default')).toBe(false)
    expect(hasTest('wizard-quick-configs')).toBe(false)
    await nextStep()
    const preview = await waitForTest('wizard-preview-summary')
    expect(preview.textContent).toContain('Deployment/web')
    expect(preview.textContent).toContain('未授权外部读取')
    await waitFor(() => expect(buttonDisabled('wizard-submit')).toBe(false))
    fireEvent.click(byTest('wizard-submit'))
    await waitFor(() => expect(created).toHaveLength(1))
    expect(created[0]).toMatchObject({
      replicaUIDs: ['copy-1'],
      spec: { selection: { mode: 'Explicit', resources: [] }, sandbox: { enabled: true } },
    })
    expect(created[0].spec).not.toHaveProperty('approval')
    expect(created[0].spec).not.toHaveProperty('permissions')
  }, 15000)

  it('removes external reads without rebuilding replicas or needing a new source preview', async () => {
    const s = session('sandbox-edit')
    s.spec.sandbox = { enabled: true }
    delete s.spec.approval
    s.spec.capabilities = ['kubernetes', 'sandbox']
    s.spec.tools = ['sandbox_apply', 'get_resource']
    s.spec.selection = {
      mode: 'Explicit',
      resources: [{ apiVersion: 'apps/v1', kind: 'Deployment', namespace: 'online-shop', name: 'shop-web', uid: 'deployment-shop-web' }],
    }
    const { api, patched } = createApi({ sessions: [s] })
    vi.mocked(api.previewAgentSession).mockRejectedValue(new Error('source unavailable'))
    renderView(api, { search: GROUP_SEARCH })
    fireEvent.click(await waitForTest('session-more-sandbox-edit'))
    fireEvent.click(await waitForTest('session-edit-sandbox-edit'))
    await waitForTest('session-wizard')
    await nextStep()
    const configure = await waitForTest('wizard-step-config')
    fireEvent.click(within(configure).getByRole('button', { name: /清\s*空/ }))
    await nextStep()
    fireEvent.click(await waitForTest('wizard-submit'))
    await waitFor(() => expect(patched).toHaveLength(1))
    expect(patched[0].spec).toMatchObject({ selection: { mode: 'Explicit', resources: [] }, sandbox: { enabled: true } })
  }, 15000)

  it('opens the ready sandbox in More without a session approval menu', async () => {
    const s = session('sandbox-active')
    s.spec.sandbox = { enabled: true }
    s.metadata.annotations = { 'kubecube.io/sandbox-replica-uids': '*' }
    s.status = {
      phase: 'Ready',
      sandboxNamespace: 'copy',
      sandboxNamespaceUID: 'uid',
      expiresAt: new Date(Date.now() + 600000).toISOString(),
    }
    const { api } = createApi({ sessions: [s] })
    api.sandboxWorkspace = vi.fn(async () => ({
      manual: false,
      workspace: { resources: [], changes: [], versions: [] },
      history: [],
      replicas: [],
    }))
    renderView(api, { search: GROUP_SEARCH })
    fireEvent.click(await waitForTest('session-more-sandbox-active'))
    const enter = await waitForTest('open-sandbox-sandbox-active')
    expect(hasTest('session-approval-sandbox-active')).toBe(false)
    expect(hasTest('session-effective-sandbox-active')).toBe(true)
    fireEvent.click(enter)
    await waitForTest('sandbox-drawer')
    await waitFor(() => expect(api.sandboxWorkspace).toHaveBeenCalled())
    expect(screen.getByText(/变更差异（0）/)).toBeTruthy()
    expect(screen.queryByText('提交变更单')).toBeNull()
  }, 15000)

  it('filters resource operations without losing cross-kind batch selections', async () => {
    const { api } = createApi()
    renderView(api, { search: GROUP_SEARCH })
    await openWizard()
    await setSessionName('sess-filter')
    await nextStep()
    await nextStep()
    const nav = await waitForTest('wizard-kind-nav')
    const selectKind = (name: string) => {
      const button = Array.from(nav.querySelectorAll('button')).find((item) => item.textContent === name)
      if (!button) throw new Error(name)
      fireEvent.click(button)
    }
    const selectRow = (key: string) => {
      const control = byTest(key).closest('tr')?.querySelector('input[type="checkbox"]')
      if (!control) throw new Error(key)
      fireEvent.click(control)
    }
    selectKind('Pod')
    expect(hasTest('wizard-approval-Deployment-update')).toBe(false)
    selectRow('wizard-approval-Pod-exec')
    selectKind('Deployment')
    const write = byTest('wizard-permission-Deployment-update')
    await waitFor(() => expect(write.hasAttribute('disabled')).toBe(false))
    expect(write.getAttribute('aria-checked')).toBe('false')
    const deletion = byTest('wizard-permission-Deployment-delete')
    expect(deletion.closest('tr')?.textContent).toContain('沿用已有授权')
    fireEvent.click(write)
    expect(deletion.closest('tr')?.textContent).toContain('未授权')
    expect(byTest('wizard-permission-Deployment-delete').getAttribute('aria-checked')).toBe('false')
    selectRow('wizard-approval-Deployment-update')
    expect(byTest('wizard-approval-batch').textContent).toContain('2')
    selectKind('Pod')
    expect(byTest('wizard-approval-Pod-exec').closest('tr')?.querySelector('input:checked')).toBeTruthy()
    expect(hasTest('wizard-advanced')).toBe(false)
    fireEvent.click(byTest('wizard-advanced-toggle'))
    await waitForTest('wizard-advanced')
  })

  it('creates through the unified wizard and never issues a token on its own', async () => {
    const { api, created, issued } = createApi()
    renderView(api, { search: GROUP_SEARCH })

    await openWizard()
    await setSessionName('sess-new')
    await nextStep()
    await waitForTest('wizard-step-scenario')
    await nextStep()
    await waitForTest('wizard-step-config')
    fireEvent.change(byTest('wizard-decision-timeout'), { target: { value: '30m' } })
    await nextStep()
    const submit = await waitForTest('wizard-submit')
    if (!(submit instanceof HTMLButtonElement)) throw new Error('wizard-submit is not a button')
    await waitFor(() => expect(submit.disabled).toBe(false))
    fireEvent.click(submit)

    await waitFor(() => expect(created).toHaveLength(1))
    expect(created[0]!.name).toBe('sess-new')
    // The group entry pins the namespace and the resource-group scope.
    expect(created[0]!.namespace).toBe('online-shop')
    expect(created[0]!.spec?.scope?.kind).toBe('ResourceGroup')
    // The wizard's decision window travels into the approval spec.
    expect(created[0]).toMatchObject({ spec: { approval: { decisionTimeout: '30m' } } })

    // Connecting stays deliberate: creating a session issues no token and opens
    // no onboarding dialog.
    await waitFor(() => expect(hasTest('session-wizard')).toBe(false))
    expect(issued).toHaveLength(0)
    await waitForTest('session-connect-sess-own-ready')
  })

  it('reads only its own namespace in a restricted workspace and hides the cross-group escape', async () => {
    const { api, listed } = createApi({ sessions: [ownedReady] })
    renderView(api, { scope: scopeFor({ restricted: true }), search: GROUP_SEARCH })

    expect(await screen.findByText('仅显示资源组 shop-web 的会话')).toBeTruthy()
    await waitFor(() => expect(listed.length).toBeGreaterThan(0))
    expect(listed[0]).toEqual({ cluster: 'production-shanghai', namespace: 'online-shop' })
    expect(screen.queryByRole('button', { name: '查看全部会话' })).toBeNull()
    await waitForTest('create-session')
    expect(buttonDisabled('create-session')).toBe(false)
  })

  it('never falls back to an unscoped collection when a restricted workspace lacks a namespace', async () => {
    const { api, listed } = createApi()
    renderView(api, { scope: scopeFor({ restricted: true, namespace: '' }), search: '?view=group&group=shop-web' })
    expect(await screen.findByText('请选择资源组以管理会话')).toBeTruthy()
    expect(listed).toHaveLength(0)
  })

  it('never falls back to an unscoped collection when a restricted workspace lacks a cluster', async () => {
    const { api, listed } = createApi()
    renderView(api, { scope: scopeFor({ restricted: true, cluster: '' }), search: '?view=group&group=shop-web' })
    expect(await screen.findByText('请先选择集群')).toBeTruthy()
    expect(listed).toHaveLength(0)
  })

  it('prefills only the staged draft fields and keeps the group pinned', async () => {
    const { api } = createApi()
    const { navigate } = renderView(api, { search: GROUP_SEARCH })
    stageDraft(
      'admin',
      SCOPE_PATH,
      'agent_session_create',
      {
        session: 'sess-staged',
        ttl: '1h',
        client: 'Claude Code',
        group: 'shop-web',
        namespace: 'online-shop',
      },
      'draft1',
    )
    await waitForTest('session-wizard')

    expect(inputValue('wizard-name')).toBe('sess-staged')
    expect(inputValue('wizard-client')).toBe('Claude Code')
    expect(selectRoot('wizard-ttl').textContent).toContain('1h')
    // A draft cannot retarget the group it was staged for.
    expect(selectDisabled('wizard-group')).toBe(true)
    expect(navigate).not.toHaveBeenCalled()
  })

  it('disables creation after an explicit refusal while the list stays readable', async () => {
    access.allowed = false
    const { api, listed } = createApi()
    renderView(api)

    expect(await screen.findByText('没有新建会话的权限')).toBeTruthy()
    await waitFor(() => expect(listed.length).toBeGreaterThan(0))
    await waitFor(() => expect(buttonDisabled('create-session')).toBe(true))
    fireEvent.click(byTest('create-session'))
    expect(hasTest('session-wizard')).toBe(false)
  })

  it('filters a group list to that group only, excluding tenant and other-owner sessions', async () => {
    // A stored record may carry only `groupRef`; it still belongs to this group.
    const legacyOnly: AgentSessionUnified = {
      ...structuredClone(ownedReady),
      metadata: { name: 'sess-legacy-groupref', namespace: 'online-shop', uid: 'sess-legacy-groupref-uid', creationTimestamp: at },
      spec: {
        ...structuredClone(ownedReady).spec,
        scope: undefined,
        groupRef: { name: 'shop-web', uid: 'group-uid', cluster: 'production-shanghai', namespace: 'online-shop' },
      },
    }
    // Same name and namespace on another cluster, and a foreign UID, must not
    // leak into this group's list.
    const otherCluster = session('sess-other-cluster')
    otherCluster.spec.scope = { kind: 'ResourceGroup', ref: { ...groupRef, cluster: 'staging-shanghai' } }
    const otherUID = session('sess-other-uid')
    otherUID.spec.scope = { kind: 'ResourceGroup', ref: { ...groupRef, uid: 'another-group-uid' } }
    const { api, listed } = createApi({
      sessions: [ownedReady, legacyOnly, otherCluster, otherUID, tenantScoped, otherOwner],
    })
    renderView(api, { search: GROUP_SEARCH })

    expect(await screen.findByText('sess-own-ready')).toBeTruthy()
    expect(await screen.findByText('sess-legacy-groupref')).toBeTruthy()
    await waitFor(() => expect(listed.length).toBeGreaterThan(0))
    // A tenant-scoped session, another owner's session, the same-name group on
    // another cluster and a foreign group UID are all excluded.
    expect(screen.queryByText('sess-tenant')).toBeNull()
    expect(screen.queryByText('sess-other')).toBeNull()
    expect(screen.queryByText('sess-other-cluster')).toBeNull()
    expect(screen.queryByText('sess-other-uid')).toBeNull()

    await openWizard()
    expect(selectDisabled('wizard-group')).toBe(true)
  })

  it('renders the server-generated effective permissions rather than deriving them', async () => {
    const { api } = createApi()
    renderView(api)

    fireEvent.click(await waitForTest('session-more-sess-own-ready'))
    fireEvent.click(await waitForTest('session-effective-sess-own-ready'))
    await waitForTest('session-effective-dialog')
    expect(await screen.findByText('读取对象')).toBeTruthy()
    expect(api.getAgentSessionEffectivePermissions).toHaveBeenCalledWith('online-shop', 'sess-own-ready', 'production-shanghai')
  })

  it('clears a stored policy and window with explicit nulls on edit', async () => {
    const stored: AgentSessionUnified = {
      ...structuredClone(ownedReady),
      metadata: { name: 'sess-own-ready', namespace: 'online-shop', uid: 'sess-own-ready-uid', creationTimestamp: at },
      spec: {
        ...structuredClone(ownedReady).spec,
        approval: { defaultAction: 'Auto', decisionTimeout: '10m', kindRules: [], resourceRules: [] },
      },
    }
    const { api, patched } = createApi({ sessions: [stored] })
    renderView(api, { search: GROUP_SEARCH })
    await waitForTest(`session-more-${stored.metadata.name}`)
    fireEvent.click(byTest(`session-more-${stored.metadata.name}`))
    fireEvent.click(await waitForTest(`session-edit-${stored.metadata.name}`))
    await waitForTest('session-wizard')

    // The approval controls live on the third step, so walk there before
    // clearing anything; the policy and the decision window clear independently.
    await nextStep()
    await waitForTest('wizard-step-scenario')
    await nextStep()
    await waitForTest('wizard-step-config')
    // Clear the window first: clearing the policy removes both clear buttons.
    fireEvent.click(await waitForTest('wizard-approval-clear-timeout'))
    await waitForTest('wizard-approval-clear-policy')
    fireEvent.click(byTest('wizard-approval-clear-policy'))
    await nextStep()
    const submit = await waitForTest('wizard-submit')
    if (!(submit instanceof HTMLButtonElement)) throw new Error('wizard-submit is not a button')
    await waitFor(() => expect(submit.disabled).toBe(false))
    fireEvent.click(submit)

    await waitFor(() => expect(patched).toHaveLength(1))
    const spec = patched[0]!.spec as { approval?: { defaultAction?: unknown; decisionTimeout?: unknown } }
    expect(spec.approval).toMatchObject({ defaultAction: null, decisionTimeout: null })
  })

  it('surfaces a refused collection read with retry instead of an empty list', async () => {
    const { api, listed } = createApi({ refuse: true })
    renderView(api)

    expect(await screen.findByText('会话列表加载失败')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /重\s*试/ }))
    await waitFor(() => expect(listed).toHaveLength(2))
  })
})
