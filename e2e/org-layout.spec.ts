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

test('role permissions and member actions stay readable on narrow screens', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`/login?next=${encodeURIComponent('/platform/role/platform?' + scope)}`)
  await page.getByPlaceholder('请输入账号').fill('admin')
  await page.getByPlaceholder('请输入密码').fill('Admin@12345')
  await page.getByRole('button', { name: /登\s*录/ }).click()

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
