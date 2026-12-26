import { expect, test } from '@playwright/test'

const scope = 'tenant=digital-retail&project=online-business&cluster=production-shanghai&namespace=online-shop'

test('narrow resource pages keep namespace actions and container details readable', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`/login?next=${encodeURIComponent('/platform/nsquota?' + scope)}`)
  await page.getByPlaceholder('请输入账号').fill('admin')
  await page.getByPlaceholder('请输入密码').fill('Admin@12345')
  await page.getByRole('button', { name: /登\s*录/ }).click()
  const managed = page.getByRole('row').filter({ hasText: 'online-shop' }).first()
  await expect(managed).toContainText('已纳管')
  await expect(managed).toContainText('CPU')
  const more = managed.getByRole('button', { name: 'online-shop 更多操作' })
  await expect(more).toBeInViewport()
  await more.click()
  await expect(page.getByRole('menuitem', { name: '元信息', exact: true })).toBeEnabled()
  await page.keyboard.press('Escape')
  for (const width of [1280, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 })
    await expect(managed.getByRole('button', { name: '元信息', exact: true })).toBeVisible()
    await expect(managed).toContainText('CPU')
    await expect(managed).toContainText('online-business')
    await expect(managed.getByRole('button', { name: '生产集群 · 上海', exact: true })).toBeVisible()
    await expect
      .poll(() =>
        managed.evaluate((row) => {
          const table = row.closest('table')!
          return table.scrollWidth <= table.parentElement!.clientWidth + 1
        }),
      )
      .toBe(true)
  }

  await page.setViewportSize({ width: 320, height: 720 })
  await page.goto(`/control/pods/shop-web-00-x7d9f/info?${scope}`)
  const container = page.getByRole('row').filter({ has: page.getByRole('button', { name: 'app', exact: true }) })
  await expect(container).toContainText('CPU 请求 / 限制')
  await expect(container).toContainText('内存请求 / 限制')
  await expect(container).toContainText('重启')
  await expect
    .poll(() => container.evaluate((row) => row.closest('table')!.scrollWidth <= row.closest('table')!.parentElement!.clientWidth))
    .toBe(true)
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect(page.getByRole('columnheader', { name: '重启次数' })).toBeVisible()
  await container.getByRole('button', { name: 'app', exact: true }).click()
  await expect(page.getByRole('button', { name: '打开终端', exact: true })).toBeVisible()

  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`/control/pods/list?${scope.replace('online-shop', 'unavailable-workspace')}`)
  const confirm = page.getByRole('button', { name: '确认当前范围' })
  const explanation = page.getByText('核对目标后再继续。可通过顶栏选择其他范围。')
  await expect(confirm).toBeVisible()
  await expect
    .poll(async () => (await confirm.boundingBox())!.y >= (await explanation.evaluate((el) => el.getBoundingClientRect().bottom)))
    .toBe(true)
})
