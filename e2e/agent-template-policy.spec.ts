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

async function chooseTag(page: Page, dialog: Locator, field: string, value: string) {
  const select = dialog.locator(`[data-test="${field}"]`)
  await select.click()
  await select.locator('input').first().fill(value)
  await page.keyboard.press('Enter')
  await expect(select).toContainText(value)
  await expect(select.getByRole('combobox')).toHaveAttribute('aria-expanded', 'false')
}

test('a resource group carries and edits a template policy', async ({ page }) => {
  const groupName = `tpl-policy-e2e-${Date.now().toString(36)}`
  const displayName = '模板策略测试组'
  await login(page, `/control/agent/resource-groups?${scope}`)
  await page.locator('[data-test="create-resource-group"]').click()
  const dialog = page.getByRole('dialog', { name: '新建资源组' })
  await expect(dialog).toBeVisible()
  await dialog.getByPlaceholder('如 shop-web').fill(groupName)
  await dialog.getByPlaceholder('如 在线商城').fill(displayName)
  const templateFields = dialog.locator('[data-test="group-template-policy-fields"]')
  await expect(templateFields).toBeHidden()
  await dialog.getByText('更多选项', { exact: true }).click()
  await dialog.getByText('模板策略（可选）', { exact: true }).click()
  await expect(templateFields).toContainText('模板定义在“智能体环境”中维护')
  await chooseTag(page, dialog, 'template-policy-allowed-environment', 'builtin-agent-runtime')
  await chooseTag(page, dialog, 'template-policy-denied-middleware', 'redis')
  await dialog.getByRole('button', { name: '创建并选择资源' }).click()
  await expect(page.getByText(`资源组 ${groupName} 已创建`)).toBeVisible()

  await expect(page).toHaveURL(new RegExp(`/control/agent/resource-groups/online-shop/${groupName}`))
  const picker = page.getByRole('dialog', { name: '添加资源' })
  await expect(picker).toContainText(displayName)
  await picker.getByRole('button', { name: /取\s*消/ }).click()
  await expect(picker).toBeHidden()
  await expect(page.locator(`[data-test="group-${groupName}"]`)).toHaveAttribute('aria-current', 'true')
  await expect(page.getByRole('heading', { name: displayName, exact: true })).toBeVisible()
  await page.locator('[data-test="group-info"]').click()
  const info = page.getByRole('dialog').filter({ has: page.getByRole('rowheader', { name: '模板策略', exact: true }) })
  await expect(info).toBeVisible()
  await expect(info).toContainText('环境模板：允许 builtin-agent-runtime；中间件模板：禁止 redis')
  await page.keyboard.press('Escape')
  await expect(info).toBeHidden()

  await page.locator('[data-test="open-group-rules"]').click()
  await page.locator('[data-test="rule-templates"]').click()
  const panel = page.locator('[data-test="group-template-policy"]')
  await expect(panel).toBeVisible()
  await expect(panel).toContainText('builtin-agent-runtime')
  await expect(panel).toContainText('redis')
  await panel.locator('[data-test="edit-group-template-policy"]').click()
  const editDialog = page.getByRole('dialog', { name: `编辑模板策略 · ${displayName}` })
  await expect(editDialog).toBeVisible()
  await expect(editDialog.locator('[data-test="template-policy-allowed-environment"]')).toContainText('builtin-agent-runtime')
  await expect(editDialog.locator('[data-test="template-policy-denied-middleware"]')).toContainText('redis')

  // Two lists that name the same template cannot be saved together.
  await chooseTag(page, editDialog, 'template-policy-denied-environment', 'builtin-agent-runtime')
  await editDialog.getByRole('button', { name: /保\s*存/ }).click()
  await expect(editDialog.getByText('模板策略未保存')).toBeVisible()
  await expect(editDialog.getByText('环境模板「builtin-agent-runtime」同时出现在允许和禁止列表中', { exact: false })).toBeVisible()
  await editDialog.getByRole('button', { name: /取\s*消/ }).click()
  await expect(editDialog).toHaveCount(0)

  await panel.locator('[data-test="edit-group-template-policy"]').click()
  const retryDialog = page.getByRole('dialog', { name: `编辑模板策略 · ${displayName}` })
  await chooseTag(page, retryDialog, 'template-policy-allowed-middleware', 'mysql')
  await retryDialog.getByRole('button', { name: /保\s*存/ }).click()
  await expect(page.getByText('模板策略已保存')).toBeVisible()
  await expect(retryDialog).toHaveCount(0)
  await expect(panel).toContainText('mysql')
  await expect(panel).toContainText('redis')
})
