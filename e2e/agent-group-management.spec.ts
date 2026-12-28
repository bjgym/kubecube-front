import { expect, test, type Page } from '@playwright/test'
import type { AgentPermission, ResourceGroup } from '../src/types/agent'

const scope = 'tenant=digital-retail&project=online-business&cluster=production-shanghai&namespace=online-shop'

async function openGroups(page: Page, workspace = scope, selection = '') {
  await page.goto(`/login?next=${encodeURIComponent('/control/agent/resource-groups' + selection + '?' + workspace)}`)
  await page.getByPlaceholder('请输入账号').fill('admin')
  await page.getByPlaceholder('请输入密码').fill('Admin@12345')
  await page.getByRole('button', { name: /登\s*录/ }).click()
  await expect(page.getByRole('button', { name: '更多资源组操作' })).toBeVisible()
}

test('a reviewer can still open a permitted group link without opening the group list', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('kubecube-mock-role', 'reviewer'))
  await openGroups(page, scope, '/online-shop/shop-web')
  await expect(page.locator('[data-test="group-members"]')).toContainText('在线商城生产环境')
  await expect(page.getByRole('complementary', { name: '资源组列表' })).toHaveCount(0)
  await expect(page.locator('[data-test="agent-approvals"]')).toHaveCount(0)
})

test('a prepared member remains available after checking rules and opens for review only', async ({ page }) => {
  await openGroups(page, scope, '/online-shop/shop-web')
  await page.evaluate(async () => {
    const path = '/src/domain/console-draft.tsx'
    const entry = performance.getEntriesByType('resource').find((resource) => new URL(resource.name).pathname === path)
    const { stageDraft } = await import(/* @vite-ignore */ entry?.name || path)
    stageDraft('admin', location.pathname, 'resource_group_member_declare', {
      cluster: 'production-shanghai',
      namespace: 'online-shop',
      group: 'shop-web',
      kind: 'Deployment',
      name: 'order-service',
    })
  })
  const review = page.getByRole('button', { name: '核对添加成员草稿' })
  await expect(review).toBeVisible()
  await page.locator('[data-test="open-group-rules"]').click()
  await page.locator('[data-test="back-to-resources"]').click()
  await review.click()
  const dialog = page.getByRole('dialog', { name: '添加资源' })
  await expect(dialog).toContainText('order-service')
  await dialog.getByRole('button', { name: /取\s*消/ }).click()
  await expect(review).toHaveCount(0)
  await expect(page.locator('[data-test="member-list"]')).toContainText('直接加入 1')
})

async function manage(page: Page, action: string) {
  await page.getByRole('button', { name: '更多资源组操作' }).click()
  await page.getByRole('menuitem', { name: action }).click()
}

async function newEmptyGroup(page: Page, name: string) {
  await page.locator('[data-test="create-resource-group"]').click()
  const create = page.getByRole('dialog', { name: '新建资源组' })
  await create.getByPlaceholder('如 shop-web').fill(name)
  await create.getByRole('button', { name: '创建并选择资源' }).click()
  const add = page.getByRole('dialog', { name: /添加资源/ })
  await add.getByRole('button', { name: /取\s*消/ }).click()
  await expect(add).toBeHidden()
  await manage(page, '删除资源组')
  const dialog = page.getByRole('dialog', { name: `删除资源组 · ${name}` })
  await expect(dialog.getByLabel('输入资源组名称以确认')).toBeVisible()
  return dialog
}

test('editing group information preserves its members and linked Helm release, which block deletion', async ({ page }) => {
  await openGroups(page)
  await manage(page, '编辑信息')
  const edit = page.getByRole('dialog', { name: '编辑资源组 · shop-web' })
  await edit.getByLabel('显示名').fill('商城前台')
  await edit.getByLabel('描述').fill('用于发布前核对')
  await edit.getByRole('button', { name: /保\s*存/ }).click()
  await expect(edit).toBeHidden()
  await expect(page.locator('[data-test="group-shop-web"]')).toContainText('商城前台')
  await manage(page, '编辑信息')
  await expect(edit.getByLabel('显示名')).toHaveValue('商城前台')
  await expect(edit.getByLabel('描述')).toHaveValue('用于发布前核对')
  await edit.getByRole('button', { name: /取\s*消/ }).click()
  await manage(page, '删除资源组')
  const dialog = page.getByRole('dialog', { name: '删除资源组 · shop-web' })
  await expect(dialog).toContainText('仅可删除无关联的空组')
  await expect(dialog).toContainText('项组内资源')
  await expect(dialog).toContainText('条会话记录')
  await expect(dialog).toContainText('条组授权')
  await expect(dialog).toContainText('个 Helm 关联')
  await expect(dialog.getByRole('button', { name: '确认删除' })).toBeDisabled()
})

test('operation limits can be found by the displayed name and the API operation', async ({ page }) => {
  await openGroups(page)
  await page.locator('[data-test="open-group-rules"]').click()
  await page.locator('[data-test="group-rule-operations"]').click()
  await page.locator('[data-test="edit-group-operation-limits"]').click()
  const dialog = page.getByRole('dialog', { name: /编辑操作上限/ })
  await dialog.locator('[data-test="add-operation-limit"]').click()
  const input = dialog.locator('[data-test="operation-limit-operation-0"] input')
  const option = page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').filter({ hasText: /^重启$/ })
  for (const query of ['restart', '重启']) {
    await input.fill(query)
    await expect(option).toBeVisible()
  }
  await option.click()
  await dialog.getByRole('button', { name: /保\s*存/ }).click()
  await page.getByRole('button', { name: '确认更新' }).click()
  await expect(dialog).toBeHidden()
  await page.locator('[data-test="back-to-resources"]').click()
  await expect(page.locator('[data-test="group-rule-summary"]')).toContainText('禁止重启')
})

test('group write permissions are independent from membership rights', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('kubecube-mock-deny-group-patch', '1')
    localStorage.setItem('kubecube-mock-deny-group-delete', '1')
  })
  await openGroups(page)
  await page.getByRole('button', { name: '更多资源组操作' }).click()
  await expect(page.getByRole('menuitem', { name: '编辑信息' })).toBeDisabled()
  await expect(page.getByRole('menuitem', { name: '删除资源组' })).toBeDisabled()
})

test('a partial member list never implies the group is empty or a release only affects visible resources', async ({ page }) => {
  await openGroups(page)
  const list = page.locator('[data-test="member-list"]')
  await expect(list).toContainText('自动纳入 8')
  await list.getByRole('button', { name: '移出', exact: true }).click()
  const release = page.getByRole('dialog', { name: /移出资源/ })
  await expect(release).toContainText('随该资源自动纳入的下级也将移出')
  await expect(release).toContainText('当前可见的下级资源（8 项）')
  await expect(release).toContainText('Deployment/shop-web')
  await release.getByRole('button', { name: /取\s*消/ }).click()
  // The controller still reports its full inventory. The member list can
  // only walk kinds that the current account is allowed to list.
  await page.evaluate(async () => {
    const path = '/src/api/mock/fixtures.ts'
    const { resourceGroups } = (await import(/* @vite-ignore */ path)) as { resourceGroups: ResourceGroup[] }
    resourceGroups.find((item) => item.metadata.name === 'shop-web')!.members = []
  })
  await page.getByRole('button', { name: '刷新资源组' }).click()
  await expect(list).toContainText('仅显示当前账号可见的资源')
  await expect(list).not.toContainText('当前组还没有资源')
})

test('ended sessions still depend on their original group for same-name rebuilds', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('kubecube-mock-stale-sessions', '1'))
  await openGroups(page)
  await manage(page, '删除资源组')
  const dialog = page.getByRole('dialog', { name: '删除资源组 · shop-web' })
  await expect(dialog).toContainText('删除后无法按原名重建')
  await expect(dialog.getByRole('button', { name: '确认删除' })).toBeDisabled()
})

test('only confirmed retirement of scoped grants clears a group deletion check', async ({ page }) => {
  await openGroups(page)
  const name = 'grant-history'
  const dialog = await newEmptyGroup(page, name)
  await dialog.getByRole('button', { name: /取\s*消/ }).click()
  await expect(dialog).toBeHidden()
  await page.evaluate(async (groupName) => {
    const modulePath = '/src/api/mock/fixtures.ts'
    const { resourceGroups, agentPermissions } = (await import(/* @vite-ignore */ modulePath)) as {
      resourceGroups: ResourceGroup[]
      agentPermissions: AgentPermission[]
    }
    const group = resourceGroups.find((row) => row.metadata.name === groupName)!
    const ref = { name: groupName, namespace: group.metadata.namespace!, cluster: group.spec.cluster, uid: group.metadata.uid! }
    for (const [source, phase] of [
      ['Manual', 'Revoked'],
      ['Request', 'Expired'],
    ] as const) {
      const status = { phase, observedGeneration: 1 }
      agentPermissions.push({
        metadata: { name: 'retired-' + source.toLowerCase(), namespace: ref.namespace, generation: 2 },
        spec: { cluster: ref.cluster, groupRef: ref, source, effect: 'Allow', ttl: '1h' },
        status,
      })
    }
  }, name)
  await manage(page, '删除资源组')
  await expect(dialog).toContainText('1 条组授权')
  await expect(dialog.getByRole('button', { name: '确认删除' })).toBeDisabled()
  await page.evaluate(async () => {
    const modulePath = '/src/api/mock/fixtures.ts'
    const { agentPermissions } = (await import(/* @vite-ignore */ modulePath)) as { agentPermissions: AgentPermission[] }
    const expired = agentPermissions.find((grant) => grant.metadata.name === 'retired-request')!
    Object.assign(expired.status!, { observedGeneration: 2 })
  })
  await dialog.getByRole('button', { name: '重新检查' }).click()
  const field = dialog.getByLabel('输入资源组名称以确认')
  await expect(field).toBeVisible()
  await field.fill(name)
  await dialog.getByRole('button', { name: '确认删除' }).click()
  await expect(dialog).toBeHidden()
  await expect(page.locator(`[data-test="group-${name}"]`)).toHaveCount(0)
})

for (const workspace of [scope, 'cluster=vendor-suzhou&namespace=vendor-prod']) {
  test(`deletion requires an exact name and checks supported dependencies in ${workspace}`, async ({ page }) => {
    await openGroups(page, workspace)
    const name = 'empty-group'
    const dialog = await newEmptyGroup(page, name)
    const confirm = dialog.getByRole('button', { name: '确认删除' })
    await dialog.getByLabel('输入资源组名称以确认').fill('empty')
    await expect(confirm).toBeDisabled()
    await dialog.getByLabel('输入资源组名称以确认').fill(name)
    await confirm.click()
    await expect(dialog).toBeHidden()
    await expect(page.locator(`[data-test="group-${name}"]`)).toHaveCount(0)
    if (workspace === scope) {
      // Opening the safety check again verifies the fresh UID against both
      // the group detail and its newly created member inventory.
      await expect(await newEmptyGroup(page, name)).toBeVisible()
    }
  })
}

test('deletion rechecks the group while the confirmation is open', async ({ page }) => {
  await openGroups(page)
  const name = 'changing-group'
  const dialog = await newEmptyGroup(page, name)
  await dialog.getByLabel('输入资源组名称以确认').fill(name)
  await page.evaluate(async (groupName) => {
    const modulePath = '/src/api/mock/fixtures.ts'
    const { resourceGroups } = (await import(/* @vite-ignore */ modulePath)) as { resourceGroups: ResourceGroup[] }
    const group = resourceGroups.find((row) => row.metadata.name === groupName)!
    group.members = [{ kind: 'Deployment', apiVersion: 'apps/v1', name: 'new-member' }]
  }, name)
  await dialog.getByRole('button', { name: '确认删除' }).click()
  await expect(dialog).toContainText('资源组或关联关系已变化')
  await dialog.getByRole('button', { name: '重新检查' }).click()
  await expect(dialog).toContainText('项组内资源')
  await expect(dialog.getByRole('button', { name: '确认删除' })).toBeDisabled()
  await expect(page.locator(`[data-test="group-${name}"]`)).toBeVisible()
})
