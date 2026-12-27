import { expect, test } from '@playwright/test'

test('creates a scoped AgentEnv gateway session and reads back only the selected tools', async ({ page }) => {
  const scope = 'tenant=digital-retail&project=online-business&cluster=production-shanghai&namespace=online-shop'
  const tools = ['env_create', 'app_env_get', 'pipeline_run_logs']
  await page.goto('/login?next=' + encodeURIComponent('/control/agent/sessions?' + scope))
  await page.getByPlaceholder('请输入账号').fill('admin')
  await page.getByPlaceholder('请输入密码').fill('Admin@12345')
  await page.getByRole('button', { name: /登\s*录/ }).click()
  await page.locator('[data-test="open-session-wizard"]').click()
  const dialog = page.getByRole('dialog', { name: /新建会话/ })
  const next = dialog.locator('[data-test="wizard-next"]')
  await dialog.locator('[data-test="wizard-name"]').fill('e2e-env-gateway')
  await dialog.locator('[data-test="wizard-level"]').getByText('项目级', { exact: true }).click()
  await next.click()
  await dialog.locator('[data-test="wizard-quick-gateway"]').click()
  await page.route('**/api/v1/agentenv/v1/mcp-gateway/tools?scope_type=user', (route) =>
    route.fulfill({ json: { items: tools, total: tools.length } }),
  )
  await next.click()
  await expect(next).toBeDisabled()
  await dialog.getByRole('button', { name: '仅选全部只读工具' }).click()
  await next.click()
  const preview = dialog.locator('[data-test="session-preview"] [data-test="session-gateway-summary"]')
  await expect(preview).toContainText('app_env_get、pipeline_run_logs')
  await expect(preview).not.toContainText('env_create')
  await dialog.locator('[data-test="wizard-submit"]').click()
  await expect(dialog).toBeHidden()
  const row = page.getByRole('row').filter({ hasText: 'e2e-env-gateway' })
  await expect(row).toContainText('智能体环境网关')
  await expect(row).toContainText('个人 · 2 个工具')
  await row.getByText('查看有效权限').click()
  const details = page.locator('[data-test="session-gateway-summary"]')
  await expect(details).toContainText('app_env_get、pipeline_run_logs')
  await expect(details).not.toContainText('env_create')
})
