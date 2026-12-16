import { expect, test, type Page } from '@playwright/test'

const scope = 'tenant=digital-retail&project=online-business&cluster=production-shanghai&namespace=online-shop'

async function login(page: Page, next: string) {
  await page.goto(`/login?next=${encodeURIComponent(next)}`)
  await page.getByPlaceholder('请输入账号').fill('admin')
  await page.getByPlaceholder('请输入密码').fill('Admin@12345')
  await page.getByRole('button', { name: /登\s*录/ }).click()
  await expect(page).not.toHaveURL(/\/login/, { timeout: 20_000 })
}

test('workspace filters distinguish no matches and let the operator clear them', async ({ page }) => {
  await login(page, `/namespace?${scope}`)
  const search = page.getByPlaceholder('搜索空间、集群或集群别名')
  await expect(page.getByText('online-shop', { exact: true }).first()).toBeVisible()

  await search.fill('no-such-workspace')
  await expect(page.getByText('没有匹配的空间', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '清空筛选', exact: true }).click()

  await expect(search).toHaveValue('')
  await expect(page.getByText('online-shop', { exact: true }).first()).toBeVisible()
})

test('an alert-rule filter offers clearing when nothing matches', async ({ page }) => {
  await login(page, `/control/PrometheusRule/list?${scope}`)
  const search = page.getByPlaceholder('搜索规则名称')
  await expect(page.getByText('shop-service-alerts', { exact: true }).first()).toBeVisible()

  await search.fill('no-such-rule')
  await expect(page.getByText('没有匹配的告警规则', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '清空筛选', exact: true }).click()

  await expect(search).toHaveValue('')
  await expect(page.getByText('shop-service-alerts', { exact: true }).first()).toBeVisible()
})
