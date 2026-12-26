import { expect, test, type Locator } from '@playwright/test'

const scope = 'tenant=digital-retail&project=online-business&cluster=production-shanghai&namespace=online-shop'

async function expectTableToFit(row: Locator) {
  await expect
    .poll(() =>
      row.evaluate((element) => {
        const table = element.closest('table')!
        return table.scrollWidth <= table.parentElement!.clientWidth
      }),
    )
    .toBe(true)
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`/login?next=${encodeURIComponent('/platform/role/platform?' + scope)}`)
  await page.getByPlaceholder('请输入账号').fill('admin')
  await page.getByPlaceholder('请输入密码').fill('Admin@12345')
  await page.getByRole('button', { name: /登\s*录/ }).click()
})

test('organization navigation follows role and project tabs', async ({ page }) => {
  const sidebar = page.locator('.shell-sidebar-nav')
  const group = sidebar.getByRole('button', { name: '组织管理' })
  const selected = sidebar.locator('[aria-current="page"]')
  await expect(selected).toHaveText('角色管理')
  for (const tab of ['租户角色', '项目角色']) {
    await page.getByText(tab, { exact: true }).click()
    await expect(page.getByRole('radio', { name: tab })).toBeChecked()
    await expect(group).toHaveAttribute('aria-expanded', 'true')
    await expect(selected).toHaveText('角色管理')
  }
  await sidebar.getByRole('button', { name: '租户与项目' }).click()
  await page.getByRole('tab', { name: '项目管理' }).click()
  await expect(page.getByRole('tab', { name: '项目管理', selected: true })).toBeVisible()
  await expect(group).toHaveAttribute('aria-expanded', 'true')
  await expect(selected).toHaveText('租户与项目')
  await sidebar.getByRole('button', { name: '成员管理' }).click()
  await expect(selected).toHaveText('成员管理')
})

test('role permissions and member actions stay readable on narrow screens', async ({ page }) => {
  const permission = page.getByRole('row').filter({ hasText: 'dashboard.read' })
  await expect(permission.getByRole('checkbox', { name: 'dashboard.read 写入' })).toBeInViewport()
  await expectTableToFit(permission)
  await page.setViewportSize({ width: 320, height: 720 })
  await expect(permission).toContainText('读取')
  await expect(permission).toContainText('写入')
  await expect(permission.getByRole('checkbox', { name: 'dashboard.read 读取' })).toBeChecked()
  await expectTableToFit(permission)
  for (const label of ['平台角色', '租户角色', '项目角色']) {
    await expect.poll(() => page.getByText(label, { exact: true }).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  }

  await page.goto(`/platform/member?${scope}`)
  const member = page.getByRole('row').filter({ hasText: 'zhang.wei' })
  await expect(member).toContainText('tenant-admin')
  await expect(member).toContainText('所属租户 · digital-retail')
  await expect(member.getByRole('button', { name: '修改角色' })).toBeInViewport()
  await expectTableToFit(member)
})
