import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentApi } from '@/api/agent'
import { ApiError } from '@/api/http'
import { SessionModificationPolicyDialog } from '@/plugins/agent/views/SessionModificationPolicyDialog'
import type {
  AgentMemberList,
  AgentModificationDefaultApprovedMember,
  AgentSession,
  AgentSessionModificationApproval,
  AgentTool,
  ResourceGroup,
} from '@/types/agent'

const at = '2026-12-19T10:00:00Z'
const deploymentMember: AgentModificationDefaultApprovedMember = {
  cluster: 'production-shanghai',
  namespace: 'online-shop',
  kind: 'Deployment',
  name: 'shop-web',
  uid: 'deployment-shop-web',
  tools: ['request_scale_workload', 'request_set_container_image'],
}
const ALL_TOOLS: AgentTool[] = [
  'request_scale_workload',
  'request_set_container_image',
  'request_restart_workload',
  'request_delete_workload',
]

const group: ResourceGroup = {
  metadata: { name: 'shop-web', namespace: 'online-shop', uid: 'group-uid', creationTimestamp: at },
  spec: {
    displayName: '在线商城',
    cluster: 'production-shanghai',
    agent: { defaultMode: 'readonly', maxSessionTTL: '2h' },
  },
}

function sessionWith(approval?: AgentSessionModificationApproval): AgentSession {
  return {
    metadata: { name: 'sess-audit-readonly', namespace: 'online-shop', uid: 'sess-audit-readonly-uid', creationTimestamp: at },
    spec: {
      owner: { user: 'admin', client: 'Claude Desktop' },
      groupRef: { name: 'shop-web', namespace: 'online-shop', cluster: 'production-shanghai', uid: 'group-uid' },
      mode: 'readonly',
      ...(approval ? { modificationApproval: approval } : {}),
    },
    status: { phase: 'Ready' },
  }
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
    {
      apiVersion: 'apps/v1',
      kind: 'DaemonSet',
      name: 'node-log-collector',
      class: 'derived',
      derivedFrom: 'AgentEnvironment/env-shop-web-prod',
    },
    {
      apiVersion: 'apps/v1',
      kind: 'ReplicaSet',
      name: 'shop-web-7f9d4b86c5',
      class: 'derived',
      derivedFrom: 'Deployment/shop-web',
    },
  ],
  counts: { declared: 1, derived: 4 },
}

function sessionPolicy(overrides: Partial<AgentSessionModificationApproval> = {}): AgentSessionModificationApproval {
  return {
    defaultAction: 'Manual',
    decisionTimeout: '10m',
    allowedTools: ALL_TOOLS,
    defaultApprovedMembers: [deploymentMember],
    ...overrides,
  }
}

function policyApi() {
  const api = {
    listMembers: vi.fn(async () => structuredClone(members)),
    updateSessionModificationApproval: vi.fn(async (_namespace: string, _name: string, spec: AgentSessionModificationApproval | null) =>
      sessionWith(spec && Object.keys(spec).length ? spec : undefined),
    ),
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

function renderDialog(api: ReturnType<typeof policyApi>, approval?: AgentSessionModificationApproval) {
  const onClose = vi.fn()
  render(
    <QueryClientProvider client={queryClient()}>
      <SessionModificationPolicyDialog
        api={api as unknown as AgentApi}
        group={group}
        cluster="production-shanghai"
        session={sessionWith(approval)}
        onClose={onClose}
      />
    </QueryClientProvider>,
  )
  return { onClose }
}

function button(name: string): HTMLButtonElement {
  const element = document.querySelector(`[data-test="${name}"]`)
  if (!(element instanceof HTMLButtonElement)) throw new Error(`Missing button ${name}`)
  return element
}

function selectRoot(id: string): HTMLElement {
  const input = document.querySelector(`#${id}`)
  const root = input?.closest('.ant-select')
  if (!(root instanceof HTMLElement)) throw new Error(`Missing select ${id}`)
  return root
}

async function waitForDialogReady() {
  await screen.findByRole('dialog')
  await waitFor(() => expect(document.querySelector('#session-policy-timeout')).toBeTruthy())
  await waitFor(() => expect(selectRoot('session-policy-member-select').querySelector('input')?.disabled).toBe(false))
}

async function expandAdvanced(dialog: HTMLElement) {
  if (dialog.querySelector('#session-policy-timeout')) return
  fireEvent.click(within(dialog).getByText('高级设置'))
  await waitFor(() => expect(dialog.querySelector('#session-policy-timeout')).toBeTruthy())
}

function selectOptionsText(): string[] {
  return Array.from(document.querySelectorAll('.ant-select-item-option-content')).map((node) => node.textContent || '')
}

async function clickSelectOption(id: string, label: string) {
  const root = selectRoot(id)
  fireEvent.mouseDown(root.querySelector('.ant-select-selector') || root)
  const option = await waitFor(() => {
    const found = Array.from(document.querySelectorAll('.ant-select-item-option')).find((node) => node.textContent === label)
    if (!(found instanceof HTMLElement)) throw new Error(`missing select option ${label}`)
    return found
  })
  fireEvent.click(option)
}

function selectionTags(id: string): string[] {
  const root = selectRoot(id)
  return Array.from(root.querySelectorAll('.ant-select-selection-item')).map((node) => node.getAttribute('title') || node.textContent || '')
}

function memberRows(): string[] {
  // Ant Design renders an empty-state placeholder row when dataSource is
  // empty; only data rows carry data-row-key.
  return Array.from(document.querySelectorAll('[data-test="session-policy-members"] tbody tr[data-row-key]')).map(
    (row) => row.textContent || '',
  )
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('session modification policy dialog', () => {
  it('loads the embedded policy, adds a DaemonSet member with only its valid tools, and preserves existing UIDs', async () => {
    const api = policyApi()
    const { onClose } = renderDialog(api, sessionPolicy())
    await waitForDialogReady()

    expect((document.querySelector('#session-policy-timeout') as HTMLInputElement).value).toBe('10m')
    expect(screen.queryByText('已有策略')).toBeNull()
    expect(screen.getByText('已配置')).toBeTruthy()
    expect(memberRows()).toHaveLength(1)
    expect(memberRows()[0]).toContain('Deployment / shop-web')
    expect(memberRows()[0]).toContain('deployment-shop-web')
    expect(memberRows()[0]).toContain('调整工作负载副本数')
    expect(memberRows()[0]).toContain('更换容器镜像')

    // Only remaining group workloads under apps/v1 are offered: the
    // already-added Deployment is excluded, as are the anchor, ConfigMap and
    // ReplicaSet; the derived DaemonSet is offered through its anchor.
    const memberRoot = selectRoot('session-policy-member-select')
    fireEvent.mouseDown(memberRoot.querySelector('.ant-select-selector') || memberRoot)
    await waitFor(() => expect(selectOptionsText()).toContain('DaemonSet / node-log-collector'))
    const offered = selectOptionsText()
    expect(offered).toContain('DaemonSet / node-log-collector')
    expect(offered).not.toContain('Deployment / shop-web')
    expect(offered.join(' ')).not.toContain('ConfigMap')
    expect(offered.join(' ')).not.toContain('ReplicaSet')
    fireEvent.click(
      Array.from(document.querySelectorAll('.ant-select-item-option')).find(
        (node) => node.textContent === 'DaemonSet / node-log-collector',
      )!,
    )

    // A DaemonSet cannot scale, so selecting it drops scale from the tools and
    // defaults to the three tools it does support.
    await waitFor(() => expect(selectionTags('session-policy-tool-select')).toEqual(['更换容器镜像', '重启工作负载', '删除工作负载']))
    expect(selectionTags('session-policy-tool-select')).not.toContain('调整工作负载副本数')

    fireEvent.click(button('add-session-policy-members'))
    await waitFor(() => expect(memberRows()).toHaveLength(2))
    expect(memberRows()[1]).toContain('DaemonSet / node-log-collector')
    expect(memberRows()[1]).toContain('保存时由服务端按组成员解析')
    expect(memberRows()[1]).toContain('更换容器镜像')
    expect(memberRows()[1]).toContain('重启工作负载')
    expect(memberRows()[1]).toContain('删除工作负载')
    expect(memberRows()[1]).not.toContain('调整工作负载副本数')

    fireEvent.click(button('save-session-policy'))
    await waitFor(() =>
      expect(api.updateSessionModificationApproval).toHaveBeenCalledWith(
        'online-shop',
        'sess-audit-readonly',
        {
          decisionTimeout: '10m',
          allowedTools: ['request_scale_workload', 'request_set_container_image', 'request_restart_workload', 'request_delete_workload'],
          defaultApprovedMembers: [
            deploymentMember,
            {
              cluster: 'production-shanghai',
              namespace: 'online-shop',
              kind: 'DaemonSet',
              name: 'node-log-collector',
              uid: '',
              tools: ['request_set_container_image', 'request_restart_workload', 'request_delete_workload'],
            },
          ],
        },
        'production-shanghai',
      ),
    )
    const savedSpec = vi.mocked(api.updateSessionModificationApproval).mock.calls[0]![2]
    expect(savedSpec).not.toHaveProperty('scope')
    expect(savedSpec).not.toHaveProperty('owner')
    expect(savedSpec).not.toHaveProperty('sessionRef')
    await waitFor(() => expect(onClose).toHaveBeenCalled())
  })

  it('blocks Reject with members, then lets the owner remove the member and clear optional fields on update', async () => {
    const api = policyApi()
    renderDialog(
      api,
      sessionPolicy({
        allowedTools: undefined,
        defaultApprovedMembers: [deploymentMember],
      }),
    )
    await waitForDialogReady()

    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByText('立即拒绝', { exact: true }))
    const error = await screen.findByText('当前配置无法保存')
    expect(error.closest('.ant-alert')?.textContent).toContain('默认处理为立即拒绝时不能同时配置默认审批组员')
    expect(button('save-session-policy').disabled).toBe(true)
    expect(button('add-session-policy-members').disabled).toBe(true)

    fireEvent.click(within(dialog).getByText('人工审批（默认）', { exact: true }))
    await waitFor(() => expect(screen.queryByText('当前配置无法保存')).toBeNull())
    expect(button('save-session-policy').disabled).toBe(false)

    const existingRow = document.querySelector('[data-test="session-policy-members"] tbody tr[data-row-key]')
    if (!(existingRow instanceof HTMLElement)) throw new Error('missing existing member row')
    fireEvent.click(within(existingRow).getByRole('button', { name: /移\s*除/ }))
    await waitFor(() => expect(memberRows()).toHaveLength(0))
    expect(screen.getByText(/未配置具体资源审批权限/)).toBeTruthy()
    fireEvent.change(document.querySelector('#session-policy-timeout')!, { target: { value: '  ' } })

    fireEvent.click(button('save-session-policy'))
    // All optional fields cleared and the default Manual action omitted: the
    // embedded policy is sent as `{}`, an explicit clear.
    await waitFor(() =>
      expect(api.updateSessionModificationApproval).toHaveBeenCalledWith('online-shop', 'sess-audit-readonly', {}, 'production-shanghai'),
    )
  })

  it('saves a new embedded policy when the session has none and leaves the new member UID for the backend', async () => {
    const api = policyApi()
    const { onClose } = renderDialog(api)
    const dialog = await screen.findByRole('dialog')
    await expandAdvanced(dialog)
    await waitFor(() => expect(selectRoot('session-policy-member-select').querySelector('input')?.disabled).toBe(false))

    expect(screen.getByText('尚未配置')).toBeTruthy()
    expect(document.querySelector('[data-test="clear-session-policy"]')).toBeNull()
    await clickSelectOption('session-policy-member-select', 'Deployment / shop-web')
    await waitFor(() => expect(selectionTags('session-policy-tool-select')).toHaveLength(4))
    fireEvent.click(button('add-session-policy-members'))
    await waitFor(() => expect(memberRows()).toHaveLength(1))
    expect(memberRows()[0]).toContain('Deployment / shop-web')
    expect(memberRows()[0]).toContain('保存时由服务端按组成员解析')

    fireEvent.click(button('save-session-policy'))
    await waitFor(() =>
      expect(api.updateSessionModificationApproval).toHaveBeenCalledWith(
        'online-shop',
        'sess-audit-readonly',
        {
          defaultApprovedMembers: [
            {
              cluster: 'production-shanghai',
              namespace: 'online-shop',
              kind: 'Deployment',
              name: 'shop-web',
              uid: '',
              tools: ['request_scale_workload', 'request_set_container_image', 'request_restart_workload', 'request_delete_workload'],
            },
          ],
        },
        'production-shanghai',
      ),
    )
    await waitFor(() => expect(onClose).toHaveBeenCalled())
  })

  it('saves a resource-type auto approval without requiring concrete members', async () => {
    const api = policyApi()
    renderDialog(api)
    const dialog = await screen.findByRole('dialog')
    const kindControl = dialog.querySelector('[data-test="session-policy-kind-Deployment"]')
    if (!(kindControl instanceof HTMLElement)) throw new Error('missing Deployment kind control')
    fireEvent.click(within(kindControl).getByText('免审批'))
    fireEvent.click(button('save-session-policy'))
    await waitFor(() =>
      expect(api.updateSessionModificationApproval).toHaveBeenCalledWith(
        'online-shop',
        'sess-audit-readonly',
        { autoApprovedKinds: ['Deployment'] },
        'production-shanghai',
      ),
    )
  })

  it('lets a Reject policy remove its existing resource-type switches before saving', async () => {
    const api = policyApi()
    renderDialog(api, sessionPolicy({ allowedTools: undefined, defaultApprovedMembers: undefined, autoApprovedKinds: ['Deployment'] }))
    await waitForDialogReady()

    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByText('立即拒绝', { exact: true }))
    const error = await screen.findByText('当前配置无法保存')
    expect(error.closest('.ant-alert')?.textContent).toContain('不能同时配置默认审批组员或免审批资源类型')
    expect(button('save-session-policy').disabled).toBe(true)

    const kindControl = dialog.querySelector('[data-test="session-policy-kind-Deployment"]')
    if (!(kindControl instanceof HTMLElement)) throw new Error('missing Deployment kind control')
    fireEvent.click(within(kindControl).getByText('需要审批'))
    await waitFor(() => expect(screen.queryByText('当前配置无法保存')).toBeNull())
    expect(button('save-session-policy').disabled).toBe(false)

    fireEvent.click(button('save-session-policy'))
    await waitFor(() =>
      expect(api.updateSessionModificationApproval).toHaveBeenCalledWith(
        'online-shop',
        'sess-audit-readonly',
        { defaultAction: 'Reject', decisionTimeout: '10m' },
        'production-shanghai',
      ),
    )
  })

  it('clears the existing embedded policy through an empty PUT after confirming the session', async () => {
    const api = policyApi()
    const { onClose } = renderDialog(api, sessionPolicy())
    await waitForDialogReady()

    fireEvent.click(button('clear-session-policy'))
    const confirmation = await screen.findByText('清除当前会话的审批策略？')
    expect(confirmation.closest('.ant-popover')?.textContent).toContain('online-shop/sess-audit-readonly')
    expect(confirmation.closest('.ant-popover')?.textContent).toContain('资源类型免审批')
    expect(api.updateSessionModificationApproval).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '确认清除' }))
    await waitFor(() =>
      expect(api.updateSessionModificationApproval).toHaveBeenCalledWith('online-shop', 'sess-audit-readonly', {}, 'production-shanghai'),
    )
    await waitFor(() => expect(onClose).toHaveBeenCalled())
  })

  it('still edits the embedded policy when the live member list cannot be read', async () => {
    const api = policyApi()
    api.listMembers.mockRejectedValueOnce(new ApiError('成员列表暂时不可用', 503))
    renderDialog(api, sessionPolicy())
    await screen.findByRole('dialog')

    expect(await screen.findByText('组成员加载失败')).toBeTruthy()
    expect(screen.getByText(/成员列表暂时不可用/)).toBeTruthy()
    expect(memberRows()).toHaveLength(1)
    expect((document.querySelector('#session-policy-timeout') as HTMLInputElement).value).toBe('10m')
    fireEvent.click(button('save-session-policy'))
    await waitFor(() =>
      expect(api.updateSessionModificationApproval).toHaveBeenCalledWith(
        'online-shop',
        'sess-audit-readonly',
        expect.objectContaining({ decisionTimeout: '10m', defaultApprovedMembers: [deploymentMember] }),
        'production-shanghai',
      ),
    )
  })
})
