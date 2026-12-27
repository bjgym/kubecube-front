import { randomUUID } from 'node:crypto'
import { expect, test as base, type APIRequestContext, type Page } from '@playwright/test'
import type { AgentMemberList, ResourceGroup } from '../src/types/agent'
import { controlCluster, namespaceApi, password, proxyBase, scope, userName, workspace } from './env'

type Cleanup = () => Promise<void>

// Playwright grants teardown its own time budget, even if a UI action times out.
const test = base.extend<{ onCleanup: (cleanup: Cleanup) => void }>({
  onCleanup: async ({ page }, use) => {
    const tasks: Cleanup[] = []
    await use((cleanup) => tasks.push(cleanup))
    const errors: unknown[] = []
    for (const task of tasks.reverse()) {
      try {
        await task()
      } catch (error) {
        errors.push(error)
      }
    }
    if (errors.length) throw new AggregateError(errors, 'Live resource group cleanup failed on ' + new URL(page.url()).pathname)
  },
})

test.skip(!password, 'Set KUBECUBE_LIVE_PASSWORD for Live tests')
test.use({ trace: 'off' })

const cube = '/api/v1/cube'
const groups = cube + '/resourcegroups'
const cluster = '?cluster=' + controlCluster
const maps = namespaceApi(controlCluster, workspace) + '/configmaps'
const label = 'kubecube.io/resource-group'
// Opt in with a disposable release owning one marked ConfigMap. The installer owns its teardown.
const release = process.env.KUBECUBE_LIVE_GROUP_HELM_RELEASE

async function read<T>(api: APIRequestContext, path: string): Promise<T> {
  const result = await api.get(path)
  expect(result.status(), path).toBe(200)
  return result.json()
}

async function gone(api: APIRequestContext, path: string) {
  await expect.poll(async () => (await api.get(path)).status(), { message: path }).toBe(404)
}

async function removeFixture(api: APIRequestContext, path: string, uid: string) {
  expect(uid).toBeTruthy()
  const result = await api.delete(path, { data: { apiVersion: 'v1', kind: 'DeleteOptions', preconditions: { uid } } })
  expect([200, 202, 404], path).toContain(result.status())
  await gone(api, path)
}

async function permissions(api: APIRequestContext, user: string, allowed: boolean) {
  for (const [verb, subresource] of [['list'], ['get'], ['create'], ['patch'], ['delete'], ['create', 'members'], ['delete', 'members']]) {
    const access = await api.post(cube + '/authorization/access', {
      data: {
        cluster: controlCluster,
        user,
        verb,
        namespace: workspace,
        apiGroup: 'app.kubecube.io',
        apiVersion: 'v1',
        resource: 'resourcegroups',
        subresource,
        resourceRequest: true,
      },
    })
    expect(access.status()).toBe(200)
    expect(await access.json(), verb + ' resourcegroups' + (subresource ? '/' + subresource : '')).toBe(allowed)
  }
}

// Run only when the installation accepts temporary local accounts. Never bind a role.
async function checkUnprivileged(
  admin: APIRequestContext,
  guest: APIRequestContext,
  name: string,
  group: string,
  onCleanup: (cleanup: Cleanup) => void,
) {
  const user = name + '-u'
  const userPath = proxyBase() + '/apis/user.kubecube.io/v1/users/' + user
  const secret = 'Aa1@' + randomUUID().slice(0, 12)
  const created = await admin.post(cube + '/user', {
    data: { metadata: { name: user }, spec: { displayName: name, password: secret, state: 'normal', loginType: 'normal' } },
  })
  expect(created.ok(), 'create temporary user ' + user + ' HTTP ' + created.status()).toBe(true)
  const { metadata } = await read<{ metadata: { uid: string } }>(admin, userPath)
  onCleanup(() => removeFixture(admin, userPath, metadata.uid))
  const login = await guest.post(cube + '/login', { data: { loginType: 'normal', name: user, password: secret } })
  expect(login.status(), 'temporary account login').toBe(200)
  expect((await login.json()).metadata.name).toBe(user)
  await permissions(guest, user, false)
  for (const path of [group, group + '/members', group + '/members/candidates']) {
    expect((await guest.get(path + cluster)).status(), path).toBe(403)
  }
  if (release) {
    const preview = await guest.post(group + '/helm-bindings' + cluster, { data: { name: release } })
    expect(preview.status()).toBe(403)
  }
}

async function manage(page: Page, action: string) {
  await page.getByRole('button', { name: '更多资源组操作' }).click()
  await page.getByRole('menuitem', { name: action }).click()
}

type Fixture = { metadata: { uid: string; labels?: Record<string, string> }; data: { marker: string } }

test('live group lifecycle, inherited members, permission rules and deletion guards', async ({ page, request, onCleanup }) => {
  test.setTimeout(360_000)
  page.setDefaultTimeout(30_000)
  const name = release || 'rg-live-' + randomUUID().slice(0, 12)
  expect(name).toMatch(/^rg-live-[a-f0-9]{8}-[a-f0-9]{3}$/)
  const group = groups + '/' + workspace + '/' + name
  const api = page.request
  const current = () => read<ResourceGroup>(api, group + cluster)
  const members = () => read<AgentMemberList>(api, group + '/members' + cluster)
  const parent = name + '-root'
  const child = name + '-child'
  const fixtures = new Map<string, string>()
  let uid: string | undefined
  const createMap = async (key: string, owner?: string) => {
    const ownerReferences = owner ? [{ apiVersion: 'v1', kind: 'ConfigMap', name: owner, uid: fixtures.get(owner) }] : undefined
    const result = await api.post(maps, {
      data: {
        apiVersion: 'v1',
        kind: 'ConfigMap',
        metadata: { name: key, namespace: workspace, ownerReferences },
        data: { marker: name },
      },
    })
    expect(result.ok(), 'create ConfigMap ' + key + ' HTTP ' + result.status()).toBe(true)
    const objectUID = (await result.json()).metadata.uid
    fixtures.set(key, objectUID)
    onCleanup(() => removeFixture(api, maps + '/' + key, objectUID))
  }

  await page.goto('/login?next=' + encodeURIComponent('/control/agent/resource-groups?' + scope))
  await page.getByPlaceholder('请输入账号').fill(userName)
  await page.getByPlaceholder('请输入密码').fill(password)
  await page.getByRole('button', { name: /登\s*录/ }).click()
  const createButton = page.locator('[data-test="create-resource-group"]')
  await expect(createButton).toBeEnabled()
  await permissions(api, userName, true)
  const list = page.locator('[data-test="member-list"]')
  const deletion = page.getByRole('dialog', { name: '删除资源组 · ' + name })
  const confirm = deletion.getByRole('button', { name: '确认删除' })
  const row = (key: string) => list.locator('tr[data-row-key="ConfigMap/' + key + '"]')
  const releaseRow = list.locator('tr[data-row-key="helm/' + controlCluster + '/' + workspace + '/' + name + '"]')

  await test.step('Create ' + name + ' in the selected workspace', async () => {
    if (release) {
      const map = await read<Fixture>(api, maps + '/' + parent)
      expect(map.data).toEqual({ marker: name })
      expect(map.metadata.labels?.[label]).toBeUndefined()
      expect(map.metadata.labels?.['app.kubernetes.io/managed-by']).toBe('Helm')
      fixtures.set(parent, map.metadata.uid)
    } else {
      await createMap(parent)
    }
    await createMap(child, parent)
    await createButton.click()
    const form = page.getByRole('dialog', { name: '新建资源组' })
    await expect(form).toContainText(controlCluster + ' / ' + workspace)
    await form.getByPlaceholder('如 shop-web').fill(name)
    await form.getByPlaceholder('如 在线商城').fill('临时资源组')
    const post = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === groups)
    await form.getByRole('button', { name: '创建并选择资源' }).click()
    const response = await post
    expect(response.ok(), 'group creation HTTP ' + response.status()).toBe(true)
    uid = (await response.json()).metadata.uid
    onCleanup(async () => {
      if (uid && (await api.get(group + cluster)).status() !== 404) {
        const record = await current()
        expect(record.metadata.uid).toBe(uid)
        if (record.spec.helmBindings?.length) {
          expect(record.spec.helmBindings).toMatchObject([{ name: release, cluster: controlCluster, namespace: workspace }])
          const detached = await api.patch(group + cluster, {
            data: { metadata: { uid, resourceVersion: record.metadata.resourceVersion }, spec: { helmBindings: [] } },
          })
          expect(detached.ok()).toBe(true)
        }
        const map = await read<Fixture>(api, maps + '/' + parent)
        if (map.metadata.uid === fixtures.get(parent) && map.metadata.labels?.[label] === uid) {
          const result = await api.delete(group + '/members/ConfigMap/' + parent + cluster + '&apiVersion=v1')
          expect(result.ok()).toBe(true)
        }
        expect((await members()).counts).toEqual({ declared: 0, derived: 0 })
        expect((await current()).metadata.uid).toBe(uid)
        expect((await api.delete(group + cluster)).ok()).toBe(true)
        await gone(api, group + cluster)
      }
    })
    expect(uid).toBeTruthy()
    expect(await current()).toMatchObject({
      metadata: { name, namespace: workspace, uid },
      spec: { cluster: controlCluster, displayName: '临时资源组' },
    })
    await expect(page).toHaveURL((url) => url.pathname.endsWith('/' + workspace + '/' + name))
  })

  await test.step('Add the owner and inspect the inherited member', async () => {
    const add = page.getByRole('dialog', { name: '添加资源' })
    await expect(add.locator('[data-test="member-candidate-hint"]')).toContainText('可搜索或选择')
    await add.locator('[data-test="declare-member-name"]').fill(parent)
    await page
      .locator('.ant-select-dropdown:visible .ant-select-item-option-content')
      .filter({ hasText: 'ConfigMap / ' + parent })
      .click()
    await expect(add.locator('[data-test="declare-member-kind"]')).toContainText('ConfigMap')
    await add.getByRole('button', { name: '添加到本组' }).click()
    await expect(add).toBeHidden()
    await expect(list).toContainText('直接加入 1 · 自动纳入 1')
    await row(parent)
      .getByRole('button', { name: /展开.*自动纳入成员/ })
      .click()
    await expect(row(child)).toContainText('自动纳入')
    await expect(row(child).getByRole('button', { name: '移出' })).toHaveCount(0)
    expect(await members()).toMatchObject({
      groupUID: uid,
      counts: { declared: 1, derived: 1 },
      declared: [{ kind: 'ConfigMap', name: parent }],
      derived: [{ name: child, derivedFrom: 'ConfigMap/' + parent }],
    })
    expect((await read<Fixture>(api, maps + '/' + parent)).metadata.labels?.[label]).toBe(uid)
    expect((await read<Fixture>(api, maps + '/' + child)).metadata.labels?.[label]).toBeUndefined()
  })

  if (process.env.KUBECUBE_LIVE_GROUP_USER === '1') {
    await test.step('Verify an unassigned account cannot access the group', () => checkUnprivileged(api, request, name, group, onCleanup))
  }

  if (release) {
    await test.step('Preview and associate the existing release without double counting its ConfigMap', async () => {
      await list.getByRole('button', { name: '选择添加类型' }).click()
      await page.getByRole('menuitem', { name: 'Helm Release' }).click()
      const dialog = page.getByRole('dialog', { name: /关联已有的 Helm Release/ })
      await dialog.locator('[data-test="helm-binding-name"]').fill(release)
      await dialog.locator('[data-test="helm-binding-preview"]').click()
      await expect(dialog.locator('.ant-table-tbody')).toContainText(parent)
      expect((await current()).spec.helmBindings ?? []).toHaveLength(0)
      await dialog.getByRole('button', { name: '确认关联' }).click()
      await expect(dialog).toBeHidden()
      await expect(releaseRow).toContainText('Helm Release')
      await expect(list).toContainText('直接加入 1 · 自动纳入 1 · Helm Release 1')
      await releaseRow.getByRole('button', { name: /展开.*关联资源/ }).click()
      await expect(list).toContainText('已直接加入')
      const search = list.locator('[data-test="member-search"]')
      await search.fill(parent)
      await expect(list.getByText(parent, { exact: true })).toHaveCount(1)
      await search.clear()
      expect((await members()).counts).toEqual({ declared: 1, derived: 1 })
      expect((await current()).spec.helmBindings).toMatchObject([{ name: release, resources: [{ kind: 'ConfigMap', name: parent }] }])
    })
  }

  await test.step('Reject deletion with members and edit the group in place', async () => {
    await manage(page, '删除资源组')
    await expect(deletion).toContainText('2 项组内资源')
    if (release) await expect(deletion).toContainText('1 个 Helm 关联')
    await expect(confirm).toBeDisabled()
    await deletion.getByRole('button', { name: /取\s*消/ }).click()
    await expect(deletion).toBeHidden()
    await manage(page, '编辑信息')
    const edit = page.getByRole('dialog', { name: '编辑资源组 · ' + name })
    await edit.getByLabel('显示名').fill('资源组回归')
    await edit.getByLabel('描述').fill(name)
    await edit.getByRole('button', { name: /保\s*存/ }).click()
    await expect(edit).toBeHidden()
    expect(await current()).toMatchObject({ metadata: { uid }, spec: { displayName: '资源组回归', description: name } })
    await page.reload()
    await expect(page.locator('[data-test="group-' + name + '"]')).toContainText('资源组回归')
    await expect(row(parent)).toBeVisible()
  })

  await test.step('Narrow reads, deny restart and verify both rules after refresh', async () => {
    await page.locator('[data-test="open-group-rules"]').click()
    await page.locator('[data-test="edit-group-read-policy"]').click()
    const reads = page.getByRole('dialog', { name: /编辑默认读取/ })
    await expect(reads.locator('[data-test="group-read-allow-members"]')).toBeChecked()
    await expect(reads.locator('[data-test="group-read-content-basic"]')).toBeChecked()
    await expect(reads.locator('[data-test="group-read-content-yaml"]')).not.toBeChecked()
    for (const item of ['events', 'logs']) {
      const check = reads.locator('[data-test="group-read-content-' + item + '"]')
      await expect(check).toBeChecked()
      await check.uncheck()
    }
    await reads.getByRole('button', { name: /保\s*存/ }).click()
    await expect(reads).toBeHidden()
    await page.locator('[data-test="group-rule-operations"]').click()
    await page.locator('[data-test="edit-group-operation-limits"]').click()
    const limits = page.getByRole('dialog', { name: /编辑操作上限/ })
    await limits.locator('[data-test="add-operation-limit"]').click()
    const input = limits.locator('[data-test="operation-limit-operation-0"] input')
    await input.fill('重启')
    await page
      .locator('.ant-select-dropdown:visible .ant-select-item-option-content')
      .filter({ hasText: /^重启$/ })
      .click()
    await limits.getByRole('button', { name: /保\s*存/ }).click()
    await page.getByRole('button', { name: '确认更新' }).click()
    await expect(limits).toBeHidden()
    await page.reload()
    expect((await current()).spec).toMatchObject({
      readPolicy: { allowMembers: true, contents: ['basic'] },
      operationLimits: [{ operation: 'restart', action: 'Deny' }],
    })
    const summary = page.locator('[data-test="group-rule-summary"]')
    await expect(summary).toContainText('基本信息')
    await expect(summary).toContainText('禁止重启')
    await expect(row(parent)).toBeVisible()
  })

  await test.step('Release the owner without deleting either object', async () => {
    await row(parent).getByRole('button', { name: '移出', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: /移出资源/ })
    await expect(dialog).toContainText('ConfigMap/' + child)
    await dialog.getByRole('button', { name: '确认移出' }).click()
    await expect(dialog).toBeHidden()
    await expect(row(parent)).toHaveCount(0)
    expect((await members()).counts).toEqual({ declared: 0, derived: 0 })
    for (const [key, objectUID] of fixtures) {
      const map = await read<Fixture>(api, maps + '/' + key)
      expect(map.metadata.uid).toBe(objectUID)
      expect(map.metadata.labels?.[label]).toBeUndefined()
      expect(map.data).toEqual({ marker: name })
    }
  })

  await test.step('Delete only a reconciled empty group with the exact name', async () => {
    // The controller can report a lost label for one cycle before settling on NoMembers.
    await expect
      .poll(
        async () => {
          const { metadata, status } = await current()
          return (
            status?.observedGeneration === metadata.generation &&
            status?.phase === 'Pending' &&
            status.conditions?.some((c) => c.type === 'Ready' && c.status === 'False' && c.reason === 'NoMembers')
          )
        },
        { timeout: 90_000, intervals: [1000, 3000, 5000] },
      )
      .toBe(true)
    if (release) {
      await test.step('A release alone prevents deletion. Unlinking it preserves the installation.', async () => {
        await page.reload()
        await expect(releaseRow).toBeVisible()
        await expect(list).toContainText('直接加入 0 · 自动纳入 0 · Helm Release 1')
        await expect(page.locator('[data-test="group-status"]')).not.toContainText('空组')
        await manage(page, '删除资源组')
        await expect(deletion).toContainText('1 个 Helm 关联')
        await expect(confirm).toBeDisabled()
        await deletion.getByRole('button', { name: /取\s*消/ }).click()
        await expect(deletion).toBeHidden()
        const binding = (await current()).spec.helmBindings?.[0]
        expect(binding?.uid).toBeTruthy()
        await releaseRow.getByRole('button', { name: '解除关联' }).click()
        await page.getByRole('button', { name: '确认解除' }).click()
        await expect(releaseRow).toHaveCount(0)
        await expect(page.locator('[data-test="group-status"]')).toContainText('空组')
        expect((await current()).spec.helmBindings ?? []).toHaveLength(0)
        const preview = await api.post(group + '/helm-bindings' + cluster, { data: { name: release } })
        expect(preview.status()).toBe(200)
        expect((await preview.json()).binding).toMatchObject({ uid: binding?.uid, revision: binding?.revision })
        expect((await read<Fixture>(api, maps + '/' + parent)).metadata.uid).toBe(fixtures.get(parent))
      })
    }
    await manage(page, '删除资源组')
    const input = deletion.getByLabel('输入资源组名称以确认')
    await input.fill(name.slice(1))
    await expect(confirm).toBeDisabled()
    await input.fill(name)
    await confirm.click()
    await expect(deletion).toBeHidden()
    await gone(api, group + cluster)
    await expect(page.locator('[data-test="group-' + name + '"]')).toHaveCount(0)
  })
})
