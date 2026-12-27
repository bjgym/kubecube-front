import { expect, test } from '@playwright/test'

test('environment drawer keeps long API names, policy counts and denied reads inside the panel', async ({ page }) => {
  const resource = 'baselineadminnetworkpolicies.policy.networking.k8s.io'
  const detail = '读取失败 · ' + 'unavailable-'.repeat(9)
  const policy = 'global-policy-' + 'a'.repeat(48)
  const apiStates = [{ resource, state: 'unreadable', detail }]
  const warning = 'UnsupportedNetworkPolicyWithMultipleEndpointSelectors'
  const engineWarnings = [{ code: warning, severity: 'blocking' }]
  const checks = [
    { group: 'networking.k8s.io', resource: 'networkpolicies', verb: 'list', state: 'allowed' },
    { group: 'networking.k8s.io', resource: 'networkpolicies', verb: 'update', state: 'denied', detail },
    { group: 'cilium.io', resource: 'ciliumclusterwidenetworkpolicies', verb: 'list', state: 'unknown' },
  ]
  await page.route('**/api/v1/netmgmt/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/capabilities')) return route.fulfill({ json: { apiStates, checks } })
    if (path.endsWith('/graph')) return route.fulfill({ json: { nodes: [], edges: [], coverage: { apiStates, engineWarnings } } })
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
  await view.getByRole('button', { name: '覆盖详情' }).click()
  const dialog = page.getByRole('dialog', { name: '分析范围与数据来源' })
  const alert = dialog.getByRole('row').filter({ hasText: warning })
  const update = dialog.getByRole('row').filter({ hasText: 'update' })
  await expect(alert).toContainText('blocking')
  await expect(update).toContainText('networkpolicies')
  await expect(update).toContainText('denied')
  await expect(update).toContainText(detail)
  await expect(dialog.getByRole('row').filter({ hasText: 'ciliumclusterwidenetworkpolicies' })).toContainText('unknown')
  await expect(dialog.getByText('allowed', { exact: true })).toBeVisible()
  for (const width of [320, 390, 767, 768, 1440, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await expect
      .poll(() =>
        dialog
          .locator('.ant-modal-body')
          .evaluate((body) =>
            [body, ...body.querySelectorAll('.ant-table-content, th, td')]
              .filter((item) => item.scrollWidth > item.clientWidth + 1)
              .map((item) => [item.className, item.clientWidth, item.scrollWidth]),
          ),
      )
      .toEqual([])
    await expect(alert.getByRole('cell')).toHaveCount(width < 768 ? 1 : 2)
    await expect(update.getByRole('cell')).toHaveCount(width < 768 ? 1 : 4)
  }
})
