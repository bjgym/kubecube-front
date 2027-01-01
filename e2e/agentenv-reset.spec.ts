import { expect, test, type Page } from '@playwright/test'

const environment = {
  id: 'env-reset',
  name: 'shop-test',
  cluster: 'production-shanghai',
  namespace: 'online-shop',
  status: 'running',
  isolation_mode: 'space_shared',
  owner_user: 'admin',
  exposed_endpoints: [],
  resource_refs: [],
}
const preview = {
  revision: 'revision-one',
  repositories: [
    { directory: 'app', changes: ' M service.ts' },
    { directory: 'docs', changes: '?? draft.md' },
  ],
  seed_aliases: ['orders'],
  hooks: [{ alias: 'queue', instance_id: 42, shared: true, script: 'echo reset-queue' }],
  browser_enabled: true,
  reset_script: 'echo reset-template',
}

test.use({ viewport: { width: 1600, height: 900 } })

async function openEnvironment(
  page: Page,
  options: { brokenPreview?: boolean; stale?: boolean; unavailable?: boolean; ide?: boolean } = {},
) {
  const submissions: unknown[] = []
  let loads = 0
  await page.route('**/api/v1/agentenv/**', (route) => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    if (path.endsWith('/v1/environments/env-reset/reset-preview') && req.method() === 'GET') {
      loads++
      if (options.brokenPreview) return route.fulfill({ status: 503, json: { error: '预览暂不可用' } })
      // In the two-stage IDE reset, repeated reads see the same revision until the first write.
      const initial = options.ide ? submissions.length === 0 : loads === 1
      return route.fulfill({
        json: {
          ...preview,
          ide_available: options.ide,
          ide_active: options.ide,
          repositories: options.unavailable ? [{ directory: 'app', changes: '', unavailable: true }] : preview.repositories,
          revision: initial ? preview.revision : 'revision-two',
        },
      })
    }
    if (req.method() !== 'GET') {
      submissions.push({ path, method: req.method(), body: req.postDataJSON() })
      if (options.stale && submissions.length === 1) return route.fulfill({ status: 409, json: { error: '预览已过期' } })
      return route.fulfill({ json: environment })
    }
    if (path.endsWith('/v1/environments')) return route.fulfill({ json: { items: [environment], total: 1 } })
    return route.fulfill({ json: { items: [], total: 0 } })
  })
  const path =
    '/control/agentenv/environments?tenant=digital-retail&project=online-business&cluster=production-shanghai&namespace=online-shop'
  await page.goto('/login?next=' + encodeURIComponent(path))
  await page.getByPlaceholder('请输入账号').fill('admin')
  await page.getByPlaceholder('请输入密码').fill('Admin@12345')
  await page.getByRole('button', { name: /登\s*录/ }).click()
  const row = page.getByRole('row').filter({ hasText: 'shop-test' })
  const openReset = async () => {
    await row.getByRole('button', { name: 'shop-test 更多操作', exact: true }).click()
    await page.getByRole('menuitem', { name: '重置', exact: true }).click()
  }
  await openReset()
  const dialog = page.getByRole('dialog', { name: '重置环境：shop-test' })
  await expect(dialog).toBeVisible()
  return { openReset, dialog, submissions, submit: dialog.getByRole('button', { name: '执行重置' }) }
}

test('environment name stays visible alongside actions on desktop and narrow screens', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const { dialog, submissions } = await openEnvironment(page)
  await dialog.getByRole('button', { name: /取\s*消/ }).click()
  const row = page.getByRole('row').filter({ hasText: environment.name })
  const name = row.getByRole('button', { name: environment.name, exact: true })
  await expect(name).toHaveAttribute('data-env-id', environment.id)
  await expect(name).toBeInViewport({ ratio: 1 })
  await page.setViewportSize({ width: 320, height: 844 })
  await expect(row.getByRole('cell')).toHaveCount(1)
  await expect(row.getByText(`${environment.id} · 临时卷`, { exact: true })).toBeVisible()
  await expect(name).toBeInViewport({ ratio: 1 })
  await expect(row.getByRole('button', { name: '云端 IDE' })).toBeInViewport({ ratio: 1 })
  const more = row.getByRole('button', { name: 'shop-test 更多操作' })
  await expect(more).toBeInViewport({ ratio: 1 })
  await more.click()
  await page.getByRole('menuitem', { name: '销毁' }).click()
  const confirmation = page.getByRole('dialog', { name: /销毁环境 shop-test/ })
  await expect(confirmation).toContainText(environment.id)
  await confirmation.getByRole('button', { name: /取\s*消/ }).click()
  expect(submissions).toEqual([])
})

test('workspace reset previews both checkouts, requires opt-in and cancels without a write', async ({ page }) => {
  const { dialog, openReset, submissions, submit } = await openEnvironment(page)
  for (const fragment of [
    'production-shanghai / online-shop',
    '/workspace/app',
    'service.ts',
    '/workspace/docs',
    'draft.md',
    'orders',
    '共享中间件',
    'queue',
    'echo reset-queue',
    'echo reset-template',
  ])
    await expect(dialog).toContainText(fragment)
  await expect(dialog.getByRole('checkbox')).toHaveCount(5)
  await expect(dialog.getByRole('checkbox', { checked: true })).toHaveCount(0)
  await expect(submit).toBeDisabled()
  const git = dialog.getByRole('checkbox', { name: '重置 Git 工作区' })
  await git.check()
  await expect(submit).toBeEnabled()
  await git.uncheck()
  await expect(submit).toBeDisabled()
  await git.check()
  await dialog.getByRole('button', { name: /取\s*消/ }).click()
  await expect(dialog).toBeHidden()
  await openReset()
  await expect(git).not.toBeChecked()
  await expect(submit).toBeDisabled()
  expect(submissions).toEqual([])
  await git.check()
  await submit.click()
  await expect(dialog).toBeHidden()
  expect(submissions).toEqual([
    {
      path: '/api/v1/agentenv/v1/environments/env-reset/reset',
      method: 'POST',
      body: {
        preview_revision: 'revision-two',
        reset_git: true,
        reset_middlewares: false,
        reset_browser: false,
        reset_script: false,
        reset_hooks: [],
      },
    },
  ])
})

test('Git and IDE resets are independent even when the IDE is active', async ({ page }) => {
  const { dialog, openReset, submissions, submit } = await openEnvironment(page, { ide: true })
  const ide = dialog.getByRole('checkbox', { name: /重置 IDE 设置和扩展/ })
  const git = dialog.getByRole('checkbox', { name: '重置 Git 工作区' })
  await expect(dialog).toContainText('将先停止云端 IDE 并撤销 IDE 预览端口')
  await expect(ide).not.toBeChecked()
  await git.check()
  await submit.click()
  await expect(dialog).toBeHidden()
  await openReset()
  await expect(git).not.toBeChecked()
  await ide.check()
  await submit.click()
  await expect(dialog).toBeHidden()
  expect(submissions).toMatchObject([
    { body: { preview_revision: 'revision-one', reset_git: true, reset_ide: false } },
    { body: { preview_revision: 'revision-two', reset_git: false, reset_ide: true } },
  ])
})

test('stale reset forces a new review and only submits explicitly selected scripts', async ({ page }) => {
  const { dialog, submissions, submit } = await openEnvironment(page, { stale: true })
  await dialog.getByRole('checkbox', { name: /清空浏览器状态/ }).check()
  await submit.click()
  await expect(dialog).toContainText('预览已过期')
  await expect(submit).toBeDisabled()
  await dialog.getByRole('button', { name: '重新预览' }).click()
  await expect(dialog.getByRole('checkbox', { name: /清空浏览器状态/ })).not.toBeChecked()
  await expect(submit).toBeDisabled()
  await dialog.getByRole('checkbox', { name: /执行共享中间件钩子/ }).check()
  await dialog.getByRole('checkbox', { name: '执行模板重置脚本' }).check()
  await submit.click()
  await expect(dialog).toBeHidden()
  expect(submissions).toHaveLength(2)
  expect(submissions[1]).toMatchObject({
    body: {
      preview_revision: 'revision-two',
      reset_git: false,
      reset_middlewares: false,
      reset_browser: false,
      reset_script: true,
      reset_hooks: ['queue'],
    },
  })
})

test('an unreadable preview cannot confirm or implicitly reset a repository', async ({ page }) => {
  const options = { brokenPreview: true, unavailable: true }
  const { dialog, submissions, submit } = await openEnvironment(page, options)
  await expect(dialog).toContainText('预览暂不可用')
  await expect(submit).toBeDisabled()
  options.brokenPreview = false
  await dialog.getByRole('button', { name: '重新预览' }).click()
  await expect(dialog.getByRole('checkbox', { name: '重置 Git 工作区' })).toBeDisabled()
  await expect(submit).toBeDisabled()
  await dialog.getByRole('checkbox', { name: /重跑独占中间件/ }).check()
  await submit.click()
  await expect(dialog).toBeHidden()
  expect(submissions).toHaveLength(1)
  expect(submissions[0]).toMatchObject({
    body: { reset_middlewares: true, reset_git: false, reset_hooks: [], reset_script: false, reset_browser: false },
  })
})
