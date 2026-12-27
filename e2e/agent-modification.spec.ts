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

async function openGroupSessions(page: Page) {
  await login(page, `/control/agent/sessions?view=group&group=shop-web&${scope}`)
  await expect(page.getByRole('heading', { name: 'AI 会话与接入', exact: true })).toBeVisible()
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

test('a session owner configures per-session default-approved members from the session row', async ({ page }) => {
  await openGroupSessions(page)

  const hint = page.locator('[data-test="session-policy-hint"]')
  await expect(hint).toBeVisible()
  await expect(hint).toContainText('每个会话的审批策略独立配置')
  await expect(hint).toContainText('只有会话所有者本人可以配置')

  const ownedRow = page.locator('tr').filter({ hasText: 'sess-audit-readonly' }).first()
  const nonOwnedRow = page.locator('tr').filter({ hasText: 'sess-sandbox-deploy' }).first()
  await expect(ownedRow).toBeVisible()
  await expect(nonOwnedRow).toBeVisible()
  await expect(ownedRow.locator('[data-test="session-policy-sess-audit-readonly"]')).toBeVisible()
  // A session owned by another account renders no policy action for this user.
  await expect(nonOwnedRow.locator('[data-test="session-policy-sess-sandbox-deploy"]')).toHaveCount(0)
  await expect(ownedRow.locator('[data-test="session-policy-tag-sess-audit-readonly"]')).toContainText('默认审批 1 项')

  // The environment anchor's derived DaemonSet workload is already a group
  // member, so the editor proves its scale tool is excluded without declaring
  // anything by hand.
  await ownedRow.locator('[data-test="session-policy-sess-audit-readonly"]').click()
  const policyDialog = page.locator('.ant-modal').filter({ hasText: '会话审批策略 · sess-audit-readonly' })
  await expect(policyDialog).toBeVisible()
  const memberRows = policyDialog.locator('[data-test="session-policy-members"] tr[data-row-key]')
  await expect(memberRows).toHaveCount(1)
  await expect(memberRows.first()).toContainText('Deployment / shop-web')
  await expect(memberRows.first()).toContainText('deployment-shop-web')

  const memberSelect = policyDialog
    .locator('#session-policy-member-select')
    .locator('xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " ant-select ")][1]')
  await memberSelect.click()
  await page
    .locator('.ant-select-dropdown:visible .ant-select-item-option-content')
    .filter({ hasText: 'DaemonSet / node-log-collector' })
    .click()
  await policyDialog.locator('.ant-modal-title').click()
  const toolSelect = policyDialog
    .locator('#session-policy-tool-select')
    .locator('xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " ant-select ")][1]')
  await expect(toolSelect.locator('.ant-select-selection-item')).toHaveCount(0)
  await expect(policyDialog.locator('[data-test="add-session-policy-members"]')).toBeDisabled()
  await toolSelect.click()
  const offered = page.locator('.ant-select-dropdown:visible .ant-select-item-option-content')
  await expect(offered.filter({ hasText: '调整工作负载副本数' })).toHaveCount(0)
  for (const tool of ['更换容器镜像', '重启工作负载', '删除工作负载']) await offered.filter({ hasText: tool }).click()
  await policyDialog.locator('.ant-modal-title').click()
  await expect(toolSelect.locator('.ant-select-selection-item')).toHaveCount(3)
  await expect(toolSelect).toContainText('更换容器镜像')
  await expect(toolSelect).toContainText('重启工作负载')
  await expect(toolSelect).toContainText('删除工作负载')
  await expect(toolSelect).not.toContainText('调整工作负载副本数')

  await policyDialog.locator('[data-test="add-session-policy-members"]').click()
  await expect(memberRows).toHaveCount(2)
  await expect(memberRows.nth(1)).toContainText('DaemonSet / node-log-collector')
  await expect(memberRows.nth(1)).toContainText('保存时由服务端按组成员解析')

  // Reject cannot coexist with default-approved members: the client blocks save.
  await policyDialog.getByText('立即拒绝', { exact: true }).click()
  const policyError = policyDialog.locator('[data-test="session-policy-error"]')
  await expect(policyError).toBeVisible()
  await expect(policyError).toContainText('默认处理为立即拒绝时不能同时配置默认审批组员')
  await expect(policyDialog.locator('[data-test="save-session-policy"]')).toBeDisabled()
  await expect(policyDialog.locator('[data-test="add-session-policy-members"]')).toBeDisabled()
  await policyDialog.getByText('人工审批（默认）', { exact: true }).click()
  await expect(policyError).toHaveCount(0)
  await expect(policyDialog.locator('[data-test="save-session-policy"]')).toBeEnabled()

  await policyDialog.locator('[data-test="save-session-policy"]').click()
  const confirm = page.getByRole('dialog', { name: /确认自动执行的默认审批/ })
  await expect(confirm).toContainText('node-log-collector')
  await confirm.getByRole('button', { name: '确认默认审批' }).click()
  await expect(page.getByText('会话审批策略已更新')).toBeVisible()
  await expect(policyDialog).toHaveCount(0)
  await expect(ownedRow.locator('[data-test="session-policy-tag-sess-audit-readonly"]')).toContainText('默认审批 2 项')

  // The backend resolved the new entry's UID and returned it; reopening keeps it.
  await ownedRow.locator('[data-test="session-policy-sess-audit-readonly"]').click()
  const reopened = page.locator('.ant-modal').filter({ hasText: '会话审批策略 · sess-audit-readonly' })
  await expect(reopened).toBeVisible()
  const reopenedRows = reopened.locator('[data-test="session-policy-members"] tr[data-row-key]')
  await expect(reopenedRows).toHaveCount(2)
  await expect(reopenedRows.nth(1)).toContainText('daemonset-node-log-collector')

  // Clearing sends an empty policy through the same PUT; the action stays on
  // the row and the tag disappears because the session has no policy.
  await reopened.locator('[data-test="clear-session-policy"]').click()
  const clearConfirm = page.getByRole('tooltip').filter({ hasText: '清除当前会话的审批策略？' })
  await expect(clearConfirm).toContainText('online-shop/sess-audit-readonly')
  await expect(clearConfirm).toContainText('管理员保护策略仍继续生效')
  await clearConfirm.getByRole('button', { name: '确认清除' }).click()
  await expect(page.getByText('已清除会话审批策略，修改申请恢复人工审批流程')).toBeVisible()
  await expect(reopened).toHaveCount(0)
  await expect(ownedRow.locator('[data-test="session-policy-tag-sess-audit-readonly"]')).toHaveCount(0)
  await expect(ownedRow.locator('[data-test="session-policy-sess-audit-readonly"]')).toBeVisible()
  await expect(ownedRow.locator('[data-test="session-policy-sess-audit-readonly"]')).toContainText('审批策略')
})

test('an owner clones a session with its embedded policy copied', async ({ page }) => {
  await openGroupSessions(page)
  const sourceRow = page.locator('tr').filter({ hasText: auditSession }).first()
  await expect(sourceRow).toContainText('默认审批 1 项')
  await sourceRow.locator(`[data-test="clone-session-${auditSession}"]`).click()

  const dialog = page.getByRole('dialog', { name: /克隆会话/ })
  await expect(dialog).toBeVisible()
  const cloneName = `${auditSession}-new`
  await expect(dialog.locator('[data-test="session-name"]')).toHaveValue(cloneName)
  // Clone starts from the source session's client as well as its policy.
  await expect(dialog.locator('[data-test="session-client"]')).toHaveValue('Claude Desktop')
  const inheritSelect = dialog
    .locator('#session-policy-inherit')
    .locator('xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " ant-select ")][1]')
  await expect(inheritSelect).toContainText(`${auditSession} · 就绪 · 已配置策略`)
  const memberRows = dialog.locator('[data-test="session-policy-members"] tr[data-row-key]')
  await expect(memberRows).toHaveCount(1)
  await expect(memberRows.first()).toContainText('Deployment / shop-web')
  await expect(dialog.locator('#session-policy-timeout')).toHaveValue('10m')
  await expect(dialog.locator('[data-test="session-clone-notice"]')).toContainText('克隆会保留源会话')

  await dialog.locator('.ant-modal-footer .ant-btn-primary').click()
  await expect(page.getByText(`会话 ${cloneName} 已克隆创建，源会话保持不变`)).toBeVisible()
  await expect(dialog).toHaveCount(0)

  const cloneRow = page.locator('tr').filter({ hasText: cloneName }).first()
  await expect(cloneRow).toBeVisible()
  await expect(cloneRow.locator(`[data-test="session-policy-tag-${cloneName}"]`)).toContainText('默认审批 1 项')
  await expect(sourceRow).toBeVisible()
  await expect(sourceRow.locator(`[data-test="session-policy-tag-${auditSession}"]`)).toContainText('默认审批 1 项')

  // The copied policy was stored on the new session, not merely shown in the dialog.
  await cloneRow.locator(`[data-test="session-policy-${cloneName}"]`).click()
  const clonePolicy = page.locator('.ant-modal').filter({ hasText: `会话审批策略 · ${cloneName}` })
  await expect(clonePolicy).toBeVisible()
  await expect(clonePolicy.locator('[data-test="session-policy-members"] tr[data-row-key]')).toHaveCount(1)
  await expect(clonePolicy.locator('[data-test="session-policy-members"] tr[data-row-key]').first()).toContainText('Deployment / shop-web')
  await clonePolicy.getByRole('button', { name: /取\s*消/ }).click()
  await expect(clonePolicy).toHaveCount(0)
})

test('an owner configures an inherited policy while creating a session', async ({ page }) => {
  await openGroupSessions(page)
  await page.locator('[data-test="create-session"]').click()
  const dialog = page.getByRole('dialog', { name: /新建会话/ })
  await expect(dialog).toBeVisible()
  const inheritSelect = dialog
    .locator('#session-policy-inherit')
    .locator('xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " ant-select ")][1]')
  await expect(inheritSelect).toContainText('不继承（不使用默认审批策略）')
  await inheritSelect.click()
  await page
    .locator('.ant-select-dropdown:visible .ant-select-item-option-content')
    .filter({ hasText: `${auditSession} · 就绪 · 已配置策略` })
    .click()
  const memberRows = dialog.locator('[data-test="session-policy-members"] tr[data-row-key]')
  await expect(memberRows).toHaveCount(1)
  await expect(memberRows.first()).toContainText('Deployment / shop-web')
  await expect(dialog.locator('#session-policy-timeout')).toHaveValue('10m')
  await dialog.locator('#session-policy-timeout').fill('12m')

  const name = `sess-created-${Date.now().toString(36)}`
  await dialog.locator('[data-test="session-name"]').fill(name)
  await dialog.locator('.ant-modal-footer .ant-btn-primary').click()
  await expect(page.getByText(`会话 ${name} 已创建`)).toBeVisible()

  // Normal create keeps the automatic onboarding flow.
  const reveal = page.locator('.ant-modal').filter({ hasText: '接入 AI' })
  await expect(reveal).toBeVisible({ timeout: 20_000 })
  await expect(reveal.getByLabel('MCP 令牌明文')).toHaveValue(/mcp_/)
  await reveal.getByRole('button', { name: '我已妥善保存', exact: true }).click()
  await expect(reveal).toHaveCount(0)

  const row = page.locator('tr').filter({ hasText: name }).first()
  await expect(row).toBeVisible()
  await expect(row.locator(`[data-test="session-policy-tag-${name}"]`)).toContainText('默认审批 1 项')
  await row.locator(`[data-test="session-policy-${name}"]`).click()
  const policyDialog = page.locator('.ant-modal').filter({ hasText: `会话审批策略 · ${name}` })
  await expect(policyDialog).toBeVisible()
  await expect(policyDialog.locator('#session-policy-timeout')).toHaveValue('12m')
  await expect(policyDialog.locator('[data-test="session-policy-members"] tr[data-row-key]')).toHaveCount(1)
  await policyDialog.getByRole('button', { name: /取\s*消/ }).click()
  await expect(policyDialog).toHaveCount(0)
})

test('an owner rebuilds a terminal session, first inheriting and then clearing its policy', async ({ page }) => {
  await openGroupSessions(page)
  const rowOfAudit = () => page.locator('tr').filter({ hasText: auditSession }).first()
  const revokeAudit = async () => {
    await rowOfAudit().getByRole('button', { name: '撤销', exact: true }).click()
    await page
      .getByRole('tooltip')
      .filter({ hasText: `撤销会话 ${auditSession}？` })
      .getByRole('button', { name: /撤\s*销/ })
      .click()
    await expect(page.getByText('会话已撤销，已放入回收站').last()).toBeVisible()
  }

  await revokeAudit()
  await page.locator('[data-test="session-trash-filter"]').getByText('回收站 (1)').click()
  const trashed = rowOfAudit()
  await expect(trashed).toContainText('已撤销')
  await trashed.locator(`[data-test="rebuild-session-${auditSession}"]`).click()

  const dialog = page.getByRole('dialog', { name: /重建会话/ })
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('[data-test="session-name"]')).toHaveValue(auditSession)
  await expect(dialog.locator('[data-test="session-name"]')).toBeDisabled()
  await expect(dialog.locator('[data-test="session-client"]')).toHaveValue('Claude Desktop')
  await expect(dialog.locator('[data-test="session-recreate-warning"]')).toContainText('重建会替换同名旧会话记录')
  await expect(dialog.locator('[data-test="session-recreate-warning"]')).toContainText('旧会话的修改申请、授权与审计记录保留')
  const inheritSelect = dialog
    .locator('#session-policy-inherit')
    .locator('xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " ant-select ")][1]')
  await expect(inheritSelect).toContainText(`${auditSession} · 已撤销 · 已配置策略`)
  await expect(dialog.locator('[data-test="session-policy-members"] tr[data-row-key]')).toHaveCount(1)
  await dialog.locator('.ant-modal-footer .ant-btn-primary').click()
  await expect(page.getByText(`会话 ${auditSession} 已重建，旧同名会话记录已被替换`).last()).toBeVisible()
  const rebuiltRow = rowOfAudit()
  await expect(rebuiltRow).toBeVisible()
  await expect(rebuiltRow.locator(`[data-test="session-policy-tag-${auditSession}"]`)).toContainText('默认审批 1 项')

  // Revoke the rebuilt record and rebuild again after clearing the inherited policy.
  await revokeAudit()
  await page.locator('[data-test="session-trash-filter"]').getByText('回收站 (1)').click()
  await rowOfAudit().locator(`[data-test="rebuild-session-${auditSession}"]`).click()
  const clearedDialog = page.getByRole('dialog', { name: /重建会话/ })
  await expect(clearedDialog).toBeVisible()
  await expect(clearedDialog.locator('#session-policy-timeout')).toHaveValue('10m')
  await clearedDialog.locator('[data-test="clear-create-session-policy"]').click()
  await expect(clearedDialog.locator('[data-test="session-policy-members"] tr[data-row-key]')).toHaveCount(0)
  await expect(clearedDialog.locator('#session-policy-timeout')).toHaveValue('')
  await expect(
    clearedDialog
      .locator('#session-policy-inherit')
      .locator('xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " ant-select ")][1]'),
  ).toContainText('不继承（不使用默认审批策略）')
  await clearedDialog.locator('.ant-modal-footer .ant-btn-primary').click()
  await expect(page.getByText(`会话 ${auditSession} 已重建，旧同名会话记录已被替换`).last()).toBeVisible()
  const clearedRow = rowOfAudit()
  await expect(clearedRow).toBeVisible()
  await expect(clearedRow.locator(`[data-test="session-policy-tag-${auditSession}"]`)).toHaveCount(0)
  await expect(clearedRow.locator(`[data-test="session-policy-${auditSession}"]`)).toBeVisible()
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

  const ownedRow = page.locator('tr').filter({ hasText: 'sess-audit-readonly' }).first()
  const nonOwnedRow = page.locator('tr').filter({ hasText: 'sess-sandbox-deploy' }).first()
  await expect(ownedRow.locator('[data-test="session-policy-sess-audit-readonly"]')).toBeVisible()
  await expect(nonOwnedRow.locator('[data-test="session-policy-sess-sandbox-deploy"]')).toHaveCount(0)

  await ownedRow.locator('[data-test="session-policy-sess-audit-readonly"]').click()
  const policyDialog = page.locator('.ant-modal').filter({ hasText: '会话审批策略 · sess-audit-readonly' })
  await expect(policyDialog).toBeVisible()
  await expect(policyDialog.locator('[data-test="session-policy-members"] tr[data-row-key]')).toHaveCount(1)
  await policyDialog.getByRole('button', { name: /取\s*消/ }).click()
  await expect(policyDialog).toHaveCount(0)
})

test('platform policy keeps only change-approval counts and is managed from the policy entry, not approvals', async ({ page }) => {
  await login(page, '/control/agent/policies')

  const sidebar = page.locator('.shell-sidebar')
  await sidebar.getByRole('button', { name: '智能体申请中心', exact: true }).click()
  await expect(sidebar.getByRole('button', { name: '资源组', exact: true })).toBeVisible()
  await expect(sidebar.getByRole('button', { name: '审批', exact: true })).toBeVisible()
  await expect(sidebar.getByRole('button', { name: '策略', exact: true })).toBeVisible()
  await expect(page.getByTestId('agent-tabs-desktop')).toHaveCount(0)

  const policy = page.locator('[data-test="change-approval-policy"]')
  await expect(policy).toBeVisible()
  await expect(policy.getByText('平台策略只保留变更单审批人数', { exact: true })).toBeVisible()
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
