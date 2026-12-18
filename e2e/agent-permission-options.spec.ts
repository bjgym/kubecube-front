import { expect, test, type Locator, type Page } from '@playwright/test'

const scope = 'tenant=digital-retail&project=online-business&cluster=production-shanghai&namespace=online-shop'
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

async function expandAdvancedConfiguration(page: Page) {
  // The group's advanced sections are folded behind an explicit toggle; the
  // general view is the overview and the AI working environment card.
  await page.getByRole('button', { name: '展开高级配置' }).click()
}

async function chooseOption(dialog: Locator, page: Page, field: string, label: string, search = label, open = true) {
  if (open) await dialog.locator(`[data-test="${field}"]`).click()
  await dialog.locator(`[data-test="${field}"] input`).first().fill(search)
  const dropdown = page.locator('.ant-select-dropdown:visible')
  await dropdown.locator('.ant-select-item-option-content').filter({ hasText: label }).first().click()
}

test('authorization editor picks namespaces, kinds, metadata and exact objects', async ({ page }) => {
  await login(page, `/control/agent/resource-groups/online-shop/shop-web?${scope}`)
  await expandAdvancedConfiguration(page)

  const groupPanel = page.locator('[data-test="group-extra-permissions"]')
  await groupPanel.getByRole('button', { name: '追加组授权' }).click()
  const dialog = page.getByRole('dialog', { name: '追加资源组授权 · shop-web' })
  const name = `perm-pick-e2e-${Date.now().toString(36)}`
  await dialog.getByPlaceholder('如 perm-shop-readonly').fill(name)

  // The namespace field is a picker over the workspace scope.
  await dialog.locator('[data-test="permission-namespaces"]').click()
  await expect(page.locator('.ant-select-dropdown:visible')).toContainText('online-shop')
  await dialog.locator('.ant-modal-title').click()

  await dialog.getByText('高级范围：对象、类型、标签与排除').click()

  // Two kinds can be selected in one open dropdown; ReplicaSet adds objects
  // whose deployment-revision annotation the editor can then offer.
  await chooseOption(dialog, page, 'permission-kinds', '无状态应用（Deployment · apps/v1）', 'Deployment')
  await chooseOption(dialog, page, 'permission-kinds', 'ReplicaSet（apps/v1）', 'ReplicaSet', false)
  await dialog.locator('.ant-modal-title').click()

  await chooseOption(dialog, page, 'permission-labels', 'app=shop-web')
  await dialog.locator('.ant-modal-title').click()
  await chooseOption(dialog, page, 'permission-annotations', 'deployment.kubernetes.io/revision=2')
  await dialog.locator('.ant-modal-title').click()
  await chooseOption(dialog, page, 'permission-objects', 'shop-web（无状态应用 · online-shop）', 'shop-web')
  await dialog.locator('.ant-modal-title').click()

  await expect(dialog).toContainText('deployment.kubernetes.io/revision=2')
  await expect(dialog).toContainText('shop-web（无状态应用 · online-shop）')
  await dialog.getByRole('button', { name: /创\s*建/ }).click()
  await expect(page.getByText(`额外授权 ${name} 已创建`)).toBeVisible()
  const createdRow = groupPanel.locator('tr').filter({ hasText: name }).first()
  await expect(createdRow).toContainText('apps/v1/Deployment')
  await expect(createdRow).toContainText('apps/v1/ReplicaSet')
  await expect(createdRow).toContainText('app=shop-web')
})
