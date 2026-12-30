import { expect, test, type Page } from '@playwright/test'

const scope = 'tenant=digital-retail&project=online-business&cluster=production-shanghai&namespace=online-shop'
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

async function openSessions(page: Page) {
  await login(page, `/control/agent/sessions?${scope}`)
  await expect(page.locator('[data-test="agent-sessions-management"]')).toBeVisible()
}

async function openWizard(page: Page) {
  await page.locator('[data-test="create-session"]').click()
  const dialog = page.getByRole('dialog', { name: /新建会话/ })
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('[data-test="wizard-step-scope"]')).toBeVisible()
  return dialog
}

function sessionRow(page: Page, name: string) {
  return page.locator('tr').filter({ hasText: name }).first()
}

interface MockSessionRecord {
  name: string
  spec: {
    ttl?: string
    scope?: { kind?: string; ref?: { name?: string } }
    selection?: { mode?: string; resources?: Array<{ kind?: string; name?: string }> }
    capabilities?: string[]
    environmentCapabilities?: string[]
    tools?: string[]
    approval?: {
      defaultAction?: string
      kindRules?: Array<{ kind?: string; operations?: string[]; action?: string }>
    }
  }
}

/**
 * The console runs against the in-browser mock adapter, so there is no network
 * request to intercept. Read the same mock fixture module the adapter mutates:
 * that is the record the UI created and the next reload will read back.
 */
async function mockSessions(page: Page): Promise<MockSessionRecord[]> {
  return page.evaluate(async () => {
    const modulePath = '/src/api/mock/fixtures.ts'
    const mod = (await import(/* @vite-ignore */ modulePath)) as {
      agentUnifiedSessions: Array<{ metadata: { name: string }; spec: MockSessionRecord['spec'] }>
    }
    return mod.agentUnifiedSessions.map((session) => ({ name: session.metadata.name, spec: session.spec }))
  })
}

async function mockSessionSpec(page: Page, name: string) {
  await expect.poll(async () => (await mockSessions(page)).some((session) => session.name === name)).toBe(true)
  return (await mockSessions(page)).find((session) => session.name === name)!.spec
}

async function chooseSelectOption(page: Page, field: string, text: string) {
  await page.locator(`[data-test="${field}"]`).click()
  await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').filter({ hasText: text }).first().click()
}

// Existing scoped sessions can still be cloned with their original presets.
// Seed only the two source kinds missing from the in-browser mock catalogue.
async function cloneGroupSession(page: Page, preset: 'sandbox' | 'helm' | 'environment') {
  const source = preset === 'environment' ? 'sess-group-env-dev' : 'source-' + preset
  if (preset !== 'environment') {
    await page.evaluate(
      async ({ preset, source }) => {
        const fixturePath = '/src/api/mock/fixtures.ts'
        const domainPath = '/src/domain/agent-session-unified.ts'
        const { agentUnifiedSessions, resourceGroups } = await import(/* @vite-ignore */ fixturePath)
        const { emptySessionWizardDraft, buildUnifiedSpec } = await import(/* @vite-ignore */ domainPath)
        const group = resourceGroups[0]
        const { name, namespace, uid } = group.spec.helmBindings[0]
        const draft = emptySessionWizardDraft({
          level: 'ResourceGroup',
          group: { ...group.metadata, cluster: group.spec.cluster },
          ttl: '2h',
          quickConfig: preset,
          selectionResources: preset === 'helm' ? [{ kind: 'HelmRelease', apiVersion: 'helm.sh/v3', name, namespace, uid }] : [],
        })
        agentUnifiedSessions.push({
          apiVersion: 'app.kubecube.io/v1',
          kind: 'AgentSession',
          metadata: { name: source, namespace: group.metadata.namespace, uid: source + '-uid' },
          spec: buildUnifiedSpec(draft, 'admin'),
          status: { phase: 'Ready' },
        })
      },
      { preset, source },
    )
    await page
      .locator('[data-test="agent-sessions-management"]')
      .getByRole('button', { name: /刷\s*新/ })
      .click()
  }
  await sessionRow(page, source).locator(`[data-test="session-more-${source}"]`).click()
  await page.locator(`[data-test="session-clone-${source}"]`).click()
  const dialog = page.getByRole('dialog', { name: /克隆会话/ })
  await expect(dialog.locator('[data-test="wizard-step-scope"]')).toBeVisible()
  await expect(dialog.locator('[data-test="wizard-group"]')).toContainText('在线商城')
  return dialog
}

test('login lands on three-level session management and creates a tenant read-only session through the wizard', async ({ page }) => {
  await openSessions(page)
  await expect(sessionRow(page, 'sess-tenant-inspect')).toContainText('租户级 · digital-retail')
  await expect(sessionRow(page, 'sess-project-troubleshoot')).toContainText('项目级 · online-business')
  await expect(sessionRow(page, 'sess-group-env-dev')).toContainText('资源组级 · shop-web')

  const dialog = await openWizard(page)
  // Negative: step one cannot advance without a valid session name.
  await expect(dialog.locator('[data-test="wizard-step-problem"]')).toContainText('请填写会话名称')
  await expect(dialog.locator('[data-test="wizard-next"]')).toBeDisabled()
  await dialog.locator('[data-test="wizard-name"]').fill('Bad Name')
  await expect(dialog.locator('[data-test="wizard-step-problem"]')).toContainText('会话名称请使用小写字母、数字或中划线')
  await expect(dialog.locator('[data-test="wizard-next"]')).toBeDisabled()

  await dialog.locator('[data-test="wizard-name"]').fill('e2e-tenant-inspect')
  await dialog.locator('[data-test="wizard-level"]').getByText('租户级', { exact: true }).click()
  await expect(dialog.locator('[data-test="wizard-next"]')).toBeEnabled()
  await dialog.locator('[data-test="wizard-next"]').click()

  // Positive: tenant quick configs exclude environment/Helm/sandbox shortcuts.
  await expect(dialog.locator('[data-test="wizard-step-scenario"]')).toBeVisible()
  await expect(dialog.locator('[data-test="wizard-quick-inspect"]')).toBeVisible()
  await expect(dialog.locator('[data-test="wizard-quick-operate"]')).toBeVisible()
  await expect(dialog.locator('[data-test="wizard-quick-environment"]')).toHaveCount(0)
  await expect(dialog.locator('[data-test="wizard-quick-helm"]')).toHaveCount(0)
  await expect(dialog.locator('[data-test="wizard-quick-sandbox"]')).toHaveCount(0)
  await dialog.locator('[data-test="wizard-next"]').click()

  await expect(dialog.locator('[data-test="wizard-step-config"]')).toBeVisible()
  await expect(dialog.locator('[data-test="wizard-approval-default"]')).toContainText('继承管理员默认')
  await chooseSelectOption(page, 'wizard-approval-default', '禁止')
  await expect(dialog.locator('[data-test="wizard-approval-default"]')).toContainText('禁止')
  await dialog.locator('[data-test="wizard-next"]').click()

  await expect(dialog.locator('[data-test="wizard-step-preview"]')).toBeVisible()
  await expect(dialog.locator('[data-test="wizard-preview-summary"]')).toContainText('租户级 · digital-retail')
  await expect(dialog.locator('[data-test="session-preview"]')).toContainText('继承作用域内允许的资源')
  await expect(dialog.locator('[data-test="session-preview"]')).toContainText('访问 Secret 内容')

  await dialog.locator('[data-test="wizard-submit"]').click()
  await expect(dialog).toHaveCount(0)
  const created = sessionRow(page, 'e2e-tenant-inspect')
  await expect(created).toBeVisible()
  await expect(created).toContainText('租户级 · digital-retail')
  await expect(created).toContainText('只读巡检')

  const spec = await mockSessionSpec(page, 'e2e-tenant-inspect')
  expect(spec.scope).toMatchObject({ kind: 'Tenant', ref: { name: 'digital-retail' } })
  expect(spec.approval?.defaultAction).toBe('Deny')
  expect(spec.selection?.mode).toBe('All')
  expect(spec.tools).toContain('list_resources')
  expect(spec.tools).not.toContain('request_scale_workload')
})

test('permanent sessions respect group limits and keep sandbox lifetimes separate', async ({ page }) => {
  await openSessions(page)
  await page.evaluate(async () => {
    const modulePath = '/src/api/mock/fixtures.ts'
    const { resourceGroups } = await import(/* @vite-ignore */ modulePath)
    const group = structuredClone(resourceGroups[0])
    group.metadata.name = 'uncapped'
    group.metadata.uid = group.status.groupUID = 'uncapped-uid'
    group.spec.displayName = '没有时长上限'
    delete group.spec.agent.maxSessionTTL
    resourceGroups.push(group)
  })
  let dialog = await openWizard(page)
  await dialog.locator('[data-test="wizard-name"]').fill('e2e-permanent')
  await chooseSelectOption(page, 'wizard-group', '在线商城')
  await dialog.locator('[data-test="wizard-level"]').getByText('租户级', { exact: true }).click()
  await chooseSelectOption(page, 'wizard-ttl', '永久')
  await dialog.locator('[data-test="wizard-level"]').getByText('资源组级', { exact: true }).click()
  await expect(dialog.locator('[data-test="wizard-next"]')).toBeDisabled()
  const options = page.locator('.ant-select-dropdown:visible .ant-select-item-option-content')
  await dialog.locator('[data-test="wizard-ttl"]').click()
  await expect(options.filter({ hasText: '2 小时' })).toBeVisible()
  await expect(options.filter({ hasText: '永久' })).toHaveCount(0)
  await options.filter({ hasText: '2 小时' }).click()
  await expect(dialog.locator('[data-test="wizard-next"]')).toBeEnabled()
  await dialog.getByRole('button', { name: /取\s*消/ }).click()
  await expect(dialog).toBeHidden()
  dialog = await cloneGroupSession(page, 'sandbox')
  await dialog.locator('[data-test="wizard-name"]').fill('e2e-permanent')
  await chooseSelectOption(page, 'wizard-group', '没有时长上限')
  await chooseSelectOption(page, 'wizard-ttl', '永久')
  await dialog.locator('[data-test="wizard-next"]').click()
  await expect(dialog.locator('[data-test="wizard-quick-sandbox"]')).toHaveAttribute('aria-pressed', 'true')
  await dialog.locator('[data-test="wizard-next"]').click()
  await dialog.locator('[data-test="wizard-sandbox-ttl"]').click()
  await expect(options.filter({ hasText: '永久' })).toHaveCount(0)
  await options.filter({ hasText: '30 分钟' }).click()
  await dialog.locator('[data-test="wizard-next"]').click()
  await expect(dialog.locator('[data-test="wizard-preview-summary"]')).toContainText('永久')
  await expect(dialog.locator('[data-test="session-preview"]')).toContainText('有效期 永久')
  await dialog.locator('[data-test="wizard-submit"]').click()
  await expect(sessionRow(page, 'e2e-permanent')).toContainText('永久')
  expect(await mockSessionSpec(page, 'e2e-permanent')).toMatchObject({ ttl: '0s', sandbox: { ttl: '30m' } })
})

test('editing an active session can select permanent then explicitly restore the platform default', async ({ page }) => {
  await openSessions(page)
  const name = 'sess-tenant-inspect'
  const row = sessionRow(page, name)
  const editLifetime = async (choice: string) => {
    await row.locator(`[data-test="session-more-${name}"]`).click()
    await page.locator(`[data-test="session-edit-${name}"]`).click()
    const dialog = page.getByRole('dialog', { name: /编辑会话/ })
    await expect(dialog).toBeVisible()
    await chooseSelectOption(page, 'wizard-ttl', choice)
    for (let step = 0; step < 3; step++) await dialog.locator('[data-test="wizard-next"]').click()
    await dialog.locator('[data-test="wizard-submit"]').click()
    await expect(dialog).toHaveCount(0)
  }
  await editLifetime('永久')
  await expect(row).toContainText('永久')
  await expect(row).not.toContainText('到期')
  expect((await mockSessionSpec(page, name)).ttl).toBe('0s')
  await editLifetime('采用平台默认值')
  await expect(row).toContainText('平台默认')
  await expect(row).toContainText('到期')
  expect((await mockSessionSpec(page, name)).ttl).toBeUndefined()
})

test('a custom project session records manual approval for modification requests without direct writes', async ({ page }) => {
  await openSessions(page)
  const dialog = await openWizard(page)
  await dialog.locator('[data-test="wizard-name"]').fill('e2e-project-change')
  await dialog.locator('[data-test="wizard-level"]').getByText('项目级', { exact: true }).click()
  await chooseSelectOption(page, 'wizard-project', 'online-business')
  await expect(dialog.locator('[data-test="wizard-next"]')).toBeEnabled()
  await dialog.locator('[data-test="wizard-next"]').click()

  await expect(dialog.locator('[data-test="wizard-step-scenario"]')).toBeVisible()
  await dialog.locator('[data-test="wizard-quick-custom"]').click()
  await expect(dialog.locator('[data-test="wizard-quick-custom"]')).toHaveAttribute('aria-pressed', 'true')
  await dialog.locator('[data-test="wizard-next"]').click()

  await expect(dialog.locator('[data-test="wizard-step-config"]')).toBeVisible()
  const tools = dialog.getByRole('combobox', { name: '会话工具清单' })
  for (const tool of ['request_scale_workload', 'request_restart_workload']) {
    await tools.fill(tool)
    await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').getByText(tool, { exact: true }).click()
  }
  await tools.press('Escape')
  await chooseSelectOption(page, 'wizard-approval-default', '人工审批')
  await expect(dialog.locator('[data-test="wizard-approval-default"]')).toContainText('人工审批')
  await dialog.locator('[data-test="wizard-next"]').click()

  await expect(dialog.locator('[data-test="wizard-step-preview"]')).toBeVisible()
  await expect(dialog.locator('[data-test="wizard-preview-summary"]')).toContainText('项目级 · online-business')
  await expect(dialog.locator('[data-test="session-preview"]')).toContainText('写操作')

  await dialog.locator('[data-test="wizard-submit"]').click()
  await expect(dialog).toHaveCount(0)
  const created = sessionRow(page, 'e2e-project-change')
  await expect(created).toBeVisible()
  await expect(created).toContainText('项目级 · online-business')
  await expect(created).toContainText('变更申请')

  const spec = await mockSessionSpec(page, 'e2e-project-change')
  expect(spec.scope).toMatchObject({ kind: 'Project', ref: { name: 'online-business' } })
  expect(spec.approval?.defaultAction).toBe('Manual')
  expect(spec.tools).toContain('request_scale_workload')
  expect(spec.tools).toContain('request_restart_workload')
  for (const tool of ['resource_apply', 'resource_delete', 'pod_exec']) expect(spec.tools).not.toContain(tool)
})

test('cloning an environment session requires a target and records only the selected environment and capabilities', async ({ page }) => {
  await openSessions(page)
  const dialog = await cloneGroupSession(page, 'environment')
  await dialog.locator('[data-test="wizard-name"]').fill('e2e-group-env-dev')
  await expect(dialog.locator('[data-test="wizard-step-problem"]')).toContainText('有效期超过资源组上限')
  await chooseSelectOption(page, 'wizard-ttl', '2 小时')
  await dialog.locator('[data-test="wizard-next"]').click()

  await expect(dialog.locator('[data-test="wizard-step-scenario"]')).toBeVisible()
  await expect(dialog.locator('[data-test="wizard-quick-environment"]')).toHaveAttribute('aria-pressed', 'true')
  await expect(dialog.locator('[data-test="wizard-environment-targets"]')).toBeVisible()

  // Negative: environment development cannot advance without an environment.
  await chooseSelectOption(page, 'wizard-environment-select', '在线商城生产环境')
  await dialog.locator('[data-test="wizard-environment-targets"] strong').click()
  await expect(dialog.locator('[data-test="wizard-step-problem"]')).toContainText('请至少选择一个智能体环境')
  await expect(dialog.locator('[data-test="wizard-next"]')).toBeDisabled()
  await chooseSelectOption(page, 'wizard-environment-select', '在线商城生产环境')
  await expect(dialog.locator('[data-test="wizard-next"]')).toBeEnabled()
  await dialog.locator('[data-test="wizard-next"]').click()

  await expect(dialog.locator('[data-test="wizard-step-config"]')).toBeVisible()
  const browser = dialog.locator('[data-test="wizard-env-cap-browser"] input')
  const shell = dialog.locator('[data-test="wizard-env-cap-shell"] input')
  await expect(browser).not.toBeChecked()
  await expect(shell).not.toBeChecked()
  await browser.check()
  await shell.check()
  await expect(dialog.locator('[data-test="wizard-approval-default"]')).toContainText('人工审批')
  await dialog.locator('[data-test="wizard-next"]').click()

  await expect(dialog.locator('[data-test="wizard-step-preview"]')).toBeVisible()
  await expect(dialog.locator('[data-test="wizard-preview-summary"]')).toContainText('online-shop/shop-web')
  await expect(dialog.locator('[data-test="wizard-preview-summary"]')).toContainText('AgentEnvironment/env-shop-web-prod')
  await expect(dialog.locator('[data-test="wizard-preview-summary"]')).toContainText('环境 · 使用浏览器')
  await expect(dialog.locator('[data-test="wizard-preview-summary"]')).toContainText('环境 · 执行 Shell')
  await expect(dialog.locator('[data-test="session-preview"]')).toContainText('单独修改环境下级资源')

  await dialog.locator('[data-test="wizard-submit"]').click()
  await expect(dialog).toHaveCount(0)
  const created = sessionRow(page, 'e2e-group-env-dev')
  await expect(created).toBeVisible()
  await expect(created).toContainText('资源组级 · shop-web')
  await expect(created).toContainText('环境开发')

  const spec = await mockSessionSpec(page, 'e2e-group-env-dev')
  expect(spec.scope).toMatchObject({ kind: 'ResourceGroup', ref: { name: 'shop-web' } })
  expect(spec.selection?.mode).toBe('Explicit')
  expect(spec.selection?.resources).toHaveLength(1)
  expect(spec.selection?.resources?.[0]).toMatchObject({ kind: 'AgentEnvironment', name: 'env-shop-web-prod' })
  expect(spec.capabilities).toEqual(['environment'])
  expect(spec.environmentCapabilities).toEqual(expect.arrayContaining(['status', 'access', 'file_read', 'browser', 'shell']))
  expect(spec.tools).toContain('agent_environment')
  expect(spec.approval?.kindRules).toEqual(
    expect.arrayContaining([expect.objectContaining({ kind: 'AgentEnvironment', operations: ['delete'], action: 'Deny' })]),
  )
})

test('the wizard keeps the dialog open and surfaces the server error when a session name already exists', async ({ page }) => {
  await openSessions(page)
  const dialog = await openWizard(page)
  await dialog.locator('[data-test="wizard-name"]').fill('sess-tenant-inspect')
  await dialog.locator('[data-test="wizard-level"]').getByText('租户级', { exact: true }).click()
  await dialog.locator('[data-test="wizard-next"]').click()
  await expect(dialog.locator('[data-test="wizard-step-scenario"]')).toBeVisible()
  await dialog.locator('[data-test="wizard-next"]').click()
  await expect(dialog.locator('[data-test="wizard-step-config"]')).toBeVisible()
  await dialog.locator('[data-test="wizard-next"]').click()
  await expect(dialog.locator('[data-test="wizard-step-preview"]')).toBeVisible()
  await expect(dialog.locator('[data-test="session-preview"]')).toBeVisible()

  await dialog.locator('[data-test="wizard-submit"]').click()
  await expect(dialog.locator('[data-test="wizard-error"]')).toContainText('已存在')
  await expect(dialog).toBeVisible()
  await expect(sessionRow(page, 'sess-tenant-inspect')).toHaveCount(1)
})
test('cloning a Helm session requires a Release and records change-request approval for Helm writes', async ({ page }) => {
  await openSessions(page)
  const dialog = await cloneGroupSession(page, 'helm')
  await dialog.locator('[data-test="wizard-name"]').fill('e2e-group-helm')
  await dialog.locator('[data-test="wizard-next"]').click()

  await expect(dialog.locator('[data-test="wizard-step-scenario"]')).toBeVisible()
  await expect(dialog.locator('[data-test="wizard-quick-helm"]')).toHaveAttribute('aria-pressed', 'true')
  await expect(dialog.locator('[data-test="wizard-helm-targets"]')).toBeVisible()

  // Negative: Helm management cannot advance without a selected Release.
  await chooseSelectOption(page, 'wizard-helm-select', 'shop-web-release')
  await dialog.locator('[data-test="wizard-helm-targets"] strong').click()
  await expect(dialog.locator('[data-test="wizard-step-problem"]')).toContainText('请至少选择一个 Helm Release')
  await expect(dialog.locator('[data-test="wizard-next"]')).toBeDisabled()
  await chooseSelectOption(page, 'wizard-helm-select', 'shop-web-release')
  await dialog.locator('[data-test="wizard-helm-targets"] strong').click()
  await expect(dialog.locator('[data-test="wizard-next"]')).toBeEnabled()
  await dialog.locator('[data-test="wizard-next"]').click()

  await expect(dialog.locator('[data-test="wizard-step-config"]')).toBeVisible()
  await expect(dialog.locator('[data-test="wizard-approval-default"]')).toContainText('禁止')
  await expect(dialog.locator('[data-test="wizard-approval-HelmRelease-upgrade"]')).toContainText('变更单审批')
  await expect(dialog.locator('[data-test="wizard-approval-HelmRelease-rollback"]')).toContainText('变更单审批')
  await expect(dialog.locator('[data-test="wizard-approval-HelmRelease-uninstall"]')).toContainText('变更单审批')
  await expect(dialog.locator('[data-test="wizard-approval-HelmRelease-install"]')).toContainText('禁止')
  await dialog.locator('[data-test="wizard-next"]').click()

  await expect(dialog.locator('[data-test="wizard-step-preview"]')).toBeVisible()
  await expect(dialog.locator('[data-test="wizard-preview-summary"]')).toContainText('online-shop/shop-web')
  await expect(dialog.locator('[data-test="wizard-preview-summary"]')).toContainText('HelmRelease/shop-web-release')
  await expect(dialog.locator('[data-test="session-preview"]')).toContainText('Helm Release 修改')

  await dialog.locator('[data-test="wizard-submit"]').click()
  await expect(dialog).toHaveCount(0)
  const created = sessionRow(page, 'e2e-group-helm')
  await expect(created).toBeVisible()
  await expect(created).toContainText('资源组级 · shop-web')
  await expect(created).toContainText('Helm 管理')

  const spec = await mockSessionSpec(page, 'e2e-group-helm')
  expect(spec.scope).toMatchObject({ kind: 'ResourceGroup', ref: { name: 'shop-web' } })
  expect(spec.selection?.mode).toBe('Explicit')
  // The selected Release stays as the Helm identity while its managed objects
  // join the explicit selection, so the backend never grants the whole group.
  expect(spec.selection?.resources).toHaveLength(2)
  expect(spec.selection?.resources).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ kind: 'HelmRelease', name: 'shop-web-release' }),
      expect.objectContaining({ kind: 'Deployment', name: 'shop-web', uid: 'deployment-shop-web' }),
    ]),
  )
  expect(spec.capabilities).toEqual(['helm'])
  expect(spec.tools).toEqual(
    expect.arrayContaining([
      'list_chart_versions',
      'helm_list_releases',
      'helm_get_release',
      'helm_release_history',
      'helm_release_values',
      'helm_render_release',
      'helm_release_diff',
      'helm_upgrade',
      'helm_rollback',
      'helm_uninstall',
    ]),
  )
  // install is denied by the quick config, so its tool is not granted.
  expect(spec.tools).not.toContain('helm_install')
  expect(spec.tools).not.toContain('render_member')
  expect(spec.tools).not.toContain('validate_change')
  expect(spec.tools).not.toContain('get_resource')
  expect(spec.approval?.defaultAction).toBe('Deny')
  expect(spec.approval?.kindRules).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: 'HelmRelease',
        operations: ['upgrade', 'rollback', 'uninstall'],
        action: 'ChangeRequest',
      }),
    ]),
  )
  // install stays denied through the default action; the wizard drops rules
  // redundant with defaultAction before the server receives them.
  expect((spec.approval?.kindRules || []).filter((rule) => rule.operations?.includes('install') && rule.action !== 'Deny')).toEqual([])
})

test('at 1280px the session table scrolls horizontally and keeps right-side actions fully reachable', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await openSessions(page)

  const table = page.locator('[data-test="session-table"]')
  await expect(table).toBeVisible()
  const scroller = table.locator('.ant-table-content, .ant-table-body').first()
  await expect(scroller).toBeVisible()
  const metrics = await scroller.evaluate((element) => ({
    scrollWidth: element.scrollWidth,
    clientWidth: element.clientWidth,
    overflowX: getComputedStyle(element).overflowX,
  }))
  expect(metrics.scrollWidth).toBeGreaterThan(metrics.clientWidth)
  expect(metrics.overflowX).not.toBe('visible')
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1)

  const row = page.locator('tr').filter({ hasText: 'sess-tenant-inspect' }).first()
  await expect(row).toBeVisible()
  // Scroll to the table's far edge, then prove every right-side action is fully
  // inside the viewport and not covered by the floating assistant launcher.
  await scroller.evaluate((element) => {
    element.scrollLeft = element.scrollWidth
  })
  await expect.poll(() => scroller.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0)
  const scrollerBox = await scroller.boundingBox()
  expect(scrollerBox).not.toBeNull()
  const assistantBox = await page.getByRole('button', { name: '打开 KubeCube 助手', exact: true }).boundingBox()
  const actions = row.locator('button')
  const actionCount = await actions.count()
  // Inline actions are 接入 AI / 查看有效权限 / 更多 / 吊销; the rest live in 更多.
  expect(actionCount).toBeGreaterThanOrEqual(4)
  for (let index = 0; index < actionCount; index += 1) {
    const action = actions.nth(index)
    await expect(action).toBeVisible()
    const box = await action.boundingBox()
    expect(box).not.toBeNull()
    expect(box!.x).toBeGreaterThanOrEqual(scrollerBox!.x - 1)
    expect(box!.x + box!.width).toBeLessThanOrEqual(scrollerBox!.x + scrollerBox!.width + 1)
    if (assistantBox) {
      const overlaps =
        box!.x < assistantBox.x + assistantBox.width &&
        box!.x + box!.width > assistantBox.x &&
        box!.y < assistantBox.y + assistantBox.height &&
        box!.y + box!.height > assistantBox.y
      expect(overlaps, `action ${index} must not sit under the assistant launcher`).toBe(false)
    }
  }
  await row.locator('[data-test="session-more-sess-tenant-inspect"]').click()
  const moreMenu = page.locator('.ant-dropdown:visible')
  await expect(moreMenu).toBeVisible()
  for (const action of ['edit', 'approval', 'records', 'clone']) {
    const item = moreMenu.locator(`[data-test="session-${action}-sess-tenant-inspect"]`)
    await expect(item).toBeVisible()
    const box = await item.boundingBox()
    expect(box).not.toBeNull()
    expect(box!.x).toBeGreaterThanOrEqual(0)
    expect(box!.x + box!.width).toBeLessThanOrEqual(1280)
  }
})
test('the everyday operations quick configuration distinguishes auto, manual and denied approvals', async ({ page }) => {
  await openSessions(page)
  const dialog = await openWizard(page)
  await dialog.locator('[data-test="wizard-name"]').fill('e2e-group-operate')
  await chooseSelectOption(page, 'wizard-group', '在线商城')
  await dialog.locator('[data-test="wizard-next"]').click()

  await expect(dialog.locator('[data-test="wizard-step-scenario"]')).toBeVisible()
  await dialog.locator('[data-test="wizard-quick-operate"]').click()
  await expect(dialog.locator('[data-test="wizard-quick-operate"]')).toHaveAttribute('aria-pressed', 'true')
  await dialog.locator('[data-test="wizard-next"]').click()

  await expect(dialog.locator('[data-test="wizard-step-config"]')).toBeVisible()
  await expect(dialog.locator('[data-test="wizard-approval-default"]')).toContainText('继承管理员默认')
  const kinds = dialog.locator('[data-test="wizard-kind-nav"]')
  await kinds.getByRole('button', { name: 'Pod', exact: true }).click()
  await expect(dialog.locator('[data-test="wizard-approval-Pod-exec"]')).toContainText('继承管理员')
  await chooseSelectOption(page, 'wizard-approval-default', '人工审批')
  await expect(dialog.locator('[data-test="wizard-approval-default"]')).toContainText('人工审批')
  await kinds.getByRole('button', { name: 'Deployment', exact: true }).click()
  await expect(dialog.locator('[data-test="wizard-approval-Deployment-scale"]')).toContainText('免审批')
  await expect(dialog.locator('[data-test="wizard-approval-Deployment-delete"]')).toContainText('禁止')
  await dialog.locator('[data-test="wizard-next"]').click()

  await expect(dialog.locator('[data-test="wizard-step-preview"]')).toBeVisible()
  await expect(dialog.locator('[data-test="session-preview-group-Allowed"]')).toBeVisible()
  await expect(dialog.locator('[data-test="session-preview-group-Denied"]')).toBeVisible()

  await dialog.locator('[data-test="wizard-submit"]').click()
  await expect(dialog).toHaveCount(0)
  const created = sessionRow(page, 'e2e-group-operate')
  await expect(created).toBeVisible()
  await expect(created).toContainText('日常运维')

  const spec = await mockSessionSpec(page, 'e2e-group-operate')
  await expect(created).toContainText(`类型规则 ${spec.approval?.kindRules?.length} 条`)
  expect(spec.approval?.defaultAction).toBe('Manual')
  expect(spec.approval?.kindRules).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ kind: 'Deployment', operations: ['scale'], action: 'Auto' }),
      expect.objectContaining({ kind: 'Deployment', operations: ['delete'], action: 'Deny' }),
    ]),
  )
  expect(spec.approval?.kindRules).not.toEqual(
    expect.arrayContaining([expect.objectContaining({ kind: 'Pod', operations: ['exec'], action: 'Deny' })]),
  )
  expect(spec.tools).toEqual(expect.arrayContaining(['resource_apply', 'resource_delete', 'pod_exec']))
})
