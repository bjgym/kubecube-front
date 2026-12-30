import { expect, test, type Page } from '@playwright/test'

const shanghai = 'production-shanghai'
const hangzhou = 'staging-hangzhou'
const project = 'online-business'
const rule = 'shop-service-alerts'
const config = 'shop-notifications'
const rules = '/control/PrometheusRule/list'
const configs = '/control/AlertmanagerConfig/list'

function scope(cluster: string) {
  return `tenant=digital-retail&project=${project}&cluster=${cluster}&namespace=${cluster === shanghai ? 'online-shop' : 'shop-staging'}`
}

function collection(cluster: string, name: string) {
  const group = name === rule ? 'v1' : 'v1alpha1'
  const plural = name === rule ? 'prometheusrules' : 'alertmanagerconfigs'
  return `/api/v1/cube/proxy/clusters/${cluster}/apis/monitoring.coreos.com/${group}/namespaces/${project}/${plural}`
}

interface AlertRequest {
  method: string
  path: string
  body?: { metadata?: { name: string }; spec?: unknown }
}

// KubeCube's development mock adapter runs before network interception. Give
// it two independent stores with identically named objects and distinct specs.
async function openConsole(page: Page, path: string, cluster: string) {
  const calls: AlertRequest[] = []
  const objects = new Map<string, unknown>()
  for (const target of [shanghai, hangzhou]) {
    objects.set(`${collection(target, rule)}/${rule}`, {
      metadata: { name: rule, namespace: project },
      spec: {
        groups: [
          {
            name: target,
            rules: [{ alert: 'HighErrorRate', expr: 'up == 0', labels: { severity: target === shanghai ? 'critical' : 'warning' } }],
          },
        ],
      },
    })
    objects.set(`${collection(target, config)}/${config}`, {
      metadata: { name: config, namespace: project },
      spec: {
        route: { receiver: target },
        receivers: [{ name: target, webhookConfigs: [{ url: `https://example.invalid/${target}` }] }, { name: 'backup' }],
      },
    })
  }
  let hold: { path: string; wait: Promise<void> } | undefined
  await page.route('**/api/v1/cube/**', (route) => route.abort())
  await page.exposeFunction('mockAlert', async (request: AlertRequest) => {
    calls.push(request)
    const { method, path, body } = request
    if (hold?.path === path) await hold.wait
    if (method === 'DELETE') return objects.delete(path)
    if (method === 'POST') objects.set(`${path}/${body?.metadata?.name}`, body)
    if (method === 'PATCH') objects.set(path, { metadata: { name: path.split('/').pop(), namespace: project }, spec: body?.spec })
    if (method === 'POST') return body
    if (objects.has(path)) return objects.get(path)
    const items = [...objects].filter(([url]) => url.startsWith(path + '/')).map(([, item]) => item)
    return { items, total: items.length }
  })
  await page.goto(`/login?next=${encodeURIComponent(path + '?' + scope(cluster))}`)
  await page.evaluate(async () => {
    const revision = performance
      .getEntriesByType('resource')
      .map((entry) => entry.name)
      .filter((name) => new URL(name).pathname === '/src/api/http.ts')
      .at(-1)
    const { http } = await import(revision || '/src/api/http.ts')
    const original = http.defaults.adapter
    if (typeof original !== 'function') throw new Error('Requires the in-browser mock adapter')
    const browser = window as unknown as { mockAlert: (call: AlertRequest) => Promise<unknown> }
    http.defaults.adapter = async (request: { method: string; url: string; data?: string }) => {
      if (request.url.endsWith('/authorization/tenants')) {
        await browser.mockAlert({ method: 'GET', path: request.url })
        return original(request)
      }
      if (!/\/(prometheusrules|alertmanagerconfigs)(\/|$)/.test(request.url)) return original(request)
      const data = await browser.mockAlert({
        method: request.method.toUpperCase(),
        path: request.url,
        body: request.data ? JSON.parse(request.data) : undefined,
      })
      return { config: request, status: 200, headers: {}, data }
    }
  })
  await page.getByPlaceholder('请输入账号').fill('admin')
  await page.getByPlaceholder('请输入密码').fill('Admin@12345')
  await page.getByRole('button', { name: /登\s*录/ }).click()
  await expect(page).not.toHaveURL(/\/login/)
  return {
    calls,
    writes: () => calls.filter((req) => req.method !== 'GET'),
    pause(url: string) {
      let release!: () => void
      hold = {
        path: url,
        wait: new Promise<void>((resolve) => {
          release = resolve
        }),
      }
      return () => {
        hold = undefined
        release()
      }
    },
  }
}

function row(page: Page, name: string) {
  return page.locator('.ant-table-row').filter({ hasText: name })
}

async function switchCluster(page: Page, cluster: string) {
  await page.locator('.scope-select').filter({ hasText: '集群' }).getByRole('combobox').click()
  await page
    .locator('.ant-select-dropdown:visible .ant-select-item-option-content')
    .filter({ hasText: cluster === shanghai ? '上海' : '杭州' })
    .click()
  await expect(page).toHaveURL(new RegExp(scope(cluster)))
}

async function expectTarget(page: Page, cluster: string) {
  await expect(page).toHaveURL(new RegExp(scope(cluster)))
  await expect(page.locator('main header').filter({ has: page.locator('h1') })).toContainText(`集群 ${cluster} · 项目 ${project}`)
}

async function confirmDelete(page: Page, cluster: string, name: string) {
  await row(page, name)
    .getByRole('button', { name: /删\s*除/ })
    .click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText(`集群 ${cluster} · 项目 ${project}`)
  await expect(dialog).toContainText(name)
  await dialog.getByRole('button', { name: '确认删除' }).click()
  await expect(row(page, name)).toHaveCount(0)
}

for (const name of [rule, config]) {
  const isRule = name === rule
  const from = isRule ? shanghai : hangzhou
  const to = isRule ? hangzhou : shanghai
  const oldPath = collection(from, name)
  const path = collection(to, name)
  const title = isRule ? '告警规则' : '告警策略组'

  test(`${name} keeps the name, summary and actions together in compact layouts`, async ({ page }) => {
    const api = await openConsole(page, isRule ? rules : configs, from)
    const item = row(page, name)
    const actions = item.getByRole('button', { name: `${name} 更多操作` })
    for (const width of [768, 390, 320]) {
      await page.setViewportSize({ width, height: 800 })
      await expect(actions).toBeInViewport({ ratio: 1 })
      await expect(item.getByText(name, { exact: true })).toBeInViewport({ ratio: 1 })
      await expect(item).toContainText(isRule ? '严重' : from)
      await expect(item).toContainText(isRule ? '1 条规则' : '默认接收人')
    }
    if (!isRule) {
      await item.getByText(/查看全部接收人/).click()
      await expect(item.getByText('backup')).toBeVisible()
    }
    await actions.click()
    await expect(page.getByRole('menuitem', { name: '编辑' })).toBeInViewport()
    await page.getByRole('menuitem', { name: '删除' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText(`删除${title}`)
    await expect(dialog.locator('strong')).toHaveText(name)
    await expect(dialog).toContainText(`命名空间 ${project}`)
    await dialog.getByRole('button', { name: /取\s*消/ }).click()
    await expect(dialog).toHaveCount(0)
    expect(api.writes()).toHaveLength(0)
  })

  test(`${name} switches clusters from the sidebar and ignores a late list response`, async ({ page }) => {
    const api = await openConsole(page, '/control/deployments/list', from)
    const sidebar = page.locator('.shell-sidebar')
    await sidebar.getByRole('button', { name: '告警管理', exact: true }).click()
    await sidebar.getByRole('button', { name: title, exact: true }).click()
    await expect(row(page, name)).toContainText(isRule ? '严重' : from)
    await expectTarget(page, from)
    const refresh = page.locator('main').getByRole('button', { name: /刷\s*新/, exact: true })
    const release = api.pause(oldPath)
    await refresh.click()
    await expect.poll(() => api.calls.filter((req) => req.path === oldPath).length).toBe(2)
    await switchCluster(page, to)
    await expectTarget(page, to)
    await expect(row(page, name)).toContainText(to)
    release()
    await refresh.click()
    await expect.poll(() => api.calls.filter((req) => req.path === path).length).toBe(2)
    await expect(row(page, name)).toContainText(isRule ? '警告' : to)
    await expect(row(page, name)).not.toContainText(isRule ? '严重' : from)
    await confirmDelete(page, to, name)
    expect(api.writes()).toEqual([expect.objectContaining({ method: 'DELETE', path: path + '/' + name })])
  })

  test(`${name} deep link closes its delete confirmation on browser history changes`, async ({ page }) => {
    const api = await openConsole(page, isRule ? rules : configs, from)
    await expectTarget(page, from)
    await expect(row(page, name)).toContainText(from)
    const release = api.pause(path)
    await switchCluster(page, to)
    await expectTarget(page, to)
    await expect(row(page, name)).toHaveCount(0)
    await expect(page.getByRole('button', { name: isRule ? '创建告警规则' : '新增告警策略组' })).toBeDisabled()
    release()
    await row(page, name)
      .getByRole('button', { name: /删\s*除/ })
      .click()
    await expect(page.getByRole('dialog')).toContainText(to)
    await page.goBack()
    await expectTarget(page, from)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(api.writes()).toHaveLength(0)
    await confirmDelete(page, from, name)
    expect(api.writes()).toEqual([expect.objectContaining({ method: 'DELETE', path: oldPath + '/' + name })])
  })
}

test('a scope refresh keeps the current rule draft but blocks saving while resolving the target', async ({ page }) => {
  const api = await openConsole(page, '/control/PrometheusRule/create', shanghai)
  const name = page.getByPlaceholder('例如 platform-availability')
  const threshold = page.getByPlaceholder('阈值')
  const save = page.getByRole('button', { name: /保\s*存/ })
  await name.fill('my-draft')
  await threshold.fill('87')
  const release = api.pause('/api/v1/cube/authorization/tenants')
  await page.getByRole('button', { name: '刷新当前空间' }).click()
  try {
    await expect(save).toBeDisabled()
  } finally {
    release()
  }
  await expect(save).toBeEnabled()
  await expect(name).toHaveValue('my-draft')
  await expect(threshold).toHaveValue('87')
  expect(api.writes()).toHaveLength(0)
})

test('normal mode keeps the condition fields and actions visible at narrow widths', async ({ page }) => {
  await openConsole(page, '/control/PrometheusRule/create', shanghai)
  await page.getByPlaceholder('指标 record').fill('container_cpu_usage_seconds_total'.repeat(3))
  await page.getByRole('button', { name: '添加条件' }).click()
  const threshold = page.getByPlaceholder('阈值').last()
  const remove = page.getByRole('button', { name: '移除条件 2' })
  for (const width of [320, 390, 768]) {
    await page.setViewportSize({ width, height: 800 })
    await page.getByPlaceholder('指标 record').last().fill('cpu_usage')
    await threshold.fill('42')
    await expect(threshold).toHaveValue('42')
    // Focusing the last input can leave a fractional pixel below the scrollport.
    await threshold.evaluate((input) => input.scrollIntoView({ block: 'center', inline: 'nearest' }))
    await expect(threshold).toBeInViewport({ ratio: 1 })
    await expect(remove).toBeInViewport({ ratio: 1 })
  }
  await remove.click()
  await expect(page.getByPlaceholder('阈值')).toHaveCount(1)
})

test('an editor discards the previous cluster draft and waits for the current detail before saving', async ({ page }) => {
  const api = await openConsole(page, `/control/PrometheusRule/${rule}/edit`, shanghai)
  const group = page.getByPlaceholder('规则组名称')
  const save = page.getByRole('button', { name: /保\s*存/ })
  await expect(group).toHaveValue(shanghai)
  await group.fill('previous-draft')
  const item = collection(hangzhou, rule) + '/' + rule
  const release = api.pause(item)
  await switchCluster(page, hangzhou)
  await expect.poll(() => api.calls.some((req) => req.path === item)).toBeTruthy()
  await expect(group).toHaveCount(0)
  await expect(save).toHaveCount(0)
  release()
  await expectTarget(page, hangzhou)
  await expect(group).toHaveValue(hangzhou)
  await group.fill('updated-group')
  await save.click()
  await expect(page).toHaveURL(new RegExp(rules + '\\?' + scope(hangzhou)))
  expect(api.writes()).toMatchObject([{ method: 'PATCH', path: item, body: { spec: { groups: [{ name: 'updated-group' }] } } }])
  await row(page, rule)
    .getByRole('button', { name: /编\s*辑/ })
    .click()
  await expect(group).toHaveValue('updated-group')
})

test('a new rule never carries a draft from a different cluster', async ({ page }) => {
  const api = await openConsole(page, rules, shanghai)
  await page.getByRole('button', { name: '创建告警规则' }).click()
  const name = page.getByPlaceholder('例如 platform-availability')
  await name.fill('old-rule')
  await switchCluster(page, hangzhou)
  await expectTarget(page, hangzhou)
  await expect(name).toHaveValue('')
  await name.fill('new-rule')
  await page.getByLabel('告警名称', { exact: true }).fill('HighErrorRate')
  await page.getByPlaceholder('指标 record').fill('up')
  await page.getByPlaceholder('阈值').fill('1')
  await page.getByRole('button', { name: /保\s*存/ }).click()
  await expect(row(page, 'new-rule')).toContainText(hangzhou)
  expect(api.writes()).toMatchObject([
    { method: 'POST', path: collection(hangzhou, rule), body: { metadata: { name: 'new-rule', namespace: project } } },
  ])
})

test('new and edited receiver dialogs must reopen after switching before a write', async ({ page }) => {
  const api = await openConsole(page, configs, hangzhou)
  await expect(row(page, config)).toContainText(hangzhou)
  const dialog = page.getByRole('dialog')
  const edit = row(page, config).getByRole('button', { name: /编\s*辑/ })
  const create = page.getByRole('button', { name: '新增告警策略组' })
  const hook = page.getByPlaceholder('https://hooks.example.com/alert')
  const save = dialog.getByRole('button', { name: '保存策略组' })
  await switchCluster(page, shanghai)
  await edit.click()
  await expect(dialog).toContainText(shanghai)
  await expect(hook).toHaveValue('https://example.invalid/' + shanghai)
  await hook.fill('https://example.invalid/old-draft')
  await page.goBack()
  await expectTarget(page, hangzhou)
  await expect(dialog).toHaveCount(0)
  await create.click()
  await hook.fill('https://example.invalid/another-draft')
  await page.goForward()
  await expectTarget(page, shanghai)
  await expect(dialog).toHaveCount(0)
  expect(api.writes()).toHaveLength(0)
  await edit.click()
  await expect(hook).toHaveValue('https://example.invalid/' + shanghai)
  await hook.fill('https://example.invalid/updated')
  await save.click()
  await expect(dialog).toHaveCount(0)
  await create.click()
  await expect(dialog).toContainText(shanghai)
  await expect(hook).toHaveValue('')
  await hook.fill('https://example.invalid/new')
  await save.click()
  await expect(row(page, 'platform-alerts')).toContainText(shanghai)
  const path = collection(shanghai, config)
  expect(api.writes()).toMatchObject([
    {
      method: 'PATCH',
      path: path + '/' + config,
      body: { spec: { receivers: [{ name: shanghai, webhookConfigs: [{ url: 'https://example.invalid/updated' }] }, { name: 'backup' }] } },
    },
    { method: 'POST', path, body: { metadata: { name: 'platform-alerts', namespace: project } } },
  ])
})

test('a late save from a previous scope cannot redirect the active editor', async ({ page }) => {
  const path = `/control/PrometheusRule/${rule}/edit`
  const api = await openConsole(page, path, shanghai)
  const group = page.getByPlaceholder('规则组名称')
  await expect(group).toHaveValue(shanghai)
  const item = collection(shanghai, rule) + '/' + rule
  const release = api.pause(item)
  await group.fill('saved-in-shanghai')
  await page.getByRole('button', { name: /保\s*存/ }).click()
  await expect.poll(() => api.writes()).toMatchObject([{ method: 'PATCH', path: item }])
  await switchCluster(page, hangzhou)
  await expect(group).toHaveValue(hangzhou)
  release()
  await page.getByRole('button', { name: '重新加载' }).click()
  await expect.poll(() => api.calls.filter((req) => req.path === collection(hangzhou, rule) + '/' + rule).length).toBe(2)
  await expect(page).toHaveURL(new RegExp(path + '\\?' + scope(hangzhou)))
  await expect(group).toHaveValue(hangzhou)
  expect(api.writes()).toHaveLength(1)
})
