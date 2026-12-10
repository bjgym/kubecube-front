import { mkdir } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'

const pageErrors = new WeakMap<Page, string[]>()
const scope = 'tenant=digital-retail&project=online-business&cluster=production-shanghai&namespace=online-shop'

test.beforeEach(async ({ page }) => {
  const errors: string[] = []
  pageErrors.set(page, errors)
  page.on('pageerror', (error) => errors.push(error.message))
  await page.addInitScript(() => {
    if (location.protocol.startsWith('http')) localStorage.setItem('kubecube-cordis.locale', 'zh-Hans')
  })
})

test.afterEach(async ({ page }) => {
  expect(pageErrors.get(page), 'the console must not throw an uncaught rendering or routing error').toEqual([])
})

async function screenshot(page: Page, name: string) {
  await mkdir('artifacts', { recursive: true })
  await page.screenshot({ path: `artifacts/${name}.png`, fullPage: true })
}

async function login(page: Page, next = '/namespace') {
  await page.goto(`/login?next=${encodeURIComponent(next)}`)
  await page.getByPlaceholder('请输入账号').fill('admin')
  await page.getByPlaceholder('请输入密码').fill('Admin@12345')
  await page.getByRole('button', { name: /登\s*录/ }).click()
  await expect(page).not.toHaveURL(/\/login/, { timeout: 20_000 })
  await expect(page.url()).not.toContain('#')
}

async function chooseScope(page: Page, label: string, option: string | RegExp) {
  await page.locator('.scope-select').filter({ hasText: label }).getByRole('combobox').click()
  const dropdown = page.locator('.ant-select-dropdown:visible')
  await expect(dropdown).toBeVisible()
  await dropdown.locator('.ant-select-item-option-content').filter({ hasText: option }).click()
}

async function installExtensionRoutes(page: Page) {
  const json = (data: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(data) })
  const coverage = {
    status: 'complete',
    scope: 'cluster',
    pairScope: 'cluster',
    supportedPolicyKinds: ['NetworkPolicy'],
    unsupportedPolicyKinds: [],
    apiStates: [{ resource: 'NetworkPolicy', state: 'present' }],
    policyProfile: { name: 'mock', state: 'verified', evidence: ['mock fixture'] },
    endpointModel: { source: 'mock', mixed: false, hostNetwork: 'none' },
    missingInputs: [],
    engineWarnings: [],
    intraWorkload: 'modeled',
    derived: true,
    writeEligible: true,
  }

  await page.route('**/api/v1/agentenv/**', (route) => route.fulfill(json({ items: [], total: 0 })))
  await page.route('**/api/v1/netmgmt/**', (route) => route.fulfill(json({ items: [], total: 0 })))
  await page.route('**/api/v1/netmgmt/v1/clusters/*/namespaces*', (route) =>
    route.fulfill(json({ items: ['online-shop', 'shop-staging'], total: 2 })),
  )
  await page.route('**/api/v1/netmgmt/v1/clusters/*/graph*', (route) =>
    route.fulfill(
      json({
        scope: 'cluster',
        pairScope: 'cluster',
        nodes: [
          {
            workload: { kind: 'Deployment', namespace: 'online-shop', name: 'shop-web' },
            namespace: 'online-shop',
            kind: 'Deployment',
            replicas: 6,
          },
        ],
        edges: [],
        denied: [],
        coverage,
      }),
    ),
  )
}

test('login, redirect guard, History API shell geometry and logout', async ({ page }) => {
  await page.goto('/login?next=%2Fnamespace')
  await expect(page.getByPlaceholder('请输入账号')).toBeVisible()
  await page.getByPlaceholder('请输入账号').fill('admin')
  await page.getByPlaceholder('请输入密码').fill('Admin@12345')
  await page.getByRole('button', { name: /登\s*录/ }).click()
  await expect(page).toHaveURL(/\/namespace/)
  await expect(page.url()).not.toContain('#')

  const geometry = await page.locator('[data-testid=page-shell]').evaluate((shell) => {
    const style = getComputedStyle(shell)
    const header = getComputedStyle(shell.querySelector('.shell-header')!)
    return { columns: style.gridTemplateColumns, rows: style.gridTemplateRows, headerHeight: header.height }
  })
  expect(geometry.columns.split(' ')).toEqual(['64px', '240px', expect.any(String)])
  expect(geometry.rows.startsWith('44px')).toBe(true)
  expect(geometry.headerHeight).toBe('44px')

  await page.locator('.header-account-button').click()
  await page.getByText('安全退出', { exact: true }).click()
  await expect(page).toHaveURL(/\/login/)
  await expect(page.url()).not.toContain('#')
})

test('login rejects an external next target and protected routes redirect to login first', async ({ page, baseURL }) => {
  const protectedPath = `/control/deployments/list?${scope}`
  await page.goto(protectedPath)
  await expect(page).toHaveURL(/\/login\?next=/)
  await page.getByPlaceholder('请输入账号').fill('admin')
  await page.getByPlaceholder('请输入密码').fill('Admin@12345')
  await page.getByRole('button', { name: /登\s*录/ }).click()
  await expect(page.getByRole('heading', { name: 'Deployments', exact: true }).first()).toBeVisible()

  await page.locator('.header-account-button').click()
  await page.getByText('安全退出', { exact: true }).click()
  await expect(page).toHaveURL(/\/login/)

  await page.goto('/login?next=//evil.example.com/steal')
  await page.getByPlaceholder('请输入账号').fill('admin')
  await page.getByPlaceholder('请输入密码').fill('Admin@12345')
  await page.getByRole('button', { name: /登\s*录/ }).click()
  await expect(page).not.toHaveURL(/evil\.example\.com/)
  expect(new URL(page.url()).host).toBe(new URL(baseURL ?? 'http://127.0.0.1:4330').host)
})

test('workspace overview and four-level ScopeBar switches use History API URLs', async ({ page }) => {
  await login(page)
  await expect(page.getByRole('heading', { name: '空间总览', exact: true }).first()).toBeVisible()
  await expect(page.locator('.scope-select')).toHaveCount(4)
  await expect(page.getByRole('heading', { name: '可见空间', exact: true })).toBeVisible()
  await expect(page.getByText('online-shop').first()).toBeVisible()

  await chooseScope(page, '租户', '数据与智能中心')
  await expect(page).toHaveURL(/tenant=data-ai/)
  await chooseScope(page, '租户', '数字零售事业部')
  await expect(page).toHaveURL(/tenant=digital-retail/)

  await chooseScope(page, '项目', '用户增长')
  await expect(page).toHaveURL(/project=customer-growth/)
  await chooseScope(page, '项目', '线上业务')
  await expect(page).toHaveURL(/project=online-business/)

  await chooseScope(page, '集群', '预发集群 · 杭州')
  await expect(page).toHaveURL(/cluster=staging-hangzhou/)
  await chooseScope(page, '空间', 'shop-staging')
  await expect(page).toHaveURL(/namespace=shop-staging/)
  await expect(page.url()).not.toContain('#')
  await screenshot(page, 'workspace-history-scope')
})

test('workloads list, create, detail, YAML editor, YAML composer and CRD pages', async ({ page }) => {
  await login(page, `/control/deployments/list?${scope}`)
  await expect(page.getByRole('heading', { name: 'Deployments', exact: true }).first()).toBeVisible()
  const row = page.locator('tr').filter({ hasText: 'shop-web' }).first()
  await expect(row).toBeVisible()
  await row.getByRole('button', { name: '详情', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'shop-web', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: '容器', exact: true })).toBeVisible()

  await page.getByRole('button', { name: 'YAML', exact: true }).click()
  await expect(page.getByRole('dialog')).toContainText('shop-web')
  await expect(page.locator('.monaco-editor').first()).toBeVisible()
  await page.keyboard.press('Escape')

  await page.goto(`/control/deployments/create?${scope}`)
  await expect(page.getByRole('heading', { name: '部署应用', exact: true })).toBeVisible()
  await expect(page.getByPlaceholder('例如 order-service')).toHaveValue('example-app')

  await page.goto(`/control/deployments/list?${scope}`)
  const cloud = page.locator('.shell-sidebar').getByRole('button', { name: '云环境', exact: true })
  await expect(cloud).toHaveAttribute('aria-expanded', 'false')
  await cloud.click()
  await page.locator('.shell-sidebar').getByRole('button', { name: 'YAML 编排', exact: true }).click()
  await expect(page.getByRole('dialog').filter({ hasText: 'YAML 编排' })).toBeVisible()
  await expect(page.getByText('目标集群：production-shanghai', { exact: false })).toBeVisible()
  await expect(page.getByLabel('YAML 编排编辑器')).toBeVisible()
  await page.keyboard.press('Escape')

  await page.goto(`/control/crd/Cluster?${scope}`)
  await expect(page.getByRole('heading', { name: '自定义资源', exact: true }).first()).toBeVisible()
  await expect(page.getByText('widgets.cube.kubecube.io', { exact: false }).first()).toBeVisible()
})

test('Pod detail opens the CloudShell drawer with the selected container', async ({ page }) => {
  await login(page, `/control/pods/shop-web-00-x7d9f/info?${scope}`)
  await expect(page.getByRole('heading', { name: 'shop-web-00-x7d9f', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'app', exact: true }).click()
  await page.getByRole('button', { name: '打开终端', exact: true }).click()
  await expect(page.getByText('容器终端', { exact: true }).first()).toBeVisible()
  await expect(page.getByRole('dialog')).toContainText('production-shanghai')
  await expect(page.getByRole('dialog')).toContainText('online-shop')
})

test('platform administration, audit, monitoring and log search pages render', async ({ page }) => {
  await login(page)

  const pages: Array<[string, string]> = [
    ['/platform/user/list', '用户管理'],
    ['/platform/role/platform', '角色管理'],
    ['/platform/tenant/tenant', '租户与项目'],
    ['/platform/member', '成员管理'],
    ['/platform/cluster/list', '集群管理'],
    ['/platform/audit', '操作审计'],
    ['/platform/monitor/list', '组件监控'],
    ['/control/dashboard', '资源监控'],
    ['/control/lens/normal', '日志查询'],
  ]
  for (const [path, heading] of pages) {
    await page.goto(`${path}?${scope}`)
    await expect(page.getByRole('heading', { name: heading, exact: true }).first()).toBeVisible()
    expect(page.url()).not.toContain('#')
    if (path === '/platform/tenant/tenant') {
      await expect(page.getByRole('tab', { name: '成员管理', exact: true })).toHaveCount(0)
      await expect(page.getByRole('tab', { name: '项目管理', exact: true })).toBeVisible()
    }
    if (path === '/platform/member') {
      // The member page carries the full lifecycle: a row can have its role
      // changed, its account disabled and its binding removed, and the account
      // state it shows is the account's, not a per-scope flag.
      await expect(page.getByRole('columnheader', { name: '账号状态', exact: true })).toBeVisible()
      await expect(page.getByRole('button', { name: '修改角色', exact: true }).first()).toBeVisible()
      await expect(page.getByRole('button', { name: /禁用账号|启用账号/, exact: true }).first()).toBeVisible()
      await expect(page.getByRole('button', { name: '移除成员', exact: true }).first()).toBeVisible()
    }
  }

  await expect(page.getByRole('heading', { name: '日志查询', exact: true }).first()).toBeVisible()
  await expect(page.getByRole('button', { name: '检索', exact: true })).toBeVisible()
  await screenshot(page, 'platform-and-observability')
})

test('netmgmt renders standalone and as the Cluster Detail network tab', async ({ page }) => {
  await installExtensionRoutes(page)
  await login(page, `/control/netmgmt?${scope}`)
  await expect(page.getByTestId('netmgmt-console')).toBeVisible()
  await expect(page.getByTestId('graph-view')).toBeVisible()
  await expect(page.getByText('工作负载 1', { exact: true })).toBeVisible()

  await page.goto(`/platform/cluster/production-shanghai/info?${scope}`)
  await expect(page.getByRole('heading', { name: /production-shanghai/ })).toBeVisible()
  await page.getByRole('tab', { name: '网络管理', exact: true }).click()
  await expect(page.getByTestId('netmgmt-console')).toBeVisible()
  await expect(page.getByText('集群 production-shanghai', { exact: true })).toBeVisible()
})

test('agentenv restores a deleted environment', async ({ page }) => {
  await installExtensionRoutes(page)
  const environment = {
    id: 'env-deleted',
    name: 'deleted-env',
    template_id: 1,
    cluster: 'production-shanghai',
    namespace: 'online-shop',
    isolation_mode: 'space_shared',
    owner_user: 'admin',
    status: 'deleted',
    exposed_endpoints: [],
    resource_refs: [],
    expires_at: '2026-12-05T12:00:00Z',
    created_at: '2026-12-05T08:00:00Z',
    updated_at: '2026-12-05T09:00:00Z',
  }
  let restored = false
  await page.route('**/api/v1/agentenv/**', (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (request.method() === 'POST' && url.pathname.endsWith('/v1/environments/env-deleted/restore')) {
      restored = true
      return route.fulfill({
        status: 202,
        contentType: 'application/json',
        body: JSON.stringify({ ...environment, status: 'seeding' }),
      })
    }
    if (request.method() === 'GET' && url.pathname.endsWith('/v1/environments')) {
      const items =
        restored || url.searchParams.get('include_deleted') === 'true' ? [{ ...environment, status: restored ? 'seeding' : 'deleted' }] : []
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items, total: items.length }) })
    }
    return route.fallback()
  })

  await login(page, `/control/agentenv/environments?${scope}`)
  await page.getByRole('checkbox', { name: '显示已删除', exact: true }).check()
  const row = page.getByRole('row').filter({ hasText: 'deleted-env' })
  await expect(row).toBeVisible()
  await row.getByRole('button', { name: '恢复', exact: true }).click()
  await page
    .getByRole('tooltip')
    .getByRole('button', { name: /恢\s*复/ })
    .click()
  await expect(row).toContainText('seeding')
  await expect(row.getByRole('button', { name: /销\s*毁/ })).toBeVisible()
})

test('cloud environment groups core menus and collapses independently', async ({ page }) => {
  await installExtensionRoutes(page)
  await login(page, `/control/deployments/list?${scope}`)
  const sidebar = page.locator('.shell-sidebar')
  const cloud = sidebar.getByRole('button', { name: '云环境', exact: true })
  const childLabels = ['工作负载', '服务与发现', '存储声明', '配置中心', 'YAML 编排', '自定义资源', 'Cloud Shell']

  await expect(cloud).toBeVisible()
  await expect(cloud).toHaveAttribute('aria-expanded', 'false')
  const agentenv = sidebar.getByRole('button', { name: '智能体环境', exact: true })
  await expect(agentenv).toBeVisible()
  await expect(agentenv).toHaveAttribute('aria-expanded', 'false')
  for (const label of childLabels) await expect(sidebar.getByText(label, { exact: true })).toHaveCount(0)

  await cloud.click()
  await expect(cloud).toHaveAttribute('aria-expanded', 'true')
  for (const label of childLabels) await expect(sidebar.getByText(label, { exact: true })).toBeVisible()
  const cloudPadding = await cloud.evaluate((element) => getComputedStyle(element).paddingLeft)
  const agentenvPadding = await agentenv.evaluate((element) => getComputedStyle(element).paddingLeft)
  const workloadPadding = await sidebar
    .getByRole('button', { name: '工作负载', exact: true })
    .evaluate((element) => getComputedStyle(element).paddingLeft)
  const pvcPadding = await sidebar
    .getByRole('button', { name: '存储声明', exact: true })
    .evaluate((element) => getComputedStyle(element).paddingLeft)
  expect(cloudPadding).toBe(agentenvPadding)
  expect(workloadPadding).toBe(pvcPadding)

  await cloud.click()
  for (const label of childLabels) await expect(sidebar.getByText(label, { exact: true })).toHaveCount(0)
  await agentenv.click()
  await expect(agentenv).toHaveAttribute('aria-expanded', 'true')
  await expect(cloud).toHaveAttribute('aria-expanded', 'false')
  for (const label of childLabels) await expect(sidebar.getByText(label, { exact: true })).toHaveCount(0)

  await cloud.click()
  for (const label of childLabels) await expect(sidebar.getByText(label, { exact: true })).toBeVisible()
})

test('plugin console deactivates and restores a non-core plugin and runs a runtime ESM plugin', async ({ page }) => {
  await login(page, `/control/deployments/list?${scope}`)
  await page.getByRole('button', { name: '打开插件控制台', exact: true }).click()
  const panel = page.locator('.plugin-console-panel')
  await expect(panel).toBeVisible()
  await expect(panel.getByText('插件中心', { exact: true })).toBeVisible()

  const netmgmtRow = panel.locator('.plugin-console-row').filter({ hasText: '网络管理' })
  await netmgmtRow.getByRole('switch').click()
  await expect(page.locator('.shell-sidebar').getByText('网络管理', { exact: true })).toHaveCount(0)
  expect(
    await page.evaluate(() => Boolean(window.__kubecube?.ctx.router.resolve('/control/netmgmt'))),
    'the deactivated plugin route must be removed',
  ).toBe(false)
  await netmgmtRow.getByRole('switch').click()
  await expect(page.locator('.shell-sidebar').getByText('网络管理', { exact: true })).toBeVisible()
  expect(
    await page.evaluate(() => Boolean(window.__kubecube?.ctx.router.resolve('/control/netmgmt'))),
    'the reactivated plugin route must be restored',
  ).toBe(true)

  const sidebar = page.locator('.shell-sidebar')
  const baseline = sidebar.getByRole('button', { name: '基准环境', exact: true })
  const agentenv = sidebar.getByRole('button', { name: '智能体环境', exact: true })
  await expect(baseline).toBeVisible()
  await expect(agentenv).toBeVisible()
  const agentenvRow = panel.locator('.plugin-console-row').filter({ hasText: '智能体环境' })
  await agentenvRow.getByRole('switch').click()
  await expect(agentenv).toHaveCount(0)
  await expect(baseline).toBeVisible()
  await agentenvRow.getByRole('switch').click()
  await expect(agentenv).toBeVisible()
  await page.reload()
  await expect(baseline).toBeVisible()
  await expect(agentenv).toBeVisible()
  await page.getByRole('button', { name: '打开插件控制台', exact: true }).click()
  await expect(panel).toBeVisible()

  await page.getByLabel('运行时插件 URL').press('Enter')
  await expect(page.getByRole('button', { name: 'Hello KubeCube', exact: true })).toBeVisible()
  await expect(panel.getByTitle('hello-kubecube', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Hello KubeCube', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Hello KubeCube', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: '打开插件控制台', exact: true }).click()
  await expect(panel).toBeVisible()
  await panel
    .locator('.plugin-console-row')
    .filter({ hasText: 'hello-kubecube' })
    .getByRole('button', { name: /卸\s*载/ })
    .click()
  await expect(panel.getByText('暂无运行时插件。', { exact: true })).toBeVisible()
})

test('mobile workspace remains inside the viewport and exposes the four scope levels', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await login(page)
  await page.goto(`/namespace?${scope}`)
  await expect(page.getByRole('heading', { name: '空间总览', exact: true }).first()).toBeVisible()
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  expect(overflow).toBeLessThanOrEqual(1)
  await page.getByRole('button', { name: '当前工作空间', exact: true }).click()
  const drawer = page.getByRole('dialog')
  await expect(drawer.locator('.scope-drawer-field').filter({ hasText: '租户' })).toBeVisible()
  await expect(drawer.locator('.scope-drawer-field').filter({ hasText: '项目' })).toBeVisible()
  await expect(drawer.locator('.scope-drawer-field').filter({ hasText: '集群' })).toBeVisible()
  await expect(drawer.locator('.scope-drawer-field').filter({ hasText: '空间' })).toBeVisible()
})

test('member management can change a role, disable the account and remove the member', async ({ page }) => {
  await login(page, `/platform/member?${scope}`)
  await expect(page.getByRole('heading', { name: '成员管理', exact: true }).first()).toBeVisible()
  await page.getByRole('combobox', { name: '成员范围' }).click()
  await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').filter({ hasText: '项目成员' }).first().click()
  await expect(page.getByRole('columnheader', { name: '所属项目', exact: true })).toBeVisible()

  // Add: the account becomes a member of the chosen project, and the dialog
  // states the scope it will grant into.
  await page.getByRole('button', { name: '添加成员', exact: true }).click()
  const addDialog = page.getByRole('dialog', { name: '添加成员' })
  await expect(addDialog.getByRole('textbox').first()).toHaveValue(/项目 /)
  await addDialog.getByRole('combobox', { name: '成员账号' }).click()
  await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').filter({ hasText: 'li.na' }).first().click()
  await addDialog.getByRole('combobox', { name: '角色' }).click()
  await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').filter({ hasText: 'project-viewer' }).first().click()
  await addDialog.getByRole('button', { name: '确认添加', exact: true }).click()
  await expect(page.getByText('成员添加成功')).toBeVisible()

  // Change role: the backend has no verb that rewrites a binding, so the row is
  // revoked and re-granted; the table must show the new role, not both.
  await page.getByRole('button', { name: '修改角色', exact: true }).first().click()
  const roleDialog = page.getByRole('dialog', { name: '修改成员角色' })
  await expect(roleDialog.getByRole('textbox').nth(2)).toHaveValue('project-viewer')
  await roleDialog.getByRole('combobox', { name: '新角色' }).click()
  await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').filter({ hasText: 'project-admin' }).first().click()
  await roleDialog.getByRole('button', { name: '确认修改', exact: true }).click()
  await expect(page.getByText('成员角色已修改')).toBeVisible()
  await expect(page.locator('tr').filter({ hasText: 'li.na' }).first()).toContainText('project-admin')

  // Disable: an account action, so the confirmation must say it reaches past
  // this project before the page reports the account as disabled.
  await page.getByRole('button', { name: '禁用账号', exact: true }).first().click()
  const disableDialog = page.getByRole('dialog', { name: '禁用账号' })
  await expect(disableDialog).toContainText('这不只影响项目')
  await disableDialog.getByRole('button', { name: '确认禁用', exact: true }).click()
  await expect(page.getByText(/已禁用/)).toBeVisible()
  await expect(page.getByRole('button', { name: '启用账号', exact: true }).first()).toBeVisible()
  await page.getByRole('button', { name: '启用账号', exact: true }).first().click()
  await page.getByRole('dialog', { name: '启用账号' }).getByRole('button', { name: '确认启用', exact: true }).click()
  await expect(page.getByText(/已启用/)).toBeVisible()

  // Remove: the binding is deleted by the name the cluster holds, so the member
  // actually disappears instead of the delete reporting success over a name
  // that never existed.
  await page.getByRole('button', { name: '移除成员', exact: true }).first().click()
  await page.getByRole('button', { name: '确认移除', exact: true }).click()
  await expect(page.getByText('成员已移除')).toBeVisible()
  await expect(page.locator('tr').filter({ hasText: 'li.na' })).toHaveCount(0)

  await screenshot(page, 'member-lifecycle')
})
