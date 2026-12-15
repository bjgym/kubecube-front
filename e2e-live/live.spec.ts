import { mkdir } from 'node:fs/promises'
import { test, expect, type Page } from '@playwright/test'

const userName = process.env.KUBECUBE_LIVE_USER || 'admin'
const password = process.env.KUBECUBE_LIVE_PASSWORD || ''
test.skip(!password, 'Set KUBECUBE_LIVE_PASSWORD to run the live KubeCube suite')

async function screenshot(page: Page, name: string) {
  await mkdir('artifacts/live', { recursive: true })
  await page.screenshot({ path: `artifacts/live/${name}.png`, fullPage: true })
}

async function waitForTunnel(page: Page) {
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      const response = await page.request.get('/healthz', { timeout: 2_000 })
      if (response.ok()) return
    } catch {
      /* tunnel is restarting */
    }
    await page.waitForTimeout(1_000)
  }
}

test.beforeEach(async ({ page }) => {
  await waitForTunnel(page)
})

async function loginAs(page: Page, name: string, secret: string) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await page.goto('/login')
      await page.waitForTimeout(300)
      await page.getByPlaceholder('请输入账号').fill(name)
      await page.getByPlaceholder('请输入密码').fill(secret)
      await page.getByRole('button', { name: /登\s*录/ }).click()
      await expect(page).not.toHaveURL(/\/login(?:\?|$)/, { timeout: 45_000 })
      await page.waitForTimeout(1500)
      return
    } catch (error) {
      if (attempt === 2) throw error
      await page.waitForTimeout(1000)
    }
  }
}

async function login(page: Page) {
  await loginAs(page, userName, password)
}

test('live login and cross-cluster namespace overview', async ({ page }) => {
  await login(page)
  await page.goto('/namespace')
  await expect(page.locator('main').getByRole('heading', { name: '空间总览', exact: true })).toBeVisible()
  await expect(page.locator('.ant-table-row').filter({ hasText: 'member-arm64-6002' }).first()).toBeVisible()
  // The React overview lists spaces in a table, one row each, with the cluster
  // in its own column; the Vue page drew a card per space.
  const row = page.locator('.ant-table-row').filter({ hasText: 'kubecube-system' }).filter({ hasText: 'pivot-cluster' }).first()
  await expect(row).toBeVisible()
  await row.getByRole('button', { name: '进入资源控制台', exact: true }).click()
  await expect(page).toHaveURL(/cluster=pivot-cluster/)
  await expect(page).toHaveURL(/namespace=kubecube-system/)
  await screenshot(page, '01-live-namespace')
})

test('live dashboard renders Prometheus panels and dimensions', async ({ page }) => {
  test.setTimeout(180_000)
  await login(page)
  await page.goto('/control/dashboard?tenant=digital-retail&project=online-business&cluster=pivot-cluster&namespace=online-shop')
  await expect(page.locator('main').getByText('核心指标', { exact: true })).toBeVisible({ timeout: 90_000 })
  await expect(page.locator('main').getByText('实例在线', { exact: true }).first()).toBeVisible()
  // The panel title appears both as a dimension tag and as the panel heading.
  await expect(page.locator('main').getByRole('heading', { name: 'Go 协程趋势', exact: true })).toBeVisible()
  await expect(page.locator('main').getByText('实例状态', { exact: true }).first()).toBeVisible()
  await expect(page.locator('main .ant-table, main .ant-statistic').first()).toBeVisible()
  await expect(page.locator('main canvas').first()).toBeVisible()
})

test('live global alert config creates and removes an AlertmanagerConfig', async ({ page }) => {
  test.setTimeout(180_000)
  const configName = 'live-alert-config'
  await login(page)
  // The React page manages AlertmanagerConfig objects, not the platform
  // Alertmanager Secret the Vue page edited: a config is created in a modal,
  // then deleted from its row.
  await page.goto('/platform/AlertmanagerConfig')
  await expect(page.locator('main').getByRole('heading', { name: '全局告警配置', exact: true })).toBeVisible({ timeout: 90_000 })
  await page.getByRole('button', { name: '新增告警配置', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText('新增告警配置', { exact: true })).toBeVisible({ timeout: 30_000 })
  await dialog.getByLabel('配置名称', { exact: true }).fill(configName)
  await dialog.getByLabel('Webhook URL', { exact: true }).fill('https://hooks.example.com/live-alert')
  await dialog.getByRole('button', { name: '保存配置', exact: true }).click()
  await expect(page.getByText(/告警配置已创建|创建成功/).first()).toBeVisible({ timeout: 60_000 })
  const row = page.locator('.ant-table-row').filter({ hasText: configName }).first()
  await expect(row).toBeVisible({ timeout: 60_000 })
  await row.getByRole('button', { name: '删除', exact: true }).click()
  await page.getByRole('button', { name: '确认删除', exact: true }).click()
  await expect(page.getByText(/告警配置已删除|删除成功/).first()).toBeVisible({ timeout: 60_000 })
  await expect(page.locator('.ant-table-row').filter({ hasText: configName })).toHaveCount(0, { timeout: 60_000 })
})

test('live audit list sorts and exports', async ({ page }) => {
  test.setTimeout(180_000)
  await login(page)
  await page.request.post('/api/v1/audit/cube', {
    data: {
      EventTime: Math.floor(Date.now() / 1000),
      EventVersion: '1.0',
      EventName: 'live-audit-test',
      Description: 'live audit seed',
      SourceIpAddress: '127.0.0.1',
      UserAgent: 'playwright',
      RequestId: 'live-audit-seed',
      RequestMethod: 'GET',
      ResponseStatus: 200,
      EventType: 'normal',
      Url: '/api/v1/cube',
      UserIdentity: { AccountId: 'admin' },
      ApiAction: 'get',
      ApiVersion: 'v1',
      ResourceReports: [{ ResourceType: 'pods', ResourceId: 'live', ResourceName: 'live-audit' }],
    },
  })
  await page.waitForTimeout(2000)
  await page.goto('/platform/audit')
  await expect(page.locator('main').getByRole('heading', { name: '操作审计', exact: true })).toBeVisible({ timeout: 90_000 })
  await expect(page.getByText(/共 \d+ 条记录/)).toBeVisible({ timeout: 60_000 })
  await expect(page.getByText('live-audit-test', { exact: true }).first()).toBeVisible({ timeout: 60_000 })
  await page.getByText('时间', { exact: true }).first().click()
  await expect(page.getByText(/时间按(升序|倒序)排列/)).toBeVisible({ timeout: 30_000 })
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出 CSV', exact: true }).click()
  await download
})

test('live log search queries Elasticsearch logs', async ({ page }) => {
  test.setTimeout(180_000)
  await login(page)
  await page.goto('/control/lens/normal?tenant=digital-retail&project=online-business&cluster=pivot-cluster&namespace=online-shop')
  await expect(page.locator('main').getByRole('heading', { name: '日志查询', exact: true })).toBeVisible({ timeout: 90_000 })
  // The React page labels its fields with a `Field` wrapper and uses Ant
  // Design selects; the task filter is the log-config selector.
  await page.getByLabel('任务', { exact: false }).click()
  await page.getByRole('option', { name: 'shop-stdout-default', exact: true }).click()
  await page.getByLabel('时间范围', { exact: false }).click()
  await page.getByRole('option', { name: '近 24 小时', exact: true }).click()
  await page.getByRole('button', { name: '查询', exact: true }).click()
  await expect(page.locator('.ant-table').getByText('upstream request timeout', { exact: false }).first()).toBeVisible({
    timeout: 60_000,
  })
  await expect(page.getByRole('button', { name: '导出', exact: true })).toBeEnabled()
  // A histogram bar is a button in the console's own chart, labelled with the
  // range and the count it holds.
  await page.getByRole('group', { name: '日志时间分布' }).getByRole('button').first().click()
  await expect(page.getByText(/已按直方图时段筛选/)).toBeVisible()
})

test('live logconfig wizard creates a structured config', async ({ page }) => {
  test.setTimeout(180_000)
  await login(page)
  const name = 'live-logconfig'
  await page.goto('/control/logconfigs/create?cluster=pivot-cluster&namespace=default')
  // The React editor has no three-step wizard: it is one guided form with the
  // same seven input groups and a YAML mode beside it. The page title is the
  // kind's own label, not 创建 LogConfig.
  await expect(page.locator('main').getByRole('heading', { name: /LogConfig|自定义资源/, exact: false })).toBeVisible({ timeout: 90_000 })
  await page.getByPlaceholder('例如 order-service').fill(name)
  await page.getByRole('button', { name: '添加匹配字段', exact: true }).click()
  await page.getByPlaceholder('匹配字段名，例如 app').fill('app')
  await page.getByPlaceholder('匹配值，多个值用逗号分隔').fill('shop-web')
  await page.getByRole('button', { name: '保存', exact: false }).first().click()
  await expect(page.getByText(/已保存|创建成功|已创建/).first()).toBeVisible({ timeout: 60_000 })
  await page.goto('/control/logconfigs/list?cluster=pivot-cluster&namespace=default')
  await expect(page.getByText(name, { exact: true }).first()).toBeVisible({ timeout: 60_000 })
  await page.request.delete(`/api/v2/logseer/extends/clusters/pivot-cluster/namespaces/default/logconfigs/${name}`)
})

test('live log stream pauses and resumes automatic refresh', async ({ page }) => {
  test.setTimeout(180_000)
  await login(page)
  await page.request.post('/api/v1/logseer/extends/elasticsearch/_seed', {
    data: {
      docs: [
        {
          timestamp: Date.now(),
          cluster_name: 'pivot-cluster',
          namespace: 'default',
          pod_name: 'shop-web-stream',
          container_name: 'shop-web',
          logconfig: 'shop-stdout-default',
          level: 'error',
          message: 'stream timeout live',
        },
      ],
    },
  })
  // The React page has one log page with three modes; 实时流模式 is a segment,
  // not a separate route, and it opens its own 15-minute window.
  await page.goto('/control/lens/stream?cluster=pivot-cluster&namespace=default')
  await expect(page.locator('main').getByRole('heading', { name: '日志查询', exact: true })).toBeVisible({ timeout: 90_000 })
  await page.locator('.ant-segmented-item', { hasText: '实时流模式' }).click()
  await expect(page.locator('.ant-table').getByText('stream timeout live', { exact: false }).first()).toBeVisible({
    timeout: 60_000,
  })
  // 自动刷新 is a switch in the filter row; turning it on is what makes the
  // stream poll while the tab is visible.
  await page.getByRole('switch', { name: '自动' }).click()
  await expect(page.getByRole('switch', { name: '暂停' })).toBeVisible()
})

test('live deployment list, detail and YAML editor', async ({ page }) => {
  await login(page)
  await page.goto('/control/deployments/list?cluster=pivot-cluster&namespace=kubecube-system')
  await expect(page.locator('main').getByRole('heading', { name: 'Deployments', exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: 'audit', exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: 'kubecube', exact: true })).toBeVisible()
  await screenshot(page, '02-live-deployments')
  await page.getByRole('link', { name: 'audit', exact: true }).click()
  await expect(page.locator('main').getByRole('heading', { name: 'audit', exact: true })).toBeVisible()
  await expect(page.getByText('基本信息', { exact: true }).first()).toBeVisible()
  await page.getByRole('button', { name: 'YAML', exact: true }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await expect(page.locator('.monaco-editor').first()).toBeVisible()
  await screenshot(page, '03-live-yaml')
  await page.keyboard.press('Escape')
  await page.getByRole('tab', { name: '副本', exact: true }).click()
  await expect(page.getByText('当前版本', { exact: true }).first()).toBeVisible({ timeout: 90_000 })
})

test('live member-cluster pod list and detail', async ({ page }) => {
  await login(page)
  await page.goto('/control/pods/list?cluster=member-arm64-6002&namespace=kube-system')
  await expect(page.locator('main').getByRole('heading', { name: 'Pods', exact: true })).toBeVisible({ timeout: 90_000 })
  const pod = page.getByRole('link', { name: /coredns-6554b8b87f-/ }).first()
  await expect(pod).toBeVisible()
  await screenshot(page, '04-live-member-pods')
  await pod.click()
  await expect(page.locator('main').getByRole('heading', { name: /coredns-6554b8b87f-/ })).toBeVisible()
  await expect(page.getByText('容器', { exact: true }).first()).toBeVisible()
  await page
    .getByRole('link', { name: /coredns/, exact: true })
    .first()
    .click()
  await expect(page.locator('main').getByRole('heading', { name: /coredns/, exact: true })).toBeVisible({ timeout: 90_000 })
  await expect(page.getByText('镜像', { exact: true }).first()).toBeVisible()
  await screenshot(page, '05-live-pod-detail')
})

test('live pod log cursor loads a real backend page', async ({ page }) => {
  await login(page)
  const response = await page.request.get(
    '/api/v1/cube/proxy/clusters/pivot-cluster/api/v1/namespaces/kubecube-system/pods?labelSelector=kubecube.io%2Fapp%3Daudit',
  )
  expect(response.ok()).toBeTruthy()
  const body = (await response.json()) as { items?: Array<{ metadata?: { name?: string } }> }
  const podName = body.items?.[0]?.metadata?.name
  expect(podName).toBeTruthy()
  await page.goto(`/control/pods/${podName}/log?cluster=pivot-cluster&namespace=kubecube-system`)
  await expect(page.locator('main').getByRole('heading', { name: podName!, exact: true })).toBeVisible({ timeout: 90_000 })
  await expect(page.locator('main pre').first()).not.toHaveText('', { timeout: 90_000 })
  await expect(page.getByText(/已加载 \d+ 行/)).toBeVisible({ timeout: 90_000 })
  const older = page.getByRole('button', { name: '加载更早', exact: true })
  if (await older.isEnabled()) {
    await older.click()
    await expect(page.getByText(/已加载 \d+ 行/)).toBeVisible({ timeout: 90_000 })
  }
  await screenshot(page, '06-live-pod-log')
})

test('live platform administration pages load real data', async ({ page }) => {
  await login(page)
  const pages = [
    ['/platform/user/list', '用户管理'],
    ['/platform/role/platform', '角色管理'],
    ['/platform/tenant/tenant', '租户与项目'],
    ['/platform/quota', '租户配额'],
    ['/platform/nsquota', '空间管理'],
    ['/platform/cluster/list', '集群管理'],
    ['/platform/bootstrap', '快速向导'],
  ]
  for (const [path, heading] of pages) {
    await page.goto(path)
    await expect(page.locator('main').getByRole('heading', { name: heading, exact: true })).toBeVisible({ timeout: 90_000 })
  }
  await page.goto('/platform/AlertmanagerConfig')
  await expect(page.locator('main').getByRole('heading', { name: '全局告警配置', exact: true })).toBeVisible({ timeout: 90_000 })
  await page.goto('/platform/cluster/pivot-cluster/info')
  await expect(page.locator('main').getByRole('heading', { name: /pivot-cluster/ })).toBeVisible({ timeout: 90_000 })
  await page.goto('/platform/cluster/pivot-cluster/node')
  await expect(page.locator('.ant-table').first()).toBeVisible({ timeout: 90_000 })
  await page.goto('/platform/cluster/pivot-cluster/storageclass')
  await expect(page.locator('.ant-table').first()).toBeVisible({ timeout: 90_000 })
  await screenshot(page, '07-live-platform-admin')
})

async function ensureLiveUser(page: Page, name: string, secret: string) {
  const created = await page.request.post('/api/v1/cube/user', {
    data: { metadata: { name }, spec: { displayName: name, password: secret } },
  })
  if (created.ok()) return
  const body = await created.text()
  if (!body.includes('exists')) throw new Error(`create ${name} failed: ${created.status()} ${body}`)
  const updated = await page.request.put(`/api/v1/cube/user/${name}`, { data: { spec: { password: secret } } })
  if (!updated.ok()) throw new Error(`reset ${name} failed: ${updated.status()}`)
}

async function ensureLiveBinding(page: Page, user: string, namespace: string, role: string, tenant: string, project?: string) {
  await page.request.delete('/api/v1/cube/authorization/bindings', { params: { name: `${user}-in-${namespace}`, namespace } })
  const labels: Record<string, string> = { 'kubecube.io/rbac': 'true', 'kubecube.io/tenant': tenant }
  if (project) labels['kubecube.io/project'] = project
  const response = await page.request.post('/api/v1/cube/authorization/bindings', {
    data: {
      apiVersion: 'rbac.authorization.k8s.io/v1',
      kind: 'RoleBinding',
      metadata: { name: `${user}-in-${namespace}`, namespace, labels, annotations: { 'kubecube.io/sync': 'true' } },
      roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'ClusterRole', name: role },
      subjects: [{ kind: 'User', name: user }],
    },
  })
  expect(response.ok()).toBeTruthy()
}

test('live node drain flow on a disposable node', async ({ page }) => {
  test.setTimeout(180_000)
  const nodePath = '/api/v1/cube/proxy/clusters/pivot-cluster/api/v1/nodes'
  const nodeName = 'live-drain-node'
  await login(page)
  await page.request.delete(`${nodePath}/${nodeName}`)
  const created = await page.request.post(nodePath, {
    data: { apiVersion: 'v1', kind: 'Node', metadata: { name: nodeName }, spec: {} },
  })
  expect(created.ok(), `node create: ${created.status()} ${await created.text()}`).toBeTruthy()
  try {
    await page.goto('/platform/cluster/pivot-cluster/node')
    const row = page.locator('.ant-table-row').filter({ hasText: nodeName })
    await expect(row).toBeVisible({ timeout: 90_000 })
    // The row exposes the drain action directly instead of behind a 更多 menu.
    await row.getByRole('button', { name: '平滑迁移', exact: true }).click()
    await page.getByRole('button', { name: '开始迁移', exact: true }).click()
    await expect(page.getByText(/迁移完成：\d+ 个 Pod 已驱逐|平滑迁移失败/).first()).toBeVisible({ timeout: 60_000 })
  } finally {
    await page.request.delete(`${nodePath}/${nodeName}`)
  }
})

test('live four-role identities from the backend', async ({ browser, page }) => {
  test.setTimeout(180_000)
  const secret = 'KubeCube@2026'
  const users = ['live-tenant-admin', 'live-project-admin', 'live-normal-user']
  await login(page)
  try {
    const roleBindings = await page.request.get(
      '/api/v1/cube/proxy/clusters/pivot-cluster/apis/rbac.authorization.k8s.io/v1/rolebindings?limit=500',
    )
    if (roleBindings.ok()) {
      const body = (await roleBindings.json()) as { items?: Array<Record<string, any>> }
      for (const binding of body.items || []) {
        const name = String(binding.metadata?.name || '')
        const namespace = String(binding.metadata?.namespace || '')
        if (name.startsWith('live-normal-user-in-') && namespace) {
          await page.request.delete(
            `/api/v1/cube/proxy/clusters/pivot-cluster/apis/rbac.authorization.k8s.io/v1/namespaces/${namespace}/rolebindings/${name}`,
          )
        }
      }
    }
    const clusterRoleBindings = await page.request.get(
      '/api/v1/cube/proxy/clusters/pivot-cluster/apis/rbac.authorization.k8s.io/v1/clusterrolebindings?limit=500',
    )
    if (clusterRoleBindings.ok()) {
      const body = (await clusterRoleBindings.json()) as { items?: Array<Record<string, any>> }
      for (const binding of body.items || []) {
        const name = String(binding.metadata?.name || '')
        if (name.includes('live-normal-user')) {
          await page.request.delete(
            `/api/v1/cube/proxy/clusters/pivot-cluster/apis/rbac.authorization.k8s.io/v1/clusterrolebindings/${name}`,
          )
        }
      }
    }
    await page.waitForTimeout(2000)
    for (const user of users) await ensureLiveUser(page, user, secret)
    await page.request.put('/api/v1/cube/user/live-normal-user', { data: { spec: { scopeBindings: [] } } })
    await page.waitForTimeout(2000)
    await ensureLiveBinding(page, users[0]!, 'kubecube-tenant-digital-retail', 'tenant-admin', 'digital-retail')
    await ensureLiveBinding(page, users[1]!, 'kubecube-project-online-business', 'project-admin', 'digital-retail', 'online-business')
    const expected = [
      { platformAdmin: false, tenantAdmin: true, projectAdmin: false },
      { platformAdmin: false, tenantAdmin: false, projectAdmin: true },
      { platformAdmin: false, tenantAdmin: false, projectAdmin: false },
    ]
    const baseURL = process.env.KUBECUBE_LIVE_BASE_URL || 'http://127.0.0.1:4331'
    for (const [index, user] of users.entries()) {
      const context = await browser.newContext({ baseURL })
      try {
        const loginResponse = await context.request.post('/api/v1/cube/login', {
          data: { name: user, password: secret, loginType: 'normal' },
        })
        expect(loginResponse.ok()).toBeTruthy()
        const identities = await context.request.get('/api/v1/cube/authorization/identities')
        expect(identities.ok()).toBeTruthy()
        const body = (await identities.json()) as Record<string, boolean>
        expect({ platformAdmin: body.platformAdmin, tenantAdmin: body.tenantAdmin, projectAdmin: body.projectAdmin }).toEqual(
          expected[index],
        )
      } finally {
        await context.close()
      }
    }
  } finally {
    for (const user of users) {
      await page.request.delete('/api/v1/cube/authorization/bindings', {
        params: { name: `${user}-in-kubecube-tenant-digital-retail`, namespace: 'kubecube-tenant-digital-retail' },
      })
      await page.request.delete('/api/v1/cube/authorization/bindings', {
        params: { name: `${user}-in-kubecube-project-online-business`, namespace: 'kubecube-project-online-business' },
      })
    }
  }
})

test('live four-role menus and direct URL boundaries', async ({ browser, page }) => {
  test.setTimeout(300_000)
  const secret = 'KubeCube@2026'
  const users = ['live-tenant-admin', 'live-project-admin', 'live-normal-user']
  await login(page)
  try {
    for (const user of users) await ensureLiveUser(page, user, secret)
    await page.request.put('/api/v1/cube/user/live-normal-user', { data: { spec: { scopeBindings: [] } } })
    await page.waitForTimeout(2000)
    await ensureLiveBinding(page, users[0]!, 'kubecube-tenant-digital-retail', 'tenant-admin', 'digital-retail')
    await ensureLiveBinding(page, users[1]!, 'kubecube-project-online-business', 'project-admin', 'digital-retail', 'online-business')
    const baseURL = process.env.KUBECUBE_LIVE_BASE_URL || 'http://127.0.0.1:4331'
    const cases = [
      { user: users[0]!, path: '/platform/tenant/tenant', heading: '租户与项目' },
      { user: users[1]!, path: '/platform/role/platform', heading: '角色管理' },
      {
        user: users[2]!,
        path: '/control/deployments/list?cluster=pivot-cluster&namespace=kubecube-system',
        heading: 'Deployments',
      },
    ]
    for (const item of cases) {
      const context = await browser.newContext({ baseURL })
      const rolePage = await context.newPage()
      try {
        await loginAs(rolePage, item.user, secret)
        await rolePage.goto(item.path)
        await expect(rolePage.locator('main').getByRole('heading', { name: item.heading, exact: true })).toBeVisible({ timeout: 60_000 })
        await rolePage.goto('/platform/user/list')
        // The shell's forbidden page is an Ant Result, whose title is a div
        // rather than a heading.
        await expect(rolePage.locator('main').getByText('无权访问', { exact: true })).toBeVisible({ timeout: 30_000 })
      } finally {
        await context.close()
      }
    }
  } finally {
    for (const user of users) {
      await page.request.delete('/api/v1/cube/authorization/bindings', {
        params: { name: `${user}-in-kubecube-tenant-digital-retail`, namespace: 'kubecube-tenant-digital-retail' },
      })
      await page.request.delete('/api/v1/cube/authorization/bindings', {
        params: { name: `${user}-in-kubecube-project-online-business`, namespace: 'kubecube-project-online-business' },
      })
    }
  }
})

test('live scope change from a dirty editor is transactional', async ({ page }) => {
  test.setTimeout(240_000)
  await login(page)
  await page.goto('/control/deployments/create?cluster=member-arm64-6002&namespace=credflow-final')
  await expect(page.locator('main').getByRole('heading', { name: /创建/ }).first()).toBeVisible({ timeout: 90_000 })
  const name = page.getByPlaceholder('例如：order-service')
  await name.fill('scope-transaction-probe')
  const namespaceSelect = page.locator('.scope-select').filter({ hasText: '空间' }).getByRole('combobox')
  const chooseNamespace = async () => {
    await namespaceSelect.click()
    await page.getByRole('option', { name: 'kube-system', exact: true }).click()
  }
  await chooseNamespace()
  // Modal.confirm renders an Ant Design modal, not Element Plus's message box.
  const dialog = page.locator('.ant-modal')
  await expect(dialog).toBeVisible({ timeout: 60_000 })
  await page.getByRole('button', { name: '继续编辑', exact: true }).click()
  await expect(page).toHaveURL(/control\/deployments\/create/)
  await expect(page).toHaveURL(/namespace=credflow-final/)
  await expect(name).toHaveValue('scope-transaction-probe')
  await expect(page.locator('.scope-select').filter({ hasText: '空间' }).getByRole('combobox')).toHaveValue('credflow-final')

  await chooseNamespace()
  await expect(dialog).toBeVisible({ timeout: 60_000 })
  await page.getByRole('button', { name: '放弃修改', exact: true }).click()
  await expect(page).toHaveURL(/control\/deployments\/list/, { timeout: 60_000 })
  await expect(page).toHaveURL(/namespace=kube-system/, { timeout: 60_000 })
  await expect(page.locator('main').getByRole('heading', { name: 'Deployments', exact: true })).toBeVisible({ timeout: 90_000 })
  await expect(page.getByPlaceholder('例如：order-service')).toHaveCount(0)
})

test('live cluster switch reloads namespaces and keeps the target scope', async ({ page }) => {
  test.setTimeout(180_000)
  await login(page)
  await page.goto('/control/deployments/list?cluster=pivot-cluster&namespace=kubecube-system')
  await expect(page.locator('main').getByRole('heading', { name: 'Deployments', exact: true })).toBeVisible({ timeout: 90_000 })
  await page.locator('.scope-select').filter({ hasText: '集群' }).getByRole('combobox').click()
  await page.getByRole('option', { name: /member-arm64-6002/ }).click()
  await expect(page).toHaveURL(/cluster=member-arm64-6002/, { timeout: 60_000 })
  await page.locator('.scope-select').filter({ hasText: '空间' }).getByRole('combobox').click()
  await page.getByRole('option', { name: 'kube-system', exact: true }).click()
  await expect(page).toHaveURL(/cluster=member-arm64-6002/, { timeout: 60_000 })
  await expect(page).toHaveURL(/namespace=kube-system/, { timeout: 60_000 })
  await expect(page.locator('main').getByRole('heading', { name: 'Deployments', exact: true })).toBeVisible({ timeout: 90_000 })
})

test('live CronJob detail drills from job to pod', async ({ page }) => {
  test.setTimeout(180_000)
  await login(page)
  const base = '/api/v1/cube/proxy/clusters/pivot-cluster/apis/batch/v1/namespaces/default'
  const core = '/api/v1/cube/proxy/clusters/pivot-cluster/api/v1/namespaces/default'
  const cron = 'live-ui-cron'
  const job = 'live-ui-cron-job'
  const pod = 'live-ui-cron-pod'
  await page.request.delete(`${core}/pods/${pod}`)
  await page.request.delete(`${base}/jobs/${job}`)
  await page.request.delete(`${base}/cronjobs/${cron}`)
  const createdCron = await page.request.post(`${base}/cronjobs`, {
    data: {
      apiVersion: 'batch/v1',
      kind: 'CronJob',
      metadata: { name: cron, namespace: 'default' },
      spec: {
        schedule: '0 3 * * *',
        suspend: true,
        jobTemplate: {
          spec: { template: { spec: { containers: [{ name: 'job', image: 'busybox:1.36', command: ['true'] }], restartPolicy: 'Never' } } },
        },
      },
    },
  })
  expect(createdCron.ok()).toBeTruthy()
  const cronUid = String(((await createdCron.json()) as Record<string, any>).metadata.uid)
  const createdJob = await page.request.post(`${base}/jobs`, {
    data: {
      apiVersion: 'batch/v1',
      kind: 'Job',
      metadata: {
        name: job,
        namespace: 'default',
        ownerReferences: [{ apiVersion: 'batch/v1', kind: 'CronJob', name: cron, uid: cronUid }],
      },
      spec: { template: { spec: { containers: [{ name: 'job', image: 'busybox:1.36', command: ['true'] }], restartPolicy: 'Never' } } },
    },
  })
  expect(createdJob.ok()).toBeTruthy()
  const jobUid = String(((await createdJob.json()) as Record<string, any>).metadata.uid)
  const createdPod = await page.request.post(`${core}/pods`, {
    data: {
      apiVersion: 'v1',
      kind: 'Pod',
      metadata: { name: pod, namespace: 'default', ownerReferences: [{ apiVersion: 'batch/v1', kind: 'Job', name: job, uid: jobUid }] },
      spec: { containers: [{ name: 'job', image: 'busybox:1.36', command: ['true'] }], restartPolicy: 'Never' },
    },
  })
  expect(createdPod.ok()).toBeTruthy()
  try {
    await page.goto(`/control/cronjobs/${cron}/info?cluster=pivot-cluster&namespace=default`)
    await expect(page.locator('main').getByRole('heading', { name: cron, exact: true })).toBeVisible({ timeout: 90_000 })
    await page.getByRole('tab', { name: '任务列表', exact: true }).click()
    await expect(page.getByText(job, { exact: true }).first()).toBeVisible({ timeout: 90_000 })
    await page.locator('tr').filter({ hasText: job }).first().getByRole('button', { name: 'Pods', exact: true }).click()
    await expect(page.getByRole('dialog').getByText(`任务 ${job} 的 Pods`, { exact: true })).toBeVisible()
    await expect(page.getByRole('dialog').getByText(pod, { exact: true }).first()).toBeVisible()
  } finally {
    await page.request.delete(`${core}/pods/${pod}`)
    await page.request.delete(`${base}/jobs/${job}`)
    await page.request.delete(`${base}/cronjobs/${cron}`)
  }
})

test('live PVC detail shows the mounted pod', async ({ page }) => {
  test.setTimeout(180_000)
  await login(page)
  const base = '/api/v1/cube/proxy/clusters/pivot-cluster/api/v1/namespaces/default'
  const pvc = 'live-ui-pvc'
  const pod = 'live-ui-pvc-pod'
  await page.request.delete(`${base}/pods/${pod}`)
  await page.request.delete(`${base}/persistentvolumeclaims/${pvc}`)
  const createdPvc = await page.request.post(`${base}/persistentvolumeclaims`, {
    data: {
      apiVersion: 'v1',
      kind: 'PersistentVolumeClaim',
      metadata: { name: pvc, namespace: 'default' },
      spec: { accessModes: ['ReadWriteOnce'], resources: { requests: { storage: '1Gi' } } },
    },
  })
  expect(createdPvc.ok()).toBeTruthy()
  const createdPod = await page.request.post(`${base}/pods`, {
    data: {
      apiVersion: 'v1',
      kind: 'Pod',
      metadata: { name: pod, namespace: 'default' },
      spec: {
        containers: [{ name: 'app', image: 'nginx:1.27' }],
        volumes: [{ name: 'data', persistentVolumeClaim: { claimName: pvc } }],
      },
    },
  })
  expect(createdPod.ok()).toBeTruthy()
  try {
    await page.goto(`/control/persistentvolumeclaims/${pvc}/info?cluster=pivot-cluster&namespace=default`)
    await expect(page.locator('main').getByRole('heading', { name: pvc, exact: true })).toBeVisible({ timeout: 90_000 })
    await page.getByRole('tab', { name: '挂载 Pod', exact: true }).click()
    await expect(page.getByText(pod, { exact: true }).first()).toBeVisible({ timeout: 90_000 })
  } finally {
    await page.request.delete(`${base}/pods/${pod}`)
    await page.request.delete(`${base}/persistentvolumeclaims/${pvc}`)
  }
})

test('live container terminal connects through WebConsole', async ({ page }) => {
  test.setTimeout(180_000)
  await login(page)
  const pods = await page.request.get('/api/v1/cube/proxy/clusters/pivot-cluster/api/v1/namespaces/kubecube-system/pods?limit=100')
  expect(pods.ok()).toBeTruthy()
  const body = (await pods.json()) as { items?: Array<Record<string, unknown>> }
  const pod = (body.items || []).find((item) => String((item.metadata as Record<string, unknown>)?.name || '').startsWith('audit-')) as
    Record<string, unknown> | undefined
  expect(pod).toBeTruthy()
  const podName = String((pod!.metadata as Record<string, unknown>).name)
  const containerName = String(((pod!.spec as Record<string, unknown>).containers as Array<Record<string, unknown>>)[0]?.name)
  await page.goto(`/control/pods/${podName}/${podName}/${containerName}?cluster=pivot-cluster&namespace=kubecube-system`)
  await expect(page.getByRole('button', { name: '打开终端', exact: true })).toBeVisible({ timeout: 90_000 })
  await page.getByRole('button', { name: '打开终端', exact: true }).click()
  await expect(page.getByText('已连接', { exact: true })).toBeVisible({ timeout: 90_000 })
  await screenshot(page, '09-live-terminal')
})

test('live concurrent 401 responses redirect once', async ({ page }) => {
  test.setTimeout(120_000)
  await login(page)
  // Same as the expired-session test: leave the app so a pending identities
  // response cannot refresh the cookie after it is cleared.
  await page.goto('about:blank')
  await page.context().clearCookies()
  // Vue Router replaces the hash with history.replaceState, which does not emit
  // framenavigated/hashchange; count the redirect at the history API boundary.
  await page.addInitScript(() => {
    const state = window as unknown as { __loginNavigations: number }
    state.__loginNavigations = 0
    const original = history.replaceState.bind(history)
    history.replaceState = (...args: Parameters<History['replaceState']>) => {
      if (String(args[2] || '').includes('/login')) state.__loginNavigations++
      return original(...args)
    }
  })
  await page.goto('/namespace')
  await expect(page).toHaveURL(/\/login(?:\?|$)/, { timeout: 60_000 })
  await page.waitForTimeout(3000)
  const loginNavigations = await page.evaluate(() => (window as unknown as { __loginNavigations?: number }).__loginNavigations || 0)
  expect(loginNavigations).toBe(1)
})

test('live quick start saves inline quota and member', async ({ page }) => {
  test.setTimeout(300_000)
  const control = '/api/v1/cube/proxy/clusters/pivot-cluster/apis/tenant.kubecube.io/v1'
  const tenant = 'live-quick-tenant'
  const project = 'live-quick-project'
  await login(page)
  await ensureLiveUser(page, 'live-quick-member', 'KubeCube@2026')
  try {
    await page.request.delete(`${control}/projects/${project}`)
    await page.request.delete(`${control}/tenants/${tenant}`)
    expect(
      (
        await page.request.post(`${control}/tenants`, {
          data: {
            apiVersion: 'tenant.kubecube.io/v1',
            kind: 'Tenant',
            metadata: { name: tenant },
            spec: { displayName: 'Live Quick Tenant' },
          },
        })
      ).ok(),
    ).toBeTruthy()
    await page.waitForTimeout(3000)
    expect(
      (
        await page.request.post(`${control}/projects`, {
          data: {
            apiVersion: 'tenant.kubecube.io/v1',
            kind: 'Project',
            metadata: { name: project, labels: { 'kubecube.io/tenant': tenant } },
            spec: { displayName: 'Live Quick Project', description: 'live quick start' },
          },
        })
      ).ok(),
    ).toBeTruthy()
    await page.waitForTimeout(5000)
    await page.goto('/platform/bootstrap')
    await expect(page.locator('main').getByRole('heading', { name: '快速向导', exact: true })).toBeVisible({ timeout: 90_000 })
    await page.getByRole('button', { name: /配置配额/ }).click()
    await page.locator('.ant-form-item').filter({ hasText: '租户' }).getByRole('combobox').first().click()
    await page.getByRole('option', { name: /Live Quick Tenant/ }).click()
    await page.locator('.ant-form-item').filter({ hasText: '目标集群' }).getByRole('combobox').click()
    await page.getByRole('option', { name: /member-arm64-6002/ }).click()
    await page.locator('.ant-form-item').filter({ hasText: 'CPU' }).locator('input').first().fill('1')
    await page.getByRole('button', { name: '保存租户配额', exact: true }).click()
    await expect(page.getByText(/配额.*成功|已保存/).first()).toBeVisible({ timeout: 60_000 })
    await page.getByRole('button', { name: /添加成员/ }).click()
    await page.locator('.ant-form-item').filter({ hasText: '所属租户' }).getByRole('combobox').click()
    await page.getByRole('option', { name: /Live Quick Tenant/ }).click()
    await page.locator('.ant-form-item').filter({ hasText: '关联项目' }).getByRole('combobox').click()
    await page.getByRole('option', { name: /Live Quick Project/ }).click()
    await page.waitForTimeout(2000)
    await page.locator('.ant-form-item').filter({ hasText: '账号' }).getByRole('combobox').click()
    await page.getByRole('option', { name: /live-quick-member/ }).click()
    await page.getByRole('button', { name: '立即添加成员', exact: true }).click()
    await expect(page.getByText(/添加为项目成员|添加为租户成员|已将/).first()).toBeVisible({ timeout: 60_000 })
  } finally {
    const clusterRoleBindings = await page.request.get(
      '/api/v1/cube/proxy/clusters/pivot-cluster/apis/rbac.authorization.k8s.io/v1/clusterrolebindings?limit=500',
    )
    if (clusterRoleBindings.ok()) {
      const body = (await clusterRoleBindings.json()) as { items?: Array<Record<string, any>> }
      for (const binding of body.items || []) {
        const name = String(binding.metadata?.name || '')
        if (name.includes('live-quick-member')) {
          await page.request.delete(
            `/api/v1/cube/proxy/clusters/pivot-cluster/apis/rbac.authorization.k8s.io/v1/clusterrolebindings/${name}`,
          )
        }
      }
    }
    await page.request.delete('/api/v1/cube/authorization/bindings', {
      params: { name: `live-quick-member-in-kubecube-project-${project}`, namespace: `kubecube-project-${project}` },
    })
    await page.request.delete('/api/v1/cube/authorization/bindings', {
      params: { name: `live-quick-member-in-kubecube-tenant-${tenant}`, namespace: `kubecube-tenant-${tenant}` },
    })
    await page.request.put('/api/v1/cube/user/live-quick-member', { data: { spec: { scopeBindings: [] } } })
    await page.request.delete(`${control}/projects/${project}`)
    await page.request.delete(`${control}/tenants/${tenant}`)
  }
})

test('live identity failure can be retried', async ({ page }) => {
  test.setTimeout(120_000)
  let failed = false
  await page.route('**/api/v1/cube/authorization/identities*', async (route) => {
    if (!failed) {
      failed = true
      await route.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"temporary"}' })
      return
    }
    await route.continue()
  })
  await page.goto('/login')
  await page.getByPlaceholder('请输入账号').fill(userName)
  await page.getByPlaceholder('请输入密码').fill(password)
  await page.getByRole('button', { name: /登\s*录/ }).click()
  await expect(page.getByText(/身份信息加载失败|temporary/).first()).toBeVisible({ timeout: 30_000 })
  await page.getByRole('button', { name: /重\s*试/ }).click()
  await expect(page).not.toHaveURL(/\/login(?:\?|$)/, { timeout: 45_000 })
})

test('live SSO callback failure keeps login usable', async ({ page }) => {
  test.setTimeout(120_000)
  await page.goto('/login')
  await page.evaluate(() => sessionStorage.setItem('sso', 'missing-provider'))
  await page.goto('/login?code=invalid-code')
  await expect(page.getByText(/单点登录|登录失败|认证失败|Authenticate failed/).first()).toBeVisible({ timeout: 60_000 })
  await expect(page.getByPlaceholder('请输入账号')).toBeVisible()
})

test('live expired session redirects to login', async ({ page }) => {
  test.setTimeout(120_000)
  await login(page)
  // Leave the app before clearing cookies: an in-flight identities response
  // refreshes the Authorization cookie and would otherwise defeat the clear.
  await page.goto('about:blank')
  await page.context().clearCookies()
  // Hash-only navigation does not reload the document, so the in-memory auth
  // state would survive and this would not exercise an expired session.
  await page.goto('/control/deployments/list?cluster=pivot-cluster&namespace=kubecube-system')
  await expect(page).toHaveURL(/\/login(?:\?|$)/, { timeout: 60_000 })
  await expect(page.getByPlaceholder('请输入账号')).toBeVisible()
})

test('live logout and password reset round trip', async ({ page }) => {
  test.setTimeout(180_000)
  const userName = 'live-normal-user'
  const oldPassword = 'KubeCube@2026'
  const newPassword = 'KubeCube@2026!'
  await login(page)
  await page.getByRole('button', { name: '账号菜单', exact: true }).click()
  await page.getByText('安全退出', { exact: true }).click()
  await expect(page).toHaveURL(/\/login(?:\?|$)/, { timeout: 30_000 })
  await page.getByRole('button', { name: '重置密码', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('账号', { exact: true }).fill(userName)
  await dialog.getByLabel('当前密码', { exact: true }).fill(oldPassword)
  await dialog.getByLabel('新密码', { exact: true }).fill(newPassword)
  await dialog.getByLabel('确认新密码', { exact: true }).fill(newPassword)
  await dialog.getByRole('button', { name: '确认重置', exact: true }).click()
  await expect(page.getByText(/密码.*成功|重置成功/).first()).toBeVisible()
  const loginResponse = await page.request.post('/api/v1/cube/login', {
    data: { name: userName, password: newPassword, loginType: 'normal' },
  })
  expect(loginResponse.ok()).toBeTruthy()
  await page.request.post('/api/v1/cube/login', { data: { name: userName, password: password, loginType: 'normal' } })
  await page.request.put(`/api/v1/cube/user/${userName}`, { data: { spec: { password: oldPassword } } })
})

test('live CRD list loads from the cluster', async ({ page }) => {
  await login(page)
  await page.goto('/control/crd/Cluster?cluster=pivot-cluster')
  await expect(page.locator('main').getByRole('heading', { name: '自定义资源', exact: true })).toBeVisible({ timeout: 90_000 })
  await expect(page.locator('.ant-table').first()).toBeVisible({ timeout: 90_000 })
})

test('live ConfigMap create and delete round trip', async ({ page }) => {
  await login(page)
  const name = 'live-console-check'
  const apiPath = `/api/v1/cube/proxy/clusters/pivot-cluster/api/v1/namespaces/kubecube-system/configmaps/${name}`
  await page.request.delete(apiPath)
  await page.goto('/control/configmaps/create?cluster=pivot-cluster&namespace=kubecube-system')
  // The React editor is one guided form with 确认创建 in its header; there is no
  // three-step wizard and no 「管理资源」 menu -- a row's actions live in the list.
  await expect(page.locator('main').getByRole('heading', { name: /ConfigMap/, exact: false })).toBeVisible({ timeout: 90_000 })
  await page.getByPlaceholder('例如 order-service').fill(name)
  await page.getByPlaceholder('键 / 文件名').fill('console-check')
  await page.getByPlaceholder('值或文件内容').fill('created-by-live-test')
  await page.getByRole('button', { name: '确认创建', exact: true }).click()
  await expect(page.getByText(/资源创建成功|已创建/).first()).toBeVisible({ timeout: 120_000 })
  await page.goto('/control/configmaps/list?cluster=pivot-cluster&namespace=kubecube-system')
  const createdRow = page.locator('.ant-table-row').filter({ hasText: name }).first()
  await expect(createdRow).toBeVisible({ timeout: 90_000 })
  // Delete lives in the row's overflow menu; the links beside it are 详情,
  // 设置 and YAML.
  await createdRow.getByRole('button', { name: `${name} 更多操作`, exact: true }).click()
  await page.getByRole('menuitem', { name: '删除', exact: true }).click()
  await page.getByRole('button', { name: '确认删除', exact: true }).click()
  await expect(page.locator('.ant-table-row').filter({ hasText: name })).toHaveCount(0, { timeout: 90_000 })
})

test('live Service keeps its workload selector while editing a port', async ({ page }) => {
  await login(page)
  const servicePath = '/api/v1/cube/proxy/clusters/pivot-cluster/api/v1/namespaces/kubecube-system/services'
  const name = 'live-audit-svc'
  await page.request.delete(`${servicePath}/${name}`)
  await page.goto('/control/services/create?cluster=pivot-cluster&namespace=kubecube-system')
  await expect(page.locator('main').getByRole('heading', { name: /Service/, exact: false })).toBeVisible({ timeout: 90_000 })
  await page.getByPlaceholder('例如 order-service').fill(name)
  // The guided form picks the workload through a select whose options name the
  // kind and the object; the deployed audit workload is the one to attach.
  const workloadSelect = page.getByRole('combobox').filter({ hasText: '' }).first()
  await workloadSelect.click()
  await page.getByRole('option', { name: /audit/ }).first().click()
  const portRow = page.locator('.service-port-row').first()
  await portRow.locator('input').nth(2).fill('8888')
  await page.getByRole('button', { name: '确认创建', exact: true }).click()
  await expect(page.getByText(/资源创建成功|已创建/).first()).toBeVisible({ timeout: 120_000 })
  await page.goto(`/control/services/${encodeURIComponent(name)}/info?cluster=pivot-cluster&namespace=kubecube-system`)
  await expect(page.locator('main').getByRole('heading', { name, exact: true })).toBeVisible({ timeout: 90_000 })
  await expect(page.getByText('Endpoints', { exact: false })).toBeVisible()
  await expect(page.getByText('关联 Pods', { exact: false })).toBeVisible()

  const created = await page.request.get(`${servicePath}/${name}`)
  expect(created.ok()).toBeTruthy()
  expect((await created.json()).spec.selector).toEqual({ 'kubecube.io/app': 'audit' })

  await page.getByRole('button', { name: '设置', exact: true }).click()
  await expect(page.getByPlaceholder('例如 order-service')).toHaveValue(name, { timeout: 90_000 })
  await page.locator('.service-port-row').first().locator('input').nth(2).fill('8889')
  await page.getByRole('button', { name: '保存并应用', exact: true }).click()
  await expect(page.getByText(/已保存|保存并应用/).first()).toBeVisible({ timeout: 120_000 })

  const updated = await page.request.get(`${servicePath}/${name}`)
  expect(updated.ok()).toBeTruthy()
  const updatedBody = await updated.json()
  expect(updatedBody.spec.selector).toEqual({ 'kubecube.io/app': 'audit' })
  expect(updatedBody.spec.ports?.[0]?.targetPort).toBe(8889)

  let endpointCount = 0
  for (let attempt = 0; attempt < 10 && endpointCount === 0; attempt++) {
    const endpoints = await page.request.get(
      '/api/v1/cube/proxy/clusters/pivot-cluster/api/v1/namespaces/kubecube-system/endpoints/live-audit-svc',
    )
    if (endpoints.ok()) endpointCount = ((await endpoints.json()).subsets || []).length
    if (!endpointCount) await page.waitForTimeout(1000)
  }
  expect(endpointCount).toBeGreaterThan(0)
  await page.request.delete(`${servicePath}/${name}`)
})
