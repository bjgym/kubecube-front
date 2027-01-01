import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'

const scope = 'tenant=digital-retail&project=online-business&cluster=production-shanghai&namespace=online-shop'
const pageErrors = new WeakMap<Page, string[]>()

const views = [
  ['environments', '工作环境', 'agentenv-environments-view'],
  ['templates', '环境模板', 'agentenv-env-templates-view'],
  ['middleware-templates', '中间件模板', 'agentenv-middleware-templates-view'],
  ['middleware-instances', '中间件实例', 'agentenv-middleware-instances-view'],
  ['gateways', '网关与路由', 'agentenv-gateways-view'],
  ['llm', 'LLM配置', 'agentenv-llm-view'],
  ['credentials', 'MCP 与集成凭据', 'agentenv-credentials-view'],
  ['runs', 'E2E 执行记录', 'agentenv-runs-view'],
] as const

test.beforeEach(async ({ page }) => {
  const errors: string[] = []
  pageErrors.set(page, errors)
  page.on('pageerror', (error) => errors.push(error.message))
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
})

async function login(page: Page, next: string) {
  await page.goto(`/login?next=${encodeURIComponent(next)}`)
  await page.getByPlaceholder('请输入账号').fill('admin')
  await page.getByPlaceholder('请输入密码').fill('Admin@12345')
  await page.getByRole('button', { name: /登\s*录/ }).click()
  await expect(page).not.toHaveURL(/\/login/, { timeout: 20_000 })
}

async function openEnvironmentDialog(page: Page, mode: 'quick' | 'custom' = 'quick') {
  await page.getByRole('button', { name: '新建工作环境', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '新建工作环境' })
  if (mode === 'custom') await dialog.locator('.ant-segmented-item').filter({ hasText: '自定义配置' }).click()
  return dialog
}

async function screenshot(page: Page, name: string) {
  await mkdir('artifacts', { recursive: true })
  await page.screenshot({ path: `artifacts/${name}.png`, fullPage: true })
}

function expectScope(page: Page) {
  const url = new URL(page.url())
  expect(url.searchParams.get('tenant')).toBe('digital-retail')
  expect(url.searchParams.get('project')).toBe('online-business')
  expect(url.searchParams.get('cluster')).toBe('production-shanghai')
  expect(url.searchParams.get('namespace')).toBe('online-shop')
}

async function expectNamespace(page: Page) {
  const namespace = page.getByRole('combobox', { name: '空间', exact: true })
  await expect(namespace).toBeVisible()
  await expect(page.locator('.scope-select').filter({ has: namespace }).getByText('online-shop', { exact: true })).toBeVisible()
}

test('narrow agent environment pages keep table actions and selectors reachable', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 })
  await page.route('**/api/v1/agentenv/v1/env-templates', (route) =>
    route.fulfill({ json: { items: [{ id: 1, name: 'builtin-agent-runtime', runtime_image: 'runtime:test' }], total: 1 } }),
  )
  await login(page, `/control/agentenv/templates?${scope}`)
  const row = page.getByRole('row').filter({ hasText: 'builtin-agent-runtime' })
  const name = row.getByRole('cell').first()
  const actions = row.getByRole('cell').last()
  await expect(page.getByText('左右滑动查看更多列')).toBeVisible()
  await expect(name).toBeInViewport({ ratio: 1 })
  await expect(actions).not.toBeInViewport()
  await actions.scrollIntoViewIfNeeded()
  await expect(actions).toBeInViewport({ ratio: 1 })
  await expect(name).not.toBeInViewport()

  for (const slug of ['environments', 'tool-source', 'middleware-templates', 'llm', 'runs', 'credentials']) {
    await page.goto(`/control/agentenv/${slug}?${scope}`)
    const view = page.getByTestId(`agentenv-${slug}-view`)
    await expect(view).toBeVisible()
    await expect
      .poll(() => view.evaluate((el) => Math.max(el.scrollWidth - el.clientWidth, el.getBoundingClientRect().right - window.innerWidth)))
      .toBeLessThanOrEqual(1)
    if (slug === 'environments') {
      const create = view.getByRole('button', { name: '新建工作环境', exact: true })
      await expect(create).toBeInViewport({ ratio: 1 })
      await create.click()
      const dialog = page.getByRole('dialog', { name: '新建工作环境' })
      await expect(dialog).toBeVisible()
      await expect(dialog.locator('.ant-segmented-item').filter({ hasText: '自定义配置' })).toBeInViewport({ ratio: 1 })
      await page.keyboard.press('Escape')
    }
  }
})

test('AgentEnv uploads and downloads a 6 MiB run archive and retains it after instance deletion', async ({ page }) => {
  const bytes = Buffer.alloc(6 * 1024 * 1024, 88)
  const digest = createHash('sha256').update(bytes).digest('hex')
  const run = {
    id: 'run-one',
    env_id: 'env-one',
    trigger_user: 'admin',
    status: 'passed',
    artifacts: [{ name: '对账.csv', size: bytes.length }],
  }
  const archive = {
    artifact_id: 'art-one',
    env_id: run.env_id,
    run_id: run.id,
    filename: '对账.csv',
    kind: 'deliverable',
    size_bytes: bytes.length,
    sha256: digest,
    state: 'delivered',
    expires_at: '2099-01-01T00:00:00Z',
  }
  let deleted = false
  let delivered = false
  await page.route('**/api/v1/agentenv/v1/environments?**', (route) =>
    route.fulfill({
      json: {
        items: [{ id: run.env_id, name: 'report', status: deleted ? 'deleted' : 'running' }],
        total: 1,
      },
    }),
  )
  await page.route('**/api/v1/agentenv/v1/environments/env-one/runs', (route) => route.fulfill({ json: { items: [run], total: 1 } }))
  await page.route('**/api/v1/agentenv/v1/environments/env-one/runs/run-one', (route) => route.fulfill({ json: run }))
  await page.route('**/api/v1/agentenv/v1/environments/env-one/artifacts**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (request.method() === 'POST') {
      expect(url.pathname).toMatch(/artifacts:upload$/)
      expect(Object.fromEntries(url.searchParams)).toEqual({ filename: archive.filename, run_id: run.id, kind: archive.kind })
      expect(await request.headerValue('x-artifact-sha256')).toBe(digest)
      expect(await request.headerValue('content-type')).toBe('text/csv')
      delivered = true
      return route.fulfill({ status: 201, json: archive })
    }
    return route.fulfill({ json: { items: delivered ? [archive] : [], total: delivered ? 1 : 0 } })
  })
  await page.route('**/api/v1/agentenv/v1/artifacts/art-one/download', (route) =>
    route.fulfill({
      body: bytes,
      contentType: 'text/csv',
      headers: { 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(archive.filename)}` },
    }),
  )
  await login(page, `/control/agentenv/runs?${scope}`)
  await expectNamespace(page)
  await page.getByRole('button', { name: '日志与产物' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText('仅本地', { exact: true })).toBeVisible()
  await dialog.getByLabel('选择归档文件').setInputFiles({ name: archive.filename, mimeType: 'text/csv', buffer: bytes })
  await dialog.getByRole('button', { name: '上传归档' }).click()
  await expect(dialog.getByText('已交付', { exact: true })).toBeVisible()
  await expect(dialog.getByText('仅本地', { exact: true })).toHaveCount(0)
  deleted = true
  await page.reload()
  await expect(page.getByText('环境归档', { exact: true })).toBeVisible()
  await expect(page.getByLabel('选择归档文件')).toHaveCount(0)
  const ready = page.waitForEvent('download')
  await page.getByRole('link', { name: '下载归档' }).click()
  const download = await ready
  expect(download.suggestedFilename()).toBe(archive.filename)
  expect((await readFile(await download.path())).equals(bytes)).toBe(true)
})

test('AgentEnv verification results bind automatic evidence to the source, suite and QA session', async ({ page }) => {
  const origin = { pod: 'code-pod', pod_uid: 'uid-one', session_id: 'qa-session' }
  const run = { id: 'qa-run', env_id: 'env-one', mode: 'verify_readonly_source', trigger_user: 'admin' }
  const proof = {
    ...origin,
    artifact_id: 'proof-one',
    name: 'report.json',
    size: 42,
    sha256: '1'.repeat(64),
    source_sha256: '2'.repeat(64),
    suite_sha256: '3'.repeat(64),
    repositories: [{ directory: 'web', commit: '4'.repeat(40), patch_sha256: '5'.repeat(64) }],
  }
  let completed = false
  await page.route('**/api/v1/agentenv/v1/environments?**', (route) =>
    route.fulfill({ json: { items: [{ id: run.env_id, name: 'code', status: 'running' }], total: 1 } }),
  )
  await page.route('**/api/v1/agentenv/v1/environments/env-one/runs', (route) =>
    route.fulfill({
      json: {
        items: [
          { ...run, status: completed ? 'passed' : 'running' },
          { ...run, id: 'invalid-run', status: 'invalid' },
          { ...run, id: 'unarchived-run', status: 'unarchived' },
        ],
        total: 3,
      },
    }),
  )
  await page.route('**/api/v1/agentenv/v1/environments/env-one/runs/qa-run', (route) =>
    route.fulfill({
      json: completed
        ? { ...run, status: 'passed', log_summary: 'SOURCE_VERIFIED', artifacts: [proof] }
        : { ...run, status: 'running', artifacts: [origin] },
    }),
  )
  await page.route('**/api/v1/agentenv/v1/environments/env-one/artifacts?run_id=qa-run', (route) =>
    route.fulfill({
      json: {
        items: completed
          ? [
              {
                artifact_id: proof.artifact_id,
                env_id: run.env_id,
                run_id: run.id,
                filename: proof.name,
                kind: 'e2e_evidence',
                size_bytes: proof.size,
                sha256: proof.sha256,
                state: 'delivered',
                expires_at: '2099-01-01T00:00:00Z',
              },
            ]
          : [],
        total: completed ? 1 : 0,
      },
    }),
  )
  await login(page, `/control/agentenv/runs?${scope}`)
  await expectNamespace(page)
  await expect(page.getByText('验证无效', { exact: true })).toBeVisible()
  await expect(page.getByText('归档未完成', { exact: true })).toBeVisible()
  await page.getByRole('row').filter({ hasText: 'qa-run' }).getByRole('button', { name: '日志与产物' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText('Pod UID uid-one')).toBeVisible()
  await expect(dialog.getByLabel('选择归档文件')).toHaveCount(0)
  await expect(dialog.getByRole('link')).toHaveCount(0)
  completed = true
  await dialog.getByRole('button', { name: '刷新', exact: true }).click()
  await expect(dialog.getByText('已通过', { exact: true })).toBeVisible()
  for (const value of [
    'SOURCE_VERIFIED',
    '验证会话 qa-session',
    proof.sha256,
    proof.source_sha256,
    proof.suite_sha256,
    proof.repositories[0].commit,
    proof.repositories[0].patch_sha256,
  ]) {
    await expect(dialog.getByText(value)).toBeVisible()
  }
  await expect(dialog.getByRole('link', { name: '下载归档' })).toHaveAttribute('href', '/api/v1/agentenv/v1/artifacts/proof-one/download')
  await expect(dialog.getByLabel('选择归档文件')).toHaveCount(0)
})

test('runtime templates stay open and reload when switching tenants', async ({ page }) => {
  const path = '/control/agentenv/templates'
  let name = 'initial-template'
  await page.route('**/api/v1/agentenv/v1/env-templates', (route) =>
    route.fulfill({ json: { items: [{ id: 1, name, runtime_image: 'runtime:test', default_ttl_minutes: 60 }], total: 1 } }),
  )
  const templates = page.getByTestId('agentenv-env-templates-view')
  await login(page, `${path}?${scope}`)
  await expect(templates.getByText('initial-template')).toBeVisible()

  for (const [label, tenant] of [
    ['数据与智能中心', 'data-ai'],
    ['数字零售事业部', 'digital-retail'],
  ] as const) {
    await page.locator('.scope-select').filter({ hasText: '租户' }).getByRole('combobox').click()
    name = tenant + '-template'
    await page.locator('.ant-select-dropdown:visible').getByText(label, { exact: true }).click()
    await expect(page).toHaveURL((url) => url.pathname === path && url.searchParams.get('tenant') === tenant)
    await expect(templates.getByText(name, { exact: true })).toBeVisible()
    await expect(page.locator('.scope-select').filter({ hasText: '租户' })).toContainText(label)
  }
})

function ideView(envId: string) {
  return {
    provider: 'vscode',
    supported_providers: ['vscode'],
    resource_profile: 'standard',
    idle_timeout_minutes: 60,
    port: 18088,
    status: 'stopped',
    workspace_layout: 'managed_v1',
    workspace_persisted: true,
    workspace_busy: { busy: false },
    qa_locked: false,
    same_origin_allowed: true,
    proxy_path: `/api/v1/agentenv/v1/environments/${envId}/ide/vscode/proxy/`,
  }
}

test('legacy AI links open the unified runtime list and preserve Cloud IDE and task history across renewal', async ({ page }) => {
  const runtime = 'mock-runtime-1'
  const idePath = `/api/v1/agentenv/v1/environments/${runtime}/ide`
  const subdomain = `https://${runtime}.ide.example.test`
  const authUrl = `${subdomain}/_auth?ticket=mock-once`
  await page.route(`**${idePath}`, (route) => route.fulfill({ json: { ...ideView(runtime), status: 'running', subdomain_url: subdomain } }))
  await page.route(`**${idePath}/vscode/ticket`, (route) => {
    expect(route.request().method()).toBe('POST')
    return route.fulfill({ json: { auth_url: authUrl, subdomain_url: subdomain, expires_in: 60 } })
  })
  await page.context().route(`${subdomain}/**`, (route) => route.fulfill({ body: 'VS Code' }))
  await login(page, `/control/agentenv/ai-environments?${scope}&groupCluster=other&groupNamespace=obsolete&groupName=old-app`)
  await expect(page).toHaveURL(
    (url) => url.pathname === '/control/agentenv/environments' && url.searchParams.get('groupName') === 'old-app',
  )
  const view = page.getByTestId('agentenv-environments-view')
  await expect(view).toBeVisible()
  expectScope(page)
  await expect(view).not.toContainText('shop-web')
  await expect(view).not.toContainText('old-app')

  const row = view.getByRole('row').filter({ hasText: 'ai-dev' })
  const other = view.getByRole('row').filter({ hasText: 'ai-docs' })
  for (const [name, template] of [
    ['ai-dev', 'browser-tools'],
    ['ai-docs', 'builtin-agent-runtime'],
  ] as const) {
    const dialog = await openEnvironmentDialog(page)
    await expect(dialog).not.toContainText(/资源组|目标应用|只读分析|试用副本/)
    await expect(dialog).toContainText('online-shop')
    await expect(dialog).toContainText('环境模板')
    await expect(dialog).toContainText('builtin-agent-runtime')
    await expect(dialog).toContainText('chat-v1 · 平台接入')
    await expect(dialog).toContainText('来自平台配置')
    await expect(dialog).toContainText('2 小时')
    if (template === 'browser-tools') {
      await dialog.getByRole('combobox', { name: '环境模板' }).click()
      await page.locator('.ant-select-dropdown:visible .ant-select-item-option').filter({ hasText: template }).click()
      await expect(dialog).toContainText('4 小时')
      await expect(dialog).toContainText('code-v2 · 团队接入')
      await expect(dialog).toContainText('来自环境模板')
      await dialog.getByRole('combobox', { name: '运行模型' }).click()
      await page.locator('.ant-select-dropdown:visible').getByText('code-v2-mini · 团队接入', { exact: true }).click()
      await expect(dialog).toContainText('手动选择')
    }
    await dialog.getByRole('textbox', { name: '环境名称' }).fill(name)
    await dialog.getByRole('button', { name: /创\s*建/ }).click()
    await expect(dialog).toBeHidden()
    await expect(view.getByRole('row').filter({ hasText: name })).toContainText('运行中')
    await expect(view.getByRole('row').filter({ hasText: name })).toContainText(template)
    await expect(view.getByRole('row').filter({ hasText: name })).toContainText(template === 'browser-tools' ? 'code-v2-mini' : 'chat-v1')
  }

  const desktop = page.viewportSize()!
  await page.setViewportSize({ width: 320, height: 844 })
  await expect(row.getByRole('cell')).toHaveCount(1)
  await expect.poll(() => view.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  await row.getByRole('button', { name: 'AI 工作台' }).scrollIntoViewIfNeeded()
  await expect(row.getByRole('button', { name: 'AI 工作台' })).toBeInViewport({ ratio: 1 })
  await page.setViewportSize(desktop)

  const ideControl = `agentenv-cloud-ide-${runtime}`
  await row.getByTestId(ideControl).click()
  const open = page.getByRole('button', { name: '打开 VS Code' })
  await expect(open).toBeEnabled()
  await row.getByTestId(ideControl).click()
  await expect(open).toBeHidden()
  await row.getByRole('button', { name: 'AI 工作台', exact: true }).click()
  const workbench = page.getByRole('dialog', { name: 'AI 工作台' })
  await workbench.getByTestId(ideControl).click()
  const [editor] = await Promise.all([page.context().waitForEvent('page'), open.click()])
  await expect(editor).toHaveURL(authUrl)
  await editor.close()
  await workbench.getByPlaceholder('例如：检查当前环境中可用的开发工具和版本').fill('检查开发工具')
  await workbench.getByRole('button', { name: '开始任务', exact: true }).click()
  await expect(workbench.getByText('mock: 已完成任务「检查开发工具」', { exact: true })).toBeVisible()
  await expect.poll(() => workbench.evaluate((dialog) => dialog.contains(document.activeElement))).toBe(true)
  await page.keyboard.press('Escape')
  await expect(workbench).toBeHidden()

  const expiry = row.getByRole('cell').filter({ hasText: /\d{4}-\d{2}-\d{2} \d{2}:\d{2}/ })
  const oldExpiry = Date.parse(await expiry.innerText())
  await row.getByRole('button', { name: /续\s*期/ }).click()
  const renew = page.getByRole('dialog', { name: /续期 AI 工作环境/ })
  await expect(renew).toContainText('ai-dev')
  await expect(renew).toContainText('原地续期')
  await renew.getByRole('combobox', { name: '续期时长' }).click()
  await page.locator('.ant-select-dropdown:visible').getByText('2 小时', { exact: true }).click()
  await renew.getByRole('button', { name: /续\s*期/ }).click()
  await expect(renew).toBeHidden()
  await expect.poll(async () => Date.parse(await expiry.innerText())).toBe(oldExpiry + 2 * 60 * 60 * 1000)
  await expect(row).toContainText('运行中')
  await expect(row).toContainText('browser-tools')
  await expect(row).toContainText('code-v2-mini')
  await expect(row.getByTestId(ideControl)).toBeVisible()
  await row.getByRole('button', { name: 'AI 工作台' }).click()
  await expect(workbench.getByTestId(ideControl)).toBeVisible()
  await expect(workbench.getByText('mock: 已完成任务「检查开发工具」', { exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(workbench).toBeHidden()

  await row.getByRole('button', { name: 'ai-dev 更多操作' }).click()
  await page.locator('.ant-dropdown:visible').getByRole('menuitem', { name: '停用', exact: true }).click()
  const stop = page.getByRole('dialog', { name: /停用 AI 工作环境/ })
  await expect(stop).toContainText('ai-dev')
  await expect(row).toContainText('运行中')
  await stop.getByRole('button', { name: '确认停用' }).click()
  await expect(row).toContainText('已停用')
  await expect(other).toContainText('运行中')
  await row.getByRole('button', { name: '重新启动', exact: true }).click()
  await expect(row).toContainText('运行中')
  await expect(row).toContainText('browser-tools')
  await expect(row).toContainText('code-v2-mini')
  await row.getByRole('button', { name: 'ai-dev 更多操作' }).click()
  await page.locator('.ant-dropdown:visible').getByRole('menuitem', { name: '移除', exact: true }).click()
  const remove = page.getByRole('dialog').filter({ hasText: '移除 AI 工作环境' })
  await expect(remove).toContainText('ai-dev')
  await remove.getByRole('button', { name: /移\s*除/ }).click()
  await expect(row).toHaveCount(0)
  await expect(other).toContainText('运行中')
})

const managedRuntime = {
  id: 'env-ide',
  name: 'shop-ide',
  cluster: 'production-shanghai',
  namespace: 'online-shop',
  status: 'running',
  isolation_mode: 'space_shared',
  owner_user: 'admin',
  workspace_layout: 'managed_v1',
  workspace_pvc_name: 'env-ide-workspace',
}

test('workspace restore failure refreshes the protection point and preserves the native export link', async ({ page }) => {
  const base = `/api/v1/agentenv/v1/environments/${managedRuntime.id}`
  const revision = { revision_id: 'rev-before', trigger_kind: 'manual', size_bytes: 42, created_at: '2026-12-30T10:00:00Z' }
  const backup = { ...revision, revision_id: 'rev-backup', trigger_kind: 'pre_reset' }
  const restored: unknown[] = []
  await page.route('**/api/v1/agentenv/v1/environments?*', (route) => route.fulfill({ json: { items: [managedRuntime], total: 1 } }))
  await page.route(`**${base}/ide`, (route) => route.fulfill({ json: ideView(managedRuntime.id) }))
  await page.route(`**${base}/workspace/revisions`, (route) => {
    expect(route.request().method()).toBe('GET')
    return route.fulfill({
      json: { items: restored.length ? [backup] : [revision], enabled: true, archive_status: 'clean', export_available: true },
    })
  })
  await page.route(`**${base}/workspace/restore`, (route) => {
    expect(route.request().method()).toBe('POST')
    restored.push(route.request().postDataJSON())
    return route.fulfill({ status: 502, json: { code: 'WORKSPACE_TRANSFER_FAILED' } })
  })

  await login(page, `/control/agentenv/environments?${scope}`)
  const row = page.getByRole('row').filter({ hasText: managedRuntime.name })
  await row.getByRole('button', { name: '工作区版本' }).click()
  const panel = page.getByTestId('agentenv-workspace-panel')
  await panel.getByRole('button', { name: '原地恢复' }).click()
  const confirm = page.getByRole('dialog', { name: /原地恢复工作区到 rev-before/ })
  await expect(confirm).toBeVisible()
  expect(restored).toEqual([])
  await confirm.getByRole('button', { name: '确认原地恢复' }).click()
  await expect(panel.getByText('工作区操作失败', { exact: true })).toBeVisible()
  await expect(panel.getByRole('row').filter({ hasText: backup.revision_id })).toContainText('恢复前保护点')
  await expect(panel.getByText(revision.revision_id)).toHaveCount(0)
  expect(restored).toEqual([{ revision_id: revision.revision_id }])

  // Native anchor downloads can bypass Playwright route mocks. IDE-27 checks the streamed bytes over HTTP.
  const link = panel.getByRole('link', { name: '导出工作区' })
  await expect(link).toHaveAttribute('href', `${base}/workspace/export.tar.gz`)
  await expect(link).toHaveAttribute('download', 'workspace.tar.gz')
})

test('Cloud IDE starts alongside an AI task, opens in a new tab and stops from the runtime inspector', async ({ page }) => {
  const base = `/api/v1/agentenv/v1/environments/${managedRuntime.id}`
  const ide = { ...ideView(managedRuntime.id), workspace_busy: { busy: true, run_id: 'run-active' } }
  const actions: string[] = []
  await page.route('**/api/v1/agentenv/v1/environments?*', (route) => route.fulfill({ json: { items: [managedRuntime], total: 1 } }))
  await page.route(`**${base}/status`, (route) =>
    route.fulfill({ json: { environment: managedRuntime, runtime: { ready: true, envd_ok: true }, middlewares: [] } }),
  )
  await page.route(`**${base}/ide`, (route) => route.fulfill({ json: ide }))
  await page.route(`**${base}/ide/vscode/start`, (route) => {
    actions.push(route.request().method() + ' start')
    ide.status = 'running'
    return route.fulfill({ json: { ...ide, status: 'starting' } })
  })
  await page.route(`**${base}/ide/vscode/stop`, (route) => {
    actions.push(route.request().method() + ' stop')
    ide.status = 'stopped'
    return route.fulfill({ json: ide })
  })
  await page.context().route(`**${ide.proxy_path}**`, (route) => route.fulfill({ body: 'VS Code' }))
  await login(page, `/control/agentenv/environments?${scope}`)
  const row = page.getByRole('row').filter({ hasText: managedRuntime.name })
  const trigger = row.getByRole('button', { name: '云端 IDE' })
  await expect(trigger).toBeInViewport({ ratio: 1 })
  await trigger.click()
  await expect(page.getByText(/AI 任务正在运行/)).toBeVisible()
  await page.getByRole('button', { name: '启动 VS Code' }).click()
  const open = page.getByRole('button', { name: '打开 VS Code' })
  await expect(open).toBeEnabled()
  const [editor] = await Promise.all([page.context().waitForEvent('page'), open.click()])
  await expect(editor).toHaveURL(
    (url) =>
      url.origin === new URL(page.url()).origin && url.pathname === ide.proxy_path && url.searchParams.get('folder') === '/workspace',
  )
  await editor.close()
  await row.getByRole('button', { name: '详情' }).click()
  const details = page.getByRole('dialog', { name: /环境详情/ })
  await details.getByRole('button', { name: '云端 IDE' }).click()
  await page.getByRole('button', { name: '停止 IDE' }).click()
  const confirm = page.getByRole('dialog', { name: /停止「shop-ide」的云端 IDE/ })
  await expect(confirm).toContainText('保留工作区文件')
  expect(actions).toEqual(['POST start'])
  await confirm.getByRole('button', { name: '确认停止' }).click()
  await expect(confirm).toBeHidden()
  await page.keyboard.press('Escape')
  await expect(details).toBeHidden()
  await trigger.click()
  await expect(page.getByRole('button', { name: '启动 VS Code' })).toBeEnabled()
  expect(actions).toEqual(['POST start', 'POST stop'])
})

test('Cloud IDE explains unsupported workspaces and disables start during QA verification', async ({ page }) => {
  const items = [
    managedRuntime,
    { ...managedRuntime, id: 'temporary', name: 'temporary', workspace_layout: 'ephemeral', workspace_pvc_name: '' },
    { ...managedRuntime, id: 'static', name: 'static', workspace_layout: 'external_root', workspace_pvc_name: 'my-claim' },
  ]
  await page.route('**/api/v1/agentenv/v1/environments?*', (route) => route.fulfill({ json: { items, total: items.length } }))
  const ide = { ...ideView(managedRuntime.id), qa_locked: true }
  for (const env of items) {
    const view =
      env.id === managedRuntime.id ? ide : { ...ideView(env.id), workspace_layout: env.workspace_layout, workspace_persisted: false }
    await page.route(`**/api/v1/agentenv/v1/environments/${env.id}/ide`, (route) => route.fulfill({ json: view }))
  }
  await page.route(`**/api/v1/agentenv/v1/environments/${managedRuntime.id}/ide/vscode/start`, (route) => {
    ide.qa_locked = true
    return route.fulfill({ status: 423, json: { code: 'VERIFICATION_LOCKED', error: 'environment is locked by QA verification' } })
  })
  await login(page, `/control/agentenv/environments?${scope}`)
  for (const [id, reason] of [
    ['temporary', /临时卷/],
    ['static', /外部静态 PVC/],
  ] as const) {
    const trigger = page.getByTestId(`agentenv-cloud-ide-${id}`)
    await expect(trigger.getByRole('button')).toBeDisabled()
    await trigger.hover()
    await expect(page.getByRole('tooltip').filter({ hasText: reason })).toBeVisible()
  }
  await page.getByTestId(`agentenv-cloud-ide-${managedRuntime.id}`).click()
  await expect(page.getByText(/QA 验证锁定中/)).toBeVisible()
  const start = page.getByRole('button', { name: '启动 VS Code' })
  await expect(start).toBeDisabled()
  ide.qa_locked = false
  await page.getByRole('button', { name: '刷新状态' }).click()
  await expect(start).toBeEnabled()
  // The QA lock can still be acquired between reading the state and submitting the start request.
  await start.click()
  await expect(page.locator('.ant-message-error')).toContainText('QA 验证锁定中')
  await expect(start).toBeDisabled()
})

test('runtime inspector rejects reserved IDE ports and publishes a separate preview gateway', async ({ page, baseURL }) => {
  const base = `/api/v1/agentenv/v1/environments/${managedRuntime.id}`
  const endpoint = {
    id: 'ide-preview',
    target_type: 'ide_port',
    target: '5173',
    gateway_type: 'nodeport',
    addresses: [new URL('/preview', baseURL).href, '192.0.2.1:30123'],
  }
  const submissions: unknown[] = []
  await page.route('**/api/v1/agentenv/v1/environments?*', (route) => route.fulfill({ json: { items: [managedRuntime], total: 1 } }))
  await page.route(`**${base}/ide`, (route) => route.fulfill({ json: { ...ideView(managedRuntime.id), status: 'running' } }))
  await page.route(`**${base}/status`, (route) =>
    route.fulfill({
      json: {
        environment: { ...managedRuntime, exposed_endpoints: submissions.length ? [endpoint] : [] },
        endpoints: submissions.length ? [{ id: endpoint.id, target_state: 'loopback_only', bridge_ready: true, gateway_ready: true }] : [],
        runtime: { ready: true, envd_ok: true },
        middlewares: [],
      },
    }),
  )
  await page.route(`**${base}/expose`, (route) => {
    submissions.push({ method: route.request().method(), body: route.request().postDataJSON() })
    return route.fulfill({ json: endpoint })
  })
  await login(page, `/control/agentenv/environments?${scope}`)
  await page.getByRole('row').filter({ hasText: managedRuntime.name }).getByRole('button', { name: '详情' }).click()
  const details = page.getByRole('dialog', { name: /环境详情/ })
  await details.getByRole('combobox', { name: '目标类型' }).click()
  await page.locator('.ant-select-dropdown:visible').getByText('IDE 端口', { exact: true }).click()
  const target = details.getByPlaceholder('5173')
  const expose = details.getByRole('button', { name: '开通端口' })
  for (const port of ['18088', '18089']) {
    await target.fill(port)
    await expose.click()
    await expect(details.getByText(`端口 ${port} 为平台保留端口`)).toBeVisible()
  }
  await target.fill('5173')
  await expose.click()
  const confirmation = page.getByRole('dialog', { name: /开通 shop-ide 的外部访问/ })
  await expect(confirmation).toContainText('IDE 端口 5173')
  expect(submissions).toEqual([])
  await confirmation.getByRole('button', { name: '确认开通' }).click()
  const preview = details.getByRole('row').filter({ hasText: endpoint.id })
  await expect(preview).toContainText('IDE 端口 · 5173')
  await expect(preview).toContainText('网关就绪')
  await expect(preview).toContainText('127.0.0.1 已桥接')
  await expect(preview.getByRole('link', { name: '新标签页打开' })).toHaveAttribute('href', 'http://192.0.2.1:30123')
  expect(submissions).toEqual([
    { method: 'POST', body: { target_type: 'ide_port', target_alias_or_port: '5173', gateway_type: 'nodeport' } },
  ])
})

test('agentenv submenus navigate all views and preserve workspace scope', async ({ page }) => {
  await login(page, `/control/agentenv?${scope}`)
  await expect(page.getByTestId('agentenv-console')).toBeVisible()
  await expect(page.getByText('智能体环境控制台', { exact: true })).toHaveCount(0)
  await expect(page.getByText('集群 production-shanghai', { exact: true })).toHaveCount(0)
  await expect(page.getByText('空间 online-shop', { exact: true })).toHaveCount(0)
  await expect(page.getByText('租户 digital-retail', { exact: true })).toHaveCount(0)
  await expect(page.getByText('项目 online-business', { exact: true })).toHaveCount(0)
  await expect(page.getByText('同源 API', { exact: false })).toHaveCount(0)
  expect(new URL(page.url()).pathname).toBe('/control/agentenv/environments')
  expectScope(page)

  const sidebar = page.locator('.shell-sidebar')
  const parent = sidebar.getByRole('button', { name: '智能体环境', exact: true })
  await expect(parent).toHaveAttribute('aria-expanded', 'false')
  for (const [, label] of views) await expect(sidebar.getByRole('button', { name: label, exact: true })).toHaveCount(0)
  await parent.click()
  await expect(parent).toHaveAttribute('aria-expanded', 'true')
  await expect(sidebar.getByRole('button', { name: '工作环境', exact: true })).toHaveCount(1)
  await expect(sidebar.getByRole('button', { name: 'AI 工作环境', exact: true })).toHaveCount(0)
  await expect(page.getByTestId('agentenv-environment-filters').locator('.ant-segmented')).toHaveCount(1)

  for (const [view, label, testId] of views) {
    const item = sidebar.getByRole('button', { name: label, exact: true })
    await item.click()
    await expect(page.getByTestId(testId)).toBeVisible()
    await expect(item).toHaveClass(/active/)
    expect(new URL(page.url()).pathname).toBe(`/control/agentenv/${view}`)
    expectScope(page)
    await screenshot(page, `agentenv-submenu-${view}`)
  }

  await parent.click()
  for (const [, label] of views) await expect(sidebar.getByRole('button', { name: label, exact: true })).toHaveCount(0)
  await parent.click()
  await expect(sidebar.getByRole('button', { name: '工作环境', exact: true })).toBeVisible()

  await page.goto(`/control/agentenv/middleware-instances?${scope}`)
  await expect(page.getByTestId('agentenv-middleware-instances-view')).toBeVisible()
  await expect(parent).toHaveAttribute('aria-expanded', 'false')
  await parent.click()
  await expect(sidebar.getByRole('button', { name: '中间件实例', exact: true })).toHaveClass(/active/)
})

test('LLM配置 opens directly and shows virtual keys for the selected environment', async ({ page }) => {
  const environments = [
    { id: 'env-a', name: 'shop-web' },
    { id: 'env-b', name: 'shop-api' },
  ]
  const provider = {
    id: 1,
    name: 'shop-provider',
    scope: 'tenant',
    protocol: 'openai',
    wire_api: 'openai-chat',
    base_url: 'https://gateway.example/v1',
    default_model: 'shop-model',
    allowed_models: ['shop-model'],
    enabled: true,
  }
  await page.route('**/api/v1/agentenv/v1/environments?*', (route) => route.fulfill({ json: { items: environments, total: 2 } }))
  await page.route('**/api/v1/agentenv/v1/llm/providers', (route) => route.fulfill({ json: { items: [provider], total: 1 } }))
  for (const { id } of environments) {
    await page.route(`**/api/v1/agentenv/v1/environments/${id}/llm-keys`, (route) => {
      if (route.request().method() === 'POST') return route.fulfill({ json: { key: `mock-${id}` } })
      return route.fulfill({ json: { items: [{ id: `key-${id}`, provider_id: 1, used_tokens: 10, status: 'active' }], total: 1 } })
    })
  }
  await page.setViewportSize({ width: 1600, height: 900 })
  await login(page, `/control/agentenv/llm?${scope}`)
  const view = page.getByTestId('agentenv-llm-view')
  await expect(view.getByRole('cell', { name: 'shop-provider', exact: true })).toBeVisible()
  await expect(view.getByText('key-env-a')).toBeVisible()
  await expect(view.getByRole('tab')).toHaveCount(0)
  await view.getByTitle('shop-web (env-a)', { exact: true }).getByRole('combobox').click()
  await page.locator('.ant-select-dropdown:visible').getByText('shop-api (env-b)').click()
  await expect(view.getByText('key-env-b')).toBeVisible()
  await expect(view.getByText('key-env-a')).toHaveCount(0)
  await expect(view.getByRole('button', { name: '签发虚拟 Key' })).toBeEnabled()
  expectScope(page)
  await page.locator('.shell-sidebar').getByRole('button', { name: '智能体环境', exact: true }).click()
  await expect(page.locator('.ant-select-dropdown:visible')).toHaveCount(0)
  await screenshot(page, 'agentenv-llm-config')
  await view.getByRole('button', { name: '签发虚拟 Key' }).click()
  const dialog = page.getByRole('dialog', { name: '签发环境虚拟 LLM Key' })
  await expect(dialog).toContainText('shop-provider')
  await dialog.getByRole('button', { name: '确认签发' }).click()
  const issued = page.getByRole('dialog', { name: '环境虚拟 LLM Key', exact: true })
  await expect(issued.getByRole('textbox')).toHaveValue(/VIRTUAL_LLM_KEY=mock-env-b/)
  await issued.getByRole('button', { name: '我已妥善保存' }).click()
  await expect(issued).toHaveCount(0)
})

test('agentenv deploys and retains a PostgreSQL middleware instance', async ({ page }) => {
  const template = {
    id: 7,
    name: 'postgresql',
    type: 'database',
    version: '16',
    defaults: {},
    form_schema: [
      { key: 'name', label: '实例名称', type: 'string' },
      { key: 'namespace', label: '命名空间', type: 'string' },
      { key: 'storage.size', label: '存储大小', type: 'string', default: '1Gi' },
      { key: 'secrets.user', label: '数据库用户', type: 'string', default: 'postgres' },
      { key: 'secrets.password', label: '数据库密码', type: 'secret', default: 'postgres-e2e-password' },
    ],
    manifest_tmpl: '',
    description: 'PostgreSQL 16 数据库',
    created_at: '2026-12-05T00:00:00Z',
    updated_at: '2026-12-05T00:00:00Z',
  }
  let instance: Record<string, unknown> | null = null
  let statusChecks = 0

  await page.route('**/api/v1/agentenv/**', (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const path = url.pathname
    const json = (data: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(data) })

    if (request.method() === 'GET' && path.endsWith('/v1/middleware/templates')) {
      return route.fulfill(json({ items: [template], total: 1 }))
    }
    if (request.method() === 'POST' && path.endsWith('/v1/middleware/templates/7/render')) {
      return route.fulfill(
        json({
          manifest:
            'apiVersion: apps/v1\nkind: StatefulSet\nmetadata:\n  name: postgresql-e2e-retained\nspec:\n  template:\n    spec:\n      containers:\n        - image: postgres:16-alpine',
        }),
      )
    }
    if (request.method() === 'POST' && path.endsWith('/v1/middleware/instances')) {
      const payload = JSON.parse(request.postData() || '{}') as Record<string, unknown>
      instance = {
        id: 101,
        name: payload.name,
        tenant: payload.tenant,
        project: payload.project,
        cluster: payload.cluster,
        namespace: payload.namespace,
        template_id: 7,
        template_name: 'postgresql',
        spec: payload.spec,
        status: 'running',
        resource_refs: [
          { version: 'v1', resource: 'services', name: 'postgresql-e2e-retained', namespace: payload.namespace },
          { group: 'apps', version: 'v1', resource: 'statefulsets', name: 'postgresql-e2e-retained', namespace: payload.namespace },
          { version: 'v1', resource: 'persistentvolumeclaims', name: 'data-postgresql-e2e-retained-0', namespace: payload.namespace },
        ],
        created_at: '2026-12-05T01:00:00Z',
        updated_at: '2026-12-05T01:00:00Z',
      }
      return route.fulfill(json(instance, 201))
    }
    if (request.method() === 'GET' && path.endsWith('/v1/middleware/instances')) {
      return route.fulfill(json({ items: instance ? [instance] : [], total: instance ? 1 : 0 }))
    }
    if (request.method() === 'GET' && path.endsWith('/v1/middleware/instances/101/status')) {
      statusChecks += 1
      return route.fulfill(
        json({
          instance_id: 101,
          status: 'running',
          checked: 3,
          exist: 3,
          live: true,
          connection: {
            namespace: 'online-shop',
            service_name: 'postgresql-e2e-retained',
            service_dns: 'postgresql-e2e-retained.online-shop.svc.cluster.local',
            port: 5432,
            database: 'postgres',
            credential_keys: ['POSTGRES_USER', 'POSTGRES_PASSWORD'],
            client_command: 'psql -h postgresql-e2e-retained.online-shop.svc.cluster.local -p 5432 -U postgres -d postgres',
          },
        }),
      )
    }
    return route.fallback()
  })

  await login(page, `/control/agentenv/middleware-templates?${scope}`)
  const sidebar = page.locator('.shell-sidebar')
  const row = page.getByRole('row').filter({ hasText: 'postgresql' })
  await expect(row).toBeVisible()
  await row.getByRole('button', { name: '部署', exact: true }).click()

  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('实例名称').fill('postgresql-e2e-retained')
  await dialog.getByRole('button', { name: '预览 YAML', exact: true }).click()
  await expect(dialog.getByText(/postgres:16-alpine/)).toBeVisible()
  await screenshot(page, 'agentenv-postgresql-deploy')
  await dialog.getByRole('button', { name: '立即部署', exact: true }).click()

  await expect(page.getByTestId('agentenv-middleware-instances-view')).toBeVisible()
  expect(new URL(page.url()).pathname).toBe('/control/agentenv/middleware-instances')
  const instanceRow = page.getByRole('row').filter({ hasText: 'postgresql-e2e-retained' })
  await expect(instanceRow).toContainText('运行中')
  await screenshot(page, 'agentenv-postgresql-instances')

  await instanceRow.getByRole('button', { name: '状态与连接', exact: true }).click()
  const statusDialog = page.getByRole('dialog')
  await expect(statusDialog.getByText('K8s 对象存活 (3/3)', { exact: true })).toBeVisible()
  await expect(statusDialog.getByText(/postgresql-e2e-retained.online-shop.svc.cluster.local/)).toBeVisible()
  await expect(statusDialog.getByText(/psql -h/)).toBeVisible()
  await screenshot(page, 'agentenv-postgresql-status')
  await statusDialog.screenshot({ path: 'artifacts/agentenv-postgresql-status-dialog.png' })
  await page.keyboard.press('Escape')

  await page.reload()
  await expect(page.getByRole('row').filter({ hasText: 'postgresql-e2e-retained' })).toContainText('运行中')
  const agentenv = sidebar.getByRole('button', { name: '智能体环境', exact: true })
  await expect(agentenv).toHaveAttribute('aria-expanded', 'false')
  await agentenv.click()
  await expect(sidebar.getByRole('button', { name: '中间件实例', exact: true })).toHaveClass(/active/)
  await screenshot(page, 'agentenv-postgresql-instance-retained')

  expect(instance).not.toBeNull()
  expect(statusChecks).toBe(1)
  const retainedInstance = Object.fromEntries(Object.entries(instance ?? {}).filter(([key]) => key !== 'spec'))
  await writeFile(
    'artifacts/agentenv-postgresql-instance.json',
    JSON.stringify(
      {
        mode: 'mock',
        retained: true,
        instance: retainedInstance,
        verification: { live: true, checked: 3, exist: 3, statusChecks },
      },
      null,
      2,
    ),
  )
})

test('agentenv distinguishes failed Mesh bootstrap from a ready Pod', async ({ page }) => {
  const env = {
    id: 'env-mesh',
    name: 'mesh-runtime',
    namespace: 'online-shop',
    isolation_mode: 'space_shared',
    status: 'failed',
    status_message: 'bootstrap_script: exit 2: Could not reach the Mesh server. private-output',
  }
  await page.route('**/api/v1/agentenv/v1/environments?*', (route) => route.fulfill({ json: { items: [env], total: 1 } }))
  await page.route('**/api/v1/agentenv/v1/environments/env-mesh/status', (route) =>
    route.fulfill({ json: { environment: env, runtime: { ready: true, envd_ok: true, pod_name: 'mesh-pod' }, middlewares: [] } }),
  )
  await login(page, `/control/agentenv/environments?${scope}`)
  const row = page.getByRole('row').filter({ hasText: 'mesh-runtime' })
  await expect(row).toContainText('初始化失败')
  await row.getByRole('button', { name: '详情' }).click()
  const details = page.getByRole('dialog')
  await expect(details).toContainText('Pod 已就绪')
  await expect(details).toContainText('无法连接 Mesh 服务')
  await expect(details).not.toContainText('private-output')
})

test('agentenv creates Multica environment with an integration credential reference', async ({ page }) => {
  const longNamespace = 'online-shop-with-a-very-long-namespace-for-ellipsis-verification'
  const template = {
    id: 11,
    name: 'builtin-agent-runtime',
    description: 'Agent runtime with Multica',
    runtime_image: 'runtime:test',
    runtime_resources: {},
    agent_cli_config: {},
    env_schema: [
      { key: 'MULTICA_SERVER_URL', label: 'Multica Server URL', type: 'url', required: true, group: 'multica' },
      { key: 'MULTICA_APP_URL', label: 'Multica App URL', type: 'url', group: 'multica' },
      { key: 'MULTICA_TOKEN', label: 'Multica Token', type: 'secret', required: true, group: 'multica', credential_type: 'multica_token' },
      { key: 'MULTICA_WORKSPACE_ID', label: 'Multica Workspace ID', type: 'string', group: 'multica' },
      { key: 'MULTICA_PROFILE', label: 'Multica Profile', type: 'string', default: 'kube-local', group: 'multica' },
      { key: 'MULTICA_CLI_VERSION', label: 'Multica CLI 版本', type: 'string', default: '0.14.0', group: 'multica' },
    ],
    browser_enabled: false,
    middleware_presets: [],
    git_config: { repo_url: '', branch: 'main' },
    bootstrap_hooks: { bootstrap_script: 'multica login' },
    network_policy_spec: { mode: 'standard' },
    default_ttl_minutes: 240,
  }
  let credential: Record<string, unknown> | null = null
  let createPayload: Record<string, unknown> | null = null
  let environment: Record<string, unknown> | null = null

  await page.route('**/api/v1/agentenv/**', (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    const json = (data: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(data) })
    if (request.method() === 'GET' && path.endsWith('/v1/credentials')) {
      return route.fulfill(json({ items: credential ? [credential] : [], total: credential ? 1 : 0 }))
    }
    if (request.method() === 'POST' && path.endsWith('/v1/credentials')) {
      const payload = JSON.parse(request.postData() || '{}') as Record<string, unknown>
      expect(payload.secret).toBe('mul-e2e-secret')
      expect(payload.tenant).toBe('digital-retail')
      credential = {
        id: 55,
        name: payload.name,
        scope: payload.scope,
        tenant: payload.tenant,
        type: payload.type,
        description: payload.description,
        created_at: '2026-12-05T01:00:00Z',
        updated_at: '2026-12-05T01:00:00Z',
      }
      return route.fulfill(json(credential, 201))
    }
    if (request.method() === 'GET' && path.endsWith('/v1/env-templates')) {
      return route.fulfill(
        json({
          items: [
            template,
            {
              ...template,
              id: 12,
              name: 'alternate-runtime',
              agent_cli_config: { allow_secret_override: true },
              default_ttl_minutes: 720,
              env_schema: [],
              middleware_presets: [],
            },
          ],
          total: 2,
        }),
      )
    }
    if (request.method() === 'POST' && path.endsWith('/v1/environments')) {
      createPayload = JSON.parse(request.postData() || '{}') as Record<string, unknown>
      environment = {
        id: 'env-multica-e2e',
        name: createPayload.name,
        template_id: 11,
        cluster: 'production-shanghai',
        namespace: longNamespace,
        group_uid: createPayload.group_uid,
        isolation_mode: 'space_shared',
        owner_user: 'admin',
        status: 'running',
        exposed_endpoints: [],
        resource_refs: [],
        expires_at: '2026-12-05T05:00:00Z',
        created_at: '2026-12-05T01:00:00Z',
        updated_at: '2026-12-05T01:00:00Z',
      }
      return route.fulfill(json(environment, 202))
    }
    if (request.method() === 'GET' && path.endsWith('/v1/environments')) {
      return route.fulfill(json({ items: environment ? [environment] : [], total: environment ? 1 : 0 }))
    }
    return route.fallback()
  })

  await login(page, `/control/agentenv/credentials?${scope}`)
  await page.getByRole('tab', { name: '集成凭据', exact: true }).click()
  await page.getByRole('button', { name: '新增 Mesh Token', exact: true }).click()
  const meshDialog = page.getByRole('dialog')
  const meshTenant = meshDialog.getByRole('combobox', { name: /租户$/ })
  await expect(meshDialog.getByText('数字零售事业部 (digital-retail)', { exact: true })).toBeVisible()
  await meshTenant.fill('data-ai')
  await page.locator('.ant-select-dropdown:visible').getByText('数据与智能中心 (data-ai)', { exact: true }).click()
  await expect(page.locator('.ant-select-dropdown:visible')).toHaveCount(0)
  await expect(meshDialog.getByTitle('数据与智能中心 (data-ai)', { exact: true }).filter({ visible: true })).toBeVisible()
  await meshDialog.getByLabel('作用域').click()
  await page.locator('.ant-select-dropdown:visible').getByText('平台', { exact: true }).click()
  await expect(meshTenant).toHaveCount(0)
  await meshDialog.getByRole('button', { name: /取\s*消/ }).click()
  await page.getByRole('button', { name: '新增 Multica Token', exact: true }).click()
  const credentialDialog = page.getByRole('dialog')
  await expect(credentialDialog.getByRole('combobox', { name: /租户$/ })).toBeVisible()
  await expect(credentialDialog.getByText('数字零售事业部 (digital-retail)', { exact: true })).toBeVisible()
  await credentialDialog.getByLabel('凭据名称').fill('multica-osc')
  await credentialDialog.getByLabel('Multica Token', { exact: true }).fill('mul-e2e-secret')
  await credentialDialog.getByLabel('说明').fill('E2E credential')
  await credentialDialog.getByRole('button', { name: '创建凭据', exact: true }).click()
  await expect(page.getByRole('row').filter({ hasText: 'multica-osc' })).toBeVisible()
  await expect(credentialDialog).toBeHidden()
  await screenshot(page, 'agentenv-multica-credential-retained')

  const sidebar = page.locator('.shell-sidebar')
  const agentenv = sidebar.getByRole('button', { name: '智能体环境', exact: true })
  await expect(agentenv).toHaveAttribute('aria-expanded', 'false')
  await agentenv.click()
  await sidebar.getByRole('button', { name: '工作环境', exact: true }).click()
  const createDialog = await openEnvironmentDialog(page, 'custom')
  await expect(createDialog).toContainText('新建工作环境')
  await expect(createDialog.getByLabel('TTL（分钟）', { exact: true })).toHaveValue('10080')
  await createDialog.getByLabel('环境名称').fill('multica-credential-e2e')
  await createDialog.getByLabel('所属资源组').click()
  await page.locator('.ant-select-dropdown:visible').getByText('shop-web · online-shop', { exact: true }).click()
  await createDialog.getByLabel('环境模板').click()
  await page.getByText('builtin-agent-runtime (runtime:test)', { exact: true }).click()
  await expect(createDialog.getByLabel('TTL（分钟）', { exact: true })).toHaveValue('240')
  const templateSummary = createDialog.getByTestId('agentenv-create-template-summary')
  await expect(templateSummary).toContainText('模板绑定中间件')
  await expect(templateSummary).toHaveCSS('margin-bottom', '12px')
  const summaryBounds = await templateSummary.boundingBox()
  const firstPanelBounds = await createDialog.locator('.ant-collapse').first().boundingBox()
  expect(summaryBounds).not.toBeNull()
  expect(firstPanelBounds).not.toBeNull()
  expect(firstPanelBounds!.y - (summaryBounds!.y + summaryBounds!.height)).toBeCloseTo(12, 0)
  const envCollapseHeader = createDialog.getByRole('button', { name: '环境变量（可选）', exact: true })
  await expect(envCollapseHeader).toHaveAttribute('aria-expanded', 'false')
  await envCollapseHeader.click()
  await expect(envCollapseHeader).toHaveAttribute('aria-expanded', 'true')
  await expect(createDialog.getByTestId('agentenv-env-variables').getByText('环境变量', { exact: true }).first()).toBeVisible()
  await createDialog.getByRole('checkbox', { name: 'Multica', exact: true }).check()
  await expect(createDialog.getByLabel('Multica Server URL', { exact: true })).toBeVisible()
  await expect(createDialog.getByTestId('agentenv-env-group-multica').getByRole('switch')).toHaveCount(0)
  await expect(page.locator('.ant-select-dropdown:visible')).toHaveCount(0)
  await templateSummary.evaluate((element) => element.scrollIntoView({ block: 'start' }))
  await screenshot(page, 'agentenv-create-runtime-spacing')

  await createDialog.getByLabel('环境模板').click()
  await page.getByText('alternate-runtime (runtime:test)', { exact: true }).click()
  const swap = page.getByRole('dialog').filter({ hasText: '切换环境模板？' })
  await swap.getByRole('button', { name: '保留草稿' }).click()
  await expect(createDialog.getByRole('checkbox', { name: 'Multica', exact: true })).toBeChecked()
  await expect(createDialog.getByLabel('TTL（分钟）', { exact: true })).toHaveValue('240')
  await createDialog.getByLabel('环境模板').click()
  await page.locator('.ant-select-dropdown:visible').getByText('alternate-runtime (runtime:test)', { exact: true }).click()
  await swap.getByRole('button', { name: '切换模板' }).click()
  await expect(swap).toBeHidden()
  await createDialog.getByRole('checkbox', { name: '使用模板绑定的用户自带密钥' }).check()
  await expect(createDialog.getByLabel('TTL（分钟）', { exact: true })).toHaveValue('720')
  await expect(createDialog.getByLabel('Multica Server URL', { exact: true })).toHaveCount(0)
  await createDialog.getByLabel('环境模板').click()
  await page.getByText('builtin-agent-runtime (runtime:test)', { exact: true }).click()
  await swap.getByRole('button', { name: '切换模板' }).click()
  await expect(swap).toBeHidden()
  await createDialog.getByRole('checkbox', { name: 'Multica', exact: true }).check()
  await expect(createDialog.getByLabel('TTL（分钟）', { exact: true })).toHaveValue('240')
  const ownKey = createDialog.getByRole('checkbox', { name: '当前模板不允许使用自带模型密钥' })
  await expect(ownKey).toBeDisabled()
  await expect(ownKey).not.toBeChecked()
  await createDialog.getByLabel('TTL（分钟）', { exact: true }).fill('360')
  await createDialog.getByLabel('Multica Server URL', { exact: true }).fill('http://127.0.0.1:8080')
  await createDialog.getByLabel('Multica App URL', { exact: true }).fill('http://127.0.0.1:5173')
  await createDialog.getByLabel('Multica Workspace ID', { exact: true }).fill('osc')
  await expect(createDialog.getByLabel('Multica Profile', { exact: true })).toHaveValue('kube-local')
  await createDialog.getByLabel('Multica Token', { exact: true }).click()
  await page.getByText('multica-osc (tenant)', { exact: true }).click()
  await expect(page.locator('.ant-select-dropdown:visible')).toHaveCount(0)
  await screenshot(page, 'agentenv-multica-create-credential-ref')
  await createDialog.getByRole('button', { name: '创建并编排', exact: true }).click()
  const environmentRow = page.getByRole('row').filter({ hasText: 'multica-credential-e2e' })
  await expect(environmentRow).toContainText('运行中')
  await expect(createDialog).toBeHidden()
  const environmentNameCell = environmentRow.getByRole('cell').nth(0)
  await expect(environmentNameCell).toContainText('multica-credential-e2e')
  await expect(environmentNameCell).toContainText('env-multica-e2e · 临时卷')
  const actionCell = environmentRow.locator('td').last()
  await expect(actionCell.locator('.ant-space')).toHaveCount(0)
  await expect(actionCell.locator('div.flex.w-full.items-center.justify-between')).toHaveCount(1)
  const environmentTableWidth = await environmentRow
    .locator('xpath=ancestor::table')
    .evaluate((table) => table.getBoundingClientRect().width)
  expect(environmentTableWidth).toBeGreaterThan(800)
  const namespaceCell = environmentRow.getByRole('cell').nth(1)
  await expect(namespaceCell).toHaveCSS('white-space', 'nowrap')
  await expect(namespaceCell).toHaveCSS('text-overflow', 'ellipsis')
  await expect(namespaceCell).toHaveClass(/ant-table-cell-ellipsis/)
  const namespaceText = namespaceCell.locator('div.truncate').first()
  expect(await namespaceText.evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(true)
  await namespaceCell.hover()
  await expect(namespaceCell).toHaveAttribute('title', new RegExp(longNamespace))
  await screenshot(page, 'agentenv-multica-environment-retained')

  expect(createPayload).not.toBeNull()
  const payloadText = JSON.stringify(createPayload)
  expect(payloadText).not.toContain('mul-e2e-secret')
  expect(createPayload).toMatchObject({
    group_uid: 'rg-shop-web-7f1c4a62',
    group_name: 'shop-web',
    group_namespace: 'online-shop',
    ttl_minutes: 360,
    use_own_llm_key: false,
    env_groups: ['multica'],
    env_credential_refs: { MULTICA_TOKEN: 55 },
    env_overrides: {
      MULTICA_SERVER_URL: 'http://127.0.0.1:8080',
      MULTICA_APP_URL: 'http://127.0.0.1:5173',
      MULTICA_WORKSPACE_ID: 'osc',
      MULTICA_PROFILE: 'kube-local',
      MULTICA_CLI_VERSION: '0.14.0',
    },
  })
  await writeFile(
    'artifacts/agentenv-multica-e2e.json',
    JSON.stringify({ mode: 'mock', retained: true, credential, request: createPayload, plaintextTokenSent: false }, null, 2),
  )
})

test('agentenv manages a templateless environment, dynamic middleware, sharing, and gateway PATs', async ({ page }) => {
  const environmentPath = '/api/v1/agentenv/v1/environments/env-dynamic-e2e'
  let createPayload: Record<string, unknown> | null = null
  let environment: Record<string, unknown> | null = null
  let bindings: Array<Record<string, unknown>> = []
  let middlewareRows: Array<Record<string, unknown>> = []
  let gatewayTokens: Array<Record<string, unknown>> = []
  let sharingPayload: Record<string, unknown> | null = null
  let sharedInstance: Record<string, unknown> = {
    id: 301,
    name: 'redis-shared',
    tenant: 'digital-retail',
    project: 'online-business',
    cluster: 'production-shanghai',
    namespace: 'online-shop',
    template_id: 2,
    template_name: 'redis',
    spec: {},
    status: 'running',
    resource_refs: [],
    shareable: false,
    share_scope: 'tenant',
    created_at: '2026-12-05T00:00:00Z',
    updated_at: '2026-12-05T00:00:00Z',
  }
  const mysqlTemplate = {
    id: 1,
    name: 'mysql',
    type: 'database',
    version: '8',
    description: 'MySQL 动态测试库',
    defaults: {},
    form_schema: [{ key: 'storage.size', label: '存储大小', type: 'string', default: '1Gi' }],
  }

  await page.route('**/api/v1/agentenv/**', (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    const json = (data: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(data) })

    if (request.method() === 'GET' && path.endsWith('/v1/env-templates')) {
      return route.fulfill(json({ items: [], total: 0 }))
    }
    if (request.method() === 'GET' && path.endsWith('/v1/middleware/templates')) {
      return route.fulfill(json({ items: [{ ...mysqlTemplate, manifest_tmpl: '', created_at: '', updated_at: '' }], total: 1 }))
    }
    if (request.method() === 'GET' && path.endsWith('/v1/middleware/instances')) {
      return route.fulfill(json({ items: [sharedInstance], total: 1 }))
    }
    if (request.method() === 'PATCH' && path.endsWith('/v1/middleware/instances/301/sharing')) {
      sharingPayload = JSON.parse(request.postData() || '{}') as Record<string, unknown>
      sharedInstance = { ...sharedInstance, ...sharingPayload }
      return route.fulfill(json(sharedInstance))
    }
    if (request.method() === 'POST' && path.endsWith('/v1/environments')) {
      createPayload = JSON.parse(request.postData() || '{}') as Record<string, unknown>
      environment = {
        id: 'env-dynamic-e2e',
        name: createPayload.name,
        tenant: 'digital-retail',
        project: 'online-business',
        cluster: 'production-shanghai',
        namespace: 'online-shop',
        group_uid: createPayload.group_uid,
        isolation_mode: 'space_shared',
        owner_user: 'admin',
        status: 'running',
        runtime_enabled: true,
        exposed_endpoints: [],
        resource_refs: [],
        expires_at: '2026-12-12T00:00:00Z',
        created_at: '2026-12-05T00:00:00Z',
        updated_at: '2026-12-05T00:00:00Z',
      }
      return route.fulfill(json(environment, 202))
    }
    if (request.method() === 'GET' && path.endsWith('/v1/environments')) {
      return route.fulfill(json({ items: environment ? [environment] : [], total: environment ? 1 : 0 }))
    }
    if (request.method() === 'GET' && path === `${environmentPath}/status`) {
      return route.fulfill(
        json({
          environment: { ...(environment ?? {}), bindings },
          runtime: { pod_name: 'dynamic-e2e-runtime', ready: true, envd_ok: true, cdp_ready: false },
          middlewares: middlewareRows,
        }),
      )
    }
    if (request.method() === 'GET' && path === `${environmentPath}/middleware-catalog`) {
      return route.fulfill(
        json({
          policy: {
            enabled: true,
            allowed_templates: [],
            allow_shared_attach: true,
            max_instances: 6,
            max_cpu_millicores: 4000,
            max_memory_mb: 8192,
            allow_pod_self_mutate: true,
          },
          quota: {
            used_instances: bindings.length,
            max_instances: 6,
            used_cpu_millicores: bindings.length * 500,
            max_cpu_millicores: 4000,
            used_memory_mb: bindings.length * 512,
            max_memory_mb: 8192,
          },
          templates: [mysqlTemplate],
          shared_instances: [
            {
              id: 301,
              name: 'redis-shared',
              template_name: 'redis',
              template_type: 'cache',
              namespace: 'online-shop',
              share_scope: 'tenant',
              share_description: '集成测试缓存',
              status: 'running',
            },
          ],
        }),
      )
    }
    if (request.method() === 'POST' && path === `${environmentPath}/middlewares`) {
      const payload = JSON.parse(request.postData() || '{}') as Record<string, unknown>
      const alias = String(payload.alias || 'mysql')
      const binding = {
        id: 101,
        env_id: 'env-dynamic-e2e',
        instance_id: 202,
        mode: 'dedicated',
        alias,
        injected_env_keys: [`AGENTENV_${alias.toUpperCase()}_HOST`],
        origin: 'dynamic',
        created_by: 'admin',
        created_at: '2026-12-05T01:00:00Z',
      }
      bindings = [...bindings, binding]
      middlewareRows = [
        ...middlewareRows,
        {
          alias,
          mode: 'dedicated',
          instance_id: 202,
          instance_name: 'mysql-dynamic-e2e',
          template_name: 'mysql',
          status: 'running',
          live: true,
        },
      ]
      return route.fulfill(
        json(
          {
            binding,
            info: {
              alias,
              mode: 'dedicated',
              instance_id: 202,
              instance_name: 'mysql-dynamic-e2e',
              template: 'mysql',
              host: 'mysql-dynamic-e2e',
              port: 3306,
            },
            env_prefix: `AGENTENV_${alias.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}_`,
            env_keys: [`AGENTENV_${alias.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}_HOST`],
            source_cmd: 'source /workspace/.agentenv/middlewares.env',
            ready: true,
          },
          201,
        ),
      )
    }
    if (request.method() === 'DELETE' && path.startsWith(`${environmentPath}/middlewares/`)) {
      const alias = decodeURIComponent(path.slice(`${environmentPath}/middlewares/`.length))
      bindings = bindings.filter((binding) => binding.alias !== alias)
      middlewareRows = middlewareRows.filter((middleware) => middleware.alias !== alias)
      return route.fulfill({ status: 204 })
    }
    if (request.method() === 'GET' && path.endsWith('/v1/mcp-gateway/tokens')) {
      return route.fulfill(json({ items: gatewayTokens, total: gatewayTokens.length }))
    }
    if (request.method() === 'POST' && path.endsWith('/v1/mcp-gateway/tokens')) {
      const payload = JSON.parse(request.postData() || '{}') as Record<string, unknown>
      const listed = {
        id: 'agt-e2e-1',
        name: payload.name,
        token_prefix: 'agw_e2e_prefix',
        scope_type: payload.scope_type,
        owner_user: 'admin',
        tenant: payload.tenant,
        project: payload.project,
        allowed_tools: payload.allowed_tools,
        status: 'active',
        expires_at: '2026-12-06T00:00:00Z',
        created_at: '2026-12-05T01:00:00Z',
      }
      gatewayTokens = [listed]
      return route.fulfill(
        json(
          {
            ...listed,
            token: 'agw_e2e_plaintext_secret',
            gateway_endpoint: '/api/v1/agentenv/mcp/gateway',
            client_configs: {
              claude: {
                mcpServers: {
                  agentenv: {
                    type: 'http',
                    url: '/api/v1/agentenv/mcp/gateway',
                    headers: { Authorization: 'Bearer agw_e2e_plaintext_secret' },
                  },
                },
              },
              cursor: { mcpServers: { agentenv: { type: 'http', url: '/api/v1/agentenv/mcp/gateway' } } },
              codex: '[mcp_servers.agentenv]\nurl = "/api/v1/agentenv/mcp/gateway"\n',
            },
          },
          201,
        ),
      )
    }
    if (request.method() === 'DELETE' && path.endsWith('/v1/mcp-gateway/tokens/agt-e2e-1')) {
      gatewayTokens = gatewayTokens.map((token) => ({ ...token, status: 'revoked', revoked_at: '2026-12-05T02:00:00Z' }))
      return route.fulfill({ status: 204 })
    }
    return route.fallback()
  })

  await login(page, `/control/agentenv/environments?${scope}`)
  const createDialog = await openEnvironmentDialog(page, 'custom')
  const name = createDialog.getByLabel('环境名称')
  for (const invalid of ['mesh运行时', 'Mesh', '-mesh', 'mesh-', 'mesh_runtime', 'a'.repeat(64)]) {
    await name.fill(invalid)
    await createDialog.getByRole('button', { name: '创建并编排', exact: true }).click()
    await expect(createDialog.getByText(/请输入 1～63/)).toBeVisible()
    expect(createPayload).toBeNull()
  }
  await name.fill('mesh-runtime')
  await expect(createDialog.getByText(/请输入 1～63/)).toHaveCount(0)
  const namespaceInput = createDialog.getByLabel('命名空间')
  await namespaceInput.fill('mesh-runtime')
  await createDialog.getByRole('button', { name: '创建并编排', exact: true }).click()
  await expect(createDialog.getByText('命名空间不存在，请选择已有命名空间或先创建空间')).toBeVisible()
  expect(createPayload).toBeNull()
  await namespaceInput.fill('online-shop')
  await createDialog.getByLabel('环境名称').fill('dynamic-e2e')
  await expect(createDialog.getByLabel('命名空间')).toBeVisible()
  await expect(createDialog.getByLabel('隔离模式')).toBeVisible()
  await createDialog.getByLabel('隔离模式').click()
  await page.locator('.ant-select-dropdown:visible').getByText('独占命名空间', { exact: true }).click()
  await expect(createDialog.getByText('独占命名空间会由平台另外创建', { exact: false })).toBeVisible()
  await createDialog.getByLabel('环境模板').click()
  await page.locator('.ant-select-dropdown:visible').getByText('不预设模板（空白动态环境）', { exact: true }).click()
  await expect(createDialog.getByLabel('Runtime 镜像（可选）')).toHaveAttribute('placeholder', '留空使用内置 Agent Runtime 镜像')
  await createDialog.getByRole('button', { name: '创建并编排', exact: true }).click()
  const environmentRow = page.getByRole('row').filter({ hasText: 'dynamic-e2e' })
  await expect(environmentRow).toContainText('运行中')
  expect(createPayload).not.toBeNull()
  expect(createPayload).not.toHaveProperty('template_id')
  expect(createPayload).toMatchObject({
    cluster: 'production-shanghai',
    namespace: 'online-shop',
    isolation_mode: 'dedicated_ns',
  })
  expect(createPayload).not.toHaveProperty('group_uid')
  expect(createPayload).not.toHaveProperty('group_name')
  expect(createPayload).not.toHaveProperty('group_namespace')

  await environmentRow.getByRole('button', { name: '详情', exact: true }).click()
  await page.getByText('动态中间件', { exact: true }).click()
  await expect(page.getByText('实例数 0/6', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '添加中间件', exact: true }).click()
  const attachDialog = page.getByRole('dialog').filter({ hasText: '添加动态中间件' })
  await attachDialog.getByLabel('别名（可选）').fill('mysql-e2e')
  await attachDialog.getByRole('button', { name: '创建并挂载', exact: true }).click()
  await expect(attachDialog.getByText('中间件已就绪，已有终端需执行下方命令', { exact: true })).toBeVisible()
  await expect(attachDialog.getByText('AGENTENV_MYSQL_E2E_', { exact: true })).toBeVisible()
  await attachDialog.getByRole('button', { name: /完\s*成/ }).click()
  await expect(page.getByText('实例数 1/6', { exact: true })).toBeVisible()
  const bindingRow = page.getByRole('row').filter({ hasText: 'mysql-dynamic-e2e' })
  await expect(bindingRow).toContainText('动态创建')
  await expect(bindingRow).toContainText('AGENTENV_MYSQL_E2E_*')
  await bindingRow.getByRole('button', { name: '卸载', exact: true }).click()
  await page.getByRole('button', { name: '确认卸载', exact: true }).click()
  await expect(page.getByText('实例数 0/6', { exact: true })).toBeVisible()
  await expect(page.getByText('未绑定中间件', { exact: true })).toBeVisible()
  await page.keyboard.press('Escape')

  const sidebar = page.locator('.shell-sidebar')
  const agentenv = sidebar.getByRole('button', { name: '智能体环境', exact: true })
  await expect(agentenv).toHaveAttribute('aria-expanded', 'false')
  await agentenv.click()
  await sidebar.getByRole('button', { name: '中间件实例', exact: true }).click()
  const sharedRow = page.getByRole('row').filter({ hasText: 'redis-shared' })
  await sharedRow.getByRole('button', { name: '共享配置', exact: true }).click()
  const sharingDialog = page.getByRole('dialog')
  await sharingDialog.getByRole('switch').click()
  await sharingDialog.getByLabel('用途说明').fill('给 CI 使用的共享缓存')
  await sharingDialog.getByRole('button', { name: '保存共享配置', exact: true }).click()
  await expect(sharedRow).toContainText('允许共享（租户内）')
  expect(sharingPayload).toMatchObject({ shareable: true, share_scope: 'tenant', share_description: '给 CI 使用的共享缓存' })

  await sidebar.getByRole('button', { name: 'MCP 与集成凭据', exact: true }).click()
  await page.getByRole('button', { name: '签发网关令牌', exact: true }).click()
  const tokenDialog = page.getByRole('dialog')
  await tokenDialog.getByLabel('令牌名称').fill('local-claude')
  const tokenTenant = tokenDialog.getByLabel('租户', { exact: true })
  await tokenTenant.click()
  await page.locator('.ant-select-dropdown:visible').getByText('数据与智能中心 (data-ai)', { exact: true }).click()
  await expect(tokenDialog.getByText(/data-ai \/ 所有获授权项目/)).toBeVisible()
  await tokenDialog.getByLabel('项目', { exact: true }).click()
  await expect(page.locator('.ant-select-dropdown:visible').getByText('当前租户无获授权项目', { exact: true })).toBeVisible()
  await expect(page.locator('.ant-select-dropdown:visible').getByText('online-business', { exact: true })).toHaveCount(0)
  await tokenDialog.getByLabel('项目', { exact: true }).press('Escape')
  await tokenTenant.click()
  await page.locator('.ant-select-dropdown:visible').getByText('数字零售事业部 (digital-retail)', { exact: true }).click()
  await tokenDialog.getByLabel('项目', { exact: true }).click()
  await page
    .locator('.ant-select-dropdown:visible')
    .locator('.ant-select-item-option-content', { hasText: /^online-business$/ })
    .click()
  await expect(tokenDialog.getByText(/digital-retail \/ online-business/)).toBeVisible()
  await tokenDialog.getByRole('button', { name: '确认签发', exact: true }).click()
  const secretDialog = page.getByRole('dialog').filter({ hasText: '接入 MCP 网关' })
  await expect(secretDialog.getByLabel('MCP 令牌明文')).toHaveValue('agw_e2e_plaintext_secret')
  const gatewayEndpoint = new URL('/api/v1/agentenv/mcp/gateway', page.url()).href
  await expect(secretDialog.getByLabel('dsh 配置')).toHaveValue(/serverName: agentenv/)
  expect(await secretDialog.getByLabel('dsh 配置').inputValue()).toContain(gatewayEndpoint)
  await secretDialog.getByRole('tab', { name: 'Claude Code' }).click()
  await expect(secretDialog.getByLabel('Claude Code 配置')).toHaveValue(/mcpServers/)
  expect(await secretDialog.getByLabel('Claude Code 配置').inputValue()).toContain(gatewayEndpoint)
  await secretDialog.getByRole('tab', { name: 'Codex' }).click()
  await expect(secretDialog.getByLabel('Codex 配置')).toHaveValue(/mcp_servers\.agentenv/)
  await expect(secretDialog.getByText(/export AGENTENV_GATEWAY_TOKEN=/)).toBeVisible()
  await expect(secretDialog.getByText(gatewayEndpoint, { exact: true }).first()).toBeVisible()
  await secretDialog.getByRole('button', { name: '我已妥善保存', exact: true }).click()
  const tokenRow = page.getByRole('row').filter({ hasText: 'local-claude' })
  await expect(tokenRow).toContainText('有效')
  await tokenRow.getByRole('button', { name: /吊\s*销/ }).click()
  await page.getByRole('button', { name: '确认吊销', exact: true }).click()
  await expect(tokenRow).toContainText('已吊销')
  await screenshot(page, 'agentenv-dynamic-middleware-and-gateway-pat')
})
for (const viewport of [
  { width: 1280, height: 720 },
  { width: 1600, height: 900 },
]) {
  test('restore deleted environment by mouse and keyboard at ' + viewport.width, async ({ page }) => {
    await page.setViewportSize(viewport)
    const env = {
      id: 'env-restore',
      name: 'recover-checkout',
      status: 'deleted',
      cluster: 'production-shanghai',
      tenant: 'digital-retail',
      project: 'online-business',
      namespace: 'online-shop',
      isolation_mode: 'space_shared',
      group_uid: 'old-group',
    }
    let count = 0
    const restored = { ...env, status: 'running', group_uid: '', expires_at: '2030-02-03T12:00:00Z' }
    await page.route('**/api/v1/agentenv/v1/environments?*', async (route) => {
      const params = new URL(route.request().url()).searchParams
      const items = count ? [restored] : params.get('include_deleted') === 'true' ? [env] : []
      return route.fulfill({ json: { items, total: items.length } })
    })
    await page.route('**/api/v1/agentenv/v1/environments/env-restore/restore', (route) => {
      count++
      return route.fulfill({ json: restored })
    })
    await login(page, '/control/agentenv/environments?' + scope)
    await page.getByRole('checkbox', { name: '显示已删除' }).check()
    const row = page.getByRole('row').filter({ hasText: env.name })
    await expect(row.getByRole('button', { name: env.name })).toHaveAttribute('data-env-id', env.id)
    await expect(row.getByRole('button', { name: '接入外部 Agent' })).toHaveCount(0)
    const button = row.getByRole('button', { name: '恢复', exact: true })
    await expect(button).toBeInViewport({ ratio: 1 })
    await button.click()
    const dialog = page.getByRole('dialog').filter({ hasText: '恢复环境 ' + env.name })
    await expect(dialog).toContainText('旧网关令牌将撤销')
    await dialog.getByRole('button', { name: /取\s*消/ }).click()
    await expect(dialog).toBeHidden()
    expect(count).toBe(0)
    await button.press('Enter')
    await expect(dialog).toContainText('新锚点未绑定资源组')
    await dialog.getByRole('button', { name: /恢\s*复/ }).press('Enter')
    await expect(page.getByText(/资源组未绑定.*2030/)).toBeVisible()
    await expect(page.getByRole('button', { name: '重新接入 AI' })).toBeVisible()
    expect(count).toBe(1)
  })
}

test('agentenv tests Git integration credential connectivity and documents SSH known_hosts', async ({ page }) => {
  await page.route('**/api/v1/agentenv/v1/credentials*', (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({
      json: {
        items: [
          {
            id: 55,
            name: 'git-https',
            scope: 'tenant',
            tenant: 'digital-retail',
            type: 'git_https',
            metadata: { host: 'git.example' },
            created_at: '2026-01-01T00:00:00Z',
            updated_at: '2026-01-01T00:00:00Z',
          },
          {
            id: 56,
            name: 'mesh-token',
            scope: 'platform',
            type: 'mesh_token',
            created_at: '2026-01-01T00:00:00Z',
            updated_at: '2026-01-01T00:00:00Z',
          },
        ],
        total: 2,
      },
    })
  })
  await page.route('**/api/v1/agentenv/v1/credentials/55/test*', (route) => {
    const request = route.request()
    expect(request.method()).toBe('POST')
    expect(request.postDataJSON()).toEqual({ repo_url: 'https://git.example/team/app.git' })
    return route.fulfill({
      json: {
        ok: true,
        credential_id: 55,
        credential_type: 'git_https',
        repo_url: 'https://git.example/team/app.git',
        host: 'git.example',
        status: 'ok',
        message: 'ls-remote succeeded',
        warning: 'repository is private',
        duration_ms: 31,
      },
    })
  })

  await login(page, `/control/agentenv/credentials?${scope}`)
  await page.getByRole('tab', { name: '集成凭据', exact: true }).click()
  const gitRow = page.getByRole('row').filter({ hasText: 'git-https' })
  const tokenRow = page.getByRole('row').filter({ hasText: 'mesh-token' })
  await expect(gitRow.getByRole('button', { name: '测试连通性', exact: true })).toBeVisible()
  await expect(tokenRow.getByRole('button', { name: '测试连通性', exact: true })).toHaveCount(0)
  await gitRow.getByRole('button', { name: '测试连通性', exact: true }).click()
  const testDialog = page.getByRole('dialog').filter({ hasText: '测试连通性 · git-https' })
  await testDialog.getByLabel('Git 仓库地址').fill('https://git.example/team/app.git')
  await testDialog.getByRole('button', { name: /测\s*试/ }).click()
  await expect(testDialog.getByText('ls-remote succeeded')).toBeVisible()
  await expect(testDialog.getByText('repository is private')).toBeVisible()
  await expect(testDialog.getByText(/状态：ok/)).toBeVisible()
  await expect(testDialog.getByText(/耗时：31 ms/)).toBeVisible()
  await testDialog
    .locator('.ant-modal-footer')
    .getByRole('button', { name: /关\s*闭/ })
    .click()
  await expect(testDialog).toBeHidden()

  await page.getByRole('button', { name: '新增 Git SSH', exact: true }).click()
  const sshDialog = page.getByRole('dialog')
  await expect(sshDialog.getByText('可选。填写后严格校验主机指纹（StrictHostKeyChecking=yes）；留空时将使用 accept-new。')).toBeVisible()
})

for (const viewport of [
  { width: 1280, height: 720 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
]) {
  test(`work environment rows stay aligned without overflow at ${viewport.width}`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await page.route('**/api/v1/agentenv/v1/environments/*/ide', (route) =>
      route.fulfill({ json: { ...ideView('mock-runtime-1'), status: 'running' } }),
    )
    await page.route('**/api/v1/agentenv/v1/environments?**', (route) =>
      route.fulfill({
        json: {
          items: [
            {
              id: 'env-layout',
              name: 'custom-layout',
              cluster: 'production-shanghai',
              namespace: 'online-shop',
              isolation_mode: 'space_shared',
              owner_user: 'admin',
              status: 'running',
              runtime_enabled: true,
              workspace_layout: 'managed_v1',
              exposed_endpoints: [],
              resource_refs: [],
              expires_at: '2030-01-01T00:00:00Z',
              created_at: '2026-12-05T01:00:00Z',
              updated_at: '2026-12-05T01:00:00Z',
            },
          ],
          total: 1,
        },
      }),
    )
    await login(page, `/control/agentenv/environments?${scope}`)
    const dialog = await openEnvironmentDialog(page)
    await dialog.getByRole('textbox', { name: '环境名称' }).fill('ai-layout')
    await dialog.getByRole('button', { name: /创\s*建/ }).click()
    await expect(dialog).toBeHidden()
    const row = page.getByRole('row').filter({ hasText: 'ai-layout' })
    const customRow = page.getByRole('row').filter({ hasText: 'custom-layout' })
    await expect(row).toContainText('运行中')
    await expect(customRow).toContainText('运行中')
    for (const name of ['AI 工作台', '云端 IDE']) {
      const button = row.getByRole('button', { name, exact: true })
      await expect(button).toBeVisible()
      await expect(button).toBeInViewport({ ratio: 1 })
    }
    const view = page.getByTestId('agentenv-environments-view')
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1)
    await expect.poll(() => view.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1)
    const moreBoxes = []
    const rowBoxes = []
    for (const current of [row, customRow]) {
      const actionCell = current.getByRole('cell').last()
      const actionBox = await actionCell.boundingBox()
      const moreButton = current.getByRole('button', { name: `${current === row ? 'ai-layout' : 'custom-layout'} 更多操作` })
      const moreBox = await moreButton.boundingBox()
      expect(actionBox).not.toBeNull()
      expect(moreBox).not.toBeNull()
      moreBoxes.push(moreBox!)
      expect(Math.abs(actionBox!.x + actionBox!.width - (moreBox!.x + moreBox!.width))).toBeLessThanOrEqual(24)
      const buttons = actionCell.getByRole('button')
      for (let index = 0; index < (await buttons.count()); index += 1) {
        const box = await buttons.nth(index).boundingBox()
        expect(box).not.toBeNull()
        expect(box!.x).toBeGreaterThanOrEqual(actionBox!.x - 1)
        expect(box!.x + box!.width).toBeLessThanOrEqual(actionBox!.x + actionBox!.width + 1)
        expect(box!.height).toBeLessThanOrEqual(36)
      }
      const rowBox = await current.boundingBox()
      expect(rowBox).not.toBeNull()
      rowBoxes.push(rowBox!)
      expect(rowBox!.height).toBeLessThanOrEqual(68)
    }
    const ideBoxes = await Promise.all(
      [row, customRow].map((current) => current.getByRole('button', { name: '云端 IDE', exact: true }).boundingBox()),
    )
    for (const box of ideBoxes) expect(box).not.toBeNull()
    expect(Math.abs(ideBoxes[0]!.x - ideBoxes[1]!.x)).toBeLessThanOrEqual(1)
    expect(Math.abs(moreBoxes[0]!.x - moreBoxes[1]!.x)).toBeLessThanOrEqual(1)
    expect(Math.abs(rowBoxes[0]!.height - rowBoxes[1]!.height)).toBeLessThanOrEqual(8)
    const widths = await view
      .locator('thead th')
      .evaluateAll((cells) => cells.map((cell) => Math.round(cell.getBoundingClientRect().width)))
    expect(widths.slice(1)).toEqual([114, 118, 142, 412])
  })
}
