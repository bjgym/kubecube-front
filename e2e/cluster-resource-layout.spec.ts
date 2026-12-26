import { expect, test, type Locator } from '@playwright/test'

async function expectRowFits(row: Locator) {
  await expect
    .poll(() =>
      row.evaluate((element) => {
        const table = element.closest('table')!
        return table.scrollWidth <= table.parentElement!.clientWidth
      }),
    )
    .toBe(true)
}

test('cluster resource rows keep names, actions and storage links together on phones', async ({ page }) => {
  const cluster = '/platform/cluster/production-shanghai/'
  await page.setViewportSize({ width: 320, height: 760 })
  await page.goto('/login?next=' + encodeURIComponent(cluster + 'node'))
  await page.getByPlaceholder('请输入账号').fill('admin')
  await page.getByPlaceholder('请输入密码').fill('Admin@12345')
  await page.getByRole('button', { name: /登\s*录/ }).click()

  const node = page.getByRole('row').filter({ hasText: 'worker-1' })
  await expect(node).toContainText('可调度')
  await expect(node).toContainText('192.168.10.11')
  for (const name of ['worker-1', '禁止调度', '平滑迁移', 'YAML']) {
    await expect(node.getByRole('button', { name, exact: true })).toBeInViewport()
  }
  await expectRowFits(node)
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect(page.getByRole('columnheader', { name: '可调度' })).toBeVisible()

  await page.setViewportSize({ width: 320, height: 760 })
  await page.goto(cluster + 'persistentvolumes')
  const volume = page.getByRole('row').filter({ hasText: 'pvc-4b79f0' })
  await expect(volume.getByRole('button', { name: /postgresql-data/ })).toBeVisible()
  await expectRowFits(volume)
  await volume.getByRole('button', { name: 'local-path' }).click()
  const storage = page.getByRole('row').filter({ hasText: 'rancher.io/local-path' })
  await expect(storage).toContainText('WaitForFirstConsumer')
  await expectRowFits(storage)
})
