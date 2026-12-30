import { test, expect, type Page } from '@playwright/test'

const scope = 'tenant=digital-retail&project=online-business&cluster=production-shanghai&namespace=online-shop'
type Call = {
  url: string
  method: string
  params?: Record<string, string | number | boolean>
  data?: { objects?: Array<{ metadata: { name: string } }> }
}
const pageErrors = new WeakMap<Page, string[]>()
test.afterEach(async ({ page }) => {
  expect(pageErrors.get(page)).toEqual([])
})

// The Vite adapter lives in the page, before browser network interception.
// Keep real API requests blocked and record just the operations under test.
async function open(page: Page, path: string, scenario = '') {
  const errors: string[] = []
  pageErrors.set(page, errors)
  page.on('pageerror', (error) => errors.push(error.message))
  // Prevent unrelated Vite hot reloads from replacing the instrumented mock during a run.
  await page.routeWebSocket(/\/\?token=/, () => {})
  await page.route('**/api/v1/cube/**', (route) => route.abort())
  const calls: Call[] = []
  await page.exposeFunction('captureResource', (call: Call) => {
    calls.push(call)
  })
  await page.addInitScript(() => performance.setResourceTimingBufferSize(2000))
  await page.goto('/login?next=' + encodeURIComponent(path + '?' + scope))
  await page.getByPlaceholder('请输入账号').waitFor()
  await page.evaluate(async (scenario) => {
    const url = performance.getEntriesByType('resource').find((entry) => new URL(entry.name).pathname === '/src/api/http.ts')?.name
    if (!url) throw new Error('No API module found')
    const { http } = await import(url)
    const original = http.defaults.adapter
    if (typeof original !== 'function') throw new Error('Requires the browser mock adapter')
    const browser = window as unknown as { captureResource: (request: Call) => Promise<void> }
    let failed = false
    let logTail = 0
    http.defaults.adapter = async (req: {
      url: string
      method: string
      data?: string
      params?: Record<string, string | number | boolean>
    }) => {
      const url = req.url
      const method = req.method.toUpperCase()
      const ok = (data: unknown) => ({ config: req, status: 200, headers: {}, data })
      const reject = (status: number, message: string) => {
        throw { config: req, response: { status, data: { message } } }
      }
      const data = req.data ? JSON.parse(req.data) : undefined
      if (/\/(deployments|customresourcedefinitions|widgets|externalAccess|logs|yaml\/deploy)(\/|$)/.test(url))
        await browser.captureResource({ method, url, data, params: req.params })
      if (url.endsWith('/yaml/deploy')) {
        if (!req.params?.dryRun && data.objects[0].metadata.name === 'second' && !failed) {
          failed = true
          reject(422, '模拟第二项失败')
        }
        return ok(null)
      }
      if (url.includes('/externalAccess/') && scenario === 'denied') reject(403, 'Forbidden')
      if (url.includes('/logs/') && scenario === 'logs') {
        const from = Number(req.params?.offsetFrom)
        const lines =
          from === -500 ? (logTail++ ? ['tail', 'fresh'] : ['tail']) : from === -1000 ? ['middle', 'tail'] : ['oldest', 'middle']
        return ok({
          info: {},
          selection: {
            referencePoint: { timestamp: 'base', lineNum: 0 },
            logFilePosition: 'end',
            offsetFrom: from,
            offsetTo: Number(req.params?.offsetTo),
          },
          logs: lines.map((content) => ({ timestamp: content, content })),
        })
      }
      if (
        method === 'GET' &&
        ((scenario === 'list' && url.endsWith('/deployments')) || (scenario === 'crd' && url.endsWith('/customresourcedefinitions')))
      ) {
        const response = await original({ ...req, params: { ...req.params, pageSize: 100, pageNum: 1 } })
        const params = req.params || {}
        const items = structuredClone(response.data.items)
        const source = items[0]
        if (scenario === 'crd') source.spec.versions.unshift({ name: 'v0', served: false, storage: false })
        while (items.length < 13)
          items.push({ ...source, metadata: { ...source.metadata, name: 'zz-item-' + items.length, uid: 'id-' + items.length } })
        if (params.sortName === 'metadata.name')
          items.sort(
            (a: { metadata: { name: string } }, b: { metadata: { name: string } }) =>
              a.metadata.name.localeCompare(b.metadata.name) * (params.sortOrder === 'asc' ? 1 : -1),
          )
        const first = (Number(params.pageNum) - 1) * Number(params.pageSize)
        return ok({ items: items.slice(first, first + Number(params.pageSize)), total: items.length })
      }
      return original(req)
    }
  }, scenario)
  await page.getByPlaceholder('请输入账号').fill('admin')
  await page.getByPlaceholder('请输入密码').fill('Admin@12345')
  await page.getByRole('button', { name: /登\s*录/ }).click()
  await expect(page).not.toHaveURL(/\/login/, { timeout: 25000 })
  return calls
}
async function paste(page: Page, content: string) {
  const editor = page.locator('.monaco-editor:visible').first()
  await editor.locator('.view-lines').click({ position: { x: 15, y: 10 } })
  // Monaco binds Select All to the Desktop Chrome profile's Windows UA.
  // Chromium handles paste using the host OS shortcut.
  await page.keyboard.press('Control+a')
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.evaluate((text) => navigator.clipboard.writeText(text), content)
  await page.keyboard.press('ControlOrMeta+v')
}
test('deployment draft survives two form and YAML switches with validation', async ({ page }) => {
  await open(page, '/control/deployments/create')
  const name = page.getByPlaceholder('例如 order-service')
  await name.fill('ux-demo')
  for (let i = 0; i < 2; i++) {
    await page.getByText('YAML 编辑', { exact: true }).click()
    await expect(page.locator('.monaco-editor').first()).toContainText('ux-demo')
    await page.getByText('表单配置', { exact: true }).click()
    await expect(name).toHaveValue('ux-demo')
  }
  await page.getByPlaceholder('registry/image:tag').fill('')
  await page.getByRole('button', { name: '确认创建' }).click()
  await expect(page.getByText(/请输入不含空格的镜像地址/)).toBeVisible()
  await expect(page.getByPlaceholder('registry/image:tag')).toBeFocused()
  await expect(name).toHaveValue('ux-demo')
})
for (const kind of ['list', 'crd']) {
  test(kind + ' sends requested sort keys and displays the second page', async ({ page }) => {
    const calls = await open(page, kind === 'list' ? '/control/deployments/list' : '/control/crd/Namespaced', kind)
    const rows = page.locator('main tr[data-row-key]')
    await expect(rows).toHaveCount(10)
    if (kind === 'crd') await expect(page.getByRole('button', { name: /v0.*停用/ }).first()).toBeDisabled()
    await page
      .locator('main th')
      .filter({ hasText: kind === 'list' ? '名称' : 'API 组' })
      .first()
      .click()
    await expect.poll(() => calls.at(-1)?.params?.sortName).toBe(kind === 'list' ? 'metadata.name' : 'spec.group')
    if (kind === 'list') await expect(rows.first()).toContainText('inventory-service')
    const first = await rows.first().getAttribute('data-row-key')
    await page.locator('.ant-pagination-item-2').click()
    await expect(rows).toHaveCount(3)
    expect(await rows.first().getAttribute('data-row-key')).not.toBe(first)
    expect(calls.at(-1)?.params?.pageNum).toBe(2)
    await page.locator('.ant-pagination-item-1').click()
    await expect(rows).toHaveCount(10)
  })
}
test('multi-object dry run, closing guard and retries only failed names', async ({ page }) => {
  const calls = await open(page, '/control/configmaps/list')
  await page.locator('main').getByRole('button', { name: 'YAML 编排' }).click()
  const draft = ['first', 'second', 'third']
    .map((name) => 'apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: ' + name + '\n')
    .join('---\n')
  await paste(page, draft)
  const drawer = page.getByRole('dialog').filter({ hasText: 'YAML 编排' })
  await expect(drawer.getByRole('button', { name: /创建对象（3）/ })).toBeVisible()
  await expect(drawer.getByRole('button', { name: 'Dry Run 校验' })).toBeEnabled()
  await drawer.getByRole('button', { name: /取\s*消/ }).click()
  await page.getByRole('button', { name: '继续编辑' }).click()
  await expect(drawer.getByRole('button', { name: /创建对象/ })).toBeDisabled()
  await drawer.getByRole('button', { name: 'Dry Run 校验' }).click()
  await drawer.getByRole('button', { name: /创建对象/ }).click()
  await expect(drawer).toContainText('模拟第二项失败')
  await expect(drawer.getByRole('link', { name: '查看详情' })).toHaveCount(2)
  await paste(page, draft.replace('name: second', 'name: second\ndata: {status: fixed}'))
  await drawer.getByRole('button', { name: 'Dry Run 校验' }).click()
  await drawer.getByRole('button', { name: /仅创建剩余对象/ }).click()
  await expect(drawer.getByRole('link', { name: '查看详情' })).toHaveCount(3)
  expect(calls.filter((c) => c.url.endsWith('/yaml/deploy') && !c.params?.dryRun).map((c) => c.data?.objects?.[0]?.metadata.name)).toEqual([
    'first',
    'second',
    'third',
    'second',
  ])
})
test('external access failure prevents saves and destructive reset', async ({ page }) => {
  const calls = await open(page, '/control/services/payment-gateway/extrnal', 'denied')
  await expect(page.getByText('外部访问读取失败')).toBeVisible()
  await expect(page.locator('main').getByRole('button', { name: /^保\s*存$/ })).toBeDisabled()
  expect(calls.some((c) => c.method === 'POST')).toBe(false)
})
test('two earlier log windows followed by a tail refresh keep all distinct lines', async ({ page }) => {
  const calls = await open(page, '/control/pods/shop-web-00-x7d9f/log', 'logs')
  const more = page.getByRole('button', { name: '加载更早' })
  await more.click()
  await expect(page.locator('main pre').first()).toContainText('middle')
  await more.click()
  await expect(page.locator('main pre').first()).toContainText('oldest')
  await page.locator('main').getByRole('switch').last().click()
  await expect(page.locator('main pre').first()).toContainText('fresh')
  await expect(page.locator('main')).toContainText('已加载 4 行')
  expect(
    calls
      .filter((c) => c.url.includes('/logs/'))
      .slice(0, 4)
      .map((c) => c.params?.offsetFrom),
  ).toEqual([-500, -1000, -1500, -500])
})
