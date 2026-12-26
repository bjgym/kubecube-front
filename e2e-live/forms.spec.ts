import { expect, test, type Page } from '@playwright/test'
import { controlCluster, password, scope, userName, workspace } from './env'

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
  await page.goto(`/platform/cluster/${encodeURIComponent(controlCluster)}/netmgmt?policyNamespace=${encodeURIComponent(workspace)}`)
  const panel = page.getByTestId('netmgmt-console')
  await expect(panel.getByRole('tab', { name: '策略清单' })).toHaveAttribute('aria-selected', 'true', { timeout: 90_000 })
  await expect(panel.getByRole('combobox', { name: '命名空间' })).toBeVisible()
  await expect(panel.locator('header .ant-select-content')).toHaveText(workspace)
  await panel.getByRole('button', { name: '新建策略', exact: true }).click()
  const editor = panel.getByTestId('editor-view')
  await expect(editor.getByText('创建网络策略', { exact: true })).toBeVisible({ timeout: 90_000 })
  await expect(editor.getByTestId('policy-form')).toBeVisible()
})
