import { expect, test, type Page } from '@playwright/test'

const cluster = 'production-shanghai'
const namespace = 'online-shop'
const scope = 'tenant=digital-retail&project=online-business&cluster=production-shanghai&namespace=online-shop'

async function login(page: Page, target: string) {
  await page.goto('/login?next=' + encodeURIComponent(target))
  await page.getByPlaceholder('请输入账号').fill('admin')
  await page.getByPlaceholder('请输入密码').fill('Admin@12345')
  await page.getByRole('button', { name: /登\s*录/ }).click()
  await expect(page).not.toHaveURL(/\/login/)
}

async function fitsPhone(page: Page) {
  await expect.poll(() => page.locator('main.shell-main').evaluate((main) => main.scrollWidth - main.clientWidth)).toBe(0)
  await expect.poll(() => page.getByTestId('netmgmt-console').evaluate((view) => view.scrollWidth - view.clientWidth)).toBe(0)
}

test('netmgmt disabled leaves the cluster NetworkPolicy inventory and readable rules on the core API', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('kubecube-cordis.disabled-plugins', JSON.stringify(['kubecube-netmgmt'])))
  const optionalRequests: string[] = []
  await page.route('**/api/v1/netmgmt/**', (route) => {
    optionalRequests.push(route.request().url())
    return route.abort()
  })
  await login(page, '/platform/cluster/' + cluster + '/info')
  const tab = page.getByRole('tab', { name: '网络策略', exact: true })
  await expect(tab).toBeVisible()
  await expect(page.getByRole('tab', { name: '网络管理', exact: true })).toHaveCount(0)
  await tab.click()
  await expect(page).toHaveURL(/\/platform\/cluster\/production-shanghai\/network(?:\?|$)/)
  const inventory = page.getByTestId('cluster-policies')
  await expect(inventory.getByRole('button', { name: '进入网络管理' })).toHaveCount(0)
  await inventory.getByRole('button', { name: 'allow-shop-web', exact: true }).click()
  const dialog = page.getByRole('dialog')
  const summary = dialog.getByTestId('policy-summary')
  await expect(summary).toContainText('app=shop-web')
  await expect(summary).toContainText('本命名空间中的 Pod「app=shop-web」')
  await expect(summary).toContainText('所有协议和端口')
  await expect(summary).toContainText('本策略不限制此方向')
  await expect(dialog.getByText('shop-web-00-x7d9f', { exact: true })).toBeVisible()
  await expect(dialog.getByText('order-service-01-x7d9f', { exact: true })).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: /编辑|变更|诊断|删除/ })).toHaveCount(0)
  expect(optionalRequests).toEqual([])
})

test('the topology fits a narrow cluster panel and keeps dense paths and host-network workloads accessible', async ({ page }) => {
  const peers = Array.from({ length: 8 }, (_, index) => ({ kind: 'Deployment', name: 'worker-' + index, namespace }))
  const host = { kind: 'DaemonSet', name: 'node-agent-with-a-long-workload-name', namespace: 'system' }
  const nodes = [...peers, host].map((workload) => ({ workload, replicas: 1, hostNetwork: workload === host }))
  const edges = peers.flatMap((src) => peers.filter((dst) => dst !== src).map((dst) => ({ src, dst, ports: [] })))
  await page.route('**/api/v1/netmgmt/**', (route) => {
    const { pathname } = new URL(route.request().url())
    return route.fulfill({ json: pathname.endsWith('/graph') ? { nodes, edges } : { items: [] } })
  })
  await login(page, '/platform/cluster/' + cluster + '/netmgmt')
  await page.getByRole('tab', { name: '网络分析' }).click()
  const graph = page.getByTestId('graph-view')
  const canvas = graph.getByRole('img', { name: '派生连通图' }).locator('canvas')
  await expect(canvas).toBeVisible()
  await expect(graph.getByLabel('命名空间图例')).toContainText('system')
  await graph.getByRole('button', { name: '显示全部连线' }).click()
  await expect(graph.getByRole('button', { name: '收起连线' })).toBeVisible()
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await expect.poll(() => canvas.evaluate((el) => el.clientWidth)).toBeLessThan(width - 64)
    await fitsPhone(page)
    await expect(graph).toContainText('连通路径 · 56')
  }
  await graph.locator('tbody .ant-table-row button').first().click()
  await expect(graph).toContainText('关联端点 1–4 / 7')
  await graph.getByLabel('关联端点分页').locator('.ant-pagination-next button').click()
  await expect(graph).toContainText('关联端点 5–7 / 7')
  await expect(graph).toContainText('连通路径 · 14')
  await fitsPhone(page)
  await graph.getByRole('button', { name: '清除筛选' }).click()
  await graph.getByRole('button', { name: /system\/node-agent/ }).click()
  await expect(graph).toContainText('宿主机网络 · 无法推导连通性')
  await expect(graph).toContainText('连通路径 · 0')
  await fitsPhone(page)
  await graph.getByRole('button', { name: '清除筛选' }).click()
  await expect(canvas).toBeVisible()
  await expect(graph).toContainText('连通路径 · 56')
})

test('netmgmt namespace overview opens uncertain exposures by direction and keeps the phone view read-only', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const workload = (name: string) => ({ kind: 'Deployment', name, namespace })
  const legacy = workload('legacy-input')
  const inbound = workload('partial-ingress')
  const outbound = workload('partial-egress')
  const host = { kind: 'DaemonSet', name: 'node-agent', namespace }
  const known = workload('fully-known')
  const coverage = {
    scope: 'namespace',
    pairScope: 'same-namespace-only',
    status: 'incomplete',
    derived: true,
    writeEligible: false,
    endpointModel: { source: 'pods', mixed: false, hostNetwork: 'present' },
    supportedPolicyKinds: ['NetworkPolicy'],
    missingInputs: ['namespace:other'],
    policyProfile: { state: 'unknown', evidence: ['test-evidence-' + 'x'.repeat(190)] },
  }
  const entry = { ingressProtected: true, egressProtected: true, ingressExposure: [], egressExposure: [] }
  const prefix = '/api/v1/netmgmt/v1/clusters/' + cluster
  const unexpected: string[] = []
  await page.route('**/api/v1/netmgmt/**', (route) => {
    const request = route.request()
    const { pathname, searchParams } = new URL(request.url())
    if (request.method() === 'GET') {
      if (pathname === prefix + '/namespaces/' + namespace + '/policies')
        return route.fulfill({
          json: {
            total: 1,
            items: [
              {
                namespace,
                name: 'shop-policy',
                ruleSummary: { podSelector: 'app=web', policyTypes: ['Ingress'], ingressRuleCount: 1, egressRuleCount: 0 },
              },
            ],
          },
        })
      if (searchParams.get('scope') === 'namespace' && searchParams.get('namespace') === namespace) {
        const common = { scope: coverage.scope, pairScope: coverage.pairScope, coverage }
        if (pathname === prefix + '/workloads') return route.fulfill({ json: { items: [], total: 0 } })
        if (pathname === prefix + '/graph')
          return route.fulfill({
            json: {
              ...common,
              nodes: [legacy, inbound, outbound, host, known].map((workload) => ({
                workload,
                replicas: 1,
                hostNetwork: workload === host,
              })),
              edges: [],
              denied: [],
            },
          })
        if (pathname === prefix + '/exposure')
          return route.fulfill({
            json: {
              ...common,
              items: [
                { ...entry, workload: legacy },
                { ...entry, workload: inbound, ingressUnknown: true },
                { ...entry, workload: outbound, egressUnknown: true },
                { ...entry, workload: host, hostNetwork: true },
                { ...entry, workload: known },
              ],
              unknown: [legacy, inbound, outbound, host],
            },
          })
      }
    }
    unexpected.push(request.method() + ' ' + request.url())
    return route.abort()
  })
  await login(page, '/control/netmgmt?' + scope)
  const panel = page.getByTestId('netmgmt-console')
  await expect(panel.getByText('命名空间 online-shop · 只读', { exact: true })).toBeVisible()
  await panel.getByRole('tab', { name: '网络分析' }).click()
  const uncertain = panel.getByTestId('network-overview').getByRole('button', { name: /待确认/ })
  await expect(uncertain.locator('strong')).toHaveText('4')
  await expect(panel.getByTestId('graph-view')).toContainText('工作负载 5')
  const coverageBanner = panel.getByTestId('graph-view').getByTestId('coverage-banner')
  await expect(coverageBanner).not.toContainText('test-evidence-')
  await coverageBanner.getByRole('button', { name: '覆盖详情' }).click()
  const dialog = page.getByRole('dialog', { name: '分析范围与数据来源' })
  await expect(dialog).toContainText('test-evidence-')
  await expect(dialog).toContainText('NETMGMT_POLICY_PROFILE')
  await expect.poll(() => dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  await page.keyboard.press('Escape')
  await expect(dialog).not.toBeVisible()
  await fitsPhone(page)
  await uncertain.click()
  const exposure = panel.getByTestId('exposure-view')
  const row = (name: string) => exposure.getByRole('row').filter({ hasText: name })
  await expect(exposure).toContainText('至少一个方向的暴露范围无法完整判断')
  await expect(row(known.name)).toHaveCount(0)
  await expect(row(legacy.name).getByText('输入不完整，无法判断')).toHaveCount(2)
  await expect(row(legacy.name)).not.toContainText('未发现潜在暴露')
  await expect(row(inbound.name)).toContainText(/入站.*输入不完整，无法判断.*出站.*未发现潜在暴露/s)
  await expect(row(outbound.name)).toContainText(/入站.*未发现潜在暴露.*出站.*输入不完整，无法判断/s)
  await expect(row(host.name).getByText('使用主机网络，无法判断')).toHaveCount(2)
  await expect(row(host.name)).not.toContainText('未发现潜在暴露')
  await fitsPhone(page)
  await row(inbound.name).getByRole('button', { name: '空间策略' }).click()
  const policies = panel.getByTestId('policies-view')
  await expect.poll(() => policies.getByLabel('搜索策略').evaluate((input) => input.clientWidth)).toBeGreaterThan(120)
  await expect(policies.getByRole('button', { name: 'shop-policy' })).toBeVisible()
  await expect(policies.getByRole('button', { name: '查看规则' })).toBeVisible()
  await expect(panel.getByRole('button', { name: /新建策略|编辑并预览|删除并预览|确认写入/ })).toHaveCount(0)
  await fitsPhone(page)
  expect(unexpected).toEqual([])
})

test('netmgmt retains the second namespace and usable rules when a neighbouring namespace fails at 1280px', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 })
  const other = 'back-office'
  const prefix = '/api/v1/netmgmt/v1/clusters/' + cluster
  const calls: string[] = []
  await page.route('**/api/v1/netmgmt/**', (route) => {
    const { pathname, searchParams } = new URL(route.request().url())
    const path = pathname.slice(prefix.length)
    const json = (data: unknown) => route.fulfill({ json: data })
    if (path === '/workloads') return json({ total: 0, items: [] })
    if (path === '/namespaces') return json({ items: [other, namespace], total: 2 })
    if (path === '/graph') {
      calls.push(searchParams.get('namespace') || 'cluster')
      return json({ nodes: [], edges: [], denied: [] })
    }
    if (path === '/namespaces/' + other + '/policies') return route.fulfill({ status: 403, json: { reason: 'FORBIDDEN' } })
    if (path === '/namespaces/' + namespace + '/policies')
      return json({
        items: [
          {
            name: 'shop-ingress',
            namespace,
            ruleSummary: {
              policyTypes: ['Ingress'],
              podSelector: 'app.kubernetes.io/name=shop-web',
              ingressRuleCount: 2,
              egressRuleCount: 0,
            },
          },
        ],
        total: 1,
      })
    return json({ items: [] })
  })
  await login(page, '/platform/cluster/' + cluster + '/netmgmt')
  const panel = page.getByTestId('netmgmt-console')
  const selectView = (title: string) => panel.getByRole('tab', { name: title }).click()
  await selectView('策略清单')
  const policies = panel.getByTestId('policies-view')
  await expect(policies).toContainText('1 个命名空间读取失败')
  await expect(policies).toContainText(other)
  const row = policies.getByRole('row').filter({ hasText: 'shop-ingress' })
  await expect(row.getByRole('button', { name: '查看规则' })).toBeInViewport({ ratio: 1 })
  await expect(row.getByRole('button', { name: '编辑并预览' })).toBeInViewport({ ratio: 1 })
  await expect(row.getByRole('button', { name: '删除并预览' })).toBeInViewport({ ratio: 1 })
  await panel.getByRole('combobox', { name: '命名空间' }).click()
  await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').filter({ hasText: namespace }).click()
  await expect(policies).not.toContainText('读取失败')
  await selectView('网络分析')
  await expect.poll(() => calls.at(-1)).toBe(namespace)
  await selectView('策略清单')
  await expect(panel.locator('header .ant-select-content')).toHaveText(namespace)
  await expect(row).toBeVisible()
})
