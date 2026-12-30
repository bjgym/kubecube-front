import { expect, test } from '@playwright/test'

test('cluster rows keep scope, counters and actions visible without horizontal scrolling', async ({ page }) => {
  await page.goto('/login?next=' + encodeURIComponent('/platform/cluster/list'))
  await page.getByPlaceholder('请输入账号').fill('admin')
  await page.getByPlaceholder('请输入密码').fill('Admin@12345')
  await page.getByRole('button', { name: /登\s*录/ }).click()

  const restricted = page.getByRole('row').filter({ hasText: 'vendor-suzhou' })
  const role = restricted.getByText('业务集群（命名空间级）', { exact: true })
  const onboard = restricted.getByText('平台推送', { exact: true })
  const pivot = page.getByRole('row').filter({ hasText: 'pivot-cluster' })
  for (const width of [1440, 1280, 390, 320]) {
    await page.setViewportSize({ width, height: 900 })
    await expect(restricted).toContainText('受限')
    await expect(restricted).toContainText('1/—')
    await expect(role).toBeVisible()
    await expect(onboard).toBeVisible()
    await expect(pivot.getByRole('button', { name: '移除' })).toBeDisabled()
    await expect(pivot.getByRole('button', { name: '编辑' })).toBeInViewport()
    await expect
      .poll(() =>
        restricted.evaluate((row) => {
          const table = row.closest('table')!
          return (
            table.scrollWidth <= table.parentElement!.clientWidth &&
            Array.from(row.querySelectorAll('td')).every((cell) => cell.scrollWidth <= cell.clientWidth)
          )
        }),
      )
      .toBe(true)
    if (width < 400) {
      await expect(pivot).toContainText('节点（正常/总数） 3/3')
      await expect(pivot).toContainText('空间（纳管/总数） 4/12')
      await expect(page.getByRole('row').filter({ hasText: 'production-shanghai' })).toContainText('网络 · cilium')
    } else {
      await expect(page.getByRole('columnheader', { name: /空间/ })).toBeInViewport()
      await expect(role).toBeInViewport()
      const roleBox = await role.boundingBox()
      const onboardBox = await onboard.boundingBox()
      expect(roleBox!.x + roleBox!.width).toBeLessThanOrEqual(onboardBox!.x)
      const edit = await pivot.getByRole('button', { name: '编辑' }).boundingBox()
      const remove = await pivot.getByRole('button', { name: '移除' }).boundingBox()
      expect(edit!.y).toBeCloseTo(remove!.y, 0)
    }
  }
})
