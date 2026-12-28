import { test, expect, type Page } from '@playwright/test'
interface RequestRecord {
  url: string
  confirmed?: string
  params?: Record<string, string | boolean | number>
  body?: {
    query?: string
    filters?: Array<{ key: string; value: string }>
    range?: { timestamp: { gte: number; lte: number } }
    from?: number
  }
}
const scope = 'tenant=digital-retail&project=online-business&cluster=production-shanghai&namespace='
const errors = new WeakMap<Page, string[]>()
test.afterEach(async ({ page }) => {
  expect(errors.get(page)).toEqual([])
})
async function open(page: Page, path: string, scenario = '', params = 'online-shop') {
  const calls: RequestRecord[] = []
  const failures: string[] = []
  errors.set(page, failures)
  page.on('pageerror', (e) => failures.push(e.message))
  await page.route('**/api/**', (route) => (/\/src\/api\//.test(route.request().url()) ? route.continue() : route.abort()))
  await page.routeWebSocket(/\/\?token=/, () => {})
  await page.exposeFunction('observeRequest', (request: RequestRecord) => {
    calls.push(request)
  })
  await page.addInitScript(() => performance.setResourceTimingBufferSize(2000))
  await page.goto('/login?next=' + encodeURIComponent(path + '?' + scope + params))
  await page.getByPlaceholder('请输入账号').waitFor()
  await page.evaluate(async (scenario) => {
    const source = performance.getEntriesByType('resource').find((entry) => new URL(entry.name).pathname === '/src/api/http.ts')?.name
    if (!source) throw new Error('No API module found')
    const { http } = await import(source)
    const mock = http.defaults.adapter
    if (typeof mock !== 'function') throw new Error('Requires browser mock')
    const browser = window as unknown as { observeRequest: (request: RequestRecord) => Promise<void> }
    const first = new Set<string>()
    const dashboard = (name: string) => ({
      metadata: { name },
      spec: {
        title: '看板 ' + name,
        rows: [
          {
            name: '资源',
            panels: ['alpha', 'beta', 'gamma'].map((key) => ({
              singleStat: {
                title: name + ' ' + key,
                span: 4,
                unit: 'count',
                targets: [{ prometheus: { legend: key, query: key, instant: true } }],
              },
            })),
          },
        ],
      },
    })
    http.defaults.adapter = async (req: {
      url: string
      method: string
      data?: string
      params?: RequestRecord['params']
      headers: Record<string, string>
    }) => {
      const { url, params } = req
      const ok = (data: unknown) => ({ config: req, status: 200, headers: {}, data })
      const fail = (key: string) => {
        if (!first.has(key)) {
          first.add(key)
          throw { config: req, response: { status: 503, data: { message: '模拟超时' } } }
        }
      }
      if (scenario === 'delivery' && url.endsWith('/alertmanagerconfigs') && req.method.toLowerCase() === 'get') {
        const response = await mock(req)
        const config = response.data.items[0]
        config.metadata.uid = 'config-uid'
        config.metadata.resourceVersion = '17'
        config.spec.receivers = [
          {
            name: 'feishu-oncall',
            wechatConfigs: [{ corpID: 'sensitive', sendResolved: false }],
            webhookConfigs: [{ url: 'https://first.invalid' }, { url: 'https://hidden.invalid', sendResolved: true }],
          },
          { name: 'backup', emailConfigs: [{ to: 'hidden@example.invalid', sendResolved: true }] },
        ]
        return response
      }
      if (url === '/api/v1/cube/alerts/test') {
        const body = JSON.parse(req.data || '{}')
        await browser.observeRequest({ url, body, confirmed: req.headers['X-KubeCube-Alert-Test'] })
        await new Promise((resolve) => setTimeout(resolve, 250))
        const data = {
          requestId: body.requestId,
          phase: body.phase,
          channel: body.target.channel,
          number: body.target.number,
          time: new Date().toISOString(),
          message: 'hidden.invalid',
        }
        if (data.channel === 'email') throw { config: req, response: { status: 403, data: { ...data, status: 'unapproved' } } }
        return ok({ ...data, status: 'accepted' })
      }
      if (/\/(query|audit|_search|prometheusrules|alertmanagerconfigs)(\/|$)/.test(url))
        await browser.observeRequest({ url, params, body: req.data ? JSON.parse(req.data) : undefined })
      if (scenario === 'credentials' && url.endsWith('/secrets/channel-secret')) {
        await browser.observeRequest({ url })
        return ok({ data: { valid: 'redacted-placeholder' } })
      }
      if (scenario === 'references' && /\/secrets\/(smtp|hooks)$/.test(url)) {
        await browser.observeRequest({ url })
        return ok({ data: { password: 'mock-hidden', cram: 'mock-hidden', endpoint: 'mock-hidden' } })
      }
      if (scenario === 'references' && url.endsWith('/alertmanagerconfigs') && req.method.toLowerCase() === 'get') {
        const response = await mock(req)
        const config = response.data.items[0]
        if (!first.has('seed')) {
          first.add('seed')
          config.spec.route.matchers = [{ name: 'team', value: 'orders', regex: true }]
          config.spec.receivers = [
            {
              name: 'feishu-oncall',
              emailConfigs: [
                {
                  to: 'ops@example.invalid',
                  authUsername: 'smtp-user',
                  authPassword: { name: 'smtp', key: 'password', optional: false },
                  authSecret: { name: 'smtp', key: 'cram', optional: true },
                  requireTLS: true,
                },
              ],
              webhookConfigs: [{ urlSecret: { name: 'hooks', key: 'endpoint' }, httpConfig: { followRedirects: false } }],
            },
          ]
        }
        return response
      }
      if (scenario === 'rule' && url.includes('/prometheusrules/') && req.method.toLowerCase() === 'get') fail('read-rule')
      if (scenario === 'receiver' && url.endsWith('/alertmanagerconfigs') && req.method.toLowerCase() === 'get') {
        const response = await mock(req)
        const config = response.data.items[0]
        if (!first.has('seed')) {
          first.add('seed')
          config.spec.receivers = [
            { name: 'feishu-oncall', webhookConfigs: [{ url: 'https://example.invalid/notify', sendResolved: true }] },
            { name: 'backup', emailConfigs: [{ to: 'backup@example.com' }] },
          ]
        }
        return response
      }
      if (url.endsWith('/dashboards')) return ok({ items: [dashboard('first'), dashboard('second')] })
      if (url.includes('/dashboards/')) {
        if (scenario === 'fallback') fail('dashboard')
        return ok(dashboard('main'))
      }
      if (url.endsWith('/query')) {
        if (params?.query === 'beta') fail('beta')
        return ok({ data: { result: [{ value: [10, params?.query === 'beta' ? '73' : '21'] }] } })
      }
      if (url.endsWith('/audit') && scenario === 'audit-error') fail('audit')
      if (url.endsWith('/_search') && scenario === 'log-error') fail('search')
      if (url.endsWith('/availableFields') && scenario === 'log-error') fail('fields')
      return mock(req)
    }
  }, scenario)
  await page.getByPlaceholder('请输入账号').fill('admin')
  await page.getByPlaceholder('请输入密码').fill('Admin@12345')
  await page.getByRole('button', { name: /登\s*录/ }).click()
  await expect(page).not.toHaveURL(/\/login/, { timeout: 25000 })
  return calls
}
test('namespace picker preserves the time range, fallback retries definitions and partial metrics independently', async ({ page }) => {
  const calls = await open(page, '/control/dashboard', 'fallback', '__all__')
  await page.getByText('6 小时', { exact: true }).click()
  await page.getByRole('combobox', { name: '选择监控空间' }).click()
  await page.locator('.ant-select-item-option').filter({ hasText: 'online-shop' }).first().click()
  await page.getByRole('button', { name: '重试加载定义' }).click()
  await expect(page.getByText('6 小时', { exact: true }).locator('..').locator('input')).toBeChecked()
  await expect(page.getByText('beta 加载失败')).toBeVisible()
  await expect(page.locator('main').getByText(/上次成功/)).toHaveCount(2)
  await page.getByRole('button', { name: '仅重试此项' }).click()
  await expect(page.locator('main').getByText(/上次成功/)).toHaveCount(3)
  expect(
    calls
      .map((c) => c.params?.query)
      .filter((q) => ['alpha', 'beta', 'gamma'].includes(String(q)))
      .sort(),
  ).toEqual(['alpha', 'beta', 'beta', 'gamma'])
})
test('a component keyword always replaces the dashboard, including no matches', async ({ page }) => {
  await open(page, '/platform/monitor/list')
  const box = page.getByPlaceholder('搜索组件')
  await expect(page.getByRole('button', { name: 'first alpha' })).toBeVisible()
  await box.fill('second')
  await expect(page.getByRole('button', { name: 'second alpha' })).toBeVisible()
  await expect(page.locator('main')).not.toContainText('first')
  await box.fill('zzz')
  await expect(page.locator('main')).toContainText('0 个 Dashboard')
  await expect(page.getByRole('button', { name: 'second alpha' })).toHaveCount(0)
})
test('narrow audit events keep the request ID, source and tracking action together', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 812 })
  await open(page, '/platform/audit', '', 'online-shop&eventRequestId=audit-7')
  const row = page.locator('main tr[data-row-key="audit-7"]')
  await expect(row.getByRole('cell')).toHaveCount(1)
  await expect(row).toContainText('来源 IP')
  await expect(row).toContainText('audit-7')
  await expect(row.getByRole('button', { name: '追踪请求' })).toBeVisible()
  expect(await row.locator('td').evaluate((cell) => cell.scrollWidth - cell.clientWidth)).toBeLessThanOrEqual(1)
  await page.getByRole('button', { name: /^重\s*置$/ }).click()
  await row.getByRole('button', { name: '追踪请求' }).click()
  await expect(page.getByPlaceholder('输入完整请求 ID')).toHaveValue('audit-7')
})
test('unfiltered audit lists all permitted events without a time window', async ({ page }) => {
  const calls = await open(page, '/platform/audit')
  await expect(page.locator('main tr[data-row-key]')).toHaveCount(18)
  const summary = page.getByText('当前查询', { exact: true }).locator('..')
  await expect(summary).toContainText('时间范围 全部时间')
  await expect(summary).toContainText('排序 最新优先')
  await expect(summary).not.toContainText('账号')
  const list = calls.find((c) => c.url.endsWith('/audit'))?.params
  expect(list?.startTime).toBeUndefined()
  expect(list?.endTime).toBeUndefined()
})
test('audit tracks an exact event and keeps preview and CSV on the applied filters', async ({ page }) => {
  const calls = await open(page, '/platform/audit', 'audit-error', 'online-shop&eventRequestId=audit-7&responseClass=failed')
  await expect(page.getByText('审计数据加载失败')).toBeVisible()
  const download = page.getByRole('button', { name: '导出 CSV' })
  await expect(download).toBeDisabled()
  await page
    .locator('main')
    .getByRole('button', { name: /重\s*试/ })
    .click()
  await expect(page.locator('main tr[data-row-key]')).toHaveCount(1)
  await page.getByPlaceholder('操作用户账号').fill('admin')
  await expect(download).toBeDisabled()
  await page
    .locator('main')
    .getByRole('button', { name: /^查\s*询$/ })
    .click()
  await download.click()
  await expect(page.getByText(/命中 1 条，将从首页开始导出 1 条/)).toBeVisible()
  const event = page.waitForEvent('download')
  await page.getByRole('button', { name: '下载 CSV' }).click()
  await event
  const previews = calls.filter((c) => c.url.endsWith('/audit/export'))
  expect(previews).toHaveLength(2)
  const lastQuery = calls.filter((c) => c.url.endsWith('/audit')).at(-1)!.params!
  for (const c of previews)
    expect(c.params).toMatchObject({
      eventRequestId: 'audit-7',
      responseClass: 'failed',
      userName: 'admin',
    })
  for (const c of previews) {
    expect(c.params?.startTime).toBe(lastQuery.startTime)
    expect(c.params?.endTime).toBe(lastQuery.endTime)
  }
})

test('stream deep links, pause and browser history are consistent', async ({ page }) => {
  const calls = await open(page, '/control/lens/stream')
  const toggle = page.getByRole('switch', { name: '自动刷新' })
  await expect(toggle).toBeChecked()
  await expect.poll(() => calls.filter((c) => c.url.endsWith('/_search')).length, { timeout: 16000 }).toBeGreaterThanOrEqual(2)
  await toggle.click()
  await expect(page.getByText(/已暂停 · 上次成功刷新/)).toBeVisible()
  await page.getByText('搜索模式', { exact: true }).click()
  await expect(page).toHaveURL(/lens\/normal/)
  await page.goBack()
  await expect(page).toHaveURL(/lens\/stream/)
  await expect(toggle).toBeChecked()
  await page.reload()
  await expect(toggle).toBeChecked()
})
test('task, Pod and container filters survive favorites, reset clears the selected time bucket and level', async ({ page }) => {
  const calls = await open(
    page,
    '/control/lens/normal',
    '',
    'online-shop&task=shop-stdout&pod=one&container=app&level=ERROR&path=%2Ftmp%2Fone.log',
  )
  const submit = page.getByRole('button', { name: /^检\s*索$/ })
  const last = () => calls.filter((c) => c.url.endsWith('/_search')).at(-1)?.body
  await expect(page.getByText(/当前页分布/)).toBeVisible()
  await expect(page.getByText(/全量命中 2458 条/)).toBeVisible()
  expect(last()?.filters).toEqual(
    expect.arrayContaining([
      { key: 'logconfig', operator: 'is', value: 'shop-stdout' },
      { key: 'pod', operator: 'is', value: 'one' },
    ]),
  )
  await page.getByRole('group', { name: '日志时间分布' }).locator('button').last().click()
  await expect(page.getByText(/已按直方图时段筛选/)).toBeVisible()
  await expect.poll(() => Number(last()?.range?.timestamp.lte) - Number(last()?.range?.timestamp.gte)).toBeLessThan(3600000)
  const brushed = last()?.range
  await page.getByRole('button', { name: /^收\s*藏$/ }).click()
  await page.getByPlaceholder(/例如：订单服务错误日志/).fill('container-A')
  await page.getByRole('button', { name: /^保\s*存$/ }).click()
  await page.getByRole('button', { name: /^重\s*置$/ }).click()
  await expect(page.getByText(/已按直方图时段筛选/)).toHaveCount(0)
  await expect.poll(() => last()?.filters?.map((f) => f.key)).toEqual(['cluster_name', 'namespace'])
  await page.getByPlaceholder('容器名称').fill('other')
  await submit.click()
  await expect.poll(() => last()?.filters?.at(-1)?.value).toBe('other')
  await page.getByText('container-A', { exact: true }).click()
  await expect(page.getByPlaceholder('容器名称')).toHaveValue('app')
  await expect.poll(() => last()?.range).toEqual(brushed)
  expect(last()?.from).toBe(0)
  expect(last()?.filters?.map((f) => f.value)).toEqual([
    'production-shanghai',
    'online-shop',
    'one',
    'app',
    '/tmp/one.log',
    'ERROR',
    'shop-stdout',
  ])
})
test('first log failure and field help failure are independent; export stays blocked until successful results', async ({ page }) => {
  await open(page, '/control/lens/normal', 'log-error', 'online-shop&run=1')
  await expect(page.getByText('日志检索失败')).toBeVisible()
  await expect(page.getByText(/日志字段建议读取失败/)).toBeVisible()
  const button = page.getByRole('button', { name: /导出当前页/ })
  await expect(button).toBeDisabled()
  await page.getByRole('button', { name: '重试检索' }).click()
  await expect(button).toBeEnabled()
  await expect(page.getByText(/检索成功于/)).toBeVisible()
  await expect(page.getByText(/日志字段建议读取失败/)).toBeVisible()
})

test('rule load failure prevents writes and editing, manual draft and removals can be recovered', async ({ page }) => {
  const calls = await open(page, '/control/PrometheusRule/shop-service-alerts/edit', 'rule')
  const save = page.locator('main').getByRole('button', { name: /^保\s*存$/ })
  await expect(page.getByText('告警规则加载失败')).toBeVisible()
  await expect(save).toHaveCount(0)
  await page
    .locator('main')
    .getByRole('button', { name: /重\s*试/ })
    .click()
  const group = page.getByPlaceholder('规则组名称')
  await expect(group).toHaveValue('availability')
  await group.fill('ops')
  await page.getByRole('button', { name: '重新加载' }).click()
  await expect(page.getByRole('dialog')).toContainText('availability → ops')
  await page.getByRole('button', { name: '继续编辑' }).click()
  await expect(group).toHaveValue('ops')
  const prom = page.getByLabel('PromQL 表达式', { exact: true }).first()
  await prom.fill('up == 0')
  await page.getByText('普通模式', { exact: true }).click()
  await page.getByPlaceholder('指标 record').fill('node_up')
  await page.getByPlaceholder('阈值').fill('1')
  await page.getByText('PromQL', { exact: true }).click()
  await expect(prom).toHaveValue('up == 0')
  await page.getByText('告警说明与额外标签（可选）').first().click()
  const labels = page.getByLabel(/额外 Labels/).first()
  await labels.pressSequentially('owner=ops')
  await labels.press('Enter')
  await labels.pressSequentially('owner=duplicate')
  await expect(labels).toHaveValue('owner=ops\nowner=duplicate')
  await save.click()
  await expect(page.getByText(/重复键 owner/).first()).toBeVisible()
  expect(calls.filter((c) => c.url.includes('/prometheusrules/') && c.body)).toHaveLength(0)
  await labels.fill('owner=ops\ntier=web')
  await page.getByRole('button', { name: '添加规则', exact: true }).click()
  await page.getByRole('button', { name: '移除规则' }).first().click()
  await page.getByRole('button', { name: '撤销移除' }).click()
  await expect(prom).toHaveValue('up == 0')
  await page.getByRole('button', { name: '移除规则' }).last().click()
  await save.click()
  await expect.poll(() => calls.filter((c) => c.url.includes('/prometheusrules/') && c.body).length).toBe(1)
  expect(calls.find((c) => c.url.includes('/prometheusrules/') && c.body)?.body).toMatchObject({
    spec: { groups: [{ name: 'ops', rules: [{ expr: 'up == 0', labels: { owner: 'ops', tier: 'web' } }] }] },
  })
})
test('receiver routing and channel checks do not modify the backup destination', async ({ page }) => {
  const calls = await open(page, '/control/AlertmanagerConfig/list', 'receiver')
  await page
    .locator('main')
    .getByRole('button', { name: /编\s*辑/ })
    .first()
    .click()
  const dialog = page.getByRole('dialog')
  const hook = page.getByPlaceholder('https://hooks.example.com/alert')
  await expect(hook).toHaveValue('https://example.invalid/notify')
  await dialog.getByRole('combobox').first().click()
  await page.locator('.ant-select-item-option').filter({ hasText: 'backup' }).click()
  await expect(dialog).toContainText('默认路由发往 backup')
  await expect(dialog).toContainText('正在编辑接收人 feishu-oncall')
  await hook.fill('bad url')
  await dialog.getByRole('button', { name: '预检此渠道' }).click()
  await expect(dialog).toContainText('请输入完整的 HTTP')
  await hook.fill('https://example.invalid/fixed')
  await dialog.getByRole('button', { name: '预检此渠道' }).click()
  await expect(dialog).toContainText('服务端配置校验通过')
  expect(calls.filter((c) => c.body && c.url.includes('/alertmanagerconfigs')).map((c) => c.params?.dryRun)).toEqual(['All'])
  await dialog.getByRole('button', { name: '保存策略组' }).click()
  await expect(dialog).toHaveCount(0)
  expect(calls.find((c) => c.url.endsWith('/alertmanagerconfigs/shop-notifications'))?.body).toMatchObject({
    spec: {
      route: { receiver: 'backup' },
      receivers: [
        { name: 'feishu-oncall', webhookConfigs: [{ url: 'https://example.invalid/fixed' }] },
        { name: 'backup', emailConfigs: [{ to: 'backup@example.com' }] },
      ],
    },
  })
})

test('credential preflight rejects a missing key and never prints a credential value', async ({ page }) => {
  const calls = await open(page, '/control/AlertmanagerConfig/list', 'credentials')
  await page.getByRole('button', { name: '新增告警策略组' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('combobox').nth(1).click()
  await page.locator('.ant-select-item-option').filter({ hasText: '邮件' }).click()
  await dialog.getByPlaceholder('ops@example.com').fill('ops@example.com')
  await dialog.getByLabel('SMTP 用户名').fill('operator')
  await dialog.getByLabel(/凭据 Secret 名称/).fill('channel-secret')
  const key = dialog.getByLabel('凭据 Secret 键')
  await key.fill('absent')
  const check = dialog.getByRole('button', { name: '预检此渠道' })
  await check.click()
  await expect(dialog).toContainText('Secret 中找不到指定的有效键')
  await expect(dialog).not.toContainText('redacted-placeholder')
  expect(calls.some((c) => c.url.includes('/alertmanagerconfigs') && c.body)).toBe(false)
  await key.fill('valid')
  await expect(dialog).not.toContainText('最近验证')
  await dialog.getByRole('switch').first().click()
  await check.click()
  await expect(dialog).toContainText('服务端配置校验通过 · 仅发送告警')
  await expect(dialog).not.toContainText('redacted-placeholder')
  expect(calls.filter((c) => c.url.endsWith('/secrets/channel-secret')).map((c) => c.url)).toEqual(
    Array(2).fill('/api/v1/cube/proxy/clusters/production-shanghai/api/v1/namespaces/online-business/secrets/channel-secret'),
  )
  expect(calls.filter((c) => c.body && c.url.includes('/alertmanagerconfigs')).map((c) => c.params?.dryRun)).toEqual(['All'])
})
for (const source of ['task', 'pod']) {
  test(source + ' detail opens log search with exact scope and target filters', async ({ page }) => {
    const calls = await open(page, source === 'task' ? '/control/logconfigs/shop-stdout/info' : '/control/pods/shop-web-00-x7d9f/log')
    await page.getByRole('button', { name: source === 'task' ? '按任务查询日志' : '按 Pod 和容器查询日志' }).click()
    await expect(page).toHaveURL(/lens\/normal/)
    const filters = () => calls.find((c) => c.url.endsWith('/_search'))?.body?.filters?.map((f) => [f.key, f.value])
    await expect.poll(filters).toEqual([
      ['cluster_name', 'production-shanghai'],
      ['namespace', 'online-shop'],
      ...(source === 'task'
        ? [['logconfig', 'shop-stdout']]
        : [
            ['pod', 'shop-web-00-x7d9f'],
            ['container', 'app'],
          ]),
    ])
  })
}

test('stored SMTP and webhook selectors survive a form save and isolated preflight', async ({ page }) => {
  const calls = await open(page, '/control/AlertmanagerConfig/list', 'references')
  await page
    .locator('main')
    .getByRole('button', { name: /编\s*辑/ })
    .first()
    .click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByLabel(/SMTP 密码 Secret 名称/)).toHaveValue('smtp')
  await expect(dialog.getByLabel('SMTP 密码 Secret 键')).toHaveValue('password')
  await expect(dialog.getByLabel('凭据 Secret 键', { exact: true })).toHaveValue('cram')
  await expect(dialog.getByLabel('Webhook Secret 键')).toHaveValue('endpoint')
  await expect(dialog.getByPlaceholder('https://hooks.example.com/alert')).toHaveCount(0)
  await expect(dialog.locator('input[type=password]')).toHaveCount(0)
  await dialog.getByRole('button', { name: '预检此渠道' }).first().click()
  await expect(dialog.getByText(/服务端配置校验通过/)).toHaveCount(1)
  await dialog.getByRole('button', { name: '预检此渠道' }).last().click()
  await expect(dialog.getByText(/服务端配置校验通过/)).toHaveCount(2)
  expect(calls.filter((c) => c.url.includes('/secrets/')).map((c) => c.url.split('/').pop())).toEqual(['smtp', 'hooks'])
  const previews = calls.filter((c) => c.params?.dryRun === 'All')
  expect(previews).toHaveLength(2)
  expect(previews[0]?.body).toMatchObject({
    spec: {
      receivers: [{ emailConfigs: [{ authPassword: { name: 'smtp', key: 'password' }, authSecret: { name: 'smtp', key: 'cram' } }] }],
    },
  })
  expect(JSON.stringify(previews[0]?.body)).not.toContain('webhookConfigs')
  expect(previews[1]?.body).toMatchObject({
    spec: { receivers: [{ webhookConfigs: [{ urlSecret: { name: 'hooks', key: 'endpoint' } }] }] },
  })
  expect(JSON.stringify(previews[1]?.body)).not.toContain('emailConfigs')
  await dialog.getByPlaceholder('ops@example.com').fill('oncall@example.invalid')
  await dialog.getByRole('button', { name: '保存策略组' }).click()
  await expect(dialog).toHaveCount(0)
  const saved = calls.find((c) => c.url.endsWith('/alertmanagerconfigs/shop-notifications'))?.body
  expect(saved).toMatchObject({
    spec: {
      route: { matchers: [{ name: 'team', value: 'orders', regex: true }] },
      receivers: [
        {
          emailConfigs: [
            {
              to: 'oncall@example.invalid',
              authPassword: { name: 'smtp', key: 'password', optional: false },
              authSecret: { name: 'smtp', key: 'cram', optional: true },
              requireTLS: true,
            },
          ],
          webhookConfigs: [{ urlSecret: { name: 'hooks', key: 'endpoint' }, httpConfig: { followRedirects: false } }],
        },
      ],
    },
  })
  expect(JSON.stringify(calls)).not.toContain('mock-hidden')
})

test('one saved channel per explicit delivery with a redacted receipt and recovery guard', async ({ page }) => {
  const calls = await open(page, '/control/AlertmanagerConfig/list', 'delivery')
  const attempts = () => calls.filter((c) => c.url.endsWith('/alerts/test'))
  const dialog = page.getByRole('dialog')
  const launch = page.locator('main').getByRole('button', { name: '渠道试发' }).first()
  const send = dialog.getByRole('button', { name: '确认试发' })
  const confirm = dialog.getByRole('textbox', { name: '确认试发的配置名称' })
  const choose = async (label: string) => {
    await dialog.getByRole('combobox').click()
    await page.locator('.ant-select-item-option').filter({ hasText: label }).click()
  }
  await launch.click()
  await expect(dialog).toContainText('版本 17')
  await expect(dialog).toContainText('空间 online-business')
  await expect(send).toBeDisabled()
  await choose('Webhook 2')
  await confirm.fill('wrong')
  await expect(send).toBeDisabled()
  await confirm.fill('shop-notifications')
  await dialog.getByRole('radio', { name: '恢复通知' }).check()
  await expect(confirm).toHaveValue('')
  await dialog
    .getByRole('button', { name: /关\s*闭/ })
    .last()
    .click()
  await expect(dialog).toHaveCount(0)
  expect(attempts()).toEqual([])
  await launch.click()
  await choose('Webhook 2')
  await dialog.getByRole('radio', { name: '恢复通知' }).check()
  await confirm.fill('shop-notifications')
  await send.dblclick()
  await expect(dialog).toContainText('通知服务已接受试发')
  await expect(dialog).toContainText('feishu-oncall · Webhook 2 · 恢复')
  await expect(send).toBeDisabled()
  expect(attempts()).toHaveLength(1)
  expect(attempts()[0]).toEqual({
    url: '/api/v1/cube/alerts/test',
    confirmed: 'confirm',
    body: {
      target: {
        cluster: 'production-shanghai',
        namespace: 'online-business',
        config: 'shop-notifications',
        uid: 'config-uid',
        resourceVersion: '17',
        receiver: 'feishu-oncall',
        channel: 'webhook',
        number: 2,
      },
      phase: 'resolved',
      confirm: 'shop-notifications',
      requestId: expect.stringMatching(/^[a-f0-9]{32}$/),
      requestedAt: expect.any(String),
    },
  })
  await choose('邮件 1')
  await confirm.fill('shop-notifications')
  await send.click()
  await expect(dialog).toContainText('未获试发批准')
  await expect(dialog).not.toContainText('hidden')
  await choose('企业微信 1')
  await expect(dialog.getByRole('radio', { name: '恢复通知' })).toBeDisabled()
  await confirm.fill('shop-notifications')
  await send.click()
  await expect(dialog).toContainText('企业微信 1 · 告警')
  await choose('Webhook 2')
  await dialog.getByRole('radio', { name: '恢复通知' }).check()
  await expect(send).toBeDisabled()
  expect(attempts()).toHaveLength(3)
  expect(attempts()[1]?.body).toMatchObject({ target: { receiver: 'backup', channel: 'email', number: 1 }, phase: 'firing' })
  expect(attempts()[2]?.body).toMatchObject({ target: { receiver: 'feishu-oncall', channel: 'wechat', number: 1 }, phase: 'firing' })
  expect(JSON.stringify(attempts())).not.toMatch(/hidden|invalid|sensitive|urlSecret/)
  await expect(dialog).not.toContainText('hidden')
})
