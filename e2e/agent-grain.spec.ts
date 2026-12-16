import { expect, test, type Page } from '@playwright/test'

const pageErrors = new WeakMap<Page, string[]>()

test.beforeEach(async ({ page }) => {
  const errors: string[] = []
  pageErrors.set(page, errors)
  page.on('pageerror', (error) => errors.push(error.message))
  await page.addInitScript(() => {
    if (location.protocol.startsWith('http')) localStorage.setItem('kubecube-cordis.locale', 'zh-Hans')
  })
})

test.afterEach(async ({ page }) => {
  expect(pageErrors.get(page), 'the console must not throw an uncaught rendering or routing error').toEqual([])
})

async function login(page: Page, next = '/namespace') {
  await page.goto(`/login?next=${encodeURIComponent(next)}`)
  await page.getByPlaceholder('请输入账号').fill('admin')
  await page.getByPlaceholder('请输入密码').fill('Admin@12345')
  await page.getByRole('button', { name: /登\s*录/ }).click()
  await expect(page).not.toHaveURL(/\/login/, { timeout: 20_000 })
}

// A namespace-grain workspace reaches the console's global scope now, but the
// agent centre cannot store or run its objects for it: the member has no agent
// machinery and the console cannot impersonate a user through that credential.
// The centre must name that limit instead of offering a create form whose only
// answer is the API's bare 403.
test('a namespace-grain workspace names the agent centre limit instead of offering a create form', async ({ page }) => {
  await login(page, '/control/agent?cluster=vendor-suzhou&namespace=vendor-prod')

  const notice = page.locator('[data-test="agent-restricted-workspace"]')
  await expect(notice).toBeVisible()
  await expect(notice.getByText('智能体申请中心不支持受限工作空间')).toBeVisible()
  await expect(page.locator('[data-test="create-resource-group"]')).toHaveCount(0)
  await expect(page.locator('.scope-select').filter({ hasText: '集群' })).toContainText('供应商环境 · 苏州')
  await expect(page.locator('.scope-select').filter({ hasText: '空间' })).toContainText('vendor-prod')
})
