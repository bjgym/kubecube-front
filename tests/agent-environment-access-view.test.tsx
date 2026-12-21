import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentEnvironmentAccess } from '@/api/agent-environment'
import type { ResourceGroup } from '@/types/agent'
import { GroupEnvironmentAccess } from '@/plugins/agent/views/GroupEnvironmentAccess'

const access: AgentEnvironmentAccess = {
  group_uid: 'group-uid',
  group_cluster: 'member-1',
  group_namespace: 'space-dev',
  group_name: 'shop-web',
  policy: {
    template_mode: 'all',
    allowed_template_ids: [],
    allowed_templates: [],
  },
  binding_mode: 'auto',
  binding_environment_id: '',
  binding: {
    environment_id: 'env-one',
    name: 'env-one',
    template_id: 1,
    template_name: 'analyze-template',
    status: 'running',
    source: 'ai-working-environment',
  },
  accessible: true,
  templates: [
    { id: 1, name: 'analyze-template' },
    { id: 2, name: 'sandbox-template' },
  ],
  environments: [
    { id: 'env-one', name: 'env-one', template_id: 1, template_name: 'analyze-template', status: 'running' },
    { id: 'env-two', name: 'env-two', template_id: 2, template_name: 'sandbox-template', status: 'running' },
  ],
}

const getAgentEnvironmentAccess = vi.fn(() => Promise.resolve(access))
const saveAgentEnvironmentAccess = vi.fn(() => Promise.resolve(access))

vi.mock('@/api/agent-environment', () => ({
  getAgentEnvironmentAccess: (...args: unknown[]) => getAgentEnvironmentAccess(...(args as [])),
  saveAgentEnvironmentAccess: (...args: unknown[]) => saveAgentEnvironmentAccess(...(args as [])),
}))
vi.mock('@/shell/feature-service', () => ({
  useFeatureState: () => ({ features: { agentenv: true } }),
}))

const group: ResourceGroup = {
  metadata: { name: 'shop-web', namespace: 'space-dev', uid: 'group-uid' },
  spec: { cluster: 'member-1' },
  status: { groupUID: 'group-uid' },
}

function withClient(node: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return <QueryClientProvider client={client}>{node}</QueryClientProvider>
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('group environment access panel', () => {
  it('shows what the operation scheme configured and lets a person edit it', async () => {
    render(withClient(<GroupEnvironmentAccess group={group} cluster="member-1" />))

    expect(await screen.findByText('智能体环境接入')).toBeTruthy()
    expect(await screen.findByText('AI 会话可用')).toBeTruthy()
    expect(screen.getByText('全部模板可用')).toBeTruthy()
    expect(screen.getByText('env-one')).toBeTruthy()
    expect(screen.getByText('analyze-template')).toBeTruthy()
    expect(screen.getByText('AI 工作环境')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '编辑接入' }))
    expect(await screen.findByText('编辑智能体环境接入')).toBeTruthy()
    expect(screen.getByText('AI 可以使用哪些环境模板')).toBeTruthy()
    expect(screen.getByText('接入哪个环境')).toBeTruthy()
    expect(screen.getByLabelText('手动指定环境')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }))
    await waitFor(() =>
      expect(saveAgentEnvironmentAccess).toHaveBeenCalledWith(
        { cluster: 'member-1', namespace: 'space-dev', name: 'shop-web', uid: 'group-uid' },
        { template_mode: 'all', allowed_template_ids: [], binding_mode: 'auto', binding_environment_id: '' },
      ),
    )
  })
})
