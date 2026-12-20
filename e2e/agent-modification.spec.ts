import { expect, test, type Page } from '@playwright/test'

const scope = 'tenant=digital-retail&project=online-business&cluster=production-shanghai&namespace=online-shop'
const ownerPending = 'mr-1e03053fe0a7d467'
const authorityPending = 'mr-44c31f6d0b3bd3e7'
const executing = 'mr-78b7422ed86243ca'
const foreignPending = 'mr-fe68749c59a417b0'
const defaultApproved = 'mr-6f1c2a8d9e4b7f30'
const sessionPolicyName = 'map-session-5c7a91e3d0b4'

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

async function expandAdvancedConfiguration(page: Page) {
  await page.getByRole('button', { name: '展开高级配置' }).click()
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
  await expect(ownerRow).toContainText('审批 0 / 2')
  await expect(ownerRow.locator(`[data-test="consent-modification-${ownerPending}"]`)).toBeVisible()
  await expect(ownerRow.locator(`[data-test="reject-modification-${ownerPending}"]`)).toBeVisible()
  await expect(ownerRow.locator(`[data-test="cancel-modification-${ownerPending}"]`)).toBeVisible()

  // Pending authority: one approval remains and the final approval executes.
  const authorityRow = rowOf(page, authorityPending)
  await expect(authorityRow).toContainText('待管理员审批')
  await expect(authorityRow).toContainText('审批 1 / 2')
  await expect(authorityRow).toContainText('最终审批即执行')
  await expect(authorityRow.locator(`[data-test="approve-modification-${authorityPending}"]`)).toContainText('批准并执行')

  // Another tenant's request is visible but read-only and states why; the
  // executing row offers no action.
  const foreignRow = rowOf(page, foreignPending)
  await expect(foreignRow).toContainText('只读可见')
  await expect(foreignRow).toContainText('平台管理员')
  for (const action of ['consent', 'approve', 'reject', 'cancel']) {
    await expect(foreignRow.locator(`[data-test="${action}-modification-${foreignPending}"]`)).toHaveCount(0)
  }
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

test('the owner consents and the final authority approval executes the single write', async ({ page }) => {
  await login(page, `/control/agent?tab=approvals&approval=modification&${scope}`)
  const row = rowOf(page, ownerPending)
  await expect(row).toBeVisible()

  // Owner consent is a confirmation that names the request, target and digest.
  await row.locator(`[data-test="consent-modification-${ownerPending}"]`).click()
  const dialog = page.getByRole('dialog')
  const confirmation = dialog.locator('[data-test="modification-action-confirmation"]')
  await expect(confirmation).toContainText('确认所有者同意')
  await expect(confirmation).toContainText('本次只记录你的决定，不会执行 Kubernetes 写入')
  await expect(confirmation).toContainText(ownerPending)
  const confirmConsent = dialog.locator('[data-test="confirm-modification-consent"]')
  await expect(confirmConsent).toContainText('确认同意')
  await confirmConsent.click()

  await expect(page.getByText(/已记录，还需 1 位管理员审批/)).toBeVisible()
  // The modal and row both move to PendingAuthority with one approval left.
  await expect(dialog.locator('[data-test="modification-request-detail"]')).toContainText('待管理员审批')
  await expect(dialog.locator('[data-test="modification-request-detail"]')).toContainText('最终审批即执行')
  await expect(dialog.locator('[data-test="modification-request-detail"]')).toContainText('审批进度')
  await expect(dialog.locator('[data-test="approve-modification-in-detail"]')).toContainText('批准并执行')
  await expect(row).toContainText('待管理员审批')
  await expect(row).toContainText('审批 1 / 2')

  // The final approval warns that it writes immediately, then executes once.
  await dialog.locator('[data-test="approve-modification-in-detail"]').click()
  await expect(confirmation).toContainText('确认最终审批并立即执行')
  await expect(confirmation).toContainText('立即以你的身份对目标执行一次已绑定的 Kubernetes 写入')
  const confirmApprove = dialog.locator('[data-test="confirm-modification-approve"]')
  await expect(confirmApprove).toContainText('确认批准并执行')
  await confirmApprove.click()

  await expect(page.getByText(/已执行：live-tenant-admin 的写入已被 Kubernetes 接受/)).toBeVisible()
  const detail = dialog.locator('[data-test="modification-request-detail"]')
  await expect(detail).toContainText('已执行一次')
  await expect(detail).toContainText('live-tenant-admin')
  await expect(detail).toContainText('审批 2 / 2')
  await expect(dialog.locator('[data-test="approve-modification-in-detail"]')).toHaveCount(0)
  await expect(dialog.locator('[data-test="confirm-modification-approve"]')).toHaveCount(0)

  await closeDialog(dialog)
  const appliedRow = rowOf(page, ownerPending)
  await expect(appliedRow).toContainText('已执行')
  await expect(appliedRow).toContainText('审批 2 / 2')
  await expect(appliedRow.locator(`[data-test="consent-modification-${ownerPending}"]`)).toHaveCount(0)
  await expect(appliedRow.locator(`[data-test="approve-modification-${ownerPending}"]`)).toHaveCount(0)
  await expect(appliedRow.locator(`[data-test="cancel-modification-${ownerPending}"]`)).toHaveCount(0)
})

test('a default-approved request shows its policy, owner and no human action', async ({ page }) => {
  await login(page, `/control/agent?tab=approvals&approval=modification&${scope}`)
  const row = rowOf(page, defaultApproved)
  await expect(row).toBeVisible()
  await expect(row).toContainText('执行中')
  await expect(row).toContainText('无需人工审批')
  await expect(row).toContainText('默认审批通过')
  await expect(row).toContainText(sessionPolicyName)
  await expect(row).toContainText('执行人 admin')
  // No misleading quorum counter, no consent/approval/reject/cancel action.
  await expect(row).not.toContainText(/审批 \d+ \/ \d+/)
  for (const action of ['consent', 'approve', 'reject', 'cancel']) {
    await expect(row.locator(`[data-test="${action}-modification-${defaultApproved}"]`)).toHaveCount(0)
  }

  await row.locator(`[data-test="open-modification-request-${defaultApproved}"]`).click()
  const dialog = page.getByRole('dialog')
  const detail = dialog.locator('[data-test="modification-request-detail"]')
  await expect(detail).toContainText('默认审批通过，无需人工审批')
  await expect(dialog.locator('[data-test="modification-default-approval"]')).toContainText(sessionPolicyName)
  await expect(dialog.locator('[data-test="modification-default-approval"]')).toContainText('调整工作负载副本数')
  await expect(dialog.locator('[data-test="modification-default-approval"]')).toContainText('admin')
  await expect(detail).not.toContainText('审批进度')
  await expect(dialog.locator('[data-test="consent-modification-in-detail"]')).toHaveCount(0)
  await expect(dialog.locator('[data-test="approve-modification-in-detail"]')).toHaveCount(0)
  await expect(dialog.locator('[data-test="reject-modification-in-detail"]')).toHaveCount(0)
  await expect(dialog.locator('[data-test="cancel-modification-in-detail"]')).toHaveCount(0)
  await closeDialog(dialog)
})

test('a session owner configures per-session default-approved members from the session row', async ({ page }) => {
  await login(page, `/control/agent/resource-groups/online-shop/shop-web?${scope}`)
  await expandAdvancedConfiguration(page)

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

  // Declare a DaemonSet workload so the editor proves its scale tool is excluded.
  await page.getByRole('button', { name: '添加成员', exact: true }).click()
  const memberDialog = page.getByRole('dialog', { name: '添加成员' })
  await expect(memberDialog).toBeVisible()
  await memberDialog.locator('[data-test="declare-member-name"]').fill('node-log-collector')
  await page
    .locator('.ant-select-dropdown:visible .ant-select-item-option-content')
    .filter({ hasText: 'DaemonSet / node-log-collector' })
    .click()
  await memberDialog.getByRole('button', { name: '添加成员', exact: true }).click()
  await expect(page.getByText('已添加成员 DaemonSet/node-log-collector，控制器观测后状态会更新')).toBeVisible()
  await expect(page.locator('[data-test="member-list"] tr[data-row-key="DaemonSet/node-log-collector"]')).toBeVisible()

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
  await expect(toolSelect.locator('.ant-select-selection-item')).toHaveCount(3)
  await expect(toolSelect).toContainText('更换容器镜像')
  await expect(toolSelect).toContainText('重启工作负载')
  await expect(toolSelect).toContainText('删除工作负载')
  await expect(toolSelect).not.toContainText('调整工作负载副本数')

  await policyDialog.locator('[data-test="add-session-policy-members"]').click()
  await expect(memberRows).toHaveCount(2)
  await expect(memberRows.nth(1)).toContainText('DaemonSet / node-log-collector')
  await expect(memberRows.nth(1)).toContainText('保存时由服务端按已声明成员解析')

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
  await reopened.getByRole('button', { name: /取\s*消/ }).click()
  await expect(reopened).toHaveCount(0)
})

test('an ordinary session owner reaches groups without the admin policy tab and manages only an owned session', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('kubecube-mock-role', 'user'))
  await login(page, `/control/agent?${scope}`)

  const topTabs = page.getByTestId('agent-tabs-desktop')
  await expect(topTabs.locator('.ant-segmented-item')).toHaveCount(2)
  await expect(topTabs.locator('.ant-segmented-item', { hasText: '资源组' })).toBeVisible()
  await expect(topTabs.locator('.ant-segmented-item', { hasText: '审批' })).toBeVisible()
  await expect(topTabs.locator('.ant-segmented-item', { hasText: '策略' })).toHaveCount(0)
  // The ordinary owner still lands on its modification queue by default.
  await expect(page.locator('[data-test="agent-approvals"]')).toBeVisible()

  // 资源组 gives the owner a path to their session rows so the per-session
  // 审批策略 action is reachable without an administrator account.
  await topTabs.locator('.ant-segmented-item', { hasText: '资源组' }).click()
  await page.locator('[data-test="group-shop-web"]').click()
  await expect(page).toHaveURL(/\/control\/agent\/resource-groups\/online-shop\/shop-web/)
  await expandAdvancedConfiguration(page)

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

test('administrator guardrails live in the policy tab, not in approvals, and support create, edit and delete', async ({ page }) => {
  const tenant = `e2e-retail-${Date.now().toString(36)}`
  await login(page, '/control/agent?tab=policies')

  const topTabs = page.getByTestId('agent-tabs-desktop')
  await expect(topTabs.locator('.ant-segmented-item')).toHaveCount(3)
  await expect(topTabs.locator('.ant-segmented-item', { hasText: '策略' })).toBeVisible()

  const policies = page.locator('[data-test="modification-policies"]')
  await expect(policies).toBeVisible()
  await expect(policies.getByText('管理员保护策略只收紧；会话默认审批在会话行配置')).toBeVisible()

  // Seeded guardrails show the three levers; the session policy is not listed here.
  const tenantRow = policies.locator('tr').filter({ hasText: 'digital-retail' })
  await expect(tenantRow).toContainText('租户 · digital-retail')
  await expect(tenantRow).toContainText('人工审批')
  await expect(tenantRow).toContainText('12m')
  await expect(tenantRow).toContainText('调整工作负载副本数')
  await expect(tenantRow).toContainText('更换容器镜像')
  await expect(tenantRow).toContainText('重启工作负载')
  const rejectRow = policies.locator('tr').filter({ hasText: 'customer-growth' })
  await expect(rejectRow).toContainText('立即拒绝')
  await expect(rejectRow).toContainText('5m')
  await expect(policies.locator('tr').filter({ hasText: 'map-platform-d032718b4345' })).toContainText('人工审批')
  await expect(policies.locator('tr').filter({ hasText: 'map-session' })).toHaveCount(0)
  await expect(policies.locator('tr').filter({ hasText: '会话 · sess-audit-readonly' })).toHaveCount(0)

  // 审批 handles requests only; the old policy pane is gone from it.
  await topTabs.locator('.ant-segmented-item', { hasText: '审批' }).click()
  const approvals = page.locator('[data-test="agent-approvals"]')
  await expect(approvals).toBeVisible()
  await expect(approvals.getByText('这里处理 AI 的权限、变更与修改申请', { exact: true })).toBeVisible()
  await expect(approvals.locator('.ant-segmented').first().locator('.ant-segmented-item')).toHaveCount(3)
  await expect(approvals.locator('[data-test="modification-policies"]')).toHaveCount(0)
  await expect(approvals.locator('.ant-segmented-item', { hasText: '修改策略' })).toHaveCount(0)
  await expect(page).not.toHaveURL(/approval=policy/)

  await topTabs.locator('.ant-segmented-item', { hasText: '策略' }).click()
  await expect(policies).toBeVisible()

  // Create a tenant guardrail. The seeded platform policy exists, so the editor
  // switches scope instead of colliding with it.
  await policies.locator('[data-test="create-modification-policy"]').click()
  const editor = page.getByRole('dialog')
  await expect(editor).toContainText('新建管理员保护策略')
  await editor.locator('.ant-select').first().click()
  const scopeOptions = page.locator('.ant-select-dropdown:visible .ant-select-item-option-content')
  await scopeOptions.filter({ hasText: '租户策略' }).click()
  await editor.locator('#modification-policy-identity').fill(tenant)
  await editor.locator('#modification-policy-timeout').fill('9m')
  await editor.locator('[data-test="save-modification-policy"]').click()
  await expect(page.getByText(`已保存管理员保护策略（租户 · ${tenant}）`)).toBeVisible()

  const createdRow = policies.locator('tr').filter({ hasText: tenant })
  await expect(createdRow).toBeVisible()
  await expect(createdRow).toContainText('租户 · ' + tenant)
  await expect(createdRow).toContainText('人工审批')
  await expect(createdRow).toContainText('9m')
  await expect(createdRow).toContainText('不额外限制（全部申请工具）')

  // Edit: switch to immediate rejection and shorten the window further.
  await createdRow.locator('[data-test^="edit-modification-policy-"]').click()
  const editDialog = page.getByRole('dialog')
  await expect(editDialog).toContainText('编辑管理员保护策略')
  await expect(editDialog.locator('#modification-policy-timeout')).toHaveValue('9m')
  await editDialog.locator('.ant-segmented-item', { hasText: '立即拒绝' }).click()
  await editDialog.locator('#modification-policy-timeout').fill('4m')
  await editDialog.locator('[data-test="save-modification-policy"]').click()
  await expect(page.getByText(`已保存管理员保护策略（租户 · ${tenant}）`)).toBeVisible()
  await expect(createdRow).toContainText('立即拒绝')
  await expect(createdRow).toContainText('4m')

  // Delete only after the confirmation names the guardrail and its scope.
  await createdRow.locator('[data-test^="delete-modification-policy-"]').click()
  const confirmation = page.getByRole('tooltip').filter({ hasText: tenant })
  await expect(confirmation).toContainText(`删除管理员保护策略 租户 · ${tenant}？`)
  await expect(confirmation).toContainText('map-tenant-')
  await confirmation.getByRole('button', { name: '确认删除' }).click()
  await expect(page.getByText('已删除管理员保护策略')).toBeVisible()
  await expect(policies.locator('tr').filter({ hasText: tenant })).toHaveCount(0)
})
