import { expect, test, type Locator, type Page } from '@playwright/test'

const scope = 'tenant=digital-retail&project=online-business&cluster=production-shanghai&namespace=online-shop'
const pageErrors = new WeakMap<Page, string[]>()
const consoleErrors = new WeakMap<Page, string[]>()

const template = {
  id: 7,
  name: 'legacy-template',
  tenant: 'digital-retail',
  project: 'online-business',
  description: '既有工具链、Git、脚本和环境变量',
  runtime_image: 'runtime:legacy',
  toolchain: { enabled: true, tools: { node: '20.11.0' } },
  runtime_resources: {},
  agent_cli_config: {},
  env_schema: [
    { key: 'MULTICA_SERVER_URL', label: 'Multica Server URL', type: 'url', required: true, group: 'multica' },
    {
      key: 'MULTICA_TOKEN',
      label: 'Multica Token',
      type: 'secret',
      required: true,
      group: 'multica',
      credential_type: 'multica_token',
    },
  ],
  browser_enabled: true,
  browser_spec: { enable_novnc: true, shm_size: '1Gi' },
  middleware_presets: [],
  dynamic_middleware_policy: {
    enabled: true,
    allowed_templates: [],
    allow_shared_attach: true,
    max_instances: 6,
    max_cpu_millicores: 4000,
    max_memory_mb: 8192,
    allow_pod_self_mutate: true,
  },
  git_config: {
    repo_url: 'https://git.example/existing.git',
    branch: 'main',
    auth_secret_name: 'git-auth',
    subdir: 'existing',
  },
  bootstrap_hooks: {
    wait_tcp_targets: ['mysql:3306'],
    bootstrap_script: 'echo bootstrap',
    reset_script: 'echo reset',
  },
  network_policy_spec: { mode: 'standard' },
  default_ttl_minutes: 240,
}

test.beforeEach(async ({ page }) => {
  const errors: string[] = []
  const consoleLog: string[] = []
  pageErrors.set(page, errors)
  consoleErrors.set(page, consoleLog)
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    // Ant Design's static `message.success` logs this dev warning as a console
    // error; it is pre-existing application noise unrelated to the modal.
    if (message.text().startsWith('Warning: [antd: message] Static function can not consume context')) return
    consoleLog.push(message.text())
  })
  await page.addInitScript(() => {
    if (location.protocol.startsWith('http')) localStorage.setItem('kubecube-cordis.locale', 'zh-Hans')
  })
  await page.route('**/api/v1/agentenv/**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: [], total: 0 }) }),
  )
  await page.route('**/api/v1/agentenv/v1/environments/*/toolchain', (route) => route.fulfill({ json: { state: 'ready', tools: [] } }))
})

test.afterEach(async ({ page }) => {
  expect(pageErrors.get(page), 'the console must not throw an uncaught rendering or routing error').toEqual([])
  expect(consoleErrors.get(page), 'the console must not emit unexpected error logs').toEqual([])
})

async function login(page: Page, next: string) {
  await page.goto(`/login?next=${encodeURIComponent(next)}`)
  await page.getByPlaceholder('请输入账号').fill('admin')
  await page.getByPlaceholder('请输入密码').fill('Admin@12345')
  await page.getByRole('button', { name: /登\s*录/ }).click()
  await expect(page).not.toHaveURL(/\/login/, { timeout: 20_000 })
}

async function screenshot(page: Page, name: string) {
  await page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
}

function collapsePanel(dialog: Locator, label: string) {
  return dialog.locator('.ant-collapse-item').filter({ hasText: label })
}

function collapseHeader(dialog: Locator, label: string) {
  return collapsePanel(dialog, label).locator('.ant-collapse-header')
}

test('runtime templates save managed workspace storage and IDE defaults', async ({ page }) => {
  const items: Record<string, unknown>[] = []
  await page.route('**/api/v1/agentenv/v1/env-templates', (route) => {
    const request = route.request()
    if (request.method() === 'GET') return route.fulfill({ json: { items, total: items.length } })
    expect(request.method()).toBe('POST')
    const saved = { ...request.postDataJSON(), id: 123 }
    items.push(saved)
    return route.fulfill({ json: saved, status: 201 })
  })
  await login(page, `/control/agentenv/templates?${scope}`)
  await page.getByRole('button', { name: '新建环境模板' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('模板名称').fill('ide-development')
  const storage = dialog.getByRole('combobox', { name: '工作区存储' })
  await expect(dialog.getByText('托管 PVC', { exact: true })).toBeVisible()
  await storage.click()
  await page.locator('.ant-select-dropdown:visible').getByText('外部静态 PVC', { exact: true }).click()
  await dialog.getByLabel('外部 PVC 名称').fill('existing-claim')
  await expect(dialog).toContainText('仅托管 PVC 支持云端 IDE')
  await expect(dialog.getByLabel('工作区容量')).toBeHidden()
  await storage.click()
  await page.locator('.ant-select-dropdown:visible').getByText('托管 PVC', { exact: true }).click()
  await dialog.getByLabel('工作区容量').fill('20Gi')
  await dialog.getByLabel('存储类').fill('fast-ssd')
  await dialog.getByRole('combobox', { name: '默认 IDE 规格' }).click()
  await page.locator('.ant-select-dropdown:visible').getByText('增强', { exact: true }).click()
  await dialog.getByLabel('空闲回收时间（分钟）').fill('90')
  await dialog.getByRole('button', { name: '保存模板' }).click()
  await expect(dialog).toBeHidden()
  expect(items[0]).not.toHaveProperty('workspace_pvc_name')
  expect(items).toMatchObject([
    {
      name: 'ide-development',
      workspace_pvc_enabled: true,
      workspace_storage_size: '20Gi',
      workspace_storage_class: 'fast-ssd',
      ide_spec: { default_profile: 'enhanced', idle_timeout_minutes: 90 },
    },
  ])
  await page
    .getByRole('row')
    .filter({ hasText: 'ide-development' })
    .getByRole('button', { name: /编\s*辑/ })
    .click()
  await expect(dialog.getByLabel('工作区容量')).toHaveValue('20Gi')
  await expect(dialog.getByLabel('存储类')).toHaveValue('fast-ssd')
  await expect(dialog.getByLabel('空闲回收时间（分钟）')).toHaveValue('90')
  await expect(dialog.getByText('增强', { exact: true })).toBeVisible()
})

test('env template modal keeps optional sections collapsed and saves multi-repository Git config', async ({ page }) => {
  let currentTemplate: Record<string, unknown> = template
  let updateRequest: { method: string; path: string; payload: Record<string, unknown> } | null = null
  let updateCount = 0

  const json = (data: unknown, status = 200) => ({
    status,
    contentType: 'application/json',
    body: JSON.stringify(data),
  })

  await page.route('**/api/v1/agentenv/v1/middleware/templates', (route) =>
    route.fulfill(json({ items: [{ id: 1, name: 'mysql', type: 'mysql' }], total: 1 })),
  )
  const gitSecretRequests: string[] = []
  await page.route('**/api/v1/agentenv/v1/git-secrets?*', (route) => {
    gitSecretRequests.push(route.request().url())
    return route.fulfill(json({ names: [] }))
  })
  await page.route('**/api/v1/agentenv/v1/credentials*', (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill(
      json({
        items: [
          {
            id: 55,
            name: 'osc-wx',
            scope: 'tenant',
            tenant: 'digital-retail',
            type: 'git_https',
            metadata: { host: 'git.example' },
            created_at: '2026-01-01T00:00:00Z',
            updated_at: '2026-01-01T00:00:00Z',
          },
        ],
        total: 1,
      }),
    )
  })
  await page.route('**/api/v1/agentenv/v1/credentials/55/test*', (route) => {
    const request = route.request()
    expect(request.method()).toBe('POST')
    expect(request.postDataJSON()).toEqual({ repo_url: 'https://git.example/existing.git' })
    return route.fulfill(
      json({
        ok: true,
        credential_id: 55,
        credential_type: 'git_https',
        repo_url: 'https://git.example/existing.git',
        host: 'git.example',
        status: 'ok',
        message: 'ls-remote succeeded',
        duration_ms: 18,
      }),
    )
  })
  await page.route('**/api/v1/agentenv/v1/env-templates', (route) => {
    const request = route.request()
    if (request.method() === 'GET') {
      return route.fulfill(json({ items: [currentTemplate], total: 1 }))
    }
    if (request.method() === 'POST') {
      const payload = JSON.parse(request.postData() || '{}') as Record<string, unknown>
      return route.fulfill(json({ ...payload, id: 99 }, 201))
    }
    return route.fallback()
  })

  await page.route('**/api/v1/agentenv/v1/env-templates/*', (route) => {
    const request = route.request()
    if (request.method() === 'PUT') {
      const url = new URL(request.url())
      const payload = JSON.parse(request.postData() || '{}') as Record<string, unknown>
      updateRequest = { method: request.method(), path: url.pathname, payload }
      updateCount += 1
      currentTemplate = { ...currentTemplate, ...payload }
      return route.fulfill(json(currentTemplate))
    }
    return route.fallback()
  })

  await login(page, `/control/agentenv/templates?${scope}`)

  const view = page.getByTestId('agentenv-env-templates-view')
  await expect(view).toBeVisible()
  const subtitle = view.getByText('定义 Runtime、Browser、Git、内置 shell 脚本、网络策略和中间件绑定。', { exact: true })
  await expect(subtitle).toBeVisible()
  await expect(subtitle).toContainText('内置 shell 脚本')
  await expect(subtitle).not.toContainText('Bootstrap')

  const row = page.getByRole('row').filter({ hasText: 'legacy-template' })
  await expect(row).toBeVisible()
  await row.getByRole('button', { name: /编\s*辑/ }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('编辑环境模板', { exact: true })).toBeVisible()

  const collapsedLabels = [
    '模型配置（可选）',
    '开发工具链（可选）',
    'Browser Sidecar（可选）',
    'Git 仓库（可选）',
    '内置 shell 脚本（可选）',
    '实例环境变量（可选）',
    '中间件预设（可选）',
    '网络策略（可选）',
  ]
  for (const label of collapsedLabels) {
    const header = collapseHeader(dialog, label)
    await expect(header).toBeVisible()
    await expect(header).toHaveAttribute('aria-expanded', 'false')
  }
  await expect(dialog.getByText('Git 与 Bootstrap（可选）', { exact: true })).toHaveCount(0)
  await expect(dialog.getByText('Bootstrap 脚本', { exact: true })).toHaveCount(0)
  await expect(dialog.getByText('网络策略与模型（可选）', { exact: true })).toHaveCount(0)
  const collapseOrder = await dialog
    .locator('.ant-collapse-item')
    .evaluateAll((items) => items.map((item) => item.querySelector('.ant-collapse-header')?.textContent?.trim() ?? ''))
  expect(collapseOrder.indexOf('模型配置（可选）')).toBeLessThan(collapseOrder.indexOf('开发工具链（可选）'))
  await expect(dialog.getByLabel('Runtime 基础镜像')).toBeVisible()
  await expect(dialog.getByText('其他镜像（手动输入）', { exact: true })).toBeVisible()
  await expect(dialog.getByLabel('自定义镜像引用')).toHaveValue('runtime:legacy')
  await page.setViewportSize({ width: 1280, height: 860 })
  await page.waitForTimeout(300)
  await screenshot(page, 'modal-collapsed')

  await page.setViewportSize({ width: 1280, height: 1100 })
  await collapseHeader(dialog, '开发工具链（可选）').click()
  const toolchainHeader = collapseHeader(dialog, '开发工具链（可选）')
  await expect(toolchainHeader).toHaveAttribute('aria-expanded', 'true')
  const toolchainPanel = collapsePanel(dialog, '开发工具链（可选）')
  await expect(toolchainPanel.locator('.ant-alert-info')).toHaveCount(0)
  await expect(toolchainPanel.getByText('启用模板工具预选', { exact: true })).toBeVisible()
  await expect(toolchainPanel.getByRole('switch')).toBeVisible()
  await page.waitForTimeout(400)
  await screenshot(page, 'modal-toolchain-expanded')

  await collapseHeader(dialog, '开发工具链（可选）').click()
  await expect(toolchainHeader).toHaveAttribute('aria-expanded', 'false')
  for (const label of ['Git 仓库（可选）', '内置 shell 脚本（可选）', '实例环境变量（可选）']) {
    await collapseHeader(dialog, label).click()
    await expect(collapseHeader(dialog, label)).toHaveAttribute('aria-expanded', 'true')
  }
  await page.waitForTimeout(400)

  const shellPanel = collapsePanel(dialog, '内置 shell 脚本（可选）')
  await expect(shellPanel.getByText('内置 shell 脚本', { exact: true })).toBeVisible()
  await expect(shellPanel.getByLabel('内置 shell 脚本', { exact: true })).toHaveValue('echo bootstrap')
  await expect(shellPanel.getByLabel('Reset 脚本', { exact: true })).toHaveValue('echo reset')

  const envPanel = collapsePanel(dialog, '实例环境变量（可选）')
  await expect(envPanel.getByLabel('变量名', { exact: true })).toHaveCount(2)
  await expect(envPanel.getByLabel('变量名', { exact: true }).nth(0)).toHaveValue('MULTICA_SERVER_URL')
  await expect(envPanel.getByLabel('显示名称', { exact: true }).nth(0)).toHaveValue('Multica Server URL')
  await expect(envPanel.getByLabel('变量名', { exact: true }).nth(1)).toHaveValue('MULTICA_TOKEN')
  await expect(envPanel.getByLabel('显示名称', { exact: true }).nth(1)).toHaveValue('Multica Token')

  await collapseHeader(dialog, '中间件预设（可选）').click()
  await expect(collapseHeader(dialog, '中间件预设（可选）')).toHaveAttribute('aria-expanded', 'true')
  const middlewarePanel = collapsePanel(dialog, '中间件预设（可选）')
  await middlewarePanel.getByRole('button', { name: '添加中间件预设', exact: true }).click()
  await expect(middlewarePanel.getByLabel('Alias', { exact: true })).toBeVisible()
  await expect(middlewarePanel.getByLabel('Alias', { exact: true })).toHaveValue('mysql')

  const gitPanel = collapsePanel(dialog, 'Git 仓库（可选）')
  const repoUrls = gitPanel.getByLabel('Git 仓库地址', { exact: true })
  await expect(repoUrls).toHaveCount(1)
  await expect(gitPanel.getByLabel('Git 凭据 Secret', { exact: true })).toHaveCount(0)
  await expect(gitPanel.getByText('旧版模板曾引用 K8s Secret「git-auth」，保存后建议改用集成凭据。')).toBeVisible()
  await expect(repoUrls.first()).toHaveValue('https://git.example/existing.git')
  await gitPanel.getByLabel('Git HTTPS 凭据（可选）', { exact: true }).click()
  await page.locator('.ant-select-dropdown:visible').getByText('osc-wx · git.example（匹配）', { exact: true }).click()
  await expect(gitPanel.getByText(/旧版模板曾引用/)).toHaveCount(0)
  await gitPanel.getByRole('button', { name: '测试连接', exact: true }).click()
  await expect(gitPanel.getByText('ls-remote succeeded')).toBeVisible()
  await expect(gitPanel.getByText(/耗时：18 ms/)).toBeVisible()
  await gitPanel.getByRole('button', { name: '添加 Git 仓库', exact: true }).click()
  await expect(repoUrls).toHaveCount(2)
  await repoUrls.nth(1).fill('https://git.example/backend.git')

  const subdirs = gitPanel.getByLabel('子目录', { exact: true })
  await subdirs.nth(1).fill('existing')
  await dialog.getByRole('button', { name: '保存模板', exact: true }).click()
  await expect(gitPanel.getByText(/Git 仓库子目录重复/).first()).toBeVisible()
  expect(updateCount).toBe(0)
  await expect(dialog).toBeVisible()

  await subdirs.nth(0).fill('frontend')
  await subdirs.nth(1).fill('backend')
  await expect(gitPanel.getByText(/Git 仓库子目录重复/)).toHaveCount(0)

  const modalBody = dialog.locator('.ant-modal-body')
  await page.setViewportSize({ width: 1440, height: 1100 })
  await page.waitForTimeout(300)
  const contentHeight = await modalBody.evaluate((element) => element.scrollHeight)
  await page.setViewportSize({ width: 1440, height: Math.ceil(contentHeight + 300) })
  await page.waitForTimeout(400)
  await modalBody.evaluate((element) => {
    element.scrollTop = 0
  })
  await screenshot(page, 'modal-git-shell-env-expanded')

  await dialog.getByRole('button', { name: '保存模板', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect.poll(() => updateCount).toBe(1)
  expect(gitSecretRequests).toEqual([])
  expect(updateRequest).not.toBeNull()
  expect(updateRequest!.method).toBe('PUT')
  expect(updateRequest!.path).toBe('/api/v1/agentenv/v1/env-templates/7')

  const gitConfig = updateRequest!.payload.git_config as {
    repo_url?: string
    branch?: string
    subdir?: string
    auth_credential_id?: number
    auth_secret_name?: string
    repos?: Array<Record<string, unknown>>
  }
  expect(gitConfig.repos).toEqual([
    {
      repo_url: 'https://git.example/existing.git',
      branch: 'main',
      auth_credential_id: 55,
      subdir: 'frontend',
    },
    { repo_url: 'https://git.example/backend.git', branch: 'main', subdir: 'backend' },
  ])
  expect(gitConfig).toEqual({
    repo_url: 'https://git.example/existing.git',
    branch: 'main',
    auth_credential_id: 55,
    subdir: 'frontend',
    repos: [
      {
        repo_url: 'https://git.example/existing.git',
        branch: 'main',
        auth_credential_id: 55,
        subdir: 'frontend',
      },
      { repo_url: 'https://git.example/backend.git', branch: 'main', subdir: 'backend' },
    ],
  })
  expect(gitConfig.repo_url).toBe(gitConfig.repos![0]!.repo_url)
  expect(gitConfig.branch).toBe(gitConfig.repos![0]!.branch)
  expect(gitConfig.subdir).toBe(gitConfig.repos![0]!.subdir)
})
