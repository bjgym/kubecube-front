import { expect, test } from '@playwright/test'

test('environment drawer keeps long API names, policy counts and denied reads inside the panel', async ({ page }) => {
  const resource = 'baselineadminnetworkpolicies.policy.networking.k8s.io'
  const detail = '读取失败 · ' + 'unavailable-'.repeat(9)
  const policy = 'global-policy-' + 'a'.repeat(48)
  const apiStates = [{ resource, state: 'unreadable', detail }]
  await page.route('**/api/v1/netmgmt/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/capabilities')) return route.fulfill({ json: { apiStates } })
    if (path.endsWith('/graph')) return route.fulfill({ json: { nodes: [], edges: [], coverage: { apiStates } } })
    if (path.endsWith('/calico/globalnetworkpolicies'))
      return route.fulfill({ json: { resourceState: 'present', items: [{ name: policy, ruleCount: 12 }] } })
    if (path.endsWith('/calico/clusternetworkpolicies')) return route.fulfill({ status: 403, json: { reason: 'FORBIDDEN' } })
    return route.fulfill({ json: { items: [], total: 0 } })
  })
  await page.goto('/login?next=' + encodeURIComponent('/platform/cluster/production-shanghai/netmgmt'))
  await page.getByPlaceholder('请输入账号').fill('admin')
  await page.getByPlaceholder('请输入密码').fill('Admin@12345')
  await page.getByRole('button', { name: /登\s*录/ }).click()
  await page.getByRole('button', { name: '环境与覆盖' }).first().click()
  const view = page.getByTestId('calico-view')
  const row = view.getByRole('row').filter({ hasText: resource })
  await expect(row).toContainText('不可读')
  await expect(row).toContainText(detail)
  await expect(view.getByRole('row').filter({ hasText: policy })).toContainText('12')
  await expect(view.getByText('没有权限', { exact: true })).toBeVisible()
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 844 })
    await expect(row.getByRole('cell')).toHaveCount(width < 768 ? 1 : 3)
    await expect
      .poll(() =>
        view.evaluate((el) => {
          const drawer = el.closest('.ant-drawer-body')!
          return Math.max(...[drawer, ...el.querySelectorAll('.ant-table-content, td')].map((item) => item.scrollWidth - item.clientWidth))
        }),
      )
      .toBeLessThanOrEqual(1)
  }
})
