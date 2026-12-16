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

test('deleting the last OpenAPI key leaves an explanatory empty state', async ({ page }) => {
  await login(page, '/settings/openapi')
  const row = page.locator('tr').filter({ hasText: 'ak_prod_9f27c1a684f24bd2' }).first()
  await expect(row).toBeVisible()
  await row.getByRole('button', { name: '删除', exact: true }).click()
  const confirm = page.locator('.ant-modal-confirm')
  await expect(confirm).toBeVisible()
  await confirm.getByRole('button', { name: '确认删除', exact: true }).click()

  await expect(page.getByText('暂无 API 密钥', { exact: true })).toBeVisible()
  await expect(page.getByText('创建密钥后，可在此查看访问凭证与最近使用情况。', { exact: true })).toBeVisible()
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
