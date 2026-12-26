import { test, expect, type Locator } from '@playwright/test'

async function fits(view: Locator) {
  await expect.poll(() => view.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
}

test('policy details, YAML and the JSON editor fit long selector and owner fields', async ({ page }) => {
  const cluster = 'production-shanghai'
  const namespace = 'online-shop'
  const name = 'managed-application-isolation-policy'
  const labels = { ['workload.example.io/' + 'component'.repeat(5)]: 'worker'.repeat(9) }
  const object = {
    apiVersion: 'networking.k8s.io/v1',
    kind: 'NetworkPolicy',
    metadata: { name, namespace, ownerReferences: [{ kind: 'Application', name: 'shop', uid: 'app-1', apiVersion: 'example.io/v1' }] },
    spec: {
      policyTypes: ['Ingress', 'Egress'],
      podSelector: { matchLabels: labels },
      ingress: [{ from: [{ podSelector: { matchLabels: labels } }] }],
      egress: [{ to: [{ namespaceSelector: { matchLabels: labels } }] }],
    },
  }
  await page.route('**/api/v1/netmgmt/**', (route) => {
    const { pathname } = new URL(route.request().url())
    const item = {
      workload: { namespace, kind: 'StatefulSet', name: 'orders' },
      pods: [{ name: 'orders-0', labels, hostNetwork: false, containerPorts: [] }],
    }
    if (pathname.endsWith('/namespaces')) return route.fulfill({ json: { items: [namespace], total: 1 } })
    if (pathname.endsWith('/workloads')) return route.fulfill({ json: { items: [item], total: 1 } })
    if (pathname.endsWith('/policies/' + name))
      return route.fulfill({ json: { object, targetUID: 'policy-1', targetResourceVersion: '30548' } })
    return route.fulfill({ json: { items: [], total: 0 } })
  })
  await page.setViewportSize({ width: 320, height: 844 })
  await page.goto(
    '/login?next=' + encodeURIComponent('/platform/cluster/' + cluster + '/netmgmt?policyNamespace=' + namespace + '&policy=' + name),
  )
  await page.getByPlaceholder('请输入账号').fill('admin')
  await page.getByPlaceholder('请输入密码').fill('Admin@12345')
  await page.getByRole('button', { name: /登\s*录/ }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByTestId('policy-summary')).toContainText(Object.keys(labels)[0])
  await expect(dialog.getByText('orders-0')).toBeVisible()
  await expect(dialog.getByRole('columnheader')).toHaveCount(1)
  await fits(dialog.locator('.ant-modal-body'))
  await dialog.getByText('Pod 标签').click()
  await dialog.getByText('查看策略 YAML').click()
  await expect(dialog.locator('pre')).toContainText('ownerReferences')
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 844 })
    await expect(dialog.getByRole('columnheader')).toHaveCount(width === 1440 ? 2 : 1)
    await fits(dialog.locator('.ant-modal-body'))
    await expect(dialog.getByRole('button', { name: '编辑并预览' })).toBeInViewport({ ratio: 1 })
  }
  await dialog.getByRole('button', { name: '编辑并预览' }).click()
  const editor = page.getByTestId('editor-view')
  const json = editor.getByLabel('NetworkPolicy JSON')
  await expect(json).toBeVisible()
  await expect(editor.getByText('metadata.ownerReferences', { exact: true })).toBeVisible()
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await fits(editor)
    await fits(page.getByTestId('netmgmt-console'))
    await json.evaluate((field) => field.scrollIntoView({ block: 'center' }))
    await expect(json).toBeInViewport({ ratio: 0.99 })
  }
})
