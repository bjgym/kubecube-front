import { expect, test, type Page } from '@playwright/test'

const scope = 'tenant=digital-retail&project=online-business&cluster=production-shanghai&namespace=online-shop'
const ownerPending = 'mr-1e03053fe0a7d467'
const authorityPending = 'mr-44c31f6d0b3bd3e7'
const executing = 'mr-78b7422ed86243ca'
const foreignPending = 'mr-fe68749c59a417b0'
const defaultApproved = 'mr-6f1c2a8d9e4b7f30'
const auditSession = 'sess-audit-readonly'
const auditSessionUid = 'sess-audit-readonly-uid'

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

async function login(page: Page, next = '/namespace') {
  await page.goto(`/login?next=${encodeURIComponent(next)}`)
  await page.getByPlaceholder('请输入账号').fill('admin')
  await page.getByPlaceholder('请输入密码').fill('Admin@12345')
  await page.getByRole('button', { name: /登\s*录/ }).click()
  await expect(page).not.toHaveURL(/\/login/, { timeout: 20_000 })
}

test('narrow agent policies and permission filters stay readable and actionable', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await login(page, `/control/agent/policies?${scope}`)
  const card = page.locator('[data-test="change-approval-table"]')
  const input = card.locator('[data-test="change-approval-count-prod"] input')
  await expect(input).toHaveValue('2')
  const hint = card.getByText(/需要 2 位不同审批人/)
  await hint.scrollIntoViewIfNeeded()
  await expect(hint).toBeInViewport({ ratio: 1 })
  expect((await hint.boundingBox())!.width).toBeGreaterThan(180)
  await page.goto(`/control/agent/approvals?${scope}`)
  const filter = page.getByRole('combobox', { name: '权限申请阶段' })
  await filter.click()
  await page.locator('.ant-select-dropdown:visible').getByText('已取消', { exact: true }).click()
  await expect(page.locator('[data-test="agent-approvals"] .ant-select').first()).toContainText('已取消')
  const search = page.getByRole('textbox', { name: '按编号、空间或 UID 查找' })
  await search.fill('no-such-approval')
  const pending = page.getByRole('button', { name: '待我处理' })
  await expect(page.getByText('没有匹配的权限申请')).toBeVisible()
  await expect(page.locator('[data-test="agent-approvals"] .ant-table-content')).toHaveCount(0)
  expect(Math.abs((await search.boundingBox())!.y - (await pending.boundingBox())!.y)).toBeLessThan(10)
  for (const name of ['变更单', '修改申请']) {
    await page.locator('[data-test="agent-approvals"] .ant-segmented-item').getByText(name, { exact: true }).click()
    await search.fill('no-such-approval')
    await expect(page.getByText('没有匹配的' + name)).toBeVisible()
    await expect(page.locator('[data-test="agent-approvals"] .ant-table-content')).toHaveCount(0)
  }
})

test('narrow session list exposes every scope including the recycle bin', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 })
  await login(page, `/control/agent/sessions?${scope}`)
  const sessions = page.locator('[data-test="session-tabs"]')
  await sessions.getByRole('combobox', { name: '会话列表' }).click()
  await page
    .locator('.ant-select-dropdown:visible')
    .getByText(/^回收站/)
    .click()
  await expect(sessions).toContainText('回收站')
  const search = page.locator('[data-test="session-search"]')
  const bounds = await search.boundingBox()
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(304)
})

function rowOf(page: Page, name: string) {
  return page.locator('tr').filter({ hasText: name })
}

function requestParam(page: Page): string | null {
  return new URL(page.url()).searchParams.get('request')
}

async function closeDialog(dialog: ReturnType<Page['getByRole']>) {
  // Ant Design inserts a space between two Chinese characters in a button.
  await dialog
    .locator('.ant-modal-footer')
    .getByRole('button', { name: /关\s*闭/ })
    .click()
  await expect(dialog).toHaveCount(0)
}

test('the modification queue shows read-only rows, opens a detail and reloads a deep link with its technical snapshot', async ({
  page,
}) => {
  await login(page, `/control/agent?tab=approvals&approval=modification&${scope}`)
  const queue = page.locator('[data-test="modification-requests"]')
  await expect(queue).toBeVisible()

  // Owner consent pending: the owner may consent, reject or cancel.
  const ownerRow = rowOf(page, ownerPending)
  await expect(ownerRow).toBeVisible()
  await expect(ownerRow).toContainText('将 shop-staging/Deployment shop-web 的副本数从 6 调整为 8')
  await expect(ownerRow).toContainText('spec.replicas：6 → 8')
  await expect(ownerRow).toContainText('待所有者同意')
  await expect(ownerRow).toContainText('审批 0 / 1')
  await expect(ownerRow.locator(`[data-test="consent-modification-${ownerPending}"]`)).toBeVisible()
  await expect(ownerRow.locator(`[data-test="reject-modification-${ownerPending}"]`)).toBeVisible()
  await expect(ownerRow.locator(`[data-test="cancel-modification-${ownerPending}"]`)).toBeVisible()

  // Pending authority: one approval remains and the final approval executes.
  const authorityRow = rowOf(page, authorityPending)
  await expect(authorityRow).toContainText('待管理员审批')
  await expect(authorityRow).toContainText('审批 0 / 1')
  await expect(authorityRow).toContainText('最终审批即执行')
  await expect(authorityRow.locator(`[data-test="approve-modification-${authorityPending}"]`)).toContainText('批准并执行')

  // Other tenants' unshared requests must be absent, including for administrators.
  await expect(rowOf(page, foreignPending)).toHaveCount(0)
  const executingRow = rowOf(page, executing)
  await expect(executingRow).toContainText('执行中')
  await expect(executingRow.locator(`[data-test="cancel-modification-${executing}"]`)).toHaveCount(0)

  // Open the owner request: the modal is URL state and the technical snapshot
  // stays collapsed until asked for.
  await ownerRow.locator(`[data-test="open-modification-request-${ownerPending}"]`).click()
  const dialog = page.getByRole('dialog')
  const detail = dialog.locator('[data-test="modification-request-detail"]')
  await expect(detail).toContainText('将 shop-staging/Deployment shop-web 的副本数从 6 调整为 8')
  await expect(detail).toContainText('production-shanghai/shop-staging/Deployment/shop-web')
  await expect(detail).toContainText('spec.replicas：6 → 8')
  await expect(detail).toContainText('双十二预热流量预计增长约 35%')
  await expect.poll(() => requestParam(page)).toBe(`online-shop/${ownerPending}`)

  const technical = detail.locator('[data-test="modification-technical"]')
  await expect(technical).toHaveCount(0)
  await detail.getByText('技术详情：提交时对象 YAML 与差异（只读）').click()
  await expect(technical).toBeVisible()
  await expect(technical).toContainText('只读快照，来自提交时目标；不是执行输入。')
  await expect(technical).toContainText('apiVersion: apps/v1')
  await expect(technical).toContainText('kind: Deployment')
  await expect(technical).toContainText('name: shop-web')
  await expect(technical).toContainText('replicas: 6')
  const diff = detail.locator('[data-test="modification-technical-diff"]')
  await expect(diff).toContainText('--- before.yaml')
  await expect(diff).toContainText('+++ after.yaml')
  await expect(diff).toContainText('-  replicas: 6')
  await expect(diff).toContainText('+  replicas: 8')

  // A reload keeps the deep-linked request open from its URL.
  await page.reload()
  const reloaded = page.getByRole('dialog')
  await expect(reloaded.locator('[data-test="modification-request-detail"]')).toContainText(
    '将 shop-staging/Deployment shop-web 的副本数从 6 调整为 8',
    { timeout: 20_000 },
  )
  await expect.poll(() => requestParam(page)).toBe(`online-shop/${ownerPending}`)
  await closeDialog(reloaded)
  await expect.poll(() => requestParam(page)).toBeNull()
})

test('the authorized owner approves an operation once without disclosing it to administrators', async ({ page }) => {
  await login(page, `/control/agent?tab=approvals&approval=modification&${scope}`)
  const row = rowOf(page, ownerPending)
  await expect(row).toBeVisible()

  // Owner consent is a confirmation that names the request, target and digest.
  await row.locator(`[data-test="consent-modification-${ownerPending}"]`).click()
  const dialog = page.getByRole('dialog')
  const confirmation = dialog.locator('[data-test="modification-action-confirmation"]')
  await expect(confirmation).toContainText('确认所有者同意')
  await expect(confirmation).toContainText('立即以你的身份对目标执行一次')
  await expect(confirmation).toContainText(ownerPending)
  const confirmConsent = dialog.locator('[data-test="confirm-modification-consent"]')
  await expect(confirmConsent).toContainText('确认同意')
  await confirmConsent.click()

  await expect(page.getByText(/已执行：admin 的写入已被 Kubernetes 接受/)).toBeVisible()
  const detail = dialog.locator('[data-test="modification-request-detail"]')
  await expect(detail).toContainText('已执行一次')
  await expect(detail).toContainText('admin')
  await expect(detail).toContainText('审批 1 / 1')
  await expect(dialog.locator('[data-test="approve-modification-in-detail"]')).toHaveCount(0)
  await expect(dialog.locator('[data-test="confirm-modification-approve"]')).toHaveCount(0)

  await closeDialog(dialog)
  const appliedRow = rowOf(page, ownerPending)
  await expect(appliedRow).toContainText('已执行')
  await expect(appliedRow).toContainText('审批 1 / 1')
  await expect(appliedRow.locator(`[data-test="consent-modification-${ownerPending}"]`)).toHaveCount(0)
  await expect(appliedRow.locator(`[data-test="approve-modification-${ownerPending}"]`)).toHaveCount(0)
  await expect(appliedRow.locator(`[data-test="cancel-modification-${ownerPending}"]`)).toHaveCount(0)
})

test('an owner lacking permission can choose to forward a read or one-time write', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('kubecube-mock-role', 'user'))
  await login(page, `/control/agent/approvals?approval=permission&${scope}`)
  const permission = rowOf(page, 'pr-3d91c4a0b7f18e22')
  await permission.getByRole('button', { name: '向管理员申请' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('这条申请目前仅你可见')
  await expect(dialog).toContainText('shop-staging')
  await expect(dialog).toContainText('app=shop-web')
  await expect(dialog.locator('[data-test="resolved-preview"]')).toHaveCount(0)
  await dialog.locator('[data-test="confirm-escalate-request"]').click()
  await expect(permission).toContainText('已转交管理员')
  await expect(dialog).toHaveCount(0)

  await page.locator('[data-test="agent-approvals"] .ant-segmented-item').getByText('修改申请', { exact: true }).click()
  const row = rowOf(page, ownerPending)
  await row.locator(`[data-test="escalate-modification-${ownerPending}"]`).click()
  await expect(dialog).toContainText('转交时不会修改资源')
  await dialog.locator('[data-test="confirm-modification-escalate"]').click()
  await expect(dialog).toContainText('待管理员审批')
  await expect(row).toContainText('审批 0 / 1')
  await expect(dialog.locator('[data-test="approve-modification-in-detail"]')).toHaveCount(0)
  await expect(dialog.locator('[data-test="cancel-modification-in-detail"]')).toBeVisible()
})

test('a target administrator confirms a forwarded operation before executing it once', async ({ page }) => {
  await login(page, `/control/agent?tab=approvals&approval=modification&${scope}`)
  const row = rowOf(page, authorityPending)
  await row.locator(`[data-test="approve-modification-${authorityPending}"]`).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('会话所有者确认向管理员申请')
  await expect(dialog).toContainText('立即以你的身份对目标执行一次')
  await dialog.locator('[data-test="confirm-modification-approve"]').click()
  await expect(dialog).toContainText('已执行一次')
  await expect(row).toContainText('审批 1 / 1')
  await expect(dialog.locator('[data-test="approve-modification-in-detail"]')).toHaveCount(0)
})

test('a default-approved request shows its policy, owner and no human action', async ({ page }) => {
  await login(page, `/control/agent?tab=approvals&approval=modification&${scope}`)
  const row = rowOf(page, defaultApproved)
  await expect(row).toBeVisible()
  await expect(row).toContainText('执行中')
  await expect(row).toContainText('无需人工审批')
  await expect(row).toContainText('默认审批通过')
  // The default approval references the AgentSession carrying the embedded
  // policy, not a standalone policy object.
  await expect(row).toContainText('会话策略')
  await expect(row).toContainText(`online-shop/${auditSession}`)
  await expect(row).toContainText(`UID ${auditSessionUid}`)
  await expect(row).toContainText('执行人 admin')
  await expect(row).not.toContainText('map-session')
  // No misleading quorum counter, no consent/approval/reject/cancel action.
  await expect(row).not.toContainText(/审批 \d+ \/ \d+/)
  for (const action of ['consent', 'approve', 'reject', 'cancel']) {
    await expect(row.locator(`[data-test="${action}-modification-${defaultApproved}"]`)).toHaveCount(0)
  }

  await row.locator(`[data-test="open-modification-request-${defaultApproved}"]`).click()
  const dialog = page.getByRole('dialog')
  const detail = dialog.locator('[data-test="modification-request-detail"]')
  await expect(detail).toContainText('默认审批通过，无需人工审批')
  const approval = dialog.locator('[data-test="modification-default-approval"]')
  await expect(approval).toContainText('会话策略')
  await expect(approval).toContainText(`online-shop/${auditSession}`)
  await expect(approval).toContainText(`会话 UID ${auditSessionUid}`)
  await expect(approval).toContainText('调整工作负载副本数')
  await expect(approval).toContainText('admin')
  await expect(approval).toContainText(`已由会话策略 online-shop/${auditSession} 默认审批通过；以所有者 admin 身份执行一次绑定写入`)
  await expect(detail).toContainText(`会话策略 online-shop/${auditSession}（UID ${auditSessionUid}）`)
  await expect(detail).not.toContainText('审批进度')
  await expect(dialog.locator('[data-test="consent-modification-in-detail"]')).toHaveCount(0)
  await expect(dialog.locator('[data-test="approve-modification-in-detail"]')).toHaveCount(0)
  await expect(dialog.locator('[data-test="reject-modification-in-detail"]')).toHaveCount(0)
  await expect(dialog.locator('[data-test="cancel-modification-in-detail"]')).toHaveCount(0)
  await closeDialog(dialog)
})

test('a clone inherits the source decision timeout and can clear it in the same wizard', async ({ page }) => {
  await login(page, `/control/agent/sessions?group=shop-web&${scope}`)
  const f = (name: string) => page.locator(`[data-test="${name}"]`)
  await f('session-more-sess-group-env-dev').click()
  await f('session-clone-sess-group-env-dev').click()
  // The source's 8h lifetime exceeds the current group limit. Pick a valid
  // lifetime without changing the approval decision timeout under test.
  await f('wizard-ttl').click()
  await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').getByText('2 小时', { exact: true }).click()
  await expect(f('wizard-next')).toBeEnabled()
  await f('wizard-next').click()
  await f('wizard-next').click()
  await expect(f('wizard-decision-timeout')).toHaveValue('10m')
  await f('wizard-approval-clear-timeout').click()
  await expect(f('wizard-decision-timeout')).toHaveValue('')
  await f('wizard-next').click()
  await expect(f('wizard-step-preview')).toContainText('继承管理员配置')
})

test('an ordinary owner manages an owned session from session management without the admin policy entry', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('kubecube-mock-role', 'user'))
  // The ordinary owner still reaches the modification queue from its own
  // surface; the root path now defaults to 会话管理.
  await login(page, `/control/agent/approvals?${scope}`)

  const sidebar = page.locator('.shell-sidebar')
  await sidebar.getByRole('button', { name: '智能体申请中心', exact: true }).click()
  await expect(sidebar.getByRole('button', { name: '资源组', exact: true })).toBeVisible()
  await expect(sidebar.getByRole('button', { name: '审批', exact: true })).toBeVisible()
  await expect(sidebar.getByRole('button', { name: '策略', exact: true })).toHaveCount(0)
  // The ordinary owner still lands on its modification queue by default.
  await expect(page.locator('[data-test="agent-approvals"]')).toBeVisible()

  await sidebar.getByRole('button', { name: '会话管理', exact: true }).click()
  await expect(page).toHaveURL(/\/control\/agent\/sessions\?/)
  await page.getByRole('combobox', { name: '按资源组管理会话' }).click()
  await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').filter({ hasText: 'shop-web' }).click()
  await expect(page).toHaveURL(/[?&]group=shop-web(?:&|$)/)
  expect(new URL(page.url()).searchParams.get('view')).toBe('group')

  const ownedRow = page.locator('tr').filter({ hasText: 'sess-group-env-dev' }).first()
  await expect(ownedRow).toBeVisible()
  await ownedRow.locator('[data-test="session-more-sess-group-env-dev"]').click()
  await expect(page.locator('[data-test="session-edit-sess-group-env-dev"]')).toBeVisible()
})

test('policy entry mounts session defaults and change approval counts', async ({ page }) => {
  await login(page, '/control/agent/policies')

  const sidebar = page.locator('.shell-sidebar')
  await sidebar.getByRole('button', { name: '智能体申请中心', exact: true }).click()
  await expect(sidebar.getByRole('button', { name: '资源组', exact: true })).toBeVisible()
  await expect(sidebar.getByRole('button', { name: '审批', exact: true })).toBeVisible()
  await expect(sidebar.getByRole('button', { name: '策略', exact: true })).toBeVisible()
  await expect(page.getByTestId('agent-tabs-desktop')).toHaveCount(0)

  const policy = page.locator('[data-test="change-approval-policy"]')
  await expect(policy).toBeVisible()
  await expect(page.locator('[data-test="modification-policies"]')).toBeVisible()
  await page.locator('[data-test="create-modification-policy"]').click()
  await expect(page.getByLabel('决策时限', { exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  const table = policy.locator('[data-test="change-approval-table"]')
  await expect(table.locator('tr').filter({ hasText: '开发' })).toBeVisible()
  await expect(policy.locator('[data-test="change-approval-count-dev"] input')).toHaveValue('0')
  await expect(policy.locator('[data-test="change-approval-count-staging"] input')).toHaveValue('1')
  await expect(policy.locator('[data-test="change-approval-count-prod"] input')).toHaveValue('2')

  // 审批 handles requests only; the removed policy pane does not come with it.
  await sidebar.getByRole('button', { name: '审批', exact: true }).click()
  await expect(page).toHaveURL(/\/control\/agent\/approvals/)
  const approvals = page.locator('[data-test="agent-approvals"]')
  await expect(approvals).toBeVisible()
  await expect(approvals.getByText('这里处理 AI 的权限、变更与修改申请', { exact: true })).toBeVisible()
  await expect(approvals.locator('.ant-segmented').first().locator('.ant-segmented-item')).toHaveCount(3)
  await expect(approvals.locator('[data-test="change-approval-policy"]')).toHaveCount(0)
  await expect(approvals.locator('.ant-segmented-item', { hasText: '修改策略' })).toHaveCount(0)
  await expect(page).not.toHaveURL(/approval=policy/)

  await sidebar.getByRole('button', { name: '策略', exact: true }).click()
  await expect(page).toHaveURL(/\/control\/agent\/policies/)
  await expect(policy).toBeVisible()

  // Editing the production count persists on the single platform policy object.
  const prodCount = policy.locator('[data-test="change-approval-count-prod"] input')
  await prodCount.fill('3')
  await prodCount.press('Tab')
  await policy.locator('[data-test="save-change-approval-policy"]').click()
  await expect(page.getByText('平台变更单审批人数已保存，仅影响之后的变更单')).toBeVisible()
  await expect(prodCount).toHaveValue('3')

  // The mock keeps policy state in memory per page; leave and re-enter the
  // surface through the sidebar to read the mutated object back.
  await sidebar.getByRole('button', { name: '审批', exact: true }).click()
  await expect(approvals).toBeVisible()
  await sidebar.getByRole('button', { name: '策略', exact: true }).click()
  await expect(policy).toBeVisible()
  await expect(policy.locator('[data-test="change-approval-count-prod"] input')).toHaveValue('3')
  const reset = policy.locator('[data-test="reset-change-approval-policy"]')
  await expect(reset).toBeDisabled()
  await prodCount.fill('4')
  await reset.click()
  await expect(prodCount).toHaveValue('3')
  await expect(reset).toBeDisabled()
})
test('the approval centre exposes permission, modification and change queues with seeded requests', async ({ page }) => {
  await login(page, `/control/agent/approvals?${scope}`)
  const approvals = page.locator('[data-test="agent-approvals"]')
  await expect(approvals).toBeVisible()
  await expect(approvals.getByText('这里处理 AI 的权限、变更与修改申请', { exact: true })).toBeVisible()
  await expect(approvals.locator('.ant-segmented').first().locator('.ant-segmented-item')).toHaveCount(3)

  await approvals.locator('.ant-segmented-item', { hasText: '权限申请' }).click()
  const permissionRow = approvals.locator('tr').filter({ hasText: 'pr-3d91c4a0b7f18e22' }).first()
  await expect(permissionRow).toBeVisible()
  await expect(permissionRow).toContainText('待审批')
  await expect(permissionRow).toContainText('需要读取预发环境 shop-web 的发布状态')

  await approvals.locator('.ant-segmented-item', { hasText: '修改申请' }).click()
  await expect(approvals.locator('[data-test="modification-requests"]')).toBeVisible()
  const modificationRow = approvals.locator('tr').filter({ hasText: ownerPending }).first()
  await expect(modificationRow).toBeVisible()
  await expect(modificationRow).toContainText('待所有者同意')

  await approvals.locator('.ant-segmented-item', { hasText: '变更单' }).click()
  const changeRow = approvals.locator('tr').filter({ hasText: 'cr-7a12c4e9d0b3' }).first()
  await expect(changeRow).toBeVisible()
  await expect(changeRow).toContainText('待审批')
  await expect(changeRow).toContainText('将 shop-web 镜像从 v2.8.1 升级到 v2.8.2')
})
