import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthContext } from '@/shell/auth-service'
import { userApi } from '@/api/auth'
import { OpenApiPage } from '@/plugins/openapi/index'
import { UserListPage } from '@/plugins/platform-org/UserListPage'

vi.mock('@/api/auth', () => ({
  userApi: {
    list: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    changePassword: vi.fn(),
    downloadTemplate: vi.fn(),
    importUsers: vi.fn(),
    downloadKubeconfigs: vi.fn(),
    keys: vi.fn(),
    createKey: vi.fn(),
    deleteKey: vi.fn(),
  },
}))

const admin = {
  apiVersion: 'user.kubecube.io/v1',
  kind: 'User',
  metadata: { name: 'admin', creationTimestamp: '2026-12-15T00:00:00Z' },
  spec: { displayName: '平台管理员', state: 'normal', loginType: 'normal', email: 'admin@example.com' },
}

const account = { user: { AccountId: 'admin' } }
const auth = { subscribe: () => () => {}, list: () => account }
function renderPage(node: ReactNode = <UserListPage ctx={{ i18n: { locale: 'zh' } } as never} />) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(
    <AuthContext.Provider value={auth as never}>
      <QueryClientProvider client={client}>{node}</QueryClientProvider>
    </AuthContext.Provider>,
  )
}

beforeEach(() => {
  vi.mocked(userApi.list).mockReset()
  vi.mocked(userApi.keys).mockReset()
})

afterEach(cleanup)

describe('main-list empty and failure states', () => {
  it('offers retry in the table when the initial read fails', async () => {
    vi.mocked(userApi.list)
      .mockRejectedValueOnce(new Error('用户服务不可用'))
      .mockResolvedValue({ items: [admin], total: 1 })
    renderPage()

    expect(await screen.findByText('用户列表加载失败')).toBeTruthy()
    expect(screen.queryByText('暂无用户')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /重\s*试/ }))
    expect(await screen.findByText('admin')).toBeTruthy()
  })

  it('lets a filtered-empty list clear the search and show records again', async () => {
    vi.mocked(userApi.list).mockImplementation((params) =>
      Promise.resolve(params?.query ? { items: [], total: 0 } : { items: [admin], total: 1 }),
    )
    renderPage()
    expect(await screen.findByText('admin')).toBeTruthy()

    const input = screen.getByPlaceholderText('搜索登录账号')
    fireEvent.change(input, { target: { value: 'ghost' } })
    fireEvent.click(screen.getByRole('button', { name: /搜\s*索/ }))
    expect(await screen.findByText('没有匹配的用户')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '清空筛选' }))
    expect(await screen.findByText('admin')).toBeTruthy()
    expect((input as HTMLInputElement).value).toBe('')
  })

  it('offers retry on a failed read and explains an empty OpenAPI key list', async () => {
    vi.mocked(userApi.keys).mockRejectedValueOnce(new Error('密钥服务不可用')).mockResolvedValueOnce({ items: [], total: 0 })
    renderPage(<OpenApiPage />)

    expect(await screen.findByText('密钥列表加载失败')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /重\s*试/ }))

    expect(await screen.findByText('暂无 API 密钥')).toBeTruthy()
    expect(screen.getByText('创建密钥后，可在此查看访问凭证与最近使用情况。')).toBeTruthy()
  })
})
