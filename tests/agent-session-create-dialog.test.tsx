import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentApi, SessionInput } from '@/api/agent'
import { SessionCreateDialog, type SessionCreateMode } from '@/plugins/agent/views/SessionCreateDialog'
import type {
  AgentMemberList,
  AgentModificationDefaultApprovedMember,
  AgentSession,
  AgentSessionModificationApproval,
  AgentSessionPhase,
  ResourceGroup,
} from '@/types/agent'

const at = '2026-12-19T10:00:00Z'
const group: ResourceGroup = {
  metadata: { name: 'shop-web', namespace: 'online-shop', uid: 'group-uid', creationTimestamp: at },
  spec: {
    displayName: '在线商城',
    cluster: 'production-shanghai',
    agent: { defaultMode: 'readonly', maxSessionTTL: '2h' },
  },
}

const deploymentMember: AgentModificationDefaultApprovedMember = {
  cluster: 'production-shanghai',
  namespace: 'online-shop',
  kind: 'Deployment',
  name: 'shop-web',
  uid: 'deployment-shop-web',
  tools: ['request_scale_workload', 'request_set_container_image'],
}

const approval: AgentSessionModificationApproval = {
  defaultAction: 'Manual',
  decisionTimeout: '10m',
  allowedTools: ['request_scale_workload', 'request_set_container_image', 'request_restart_workload', 'request_delete_workload'],
  defaultApprovedMembers: [deploymentMember],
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
      class: 'derived',
      derivedFrom: 'AgentEnvironment/env-shop-web-prod',
    },
    {
      apiVersion: 'v1',
      kind: 'ConfigMap',
      name: 'shop-config',
      class: 'derived',
      derivedFrom: 'AgentEnvironment/env-shop-web-prod',
    },
  ],
  counts: { declared: 1, derived: 2 },
}

function session(
  name: string,
  options: {
    owner?: string
    phase?: AgentSessionPhase
    approval?: AgentSessionModificationApproval
    mode?: 'readonly' | 'sandbox'
    client?: string
    ttl?: string
  } = {},
): AgentSession {
  return {
    metadata: { name, namespace: 'online-shop', uid: `${name}-uid`, creationTimestamp: at },
    spec: {
      owner: { user: options.owner || 'admin', ...(options.client ? { client: options.client } : {}) },
      groupRef: { name: 'shop-web', namespace: 'online-shop', cluster: 'production-shanghai', uid: 'group-uid' },
      mode: options.mode || 'readonly',
      ...(options.ttl ? { sandbox: { ttl: options.ttl } } : {}),
      ...(options.approval ? { modificationApproval: options.approval } : {}),
    },
    status: { phase: options.phase || 'Ready' },
  }
}

const ownedActive = session('sess-audit-readonly', { approval })
const ownedTerminal = session('sess-old', { phase: 'Revoked', approval })
const otherOwner = session('sess-other', { owner: 'ai-assistant', approval })
const ownedSandbox = session('sess-sandbox-owned', { mode: 'sandbox', client: 'Claude Code', ttl: '1h' })
const ownedSandboxTerminal = session('sess-sandbox-old', {
  mode: 'sandbox',
  client: 'Claude Code',
  ttl: '2h',
  phase: 'Revoked',
})

function createApi() {
  const api = {
    listMembers: vi.fn(async () => structuredClone(members)),
    createSession: vi.fn(async (namespace: string, _group: string, input: SessionInput, _cluster?: string) => ({
      metadata: { name: input.name, namespace, uid: `new-${input.name}-uid`, creationTimestamp: at },
      spec: {
        owner: { user: 'admin' },
        groupRef: { name: 'shop-web', namespace, cluster: 'production-shanghai', uid: 'group-uid' },
        mode: input.mode,
        ...(input.modificationApproval ? { modificationApproval: input.modificationApproval } : {}),
      },
      status: { phase: 'Pending' },
    })),
  }
  return api
}

function queryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, refetchOnWindowFocus: false },
      mutations: { retry: false },
    },
  })
}

function renderDialog(
  api: ReturnType<typeof createApi>,
  options: {
    mode?: SessionCreateMode
    group?: ResourceGroup
    sourceSession?: AgentSession
    sessions?: AgentSession[]
    restricted?: boolean
  } = {},
) {
  const onCreated = vi.fn()
  const onClose = vi.fn()
  render(
    <QueryClientProvider client={queryClient()}>
      <SessionCreateDialog
        api={api as unknown as AgentApi}
        group={options.group || group}
        cluster="production-shanghai"
        restricted={options.restricted}
        mode={options.mode}
        sourceSession={options.sourceSession}
        sessions={options.sessions ?? [ownedActive, ownedTerminal, otherOwner]}
        currentUser="admin"
        onClose={onClose}
        onCreated={onCreated}
      />
    </QueryClientProvider>,
  )
  return { onCreated, onClose }
}

function selectRoot(id: string): HTMLElement {
  const input = document.querySelector(`#${id}`)
  const root = input?.closest('.ant-select')
  if (!(root instanceof HTMLElement)) throw new Error(`Missing select ${id}`)
  return root
}

function testSelectRoot(name: string): HTMLElement {
  const element = document.querySelector(`[data-test="${name}"]`)
  const root = element?.classList.contains('ant-select') ? element : element?.closest('.ant-select')
  if (!(root instanceof HTMLElement)) throw new Error(`Missing select ${name}`)
  return root
}

function selectedTextFrom(root: HTMLElement): string {
  const item = root.querySelector('.ant-select-selection-item') || root.querySelector('.ant-select-content')
  return item?.getAttribute('title') || item?.textContent || ''
}

function selectedText(id: string): string {
  return selectedTextFrom(selectRoot(id))
}

async function openSelectOptionsFrom(root: HTMLElement): Promise<string[]> {
  fireEvent.mouseDown(root.querySelector('.ant-select-selector') || root)
  await waitFor(() => expect(document.querySelectorAll('.ant-select-item-option').length).toBeGreaterThan(0))
  return Array.from(document.querySelectorAll('.ant-select-item-option-content')).map((node) => node.textContent || '')
}

async function openSelectOptions(id: string): Promise<string[]> {
  return openSelectOptionsFrom(selectRoot(id))
}

async function chooseOptionFrom(root: HTMLElement, label: string) {
  await openSelectOptionsFrom(root)
  const option = Array.from(document.querySelectorAll('.ant-select-item-option')).find((node) => node.textContent === label)
  if (!(option instanceof HTMLElement)) throw new Error(`Missing select option ${label}`)
  fireEvent.click(option)
}

async function chooseOption(id: string, label: string) {
  return chooseOptionFrom(selectRoot(id), label)
}

function nameInput(): HTMLInputElement {
  const input = document.querySelector('[data-test="session-name"]')
  if (!(input instanceof HTMLInputElement)) throw new Error('Missing session name input')
  return input
}

function clientInput(): HTMLInputElement {
  const input = document.querySelector('[data-test="session-client"]')
  if (!(input instanceof HTMLInputElement)) throw new Error('Missing session client input')
  return input
}

function selectInput(root: HTMLElement): HTMLInputElement | null {
  return root.querySelector('input')
}

function memberRows(): string[] {
  return Array.from(document.querySelectorAll('[data-test="session-policy-members"] tbody tr[data-row-key]')).map(
    (row) => row.textContent || '',
  )
}

function submitButton(dialog: HTMLElement): HTMLButtonElement {
  const button = dialog.querySelector('.ant-modal-footer .ant-btn-primary')
  if (!(button instanceof HTMLButtonElement)) throw new Error('Missing submit button')
  return button
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('session create dialog', () => {
  it('defaults to no inheritance, offers only own sessions including terminal records, and sends an explicit empty policy', async () => {
    const api = createApi()
    const { onCreated } = renderDialog(api)
    const dialog = await screen.findByRole('dialog')

    expect(dialog.textContent).toContain('新建会话 · shop-web')
    expect(nameInput().value).toBe('')
    expect(nameInput().disabled).toBe(false)
    expect(selectedText('session-policy-inherit')).toBe('不继承（不使用默认审批策略）')
    expect(memberRows()).toHaveLength(0)

    const options = await openSelectOptions('session-policy-inherit')
    expect(options).toEqual(['不继承（不使用默认审批策略）', 'sess-audit-readonly · 就绪 · 已配置策略', 'sess-old · 已撤销 · 已配置策略'])
    expect(options.join(' ')).not.toContain('sess-other')
    await chooseOption('session-policy-inherit', '不继承（不使用默认审批策略）')

    fireEvent.change(nameInput(), { target: { value: 'sess-new' } })
    fireEvent.click(submitButton(dialog))
    await waitFor(() =>
      expect(api.createSession).toHaveBeenCalledWith(
        'online-shop',
        'shop-web',
        { name: 'sess-new', mode: 'readonly', modificationApproval: {} },
        'production-shanghai',
      ),
    )
    const input = vi.mocked(api.createSession).mock.calls[0]![2]
    expect(input).not.toHaveProperty('recreate')
    expect(input.modificationApproval).toEqual({})
    await waitFor(() => expect(onCreated).toHaveBeenCalled())
    expect(vi.mocked(onCreated).mock.calls[0]![1]).toBe('create')
  })

  it('copies the selected source policy into an editable draft without mutating the source session', async () => {
    const api = createApi()
    const sessions = [structuredClone(ownedActive), structuredClone(ownedTerminal), structuredClone(otherOwner)]
    const { onCreated } = renderDialog(api, { sessions })
    const dialog = await screen.findByRole('dialog')

    await chooseOption('session-policy-inherit', 'sess-audit-readonly · 就绪 · 已配置策略')
    expect(selectedText('session-policy-inherit')).toBe('sess-audit-readonly · 就绪 · 已配置策略')
    await waitFor(() => expect(memberRows()).toHaveLength(1))
    expect(memberRows()[0]).toContain('Deployment / shop-web')
    expect((document.querySelector('#session-policy-timeout') as HTMLInputElement).value).toBe('10m')
    fireEvent.change(document.querySelector('#session-policy-timeout')!, { target: { value: '12m' } })
    fireEvent.change(nameInput(), { target: { value: 'sess-inherited' } })

    fireEvent.click(submitButton(dialog))
    await waitFor(() =>
      expect(api.createSession).toHaveBeenCalledWith(
        'online-shop',
        'shop-web',
        {
          name: 'sess-inherited',
          mode: 'readonly',
          modificationApproval: {
            decisionTimeout: '12m',
            allowedTools: ['request_scale_workload', 'request_set_container_image', 'request_restart_workload', 'request_delete_workload'],
            defaultApprovedMembers: [deploymentMember],
          },
        },
        'production-shanghai',
      ),
    )
    expect(vi.mocked(api.createSession).mock.calls[0]![2]).not.toHaveProperty('recreate')
    // The copy was edited and sent, while the source session still carries its
    // original 10m policy.
    expect(sessions[0]!.spec.modificationApproval?.decisionTimeout).toBe('10m')
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(expect.anything(), 'create'))
  })

  it('preselects the source and a unique suggested name for a clone, without sending recreate', async () => {
    const api = createApi()
    const existingClone = session('sess-audit-readonly-new', { phase: 'Expired' })
    const sessions = [structuredClone(ownedActive), existingClone, structuredClone(otherOwner)]
    const { onCreated } = renderDialog(api, { mode: 'clone', sourceSession: sessions[0], sessions })
    const dialog = await screen.findByRole('dialog')

    expect(dialog.textContent).toContain('克隆会话 · sess-audit-readonly')
    expect(nameInput().value).toBe('sess-audit-readonly-new-2')
    expect(selectedText('session-policy-inherit')).toBe('sess-audit-readonly · 就绪 · 已配置策略')
    expect(await screen.findByText('克隆会保留源会话')).toBeTruthy()
    await waitFor(() => expect(memberRows()).toHaveLength(1))

    fireEvent.click(submitButton(dialog))
    await waitFor(() => expect(api.createSession).toHaveBeenCalled())
    const [namespace, groupName, input, cluster] = vi.mocked(api.createSession).mock.calls[0]!
    expect([namespace, groupName, cluster]).toEqual(['online-shop', 'shop-web', 'production-shanghai'])
    expect(input.name).toBe('sess-audit-readonly-new-2')
    expect(input).not.toHaveProperty('recreate')
    expect(input.modificationApproval).toEqual({
      decisionTimeout: '10m',
      allowedTools: ['request_scale_workload', 'request_set_container_image', 'request_restart_workload', 'request_delete_workload'],
      defaultApprovedMembers: [deploymentMember],
    })
    await waitFor(() => expect(onCreated).toHaveBeenCalled())
    expect(vi.mocked(onCreated).mock.calls[0]![1]).toBe('clone')
  })

  it('locks the name, warns about replacement and inherits the old policy for a rebuild', async () => {
    const api = createApi()
    const sessions = [structuredClone(ownedActive), structuredClone(ownedTerminal)]
    renderDialog(api, { mode: 'rebuild', sourceSession: sessions[1], sessions })
    const dialog = await screen.findByRole('dialog')

    expect(dialog.textContent).toContain('重建会话 · sess-old')
    expect(nameInput().value).toBe('sess-old')
    expect(nameInput().disabled).toBe(true)
    expect(dialog.querySelector('[data-test="session-recreate-warning"]')?.textContent).toContain('重建会替换同名旧会话记录')
    expect(dialog.querySelector('[data-test="session-recreate-warning"]')?.textContent).toContain('旧会话的修改申请、授权与审计记录保留')
    expect(selectedText('session-policy-inherit')).toBe('sess-old · 已撤销 · 已配置策略')
    await waitFor(() => expect(memberRows()).toHaveLength(1))
    expect((document.querySelector('#session-policy-timeout') as HTMLInputElement).value).toBe('10m')

    fireEvent.click(submitButton(dialog))
    await waitFor(() =>
      expect(api.createSession).toHaveBeenCalledWith(
        'online-shop',
        'shop-web',
        {
          name: 'sess-old',
          mode: 'readonly',
          modificationApproval: {
            decisionTimeout: '10m',
            allowedTools: ['request_scale_workload', 'request_set_container_image', 'request_restart_workload', 'request_delete_workload'],
            defaultApprovedMembers: [deploymentMember],
          },
          recreate: true,
        },
        'production-shanghai',
      ),
    )
  })

  it('sends an explicit empty policy with recreate when a rebuild clears the inherited policy', async () => {
    const api = createApi()
    const sessions = [structuredClone(ownedActive), structuredClone(ownedTerminal)]
    renderDialog(api, { mode: 'rebuild', sourceSession: sessions[1], sessions })
    const dialog = await screen.findByRole('dialog')
    await waitFor(() => expect(memberRows()).toHaveLength(1))

    const clear = dialog.querySelector('[data-test="clear-create-session-policy"]')
    if (!(clear instanceof HTMLButtonElement)) throw new Error('Missing clear policy button')
    fireEvent.click(clear)
    await waitFor(() => expect(memberRows()).toHaveLength(0))
    expect(selectedText('session-policy-inherit')).toBe('不继承（不使用默认审批策略）')
    expect((document.querySelector('#session-policy-timeout') as HTMLInputElement).value).toBe('')

    fireEvent.click(submitButton(dialog))
    await waitFor(() =>
      expect(api.createSession).toHaveBeenCalledWith(
        'online-shop',
        'shop-web',
        { name: 'sess-old', mode: 'readonly', modificationApproval: {}, recreate: true },
        'production-shanghai',
      ),
    )
  })

  it('allows a permanent session in an uncapped group without changing its sandbox TTL', async () => {
    const api = createApi()
    const uncapped = structuredClone(group)
    delete uncapped.spec.agent?.maxSessionTTL
    renderDialog(api, { group: uncapped, mode: 'clone', sourceSession: ownedSandbox })
    const dialog = await screen.findByRole('dialog')
    await chooseOptionFrom(testSelectRoot('session-lifetime'), '永久')
    fireEvent.click(submitButton(dialog))
    await waitFor(() =>
      expect(api.createSession).toHaveBeenCalledWith(
        'online-shop',
        'shop-web',
        expect.objectContaining({ sessionTtl: '0s', ttl: '1h' }),
        'production-shanghai',
      ),
    )
  })

  it('clones a sandbox session with its mode, client and valid sandbox TTL prefilled and editable', async () => {
    const api = createApi()
    const sessions = [structuredClone(ownedSandbox)]
    renderDialog(api, { mode: 'clone', sourceSession: sessions[0], sessions })
    const dialog = await screen.findByRole('dialog')

    expect(dialog.textContent).toContain('克隆会话 · sess-sandbox-owned')
    expect(nameInput().value).toBe('sess-sandbox-owned-new')
    // The group defaults to readonly, but the clone starts from the source's
    // sandbox mode, client and TTL instead.
    expect(selectedTextFrom(testSelectRoot('session-mode'))).toContain('沙箱')
    expect(clientInput().value).toBe('Claude Code')
    expect(selectedTextFrom(testSelectRoot('session-ttl'))).toBe('1h')
    expect(selectInput(testSelectRoot('session-mode'))?.disabled ?? false).toBe(false)
    expect(clientInput().disabled).toBe(false)
    expect(selectInput(testSelectRoot('session-ttl'))?.disabled ?? false).toBe(false)

    fireEvent.click(submitButton(dialog))
    await waitFor(() =>
      expect(api.createSession).toHaveBeenCalledWith(
        'online-shop',
        'shop-web',
        {
          name: 'sess-sandbox-owned-new',
          mode: 'sandbox',
          client: 'Claude Code',
          ttl: '1h',
          modificationApproval: {},
        },
        'production-shanghai',
      ),
    )
  })

  it('rebuilds a sandbox session with its defaults editable while only the name stays locked', async () => {
    const api = createApi()
    const sessions = [structuredClone(ownedSandboxTerminal)]
    renderDialog(api, { mode: 'rebuild', sourceSession: sessions[0], sessions })
    const dialog = await screen.findByRole('dialog')

    expect(dialog.textContent).toContain('重建会话 · sess-sandbox-old')
    expect(nameInput().value).toBe('sess-sandbox-old')
    expect(nameInput().disabled).toBe(true)
    expect(selectedTextFrom(testSelectRoot('session-mode'))).toContain('沙箱')
    expect(clientInput().value).toBe('Claude Code')
    expect(selectedTextFrom(testSelectRoot('session-ttl'))).toBe('2 小时')
    expect(selectInput(testSelectRoot('session-mode'))?.disabled ?? false).toBe(false)
    expect(clientInput().disabled).toBe(false)
    expect(selectInput(testSelectRoot('session-ttl'))?.disabled ?? false).toBe(false)

    fireEvent.change(clientInput(), { target: { value: 'Codex CLI' } })
    await chooseOptionFrom(testSelectRoot('session-ttl'), '8 小时')
    fireEvent.click(submitButton(dialog))
    await waitFor(() =>
      expect(api.createSession).toHaveBeenCalledWith(
        'online-shop',
        'shop-web',
        {
          name: 'sess-sandbox-old',
          mode: 'sandbox',
          client: 'Codex CLI',
          ttl: '8h',
          modificationApproval: {},
          recreate: true,
        },
        'production-shanghai',
      ),
    )
  })

  it('lets a rebuild switch its sandbox source to readonly and drops the TTL', async () => {
    const api = createApi()
    const sessions = [structuredClone(ownedSandboxTerminal)]
    renderDialog(api, { mode: 'rebuild', sourceSession: sessions[0], sessions })
    const dialog = await screen.findByRole('dialog')

    await chooseOptionFrom(testSelectRoot('session-mode'), '读取与申请：会话可以读取对象、事件和日志，可提交权限申请或变更单，不能直接写入')
    await waitFor(() => expect(document.querySelector('[data-test="session-ttl"]')).toBeNull())
    expect(selectedTextFrom(testSelectRoot('session-mode'))).toContain('读取与申请')
    expect(clientInput().value).toBe('Claude Code')

    fireEvent.click(submitButton(dialog))
    await waitFor(() =>
      expect(api.createSession).toHaveBeenCalledWith(
        'online-shop',
        'shop-web',
        {
          name: 'sess-sandbox-old',
          mode: 'readonly',
          client: 'Claude Code',
          modificationApproval: {},
          recreate: true,
        },
        'production-shanghai',
      ),
    )
    expect(vi.mocked(api.createSession).mock.calls[0]![2]).not.toHaveProperty('ttl')
  })

  it('ignores a source sandbox TTL the create form cannot accept', async () => {
    const api = createApi()
    const badTtl = session('sess-sandbox-badttl', { mode: 'sandbox', client: 'Claude Code', ttl: '8 hours' })
    renderDialog(api, { mode: 'clone', sourceSession: badTtl, sessions: [badTtl] })
    const dialog = await screen.findByRole('dialog')

    expect(selectedTextFrom(testSelectRoot('session-mode'))).toContain('沙箱')
    const ttlOptions = await openSelectOptionsFrom(testSelectRoot('session-ttl'))
    expect(ttlOptions).not.toContain('8 hours')
    expect(selectedTextFrom(testSelectRoot('session-ttl'))).not.toContain('8 hours')
    const blankOption = Array.from(document.querySelectorAll('.ant-select-item-option')).find((node) => node.textContent === '采用默认值')
    if (blankOption instanceof HTMLElement) fireEvent.click(blankOption)

    fireEvent.click(submitButton(dialog))
    await waitFor(() =>
      expect(api.createSession).toHaveBeenCalledWith(
        'online-shop',
        'shop-web',
        {
          name: 'sess-sandbox-badttl-new',
          mode: 'sandbox',
          client: 'Claude Code',
          modificationApproval: {},
        },
        'production-shanghai',
      ),
    )
  })

  it('blocks submission while the inherited policy is invalid until the operator fixes it', async () => {
    const api = createApi()
    renderDialog(api)
    const dialog = await screen.findByRole('dialog')
    await chooseOption('session-policy-inherit', 'sess-audit-readonly · 就绪 · 已配置策略')
    await waitFor(() => expect(memberRows()).toHaveLength(1))

    fireEvent.click(within(dialog).getByText('立即拒绝', { exact: true }))
    const error = await screen.findByText('当前配置无法保存')
    expect(error.closest('.ant-alert')?.textContent).toContain('默认处理为立即拒绝时不能同时配置默认审批组员')
    expect(submitButton(dialog).disabled).toBe(true)
    fireEvent.change(nameInput(), { target: { value: 'sess-invalid' } })
    fireEvent.click(submitButton(dialog))
    expect(api.createSession).not.toHaveBeenCalled()

    fireEvent.click(within(dialog).getByText('人工审批（默认）', { exact: true }))
    await waitFor(() => expect(document.querySelector('[data-test="session-policy-error"]')).toBeNull())
    expect(submitButton(dialog).disabled).toBe(false)
  })

  it('hides the policy section in a namespace-grain workspace and omits the policy field', async () => {
    const api = createApi()
    renderDialog(api, { restricted: true, sessions: [] })
    const dialog = await screen.findByRole('dialog')

    expect(dialog.textContent).toContain('受限工作空间仅支持只读会话')
    expect(dialog.querySelector('[data-test="create-session-policy"]')).toBeNull()
    expect(dialog.querySelector('[data-test="session-mode"]')).toBeNull()
    expect(dialog.querySelector('[data-test="session-ttl"]')).toBeNull()
    const options = await openSelectOptionsFrom(testSelectRoot('session-lifetime'))
    expect(options).toContain('2 小时')
    expect(options).not.toContain('永久')
    fireEvent.change(nameInput(), { target: { value: 'sess-vendor' } })
    fireEvent.click(submitButton(dialog))
    await waitFor(() =>
      expect(api.createSession).toHaveBeenCalledWith(
        'online-shop',
        'shop-web',
        { name: 'sess-vendor', mode: 'readonly' },
        'production-shanghai',
      ),
    )
    expect(vi.mocked(api.createSession).mock.calls[0]![2]).not.toHaveProperty('modificationApproval')
    expect(vi.mocked(api.createSession).mock.calls[0]![2]).not.toHaveProperty('recreate')
  })
})
