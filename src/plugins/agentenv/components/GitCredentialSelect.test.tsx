import { Form, Input } from 'antd'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { CredentialTestResult, IntegrationCredential } from '../domain/types'
import { GitCredentialSelect } from './GitCredentialSelect'

afterEach(cleanup)

function credential(
  overrides: Partial<IntegrationCredential> & Pick<IntegrationCredential, 'id' | 'name' | 'type'>,
): IntegrationCredential {
  return {
    scope: 'tenant',
    tenant: 'tenant-a',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  }
}

const credentials: IntegrationCredential[] = [
  credential({ id: 1, name: 'https-other', type: 'git_https', metadata: { host: 'other.example' } }),
  credential({ id: 2, name: 'https-match', type: 'git_https', metadata: { host: 'git.example' } }),
  credential({ id: 3, name: 'ssh-match', type: 'git_ssh', metadata: { host: 'git.example' } }),
  credential({
    id: 4,
    name: 'https-other-tenant',
    type: 'git_https',
    scope: 'tenant',
    tenant: 'tenant-b',
    metadata: { host: 'git.example' },
  }),
  credential({ id: 5, name: 'https-platform', type: 'git_https', scope: 'platform', metadata: {} }),
]

function Harness({
  initialRepoUrl = '',
  initialCredentialId,
  onTest = vi.fn(),
  legacySecret,
}: {
  initialRepoUrl?: string
  initialCredentialId?: number
  onTest?: (id: number, repoUrl: string) => Promise<CredentialTestResult>
  legacySecret?: string
}) {
  const [form] = Form.useForm()
  const selectedId = Form.useWatch('auth_credential_id', form)
  return (
    <Form form={form} layout="vertical" initialValues={{ repo_url: initialRepoUrl, auth_credential_id: initialCredentialId }}>
      <Form.Item name="repo_url" label="Repo URL">
        <Input />
      </Form.Item>
      <Form.Item noStyle shouldUpdate>
        {() => <div data-testid="selected-credential-id">{selectedId === undefined ? '' : String(selectedId)}</div>}
      </Form.Item>
      <GitCredentialSelect
        form={form}
        credentialName={['auth_credential_id']}
        repoUrlName={['repo_url']}
        credentials={credentials}
        tenant="tenant-a"
        onRefresh={vi.fn()}
        onTest={onTest}
        legacySecret={legacySecret}
      />
    </Form>
  )
}

it('auto-filters credentials by repository protocol and orders host matches first', async () => {
  render(<Harness initialRepoUrl="https://git.example/team/app.git" />)
  expect(screen.queryByLabelText('Git 凭据 Secret')).toBeNull()
  expect(screen.queryByPlaceholderText('可选 Secret 名称')).toBeNull()
  const select = await screen.findByLabelText('Git HTTPS 凭据（可选）')
  fireEvent.mouseDown(select)
  await screen.findByText('https-match · git.example（匹配）')
  const options = Array.from(document.querySelectorAll('.ant-select-item-option')).map((node) => node.textContent)
  expect(options).toEqual(['https-match · git.example（匹配）', 'https-other · other.example', 'https-platform'])
  expect(options.join(' ')).not.toContain('ssh-match')
  expect(options.join(' ')).not.toContain('https-other-tenant')
})

it('disables the select with protocol guidance until a repository URL is provided', async () => {
  render(<Harness />)
  expect(await screen.findByText('Git 凭据（可选）')).toBeTruthy()
  expect(screen.getByText('请先填写仓库地址以自动匹配协议（公开仓库可留空）')).toBeTruthy()
  expect((screen.getByLabelText('Git 凭据（可选）') as HTMLInputElement).disabled).toBe(true)
})

it('clears an incompatible credential when the repository protocol changes and shows the SSH hint', async () => {
  render(<Harness initialRepoUrl="https://git.example/team/app.git" initialCredentialId={2} />)
  expect(screen.getByTestId('selected-credential-id').textContent).toBe('2')
  fireEvent.change(screen.getByLabelText('Repo URL'), { target: { value: 'git@git.example:team/app.git' } })
  await waitFor(() => expect(screen.getByTestId('selected-credential-id').textContent).toBe(''))
  expect(await screen.findByText('仓库协议已变更，已清空不匹配的凭据')).toBeTruthy()
  expect(await screen.findByText('Git SSH 凭据（可选）')).toBeTruthy()
  expect(screen.getByText('SSH 拉取需在凭据中心配置私钥；未填 known_hosts 将默认使用 accept-new。')).toBeTruthy()
})

it('shows the legacy secret note only while no integration credential is selected', async () => {
  render(<Harness initialRepoUrl="https://git.example/team/app.git" legacySecret="git-auth" />)
  expect(await screen.findByText('旧版模板曾引用 K8s Secret「git-auth」，保存后建议改用集成凭据。')).toBeTruthy()
  expect(screen.queryByLabelText('Git 凭据 Secret')).toBeNull()
})

it('calls testIntegrationCredential and renders sanitized success, warning and error alerts', async () => {
  const onTest = vi
    .fn<(id: number, repoUrl: string) => Promise<CredentialTestResult>>()
    .mockResolvedValueOnce({
      ok: true,
      credential_id: 2,
      credential_type: 'git_https',
      repo_url: 'https://git.example/team/app.git',
      status: 'ok',
      message: 'ls-remote succeeded',
      duration_ms: 42,
    })
    .mockResolvedValueOnce({
      ok: true,
      credential_id: 2,
      credential_type: 'git_https',
      repo_url: 'https://git.example/team/app.git',
      status: 'warning',
      message: 'ls-remote succeeded with warning',
      warning: 'repository is private',
      duration_ms: 51,
    })
    .mockResolvedValueOnce({
      ok: false,
      credential_id: 2,
      credential_type: 'git_https',
      repo_url: 'https://git.example/team/app.git',
      status: 'failed',
      code: 'AUTH_FAILED',
      message: 'fatal: unable to access https://user:supersecret@git.example/team/app.git',
      duration_ms: 88,
    })
  render(<Harness initialRepoUrl="https://git.example/team/app.git" initialCredentialId={2} onTest={onTest} />)
  const button = screen.getByRole('button', { name: '测试连接' })
  expect((button as HTMLButtonElement).disabled).toBe(false)

  fireEvent.click(button)
  await waitFor(() => expect(onTest).toHaveBeenCalledWith(2, 'https://git.example/team/app.git'))
  const success = (await screen.findByText('ls-remote succeeded')).closest('.ant-alert')
  expect(success?.className).toContain('ant-alert-success')
  expect(success?.textContent).toContain('耗时：42 ms')

  fireEvent.click(button)
  const warning = (await screen.findByText('ls-remote succeeded with warning')).closest('.ant-alert')
  expect(warning?.className).toContain('ant-alert-warning')
  expect(warning?.textContent).toContain('repository is private')

  fireEvent.click(button)
  const error = (await screen.findByText(/fatal: unable to access/)).closest('.ant-alert')
  expect(error?.className).toContain('ant-alert-error')
  expect(error?.textContent).toContain('https://***@git.example/team/app.git')
  expect(error?.textContent).not.toContain('supersecret')
  expect(error?.textContent).toContain('AUTH_FAILED')
  expect(error?.textContent).toContain('耗时：88 ms')
})

it('disables the test button until both repository URL and credential are present', async () => {
  render(<Harness initialRepoUrl="" initialCredentialId={2} />)
  expect((screen.getByRole('button', { name: '测试连接' }) as HTMLButtonElement).disabled).toBe(true)
})
