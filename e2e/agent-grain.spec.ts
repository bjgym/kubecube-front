import { expect, test, type Page } from '@playwright/test'

const pageErrors = new WeakMap<Page, string[]>()
const normalScope = 'tenant=digital-retail&project=online-business&cluster=production-shanghai&namespace=online-shop'
const grainPath = '/control/agent?cluster=vendor-suzhou&namespace=vendor-prod'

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

async function login(page: Page, next = '/namespace') {
  await page.goto(`/login?next=${encodeURIComponent(next)}`)
  await page.getByPlaceholder('请输入账号').fill('admin')
  await page.getByPlaceholder('请输入密码').fill('Admin@12345')
  await page.getByRole('button', { name: /登\s*录/ }).click()
  await expect(page).not.toHaveURL(/\/login/, { timeout: 20_000 })
}

function grainNotice(page: Page) {
  return page.locator('[data-test="agent-grain-reading-only-notice"]')
}

// Grain allows ordinary resources and read-only sessions. Environment anchors
// and authorization or approval workflows remain unavailable.
test('a namespace-grain workspace opens the readonly agent centre instead of a whole-page refusal', async ({ page }) => {
  await login(page, grainPath)

  await expect(page.getByTestId('agent-console')).toBeVisible()
  await expect(page.locator('[data-test="agent-restricted-workspace"]')).toHaveCount(0)
  await expect(page.getByText('智能体申请中心不支持受限工作空间', { exact: true })).toHaveCount(0)

  const notice = grainNotice(page)
  await expect(notice).toBeVisible()
  await expect(notice.getByText('受限工作空间仅支持只读智能体会话', { exact: true })).toBeVisible()
  await expect(notice).toContainText('不支持 sandbox 写会话、变更请求、手动追加授权、权限申请和审批')
  await expect(notice).toContainText('只读会话的读取范围仍由资源组与组默认授权决定')
  await expect(notice).toContainText('不是账号缺少授权')
  await expect(notice).toContainText('不能创建环境或绑定、解绑环境锚点')
  await expect(page.locator('.scope-select').filter({ hasText: '集群' })).toContainText('供应商环境 · 苏州')
  await expect(page.locator('.scope-select').filter({ hasText: '空间' })).toContainText('vendor-prod')

  // Restricted workspaces offer groups and read-only sessions separately.
  const sidebar = page.locator('.shell-sidebar')
  await sidebar.getByRole('button', { name: '智能体申请中心', exact: true }).click()
  await expect(sidebar.getByRole('button', { name: '资源组', exact: true })).toBeVisible()
  await expect(sidebar.getByRole('button', { name: '会话管理', exact: true })).toBeVisible()
  await expect(sidebar.getByRole('button', { name: '审批', exact: true })).toHaveCount(0)
  await expect(sidebar.getByRole('button', { name: '策略', exact: true })).toHaveCount(0)
  await expect(sidebar.getByRole('button', { name: '授权', exact: true })).toHaveCount(0)

  // The initial selection exposes ordinary resources without opening any rules.
  const selected = page.locator('[data-test="group-vendor-portal"]')
  await expect(selected).toHaveAttribute('aria-current', 'true')
  await expect(selected).toContainText('供应商门户')
  await expect(selected).toContainText('1 项资源')
  await expect(page.locator('[data-test="group-status"]')).toHaveText('就绪')
  const resources = page.locator('[data-test="member-list"]')
  await expect(resources).toContainText('直接加入 1')
  await expect(resources.locator('tr[data-row-key="Deployment/vendor-portal"]')).toBeVisible()
  await expect(resources.getByRole('button', { name: '选择添加类型' })).toHaveCount(0)
  await expect(page.locator('[data-test="group-shop-web"]')).toHaveCount(0)
  await expect(page.locator('[data-test="group-access-policy"]')).toHaveCount(0)
})

test('grain creates a group, adds a Deployment and connects a read-only session', async ({ page }) => {
  await login(page, grainPath)

  // --- create a resource group: cluster fixed, default mode readonly only ---
  await page.locator('[data-test="create-resource-group"]').click()
  const groupDialog = page.getByRole('dialog', { name: '新建资源组' })
  await expect(groupDialog).toBeVisible()
  await expect(groupDialog.locator('[data-test="group-cluster-fixed"]')).toHaveText('vendor-suzhou')
  await expect(groupDialog.locator('[data-test="group-default-mode-fixed"]')).toHaveText('只读（readonly）')
  await expect(groupDialog).toContainText('vendor-prod')
  await expect(groupDialog.getByPlaceholder('说明资源组的用途')).toBeHidden()
  await groupDialog.getByText('更多选项', { exact: true }).click()
  // Even after expanding the options the cluster and mode stay fixed.
  await expect(groupDialog.locator('.ant-select')).toHaveCount(0)
  await expect(groupDialog.getByText('模板策略（可选）')).toHaveCount(0)
  await expect(groupDialog.getByText('沙箱（sandbox）', { exact: false })).toHaveCount(0)
  await expect(groupDialog.getByText('选择集群', { exact: false })).toHaveCount(0)

  const groupName = `vendor-e2e-${Date.now().toString(36)}`
  await groupDialog.getByPlaceholder('如 shop-web').fill(groupName)
  await groupDialog.getByPlaceholder('如 在线商城').fill('供应商测试门户')
  await groupDialog.getByPlaceholder('说明资源组的用途').fill('受限工作空间的端到端只读流程')
  await groupDialog.getByRole('button', { name: '创建并选择资源' }).click()
  await expect(page.getByText(`资源组 ${groupName} 已创建`)).toBeVisible()

  // Creation targets the new group, even though an existing group is ready.
  await expect(page).toHaveURL(new RegExp(`/control/agent/resource-groups/vendor-prod/${groupName}`))
  const memberDialog = page.getByRole('dialog', { name: '添加资源' })
  await expect(memberDialog).toBeVisible()
  await expect(memberDialog).toContainText('供应商测试门户')
  await expect(page).not.toHaveURL(/focus=add/)
  const detailUrl = new URL(page.url())
  expect(detailUrl.searchParams.get('cluster')).toBe('vendor-suzhou')
  expect(detailUrl.searchParams.get('namespace')).toBe('vendor-prod')
  const created = page.locator(`[data-test="group-${groupName}"]`)
  await expect(created).toHaveAttribute('aria-current', 'true')
  await expect(created).toContainText('空组')
  const detailStatus = page.locator('[data-test="group-status"]')
  await expect(detailStatus).toHaveText('空组')
  await expect(detailStatus).toHaveAttribute('data-phase', 'Empty')
  await expect(detailStatus).toHaveAttribute('data-tone', 'warning')
  await expect(grainNotice(page)).toBeVisible()
  await expect(page.getByRole('button', { name: '定位会话' })).toHaveCount(0)
  await expect(page.locator('[data-test="create-session"]')).toHaveCount(0)

  // --- a grain group can add ordinary Kubernetes resources ---
  const list = page.locator('[data-test="member-list"]')
  await expect(list.getByText('当前组还没有资源')).toBeVisible()
  await expect(memberDialog.locator('[data-test="declare-member-kind"]')).toBeHidden()
  await memberDialog.getByRole('button', { name: '手动录入' }).click()
  await expect(memberDialog.locator('[data-test="declare-member-kind"]')).toBeVisible()
  await expect(memberDialog.locator('[data-test="declare-member-kind"]')).toContainText('Deployment')
  await memberDialog.getByRole('button', { name: '手动录入' }).click()
  const objectInput = memberDialog.locator('[data-test="declare-member-name"]')
  await objectInput.click()
  await objectInput.fill('vendor-portal-api')
  await page
    .locator('.ant-select-dropdown:visible .ant-select-item-option-content')
    .filter({ hasText: 'Deployment / vendor-portal-api' })
    .first()
    .click()
  await memberDialog.getByRole('button', { name: '添加到本组', exact: true }).click()
  await expect(page.getByText('已添加成员 Deployment/vendor-portal-api，控制器观测后状态会更新')).toBeVisible()
  await expect(memberDialog).toHaveCount(0)
  await expect(page.getByRole('heading', { name: '供应商测试门户', exact: true })).toBeVisible()
  await expect(list.locator('tr[data-row-key="Deployment/vendor-portal-api"]')).toBeVisible()
  await expect(list).toContainText('直接加入 1')
  await expect(created).toContainText('1 项资源')
  await expect(detailStatus).toHaveText('就绪')
  await expect(detailStatus).toHaveAttribute('data-phase', 'Ready')
  await expect(detailStatus).toHaveAttribute('data-tone', 'success')

  // Use the sidebar so the mock keeps the newly created group.
  const sidebar = page.locator('.shell-sidebar')
  const menu = sidebar.getByRole('button', { name: '智能体申请中心', exact: true })
  if ((await menu.getAttribute('aria-expanded')) !== 'true') await menu.click()
  await sidebar.getByRole('button', { name: '会话管理', exact: true }).click()
  await expect(page).toHaveURL(/\/control\/agent\/sessions\?/)
  await page.getByRole('combobox', { name: '按资源组管理会话' }).click()
  await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').filter({ hasText: groupName }).click()
  await expect(page.getByText('沙箱与到期', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('columnheader', { name: '到期', exact: true })).toBeVisible()
  await expect(page.locator('[data-test="open-session-wizard"]')).toHaveCount(0)
  await page.locator('[data-test="create-session"]').click()
  const sessionDialog = page.getByRole('dialog', { name: /新建会话/ })
  await expect(sessionDialog).toBeVisible()
  await expect(sessionDialog.getByText('受限工作空间仅支持只读会话', { exact: true })).toBeVisible()
  await expect(sessionDialog.locator('[data-test="session-mode-fixed"]')).toHaveText('只读（readonly）')
  await expect(sessionDialog.getByText('沙箱有效期（可选）', { exact: true })).toHaveCount(0)
  // Grain hides the embedded session policy and its inheritance controls.
  await expect(sessionDialog.locator('[data-test="create-session-policy"]')).toHaveCount(0)
  await expect(sessionDialog.getByText('默认审批策略', { exact: true })).toHaveCount(0)
  // The session lifetime is independent of sandbox support.
  await expect(sessionDialog.locator('[data-test="session-lifetime"]')).toBeVisible()
  await expect(sessionDialog.locator('[data-test="session-mode"]')).toHaveCount(0)
  await expect(sessionDialog.locator('[data-test="session-ttl"]')).toHaveCount(0)
  await expect(sessionDialog.getByText('沙箱（sandbox）', { exact: false })).toHaveCount(0)

  const sessionName = `sess-vendor-${Date.now().toString(36)}`
  await sessionDialog.locator('[data-test="session-name"]').fill(sessionName)
  await sessionDialog.getByRole('button', { name: /创\s*建/ }).click()
  await expect(page.getByText(`会话 ${sessionName} 已创建`)).toBeVisible()

  // The controller (mock) turns the session Ready and the page opens the
  // onboarding dialog with a one-time token.
  const reveal = page.locator('.ant-modal').filter({ hasText: '接入 AI' })
  await expect(reveal).toBeVisible({ timeout: 20_000 })
  await expect(reveal.getByLabel('MCP 令牌明文')).toHaveValue(/mcp_/)
  await reveal.getByRole('button', { name: '我已妥善保存', exact: true }).click()
  await expect(reveal).toHaveCount(0)

  const sessionRow = page.locator('tr').filter({ hasText: sessionName }).first()
  await expect(sessionRow).toContainText('就绪')
  await expect(sessionRow).toContainText('只读')
  await expect(page.locator(`[data-test="issue-token-${sessionName}"]:visible`)).toBeEnabled()
  // Session policy, clone and rebuild actions are non-grain only.
  await expect(page.locator('[data-test="session-policy-hint"]')).toHaveCount(0)
  await expect(sessionRow.locator('[data-test^="session-policy-"]')).toHaveCount(0)
  await expect(sessionRow.locator('[data-test^="clone-session-"]')).toHaveCount(0)
  await expect(sessionRow.locator('[data-test^="rebuild-session-"]')).toHaveCount(0)

  // --- back to the list: the created group is in the grain list ---
  if ((await menu.getAttribute('aria-expanded')) !== 'true') await menu.click()
  await sidebar.getByRole('button', { name: '资源组', exact: true }).click()
  await expect(page).toHaveURL(/\/control\/agent/)
  await expect(created).toBeVisible()
  await expect(created).toContainText('1 项资源')
  await expect(created).toContainText('就绪')
  await created.click()
  await expect(list.locator('tr[data-row-key="Deployment/vendor-portal-api"]')).toBeVisible()
  await expect(memberDialog).toHaveCount(0)
})

test('grain group pages offer ordinary member candidates and release', async ({ page }) => {
  await login(page, grainPath)
  await page.locator('[data-test="group-vendor-portal"]').click()
  await expect(page).toHaveURL(/\/control\/agent\/resource-groups\/vendor-prod\/vendor-portal/)
  await page.locator('[data-test="open-group-rules"]').click()
  await expect(page.locator('[data-test="group-access-policy"]')).toBeVisible()
  await expect(page.locator('[data-test="edit-group-read-policy"]')).toBeDisabled()
  await expect(page.locator('[data-test="group-default-read-scope"]')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /额外授权/ })).toHaveCount(0)
  await expect(page.locator('[data-test="group-template-policy"]')).toHaveCount(0)
  await expect(page.locator('[data-test="group-sandbox-network"]')).toHaveCount(0)
  await page.locator('[data-test="back-to-resources"]').click()

  const list = page.locator('[data-test="member-list"]')
  await expect(list.locator('tr[data-row-key="Deployment/vendor-portal"]')).toBeVisible()
  await list.getByRole('button', { name: '添加资源', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '添加资源' })
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('[data-test="member-candidate-hint"]')).toContainText('受限工作空间不运行环境锚点')

  // The object can be found by typing its name and chosen from the list; the
  // kind and API version follow the chosen object instead of being guessed.
  const objectInput = dialog.locator('[data-test="declare-member-name"]')
  await objectInput.click()
  await objectInput.fill('vendor-portal-config')
  const option = page
    .locator('.ant-select-dropdown:visible .ant-select-item-option-content')
    .filter({ hasText: 'ConfigMap / vendor-portal-config' })
    .first()
  await expect(option).toBeVisible()
  await option.click()
  await expect(dialog.locator('[data-test="declare-member-kind"]')).toContainText('ConfigMap')
  await expect(dialog.locator('[data-test="declare-member-api-version"]')).toContainText('v1')

  await dialog.getByRole('button', { name: '添加到本组', exact: true }).click()
  await expect(page.getByText('已添加成员 ConfigMap/vendor-portal-config，控制器观测后状态会更新')).toBeVisible()
  const declaredRow = list.locator('tr[data-row-key="ConfigMap/vendor-portal-config"]')
  await expect(declaredRow).toBeVisible()

  await declaredRow.getByRole('button', { name: '移出', exact: true }).click()
  await expect(page.getByRole('dialog')).toContainText('ConfigMap/vendor-portal-config')
  await page.getByRole('button', { name: '确认移出', exact: true }).click()
  await expect(page.getByText('已移除成员 ConfigMap/vendor-portal-config，控制器观测后状态会更新')).toBeVisible()
  await expect(list.locator('tr[data-row-key="ConfigMap/vendor-portal-config"]')).toHaveCount(0)
})

test('a grain approval bookmark shows an unsupported notice while the old authorization tab lands on groups', async ({ page }) => {
  await login(page, `/control/agent?tab=permissions&cluster=vendor-suzhou&namespace=vendor-prod`)

  await expect(page.getByTestId('agent-console')).toBeVisible()
  await expect(grainNotice(page)).toBeVisible()
  // Authorizations now live on the group and session pages, so the old tab
  // value opens the group list rather than a hidden surface.
  await expect(page.locator('[data-test="agent-grain-unsupported-tab"]')).toHaveCount(0)
  await expect(page.locator('tr').filter({ hasText: 'vendor-portal' }).first()).toBeVisible()
  const sidebar = page.locator('.shell-sidebar')
  await sidebar.getByRole('button', { name: '智能体申请中心', exact: true }).click()
  await expect(sidebar.getByRole('button', { name: '资源组', exact: true })).toBeVisible()
  await expect(sidebar.getByRole('button', { name: '审批', exact: true })).toHaveCount(0)

  // The approval bookmark, including the legacy change tab, is the unsupported one.
  await page.goto('/control/agent?tab=approvals&approval=change&cluster=vendor-suzhou&namespace=vendor-prod')
  const unsupported = page.locator('[data-test="agent-grain-unsupported-tab"]')
  await expect(unsupported).toBeVisible()
  await expect(page.getByText('受限工作空间不支持权限申请与审批', { exact: true })).toBeVisible()
  await expect(unsupported).toContainText('不提供手动追加授权、权限申请、变更请求与审批')
  await expect(page.locator('[data-test="agent-approvals"]')).toHaveCount(0)
  await expect(page.getByTestId('agent-tabs-desktop')).toHaveCount(0)
  // If the unsupported API had been called, the mock's explicit refusal would
  // surface as a toast; the unsupported screen must stay quiet.
  await page.waitForTimeout(400)
  await expect(page.locator('.ant-message').filter({ hasText: 'not supported in this workspace' })).toHaveCount(0)

  // The way back lands on the group list with the workspace preserved.
  await page.locator('[data-test="agent-grain-back-to-groups"]').click()
  await expect(page).toHaveURL(/\/control\/agent\/resource-groups/)
  const backUrl = new URL(page.url())
  expect(backUrl.searchParams.get('cluster')).toBe('vendor-suzhou')
  expect(backUrl.searchParams.get('namespace')).toBe('vendor-prod')
  await expect(page.locator('[data-test="agent-grain-unsupported-tab"]')).toHaveCount(0)
  await expect(page.getByTestId('agent-tabs-desktop')).toHaveCount(0)
  await expect(page.locator('tr').filter({ hasText: 'vendor-portal' }).first()).toBeVisible()
})

test('narrow restricted session bookmark offers the group selector and read-only sessions', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await login(page, '/control/agent/sessions?cluster=vendor-suzhou&namespace=vendor-prod')
  await expect(grainNotice(page)).toBeVisible()
  await expect(page.locator('[data-test="agent-grain-unsupported-tab"]')).toHaveCount(0)
  const selector = page.getByRole('combobox', { name: '按资源组管理会话' })
  await expect(selector).toBeInViewport()
  await selector.click()
  await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').filter({ hasText: 'vendor-portal' }).click()
  await expect(page.locator('[data-test="create-session"]')).toBeEnabled()
  await expect(page.locator('[data-test="open-session-wizard"]')).toHaveCount(0)
})

test('a grain policy bookmark shows the administrator-policy unsupported notice', async ({ page }) => {
  await login(page, `/control/agent?tab=policies&cluster=vendor-suzhou&namespace=vendor-prod`)

  await expect(page.getByTestId('agent-console')).toBeVisible()
  const unsupported = page.locator('[data-test="agent-grain-unsupported-tab"]')
  await expect(unsupported).toBeVisible()
  await expect(page.getByText('受限工作空间不支持管理员保护策略', { exact: true })).toBeVisible()
  await expect(unsupported).toContainText('不提供管理员保护策略')
  await expect(page.locator('[data-test="modification-policies"]')).toHaveCount(0)
  await expect(page.getByTestId('agent-tabs-desktop')).toHaveCount(0)
  await page.waitForTimeout(400)
  await expect(page.locator('.ant-message').filter({ hasText: 'not supported in this workspace' })).toHaveCount(0)

  await page.locator('[data-test="agent-grain-back-to-groups"]').click()
  await expect(page).toHaveURL(/\/control\/agent\/resource-groups/)
  await expect(page.locator('[data-test="agent-grain-unsupported-tab"]')).toHaveCount(0)
  await expect(page.locator('tr').filter({ hasText: 'vendor-portal' }).first()).toBeVisible()
})

test('a normal cluster keeps the full agent centre with approvals, policies and no separate authorization tab', async ({ page }) => {
  await login(page, `/control/agent?${normalScope}`)

  await expect(page.getByTestId('agent-console')).toBeVisible()
  await expect(grainNotice(page)).toHaveCount(0)
  await expect(page.locator('[data-test="agent-sessions-management"]')).toBeVisible()
  const sidebar = page.locator('.shell-sidebar')
  await sidebar.getByRole('button', { name: '智能体申请中心', exact: true }).click()
  await expect(sidebar.getByRole('button', { name: '资源组', exact: true })).toBeVisible()
  await expect(sidebar.getByRole('button', { name: '审批', exact: true })).toBeVisible()
  await expect(sidebar.getByRole('button', { name: '策略', exact: true })).toBeVisible()
  await expect(sidebar.getByRole('button', { name: '授权', exact: true })).toHaveCount(0)
  await sidebar.getByRole('button', { name: '资源组', exact: true }).click()

  await expect(page).toHaveURL(/\/control\/agent\/resource-groups\?/)
  await expect(page.locator('[data-test="group-shop-web"]')).toHaveAttribute('aria-current', 'true')
  await expect(page.locator('[data-test="group-vendor-portal"]')).toHaveCount(0)
  await expect(page.locator('[data-test="member-list"] tr[data-row-key="AgentEnvironment/env-shop-web-prod"]')).toBeVisible()

  // The normal group dialog still lets the operator pick a cluster and a
  // sandbox default: grain restrictions did not leak into normal clusters.
  await page.locator('[data-test="create-resource-group"]').click()
  const dialog = page.getByRole('dialog', { name: '新建资源组' })
  await expect(dialog.locator('[data-test="group-cluster-fixed"]')).toHaveCount(0)
  await expect(dialog.locator('.ant-select').first()).toBeHidden()
  await dialog.getByText('更多选项', { exact: true }).click()
  await expect(dialog.locator('.ant-select').first()).toBeVisible()
  await dialog.getByLabel('默认会话模式').click()
  await expect(page.locator('.ant-select-dropdown:visible').getByText('沙箱（sandbox）')).toBeVisible()
  await page.keyboard.press('Escape')
  await dialog.getByRole('button', { name: /取\s*消/ }).click()
})
