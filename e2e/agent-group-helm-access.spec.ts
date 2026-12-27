import { expect, test, type Page } from '@playwright/test'

const scope = 'tenant=digital-retail&project=online-business&cluster=production-shanghai&namespace=online-shop'
const releaseName = 'shop-web-canary-release'
const reviewDigest =
  'mock-helm-digest:production-shanghai/online-shop/shop-web-canary-release:helm-release-shop-web-canary-release-uid:1:1.0.0'
const pageErrors = new WeakMap<Page, string[]>()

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

async function login(page: Page, next: string) {
  await page.goto(`/login?next=${encodeURIComponent(next)}`)
  await page.getByPlaceholder('请输入账号').fill('admin')
  await page.getByPlaceholder('请输入密码').fill('Admin@12345')
  await page.getByRole('button', { name: /登\s*录/ }).click()
  await expect(page).not.toHaveURL(/\/login/, { timeout: 20_000 })
}

/**
 * The console runs its in-browser mock adapter before the network. Wrap only the
 * group's helm-bindings path to record the preview and the confirmation, then
 * delegate to the same mock the rest of the UI uses, including its digest check
 * and the in-memory state update that makes the new binding visible.
 */
async function recordHelmBindingRequests(page: Page) {
  await page.evaluate(async () => {
    // Vite tags modules with their revision. Import the same client instance
    // the page uses, including that revision, when the app has been reloaded.
    const clientUrl = performance
      .getEntriesByType('resource')
      .map((entry) => entry.name)
      .filter((name) => new URL(name).pathname === '/src/api/http.ts')
      .at(-1)
    const httpModule = (await import(clientUrl || '/src/api/http.ts')) as {
      http: {
        defaults: {
          adapter?: (config: { baseURL?: string; url?: string; method?: string; data?: unknown }) => Promise<unknown>
        }
      }
    }
    const scopeWindow = window as unknown as {
      __helmBindingCalls: Array<Record<string, unknown>>
    }
    scopeWindow.__helmBindingCalls = []
    const originalAdapter = httpModule.http.defaults.adapter
    if (!originalAdapter) throw new Error('the in-browser mock adapter is not installed')

    httpModule.http.defaults.adapter = async (config) => {
      const url = `${config.baseURL || ''}${config.url || ''}`
      const path = (url.split('?')[0] || url).replace(/\/+$/, '') || '/'
      const method = (config.method || 'get').toUpperCase()
      if (path === '/api/v1/cube/resourcegroups/online-shop/shop-web/helm-bindings' && method === 'POST') {
        const body =
          typeof config.data === 'string'
            ? (JSON.parse(config.data) as Record<string, unknown>)
            : ((config.data || {}) as Record<string, unknown>)
        scopeWindow.__helmBindingCalls.push(body)
      }
      return originalAdapter(config)
    }
  })
}

test('group detail previews a Helm release and confirms the binding with the reviewed digest', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1000 })
  await login(page, `/control/agent/resource-groups/online-shop/shop-web?${scope}`)
  await expect(page.getByRole('heading', { name: '在线商城', exact: true })).toBeVisible()
  await recordHelmBindingRequests(page)

  const policy = page.locator('[data-test="group-access-policy"]')
  await expect(policy).toBeHidden()
  await page.locator('[data-test="open-group-rules"]').click()
  await expect(policy).toBeVisible()
  await expect(policy.getByText('权限上限', { exact: true }).first()).toBeVisible()
  await expect(policy.getByText('默认读取', { exact: true }).first()).toBeVisible()
  await expect(policy.getByText('操作上限', { exact: true }).first()).toBeVisible()
  await expect(policy.getByText('关联的 Helm Release', { exact: true }).first()).toBeVisible()

  // Legacy groups without an explicit read policy inherit three read classes.
  await expect(policy.locator('[data-test="group-rule-read"]')).toContainText('基本信息、事件、日志（系统默认）')
  await policy.locator('[data-test="edit-group-read-policy"]').click()
  const readDialog = page.locator('.ant-modal').filter({ hasText: '编辑默认读取' })
  await expect(readDialog).toBeVisible()
  await expect(readDialog.locator('[data-test="group-read-allow-members"]')).toBeChecked()
  for (const content of ['basic', 'events', 'logs']) {
    await expect(readDialog.locator(`[data-test="group-read-content-${content}"]`)).toBeChecked()
  }
  await expect(readDialog.locator('[data-test="group-read-content-yaml"]')).not.toBeChecked()
  await readDialog.getByRole('button', { name: /取\s*消/ }).click()
  await expect(readDialog).toBeHidden()

  await expect(policy.locator('[data-test="bind-helm-release"]')).toBeHidden()
  await policy.locator('[data-test="group-rule-helm"]').click()
  await policy.locator('[data-test="bind-helm-release"]').click()
  const dialog = page.locator('.ant-modal').filter({ hasText: '关联已有的 Helm Release' })
  await expect(dialog).toBeVisible()

  // An empty name cannot be previewed.
  await dialog.locator('[data-test="helm-binding-preview"]').click()
  await expect(dialog.getByText('请填写要关联的 Helm Release 名称', { exact: true })).toBeVisible()

  await dialog.locator('[data-test="helm-binding-name"]').fill(releaseName)
  await dialog.locator('[data-test="helm-binding-preview"]').click()
  const preview = dialog.locator('[data-test="helm-binding-preview-summary"]')
  await expect(preview).toBeVisible()
  await expect(preview).toContainText(releaseName)
  await expect(preview).toContainText('production-shanghai / online-shop')
  await expect(preview).toContainText('1.0.0')
  await expect(preview).toContainText('helm-release-shop-web-canary-release-uid')
  await expect(preview.locator('.ant-descriptions-item-content').filter({ hasText: /^1$/ }).first()).toHaveText('1')
  const previewRows = dialog.locator('.ant-table-tbody tr')
  await expect(previewRows.filter({ hasText: 'shop-web-canary' }).first()).toContainText('Deployment')

  const beforeConfirm = await page.evaluate(
    () => (window as unknown as { __helmBindingCalls: Array<Record<string, unknown>> }).__helmBindingCalls,
  )
  expect(beforeConfirm).toHaveLength(1)
  expect(beforeConfirm[0]).toMatchObject({ name: releaseName })
  expect(beforeConfirm[0]).not.toHaveProperty('confirm')

  await dialog.getByRole('button', { name: '确认关联', exact: true }).click()
  await expect(page.getByText('已关联 Helm Release', { exact: true })).toBeVisible()
  await expect(dialog).toHaveCount(0)

  const afterConfirm = await page.evaluate(
    () => (window as unknown as { __helmBindingCalls: Array<Record<string, unknown>> }).__helmBindingCalls,
  )
  expect(afterConfirm).toHaveLength(2)
  expect(afterConfirm[1]).toMatchObject({
    name: releaseName,
    confirm: true,
    digest: reviewDigest,
  })

  const bindingRow = policy.locator('table tr').filter({ hasText: releaseName }).first()
  await expect(bindingRow).toBeVisible()
  await expect(bindingRow).toContainText('online-shop')
  await expect(bindingRow).toContainText('1.0.0 / 1')
  await expect(policy.getByText('权限上限', { exact: true }).first()).toBeVisible()
})
