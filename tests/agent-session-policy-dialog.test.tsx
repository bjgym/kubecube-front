import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentApi } from '@/api/agent'
import { ApiError } from '@/api/http'
import { SessionModificationPolicyDialog } from '@/plugins/agent/views/SessionModificationPolicyDialog'
import type {
  AgentMemberList,
  AgentModificationDefaultApprovedMember,
  AgentModificationPolicy,
  AgentModificationPolicySpec,
  AgentSession,
  AgentTool,
  ResourceGroup,
} from '@/types/agent'

const at = '2026-12-19T10:00:00Z'
const sessionRef = { namespace: 'online-shop', name: 'sess-audit-readonly', uid: 'sess-audit-readonly-uid' }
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

const session: AgentSession = {
  metadata: { name: 'sess-audit-readonly', namespace: 'online-shop', uid: 'sess-audit-readonly-uid', creationTimestamp: at },
  spec: {
    owner: { user: 'admin', client: 'Claude Desktop' },
    groupRef: { name: 'shop-web', namespace: 'online-shop', cluster: 'production-shanghai', uid: 'group-uid' },
    mode: 'readonly',
  },
  status: { phase: 'Ready' },
}

const members: AgentMemberList = {
  group: 'shop-web',
  namespace: 'online-shop',
  groupUID: 'group-uid',
  declared: [
    { apiVersion: 'apps/v1', kind: 'Deployment', name: 'shop-web', class: 'declared' },
    { apiVersion: 'v1', kind: 'ConfigMap', name: 'shop-config', class: 'declared' },
    { apiVersion: 'apps/v1', kind: 'DaemonSet', name: 'node-log-collector', class: 'declared' },
  ],
  derived: [
    { apiVersion: 'apps/v1', kind: 'ReplicaSet', name: 'shop-web-7f9d4b86c5', class: 'derived', derivedFrom: 'Deployment/shop-web' },
  ],
  counts: { declared: 3, derived: 1 },
}

function sessionPolicy(overrides: Partial<AgentModificationPolicy> = {}): AgentModificationPolicy {
  return {
    metadata: { name: 'map-session-seeded', namespace: 'kubecube-system', uid: 'policy-seeded-uid', creationTimestamp: at },
    spec: {
      scope: 'session',
      owner: 'admin',
      sessionRef,
      defaultAction: 'Manual',
      decisionTimeout: '10m',
      allowedTools: ALL_TOOLS,
      defaultApprovedMembers: [deploymentMember],
    },
    ...overrides,
  }
}

function policyApi(initial: AgentModificationPolicy[]) {
  const policies = initial.map((entry) => structuredClone(entry))
  let createdCount = 0
  const api = {
    listModificationPolicies: vi.fn(async () => ({
      items: policies.map((entry) => structuredClone(entry)),
      total: policies.length,
    })),
    listMembers: vi.fn(async () => structuredClone(members)),
    createModificationPolicy: vi.fn(async (spec: AgentModificationPolicySpec) => {
      createdCount += 1
      const created: AgentModificationPolicy = {
        metadata: {
          name: `map-session-created-${createdCount}`,
          namespace: 'kubecube-system',
          uid: `policy-created-${createdCount}-uid`,
          creationTimestamp: at,
          resourceVersion: '1',
        },
        spec,
      }
      policies.push(created)
      return structuredClone(created)
    }),
    updateModificationPolicy: vi.fn(async (name: string, spec: AgentModificationPolicySpec) => {
      const index = policies.findIndex((entry) => entry.metadata.name === name)
      if (index < 0) throw new ApiError('not found', 404)
      policies[index] = {
        ...policies[index],
        metadata: { ...policies[index].metadata, resourceVersion: '2' },
        spec,
      }
      return structuredClone(policies[index])
    }),
    deleteModificationPolicy: vi.fn(async (name: string) => {
      const index = policies.findIndex((entry) => entry.metadata.name === name)
      if (index < 0) throw new ApiError('not found', 404)
      policies.splice(index, 1)
      return { deleted: true, name }
    }),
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

function renderDialog(api: ReturnType<typeof policyApi>) {
  const onClose = vi.fn()
  render(
    <QueryClientProvider client={queryClient()}>
      <SessionModificationPolicyDialog
        api={api as unknown as AgentApi}
        group={group}
        cluster="production-shanghai"
        session={session}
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
  it('loads the session policy, adds a DaemonSet member with only its valid tools, and preserves existing UIDs', async () => {
    const api = policyApi([sessionPolicy()])
    const { onClose } = renderDialog(api)
    await waitForDialogReady()

    expect((document.querySelector('#session-policy-timeout') as HTMLInputElement).value).toBe('10m')
    expect(memberRows()).toHaveLength(1)
    expect(memberRows()[0]).toContain('Deployment / shop-web')
    expect(memberRows()[0]).toContain('deployment-shop-web')
    expect(memberRows()[0]).toContain('调整工作负载副本数')
    expect(memberRows()[0]).toContain('更换容器镜像')

    // Only remaining declared apps/v1 workloads are offered: the already-added
    // Deployment is excluded, as are the ConfigMap and the derived ReplicaSet.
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
    expect(memberRows()[1]).toContain('保存时由服务端按已声明成员解析')
    expect(memberRows()[1]).toContain('更换容器镜像')
    expect(memberRows()[1]).toContain('重启工作负载')
    expect(memberRows()[1]).toContain('删除工作负载')
    expect(memberRows()[1]).not.toContain('调整工作负载副本数')

    fireEvent.click(button('save-session-policy'))
    await waitFor(() =>
      expect(api.updateModificationPolicy).toHaveBeenCalledWith('map-session-seeded', {
        scope: 'session',
        owner: 'admin',
        sessionRef,
        defaultAction: 'Manual',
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
      }),
    )
    await waitFor(() => expect(onClose).toHaveBeenCalled())
  })

  it('blocks Reject with members, then lets the owner remove the member and clear optional fields on update', async () => {
    const api = policyApi([
      sessionPolicy({
        spec: {
          scope: 'session',
          owner: 'admin',
          sessionRef,
          defaultAction: 'Manual',
          decisionTimeout: '10m',
          defaultApprovedMembers: [deploymentMember],
        },
      }),
    ])
    renderDialog(api)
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
    expect(screen.getByText(/尚未配置默认审批组员/)).toBeTruthy()
    fireEvent.change(document.querySelector('#session-policy-timeout')!, { target: { value: '  ' } })

    fireEvent.click(button('save-session-policy'))
    await waitFor(() =>
      expect(api.updateModificationPolicy).toHaveBeenCalledWith('map-session-seeded', {
        scope: 'session',
        owner: 'admin',
        sessionRef,
        defaultAction: 'Manual',
      }),
    )
    const saved = vi.mocked(api.updateModificationPolicy).mock.calls[0]![1]
    expect(saved).not.toHaveProperty('defaultApprovedMembers')
    expect(saved).not.toHaveProperty('allowedTools')
    expect(saved).not.toHaveProperty('decisionTimeout')
  })

  it('creates a policy when the session has none and leaves the new member UID for the backend', async () => {
    const api = policyApi([
      {
        metadata: { name: 'map-platform', namespace: 'kubecube-system', uid: 'platform-uid', creationTimestamp: at },
        spec: { scope: 'platform', defaultAction: 'Manual' },
      },
    ])
    renderDialog(api)
    await waitForDialogReady()

    expect(screen.queryByText('已有策略')).toBeNull()
    expect(document.querySelector('[data-test="delete-session-policy"]')).toBeNull()
    await clickSelectOption('session-policy-member-select', 'Deployment / shop-web')
    await waitFor(() => expect(selectionTags('session-policy-tool-select')).toHaveLength(4))
    fireEvent.click(button('add-session-policy-members'))
    await waitFor(() => expect(memberRows()).toHaveLength(1))
    expect(memberRows()[0]).toContain('Deployment / shop-web')
    expect(memberRows()[0]).toContain('保存时由服务端按已声明成员解析')

    fireEvent.click(button('save-session-policy'))
    await waitFor(() =>
      expect(api.createModificationPolicy).toHaveBeenCalledWith({
        scope: 'session',
        owner: 'admin',
        sessionRef,
        defaultAction: 'Manual',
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
      }),
    )
  })

  it('deletes the existing policy only after the confirmation names it', async () => {
    const api = policyApi([sessionPolicy()])
    const { onClose } = renderDialog(api)
    await waitForDialogReady()

    fireEvent.click(button('delete-session-policy'))
    const confirmation = await screen.findByText('删除当前会话的审批策略？')
    expect(confirmation.closest('.ant-popover')?.textContent).toContain('map-session-seeded')
    expect(confirmation.closest('.ant-popover')?.textContent).toContain('管理员保护策略仍继续生效')
    expect(api.deleteModificationPolicy).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '确认删除' }))
    await waitFor(() => expect(api.deleteModificationPolicy).toHaveBeenCalledWith('map-session-seeded'))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
  })

  it('shows a load failure instead of an empty editor when the policy list cannot be read', async () => {
    const api = policyApi([])
    api.listModificationPolicies.mockRejectedValueOnce(new ApiError('当前身份无权读取会话策略', 403))
    renderDialog(api)
    expect(await screen.findByText('会话审批策略加载失败')).toBeTruthy()
    expect(screen.getByText(/当前身份无权读取会话策略/)).toBeTruthy()
    expect(button('save-session-policy').disabled).toBe(true)
  })
})
