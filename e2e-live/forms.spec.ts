import { expect, test, type Page } from '@playwright/test'
import { controlCluster, password, scope, userName } from './env'

test.skip(!password, 'Set KUBECUBE_LIVE_PASSWORD to run the live KubeCube suite')

async function login(page: Page) {
  await page.goto('/login')
  await page.getByPlaceholder('请输入账号').fill(userName)
  await page.getByPlaceholder('请输入密码').fill(password)
  await page.getByRole('button', { name: /登\s*录/ }).click()
  await expect(page).not.toHaveURL(/\/login(?:\?|$)/, { timeout: 45_000 })
  await page.waitForTimeout(1500)
}

test('live structured create forms render against the real backend', async ({ page }) => {
  test.setTimeout(180_000)
  await login(page)
  const forms = [
    { path: 'deployments/create', heading: '部署应用' },
    { path: 'ingresses/create', heading: '创建Ingress' },
    { path: 'secrets/create', heading: '创建Secret' },
    { path: 'persistentvolumeclaims/create', heading: '创建存储声明' },
  ]
  for (const form of forms) {
    await page.goto(`/control/${form.path}?${scope}`)
    await expect(page.locator('main').getByRole('heading', { name: form.heading, exact: true })).toBeVisible({ timeout: 90_000 })
    await expect(page.getByRole('textbox').first()).toBeVisible()
  }
  // A NetworkPolicy is written in the netmgmt console's policy editor, reached
  // from the cluster's 网络管理 tab: the standalone shell page inherits the
  // selected space and is read-only there, while the cluster tab is cluster
  // scope and can open the editor.
  await page.goto(`/platform/cluster/${controlCluster}/netmgmt`)
  await expect(page.getByTestId('netmgmt-console')).toBeVisible({ timeout: 90_000 })
  await page.locator('.ant-segmented-item', { hasText: '网络策略列表' }).click()
  await page.getByTestId('policies-view').getByRole('combobox', { name: '命名空间' }).click()
  await page
    .locator('.ant-select-dropdown:visible .ant-select-item-option-content')
    .filter({ hasNotText: '全部命名空间' })
    .first()
    .click({ timeout: 90_000 })
  await expect(page.getByRole('button', { name: '新建策略', exact: true })).toBeEnabled({ timeout: 90_000 })
  await page.getByRole('button', { name: '新建策略', exact: true }).click()
  await expect(page.getByTestId('editor-view')).toBeVisible({ timeout: 90_000 })
  await expect(page.getByText('创建网络策略', { exact: true }).first()).toBeVisible({ timeout: 90_000 })
  await expect(page.getByTestId('policy-form')).toBeVisible({ timeout: 90_000 })
})
