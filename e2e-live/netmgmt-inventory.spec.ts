import { expect, test } from '@playwright/test'
import { asArray, asRecord, normalizeWorkloads } from '../src/plugins/netmgmt/domain/normalize'
import { nodeId } from '../src/plugins/netmgmt/domain/paths'
import { controlCluster, password, userName, workspace } from './env'

// Run only against a console with the optional network management component installed.
test.skip(process.env.KUBECUBE_LIVE_NETMGMT_INVENTORY !== '1', 'Set KUBECUBE_LIVE_NETMGMT_INVENTORY=1 to check live inventories')
test.use({ trace: 'off', screenshot: 'off', video: 'off', serviceWorkers: 'block' })

function inventory(raw: unknown, namespace?: string) {
  // The console validates totals, scope and unique Pod membership. Also verify
  // the wire fields which its decoder can default for an older service.
  const rows = normalizeWorkloads(raw, namespace)
  expect(new Set(rows.map((row) => nodeId(row.workload))).size === rows.length, 'Duplicate workload identity').toBe(true)
  for (const item of asArray(asRecord(raw).items)) {
    for (const pod of asArray(asRecord(item).pods)) {
      const { labels, containerPorts } = asRecord(pod)
      if (labels !== asRecord(labels) || !Array.isArray(containerPorts)) throw new Error('Missing Pod labels or container ports')
      for (const value of containerPorts) {
        const { port, protocol } = asRecord(value)
        if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535 || typeof protocol !== 'string' || !protocol)
          throw new Error('Invalid Pod container port')
      }
    }
  }
  return rows
}

test('live netmgmt inventory returns complete Pod groups in both cluster and namespace scopes', async ({ page, baseURL }) => {
  if (!baseURL || !userName || !password || !workspace || !controlCluster) throw new Error('Configure the Live console, user and workspace')
  const origin = new URL(baseURL).origin
  const cluster = encodeURIComponent(controlCluster)
  const panelPath = `/platform/cluster/${cluster}/netmgmt`
  const endpoint = `/api/v1/netmgmt/v1/clusters/${cluster}/workloads`
  const allowedPosts = new Set(['/api/v1/cube/login', '/api/v1/cube/authorization/access', '/api/v1/cube/authorization/resources'])
  let blocked = false
  await page.route('**/*', (route) => {
    const method = route.request().method()
    const url = new URL(route.request().url())
    if (['GET', 'HEAD', 'OPTIONS'].includes(method) || (method === 'POST' && url.origin === origin && allowedPosts.has(url.pathname)))
      return route.continue()
    blocked = true
    return route.abort('blockedbyclient')
  })

  try {
    await page.goto('/login?next=' + encodeURIComponent(panelPath))
    if (new URL(page.url()).origin !== origin) throw new Error('Unexpected Live login origin')
    try {
      await page.getByPlaceholder('请输入账号').fill(userName)
      await page.getByPlaceholder('请输入密码').fill(password)
    } catch {
      throw new Error('Could not fill the Live sign-in form')
    }
    for (const scope of ['cluster', 'namespace'] as const) {
      await test.step('Verify ' + scope + ' inventory and Pod membership', async () => {
        const namespace = scope === 'namespace' ? workspace : undefined
        const [response] = await Promise.all([
          page.waitForResponse(
            (response) => {
              const url = new URL(response.url())
              return url.origin === origin && url.pathname === endpoint && response.request().method() === 'GET'
            },
            { timeout: 60_000 },
          ),
          namespace
            ? page.goto(panelPath + '?policyNamespace=' + encodeURIComponent(namespace))
            : page.getByRole('button', { name: /登\s*录/ }).click(),
        ])
        const query = new URL(response.url()).searchParams
        expect(query.get('scope') === scope && query.get('namespace') === (namespace ?? null), 'Wrong workload scope').toBe(true)
        expect(response.status(), 'GET /workloads').toBe(200)
        const raw = await response.json().catch(() => {
          throw new Error('GET /workloads did not return JSON')
        })
        const rows = inventory(raw, namespace)
        const panel = page.getByTestId('netmgmt-console')
        await panel.getByRole('tab', { name: '工作负载', exact: true }).click()
        const view = panel.getByTestId('workloads-view')
        await expect(view).toBeVisible()
        if (!rows.length) {
          await expect(view.getByText('当前范围没有可见的工作负载')).toBeVisible()
          return
        }
        await view.getByRole('button', { name: '查看策略', exact: true }).first().click()
        const detail = panel.getByTestId('workload-detail')
        await detail.getByText(/个 Pod · 标签与容器端口/).click()
        const pods = rows[0].pods
        await expect
          .poll(
            async () => {
              const labels = await detail.locator('.ant-collapse strong').allTextContents()
              return labels.length === pods.length && pods.every((pod, i) => labels[i].split(' · ')[0] === pod.name)
            },
            { message: 'The detail view must show the Pods of the selected workload' },
          )
          .toBe(true)
      })
    }
    expect(blocked, 'Unexpected mutation attempted by read-only inventory check').toBe(false)
  } finally {
    await page.close()
  }
})
