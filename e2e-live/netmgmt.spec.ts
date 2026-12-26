import { expect, test, type Response } from '@playwright/test'
import { controlCluster, password, userName, workspace } from './env'

// Require an explicit destination instead of accepting the general Live suite's
// sample cluster and space. Do not retain a trace of the login exchange.
const missing = ['BASE_URL', 'USER', 'PASSWORD', 'CLUSTER', 'NAMESPACE']
  .map((key) => 'KUBECUBE_LIVE_' + key)
  .filter((key) => !process.env[key]?.trim())
test.skip(!!missing.length, 'Set ' + missing.join(', ') + ' for the live netmgmt smoke test')
test.use({ trace: 'off', screenshot: 'off', video: 'off', serviceWorkers: 'block' })

test('live netmgmt read-only smoke from sign-in through scoped policy and connectivity analysis', async ({ page }) => {
  const cluster = encodeURIComponent(controlCluster)
  const namespace = encodeURIComponent(workspace)
  const destination = `/platform/cluster/${cluster}/netmgmt?policyNamespace=${namespace}`
  const api = `/api/v1/netmgmt/v1/clusters/${cluster}`
  const policies = `${api}/namespaces/${namespace}/policies`
  const blocked: string[] = []
  // Pass reads straight through. Stop any accidental preview or policy write
  // before it leaves the browser, even if the Live user is a platform admin.
  await page.route(/\/api\/v1\/(?:netmgmt\/|cube\/proxy\/.*\/networkpolicies(?:[/?]|$))/, (route) => {
    const request = route.request()
    if (['GET', 'HEAD', 'OPTIONS'].includes(request.method())) return route.continue()
    blocked.push(request.method() + ' ' + new URL(request.url()).pathname)
    return route.abort('blockedbyclient')
  })

  await page.goto('/login?next=' + encodeURIComponent(destination))
  const origin = new URL(page.url()).origin
  const seen = new Map<string, Response>()
  page.on('response', (response) => {
    const url = new URL(response.url())
    if (url.origin === origin && url.pathname.startsWith('/api/v1/')) seen.set(response.request().method() + ' ' + url.pathname, response)
  })
  // The shell may load several endpoints concurrently. Check their responses
  // in dependency order and only report the path, status and machine reason.
  async function check(path: string, scoped = false, method = 'GET') {
    const key = method + ' ' + path
    await expect.poll(() => seen.has(key), { message: 'No same-origin response for ' + key, timeout: 45_000 }).toBe(true)
    const response = seen.get(key)!
    const label = key + ' returned HTTP ' + response.status()
    if (!response.ok()) {
      const reason = path.startsWith(api + '/')
        ? await response
            .json()
            .then((body) => body?.reason)
            .catch(() => undefined)
        : undefined
      throw new Error(label + (typeof reason === 'string' && /^[A-Z_]+$/.test(reason) ? ' · ' + reason : ''))
    }
    expect(await response.headerValue('content-type'), label + ' without JSON').toContain('application/json')
    if (scoped) {
      const query = new URL(response.url()).searchParams
      expect(query.get('scope'), key).toBe('namespace')
      expect(query.get('namespace'), key).toBe(workspace)
    }
    return response
  }

  const panel = page.getByTestId('netmgmt-console')
  await test.step('Sign in and verify administrator identity and network management availability', async () => {
    await page.getByPlaceholder('请输入账号').fill(userName)
    await page.getByPlaceholder('请输入密码').fill(password)
    await page.getByRole('button', { name: /^登\s*录$/ }).click()
    await check('/api/v1/cube/login', false, 'POST')
    const identity = await (await check('/api/v1/cube/authorization/identities')).json()
    expect(identity?.platformAdmin, 'The cluster network tab requires a platform admin').toBe(true)
    const features = await (await check('/api/v1/cube/extend/feature-config')).json()
    expect(['true', 'enabled'], 'Enable the netmgmt feature in KubeCube').toContain(features?.netmgmt)
    await expect(page).toHaveURL(
      (url) => url.pathname === '/platform/cluster/' + cluster + '/netmgmt' && url.searchParams.get('policyNamespace') === workspace,
    )
    await expect(panel.getByRole('tab', { name: '策略清单' })).toHaveAttribute('aria-selected', 'true')
  })

  await test.step('Match policy and workload inventories to the selected namespace', async () => {
    const spaces = await (await check(api + '/namespaces')).json()
    expect(
      spaces.items?.some((item: string | { name: string }) => (typeof item === 'string' ? item : item.name) === workspace),
      'The requested namespace is not in the live cluster inventory',
    ).toBe(true)
    await expect(panel.locator('header .ant-select-content')).toHaveText(workspace)
    const list = await (await check(policies)).json()
    expect(list.total, policies).toBe(list.items?.length ?? 0)
    const table = panel.getByTestId('policies-view')
    if (list.total) {
      const first = list.items[0]
      expect(first.namespace, policies).toBe(workspace)
      await table.getByRole('button', { name: first.name, exact: true }).click()
      await check(policies + '/' + encodeURIComponent(first.name))
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByTestId('policy-summary')).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(dialog).toBeHidden()
    } else await expect(table.getByText('当前范围内没有网络策略')).toBeVisible()
    const workloads = await (await check(api + '/workloads', true)).json()
    expect(workloads.total, 'GET /workloads').toBe(workloads.items?.length ?? 0)
    await panel.getByRole('tab', { name: '工作负载', exact: true }).click()
    const view = panel.getByTestId('workloads-view')
    await expect(view).toContainText(workloads.total + ' 个工作负载')
    if (workloads.total) {
      await view.getByRole('button', { name: '查看策略' }).first().click()
      await expect(panel.getByTestId('workload-detail')).toContainText(workloads.items[0].workload.name)
    } else await expect(view.getByText('当前范围没有可见的工作负载')).toBeVisible()
  })

  await test.step('Read the namespace graph and exposure, then check a workload pair if present', async () => {
    await panel.getByRole('tab', { name: '网络分析' }).click()
    const graph = await (await check(api + '/graph', true)).json()
    const exposure = await (await check(api + '/exposure', true)).json()
    expect(graph.coverage?.scope, 'GET /graph coverage').toBe('namespace')
    expect(exposure.coverage?.scope, 'GET /exposure coverage').toBe('namespace')
    const topology = panel.getByTestId('graph-view')
    await expect(topology.getByTestId('coverage-banner')).toBeVisible()
    await expect(panel.getByTestId('network-overview')).toBeVisible()
    const denied = graph.denied?.length > 0
    if (!denied && !graph.edges?.some((edge: { published?: string }) => !edge.published)) {
      test.info().annotations.push({ type: 'inventory', description: 'No workload pair to diagnose in the selected namespace' })
      return
    }
    await topology.getByRole('button', { name: denied ? /^拒绝\s+\d+$/ : /^允许\s+\d+$/ }).click()
    await topology.getByRole('button', { name: '诊断路径' }).first().click()
    const diagnosis = panel.getByTestId('explain-view')
    const port = diagnosis.getByRole('textbox', { name: '目标端口' })
    if (!(await port.inputValue())) await port.fill('443')
    await diagnosis.getByRole('button', { name: /^诊\s*断$/ }).click()
    const result = await (await check(api + '/explain', true)).json()
    expect(result.from?.namespace, 'GET /explain source').toBe(workspace)
    expect(result.to?.namespace, 'GET /explain destination').toBe(workspace)
    expect(['allowed', 'denied', 'unknown'], 'GET /explain verdict').toContain(result.verdict)
    await expect(diagnosis.getByTestId('explain-result')).toContainText(result.to.name)
  })
  expect(blocked, 'The read-only smoke test must not attempt a preview or a policy mutation').toEqual([])
})
