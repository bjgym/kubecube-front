import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ request: vi.fn() }))

vi.mock('@/api/http', () => ({ request: mocks.request }))
vi.mock('@/shell/feature-service', () => ({
  useFeatureState: () => ({
    features: {},
    auditEnabled: false,
    clusterOnboardMode: 'push',
    loaded: true,
    loading: false,
    error: null,
  }),
}))

import { ClusterListPage } from '@/plugins/platform-cluster/ClusterListPage'

function client(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, refetchOnWindowFocus: false },
      mutations: { retry: false },
    },
  })
}

beforeEach(() => {
  mocks.request.mockImplementation(async (config: { url?: string }) => {
    if (config.url === '/api/v1/cube/clusters/info') return { items: [], total: 0 }
    if (config.url === '/api/v1/cube/clusters/capabilities') {
      return { pushAvailable: true, defaultMode: 'push', namespaceGrainAvailable: true }
    }
    if (config.url === '/api/v1/cube/clusters/add') return { message: 'success' }
    throw new Error(`unexpected request ${config.url}`)
  })
})

afterEach(() => {
  cleanup()
  mocks.request.mockReset()
})

describe('namespace-grain cluster onboarding', () => {
  it('submits the namespace form when the modal is confirmed', async () => {
    render(
      <QueryClientProvider client={client()}>
        <ClusterListPage ctx={{} as never} />
      </QueryClientProvider>,
    )

    fireEvent.click(await screen.findByRole('button', { name: '接入集群' }))
    const dialog = await screen.findByRole('dialog')

    fireEvent.click(within(dialog).getByRole('radio', { name: /命名空间接入/ }))

    const kubeConfig =
      'apiVersion: v1\nkind: Config\ncurrent-context: chosen\ncontexts:\n- name: chosen\n  context: {cluster: two}\nclusters:\n- name: one\n  cluster: {server: https://one.local}\n- name: two\n  cluster: {server: https://two.local:6443}'
    fireEvent.change(within(dialog).getByLabelText('集群标识'), { target: { value: 'vendor-suzhou' } })
    fireEvent.change(within(dialog).getByLabelText('命名空间'), { target: { value: 'vendor-prod' } })
    fireEvent.change(within(dialog).getByLabelText('KubeConfig'), { target: { value: kubeConfig } })
    fireEvent.click(within(dialog).getByRole('button', { name: '提交接入' }))

    await waitFor(() =>
      expect(mocks.request).toHaveBeenCalledWith(
        expect.objectContaining({
          url: '/api/v1/cube/clusters/add',
          method: 'POST',
          data: expect.objectContaining({
            clusterName: 'vendor-suzhou',
            managedNamespace: 'vendor-prod',
            accessScope: 'namespace',
            kubeConfig: Buffer.from(kubeConfig).toString('base64'),
          }),
        }),
      ),
    )
  })
})
