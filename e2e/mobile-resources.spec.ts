import { expect, test, type Page } from '@playwright/test'

const scope = 'tenant=digital-retail&project=online-business&cluster=production-shanghai&namespace=online-shop'
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const sidebar = (page: Page) => page.getByRole('navigation', { name: '二级导航' })

test.use({ hasTouch: true })

test.beforeEach(async ({ page }) => {
  await page.route('**/api/v1/cube/**', (route) => route.abort())
  await page.goto('/login')
  await page.getByPlaceholder('请输入账号').fill('admin')
  await page.getByPlaceholder('请输入密码').fill('Admin@12345')
  await page.getByRole('button', { name: /登\s*录/ }).tap()
  await expect(page).not.toHaveURL(/\/login/)
  await page.goto('/control/deployments/list?' + scope)
  await expect(page.getByText('search-api', { exact: true }).first()).toBeVisible()
})

for (const width of [390, 760, 761, 991, 992]) {
  test('navigate to a Pod and log search by touch at width ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await button(page, '资源控制台').tap()
    await expect(page).toHaveURL(/\/control\/dashboard/)
    const expand = button(page, '展开导航')
    const collapse = button(page, '收起导航')
    const menu = sidebar(page)
    if (width <= 991) await expect(expand).toHaveAttribute('aria-expanded', 'false')
    await expand.tap()
    await collapse.tap()
    await expect(menu).toBeHidden()
    await expand.tap()
    await menu.getByRole('button', { name: '云环境' }).tap()
    await menu.getByRole('button', { name: '工作负载' }).tap()
    await menu.getByRole('button', { name: 'Pods', exact: true }).tap()
    await expect(page).toHaveURL(/\/control\/pods\/list/)
    if (width <= 991) await expect(menu).toBeHidden()
    const pod = page.getByRole('article').first()
    const podName = await pod.getAttribute('aria-label')
    expect(podName).toBeTruthy()
    await pod.getByRole('button', { name: podName!, exact: true }).tap()
    await expect(page.getByRole('heading', { name: podName!, exact: true })).toBeVisible()
    if (width <= 991) await expand.tap()
    await menu.getByRole('button', { name: '日志中心' }).tap()
    await menu.getByRole('button', { name: '日志查询', exact: true }).tap()
    await expect(page).toHaveURL(/\/control\/lens\/normal/)
    if (width <= 991) await expect(menu).toBeHidden()
    await page.goBack()
    await expect(page.getByRole('heading', { name: podName!, exact: true })).toBeVisible()
  })
}

test('workspace fields, search and plugin switches fit without horizontal scrolling', async ({ page }) => {
  for (const width of [1024, 992]) {
    await page.setViewportSize({ width, height: 800 })
    const fields = page.locator('.scope-bar .ant-select')
    await expect(fields).toHaveCount(4)
    expect(await fields.evaluateAll((nodes) => nodes.every((node) => node.clientWidth >= 120))).toBe(true)
    await expect(page.getByRole('article', { name: 'search-api' })).toBeVisible()
  }
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 740 })
    const input = page.getByPlaceholder('按名称搜索…')
    const search = page.getByRole('button', { name: /^搜\s*索$/ })
    const field = await input.boundingBox()
    const action = await search.boundingBox()
    expect(Math.abs(field!.y + field!.height / 2 - action!.y - action!.height / 2)).toBeLessThan(2)
    await button(page, '当前工作空间').tap()
    const drawer = page.getByRole('dialog')
    await expect(drawer.locator('.scope-drawer-field')).toHaveCount(4)
    await expect.poll(() => drawer.evaluate((node) => Math.round(node.getBoundingClientRect().bottom - innerHeight))).toBe(0)
    await page.keyboard.press('Escape')
    await expect(drawer).toBeHidden()
    await button(page, '打开插件控制台').tap()
    const switches = drawer.getByRole('switch')
    await expect(switches.first()).toBeInViewport({ ratio: 1 })
    expect(await switches.evaluateAll((nodes) => nodes.every((el) => el.getBoundingClientRect().right <= innerWidth))).toBe(true)
    await switches.last().scrollIntoViewIfNeeded()
    await expect(switches.last()).toBeInViewport({ ratio: 1 })
    await page.keyboard.press('Escape')
    await expect(drawer).toBeHidden()
  }
})

test('drawer closes on Escape and history changes without changing the desktop preference', async ({ page }) => {
  const expand = button(page, '展开导航')
  await button(page, '收起导航').click()
  await page.setViewportSize({ width: 568, height: 320 })
  await button(page, '资源控制台').tap()
  await expect(page).toHaveURL(/\/control\/dashboard/)
  await expand.tap()
  await expect(sidebar(page)).toBeVisible()
  expect(await page.evaluate(() => document.elementFromPoint(innerWidth - 18, 22)?.closest('.shell-header'))).toBeNull()
  await page.keyboard.press('Escape')
  await expect(expand).toBeFocused()
  await expand.tap()
  await expect(sidebar(page)).toBeVisible()
  await page.goBack()
  await expect(sidebar(page)).toBeHidden()
  await page.setViewportSize({ width: 1300, height: 800 })
  await expect(expand).toBeVisible()
  await expand.click()
  await expect(sidebar(page)).toBeVisible()
  await expect(button(page, 'search-api 调整副本数')).toBeVisible()
})

test('compact Pod actions stay on the selected row through paging and sorting', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 })
  await page.goto('/control/pods/list?' + scope)
  const rows = page.getByRole('article')
  await expect(rows).toHaveCount(10)
  await button(page, '下一页').tap()
  await expect(rows).toHaveCount(2)
  await expect(rows.first()).toContainText('shop-web-10-x7d9f')
  await page.getByRole('combobox', { name: '资源排序' }).tap()
  await page.getByText('名称 · 升序', { exact: true }).tap()
  await expect(rows).toHaveCount(10)
  await expect(rows.first()).toContainText('order-service-01-x7d9f')
  await page.getByRole('combobox', { name: '每页条数' }).tap()
  await page.getByText('20 条/页', { exact: true }).tap()
  await expect(rows).toHaveCount(12)
  await button(page, 'order-service-01-x7d9f 更多操作').tap()
  await expect(page.getByRole('menuitem', { name: '终端' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: '调整副本数' })).toHaveCount(0)
  await page.getByRole('menuitem', { name: '查看日志' }).tap()
  await expect(page).toHaveURL(/\/control\/pods\/order-service-01-x7d9f\/log/)
})

test('compact rows keep long similar names, namespace and actions on the same target', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  // Only the Vite mock data inside this isolated browser context is modified.
  const fixture = '/src/api/mock/fixtures.ts'
  const names = await page.evaluate(async (path) => {
    const { resources } = await import(path)
    const names: string[] = []
    for (const row of resources.deployments) {
      if (row.metadata.namespace !== 'online-shop') continue
      row.metadata.name = 'payment-processing-reconciliation-service-shanghai-0' + names.length
      names.push(row.metadata.name)
    }
    return names
  }, fixture)
  expect(names).toHaveLength(5)
  await button(page, '刷新').tap()
  const cards = page.getByRole('article')
  await expect(cards).toHaveCount(5)
  await expect(button(page, '部署应用')).toBeInViewport({ ratio: 1 })
  for (const name of names) {
    const card = page.getByRole('article', { name, exact: true })
    await expect(card).toContainText('online-shop')
    await expect(card).toContainText(/运行正常|副本未就绪/)
    const label = card.getByRole('button', { name, exact: true })
    await label.scrollIntoViewIfNeeded()
    await expect(label).toBeInViewport({ ratio: 1 })
    await expect(card.getByRole('button', { name: name + ' 更多操作' })).toBeInViewport({ ratio: 1 })
    await label.tap({ trial: true })
  }
  const targets = [await cards.first().getAttribute('aria-label'), await cards.last().getAttribute('aria-label')]
  expect(new Set(targets).size).toBe(2)
  for (const [i, name] of targets.entries()) {
    await button(page, name + ' 更多操作').tap()
    await page.getByRole('menuitem', { name: '调整副本数' }).tap()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText('production-shanghai / online-shop / Deployment / ' + name)
    await dialog.getByRole('spinbutton').fill(String(11 + i))
    await dialog.getByRole('button', { name: '确认调整' }).tap()
    await expect(dialog).toBeHidden()
    await expect(page.getByRole('article', { name: name!, exact: true })).toContainText('/' + (11 + i))
  }
  const changed = await page.evaluate(async (path) => {
    const { resources } = await import(path)
    return Object.fromEntries(
      resources.deployments.filter((d: any) => d.spec.replicas >= 11).map((d: any) => [d.metadata.name, d.spec.replicas]),
    )
  }, fixture)
  expect(changed).toEqual({ [targets[0]!]: 11, [targets[1]!]: 12 })
  await page.setViewportSize({ width: 320, height: 740 })
  await expect.poll(() => page.locator('.shell-main').evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
  await button(page, targets[0]!).tap()
  await expect(page.getByRole('heading', { name: targets[0]!, exact: true })).toBeVisible()
})
