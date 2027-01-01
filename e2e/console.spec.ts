import { mkdir } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'

const pageErrors = new WeakMap<Page, string[]>()
const scope = 'tenant=digital-retail&project=online-business&cluster=production-shanghai&namespace=online-shop'
const groupSessionsPath = `/control/agent/sessions?view=group&group=shop-web&${scope}`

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

async function openGroupRules(page: Page) {
  await page.locator('[data-test="open-group-rules"]').click()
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
  await page.route('**/api/v1/netmgmt/v1/clusters/*/namespaces/*/policies', (route) => {
    const match = new URL(route.request().url()).pathname.match(/\/namespaces\/([^/]+)\/policies$/)
    const namespace = match ? decodeURIComponent(match[1]!) : 'unknown'
    const name = namespace === 'online-shop' ? 'web-allow' : 'staging-allow'
    return route.fulfill(
      json({
        items: [
          {
            namespace,
            name,
            uid: `${namespace}-${name}`,
            resourceVersion: '1',
            ruleSummary: { podSelector: 'app=shop-web', policyTypes: ['Ingress'], ingressRuleCount: 1, egressRuleCount: 0 },
          },
        ],
        total: 1,
      }),
    )
  })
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
  await expect(page.locator('.shell-main h1')).toHaveText('空间总览')
  await expect(page.locator('.shell-sidebar-title')).not.toHaveText('空间总览')
  await expect(page.locator('.rail-btn[aria-current=page]')).toBeVisible()

  const firstRail = page.locator('.rail-btn').first()
  await firstRail.focus()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Shift+Tab')
  await expect(firstRail).toBeFocused()
  await expect(firstRail).toHaveCSS('outline-style', 'solid')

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
  // The overview lists spaces across visible clusters and owns its own
  // cluster filter, so the shared bar only offers tenant/project here.
  await expect(page.locator('.scope-select')).toHaveCount(2)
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

  await page.goto(`/control/deployments/list?${scope}`)
  await expect(page.getByRole('heading', { name: 'Deployments', exact: true }).first()).toBeVisible()
  await expect(page.locator('.scope-select')).toHaveCount(4)
  await chooseScope(page, '集群', '预发集群 · 杭州')
  await expect(page).toHaveURL(/cluster=staging-hangzhou/)
  await chooseScope(page, '空间', 'shop-staging')
  await expect(page).toHaveURL(/namespace=shop-staging/)
  await expect(page.url()).not.toContain('#')
  await screenshot(page, 'workspace-history-scope')

  await chooseScope(page, '空间', '全部空间')
  await expect(page).toHaveURL(/namespace=__all__/)
  await expect(page.locator('.scope-select').filter({ hasText: '空间' })).toContainText('全部空间')

  await page.reload()
  await expect(page.getByRole('heading', { name: 'Deployments', exact: true }).first()).toBeVisible()
  await expect(page.locator('.scope-select').filter({ hasText: '空间' })).toContainText('全部空间')
  await expect(page).toHaveURL(/namespace=__all__/)

  const controlRail = page.getByRole('button', { name: '资源控制台', exact: true })
  await controlRail.focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/namespace=__all__/)
})

test('scope filters keep abnormal clusters visible but disabled', async ({ page }) => {
  await login(page, `/control/deployments/list?${scope}`)
  await page.locator('.scope-select').filter({ hasText: '集群' }).getByRole('combobox').click()
  const dropdown = page.locator('.ant-select-dropdown:visible')
  await expect(dropdown).toBeVisible()

  const abnormal = dropdown.locator('.ant-select-item-option').filter({ hasText: '边缘集群 · 青岛（接入停滞）' })
  await expect(abnormal).toBeVisible()
  await expect(abnormal).toHaveClass(/ant-select-item-option-disabled/)

  // A restricted target is still a permitted one: it stays selectable and is
  // only marked 受限, not greyed like an abnormal target.
  const restricted = dropdown.locator('.ant-select-item-option').filter({ hasText: '供应商环境 · 苏州（受限）' })
  await expect(restricted).toBeVisible()
  await expect(restricted).not.toHaveClass(/ant-select-item-option-disabled/)
  await page.keyboard.press('Escape')

  await page.goto('/namespace?tenant=digital-retail&project=online-business')
  await expect(page.getByRole('heading', { name: '空间总览', exact: true }).first()).toBeVisible()
  await page.locator('.ant-select').filter({ hasText: '全部集群' }).click()
  const overviewDropdown = page.locator('.ant-select-dropdown:visible')
  await expect(overviewDropdown.locator('.ant-select-item-option').filter({ hasText: '边缘集群 · 青岛（接入停滞）' })).toHaveClass(
    /ant-select-item-option-disabled/,
  )
})

test('a dirty editor asks before a scope change and keeps its form on refusal', async ({ page }) => {
  await login(page, `/control/deployments/create?${scope}`)
  await expect(page.getByRole('heading', { name: '部署应用', exact: true })).toBeVisible()
  // The body remounts when the scope finishes loading; wait for the space
  // before editing so the fill is not discarded by that mount.
  await expect(page.locator('.scope-select').filter({ hasText: '空间' })).toContainText('online-shop')
  const name = page.getByPlaceholder('例如 order-service')
  await expect(name).toHaveValue('example-app')
  await name.fill('scope-transaction-probe')

  await chooseScope(page, '集群', '预发集群 · 杭州')
  const dialog = page.locator('.ant-modal')
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: '继续编辑', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page).toHaveURL(/control\/deployments\/create/)
  await expect(page).toHaveURL(/cluster=production-shanghai/)
  await expect(page).toHaveURL(/namespace=online-shop/)
  await expect(name).toHaveValue('scope-transaction-probe')

  await chooseScope(page, '集群', '预发集群 · 杭州')
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: '放弃修改', exact: true }).click()
  await expect(page).toHaveURL(/control\/deployments\/list/)
  await expect(page).toHaveURL(/cluster=staging-hangzhou/)
  await expect(page.getByRole('heading', { name: 'Deployments', exact: true }).first()).toBeVisible()
})

test('a saved editor opens its detail without an unsaved-changes prompt', async ({ page }) => {
  await login(page, `/control/configmaps/create?${scope}`)
  await expect(page.locator('main').getByRole('heading', { name: /ConfigMap/, exact: false })).toBeVisible()
  await page.getByPlaceholder('例如 order-service').fill('saved-config')
  await page.getByRole('button', { name: '确认创建', exact: true }).click()
  // The form is dirty until the page unmounts after a save; the leave guard
  // must not turn the post-save navigation into a discard confirmation.
  await expect(page).toHaveURL(/control\/configmaps\/saved-config\/info/)
  await expect(page.getByRole('dialog', { name: '未保存的修改' })).toHaveCount(0)
  await expect(page.locator('main').getByRole('heading', { name: 'saved-config', exact: true })).toBeVisible()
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
  await expect(cloud).toHaveAttribute('aria-expanded', 'true')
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

test('log search saves the current query as a favorite', async ({ page }) => {
  await login(page, `/control/lens/normal?${scope}`)
  await expect(page.locator('main').getByRole('heading', { name: '日志查询', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '检索', exact: true }).click()
  await page.getByRole('button', { name: '收藏', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByPlaceholder('例如：订单服务错误日志').fill('saved-search')
  await dialog.getByRole('button', { name: /保\s*存/ }).click()
  await expect(page.getByText('saved-search', { exact: true }).first()).toBeVisible()
})

test('user import uploads the selected CSV and reports the result', async ({ page }) => {
  await login(page, '/platform/user/list')
  await page.getByRole('button', { name: '批量导入', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '批量导入用户' })
  await expect(dialog).toBeVisible()
  const csv = 'name,password,displayName,email,phone\nimported.user,KubeCube@2026,Imported User,imported@example.com,13800000000\n'
  await dialog.locator('input[type="file"]').setInputFiles({
    name: 'users.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csv),
  })
  await dialog.getByRole('button', { name: '开始导入', exact: true }).click()
  await expect(dialog.getByText('导入完成：成功 1 条，失败 0 条', { exact: true })).toBeVisible()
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
    ['/control/bootstrap', '常用工具'],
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
    if (path === '/control/dashboard') {
      const panelToggle = page.getByRole('button', { name: 'CPU 使用趋势', exact: true })
      await expect(panelToggle).toHaveAttribute('aria-pressed', 'true')
      await panelToggle.focus()
      await page.keyboard.press('Space')
      await expect(panelToggle).toHaveAttribute('aria-pressed', 'false')
      await page.keyboard.press('Enter')
      await expect(panelToggle).toHaveAttribute('aria-pressed', 'true')
    }
  }

  await expect(page.getByRole('heading', { name: '日志查询', exact: true }).first()).toBeVisible()
  await expect(page.getByRole('button', { name: '检索', exact: true })).toBeVisible()
  await screenshot(page, 'platform-and-observability')
})

test('space management lands on a cluster and drives the row menu', async ({ page }) => {
  await login(page, `/platform/nsquota?${scope}`)
  await expect(page.getByRole('heading', { name: '空间管理', exact: true }).first()).toBeVisible()

  // Entering the page must not land on an empty table: the cluster filter is
  // resolved and the inventory of that cluster is already showing.
  await expect(page.getByTestId('space-list-toolbar').getByText('生产集群 · 上海', { exact: true })).toBeVisible()
  const managed = page.locator('tr').filter({ hasText: 'online-shop' }).first()
  await expect(managed).toBeVisible()

  // A managed space carries the quota the platform gave it, used and hard, and
  // the cluster name links into the cluster's own page.
  await expect(managed).toContainText('CPU')
  await expect(managed).toContainText('8')
  await expect(managed.getByRole('button', { name: '生产集群 · 上海', exact: true })).toBeVisible()

  // Every row keeps 元信息 outside the menu; everything else lives in the three
  // dots, on every row, so the set of actions reads the same everywhere.
  await expect(managed.getByRole('button', { name: '元信息', exact: true })).toBeVisible()
  await expect(managed.getByRole('button', { name: 'online-shop 更多操作', exact: true })).toBeVisible()
  // The old inline buttons are gone from the row itself.
  await expect(managed.getByRole('button', { name: '编辑配额', exact: true })).toHaveCount(0)
  await expect(managed.getByRole('button', { name: '删除', exact: true })).toHaveCount(0)

  // A managed space's menu offers both directions of the tenancy relationship.
  await managed.getByRole('button', { name: 'online-shop 更多操作', exact: true }).click()
  const menu = page.locator('.ant-dropdown:visible')
  await expect(menu.getByRole('menuitem', { name: '取消纳管', exact: true })).toBeEnabled()
  await expect(menu.getByRole('menuitem', { name: '调整配额', exact: true })).toBeEnabled()
  // 纳管 is present but refused, and says why.
  const onboardItem = menu.getByRole('menuitem', { name: '纳管', exact: true })
  await expect(onboardItem).toHaveAttribute('aria-disabled', 'true')
  // The refused item explains itself rather than hiding: the reason is the
  // item's title, so it reaches both a hovering pointer and assistive technology.
  await expect(onboardItem).toHaveAttribute('title', /已纳管/)
  await page.keyboard.press('Escape')
  await expect(page.locator('.ant-dropdown:visible')).toHaveCount(0)

  // An unmanaged namespace is the mirror image: only adoption is offered, and
  // the destructive actions are present but refused with their reason.
  const unmanaged = page.locator('tr').filter({ hasText: 'legacy-import' }).first()
  await expect(unmanaged).toBeVisible()
  await unmanaged.getByRole('button', { name: 'legacy-import 更多操作', exact: true }).click()
  const unmanagedMenu = page.locator('.ant-dropdown:visible')
  await expect(unmanagedMenu.getByRole('menuitem', { name: '纳管', exact: true })).toBeEnabled()
  for (const action of ['取消纳管', '调整配额', '删除']) {
    const item = unmanagedMenu.getByRole('menuitem', { name: action, exact: true })
    await expect(item).toHaveAttribute('aria-disabled', 'true')
  }
  await expect(unmanagedMenu.getByRole('menuitem', { name: '删除', exact: true })).toHaveAttribute(
    'title',
    /未纳管的命名空间不由空间管理删除/,
  )
  await page.keyboard.press('Escape')
  await expect(page.locator('.ant-dropdown:visible')).toHaveCount(0)

  // 调整配额 is where the resource configuration lives now, and it can give a space
  // a quota or take one away.
  await managed.getByRole('button', { name: 'online-shop 更多操作', exact: true }).click()
  await page.locator('.ant-dropdown:visible').getByRole('menuitem', { name: '调整配额', exact: true }).click()
  const editDialog = page.getByRole('dialog')
  await expect(editDialog).toContainText('调整配额')
  // It opens on the quota the fixture wrote: 8 cores of CPU request.
  await expect(editDialog.locator('.ant-input-number-input').first()).toHaveAttribute('aria-valuenow', '8')
  await editDialog.locator('.ant-input-number-input').first().fill('9')
  await editDialog.getByRole('button', { name: /保\s*存/ }).click()
  await expect(page.getByText('空间配额已保存', { exact: true })).toBeVisible()
  await expect(managed).toContainText('9')

  // Taking the quota away is the other state the dialog offers, and it says what
  // happens to the data — nothing.
  await managed.getByRole('button', { name: 'online-shop 更多操作', exact: true }).click()
  await page.locator('.ant-dropdown:visible').getByRole('menuitem', { name: '调整配额', exact: true }).click()
  await expect(page.getByRole('dialog')).toContainText('正在编辑已存在的 ResourceQuota')
  await page.getByRole('dialog').getByRole('switch').click()
  await expect(page.getByRole('dialog')).toContainText('保存后将删除该空间的 ResourceQuota，空间内的资源与数据不受影响。')
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /保\s*存/ })
    .click()
  await expect(page.getByText('已取消空间配额', { exact: true })).toBeVisible()
  await expect(managed).toContainText('未配置')

  // 取消纳管 asks for the full name, because it takes the project's reach away.
  await managed.getByRole('button', { name: 'online-shop 更多操作', exact: true }).click()
  await page.locator('.ant-dropdown:visible').getByRole('menuitem', { name: '取消纳管', exact: true }).click()
  const offboardDialog = page.getByRole('dialog')
  await expect(offboardDialog).toContainText('取消纳管')
  await expect(offboardDialog).toContainText('项目成员将无法再访问其中的资源')
  const confirmOffboard = offboardDialog.getByRole('button', { name: '确认取消纳管', exact: true })
  await expect(confirmOffboard).toBeDisabled()
  await offboardDialog.getByPlaceholder('输入完整空间名称').fill('online-shop')
  await expect(confirmOffboard).toBeEnabled()
  await confirmOffboard.click()
  await expect(page.getByText('空间 online-shop 已取消纳管', { exact: true })).toBeVisible()
  // The row is unmanaged now, so the table offers it adoption rather than a
  // second release.
  const released = page.locator('tr').filter({ hasText: 'online-shop' }).first()
  await expect(released).toContainText('待纳管')

  // Metadata stays reachable on every row, and its ownership labels are locked.
  await released.getByRole('button', { name: '元信息', exact: true }).click()
  await expect(page.getByRole('dialog')).toContainText('修改空间元信息')
  const labelKeys = page.getByRole('dialog').getByRole('textbox', { name: '键' })
  await expect(labelKeys.first()).toBeEditable()
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /^取\s*消$/ })
    .click()

  // Deleting is still the one irreversible action, and it still demands the name.
  await page
    .locator('tr')
    .filter({ hasText: 'member-center' })
    .first()
    .getByRole('button', { name: 'member-center 更多操作', exact: true })
    .click()
  await page.locator('.ant-dropdown:visible').getByRole('menuitem', { name: '删除', exact: true }).click()
  const deleteDialog = page.getByRole('dialog')
  await expect(deleteDialog).toContainText('删除空间“member-center”将删除其中的全部资源')
  const confirmDelete = deleteDialog.getByRole('button', { name: '确认永久删除', exact: true })
  await expect(confirmDelete).toBeDisabled()
  await deleteDialog.getByPlaceholder('输入完整空间名称').fill('member-center')
  await expect(confirmDelete).toBeEnabled()
  await deleteDialog.getByRole('button', { name: /^取\s*消$/ }).click()

  await screenshot(page, 'space-management')
})

test('the header adoption entry offers the namespaces nobody owns', async ({ page }) => {
  await login(page, `/platform/nsquota?${scope}`)
  await expect(page.getByRole('heading', { name: '空间管理', exact: true }).first()).toBeVisible()

  // The header button used to open the row dialog with no row behind it: the
  // cluster, the name, the tenant and the project were all read-only, the name
  // was required and empty, so nobody — not even a platform administrator — could
  // submit it. It now offers the namespaces this cluster holds and nobody owns.
  await page.getByRole('button', { name: '纳管空间', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('纳管后，空间内已有资源将纳入所选项目的权限与配额管理')
  await expect(dialog.getByText('待纳管命名空间', { exact: true })).toBeVisible()

  const chooseTarget = async (label: string, option: string) => {
    await dialog.getByRole('combobox', { name: new RegExp(label + '$') }).click()
    await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').filter({ hasText: option }).click()
  }
  await chooseTarget('集群', '生产集群 · 上海')
  const nameField = dialog.locator('.ant-form-item').filter({ hasText: '待纳管命名空间' })
  await nameField.getByRole('combobox').click()
  const dropdown = page.locator('.ant-select-dropdown:visible')
  // antd renders each option twice: a hidden row carrying `role="option"` and
  // `aria-label` for assistive technology, and the visible content node. The
  // visible one is what a pointer clicks, so the assertion is on the content.
  const option = dropdown.locator('.ant-select-item-option-content', { hasText: 'legacy-import' })
  await expect(option).toHaveText('legacy-import')
  // A namespace somebody already owns is not adoptable, so it is not on the list.
  await expect(dropdown.locator('.ant-select-item-option-content', { hasText: 'online-shop' })).toHaveCount(0)
  await option.click()
  await chooseTarget('租户', '数字零售事业部')
  await chooseTarget('关联项目', '线上业务')

  await dialog.getByRole('button', { name: '确认纳管', exact: true }).click()
  await expect(page.locator('.ant-message').getByText('空间已纳管', { exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: '进入空间' })).toHaveAttribute(
    'href',
    '/control/deployments/list?tenant=digital-retail&project=online-business&cluster=production-shanghai&namespace=legacy-import',
  )

  // The row that was unmanaged is a space now: it carries the project and offers
  // the release rather than a second adoption.
  const adopted = page.locator('tr').filter({ hasText: 'legacy-import' }).first()
  await expect(adopted).toContainText('已纳管')
})

test('a manager without platform administrator rights is told why adoption is refused', async ({ page }) => {
  // The mock decides the caller's identities from this key, which is the one way
  // the mock console can be somebody other than a platform administrator.
  await page.addInitScript(() => {
    localStorage.setItem('kubecube-mock-role', 'tenant')
  })
  await login(page, `/platform/nsquota?${scope}`)
  await expect(page.getByRole('heading', { name: '空间管理', exact: true }).first()).toBeVisible()

  // The dialog is never opened, so nothing is filled in and no request is made
  // that the backend was always going to refuse.
  const onboard = page.getByRole('button', { name: '纳管空间', exact: true })
  await expect(onboard).toBeDisabled()
  await expect(onboard).toHaveAttribute('title', /平台管理员/)
  // Creating a space is still theirs: it is what the refusal points them at.
  await expect(page.getByRole('button', { name: '创建空间', exact: true }).first()).toBeEnabled()

  // The row menu states the same refusal in advance, on the action itself.
  const unmanaged = page.locator('tr').filter({ hasText: 'legacy-import' }).first()
  await unmanaged.getByRole('button', { name: 'legacy-import 更多操作', exact: true }).click()
  const menu = page.locator('.ant-dropdown:visible')
  const adoptItem = menu.getByRole('menuitem', { name: '纳管', exact: true })
  await expect(adoptItem).toHaveAttribute('aria-disabled', 'true')
  await expect(adoptItem).toHaveAttribute('title', /平台管理员/)
  await page.keyboard.press('Escape')
})

test('netmgmt renders standalone and as the Cluster Detail network tab', async ({ page }) => {
  await installExtensionRoutes(page)
  await login(page, `/control/netmgmt?${scope}`)
  await expect(page.getByTestId('netmgmt-console')).toBeVisible()
  await page.getByRole('tab', { name: '网络分析' }).click()
  await expect(page.getByTestId('graph-view')).toBeVisible()
  await expect(page.getByText('工作负载 1', { exact: true })).toBeVisible()

  await page.goto(`/platform/cluster/production-shanghai/info?${scope}`)
  await expect(page.getByRole('heading', { name: /生产集群/ })).toBeVisible()
  await page.getByRole('tab', { name: '网络管理', exact: true }).click()
  await expect(page.getByTestId('netmgmt-console')).toBeVisible()
  const consoleView = page.getByTestId('netmgmt-console')
  await expect(consoleView.getByText('集群 · production-shanghai', { exact: true })).toBeVisible()
  await consoleView.getByRole('tab', { name: '网络分析' }).click()
  const header = consoleView.locator('header')

  const graph = page.getByTestId('graph-view')
  const namespaceSelect = header.getByRole('combobox')
  await expect(header.locator('.ant-select-content')).toHaveText('全部命名空间')

  await namespaceSelect.click()
  const dropdown = page.locator('.ant-select-dropdown:visible')
  await expect(dropdown.locator('.ant-select-item-option-content').filter({ hasText: '全部命名空间' })).toBeVisible()
  await dropdown.locator('.ant-select-item-option-content').filter({ hasText: 'online-shop' }).click()
  await expect(header.locator('.ant-select-content')).toHaveText('online-shop')
  await expect(graph.getByText('当前展示集群级派生连通关系', { exact: false })).toHaveCount(0)

  await namespaceSelect.click()
  await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').filter({ hasText: '全部命名空间' }).click()
  await expect(header.locator('.ant-select-content')).toHaveText('全部命名空间')
  await expect(graph.getByText('当前展示集群级派生连通关系', { exact: false })).toBeVisible()

  await consoleView.getByRole('tab', { name: '策略清单' }).click()
  const policiesView = page.getByTestId('policies-view')
  const policyNamespaceSelect = header.getByRole('combobox')
  await expect(header.locator('.ant-select-content')).toHaveText('全部命名空间')
  await policyNamespaceSelect.click()
  await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').filter({ hasText: 'online-shop' }).click()
  await expect(header.locator('.ant-select-content')).toHaveText('online-shop')
  await expect(header.getByRole('button', { name: '新建策略', exact: true })).toBeEnabled()

  await policyNamespaceSelect.click()
  const policyDropdown = page.locator('.ant-select-dropdown:visible')
  const allPolicyOption = policyDropdown.locator('.ant-select-item-option-content').filter({ hasText: '全部命名空间' })
  await expect(allPolicyOption).toBeVisible()
  await allPolicyOption.click()

  await expect(header.locator('.ant-select-content')).toHaveText('全部命名空间')
  await expect(policiesView.getByText('共 2 条', { exact: true })).toBeVisible()
  await expect(policiesView.locator('table').getByText('web-allow', { exact: true })).toBeVisible()
  await expect(policiesView.locator('table').getByText('staging-allow', { exact: true })).toBeVisible()
  await header.getByRole('button', { name: '新建策略', exact: true }).click()
  await expect(page.getByRole('dialog').getByRole('button', { name: '开始编排' })).toBeDisabled()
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
  const restore = page.getByRole('dialog', { name: /恢复环境 deleted-env/ })
  await expect(restore).toContainText('旧网关令牌将撤销')
  await restore.getByRole('button', { name: /恢\s*复/ }).click()
  await expect(row).toContainText('准备中')
  await row.getByRole('button', { name: 'deleted-env 更多操作', exact: true }).click()
  await expect(page.getByRole('menuitem', { name: '销毁', exact: true })).toBeVisible()
})

test('workspace and control rails keep their own menu groups and collapse independently', async ({ page }) => {
  await installExtensionRoutes(page)
  await login(page, `/control/deployments/list?${scope}`)
  const sidebar = page.locator('.shell-sidebar')
  const cloud = sidebar.getByRole('button', { name: '云环境', exact: true })
  const childLabels = ['工作负载', '服务与发现', '存储声明', '配置中心', 'YAML 编排', '自定义资源', 'Cloud Shell']
  const workspaceLabels = ['应用交付', '智能体环境', '智能体申请中心']

  await expect(cloud).toBeVisible()
  await expect(cloud).toHaveAttribute('aria-expanded', 'true')
  await expect(sidebar.getByRole('button', { name: 'Deployments', exact: true })).toHaveAttribute('aria-current', 'page')
  await expect(sidebar.getByText('无状态应用', { exact: true })).toBeVisible()
  await cloud.click()
  await expect(cloud).toHaveAttribute('aria-expanded', 'false')
  for (const label of workspaceLabels) {
    await expect(sidebar.getByRole('button', { name: label, exact: true })).toHaveCount(0)
  }
  for (const label of childLabels) await expect(sidebar.getByText(label, { exact: true })).toHaveCount(0)

  await cloud.click()
  await expect(cloud).toHaveAttribute('aria-expanded', 'true')
  for (const label of childLabels) await expect(sidebar.getByText(label, { exact: true })).toBeVisible()
  const cloudPadding = await cloud.evaluate((element) => getComputedStyle(element).paddingLeft)
  const workloadPadding = await sidebar
    .getByRole('button', { name: '工作负载', exact: true })
    .evaluate((element) => getComputedStyle(element).paddingLeft)
  const pvcPadding = await sidebar
    .getByRole('button', { name: '存储声明', exact: true })
    .evaluate((element) => getComputedStyle(element).paddingLeft)
  expect(workloadPadding).toBe(pvcPadding)

  await cloud.click()
  for (const label of childLabels) await expect(sidebar.getByText(label, { exact: true })).toHaveCount(0)

  const workspaceRail = page.getByRole('button', { name: '工作空间', exact: true })
  await workspaceRail.click()
  await expect(page.getByRole('heading', { name: '空间总览', exact: true }).first()).toBeVisible()
  await expect(workspaceRail).toHaveAttribute('aria-current', 'page')
  await expect(sidebar.getByRole('button', { name: '云环境', exact: true })).toHaveCount(0)
  for (const label of workspaceLabels) {
    await expect(sidebar.getByRole('button', { name: label, exact: true })).toBeVisible()
  }

  const agentenv = sidebar.getByRole('button', { name: '智能体环境', exact: true })
  const baseline = sidebar.getByRole('button', { name: '应用交付', exact: true })
  const agent = sidebar.getByRole('button', { name: '智能体申请中心', exact: true })
  await expect(agentenv).toHaveAttribute('aria-expanded', 'false')
  await expect(sidebar.getByRole('button', { name: '工作环境', exact: true })).toHaveCount(0)
  const agentenvPadding = await agentenv.evaluate((element) => getComputedStyle(element).paddingLeft)
  expect(agentenvPadding).toBe(cloudPadding)

  await agentenv.click()
  await expect(agentenv).toHaveAttribute('aria-expanded', 'true')
  await expect(sidebar.getByRole('button', { name: '工作环境', exact: true })).toBeVisible()
  await expect(baseline).toHaveAttribute('aria-expanded', 'false')
  await baseline.click()
  await expect(baseline).toHaveAttribute('aria-expanded', 'true')
  for (const label of ['项目库', '应用编排', '预览环境', '版本与发布']) {
    await expect(sidebar.getByRole('button', { name: label, exact: true })).toBeVisible()
  }
  await expect(agentenv).toHaveAttribute('aria-expanded', 'true')
  await expect(agent).toHaveAttribute('aria-expanded', 'false')
  await agent.click()
  await expect(agent).toHaveAttribute('aria-expanded', 'true')
  for (const label of ['资源组', '审批', '策略']) {
    await expect(sidebar.getByRole('button', { name: label, exact: true })).toBeVisible()
  }

  await agentenv.click()
  await expect(agentenv).toHaveAttribute('aria-expanded', 'false')
  await expect(sidebar.getByRole('button', { name: '工作环境', exact: true })).toHaveCount(0)
  await expect(baseline).toHaveAttribute('aria-expanded', 'true')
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

  await page.getByRole('button', { name: '打开插件控制台', exact: true }).click()
  await expect(panel).toBeHidden()
  await page.getByRole('button', { name: '工作空间', exact: true }).click()
  await expect(page.getByRole('heading', { name: '空间总览', exact: true }).first()).toBeVisible()
  const sidebar = page.locator('.shell-sidebar')
  const baseline = sidebar.getByRole('button', { name: '应用交付', exact: true })
  const agentenv = sidebar.getByRole('button', { name: '智能体环境', exact: true })
  await expect(baseline).toBeVisible()
  await expect(agentenv).toBeVisible()
  await page.getByRole('button', { name: '打开插件控制台', exact: true }).click()
  await expect(panel).toBeVisible()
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

  const pluginUrl = page.getByLabel('运行时插件 URL')
  await expect(pluginUrl).toHaveValue('')
  await expect(panel.locator('.plugin-console-url button')).toBeDisabled()
  await pluginUrl.press('Enter')
  await expect(panel.getByText('暂无运行时插件。', { exact: true })).toBeVisible()
  await pluginUrl.fill('/dev-plugins/hello-kubecube.js')
  await pluginUrl.press('Enter')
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
  await expect(drawer.locator('.scope-drawer-field').filter({ hasText: '集群' })).toHaveCount(0)
  await expect(drawer.locator('.scope-drawer-field').filter({ hasText: '空间' })).toHaveCount(0)
  await page.keyboard.press('Escape')

  await page.goto(`/control/deployments/list?${scope}`)
  await page.getByRole('button', { name: '当前工作空间', exact: true }).click()
  const controlDrawer = page.getByRole('dialog')
  const identity = controlDrawer.locator('[data-test="scope-identity"]')
  for (const value of ['digital-retail', 'online-business', 'production-shanghai', 'online-shop'])
    await expect(identity).toContainText(value)
  await expect(page.locator('.plugin-console-fab')).toBeHidden()
  await expect(controlDrawer.locator('.scope-drawer-field').filter({ hasText: '租户' })).toBeVisible()
  await expect(controlDrawer.locator('.scope-drawer-field').filter({ hasText: '项目' })).toBeVisible()
  await expect(controlDrawer.locator('.scope-drawer-field').filter({ hasText: '集群' })).toBeVisible()
  await expect(controlDrawer.locator('.scope-drawer-field').filter({ hasText: '空间' })).toBeVisible()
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
  await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').filter({ hasText: 'admin' }).first().click()
  await addDialog.getByRole('combobox', { name: '角色' }).click()
  await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').filter({ hasText: 'project-viewer' }).first().click()
  await addDialog.getByRole('button', { name: '确认添加', exact: true }).click()
  await expect(page.getByText('成员添加成功')).toBeVisible()
  await expect(page.locator('tr').filter({ hasText: 'admin' }).first()).toContainText('project-viewer')

  // Change role: the backend has no verb that rewrites a binding, so the row is
  // revoked and re-granted; the table must show the new role, not both.
  const liRow = page.locator('tr').filter({ hasText: 'li.na' }).first()
  await liRow.getByRole('button', { name: '修改角色', exact: true }).click()
  const roleDialog = page.getByRole('dialog', { name: '修改成员角色' })
  await expect(roleDialog.getByRole('textbox').nth(2)).toHaveValue('project-viewer')
  await roleDialog.getByRole('combobox', { name: '新角色' }).click()
  await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').filter({ hasText: 'project-admin' }).first().click()
  await roleDialog.getByRole('button', { name: '确认修改', exact: true }).click()
  await expect(page.getByText('成员角色已修改')).toBeVisible()
  await expect(page.locator('tr').filter({ hasText: 'li.na' }).first()).toContainText('project-admin')

  // Disable: an account action, so the confirmation must say it reaches past
  // this project before the page reports the account as disabled.
  await liRow.getByRole('button', { name: '禁用账号', exact: true }).click()
  const disableDialog = page.getByRole('dialog', { name: '禁用账号' })
  await expect(disableDialog).toContainText('这不只影响项目')
  await disableDialog.getByRole('button', { name: '确认禁用', exact: true }).click()
  await expect(page.getByText(/已禁用/)).toBeVisible()
  await expect(liRow.getByRole('button', { name: '启用账号', exact: true })).toBeVisible()
  await liRow.getByRole('button', { name: '启用账号', exact: true }).click()
  await page.getByRole('dialog', { name: '启用账号' }).getByRole('button', { name: '确认启用', exact: true }).click()
  await expect(page.getByText(/已启用/)).toBeVisible()

  // Remove: the binding is deleted by the name the cluster holds, so the member
  // actually disappears instead of the delete reporting success over a name
  // that never existed.
  await liRow.getByRole('button', { name: '移除成员', exact: true }).click()
  await page.getByRole('button', { name: '确认移除', exact: true }).click()
  await expect(page.getByText('成员已移除')).toBeVisible()
  await expect(page.locator('tr').filter({ hasText: 'li.na' })).toHaveCount(0)

  await screenshot(page, 'member-lifecycle')
})

// The agent application centre's three human flows. These exist because the
// React rewrite deleted the Vue tree's two agent e2e tests and the restore
// commit brought back only the API client tests: nothing caught a page that
// could no longer declare a member or create a session. Each test walks one
// flow against the mock adapter, which mirrors the platform's real refusals.

test('the resource workspace opens directly on resources and keeps setup and policy out of the list', async ({ page }) => {
  await login(page, `/control/agent/resource-groups?${scope}`)
  await expect(page.locator('[data-test="group-shop-web"]')).toHaveAttribute('aria-current', 'true')
  await expect(page.locator('[data-test="group-members"]')).toBeInViewport()
  await expect(
    page.locator('[data-test="agent-guide"], [data-test="permission-simulator"], [data-test="group-access-policy"]'),
  ).toHaveCount(0)
  await expect(page.getByRole('heading', { name: '在线商城', exact: true })).toBeVisible()
  await expect(page.locator('[data-test="group-rule-summary"]')).toContainText('基本信息、事件、日志')
  await page.getByLabel('筛选资源组或空间').fill('不存在')
  await expect(page.getByText('没有匹配的资源组')).toBeVisible()
  await expect(page.locator('[data-test="group-members"]')).toHaveCount(0)
  await page.getByLabel('筛选资源组或空间').fill('在线')
  await expect(page.locator('[data-test="group-shop-web"]')).toBeVisible()
  await page.getByRole('button', { name: '仅未就绪' }).click()
  await expect(page.locator('[data-test="group-shop-web"]')).toHaveCount(0)
})

test('an empty workspace offers a short form for the first group', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('kubecube-mock-no-groups', '1'))
  await login(page, `/control/agent/resource-groups?${scope}`)
  await expect(page.getByText('当前范围还没有资源组')).toBeVisible()
  await page.locator('[data-test="create-resource-group"]').click()
  const dialog = page.getByRole('dialog', { name: '新建资源组' })
  await expect(dialog.getByPlaceholder('如 shop-web')).toBeVisible()
  await expect(dialog).toContainText('online-shop')
  await expect(dialog.locator('[data-test="group-template-policy-fields"]')).toHaveCount(0)
  await dialog.getByRole('button', { name: /取\s*消/ }).click()
})

test('agent group page names the declared members and the derived ones', async ({ page }) => {
  await login(page, `/control/agent?${scope}`)
  // Managers land on session management and reach the group list through the sidebar.
  await expect(page.getByTestId('agent-console').getByText('会话管理', { exact: true })).toBeVisible()
  const sidebar = page.locator('.shell-sidebar')
  const agentMenu = sidebar.getByRole('button', { name: '智能体申请中心', exact: true })
  await agentMenu.click()
  await sidebar.getByRole('button', { name: '资源组', exact: true }).click()
  await expect(page).toHaveURL(/\/control\/agent\/resource-groups\?/)

  const row = page.locator('[data-test="group-shop-web"]')
  await expect(row).toContainText('9 项资源')
  const phase = row.locator('.resource-group-status')
  await expect(phase).toHaveText('就绪')
  await expect(phase).toHaveAttribute('data-phase', 'Ready')
  await expect(phase).toHaveAttribute('data-tone', 'success')
  await expect(row).not.toContainText('可达清单')
  const list = page.locator('[data-test="member-list"]')
  await expect(list).toContainText('直接加入 1 · 自动纳入 8')
  await expect(list).toBeVisible()
  await expect(list.getByRole('button', { name: '添加资源', exact: true })).toBeInViewport()
  await expect(list.locator('[data-test="member-search"]')).toBeInViewport()
  // The declared row is the environment anchor; every workload joins through
  // its owner chain and folds under it until someone expands the row.
  await expect(list.locator('tr[data-row-key="AgentEnvironment/env-shop-web-prod"]')).toContainText('下级 8 项')
  await expect(list.locator('tr[data-row-key="AgentEnvironment/env-shop-web-prod"]')).toContainText('在线商城生产环境')
  await expect(list.locator('tr[data-row-key="AgentEnvironment/env-shop-web-prod"]')).toContainText('env-shop-web-prod')
  await expect(list.getByRole('button', { name: /接入/ })).toHaveCount(0)
  await expect(list.locator('tr[data-row-key="Deployment/shop-web"]')).toHaveCount(0)
  const fold = list.getByRole('button', { name: '展开 AgentEnvironment/env-shop-web-prod 的自动纳入成员', exact: true })
  await expect(fold).toHaveAttribute('aria-expanded', 'false')
  const arrow = await fold.locator('svg').boundingBox()
  const kindLabel = list.getByText('AgentEnvironment', { exact: true })
  const kind = await kindLabel.boundingBox()
  expect(Math.abs(arrow!.y + arrow!.height / 2 - (kind!.y + kind!.height / 2))).toBeLessThan(2)
  expect(kind!.height).toBeLessThan(await kindLabel.evaluate((label) => 2 * parseFloat(getComputedStyle(label).lineHeight)))
  for (const text of ['在线商城生产环境', 'env-shop-web-prod']) {
    expect(await list.getByText(text, { exact: true }).evaluate((label) => label.scrollWidth <= label.clientWidth)).toBe(true)
  }
  await fold.press('Enter')
  await expect(list.getByRole('button', { name: '收起 AgentEnvironment/env-shop-web-prod 的自动纳入成员', exact: true })).toHaveAttribute(
    'aria-expanded',
    'true',
  )
  await expect(list.locator('tr[data-row-key="Deployment/shop-web"]')).toContainText('自动纳入')
  await expect(list.locator('tr[data-row-key="Deployment/shop-web"]')).toContainText('AgentEnvironment/env-shop-web-prod')
  await expect(list.locator('tr[data-row-key="Deployment/shop-web"]').getByRole('button', { name: '移出', exact: true })).toHaveCount(0)
  await expect(list.locator('tr[data-row-key^="ReplicaSet/"]').first()).toContainText('自动纳入')
  await expect(list.locator('tr[data-row-key^="ReplicaSet/"]').first()).toContainText('Deployment/shop-web')
  await expect(list.locator('tr').filter({ hasText: 'Pod' }).first()).toContainText('自动纳入')

  await screenshot(page, 'agent-members')
})

test('a caller without member-addition permission sees why before the action', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('kubecube-mock-deny-member-declare', '1'))
  await login(page, `/control/agent/resource-groups?${scope}`)

  const list = page.locator('[data-test="member-list"]')
  await expect(list.getByText('没有添加成员的权限')).toBeVisible()
  await expect(list.getByText('resourcegroups/members')).toBeVisible()
  await expect(list.getByRole('button', { name: '添加资源', exact: true })).toBeDisabled()
  await screenshot(page, 'agent-member-permission-denied')
})

test('resource information and controller conditions remain available on demand', async ({ page }) => {
  await login(page, `/control/agent/resource-groups/online-shop/shop-web?${scope}`)
  await expect(page.getByRole('heading', { name: '在线商城', exact: true })).toBeVisible()
  const resources = page.locator('[data-test="group-members"]')
  await expect(resources).toBeInViewport()
  await expect(resources.locator('tr[data-row-key="AgentEnvironment/env-shop-web-prod"]')).toContainText('在线商城生产环境')
  await expect(page.getByRole('button', { name: /定位会话|新建会话|接入 AI/ })).toHaveCount(0)
  await expect(page.locator('[data-member-access]')).toHaveCount(0)
  await expect(page.getByText('组 UID', { exact: true })).toHaveCount(0)
  await page.locator('[data-test="group-info"]').click()
  const info = page.getByRole('dialog', { name: '资源组信息' })
  for (const label of ['组 UID', '手动添加', '状态条件']) await expect(info.getByText(label, { exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await openGroupRules(page)
  await expect(resources).toBeHidden()
  await expect(page.locator('[data-test="group-rules"]')).toBeVisible()
  await page.locator('[data-test="back-to-resources"]').click()
  await expect(resources).toBeInViewport()
  await screenshot(page, 'agent-group-detail')
})

test('opening and reloading a resource group keeps its members separate from sessions', async ({ page }) => {
  await login(page, `/control/agent/resource-groups?${scope}`)
  await page.locator('[data-test="group-shop-web"]').click()
  await expect(page).toHaveURL(/\/control\/agent\/resource-groups\/online-shop\/shop-web/)
  await expect(page.getByRole('heading', { name: '在线商城', exact: true })).toBeVisible()
  await expect(page.locator('[data-test="group-members"]')).toBeVisible()
  await expect(page.locator('[data-test="create-session"]')).toHaveCount(0)

  // The group page is URL state, so a reload stays on the same view.
  await page.reload()
  await expect(page.getByRole('heading', { name: '在线商城', exact: true })).toBeVisible()
  await expect(page.locator('[data-test="group-members"]')).toBeVisible()
  await expect(page.locator('#agent-group-sessions')).toHaveCount(0)
})

for (const bookmark of [
  '/control/agent?tab=sessions&group=shop-web',
  '/control/agent/resource-groups/online-shop/shop-web?focus=sessions',
]) {
  test(`legacy session bookmark ${bookmark} opens session management with the original group and scope`, async ({ page }) => {
    await login(page, `${bookmark}&${scope}`)
    await expect(page).toHaveURL(/\/control\/agent\/sessions\?/)
    const params = new URL(page.url()).searchParams
    for (const [key, value] of new URLSearchParams(scope)) expect(params.get(key)).toBe(value)
    expect(params.get('group')).toBe('shop-web')
    expect(params.get('view')).toBe('group')
    expect(params.has('tab')).toBe(false)
    expect(params.has('focus')).toBe(false)
    await expect(page.locator('tr[data-row-key]').filter({ hasText: 'sess-group-env-dev' })).toContainText('资源组级 · shop-web')
    await expect(page.getByText('sess-tenant-inspect')).toHaveCount(0)
    await expect(page.locator('[data-test="create-session"]')).toBeVisible()
    await expect(page.locator('[data-test="group-members"]')).toHaveCount(0)
  })
}

test('the unified session list can clear a filter and switch to group actions without leaving sessions', async ({ page }) => {
  await login(page, `/control/agent/sessions?group=shop-web&${scope}`)
  await expect(page).toHaveURL(/\/control\/agent\/sessions\?/)
  await expect(page.getByText('仅显示资源组 shop-web 的会话')).toBeVisible()
  await page.getByRole('button', { name: '查看全部会话' }).click()
  await expect(page).not.toHaveURL(/[?&]group=/)
  const row = page.locator('tr[data-row-key]').filter({ hasText: 'sess-group-env-dev' })
  await row.getByRole('button', { name: '管理组内会话' }).click()
  await expect(page).toHaveURL(/\/control\/agent\/sessions\?.*group=shop-web/)
  await expect(page.locator('[data-test="create-session"]')).toBeVisible()
  await expect(page.getByText('sess-tenant-inspect')).toHaveCount(0)
  expect(new URL(page.url()).searchParams.get('view')).toBe('group')
  await page.locator('.ant-alert').filter({ hasText: '仅显示资源组 shop-web 的会话' }).getByRole('button', { name: '查看全部会话' }).click()
  await expect(row).toBeVisible()
  await expect(page.getByText('sess-tenant-inspect', { exact: true })).toBeVisible()
  await expect(page).not.toHaveURL(/[?&](?:group|view)=/)
  await page.locator('[data-test="create-session"]').click()
  await expect(page.locator('[data-test="wizard-level"]').getByText('租户级')).toBeVisible()
  await expect(page.locator('[data-test="wizard-level"]').getByText('项目级')).toBeVisible()
  for (const [key, value] of new URLSearchParams(scope)) expect(new URL(page.url()).searchParams.get(key)).toBe(value)
})

test('the agent centre switches surfaces from the sidebar and keeps approval state in the URL', async ({ page }) => {
  await login(page, `/control/agent?${scope}`)
  const sidebar = page.locator('.shell-sidebar')
  const agentMenu = sidebar.getByRole('button', { name: '智能体申请中心', exact: true })
  await expect(page.getByTestId('agent-tabs-desktop')).toHaveCount(0)
  await agentMenu.click()
  await expect(sidebar.getByRole('button', { name: '会话管理', exact: true })).toBeVisible()
  await expect(sidebar.getByRole('button', { name: '资源组', exact: true })).toBeVisible()
  await expect(sidebar.getByRole('button', { name: '审批', exact: true })).toBeVisible()
  await expect(sidebar.getByRole('button', { name: '策略', exact: true })).toBeVisible()
  await expect(sidebar.getByText('授权', { exact: true })).toHaveCount(0)

  // The three approval queues live inside one 审批 surface; the switch is
  // table state in the URL, so a reload keeps the change queue open.
  await sidebar.getByRole('button', { name: '审批', exact: true }).click()
  await expect(page).toHaveURL(/\/control\/agent\/approvals\?/)
  expect(new URL(page.url()).searchParams.get('namespace')).toBe('online-shop')
  const approvals = page.locator('[data-test="agent-approvals"]')
  await expect(approvals.getByText('这里处理 AI 的权限、变更与修改申请', { exact: true })).toBeVisible()
  // Administrator guardrails moved out of approvals into their own sidebar entry.
  await expect(approvals.locator('[data-test="modification-policies"]')).toHaveCount(0)
  await expect(approvals.locator('.ant-segmented').first().locator('.ant-segmented-item')).toHaveCount(3)
  await screenshot(page, 'agent-approval-requests')
  await approvals.locator('.ant-segmented-item', { hasText: '变更单' }).click()
  await expect(page).toHaveURL(/[?&]approval=change(?:&|$)/)
  await page.reload()
  await expect(approvals.getByText('cr-7a12c4e9d0b3', { exact: false }).first()).toBeVisible()
  await expect(approvals.locator('tr').filter({ hasText: 'cr-7a12c4e9d0b3' }).first()).toContainText('待审批')
  await expect(approvals.locator('.ant-segmented-item-selected').filter({ hasText: '变更单' })).toBeVisible()
  await screenshot(page, 'agent-approval-changes')
})

test('the agent centre lists every space when 全部空间 is selected', async ({ page }) => {
  await login(
    page,
    '/control/agent/resource-groups?tenant=digital-retail&project=online-business&cluster=production-shanghai&namespace=__all__',
  )

  // 全部空间 is a readable scope for the group list. The old warning that
  // demanded a namespace hid rows that the per-namespace API can already read.
  await expect(page.getByText('请先选择集群', { exact: true })).toHaveCount(0)
  await expect(page.getByText('已显示全部空间的资源组', { exact: false })).toBeVisible()
  const groupRow = page.locator('[data-test="group-shop-web"]')
  await expect(groupRow).toBeVisible()
  await expect(groupRow).toContainText('online-shop')
  await expect(page.getByRole('button', { name: '新建资源组', exact: true })).toBeDisabled()
})

test('adding a member refreshes the group row and its member list', async ({ page }) => {
  await login(page, `/control/agent/resource-groups?${scope}`)
  await expect(page.locator('[data-test="group-shop-web"]')).toContainText('9 项资源')
  const list = page.locator('[data-test="member-list"]')
  await list.getByRole('button', { name: '添加资源', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '添加资源' })
  await expect(dialog.getByText('下级资源将随上级自动纳入', { exact: false })).toBeVisible()
  const objectInput = dialog.locator('[data-test="declare-member-name"]')
  await objectInput.fill('env-order-preview')
  await objectInput.press('Enter')
  await dialog.getByRole('button', { name: '添加到本组', exact: true }).click()
  await expect(page.getByText('已添加成员 AgentEnvironment/env-order-preview，控制器观测后状态会更新')).toBeVisible()

  // The mock applies the addition and writes the group's new counts; the
  // group list query must be refreshed too, not only the member list query.
  await expect(list).toContainText('直接加入 2')
  await expect(page.locator('[data-test="group-shop-web"]')).toContainText('10 项资源')
  await expect(list.locator('tr[data-row-key="AgentEnvironment/env-order-preview"]')).toBeVisible()
})

test('the add-member dialog declares ordinary Kubernetes and custom resources', async ({ page }) => {
  await login(page, `/control/agent/resource-groups?${scope}`)
  const list = page.locator('[data-test="member-list"]')
  await list.getByRole('button', { name: '添加资源', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '添加资源' })
  const input = dialog.locator('[data-test="declare-member-name"]')
  const option = (label: string) =>
    page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').filter({ hasText: label }).first()

  // Search finds custom resources and ordinary Kubernetes objects beside the
  // environment anchors; choosing one fills its kind and API version.
  await input.fill('shop-stdout')
  await option('LogConfig / shop-stdout').click()
  await expect(dialog.locator('[data-test="declare-member-kind"]')).toContainText('LogConfig')
  await expect(dialog.locator('[data-test="declare-member-api-version"]')).toContainText('logging.kubecube.io/v1')
  await input.fill('order-service')
  await option('Deployment / order-service').click()

  await dialog.getByRole('button', { name: '添加到本组', exact: true }).click()
  await expect(page.getByText('已添加 2 个成员：LogConfig/shop-stdout、Deployment/order-service，控制器观测后状态会更新')).toBeVisible()
  const custom = list.locator('tr[data-row-key="LogConfig/shop-stdout"]')
  await expect(custom).toContainText('LogConfig')
  await expect(custom).toContainText('shop-stdout')
  await expect(custom.getByRole('button', { name: '移出' })).toBeEnabled()
  await expect(list.locator('tr[data-row-key="Deployment/order-service"]')).toContainText('Deployment')
  await expect(list.locator('tr[data-row-key="Deployment/order-service"]')).toContainText('order-service')

  // A declared ordinary resource is releasable like an environment anchor.
  await list.locator('tr[data-row-key="LogConfig/shop-stdout"]').getByRole('button', { name: '移出', exact: true }).click()
  await page.getByRole('button', { name: '确认移出', exact: true }).click()
  await expect(page.getByText('已移除成员 LogConfig/shop-stdout，控制器观测后状态会更新')).toBeVisible()
  await expect(list.locator('tr[data-row-key="LogConfig/shop-stdout"]')).toHaveCount(0)
})

test('the add-member dialog offers searchable namespace candidates and the member list filters', async ({ page }) => {
  await login(page, `/control/agent/resource-groups?${scope}`)
  const list = page.locator('[data-test="member-list"]')
  await list.getByRole('button', { name: '添加资源', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '添加资源' })
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('[data-test="member-candidate-hint"]')).toContainText('可搜索或选择')

  const objectInput = dialog.locator('[data-test="declare-member-name"]')
  await objectInput.click()
  await objectInput.fill('金丝雀')
  const option = page
    .locator('.ant-select-dropdown:visible .ant-select-item-option-content')
    .filter({ hasText: '环境锚点 / 在线商城金丝雀环境' })
    .first()
  await expect(option).toBeVisible()
  await option.click()
  await expect(dialog.locator('[data-test="declare-member-select"]')).toContainText('在线商城金丝雀环境')
  await expect(dialog.locator('[data-test="declare-member-kind"]')).toContainText('AgentEnvironment')
  await expect(dialog.locator('[data-test="declare-member-api-version"]')).toContainText('app.kubecube.io/v1')
  await expect(objectInput).toHaveAttribute('aria-expanded', 'false')

  await dialog.getByRole('button', { name: '添加到本组', exact: true }).click()
  await expect(page.getByText('已添加成员 AgentEnvironment/env-shop-web-canary，控制器观测后状态会更新')).toBeVisible()
  await expect(list.locator('tr[data-row-key="AgentEnvironment/env-shop-web-canary"]')).toBeVisible()

  const search = list.locator('[data-test="member-search"]')
  await search.fill('自动')
  await expect(list.locator('tr[data-row-key="ReplicaSet/shop-web-7f9d4b86c5"]')).toBeVisible()
  await expect(list.locator('tr[data-row-key="Deployment/shop-web"]')).toBeVisible()
  await expect(list.locator('tr[data-row-key="AgentEnvironment/env-shop-web-prod"]')).toHaveCount(0)
  await search.fill('在线商城 生产')
  await expect(list.locator('tr[data-row-key="AgentEnvironment/env-shop-web-prod"]')).toBeVisible()
  await search.fill('无此成员')
  await expect(list.getByText('没有匹配的资源')).toBeVisible()
})

test('the add-member dialog adds several anchors in one submission', async ({ page }) => {
  await login(page, `/control/agent/resource-groups?${scope}`)
  const list = page.locator('[data-test="member-list"]')
  await list.getByRole('button', { name: '添加资源', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '添加资源' })
  const input = dialog.locator('[data-test="declare-member-name"]')
  const option = (label: string) =>
    page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').filter({ hasText: label }).first()

  await input.fill('金丝雀')
  await option('环境锚点 / 在线商城金丝雀环境').click()
  await input.fill('订单')
  await option('环境锚点 / 订单服务预览环境').click()
  const picker = dialog.locator('[data-test="declare-member-select"]')
  await expect(picker).toContainText('在线商城金丝雀环境')
  await expect(picker).toContainText('订单服务预览环境')
  await expect(input).toHaveAttribute('aria-expanded', 'false')

  await dialog.getByRole('button', { name: '添加到本组', exact: true }).click()
  await expect(
    page.getByText('已添加 2 个成员：AgentEnvironment/env-shop-web-canary、AgentEnvironment/env-order-preview，控制器观测后状态会更新'),
  ).toBeVisible()
  // Both declarations refresh the group row and member list once after the
  // batch, not only the first member.
  await expect(list).toContainText('直接加入 3')
  await expect(page.locator('[data-test="group-shop-web"]')).toContainText('11 项资源')
  await expect(list.locator('tr[data-row-key="AgentEnvironment/env-shop-web-canary"]')).toBeVisible()
  await expect(list.locator('tr[data-row-key="AgentEnvironment/env-order-preview"]')).toBeVisible()
})

test('a failed anchor in a multi-add stays selected for retry', async ({ page }) => {
  await login(page, `/control/agent/resource-groups?${scope}`)
  const list = page.locator('[data-test="member-list"]')
  await list.getByRole('button', { name: '添加资源', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '添加资源' })
  const input = dialog.locator('[data-test="declare-member-name"]')

  await input.fill('金丝雀')
  await page
    .locator('.ant-select-dropdown:visible .ant-select-item-option-content')
    .filter({ hasText: '环境锚点 / 在线商城金丝雀环境' })
    .first()
    .click()
  await input.fill('env-missing')
  await input.press('Enter')
  await expect(input).toHaveAttribute('aria-expanded', 'false')
  await dialog.getByRole('button', { name: '添加到本组', exact: true }).click()

  await expect(page.getByText('已添加 1 个成员，1 个未添加，请修正后重试')).toBeVisible()
  await expect(dialog.getByText('AgentEnvironment/env-missing：环境锚点 env-missing 不存在')).toBeVisible()
  await expect(dialog.locator('[data-test="declare-member-select"]')).toContainText('env-missing')
  await expect(dialog.locator('[data-test="declare-member-select"]')).not.toContainText('env-shop-web-canary')
  await expect(list).toContainText('直接加入 2')
  await expect(page.locator('[data-test="group-shop-web"]')).toContainText('10 项资源')
  await expect(list.locator('tr[data-row-key="AgentEnvironment/env-shop-web-canary"]')).toBeVisible()
})

test('write actions pre-check the authorization the API enforces', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('kubecube-mock-deny-member-release', '1')
    localStorage.setItem('kubecube-mock-deny-session-create', '1')
    localStorage.setItem('kubecube-mock-deny-group-create', '1')
  })
  await login(page, `/control/agent/resource-groups?${scope}`)

  // Group creation: the dialog states the missing permission before submit.
  await page.getByRole('button', { name: '新建资源组', exact: true }).click()
  const groupDialog = page.getByRole('dialog', { name: '新建资源组' })
  await expect(groupDialog.getByText('没有创建资源组的权限')).toBeVisible()
  await expect(groupDialog.getByRole('button', { name: /创\s*建/ })).toBeDisabled()
  await groupDialog.getByRole('button', { name: /取\s*消/ }).click()

  // Member release is checked on the group and creation on the session page.
  const list = page.locator('[data-test="member-list"]')
  await expect(list.getByText('没有移除成员的权限')).toBeVisible()
  await expect(list.getByRole('button', { name: '移出', exact: true }).first()).toBeDisabled()

  await page.goto(groupSessionsPath)
  await expect(page.getByText('没有新建会话的权限')).toBeVisible()
  await expect(page.getByRole('button', { name: '新建会话', exact: true })).toBeDisabled()
})

test('a reviewer-only account lands on its permission request queue without a workspace', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('kubecube-mock-role', 'reviewer')
    localStorage.setItem('kubecube-mock-no-workspace', '1')
  })
  // No tenant or namespace is selected. Pin a regular cluster so the scope
  // discovery does not fall through to the namespace-grain fixture.
  await login(page, '/control/agent?cluster=production-shanghai')
  await expect(page.getByTestId('agent-console')).toBeVisible()

  // A reviewer can still own requests. Opening the queues needs no workspace.
  const sidebar = page.locator('.shell-sidebar')
  await sidebar.getByRole('button', { name: '智能体申请中心', exact: true }).click()
  await expect(sidebar.getByRole('button', { name: '审批', exact: true })).toBeVisible()
  await expect(sidebar.getByRole('button', { name: '资源组', exact: true })).toHaveCount(0)
  await expect(sidebar.getByRole('button', { name: '策略', exact: true })).toHaveCount(0)
  await expect(page.getByText('处理我的申请和转交给我的权限申请', { exact: true })).toBeVisible()
  await expect(page.locator('.ant-segmented-item', { hasText: '修改申请' })).toBeVisible()
  await expect(page.locator('.ant-segmented-item', { hasText: '变更单' })).toHaveCount(0)
  await expect(page.getByText('请先选择集群', { exact: true })).toHaveCount(0)
  // A reviewer sees only requests the owner has explicitly forwarded.
  await expect(page.getByText('暂无与当前身份相关的申请')).toBeVisible()
  await expect(page.getByText('pr-3d91c4a0b7f18e22')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '新建资源组', exact: true })).toHaveCount(0)
})

async function configureGroupReadAndRequest(page: Page, name: string) {
  await page.locator('[data-test="create-session"]').click()
  const dialog = page.getByRole('dialog', { name: '新建会话' })
  await dialog.locator('[data-test="wizard-name"]').fill(name)
  const next = dialog.locator('[data-test="wizard-next"]')
  await next.click()
  // The next step collapses all but two selected tools.
  const config = dialog.locator('[data-test="wizard-quick-troubleshoot"]')
  await config.click()
  await expect(config).toHaveAttribute('aria-pressed', 'true')
  await expect(config).toContainText('get_resource')
  await expect(config).toContainText('request_permission')
  await next.click()
  await expect(dialog.locator('[data-test="wizard-step-config"]')).toBeVisible()
  return dialog
}

test('agent session flow creates a session and reveals its token once', async ({ page }) => {
  await login(page, groupSessionsPath)
  const name = `sess-e2e-${Date.now().toString(36)}`
  const dialog = await configureGroupReadAndRequest(page, name)
  await dialog.locator('[data-test="wizard-next"]').click()
  await expect(dialog.locator('[data-test="wizard-preview-summary"]')).toContainText('资源组级 · online-shop/shop-web')
  await dialog.locator('[data-test="wizard-submit"]').click()
  await expect(page.getByText(`会话 ${name} 已创建，就绪后可接入 AI`)).toBeVisible()
  const created = page.locator('tr[data-row-key]').filter({ hasText: name })
  await expect(created).toContainText('等待中')
  const connect = created.locator(`[data-test="session-connect-${name}"]`)
  await expect(connect).toBeDisabled()

  // Creation waits for Ready without exposing a token. The mock controller
  // assigns a JTI at readiness, so connecting requires explicit rotation.
  await expect(created).toContainText('就绪', { timeout: 20_000 })
  const reveal = page.getByRole('dialog', { name: `接入 AI · ${name}` })
  await expect(page.getByLabel('MCP 令牌明文')).toHaveCount(0)
  await expect(connect).toHaveText('重新签发')
  await connect.click()
  const confirm = page.locator('.ant-modal-confirm').filter({ hasText: '重新签发令牌？' })
  await expect(confirm).toContainText(`production-shanghai / online-shop / ${name} 的旧令牌将立即失效`)
  await confirm.getByRole('button', { name: '重新签发', exact: true }).click()
  await expect(reveal).toBeVisible()
  await expect(reveal.getByLabel('MCP 令牌明文')).toHaveValue(/mcp_/)
  await expect(reveal.getByRole('tab', { name: 'dsh' })).toHaveAttribute('aria-selected', 'true')
  const dshConfig = await reveal.getByLabel('dsh 配置').inputValue()
  expect(dshConfig).toContain('serverName: kubecube')
  expect(dshConfig).toContain(new URL('/mcp', page.url()).href)
  expect(dshConfig).toContain('Bearer ' + (await reveal.getByLabel('MCP 令牌明文').inputValue()))
  await reveal.getByRole('tab', { name: 'Claude Code' }).click()
  const claudeConfig = JSON.parse(await reveal.getByLabel('Claude Code 配置').inputValue())
  expect(Object.values(claudeConfig.mcpServers)).toContainEqual(expect.objectContaining({ url: new URL('/mcp', page.url()).href }))
  await reveal.getByRole('tab', { name: 'Codex' }).click()
  await expect(reveal.getByLabel('Codex 配置')).toHaveValue(/bearer_token_env_var = "KUBECUBE_MCP_TOKEN"/)
  await expect(reveal.getByText(/export KUBECUBE_MCP_TOKEN=/)).toBeVisible()
  const token = await reveal.getByLabel('MCP 令牌明文').inputValue()
  expect(token.length).toBeGreaterThan(10)
  await reveal.getByRole('button', { name: '我已妥善保存', exact: true }).click()
  await expect(page.locator('.ant-modal').filter({ hasText: '接入 AI' })).toHaveCount(0)
  await expect(page.getByText(token)).toHaveCount(0)
  await expect(page).toHaveURL(/\/control\/agent\/sessions\?/)
  expect(new URL(page.url()).searchParams.get('group')).toBe('shop-web')

  await screenshot(page, 'agent-sessions')
})

test('a ready session without a JTI supports first connection without a rotation prompt', async ({ page }) => {
  await login(page, groupSessionsPath)
  const name = 'sess-group-env-dev'
  const connect = page.locator(`[data-test="session-connect-${name}"]`)
  await expect(connect).toHaveText('重新签发')
  await page.evaluate(async (sessionName) => {
    const path = '/src/api/mock/fixtures.ts'
    const { agentUnifiedSessions } = await import(/* @vite-ignore */ path)
    const session = agentUnifiedSessions.find((item: { metadata: { name: string } }) => item.metadata.name === sessionName)
    delete session.status.tokenJTI
  }, name)
  await page
    .locator('[data-test="agent-sessions-management"]')
    .getByRole('button', { name: /刷\s*新/ })
    .click()
  await expect(connect).toHaveText('接入 AI')
  await connect.click()
  const dialog = page.getByRole('dialog', { name: `接入 AI · ${name}` })
  await expect(dialog.getByLabel('MCP 令牌明文')).toHaveValue(/mcp_/)
  await expect(page.getByText('重新签发令牌？')).toHaveCount(0)
  await dialog.getByRole('button', { name: '我已妥善保存', exact: true }).click()
  await expect(page.getByLabel('MCP 令牌明文')).toHaveCount(0)
})

test('an expired or revoked session explains why it cannot connect', async ({ page }) => {
  await login(page, groupSessionsPath)
  const table = page.locator('[data-test="session-table"]')
  await expect(table).toContainText('sess-group-env-dev')
  // Age the sole active group session in the same fixture the mock API reads.
  // The unified list already includes the revoked sess-group-old.
  await page.evaluate(async () => {
    const path = '/src/api/mock/fixtures.ts'
    const { agentUnifiedSessions } = await import(/* @vite-ignore */ path)
    const active = agentUnifiedSessions.find((item: { metadata: { name: string } }) => item.metadata.name === 'sess-group-env-dev')
    active.status.phase = 'Expired'
    active.status.expiresAt = new Date(Date.now() - 60_000).toISOString()
  })
  await page
    .locator('[data-test="agent-sessions-management"]')
    .getByRole('button', { name: /刷\s*新/ })
    .click()
  await expect(page.getByText('还没有会话；点击「新建会话」通过四步向导创建第一个会话')).toBeVisible()
  await expect(page.locator('[data-test^="session-connect-"]')).toHaveCount(0)
  await page.locator('[data-test="session-tabs"]').getByText('回收站 (2)').click()
  await expect(page.getByText('保留审计记录，可重建新会话，原凭证无法恢复。')).toBeVisible()
  await expect(table.locator('[data-test^="session-connect-"]')).toHaveCount(2)
  await expect(table.locator('[data-test^="session-revoke-"]')).toHaveCount(0)
  for (const [name, phase, reason] of [
    ['sess-group-env-dev', '已过期', '会话已过期，不能再签发令牌；请新建会话'],
    ['sess-group-old', '已撤销', '会话已吊销，不能接入；请新建会话'],
  ] as const) {
    await expect(table.locator('tr[data-row-key]').filter({ hasText: name })).toContainText(phase)
    const action = table.locator(`[data-test="session-connect-${name}"]`)
    await expect(action).toBeDisabled()
    await action.locator('xpath=..').hover()
    await expect(page.getByRole('tooltip').filter({ hasText: reason })).toBeVisible()
  }
  await page.locator('[data-test="create-session"]').click()
  await expect(page.getByRole('dialog', { name: '新建会话' })).toBeVisible()
})

test('revoking a session moves its record to the recycle bin', async ({ page }) => {
  await login(page, groupSessionsPath)
  const row = page.locator('tr[data-row-key]').filter({ hasText: 'sess-group-env-dev' })
  await expect(row).toContainText('就绪')
  await row.getByRole('button', { name: '吊销', exact: true }).click()
  const confirm = page.getByRole('tooltip').filter({ hasText: '吊销会话 sess-group-env-dev？' })
  await expect(confirm).toContainText('令牌立即失效')
  await confirm.getByRole('button', { name: /吊\s*销/ }).click()
  await expect(page.getByText('会话已吊销，令牌立即失效并移入回收站')).toBeVisible()
  await expect(row).toHaveCount(0)
  await page.locator('[data-test="session-tabs"]').getByText('回收站 (2)').click()
  await expect(row).toContainText('已撤销')
  await expect(row.locator('[data-test="session-connect-sess-group-env-dev"]')).toBeDisabled()
})

test('agent session actions remain reachable on a narrow screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await login(page, groupSessionsPath)
  const action = page.locator('[data-test="session-connect-sess-group-env-dev"]')
  await expect(action).toHaveText('重新签发')
  await expect(action).toBeVisible()
  const box = await action.boundingBox()
  expect(box).not.toBeNull()
  expect(box!.x).toBeGreaterThanOrEqual(0)
  expect(box!.x + box!.width).toBeLessThanOrEqual(390)
  await action.click()
  const confirm = page.locator('.ant-modal-confirm').filter({ hasText: '重新签发令牌？' })
  await expect(confirm.getByRole('button', { name: '重新签发', exact: true })).toBeVisible()
  await confirm.getByRole('button', { name: /取\s*消/ }).click()
  await expect(page.getByLabel('MCP 令牌明文')).toHaveCount(0)

  // Surfaces live in the sidebar submenu, so the page itself carries no tab control.
  await page.goto(`/control/agent/approvals?${scope}`)
  await expect(page.getByRole('combobox', { name: '智能体申请中心页签' })).toHaveCount(0)
  await expect(page.getByTestId('agent-tabs-desktop')).toHaveCount(0)
  await expect(page.locator('[data-test="agent-approvals"]')).toBeVisible()
  await screenshot(page, 'agent-sessions-mobile')
})

test('group default read and session extra grants stay with the objects they belong to', async ({ page }) => {
  await login(page, `/control/agent/resource-groups/online-shop/shop-web?${scope}`)
  await expect(page.locator('[data-test="group-members"] [data-test="member-list"]')).toBeVisible()
  await openGroupRules(page)
  const defaultScope = page.locator('[data-test="group-access-policy"] [data-test="group-default-read-scope"]')
  await expect(defaultScope).toContainText('组默认读取')
  await expect(defaultScope).toContainText('已启用')
  await defaultScope.locator('[data-test="pause-group-default"]').click()
  await page
    .getByRole('tooltip')
    .filter({ hasText: '暂停组默认读取？' })
    .getByRole('button', { name: /暂\s*停/ })
    .click()
  await expect(defaultScope).toContainText('已暂停')
  await defaultScope.locator('[data-test="restore-group-default"]').click()
  await page
    .getByRole('tooltip')
    .filter({ hasText: '恢复组默认读取？' })
    .getByRole('button', { name: /恢\s*复/ })
    .click()
  // Clearing the pause is immediate. Only the controller can re-activate
  // the baseline, and the UI must wait for that phase before offering pause.
  await expect(defaultScope).toContainText('随会话生效')
  await expect(defaultScope.locator('[data-test="pause-group-default"]')).toHaveCount(0)
  await page.evaluate(async () => {
    const path = '/src/api/mock/fixtures.ts'
    const { agentPermissions } = await import(/* @vite-ignore */ path)
    const baseline = agentPermissions.find((item: { metadata: { name: string } }) => item.metadata.name === 'baseline-shop-web')
    baseline.status.phase = 'Active'
  })
  await expect(defaultScope).toContainText('已启用')

  // The group editor excludes both the baseline and legacy session grants.
  await page.locator('[data-test="rule-extra"]').click()
  const groupPanel = page.locator('[data-test="group-extra-permissions"]')
  await expect(groupPanel).toContainText('暂无全组额外授权')
  await expect(groupPanel).not.toContainText(/baseline-shop-web|perm-shop-wide|perm-shop-request/)

  // The unified wizard stores an extra grant on exactly one session, pinned
  // to the target UID. Opening the session for editing must read it back.
  await page.goto(groupSessionsPath)
  const name = `sess-grant-${Date.now().toString(36)}`
  const dialog = await configureGroupReadAndRequest(page, name)
  await dialog.locator('[data-test="wizard-advanced-toggle"]').click()
  const additions = dialog.locator('[data-test="session-resource-additions"]')
  await additions.locator('[data-test="session-resource-additions-add"]').click()
  await additions.locator('[data-test="session-resource-additions-type"]').click()
  await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').filter({ hasText: 'Deployment · apps' }).click()
  await additions.getByLabel('空间', { exact: true }).fill('online-shop')
  await additions.getByLabel('资源名称', { exact: true }).fill('web')
  await additions.getByLabel('对象 UID', { exact: true }).fill('deployment-web')
  await additions.getByRole('checkbox', { name: '选择操作 查看', exact: true }).check()
  await additions.locator('[data-test="session-resource-additions-save"]').click()
  await expect(additions).toContainText('允许的操作：查看')
  await dialog.locator('[data-test="wizard-next"]').click()
  await expect(dialog.locator('[data-test="session-preview"]')).toContainText('系统敏感资源保护')
  await dialog.locator('[data-test="wizard-submit"]').click()
  const row = page.locator('tr[data-row-key]').filter({ hasText: name })
  await expect(row).toContainText('资源组级 · shop-web')
  const grants = () =>
    page.evaluate(async () => {
      const path = '/src/api/mock/fixtures.ts'
      const { agentUnifiedSessions } = await import(/* @vite-ignore */ path)
      return agentUnifiedSessions.flatMap((session: { metadata: { name: string }; spec: { permissions?: { additions?: unknown[] } } }) =>
        (session.spec.permissions?.additions ?? []).map((rule) => ({ session: session.metadata.name, rule })),
      )
    })
  await expect.poll(grants).toEqual([
    {
      session: name,
      rule: {
        cluster: 'production-shanghai',
        target: { namespace: 'online-shop', kind: 'Deployment', apiVersion: 'apps/v1', name: 'web', uid: 'deployment-web' },
        operations: ['get'],
      },
    },
  ])
  await row.locator('[data-test^="session-more-"]').click()
  await page.getByRole('menuitem', { name: '查看有效权限' }).click()
  const effective = page.getByRole('dialog', { name: `有效权限 · ${name}` })
  await expect(effective.locator('[data-test="session-preview"]')).toContainText('继承作用域内允许的资源')
  await expect(effective).toContainText('访问 Secret 内容')
  await effective.getByRole('button', { name: '关闭', exact: true }).click()

  await row.locator(`[data-test="session-more-${name}"]`).click()
  await page.locator(`[data-test="session-edit-${name}"]`).click()
  const edit = page.getByRole('dialog', { name: `编辑会话 · ${name}` })
  const next = edit.locator('[data-test="wizard-next"]')
  await next.click()
  await next.click()
  await edit.locator('[data-test="wizard-advanced-toggle"]').click()
  const list = edit.locator('[data-test="session-resource-additions-list"]')
  await expect(list).toContainText('production-shanghai / online-shop / Deployment / web')
  await expect(list).toContainText('UID deployment-web · 允许的操作：查看')
  await screenshot(page, 'agent-session-permissions-modal')
  await list.locator('[data-test="session-resource-additions-remove-0"]').click()
  const remove = page.getByRole('tooltip').filter({ hasText: '移除该资源规则？' })
  await expect(remove).toContainText('会话不再对该对象额外授予已选操作')
  await remove.getByRole('button', { name: '确认移除' }).click()
  await expect(edit.locator('[data-test="session-resource-additions-empty"]')).toBeVisible()
  await next.click()
  await edit.locator('[data-test="wizard-submit"]').click()
  await expect(page.getByText(`会话 ${name} 已更新。`, { exact: false })).toBeVisible()
  await expect.poll(grants).toEqual([])
  await screenshot(page, 'agent-session-permissions')
})

test('extra grant creation explains a missing permission before submit', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('kubecube-mock-deny-permission-create', '1'))
  await login(page, `/control/agent/resource-groups/online-shop/shop-web?${scope}`)
  await openGroupRules(page)
  await page.locator('[data-test="rule-extra"]').click()
  await page.locator('[data-test="create-group-permission"]').click()
  const addDialog = page.getByRole('dialog', { name: '追加资源组授权 · shop-web' })
  await addDialog.getByPlaceholder('如 perm-shop-readonly').fill('perm-forbidden')
  await expect(addDialog.getByText('没有创建授权的权限')).toBeVisible()
  await expect(addDialog.getByRole('button', { name: /创\s*建/ })).toBeDisabled()
})

test('authorization tasks cover operations, direct execution, preview and the group simulator', async ({ page }) => {
  await login(page, `/control/agent/resource-groups/online-shop/shop-web?${scope}`)
  await openGroupRules(page)
  await page.locator('[data-test="rule-extra"]').click()

  // A group-scoped extra grant applies to every session of the group.
  const groupPanel = page.locator('[data-test="group-extra-permissions"]')
  await groupPanel.getByRole('button', { name: '追加组授权' }).click()
  const groupDialog = page.getByRole('dialog', { name: '追加资源组授权 · shop-web' })
  const groupName = `perm-group-e2e-${Date.now().toString(36)}`
  await groupDialog.getByPlaceholder('如 perm-shop-readonly').fill(groupName)
  await groupDialog.getByRole('button', { name: /创\s*建/ }).click()
  await expect(page.getByText(`额外授权 ${groupName} 已创建`)).toBeVisible()
  await expect(groupPanel.locator('tr').filter({ hasText: groupName })).toContainText('查看对象（含 YAML）')
  await groupPanel.getByRole('button', { name: '追加组授权' }).click()
  const secondGroupDialog = page.getByRole('dialog', { name: '追加资源组授权 · shop-web' })
  await secondGroupDialog.getByRole('button', { name: 'YAML 模式' }).click()
  const yamlDialog = page.getByRole('dialog', { name: 'YAML 模式 · AgentPermission' })
  await expect(yamlDialog).toBeVisible()
  await yamlDialog.getByRole('button', { name: /取\s*消/ }).click()
  await secondGroupDialog.getByRole('button', { name: /取\s*消/ }).click()

  // The same labeled target matches a session grant, which is excluded here.
  await page.locator('[data-test="rule-simulator"]').click()
  const simulator = page.locator('[data-test="permission-simulator"]')
  await expect(simulator.locator('[data-test="simulator-session"]')).toHaveCount(0)
  await expect(simulator.getByText('作用会话')).toHaveCount(0)
  await simulator.locator('[data-test="simulator-name"]').fill('web')
  await simulator.locator('[data-test="simulator-labels"]').fill('app=shop-web')
  await simulator.locator('[data-test="run-simulator"]').click()
  await expect(simulator.locator('[data-test="simulator-result"]')).toContainText('允许')
  await expect(simulator.locator('[data-test="simulator-result"]')).toContainText(groupName)
  await expect(simulator.locator('[data-test="simulator-result"]')).not.toContainText('perm-shop-wide')

  // The session simulator is no longer a row action. Check the same evaluator
  // against its legacy session fixture and the group grant just created.
  const sessionResult = await page.evaluate(async () => {
    const fixtures = '/src/api/mock/fixtures.ts'
    const grants = '/src/domain/agent-permission.ts'
    const simulator = '/src/domain/agent-permission-simulate.ts'
    const { agentPermissions, agentSessions, resourceGroups } = await import(/* @vite-ignore */ fixtures)
    const { sessionGrantsForSession, PERMISSION_SOURCE_LABELS } = await import(/* @vite-ignore */ grants)
    const { simulatePermissions } = await import(/* @vite-ignore */ simulator)
    const session = agentSessions.find((item: { metadata: { name: string } }) => item.metadata.name === 'sess-sandbox-deploy')
    const group = resourceGroups.find((item: { metadata: { uid: string } }) => item.metadata.uid === session.spec.groupRef.uid)
    const result = simulatePermissions({
      permissions: agentPermissions,
      group,
      session,
      members: group.members,
      operation: 'get',
      target: { namespace: 'online-shop', apiVersion: 'apps/v1', kind: 'Deployment', name: 'web', labels: { app: 'shop-web' } },
    })
    return {
      sources: Object.fromEntries(
        sessionGrantsForSession(agentPermissions, session).map((grant: { metadata: { name: string }; spec: { source: string } }) => [
          grant.metadata.name,
          PERMISSION_SOURCE_LABELS[grant.spec.source],
        ]),
      ),
      allowed: result.allowed,
      matches: result.matches.map((match: { name: string }) => match.name),
    }
  })
  expect(sessionResult.sources).toEqual({ 'perm-shop-wide': '手动添加', 'perm-shop-label': '手动添加', 'perm-shop-request': '申请生成' })
  expect(sessionResult.allowed).toBe(true)
  expect(sessionResult.matches).toEqual(expect.arrayContaining(['perm-shop-wide', groupName]))

  // Direct execution lives on the group grant editor and applies to the
  // entire group. Require an explicit execution choice and confirmation.
  await page.locator('[data-test="rule-simulator"]').click()
  await expect(simulator).toHaveCount(0)
  await groupPanel.getByRole('button', { name: '追加组授权' }).click()
  const addDialog = page.getByRole('dialog', { name: '追加资源组授权 · shop-web' })
  const name = `perm-ops-e2e-${Date.now().toString(36)}`
  await addDialog.getByPlaceholder('如 perm-shop-readonly').fill(name)
  await addDialog.locator('label.ant-radio-wrapper').filter({ hasText: '创建 / 删除对象' }).click()
  await expect(addDialog.getByText('请选择执行环境')).toBeVisible()
  await addDialog.locator('label.ant-radio-wrapper').filter({ hasText: '直接执行（高风险）' }).click()
  await expect(addDialog.getByText('直接执行会写入生产')).toBeVisible()
  await addDialog.getByRole('button', { name: /创\s*建/ }).click()
  const riskConfirm = page.locator('.ant-modal-confirm').filter({ hasText: '确认高风险授权' })
  await expect(riskConfirm).toBeVisible()
  await expect(riskConfirm).toContainText('groupRef:')
  await expect(riskConfirm).toContainText('name: shop-web')
  await expect(riskConfirm).not.toContainText('sessionRef:')
  await riskConfirm.getByRole('button', { name: /确认创建|确\s*认\s*创\s*建/ }).click()
  await expect(page.getByText(`额外授权 ${name} 已创建`)).toBeVisible()
  const row = groupPanel.locator('tr[data-row-key]').filter({ hasText: name })
  await expect(row).toContainText('手动添加')
  await expect(row).toContainText('online-shop')
  await expect(row).toContainText('创建 / 更新对象')
  await expect(row).toContainText('直接执行（高风险）')

  // The resolved preview is a read of the platform's sample, not a decision.
  await row.getByRole('button', { name: '预览', exact: true }).click()
  const previewDialog = page.getByRole('dialog', { name: `有效范围预览 · ${name}` })
  await expect(previewDialog).toBeVisible()
  await expect(previewDialog).toContainText('预览不是判定')
  await previewDialog.getByRole('button', { name: '关闭', exact: true }).click()
  await row.getByRole('button', { name: '撤销', exact: true }).click()
  const revoke = page.getByRole('tooltip').filter({ hasText: `撤销组授权 ${name}？` })
  await expect(revoke).toContainText('该组所有会话立即失去这条授权')
  await revoke.getByRole('button', { name: /撤\s*销/ }).click()
  await expect(page.getByText('组授权已撤销')).toBeVisible()
  await expect(row).toContainText('已撤销')

  // Sandbox network presets write the group policy the controller reads.
  await page.goto(`/control/agent/resource-groups/online-shop/shop-web?${scope}`)
  await openGroupRules(page)
  await page.locator('[data-test="rule-network"]').click()
  const networkPanel = page.locator('[data-test="group-sandbox-network"]')
  await networkPanel.getByRole('button', { name: '配置网络' }).click()
  const networkDialog = page.getByRole('dialog', { name: '配置沙箱网络 · shop-web' })
  await networkDialog.locator('[data-test="sandbox-preset-group"]').click()
  await networkDialog.locator('[data-test="save-sandbox-network"]').click()
  await expect(page.getByText('沙箱网络策略已保存')).toBeVisible()
  await expect(networkPanel).toContainText('资源组命名空间')
  await expect(networkPanel).toContainText('集群 DNS')
})

test('a temporary login failure keeps the account and the original destination for retry', async ({ page }) => {
  await page.goto('/login?next=%2Fplatform%2Fuser%2Flist')
  const account = page.getByPlaceholder('请输入账号')
  const password = page.getByPlaceholder('请输入密码')
  await account.fill('admin')
  await password.fill('test-only')
  await page.evaluate(async () => {
    const revision = performance
      .getEntriesByType('resource')
      .map((e) => e.name)
      .filter((name) => new URL(name).pathname === '/src/api/auth.ts')
      .at(-1)
    const { authApi } = await import(revision || '/src/api/auth.ts')
    const login = authApi.login
    authApi.login = async () => {
      authApi.login = login
      throw new Error('模拟登录服务暂不可用')
    }
  })
  const button = page.getByRole('button', { name: /登\s*录/ })
  await button.click()
  await expect(page.getByText('模拟登录服务暂不可用')).toBeVisible()
  await expect(account).toHaveValue('admin')
  await expect(password).toHaveValue('')
  await password.fill('Admin@12345')
  await button.click()
  await expect(page).toHaveURL(/\/platform\/user\/list/)
  await expect(page.getByRole('heading', { name: '用户管理', exact: true })).toBeVisible()
})
