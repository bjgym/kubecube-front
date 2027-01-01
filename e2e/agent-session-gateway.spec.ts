import { expect, test } from '@playwright/test'

test('creates a scoped AgentEnv gateway session and reads back only the selected tools', async ({ page }) => {
  const scope = 'tenant=digital-retail&project=online-business&cluster=production-shanghai&namespace=online-shop'
  const tools = ['env_create', 'app_env_get', 'pipeline_run_logs']
  // The legacy gateway preset is available when rebuilding a PAT. An empty
  // legacy allowlist permitted everything, so the new session must opt in.
  const pat = {
    id: 'legacy-gateway',
    name: 'project-gateway',
    owner_user: 'admin',
    scope_type: 'user',
    tenant: 'digital-retail',
    project: 'online-business',
    status: 'active',
    allowed_tools: [],
  }
  const legacyWrites: string[] = []
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/api/v1/agentenv/v1/mcp-gateway/tokens') && request.method() !== 'GET') {
      legacyWrites.push(request.method())
    }
  })
  await page.route('**/api/v1/agentenv/**', (route) => route.fulfill({ json: { items: [], total: 0 } }))
  await page.route('**/api/v1/agentenv/v1/mcp-gateway/tokens', (route) => route.fulfill({ json: { items: [pat], total: 1 } }))
  await page.goto('/login?next=' + encodeURIComponent('/control/agentenv/credentials?' + scope))
  await page.getByPlaceholder('请输入账号').fill('admin')
  await page.getByPlaceholder('请输入密码').fill('Admin@12345')
  await page.getByRole('button', { name: /登\s*录/ }).click()
  await page.locator('[data-test="migrate-gateway-token-legacy-gateway"]').click()
  const dialog = page.getByRole('dialog', { name: /新建会话/ })
  const next = dialog.locator('[data-test="wizard-next"]')
  await dialog.locator('[data-test="wizard-name"]').fill('e2e-env-gateway')
  await expect(dialog.locator('[data-test="wizard-level"]')).toContainText('项目级')
  await expect(dialog.locator('[data-test="wizard-project"]')).toContainText(pat.project)
  await expect(dialog.locator('[data-test="wizard-project"] input')).toBeDisabled()
  await next.click()
  await expect(dialog.locator('[data-test="wizard-quick-gateway"]')).toHaveAttribute('aria-pressed', 'true')
  await page.route('**/api/v1/agentenv/v1/mcp-gateway/tools?scope_type=user', (route) =>
    route.fulfill({ json: { items: tools, total: tools.length } }),
  )
  await next.click()
  await expect(next).toBeDisabled()
  await expect(dialog.locator('[data-test="wizard-step-problem"]')).toContainText('请至少选择一个网关工具')
  await dialog.getByRole('button', { name: '仅选全部只读工具' }).click()
  await next.click()
  const preview = dialog.locator('[data-test="session-preview"] [data-test="session-gateway-summary"]')
  await expect(preview).toContainText('app_env_get、pipeline_run_logs')
  await expect(preview).not.toContainText('env_create')
  await dialog.locator('[data-test="wizard-submit"]').click()
  await expect(dialog).toBeHidden()
  await expect(page.getByRole('row').filter({ hasText: pat.name })).toContainText('有效')
  const sidebar = page.locator('.shell-sidebar')
  await sidebar.getByRole('button', { name: '智能体申请中心', exact: true }).click()
  await sidebar.getByRole('button', { name: '会话管理', exact: true }).click()
  const row = page.getByRole('row').filter({ hasText: 'e2e-env-gateway' })
  await expect(row).toContainText('项目级 · online-business')
  await expect(row).toContainText('智能体环境网关')
  await expect(row).toContainText('个人 · 2 个工具')
  await row.locator('[data-test^="session-more-"]').click()
  await page.getByRole('menuitem', { name: '查看有效权限' }).click()
  const details = page.locator('[data-test="session-gateway-summary"]')
  await expect(details).toContainText('app_env_get、pipeline_run_logs')
  await expect(details).not.toContainText('env_create')
  expect(legacyWrites).toEqual([])
})
