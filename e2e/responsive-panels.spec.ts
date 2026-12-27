import { expect, test, type Page } from '@playwright/test'

const scope = 'tenant=digital-retail&project=online-business&cluster=production-shanghai&namespace=online-shop'

async function openPanel(page: Page, path: string) {
  const target = `/control/${path}?${scope}`
  await page.goto(`/login?next=${encodeURIComponent(target)}`)
  await page.getByPlaceholder('请输入账号').fill('admin')
  await page.getByPlaceholder('请输入密码').fill('Admin@12345')
  await page.getByRole('button', { name: /登\s*录/ }).click()
  await expect(page).not.toHaveURL(/\/login/)
}

async function expectNoPageOverflow(page: Page) {
  await expect.poll(() => page.locator('main.shell-main').evaluate((main) => main.scrollWidth - main.clientWidth)).toBe(0)
}

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

test('dashboard keeps the CPU value and unit together and all time ranges reachable', async ({ page }) => {
  await openPanel(page, 'dashboard')
  const stat = page.locator('main .ant-statistic-content').first()
  await expect(stat).toContainText(/\d+\.\d+\s*Core/)
  await expect(stat).toBeInViewport({ ratio: 1 })
  await page.getByRole('combobox', { name: '时间范围' }).tap()
  await page.getByText('7 天', { exact: true }).tap()
  await expect(page.locator('main')).toContainText('7 天')
  await expectNoPageOverflow(page)
})

test('log time selection fits the desktop form and a phone shows message and expandable context', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openPanel(page, 'lens/normal')
  await expect.poll(() => page.locator('main .ant-picker-range').evaluate((picker) => picker.clientWidth)).toBeGreaterThan(360)
  await page.setViewportSize({ width: 320, height: 740 })
  await page.getByLabel('开始时间').fill('2026-04-01T09:00')
  await page.getByLabel('结束时间').fill('2026-04-01T10:00')
  await page.getByRole('button', { name: '检索', exact: true }).tap()
  const first = page.locator('main tr.ant-table-row').first()
  await expect(first).toContainText('upstream request timeout')
  await expect(first).toContainText('ERROR')
  await expect
    .poll(() => first.evaluate((row) => row.closest('.ant-table-content')!.scrollWidth - row.closest('.ant-table-content')!.clientWidth))
    .toBe(0)
  await first.getByRole('button').tap()
  await expect(page.locator('main .ant-table-expanded-row')).toContainText('order-service-0 / app')
  await expectNoPageOverflow(page)
})

test('network management keeps view selection and failure feedback within the page', async ({ page }) => {
  await page.route('**/api/v1/netmgmt/**', (route) => route.fulfill({ status: 503, json: { message: '暂不可用' } }))
  await openPanel(page, 'netmgmt')
  await page.getByRole('tab', { name: '网络分析' }).tap()
  await expect(page.getByTestId('graph-view').getByRole('button', { name: /重\s*试/ })).toBeVisible()
  await expectNoPageOverflow(page)
  await page.setViewportSize({ width: 768, height: 960 })
  await page.getByRole('tab', { name: '策略清单' }).tap()
  await expect(page.getByTestId('policies-view')).toBeVisible()
  await expectNoPageOverflow(page)
})

test('a phone keeps the group selector, resource tree and group rules reachable', async ({ page }) => {
  await openPanel(page, 'agent/resource-groups')
  const selector = page.getByRole('combobox', { name: '切换资源组' })
  await expect(selector).toBeInViewport()
  await expect(page.locator('[data-test="group-status"]')).toHaveText('就绪')
  await expect(page.locator('[data-test="open-group-rules"]')).toBeInViewport()
  const members = page.locator('[data-test="member-list"]')
  await expect(members).toContainText('直接加入 1')
  await expect(members).toContainText('自动纳入 8')
  await expect(members.getByRole('button', { name: '添加资源', exact: true })).toBeInViewport()
  await expect(members.locator('[data-test="member-search"]')).toBeInViewport()
  await expectNoPageOverflow(page)
  await members.getByText('在线商城生产环境', { exact: true }).tap()
  await expect(members.getByRole('button', { name: /收起 AgentEnvironment/ })).toHaveAttribute('aria-expanded', 'true')
  await expect(members.locator('tr[data-row-key="Deployment/shop-web"]')).toContainText('自动纳入')
  const table = members.locator('.ant-table-content')
  await expect.poll(() => table.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0)
  await expect(members.getByRole('button', { name: '移出', exact: true })).toBeInViewport()
  await expectNoPageOverflow(page)
  await page.locator('[data-test="open-group-rules"]').tap()
  await expect(page.locator('[data-test="group-access-policy"]')).toBeVisible()
  await expectNoPageOverflow(page)
  await page.locator('[data-test="back-to-resources"]').tap()
  await expect(members.getByText('在线商城生产环境', { exact: true })).toBeVisible()
  await expectNoPageOverflow(page)
})
