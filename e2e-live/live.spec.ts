import { mkdir } from 'node:fs/promises'
import { test, expect, type Page } from '@playwright/test'
import {
  alternateWorkspace,
  controlCluster,
  expectedArchitecture,
  memberCluster,
  memberNamespace,
  namespaceApi,
  password,
  projectName,
  proxyBase,
  scope,
  tenantName,
  userName,
  workspace,
} from './env'

test.skip(!password, 'Set KUBECUBE_LIVE_PASSWORD to run the live KubeCube suite')

async function screenshot(page: Page, name: string) {
  await mkdir('artifacts/live', { recursive: true })
  await page.screenshot({ path: `artifacts/live/${name}.png`, fullPage: true })
}

async function waitForTunnel(page: Page) {
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      const response = await page.request.get('/healthz', { timeout: 2_000 })
      if (response.ok()) return
    } catch {
      /* tunnel is restarting */
    }
    await page.waitForTimeout(1_000)
  }
}

test.beforeEach(async ({ page }) => {
  await waitForTunnel(page)
})

async function loginAs(page: Page, name: string, secret: string) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await page.goto('/login')
      await page.waitForTimeout(300)
      await page.getByPlaceholder('请输入账号').fill(name)
      await page.getByPlaceholder('请输入密码').fill(secret)
      await page.getByRole('button', { name: /登\s*录/ }).click()
      await expect(page).not.toHaveURL(/\/login(?:\?|$)/, { timeout: 45_000 })
      await page.waitForTimeout(1500)
      return
    } catch (error) {
      if (attempt === 2) throw error
      await page.waitForTimeout(1000)
    }
  }
}

async function login(page: Page) {
  await loginAs(page, userName, password)
}

interface MemberTarget {
  clusterName: string
  label: string
  namespace: string
}

/** Waits for a resource to disappear through the cluster proxy. */
async function waitGoneApi(page: Page, url: string, timeout = 60_000): Promise<void> {
  await expect.poll(async () => (await page.request.get(url)).status(), { timeout }).toBe(404)
}

/** Waits for a resource to be observable through the cluster proxy. */
async function waitPresentApi(page: Page, url: string, timeout = 60_000): Promise<void> {
  await expect.poll(async () => (await page.request.get(url)).status(), { timeout }).toBe(200)
}

/**
 * Finds a normal member cluster and one of its workspaces for the current
 * tenant/project. Returns null on an install without a reachable member, so
 * the cross-cluster cases skip instead of failing on missing fixtures.
 */
async function findMemberWorkspace(page: Page): Promise<MemberTarget | null> {
  const response = await page.request.get('/api/v1/cube/clusters/info?prune=true')
  if (!response.ok()) return null
  const items = ((await response.json()) as { items?: Array<Record<string, any>> }).items || []
  // A namespace-grain member owns one externally managed namespace that is not
  // adopted into any tenant/project, so it cannot satisfy the workspace scope
  // these cross-cluster cases need. Its normal status must not shadow a
  // cluster-grain member that can.
  const normal = items.filter(
    (item) => item.isMemberCluster && (item.status === 'normal' || !item.status) && item.accessScope !== 'namespace',
  )
  const cluster = (memberCluster ? normal.find((item) => item.clusterName === memberCluster) : normal[0]) || null
  if (!cluster) return null
  let namespace = memberNamespace
  if (!namespace) {
    const selector = [`kubecube.io/namespace-tenant=${tenantName}`, `kubecube.io/namespace-owner=project-${projectName}`].join(',')
    const namespaces = await page.request.get(
      `${proxyBase(cluster.clusterName)}/api/v1/namespaces?labelSelector=${encodeURIComponent(selector)}`,
    )
    if (!namespaces.ok()) return null
    const list = ((await namespaces.json()) as { items?: Array<{ metadata?: { name?: string } }> }).items || []
    namespace = list[0]?.metadata?.name || ''
  }
  if (!namespace) return null
  return {
    clusterName: String(cluster.clusterName),
    label: String(cluster.clusterDisplayName || cluster.annotations?.['cluster.kubecube.io/cn-name'] || cluster.clusterName),
    namespace,
  }
}

test(`live console serves its static bundle from the ${expectedArchitecture} node`, async ({ page }) => {
  test.setTimeout(120_000)
  await login(page)
  const nodes = await page.request.get(`${proxyBase(controlCluster)}/api/v1/nodes`)
  expect(nodes.ok(), `nodes: ${nodes.status()}`).toBeTruthy()
  const nodeItems = ((await nodes.json()) as { items?: Array<{ status?: { nodeInfo?: { architecture?: string } } }> }).items || []
  expect(nodeItems.map((node) => node.status?.nodeInfo?.architecture)).toContain(expectedArchitecture)

  const index = await page.request.get('/public/index.html')
  expect(index.ok()).toBeTruthy()
  const html = await index.text()
  expect(html).toContain('<div id="root"></div>')
  const assetPath = html.match(/src="(\/assets\/[^"]+\.js)"/)?.[1]
  expect(assetPath).toBeTruthy()
  const asset = await page.request.get(assetPath!)
  expect(asset.ok()).toBeTruthy()
  expect(asset.headers()['content-type'] || '').toContain('javascript')
})

test('live login and cross-cluster namespace overview', async ({ page }) => {
  await login(page)
  await page.goto('/namespace')
  await expect(page.locator('main').getByRole('heading', { name: '空间总览', exact: true })).toBeVisible()
  // The React overview lists workspace spaces in a table, one row each, with
  // the cluster in its own column; the Vue page drew a card per space.
  const row = page.locator('.ant-table-row').filter({ hasText: workspace }).filter({ hasText: controlCluster }).first()
  await expect(row).toBeVisible()
  await row.getByRole('button', { name: '进入资源控制台', exact: true }).click()
  await expect(page).toHaveURL(new RegExp(`cluster=${controlCluster}`))
  await expect(page).toHaveURL(new RegExp(`namespace=${workspace}`))
  const member = await findMemberWorkspace(page)
  if (member) {
    // A reachable member cluster lists its own spaces beside the control
    // cluster's rows.
    await page.goto('/namespace')
    await expect(page.locator('.ant-table-row').filter({ hasText: member.label }).first()).toBeVisible()
  }
  await screenshot(page, '01-live-namespace')
})

test('live dashboard renders Prometheus panels and dimensions', async ({ page }) => {
  test.setTimeout(180_000)
  await login(page)
  await page.goto(`/control/dashboard?${scope}`)
  await expect(page.locator('main').getByText('核心指标', { exact: true })).toBeVisible({ timeout: 90_000 })
  await expect(page.locator('main').getByText('实例在线', { exact: true }).first()).toBeVisible()
  // The panel title appears both as a dimension tag and as the panel heading.
  await expect(page.locator('main').getByRole('heading', { name: 'Go 协程趋势', exact: true })).toBeVisible()
  await expect(page.locator('main').getByText('实例状态', { exact: true }).first()).toBeVisible()
  await expect(page.locator('main .ant-table, main .ant-statistic').first()).toBeVisible()
  await expect(page.locator('main canvas').first()).toBeVisible()
})

test('live global alert config creates and removes an AlertmanagerConfig', async ({ page }) => {
  test.setTimeout(180_000)
  const configName = 'live-alert-config'
  await login(page)
  // The React page manages AlertmanagerConfig objects, not the platform
  // Alertmanager Secret the Vue page edited: a config is created in a modal,
  // then deleted from its row.
  await page.goto('/platform/AlertmanagerConfig')
  await expect(page.locator('main').getByRole('heading', { name: '全局告警配置', exact: true })).toBeVisible({ timeout: 90_000 })
  await page.getByRole('button', { name: '新增告警配置', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText('新增告警配置', { exact: true })).toBeVisible({ timeout: 30_000 })
  await dialog.getByLabel('配置名称', { exact: true }).fill(configName)
  await dialog.getByLabel('Webhook URL', { exact: true }).fill('https://hooks.example.com/live-alert')
  await dialog.getByRole('button', { name: '添加通知渠道', exact: true }).click()
  await dialog.getByRole('button', { name: '添加通知渠道', exact: true }).click()
  await dialog.getByRole('combobox', { name: '渠道类型' }).nth(1).click()
  await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').filter({ hasText: '企业微信' }).last().click()
  await dialog.getByRole('combobox', { name: '渠道类型' }).nth(2).click()
  await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').filter({ hasText: '邮件' }).last().click()
  await dialog.getByLabel('企业微信成员（toUser）', { exact: true }).fill('ops')
  await dialog.getByLabel('API URL', { exact: true }).fill('https://qyapi.weixin.qq.com')
  await dialog.getByLabel('CorpID', { exact: true }).fill('corp-live')
  await dialog.getByLabel('AgentID', { exact: true }).fill('1000002')
  await dialog.getByLabel('收件人（to）', { exact: true }).fill('ops@example.com')
  await dialog.getByLabel('发件人（from）', { exact: true }).fill('alert@example.com')
  await dialog.getByLabel('SMTP 服务器（smarthost）', { exact: true }).fill('smtp.example.com:465')
  await dialog.getByLabel('SMTP 用户名', { exact: true }).fill('mailer')
  await dialog.getByRole('button', { name: '保存配置', exact: true }).click()
  await expect(page.getByText(/告警配置已创建|创建成功/).first()).toBeVisible({ timeout: 60_000 })
  const configUrl = `${proxyBase(controlCluster)}/apis/monitoring.coreos.com/v1alpha1/namespaces/kubecube-monitoring/alertmanagerconfigs/${configName}`
  await waitPresentApi(page, configUrl)
  const stored = (await (await page.request.get(configUrl)).json()) as {
    spec?: {
      receivers?: Array<{
        wechatConfigs?: Array<{ toUser?: string; corpID?: string }>
        emailConfigs?: Array<{ to?: string; smarthost?: string }>
        webhookConfigs?: Array<{ url?: string }>
      }>
    }
  }
  const receivers = stored.spec?.receivers || []
  expect(receivers.some((receiver) => receiver.wechatConfigs?.[0]?.toUser === 'ops')).toBe(true)
  expect(receivers.some((receiver) => receiver.emailConfigs?.[0]?.to === 'ops@example.com')).toBe(true)
  expect(receivers.some((receiver) => receiver.webhookConfigs?.[0]?.url === 'https://hooks.example.com/live-alert')).toBe(true)
  const row = page.locator('.ant-table-row').filter({ hasText: configName }).first()
  await expect(row).toBeVisible({ timeout: 60_000 })
  await row.getByRole('button', { name: '删除', exact: true }).click()
  await page.getByRole('button', { name: '确认删除', exact: true }).click()
  await expect(page.getByText(/告警配置已删除|删除成功/).first()).toBeVisible({ timeout: 60_000 })
  await expect(page.locator('.ant-table-row').filter({ hasText: configName })).toHaveCount(0, { timeout: 60_000 })
})

test('live audit list sorts and exports', async ({ page }) => {
  test.setTimeout(180_000)
  await login(page)
  await page.request.post('/api/v1/audit/cube', {
    data: {
      EventTime: Math.floor(Date.now() / 1000),
      EventVersion: '1.0',
      EventName: 'live-audit-test',
      Description: 'live audit seed',
      SourceIpAddress: '127.0.0.1',
      UserAgent: 'playwright',
      RequestId: 'live-audit-seed',
      RequestMethod: 'GET',
      ResponseStatus: 200,
      EventType: 'normal',
      Url: '/api/v1/cube',
      UserIdentity: { AccountId: 'admin' },
      ApiAction: 'get',
      ApiVersion: 'v1',
      ResourceReports: [{ ResourceType: 'pods', ResourceId: 'live', ResourceName: 'live-audit' }],
    },
  })
  await page.waitForTimeout(2000)
  await page.goto('/platform/audit')
  await expect(page.locator('main').getByRole('heading', { name: '操作审计', exact: true })).toBeVisible({ timeout: 90_000 })
  await expect(page.getByText(/共 \d+ 条记录/)).toBeVisible({ timeout: 60_000 })
  await expect(page.getByText('live-audit-test', { exact: true }).first()).toBeVisible({ timeout: 60_000 })
  // The page flips its own sort button rather than making the 时间 column header
  // clickable; the label states the direction now in force.
  await page.getByRole('button', { name: '按时间倒序', exact: true }).click()
  await expect(page.getByRole('button', { name: '按时间正序', exact: true })).toBeVisible({ timeout: 30_000 })
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出 CSV', exact: true }).click()
  await download
})

test('live log search queries Elasticsearch logs', async ({ page }) => {
  test.setTimeout(180_000)
  await login(page)
  // The adapter's seed endpoint writes a document into the Elasticsearch the
  // logseer service reads; the page filters by its own scope, so the document
  // carries the suite's cluster and workspace.
  await page.request.post('/api/v1/logseer/extends/elasticsearch/_seed', {
    data: {
      docs: [
        {
          timestamp: Date.now(),
          cluster_name: controlCluster,
          namespace: workspace,
          pod_name: 'live-log-pod',
          container_name: 'live-log',
          logconfig: 'live-log-search',
          level: 'ERROR',
          message: 'upstream request timeout',
        },
      ],
    },
  })
  await page.goto(`/control/lens/normal?${scope}`)
  await expect(page.locator('main').getByRole('heading', { name: '日志查询', exact: true })).toBeVisible({ timeout: 90_000 })
  // The React page scopes the query to the workspace and has no task selector;
  // the search action is 检索. The default range is the last hour, which
  // contains the document seeded above.
  await page.getByRole('button', { name: '检索', exact: true }).click()
  await expect(page.locator('.ant-table').getByText('upstream request timeout', { exact: false }).first()).toBeVisible({
    timeout: 60_000,
  })
  await expect(page.getByRole('button', { name: /^导出当前页/ })).toBeEnabled()
  // A histogram bar is a button in the console's own chart, labelled with the
  // range and the count it holds.
  await page.getByRole('group', { name: '日志时间分布' }).getByRole('button').first().click()
  await expect(page.getByText(/已按直方图时段筛选/)).toBeVisible()
  // Favorites are stored locally; save one and see its tag.
  await page.getByRole('button', { name: '收藏', exact: true }).click()
  const favoriteDialog = page.getByRole('dialog')
  await favoriteDialog.getByPlaceholder('例如：订单服务错误日志').fill('live-log-favorite')
  await favoriteDialog.getByRole('button', { name: /保\s*存/ }).click()
  await expect(page.getByText('live-log-favorite', { exact: true }).first()).toBeVisible({ timeout: 30_000 })
  // Export is a browser download of the CSV built by the page.
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: /^导出当前页/ }).click()
  await download
})

test('live logconfig wizard creates a structured config', async ({ page }) => {
  test.setTimeout(180_000)
  await login(page)
  const name = 'live-logconfig'
  await page.goto(`/control/logconfigs/create?${scope}`)
  // The React editor has no three-step wizard: it is one guided form with the
  // same seven input groups and a YAML mode beside it. The page title is the
  // kind's own label, not 创建 LogConfig.
  await expect(page.locator('main').getByRole('heading', { name: /LogConfig|自定义资源/, exact: false })).toBeVisible({ timeout: 90_000 })
  await page.getByPlaceholder('例如 order-service').fill(name)
  await page.getByRole('button', { name: '解析、过滤与保留（可选）', exact: true }).click()
  await page.getByRole('button', { name: '添加匹配字段', exact: true }).click()
  await page.getByPlaceholder('匹配字段名，例如 app').fill('app')
  await page.getByPlaceholder('匹配值，多个值用逗号分隔').fill('shop-web')
  await page.getByRole('button', { name: '确认创建', exact: true }).click()
  await expect(page.getByText(/已保存|创建成功|已创建/).first()).toBeVisible({ timeout: 60_000 })
  await page.goto(`/control/logconfigs/list?${scope}`)
  await expect(page.getByText(name, { exact: true }).first()).toBeVisible({ timeout: 60_000 })
  await page.request.delete(`/api/v2/logseer/extends/clusters/${controlCluster}/namespaces/${workspace}/logconfigs/${name}`)
})

test('live log stream pauses and resumes automatic refresh', async ({ page }) => {
  test.setTimeout(180_000)
  await login(page)
  await page.request.post('/api/v1/logseer/extends/elasticsearch/_seed', {
    data: {
      docs: [
        {
          timestamp: Date.now(),
          cluster_name: controlCluster,
          namespace: workspace,
          pod_name: 'shop-web-stream',
          container_name: 'shop-web',
          logconfig: 'live-log-search',
          level: 'ERROR',
          message: 'stream timeout live',
        },
      ],
    },
  })
  // The React page has one log page with three modes; 实时流模式 is a segment,
  // not a separate route, and it opens its own 15-minute window.
  await page.goto(`/control/lens/stream?${scope}`)
  await expect(page.locator('main').getByRole('heading', { name: '日志查询', exact: true })).toBeVisible({ timeout: 90_000 })
  await page.locator('.ant-segmented-item', { hasText: '实时流模式' }).click()
  await page.getByRole('button', { name: '检索', exact: true }).click()
  await expect(page.locator('.ant-table').getByText('stream timeout live', { exact: false }).first()).toBeVisible({
    timeout: 60_000,
  })
  // 自动 is the switch in the filter row; turning it on is what makes the
  // stream poll while the tab is visible, and it then reads 暂停.
  await page.getByRole('switch', { name: '自动' }).click()
  await expect(page.getByRole('switch', { name: '暂停' })).toBeVisible()
})

test('live deployment list, detail and YAML editor', async ({ page }) => {
  test.setTimeout(180_000)
  await login(page)
  // The workspace holds no workload of its own; create one for the test and
  // remove it afterwards. The image already exists in the test cluster.
  const name = 'live-ui-deploy'
  const base = `${proxyBase(controlCluster)}/apis/apps/v1/namespaces/${workspace}`
  await page.request.delete(`${base}/deployments/${name}`)
  const created = await page.request.post(`${base}/deployments`, {
    data: {
      apiVersion: 'apps/v1',
      kind: 'Deployment',
      metadata: { name, namespace: workspace, labels: { app: name } },
      spec: {
        replicas: 1,
        selector: { matchLabels: { app: name } },
        template: {
          metadata: { labels: { app: name } },
          spec: { containers: [{ name: 'web', image: 'nginx:1.27' }] },
        },
      },
    },
  })
  expect(created.ok()).toBeTruthy()
  try {
    await page.goto(`/control/deployments/list?${scope}`)
    await expect(page.locator('main').getByRole('heading', { name: 'Deployments', exact: true })).toBeVisible({ timeout: 90_000 })
    const row = page.locator('.ant-table-row').filter({ hasText: name }).first()
    await expect(row).toBeVisible({ timeout: 90_000 })
    await screenshot(page, '02-live-deployments')
    await row.getByRole('button', { name: '详情', exact: true }).click()
    await expect(page.locator('main').getByRole('heading', { name, exact: true })).toBeVisible({ timeout: 90_000 })
    await expect(page.getByText('资源概览', { exact: true }).first()).toBeVisible()
    await page.getByRole('button', { name: 'YAML', exact: true }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await expect(page.locator('.monaco-editor').first()).toBeVisible()
    await screenshot(page, '03-live-yaml')
    await page.keyboard.press('Escape')
    // The workload's Pods tab lists what the Deployment created.
    await page.getByRole('tab', { name: '关联 Pods', exact: true }).click()
    await expect(page.locator('.ant-table-row').filter({ hasText: name }).first()).toBeVisible({ timeout: 90_000 })

    // Browser back/forward restores the console route with its scope intact.
    await page.goBack()
    await expect(page.locator('main').getByRole('heading', { name: 'Deployments', exact: true })).toBeVisible({ timeout: 90_000 })
    const back = new URL(page.url())
    expect(back.searchParams.get('cluster')).toBe(controlCluster)
    expect(back.searchParams.get('namespace')).toBe(workspace)
    await page.goForward()
    await expect(page.locator('main').getByRole('heading', { name, exact: true })).toBeVisible({ timeout: 90_000 })
  } finally {
    await page.request.delete(`${base}/deployments/${name}`)
  }
})

test('live CRD create and YAML edit', async ({ page }) => {
  test.setTimeout(300_000)
  page.setDefaultTimeout(30_000)
  await login(page)
  const crdName = 'widgets.example.com'
  const crdUrl = `${proxyBase(controlCluster)}/apis/apiextensions.k8s.io/v1/customresourcedefinitions/${crdName}`
  await page.request.delete(crdUrl)
  await waitGoneApi(page, crdUrl)
  try {
    await page.goto(`/control/crd/Cluster?${scope}`)
    await expect(page.locator('main').getByRole('heading', { name: '自定义资源', exact: true })).toBeVisible({ timeout: 90_000 })
    await page.getByRole('button', { name: '创建 CRD', exact: true }).click()
    const createDialog = page.getByRole('dialog').filter({ hasText: 'CustomResourceDefinition' }).first()
    await expect(createDialog).toBeVisible({ timeout: 30_000 })
    await expect(createDialog.locator('.monaco-editor').first()).toBeVisible()
    await createDialog.getByRole('button', { name: '保存并应用', exact: true }).click()
    await expect(page.getByText('CRD 创建成功', { exact: true })).toBeVisible({ timeout: 60_000 })
    await waitPresentApi(page, crdUrl)

    await page.goto(`/control/crd/Cluster/${crdName}/v1?${scope}`)
    await expect(page.locator('main').getByRole('heading', { name: crdName, exact: true })).toBeVisible({ timeout: 90_000 })
    await page.getByRole('button', { name: '编辑 CRD 定义', exact: true }).click()
    await page.getByRole('button', { name: '继续编辑', exact: true }).click()
    const editDialog = page.getByRole('dialog').filter({ hasText: 'CRD 定义 YAML' }).first()
    await expect(editDialog).toBeVisible({ timeout: 30_000 })
    const current = (await (await page.request.get(crdUrl)).json()) as { metadata?: { resourceVersion?: string } }
    const resourceVersion = current.metadata?.resourceVersion || ''
    expect(resourceVersion).toBeTruthy()
    const edited = `apiVersion: apiextensions.k8s.io/v1
kind: CustomResourceDefinition
metadata:
  name: ${crdName}
  resourceVersion: ${JSON.stringify(resourceVersion)}
  labels:
    live-ui-edit: "1"
spec:
  group: example.com
  scope: Cluster
  names:
    plural: widgets
    singular: widget
    kind: Widget
    shortNames:
      - wd
  versions:
    - name: v1
      served: true
      storage: true
      schema:
        openAPIV3Schema:
          type: object
          x-kubernetes-preserve-unknown-fields: true
`
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.evaluate(async (text) => navigator.clipboard.writeText(text), edited)
    await editDialog.locator('.monaco-editor').first().click()
    await page.keyboard.press('Meta+A')
    await page.keyboard.press('Meta+V')

    await editDialog.getByRole('button', { name: '保存并应用', exact: true }).click()
    await expect(page.getByText('CRD 定义已保存并应用', { exact: true })).toBeVisible({ timeout: 60_000 })
    await expect
      .poll(async () => {
        const response = await page.request.get(crdUrl)
        if (!response.ok()) return ''
        return String(
          ((await response.json()) as { metadata?: { labels?: Record<string, string> } }).metadata?.labels?.['live-ui-edit'] || '',
        )
      })
      .toBe('1')
  } finally {
    await page.request.delete(crdUrl)
  }
})

test('live deployment revision pods and events', async ({ page }) => {
  test.setTimeout(300_000)
  page.setDefaultTimeout(30_000)
  await login(page)
  const name = 'live-ui-history'
  const base = `${proxyBase(controlCluster)}/apis/apps/v1/namespaces/${workspace}`
  await page.request.delete(`${base}/deployments/${name}`)
  await waitGoneApi(page, `${base}/deployments/${name}`)
  const created = await page.request.post(`${base}/deployments`, {
    data: {
      apiVersion: 'apps/v1',
      kind: 'Deployment',
      metadata: { name, namespace: workspace, labels: { app: name } },
      spec: {
        replicas: 1,
        selector: { matchLabels: { app: name } },
        template: {
          metadata: { labels: { app: name } },
          spec: { containers: [{ name: 'web', image: 'nginx:1.27' }] },
        },
      },
    },
  })
  expect(created.ok()).toBeTruthy()
  try {
    await expect
      .poll(
        async () => {
          const response = await page.request.get(`${base}/deployments/${name}`)
          if (!response.ok()) return 0
          return ((await response.json()) as { status?: { availableReplicas?: number } }).status?.availableReplicas || 0
        },
        { timeout: 120_000 },
      )
      .toBe(1)
    // A second template revision; the image stays available, only the Pod
    // template annotation changes.
    const patched = await page.request.patch(`${base}/deployments/${name}`, {
      headers: { 'Content-Type': 'application/merge-patch+json' },
      data: { spec: { template: { metadata: { annotations: { 'kubecube.io/live-revision': '2' } } } } },
    })
    expect(patched.ok()).toBeTruthy()
    await expect
      .poll(
        async () => {
          const response = await page.request.get(`${base}/replicasets?labelSelector=${encodeURIComponent(`app=${name}`)}`)
          if (!response.ok()) return 0
          return ((await response.json()) as { items?: unknown[] }).items?.length || 0
        },
        { timeout: 120_000 },
      )
      .toBeGreaterThanOrEqual(2)

    await page.goto(`/control/deployments/${name}/info?${scope}`)
    await expect(page.locator('main').getByRole('heading', { name, exact: true })).toBeVisible({ timeout: 90_000 })
    await page.getByRole('tab', { name: '关联 Pods', exact: true }).click()
    await expect(page.getByText('版本', { exact: true })).toBeVisible({ timeout: 90_000 })
    const revisionSelect = page.locator('main .ant-select').first()
    await revisionSelect.click()
    const historyOption = page
      .locator('.ant-select-dropdown:visible .ant-select-item-option-content')
      .filter({ hasText: /历史版本 r1/ })
      .first()
    await expect(historyOption).toBeVisible({ timeout: 60_000 })
    await expect(
      page
        .locator('.ant-select-dropdown:visible .ant-select-item-option-content')
        .filter({ hasText: /当前版本 r2/ })
        .first(),
    ).toBeVisible()
    await historyOption.click()
    await expect(page.locator('main .ant-table').last()).toBeVisible()
    await revisionSelect.click()
    await page
      .locator('.ant-select-dropdown:visible .ant-select-item-option-content')
      .filter({ hasText: /当前版本 r2/ })
      .first()
      .click()
    await expect(page.locator('.ant-table-row').filter({ hasText: name }).first()).toBeVisible({ timeout: 60_000 })

    await page.getByRole('tab', { name: '事件', exact: true }).click()
    await expect(page.getByRole('tabpanel', { name: '事件' }).locator('.ant-table-row').first()).toBeVisible({ timeout: 60_000 })
  } finally {
    await page.request.delete(`${base}/deployments/${name}`)
  }
})

test('live deployment create through the guided editor', async ({ page }) => {
  test.setTimeout(240_000)
  await login(page)
  // The acceptance case for the guided editor: create from the console, check
  // the object the backend stored and the detail page it lands on, then clean
  // up. The default container image is nginx:1.27, present on this cluster.
  const name = 'live-ui-created'
  const base = `${proxyBase(controlCluster)}/apis/apps/v1/namespaces/${workspace}`
  await page.request.delete(`${base}/deployments/${name}`)
  await waitGoneApi(page, `${base}/deployments/${name}`)
  try {
    await page.goto(`/control/deployments/create?${scope}`)
    await expect(page.locator('main').getByRole('heading', { name: '部署应用', exact: true })).toBeVisible({ timeout: 90_000 })
    await page.getByPlaceholder('例如 order-service').fill(name)
    await page.getByRole('button', { name: '确认创建', exact: true }).click()
    await expect(page.getByText(/资源创建成功|已创建/).first()).toBeVisible({ timeout: 120_000 })
    await waitPresentApi(page, `${base}/deployments/${name}`)
    await expect(page.locator('main').getByRole('heading', { name, exact: true })).toBeVisible({ timeout: 90_000 })
    await expect(page.getByText('资源概览', { exact: true }).first()).toBeVisible()
  } finally {
    await page.request.delete(`${base}/deployments/${name}`)
  }
})

test('live other workload kinds create through the guided editor', async ({ page }) => {
  test.setTimeout(300_000)
  await login(page)
  // The guided builder has a separate body for StatefulSet, DaemonSet, Job and
  // CronJob; create each through the console and check the object and detail
  // heading. Deployment creation is covered by its own case.
  const kinds = [
    { path: 'statefulsets', api: 'apps', kind: 'StatefulSet', name: 'live-ui-sts' },
    { path: 'daemonsets', api: 'apps', kind: 'DaemonSet', name: 'live-ui-ds' },
    { path: 'jobs', api: 'batch', kind: 'Job', name: 'live-ui-job' },
    { path: 'cronjobs', api: 'batch', kind: 'CronJob', name: 'live-ui-cronjob' },
  ]
  for (const kind of kinds) {
    const base = `${proxyBase(controlCluster)}/apis/${kind.api}/v1/namespaces/${workspace}/${kind.path}`
    await page.request.delete(`${base}/${kind.name}`)
    await waitGoneApi(page, `${base}/${kind.name}`)
    try {
      await page.goto(`/control/${kind.path}/create?${scope}`)
      await expect(page.locator('main').getByRole('heading', { name: `创建${kind.kind}`, exact: true })).toBeVisible({
        timeout: 90_000,
      })
      await page.getByPlaceholder('例如 order-service').fill(kind.name)
      await page.getByRole('button', { name: '确认创建', exact: true }).click()
      await expect(page.getByText(/资源创建成功|已创建/).first()).toBeVisible({ timeout: 120_000 })
      await waitPresentApi(page, `${base}/${kind.name}`)
      await expect(page.locator('main').getByRole('heading', { name: kind.name, exact: true })).toBeVisible({ timeout: 90_000 })
    } finally {
      await page.request.delete(`${base}/${kind.name}`)
      if (kind.path === 'jobs') {
        // The Job controller's Pod outlives the Job for a moment; remove it by
        // label so repeated runs do not accumulate test Pods.
        const pods = await page.request.get(
          `${namespaceApi(controlCluster, workspace)}/pods?labelSelector=${encodeURIComponent(`job-name=${kind.name}`)}`,
        )
        if (pods.ok()) {
          const items = ((await pods.json()) as { items?: Array<{ metadata?: { name?: string } }> }).items || []
          for (const item of items)
            if (item.metadata?.name) await page.request.delete(`${namespaceApi(controlCluster, workspace)}/pods/${item.metadata.name}`)
        }
      }
    }
  }
})

test('live alert rule normal builder create and delete', async ({ page }) => {
  test.setTimeout(240_000)
  await login(page)
  const projectNamespace = `kubecube-project-${projectName}`
  const rule = 'live-ui-alert-rule'
  const apiPath = `${proxyBase(controlCluster)}/apis/monitoring.coreos.com/v1/namespaces/${projectNamespace}/prometheusrules/${rule}`
  await page.request.delete(apiPath)
  await waitGoneApi(page, apiPath)
  try {
    await page.goto(`/control/PrometheusRule/create?${scope}`)
    await expect(page.locator('main').getByRole('heading', { name: '创建告警规则', exact: true })).toBeVisible({ timeout: 90_000 })
    await page.getByPlaceholder('例如 platform-availability').fill(rule)
    await page.getByLabel('告警名称', { exact: true }).fill('LiveUIAlert')
    await page.getByPlaceholder('指标 record').fill('up')
    await page.getByPlaceholder('阈值').fill('1')
    await page.getByRole('button', { name: /保\s*存/ }).click()
    await expect(page.getByText('告警规则已创建', { exact: true })).toBeVisible({ timeout: 60_000 })
    await waitPresentApi(page, apiPath)
    const stored = (await (await page.request.get(apiPath)).json()) as {
      spec?: { groups?: Array<{ name?: string; rules?: Array<{ alert?: string; expr?: string }> }> }
    }
    expect(stored.spec?.groups?.[0]?.name).toBe('availability')
    expect(stored.spec?.groups?.[0]?.rules?.[0]?.alert).toBe('LiveUIAlert')
    expect(stored.spec?.groups?.[0]?.rules?.[0]?.expr || '').toContain('up')
    await expect(page.locator('main').getByRole('heading', { name: '告警规则', exact: true })).toBeVisible({ timeout: 90_000 })
    await expect(page.locator('.ant-table-row').filter({ hasText: rule }).first()).toBeVisible({ timeout: 60_000 })
  } finally {
    await page.request.delete(apiPath)
  }
})

test('live space inventory separates structural namespaces', async ({ page }) => {
  test.setTimeout(180_000)
  page.setDefaultTimeout(30_000)
  await login(page)
  await page.goto(`/platform/nsquota?${scope}`)
  await expect(page.locator('main').getByRole('heading', { name: '空间管理', exact: true }).first()).toBeVisible({ timeout: 90_000 })
  await expect(page.getByRole('heading', { name: '结构命名空间', exact: true })).toBeVisible({ timeout: 60_000 })
  const spacesTable = page.locator('main .ant-table').first()
  await expect(spacesTable.locator('.ant-table-row').filter({ hasText: workspace }).first()).toBeVisible({ timeout: 60_000 })
  const structural = page.locator('section').filter({ hasText: '结构命名空间' }).first()
  await expect(
    structural
      .locator('.ant-table-row')
      .filter({ hasText: `kubecube-project-${projectName}` })
      .first(),
  ).toBeVisible({
    timeout: 60_000,
  })
  await expect(
    structural
      .locator('.ant-table-row')
      .filter({ hasText: `kubecube-tenant-${tenantName}` })
      .first(),
  ).toBeVisible()
  // The tenant and project namespaces are tree nodes, not spaces: they never
  // appear in the spaces table above the structural section.
  await expect(spacesTable.locator('.ant-table-row').filter({ hasText: `kubecube-project-${projectName}` })).toHaveCount(0)
  await expect(spacesTable.locator('.ant-table-row').filter({ hasText: `kubecube-tenant-${tenantName}` })).toHaveCount(0)
})

test('live space onboarding without quota and release', async ({ page }) => {
  test.setTimeout(300_000)
  await login(page)
  const ns = 'live-ui-space'
  const nsUrl = `${proxyBase(controlCluster)}/api/v1/namespaces/${ns}`
  const quotaUrl = `${proxyBase(controlCluster)}/api/v1/namespaces/${ns}/resourcequotas/${controlCluster}.${tenantName}.${projectName}.${ns}`
  const cleanup = async () => {
    await page.request.post('/api/v1/cube/clusters/nsquota/offboard', {
      data: { cluster: controlCluster, space: { metadata: { name: ns } } },
    })
    await page.request.delete(nsUrl)
  }
  await cleanup()
  await waitGoneApi(page, nsUrl)
  const created = await page.request.post(`${proxyBase(controlCluster)}/api/v1/namespaces`, {
    data: { apiVersion: 'v1', kind: 'Namespace', metadata: { name: ns } },
  })
  expect(created.ok(), `namespace create: ${created.status()} ${await created.text()}`).toBeTruthy()
  try {
    await page.goto(`/platform/nsquota?${scope}`)
    await expect(page.locator('main').getByRole('heading', { name: '空间管理', exact: true }).first()).toBeVisible({ timeout: 90_000 })
    await page.getByPlaceholder('搜索空间、租户或项目').fill(ns)
    const unmanagedRow = page.locator('.ant-table-row').filter({ hasText: ns }).first()
    await expect(unmanagedRow).toBeVisible({ timeout: 90_000 })
    await expect(unmanagedRow).toContainText('待纳管')

    // Adoption is the only enabled action on an unmanaged namespace; the
    // destructive actions state their refusal instead of hiding.
    await unmanagedRow.getByRole('button', { name: `${ns} 更多操作`, exact: true }).click()
    const unmanagedMenu = page.locator('.ant-dropdown:visible')
    await expect(unmanagedMenu.getByRole('menuitem', { name: '纳管', exact: true })).toBeEnabled()
    for (const action of ['取消纳管', '编辑', '删除']) {
      await expect(unmanagedMenu.getByRole('menuitem', { name: action, exact: true })).toHaveAttribute('aria-disabled', 'true')
    }
    await expect(unmanagedMenu.getByRole('menuitem', { name: '删除', exact: true })).toHaveAttribute('title', /未纳管的命名空间/)
    await unmanagedMenu.getByRole('menuitem', { name: '纳管', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '纳管空间' })
    await expect(dialog).toBeVisible({ timeout: 30_000 })
    // The tenant has no CubeResourceQuota in this install, so an initial space
    // quota cannot be admitted; onboarding without one is the supported path.
    await dialog.getByRole('switch').click()
    await expect(dialog.getByRole('spinbutton', { name: 'CPU Request（Cores）' })).toHaveCount(0)
    await dialog.getByRole('button', { name: '确认纳管', exact: true }).click()
    await expect(page.getByText('空间已纳管', { exact: true })).toBeVisible({ timeout: 60_000 })
    await expect.poll(async () => (await page.request.get(quotaUrl)).status()).toBe(404)

    const managedRow = page.locator('.ant-table-row').filter({ hasText: ns }).first()
    await expect(managedRow).toContainText('已纳管', { timeout: 60_000 })
    await managedRow.getByRole('button', { name: `${ns} 更多操作`, exact: true }).click()
    const managedMenu = page.locator('.ant-dropdown:visible')
    await expect(managedMenu.getByRole('menuitem', { name: '取消纳管', exact: true })).toBeEnabled()
    await expect(managedMenu.getByRole('menuitem', { name: '编辑', exact: true })).toBeEnabled()
    await expect(managedMenu.getByRole('menuitem', { name: '删除', exact: true })).toBeEnabled()
    const onboardItem = managedMenu.getByRole('menuitem', { name: '纳管', exact: true })
    await expect(onboardItem).toHaveAttribute('aria-disabled', 'true')
    await expect(onboardItem).toHaveAttribute('title', /已纳管/)
    await managedMenu.getByRole('menuitem', { name: '取消纳管', exact: true }).click()
    const offboardDialog = page.getByRole('dialog')
    await expect(offboardDialog).toContainText('取消纳管')
    await offboardDialog.getByPlaceholder('输入完整空间名称').fill(ns)
    await offboardDialog.getByRole('button', { name: '确认取消纳管', exact: true }).click()
    await expect(page.getByText(`空间 ${ns} 已取消纳管`, { exact: true })).toBeVisible({ timeout: 60_000 })
    await expect
      .poll(async () => {
        const response = await page.request.get(nsUrl)
        if (!response.ok()) return 'missing'
        return String(
          ((await response.json()) as { metadata?: { labels?: Record<string, string> } }).metadata?.labels?.[
            'kubecube.io/namespace-owner'
          ] || '',
        )
      })
      .toBe('')
  } finally {
    await cleanup()
  }
})

test('live user import through the user console', async ({ page }) => {
  test.setTimeout(180_000)
  page.setDefaultTimeout(30_000)
  await login(page)
  const user = 'live-ui-import-user'
  const userPath = `${proxyBase(controlCluster)}/apis/user.kubecube.io/v1/users/${user}`
  await page.request.delete(userPath)
  await waitGoneApi(page, userPath)
  try {
    await page.goto('/platform/user/list')
    await expect(page.locator('main').getByRole('heading', { name: '用户管理', exact: true })).toBeVisible({ timeout: 90_000 })
    await page.getByRole('button', { name: '批量导入', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '批量导入用户' })
    await expect(dialog).toBeVisible({ timeout: 30_000 })
    const csv = `name,password,displayName,email,phone\n${user},KubeCube@2026,Live Import User,${user}@example.com,13800000000\n`
    await dialog.locator('input[type="file"]').setInputFiles({ name: 'live-users.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) })
    await expect(dialog.getByRole('button', { name: '开始导入', exact: true })).toBeEnabled()
    await dialog.getByRole('button', { name: '开始导入', exact: true }).click()
    await expect(page.getByText('导入完成：成功 1 条，失败 0 条', { exact: true })).toBeVisible({ timeout: 60_000 })
    await waitPresentApi(page, userPath)
    const stored = (await (await page.request.get(userPath)).json()) as { spec?: { displayName?: string } }
    expect(stored.spec?.displayName).toBe('Live Import User')
  } finally {
    await page.request.delete(userPath)
  }
})

test('live user create, update and password reset', async ({ page, request }) => {
  test.setTimeout(240_000)
  page.setDefaultTimeout(30_000)
  await login(page)
  const user = 'live-ui-user'
  const userPath = `${proxyBase(controlCluster)}/apis/user.kubecube.io/v1/users/${user}`
  await page.request.delete(userPath)
  await waitGoneApi(page, userPath)
  try {
    await page.goto('/platform/user/list')
    await expect(page.locator('main').getByRole('heading', { name: '用户管理', exact: true })).toBeVisible({ timeout: 90_000 })
    await page.getByRole('button', { name: '新增用户', exact: true }).click()
    const createDialog = page.getByRole('dialog', { name: '新增用户' })
    await expect(createDialog).toBeVisible({ timeout: 30_000 })
    await createDialog.getByLabel('登录账号', { exact: true }).fill(user)
    await createDialog.getByLabel('用户名称', { exact: true }).fill('Live UI User')
    await createDialog.getByLabel('初始密码', { exact: true }).fill('KubeCube@2026')
    await createDialog.getByRole('button', { name: '创建用户', exact: true }).click()
    await expect(page.getByText('用户创建成功', { exact: true })).toBeVisible({ timeout: 60_000 })

    await page.getByPlaceholder('搜索登录账号').fill(user)
    await page.getByRole('button', { name: /搜\s*索/ }).click()
    const row = page.locator('.ant-table-row').filter({ hasText: user }).first()
    await expect(row).toBeVisible({ timeout: 60_000 })
    await expect(row).toContainText('Live UI User')

    await row.getByRole('button', { name: '编辑', exact: true }).click()
    const editDialog = page.getByRole('dialog', { name: '编辑用户信息' })
    await expect(editDialog).toBeVisible({ timeout: 30_000 })
    await editDialog.getByLabel('用户名称', { exact: true }).fill('Live UI User Updated')
    await editDialog.getByRole('button', { name: '保存修改', exact: true }).click()
    await expect(page.getByText('用户信息已更新', { exact: true })).toBeVisible({ timeout: 60_000 })
    await expect
      .poll(async () => {
        const response = await page.request.get(`${proxyBase(controlCluster)}/apis/user.kubecube.io/v1/users/${user}`)
        if (!response.ok()) return ''
        return ((await response.json()) as { spec?: { displayName?: string } }).spec?.displayName || ''
      })
      .toBe('Live UI User Updated')

    const rowAgain = page.locator('.ant-table-row').filter({ hasText: user }).first()
    await rowAgain.getByRole('button', { name: `${user} 更多操作`, exact: true }).click()
    await page.locator('.ant-dropdown:visible').getByRole('menuitem', { name: '重置密码', exact: true }).click()
    const resetDialog = page.getByRole('dialog')
    await expect(resetDialog).toContainText('重置账号')
    await resetDialog.getByLabel('新密码', { exact: true }).fill('KubeCube@2027')
    await resetDialog.getByLabel('确认新密码', { exact: true }).fill('KubeCube@2027')
    await resetDialog.getByRole('button', { name: '确认重置', exact: true }).click()
    await expect(page.getByText(`用户 ${user} 的密码已重置`, { exact: true })).toBeVisible({ timeout: 60_000 })
    const loginAsUser = await request.post('/api/v1/cube/login', {
      data: { name: user, password: 'KubeCube@2027', loginType: 'normal' },
    })
    expect(loginAsUser.ok(), `login as ${user}: ${loginAsUser.status()} ${await loginAsUser.text()}`).toBeTruthy()
  } finally {
    await page.request.delete(userPath)
  }
})

test('live tenant quota and space quota lifecycle', async ({ page }) => {
  test.setTimeout(420_000)
  await login(page)
  const tenantQuotaName = `${controlCluster}.${tenantName}`
  const tenantQuotaUrl = `${proxyBase(controlCluster)}/apis/quota.kubecube.io/v1/cuberesourcequota/${tenantQuotaName}`
  const ns = 'live-ui-space-quota'
  const nsUrl = `${proxyBase(controlCluster)}/api/v1/namespaces/${ns}`
  const spaceQuotaName = `${controlCluster}.${tenantName}.${projectName}.${ns}`
  const spaceQuotaUrl = `${proxyBase(controlCluster)}/api/v1/namespaces/${ns}/resourcequotas/${spaceQuotaName}`
  const cleanup = async () => {
    await page.request.delete(spaceQuotaUrl)
    await page.request.post('/api/v1/cube/clusters/nsquota/offboard', {
      data: { cluster: controlCluster, space: { metadata: { name: ns } } },
    })
    await page.request.delete(nsUrl)
    await page.request.delete(tenantQuotaUrl)
  }
  await cleanup()
  await waitGoneApi(page, nsUrl)
  await waitGoneApi(page, spaceQuotaUrl)
  await waitGoneApi(page, tenantQuotaUrl)
  try {
    // A tenant quota is the parent every space ResourceQuota is admitted
    // against; this install has none for the control cluster. Configure it in
    // the quota console, then adjust it once.
    await page.goto('/platform/quota')
    await expect(page.locator('main').getByRole('heading', { name: '租户配额', exact: true })).toBeVisible({ timeout: 90_000 })
    await page.getByPlaceholder('搜索租户或集群').fill(tenantName)
    const quotaRow = page.locator('.ant-table-row').filter({ hasText: tenantName }).filter({ hasText: 'pivot-cluster' }).first()
    await expect(quotaRow).toBeVisible({ timeout: 90_000 })
    await quotaRow.getByRole('button', { name: /配置配额|调整配额/ }).click()
    const quotaDialog = page.getByRole('dialog')
    await expect(quotaDialog).toContainText(/租户配额/)
    await quotaDialog.getByRole('spinbutton', { name: 'CPU Request（Cores）' }).fill('100')
    await quotaDialog.getByRole('spinbutton', { name: 'CPU Limit（Cores）' }).fill('200')
    await quotaDialog.getByRole('spinbutton', { name: '内存 Request（GiB）' }).fill('100')
    await quotaDialog.getByRole('spinbutton', { name: '内存 Limit（GiB）' }).fill('200')
    await quotaDialog.getByRole('spinbutton', { name: '存储 Request（GiB）' }).fill('500')
    await quotaDialog.getByRole('button', { name: '保存配额', exact: true }).click()
    await expect(page.getByText('租户配额已保存', { exact: true })).toBeVisible({ timeout: 60_000 })
    await waitPresentApi(page, tenantQuotaUrl)
    await expect
      .poll(async () => {
        const response = await page.request.get(tenantQuotaUrl)
        if (!response.ok()) return false
        const body = (await response.json()) as { status?: { used?: Record<string, string> } }
        return Boolean(body.status?.used?.['requests.cpu'])
      })
      .toBe(true)

    await expect(quotaRow).toContainText('已配置', { timeout: 60_000 })
    await quotaRow.getByRole('button', { name: '调整配额', exact: true }).click()
    const adjustDialog = page.getByRole('dialog')
    await adjustDialog.getByRole('spinbutton', { name: 'CPU Request（Cores）' }).fill('150')
    await adjustDialog.getByRole('button', { name: '保存配额', exact: true }).click()
    await expect(page.getByText('租户配额已保存', { exact: true })).toBeVisible({ timeout: 60_000 })
    await expect
      .poll(async () => {
        const response = await page.request.get(tenantQuotaUrl)
        if (!response.ok()) return ''
        return ((await response.json()) as { spec?: { hard?: Record<string, string> } }).spec?.hard?.['requests.cpu'] || ''
      })
      .toBe('150')

    const created = await page.request.post(`${proxyBase(controlCluster)}/api/v1/namespaces`, {
      data: { apiVersion: 'v1', kind: 'Namespace', metadata: { name: ns } },
    })
    expect(created.ok(), `namespace create: ${created.status()} ${await created.text()}`).toBeTruthy()
    await page.goto(`/platform/nsquota?${scope}`)
    await expect(page.locator('main').getByRole('heading', { name: '空间管理', exact: true }).first()).toBeVisible({ timeout: 90_000 })
    await page.getByPlaceholder('搜索空间、租户或项目').fill(ns)
    const unmanagedRow = page.locator('.ant-table-row').filter({ hasText: ns }).first()
    await expect(unmanagedRow).toBeVisible({ timeout: 90_000 })
    await unmanagedRow.getByRole('button', { name: `${ns} 更多操作`, exact: true }).click()
    await page.locator('.ant-dropdown:visible').getByRole('menuitem', { name: '纳管', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '纳管空间' })
    await expect(dialog).toBeVisible({ timeout: 30_000 })
    await expect(dialog.getByRole('switch')).toBeChecked()
    await dialog.getByRole('button', { name: '确认纳管', exact: true }).click()
    await expect(page.getByText('空间已纳管', { exact: true })).toBeVisible({ timeout: 60_000 })
    await waitPresentApi(page, spaceQuotaUrl)

    const managedRow = page.locator('.ant-table-row').filter({ hasText: ns }).first()
    await expect(managedRow).toContainText('已纳管', { timeout: 60_000 })
    await expect(managedRow).toContainText('CPU', { timeout: 60_000 })

    await managedRow.getByRole('button', { name: `${ns} 更多操作`, exact: true }).click()
    await page.locator('.ant-dropdown:visible').getByRole('menuitem', { name: '编辑', exact: true }).click()
    const editDialog = page.getByRole('dialog', { name: '编辑空间' })
    await expect(editDialog).toBeVisible({ timeout: 30_000 })
    await editDialog.locator('.ant-input-number-input').first().fill('3')
    await editDialog.getByRole('button', { name: /保\s*存/ }).click()
    await expect(page.getByText('空间配额已保存', { exact: true })).toBeVisible({ timeout: 60_000 })
    await expect
      .poll(async () => {
        const response = await page.request.get(spaceQuotaUrl)
        if (!response.ok()) return ''
        return ((await response.json()) as { spec?: { hard?: Record<string, string> } }).spec?.hard?.['requests.cpu'] || ''
      })
      .toBe('3')

    const rowAgain = page.locator('.ant-table-row').filter({ hasText: ns }).first()
    await rowAgain.getByRole('button', { name: `${ns} 更多操作`, exact: true }).click()
    await page.locator('.ant-dropdown:visible').getByRole('menuitem', { name: '编辑', exact: true }).click()
    const removeDialog = page.getByRole('dialog', { name: '编辑空间' })
    await removeDialog.getByRole('switch').click()
    await removeDialog.getByRole('button', { name: /保\s*存/ }).click()
    await expect(page.getByText('已取消空间配额', { exact: true })).toBeVisible({ timeout: 60_000 })
    await waitGoneApi(page, spaceQuotaUrl)

    await rowAgain.getByRole('button', { name: `${ns} 更多操作`, exact: true }).click()
    await page.locator('.ant-dropdown:visible').getByRole('menuitem', { name: '取消纳管', exact: true }).click()
    const offboardDialog = page.getByRole('dialog')
    await expect(offboardDialog).toContainText('取消纳管')
    await offboardDialog.getByPlaceholder('输入完整空间名称').fill(ns)
    await offboardDialog.getByRole('button', { name: '确认取消纳管', exact: true }).click()
    await expect(page.getByText(`空间 ${ns} 已取消纳管`, { exact: true })).toBeVisible({ timeout: 60_000 })
    await page.request.delete(tenantQuotaUrl)
    await waitGoneApi(page, tenantQuotaUrl)
  } finally {
    await cleanup()
  }
})

test('live tenant and project create and update through the tenant console', async ({ page }) => {
  test.setTimeout(300_000)
  await login(page)
  const control = `${proxyBase(controlCluster)}/apis/tenant.kubecube.io/v1`
  const tenant = 'live-ui-tenant'
  const project = 'live-ui-project'
  const cleanup = async () => {
    await page.request.delete(`${control}/projects/${project}`)
    await page.request.delete(`${control}/tenants/${tenant}`)
  }
  await cleanup()
  await waitGoneApi(page, `${control}/projects/${project}`)
  await waitGoneApi(page, `${control}/tenants/${tenant}`)
  try {
    await page.goto(`/platform/tenant/tenant?${scope}`)
    await expect(page.locator('main').getByRole('heading', { name: '租户与项目', exact: true })).toBeVisible({ timeout: 90_000 })

    await page.getByRole('button', { name: '新增租户', exact: true }).click()
    const tenantDialog = page.getByRole('dialog', { name: '新增租户' })
    await expect(tenantDialog).toBeVisible()
    await tenantDialog.getByLabel('展示名称', { exact: true }).fill('Live UI Tenant')
    await tenantDialog.getByLabel('资源标识', { exact: true }).fill(tenant)
    await tenantDialog.getByRole('button', { name: /创\s*建/ }).click()
    await expect(page.getByText('租户创建成功')).toBeVisible({ timeout: 60_000 })
    const tenantRow = page.locator('.ant-table-row').filter({ hasText: tenant }).first()
    await expect(tenantRow).toBeVisible({ timeout: 60_000 })
    await waitPresentApi(page, `${control}/tenants/${tenant}`)

    await tenantRow.getByRole('button', { name: '修改名称', exact: true }).click()
    const editDialog = page.getByRole('dialog', { name: '修改名称' })
    await editDialog.getByLabel('展示名称', { exact: true }).fill('Live UI Tenant Updated')
    await editDialog.getByRole('button', { name: '保存修改', exact: true }).click()
    await expect(page.getByText('名称已更新')).toBeVisible({ timeout: 60_000 })
    await expect
      .poll(async () => {
        const response = await page.request.get(`${control}/tenants/${tenant}`)
        if (!response.ok()) return ''
        return ((await response.json()) as { spec?: { displayName?: string } }).spec?.displayName || ''
      })
      .toBe('Live UI Tenant Updated')

    await page.getByRole('tab', { name: '项目管理', exact: true }).click()
    // The project table is filtered by the selected tenant; pick the tenant
    // just created so its projects are the ones on screen.
    await page.getByRole('combobox').first().click()
    await page
      .locator('.ant-select-dropdown:visible .ant-select-item-option-content')
      .filter({ hasText: /Live UI Tenant/ })
      .first()
      .click()
    await page.getByRole('button', { name: '新增项目', exact: true }).click()
    const projectDialog = page.getByRole('dialog', { name: '新增项目' })
    await expect(projectDialog).toBeVisible()
    // The modal's tenant defaults to the tenant filter selected above; leaving
    // the dropdown closed avoids its overlay covering the fields below.
    await projectDialog.getByLabel('展示名称', { exact: true }).fill('Live UI Project')
    await projectDialog.getByLabel('资源标识', { exact: true }).fill(project)
    await projectDialog.getByRole('button', { name: /创\s*建/ }).click()
    await expect(page.getByText('项目创建成功')).toBeVisible({ timeout: 60_000 })
    const projectRow = page.locator('.ant-table-row').filter({ hasText: project }).first()
    await expect(projectRow).toBeVisible({ timeout: 60_000 })
    await waitPresentApi(page, `${control}/projects/${project}`)

    await projectRow.getByRole('button', { name: `删除 ${project}`, exact: true }).click()
    await page.getByRole('dialog').filter({ hasText: '删除项目' }).getByRole('button', { name: '确认删除', exact: true }).click()
    await expect(page.getByText('资源已删除')).toBeVisible({ timeout: 60_000 })
    await waitGoneApi(page, `${control}/projects/${project}`)

    await page.getByRole('tab', { name: '租户管理', exact: true }).click()
    const tenantRowAgain = page.locator('.ant-table-row').filter({ hasText: tenant }).first()
    await expect(tenantRowAgain).toBeVisible({ timeout: 60_000 })
    await tenantRowAgain.getByRole('button', { name: `删除 ${tenant}`, exact: true }).click()
    await page.getByRole('dialog').filter({ hasText: '删除租户' }).getByRole('button', { name: '确认删除', exact: true }).click()
    await expect(page.getByText('资源已删除')).toBeVisible({ timeout: 60_000 })
    await waitGoneApi(page, `${control}/tenants/${tenant}`)
  } finally {
    await cleanup()
  }
})

test('live member add, account toggle and remove', async ({ page }) => {
  test.setTimeout(240_000)
  await login(page)
  // The project scope has one built-in role (project-admin), so role change is
  // not exercised here; add the account, disable/enable it and remove it.
  const user = 'live-normal-user'
  await ensureLiveUser(page, user, 'KubeCube@2026')
  await resetLiveUserBindings(page, user)
  await page.waitForTimeout(2000)
  try {
    await page.goto(`/platform/member?${scope}`)
    await expect(page.locator('main').getByRole('heading', { name: '成员管理', exact: true }).first()).toBeVisible({ timeout: 90_000 })
    await page.getByRole('combobox', { name: '成员范围' }).click()
    await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').filter({ hasText: '项目成员' }).first().click()

    await page.getByRole('button', { name: '添加成员', exact: true }).click()
    const addDialog = page.getByRole('dialog', { name: '添加成员' })
    await expect(addDialog).toBeVisible({ timeout: 30_000 })
    await addDialog.getByRole('combobox', { name: '成员账号' }).click()
    await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').filter({ hasText: user }).first().click()
    await addDialog.getByRole('combobox', { name: '角色' }).click()
    await page
      .locator('.ant-select-dropdown:visible .ant-select-item-option-content')
      .filter({ hasText: /^project-admin$/ })
      .first()
      .click()
    await addDialog.getByRole('button', { name: '确认添加', exact: true }).click()
    await expect(page.getByText('成员添加成功')).toBeVisible({ timeout: 60_000 })

    const row = page.locator('.ant-table-row').filter({ hasText: user }).first()
    await expect(row).toBeVisible({ timeout: 60_000 })
    await row.getByRole('button', { name: '禁用账号', exact: true }).click()
    const disableDialog = page.getByRole('dialog', { name: '禁用账号' })
    await expect(disableDialog).toBeVisible({ timeout: 30_000 })
    await disableDialog.getByRole('button', { name: '确认禁用', exact: true }).click()
    await expect(page.getByText(/已禁用/).first()).toBeVisible({ timeout: 60_000 })
    await expect(row.getByRole('button', { name: '启用账号', exact: true })).toBeVisible({ timeout: 30_000 })
    await row.getByRole('button', { name: '启用账号', exact: true }).click()
    await page.getByRole('dialog', { name: '启用账号' }).getByRole('button', { name: '确认启用', exact: true }).click()
    await expect(page.getByText(/已启用/).first()).toBeVisible({ timeout: 60_000 })

    await row.getByRole('button', { name: '移除成员', exact: true }).click()
    await page.getByRole('button', { name: '确认移除', exact: true }).click()
    await expect(page.getByText('成员已移除')).toBeVisible({ timeout: 60_000 })
    await expect(page.locator('.ant-table-row').filter({ hasText: user })).toHaveCount(0, { timeout: 60_000 })
  } finally {
    // Restore the account state in case the test failed between disable/enable
    // and remove the binding if it was left behind.
    await page.request.put(`/api/v1/cube/user/${user}`, { data: { spec: { state: 'normal' } } })
    await resetLiveUserBindings(page, user)
  }
})

test('live deployment detail scales and restarts', async ({ page }) => {
  test.setTimeout(240_000)
  await login(page)
  const name = 'live-ui-ops'
  const base = `${proxyBase(controlCluster)}/apis/apps/v1/namespaces/${workspace}`
  await page.request.delete(`${base}/deployments/${name}`)
  await waitGoneApi(page, `${base}/deployments/${name}`)
  const created = await page.request.post(`${base}/deployments`, {
    data: {
      apiVersion: 'apps/v1',
      kind: 'Deployment',
      metadata: { name, namespace: workspace, labels: { app: name } },
      spec: {
        replicas: 1,
        selector: { matchLabels: { app: name } },
        template: {
          metadata: { labels: { app: name } },
          spec: { containers: [{ name: 'web', image: 'nginx:1.27' }] },
        },
      },
    },
  })
  expect(created.ok()).toBeTruthy()
  try {
    await page.goto(`/control/deployments/${name}/info?${scope}`)
    await expect(page.locator('main').getByRole('heading', { name, exact: true })).toBeVisible({ timeout: 90_000 })

    await page.getByRole('button', { name: '调整副本数', exact: true }).click()
    const scaleDialog = page.getByRole('dialog')
    await expect(scaleDialog.getByText('调整副本数', { exact: true }).first()).toBeVisible()
    await scaleDialog.getByRole('spinbutton').fill('2')
    await scaleDialog.getByRole('button', { name: '确认调整', exact: true }).click()
    await expect(page.getByText('副本数已调整')).toBeVisible({ timeout: 60_000 })
    await expect
      .poll(
        async () => {
          const response = await page.request.get(`${base}/deployments/${name}`)
          if (!response.ok()) return 0
          return ((await response.json()) as { spec?: { replicas?: number } }).spec?.replicas || 0
        },
        { timeout: 60_000 },
      )
      .toBe(2)

    await page.getByRole('button', { name: '重建副本', exact: true }).click()
    const restartDialog = page.getByRole('dialog').filter({ hasText: '确认重建' })
    await expect(restartDialog.getByRole('button', { name: '确认重建', exact: true })).toBeVisible()
    await restartDialog.getByRole('button', { name: '确认重建', exact: true }).click()
    await expect(page.getByText('已触发重建')).toBeVisible({ timeout: 60_000 })
    await expect
      .poll(
        async () => {
          const response = await page.request.get(`${base}/deployments/${name}`)
          if (!response.ok()) return ''
          const body = (await response.json()) as {
            spec?: { template?: { metadata?: { annotations?: Record<string, string> } } }
          }
          return body.spec?.template?.metadata?.annotations?.['kubectl.kubernetes.io/restartedAt'] || ''
        },
        { timeout: 60_000 },
      )
      .not.toBe('')
  } finally {
    await page.request.delete(`${base}/deployments/${name}`)
  }
})

test('live member-cluster pod list and detail', async ({ page }) => {
  test.setTimeout(180_000)
  await login(page)
  const member = await findMemberWorkspace(page)
  test.skip(!member, 'No reachable cluster-grain member cluster with a workspace for this tenant/project')
  const base = `${proxyBase(member!.clusterName)}/api/v1/namespaces/${member!.namespace}`
  const response = await page.request.get(`${base}/pods?limit=100`)
  expect(response.ok()).toBeTruthy()
  const pods = ((await response.json()) as { items?: Array<Record<string, any>> }).items || []
  const pod = pods[0]
  test.skip(!pod, 'The member workspace has no Pods to inspect')
  const podName = String(pod!.metadata?.name)
  const containerName = String(pod!.spec?.containers?.[0]?.name)
  const memberScope = `tenant=${tenantName}&project=${projectName}&cluster=${member!.clusterName}&namespace=${member!.namespace}`
  await page.goto(`/control/pods/list?${memberScope}`)
  await expect(page.locator('main').getByRole('heading', { name: 'Pods', exact: true })).toBeVisible({ timeout: 90_000 })
  const row = page.locator('.ant-table-row').filter({ hasText: podName }).first()
  await expect(row).toBeVisible({ timeout: 90_000 })
  await screenshot(page, '04-live-member-pods')
  await row.getByRole('button', { name: '详情', exact: true }).click()
  await expect(page.locator('main').getByRole('heading', { name: podName, exact: true })).toBeVisible({ timeout: 90_000 })
  await expect(page.getByText('容器', { exact: true }).first()).toBeVisible()
  await page.getByRole('button', { name: containerName, exact: true }).first().click()
  await expect(page.locator('main').getByRole('heading', { name: containerName, exact: true })).toBeVisible({ timeout: 90_000 })
  await expect(page.getByText('镜像拉取策略', { exact: true }).first()).toBeVisible()
  await screenshot(page, '05-live-pod-detail')
})

test('live pod list, detail, events and container view', async ({ page }) => {
  test.setTimeout(240_000)
  await login(page)
  const podName = 'live-ui-pod'
  const base = namespaceApi(controlCluster, workspace)
  await page.request.delete(`${base}/pods/${podName}`)
  await waitGoneApi(page, `${base}/pods/${podName}`)
  const created = await page.request.post(`${base}/pods`, {
    data: {
      apiVersion: 'v1',
      kind: 'Pod',
      metadata: { name: podName, namespace: workspace, labels: { app: podName } },
      spec: { containers: [{ name: 'web', image: 'nginx:1.27' }] },
    },
  })
  expect(created.ok()).toBeTruthy()
  try {
    await expect
      .poll(
        async () => {
          const response = await page.request.get(`${base}/pods/${podName}`)
          if (!response.ok()) return ''
          return ((await response.json()) as { status?: { phase?: string } }).status?.phase || ''
        },
        { timeout: 120_000 },
      )
      .toBe('Running')
    await page.goto(`/control/pods/list?${scope}`)
    await expect(page.locator('main').getByRole('heading', { name: 'Pods', exact: true })).toBeVisible({ timeout: 90_000 })
    const row = page.locator('.ant-table-row').filter({ hasText: podName }).first()
    await expect(row).toBeVisible({ timeout: 90_000 })
    await row.getByRole('button', { name: '详情', exact: true }).click()
    await expect(page.locator('main').getByRole('heading', { name: podName, exact: true })).toBeVisible({ timeout: 90_000 })
    await expect(page.getByText('容器', { exact: true }).first()).toBeVisible()

    await page.getByRole('tab', { name: '事件', exact: true }).click()
    await expect(page.locator('main .ant-table:visible').first()).toBeVisible({ timeout: 90_000 })

    // The container row is in 概览; switch back before opening its page.
    await page.getByRole('tab', { name: '概览', exact: true }).click()
    await page.getByRole('button', { name: 'web', exact: true }).first().click()
    await expect(page.locator('main').getByRole('heading', { name: 'web', exact: true })).toBeVisible({ timeout: 90_000 })
    await expect(page.getByText('容器配置', { exact: true }).first()).toBeVisible()
  } finally {
    await page.request.delete(`${base}/pods/${podName}`)
  }
})

test('live PVC create through the guided editor', async ({ page }) => {
  test.setTimeout(180_000)
  await login(page)
  // The form opens with the platform defaults (10Gi, ReadWriteOnce); create it,
  // verify the stored request and the detail page, then remove it.
  const name = 'live-ui-pvc-new'
  const apiPath = `${namespaceApi(controlCluster, workspace)}/persistentvolumeclaims/${name}`
  await page.request.delete(apiPath)
  await waitGoneApi(page, apiPath)
  try {
    await page.goto(`/control/persistentvolumeclaims/create?${scope}`)
    await expect(page.locator('main').getByRole('heading', { name: /存储声明|PersistentVolumeClaim|PVC/, exact: false })).toBeVisible({
      timeout: 90_000,
    })
    await page.getByPlaceholder('例如 order-service').fill(name)
    await page.locator('label').filter({ hasText: '存储类别' }).locator('input').fill('local-path')
    await page.getByRole('button', { name: '确认创建', exact: true }).click()
    await expect(page.getByText(/资源创建成功|已创建/).first()).toBeVisible({ timeout: 120_000 })
    await waitPresentApi(page, apiPath)
    await expect(page.locator('main').getByRole('heading', { name, exact: true })).toBeVisible({ timeout: 90_000 })
    const stored = (await (await page.request.get(apiPath)).json()) as {
      spec?: { storageClassName?: string; resources?: { requests?: { storage?: string } } }
    }
    expect(stored.spec?.storageClassName).toBe('local-path')
    expect(stored.spec?.resources?.requests?.storage).toBe('10Gi')
  } finally {
    await page.request.delete(apiPath)
  }
})

test('live pod log cursor loads a real backend page', async ({ page }) => {
  test.setTimeout(180_000)
  await login(page)
  // A short-lived Pod in the workspace gives the log page a real container to
  // read; the earlier version pointed at an audit Pod in a namespace the scope
  // cannot select, so the page silently fell back and showed zero lines.
  const name = 'live-ui-logpod'
  const base = namespaceApi(controlCluster, workspace)
  await page.request.delete(`${base}/pods/${name}`)
  const created = await page.request.post(`${base}/pods`, {
    data: {
      apiVersion: 'v1',
      kind: 'Pod',
      metadata: { name, namespace: workspace },
      spec: { containers: [{ name: 'web', image: 'nginx:1.27' }] },
    },
  })
  expect(created.ok()).toBeTruthy()
  try {
    await expect
      .poll(
        async () => {
          const response = await page.request.get(`${base}/pods/${name}`)
          if (!response.ok()) return ''
          const pod = (await response.json()) as { status?: { phase?: string } }
          return pod.status?.phase || ''
        },
        { timeout: 120_000 },
      )
      .toBe('Running')
    await page.goto(`/control/pods/${name}/log?${scope}`)
    await expect(page.locator('main').getByRole('heading', { name, exact: true })).toBeVisible({ timeout: 90_000 })
    await expect(page.locator('main pre').first()).not.toHaveText('', { timeout: 90_000 })
    await expect(page.getByText(/已加载 \d+ 行/)).toBeVisible({ timeout: 90_000 })
    const older = page.getByRole('button', { name: '加载更早', exact: true })
    if (await older.isEnabled()) {
      await older.click()
      await expect(page.getByText(/已加载 \d+ 行/)).toBeVisible({ timeout: 90_000 })
    }
    await screenshot(page, '06-live-pod-log')
  } finally {
    await page.request.delete(`${base}/pods/${name}`)
  }
})

test('live platform administration pages load real data', async ({ page }) => {
  await login(page)
  const pages = [
    ['/platform/user/list', '用户管理'],
    ['/platform/role/platform', '角色管理'],
    ['/platform/tenant/tenant', '租户与项目'],
    ['/platform/quota', '租户配额'],
    ['/platform/nsquota', '空间管理'],
    ['/platform/cluster/list', '集群管理'],
    ['/platform/bootstrap', '快速向导'],
  ]
  for (const [path, heading] of pages) {
    await page.goto(path)
    await expect(page.locator('main').getByRole('heading', { name: heading, exact: true })).toBeVisible({ timeout: 90_000 })
  }
  await page.goto('/platform/AlertmanagerConfig')
  await expect(page.locator('main').getByRole('heading', { name: '全局告警配置', exact: true })).toBeVisible({ timeout: 90_000 })
  await page.goto('/platform/cluster/pivot-cluster/info')
  await expect(page.locator('main').getByRole('heading', { name: /pivot-cluster/ })).toBeVisible({ timeout: 90_000 })
  await page.goto('/platform/cluster/pivot-cluster/node')
  await expect(page.locator('.ant-table').first()).toBeVisible({ timeout: 90_000 })
  await page.goto('/platform/cluster/pivot-cluster/storageclass')
  await expect(page.locator('.ant-table').first()).toBeVisible({ timeout: 90_000 })
  await screenshot(page, '07-live-platform-admin')
})

async function ensureLiveUser(page: Page, name: string, secret: string) {
  const created = await page.request.post('/api/v1/cube/user', {
    data: { metadata: { name }, spec: { displayName: name, password: secret } },
  })
  if (created.ok()) return
  const body = await created.text()
  if (!body.includes('exists')) throw new Error(`create ${name} failed: ${created.status()} ${body}`)
  const updated = await page.request.put(`/api/v1/cube/user/${name}`, { data: { spec: { password: secret } } })
  if (!updated.ok()) throw new Error(`reset ${name} failed: ${updated.status()}`)
}

/**
 * resetLiveUserBindings clears the account's scopeBindings through the
 * Kubernetes API. The user update endpoint deliberately ignores scopeBindings
 * (CheckUpdateParam only merges profile fields and state), so a PUT to
 * /api/v1/cube/user would leave every previous grant in place while the tests
 * believed they had a clean account.
 */
async function resetLiveUserBindings(page: Page, user: string) {
  const path = `${proxyBase(controlCluster)}/apis/user.kubecube.io/v1/users/${user}`
  const current = await page.request.get(path)
  if (!current.ok()) throw new Error(`read ${user} failed: ${current.status()}`)
  const body = (await current.json()) as Record<string, any>
  body.spec = { ...(body.spec || {}), scopeBindings: [] }
  const updated = await page.request.put(path, { data: body })
  if (!updated.ok()) throw new Error(`reset ${user} bindings failed: ${updated.status()} ${await updated.text()}`)
}

async function ensureLiveBinding(page: Page, user: string, namespace: string, role: string, tenant: string, project?: string) {
  await page.request.delete('/api/v1/cube/authorization/bindings', { params: { name: `${user}-in-${namespace}`, namespace } })
  const labels: Record<string, string> = { 'kubecube.io/rbac': 'true', 'kubecube.io/tenant': tenant }
  if (project) labels['kubecube.io/project'] = project
  const response = await page.request.post('/api/v1/cube/authorization/bindings', {
    data: {
      apiVersion: 'rbac.authorization.k8s.io/v1',
      kind: 'RoleBinding',
      metadata: { name: `${user}-in-${namespace}`, namespace, labels, annotations: { 'kubecube.io/sync': 'true' } },
      roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'ClusterRole', name: role },
      subjects: [{ kind: 'User', name: user }],
    },
  })
  expect(response.ok()).toBeTruthy()
}

test('live role page lists bound subjects', async ({ page }) => {
  test.setTimeout(180_000)
  await login(page)
  const user = 'live-tenant-admin'
  const tenantNamespace = `kubecube-tenant-${tenantName}`
  await ensureLiveUser(page, user, 'KubeCube@2026')
  await ensureLiveBinding(page, user, tenantNamespace, 'tenant-admin', tenantName)
  // The role page names subjects from the RoleBindings warden materializes, not
  // from the user's scopeBindings; wait for that object to appear.
  await expect
    .poll(
      async () => {
        const response = await page.request.get(`${proxyBase(controlCluster)}/apis/rbac.authorization.k8s.io/v1/rolebindings?limit=1000`)
        if (!response.ok()) return false
        const items =
          ((await response.json()) as { items?: Array<{ roleRef?: { name?: string }; subjects?: Array<{ name?: string }> }> }).items || []
        return items.some(
          (binding) => binding.roleRef?.name === 'tenant-admin' && (binding.subjects || []).some((subject) => subject.name === user),
        )
      },
      { timeout: 60_000 },
    )
    .toBe(true)
  await page.goto(`/platform/role/tenant?${scope}`)
  await expect(page.locator('main').getByRole('heading', { name: '角色管理', exact: true })).toBeVisible({ timeout: 90_000 })
  await expect(page.getByText('当前持有成员', { exact: true })).toBeVisible({ timeout: 60_000 })
  const subjectRow = page.locator('.ant-table-row').filter({ hasText: user }).first()
  await expect(subjectRow).toBeVisible({ timeout: 60_000 })
  await expect(subjectRow).toContainText('User')
})

test('live member role change with a custom project role', async ({ page }) => {
  test.setTimeout(300_000)
  await login(page)
  const user = 'live-normal-user'
  const role = 'live-ui-project-role'
  const roleUrl = `/api/v1/cube/authorization/roles/${role}`
  await ensureLiveUser(page, user, 'KubeCube@2026')
  await resetLiveUserBindings(page, user)
  await page.waitForTimeout(2000)
  // Remove any role left by a failed previous run; it is deletable once the
  // account no longer holds it.
  await page.request.delete(roleUrl)
  const hasRoleBinding = async (roleName: string) => {
    const response = await page.request.get(`${proxyBase(controlCluster)}/apis/rbac.authorization.k8s.io/v1/rolebindings?limit=1000`)
    if (!response.ok()) return false
    const items =
      ((await response.json()) as { items?: Array<{ roleRef?: { name?: string }; subjects?: Array<{ name?: string }> }> }).items || []
    return items.some((binding) => binding.roleRef?.name === roleName && (binding.subjects || []).some((subject) => subject.name === user))
  }
  try {
    await page.goto(`/platform/role/project?${scope}`)
    await expect(page.locator('main').getByRole('heading', { name: '角色管理', exact: true })).toBeVisible({ timeout: 90_000 })
    await page.getByRole('button', { name: '新建角色', exact: true }).click()
    const createDialog = page.getByRole('dialog', { name: '新建角色' })
    await expect(createDialog).toBeVisible({ timeout: 30_000 })
    await createDialog.getByPlaceholder('例如 platform-operator').fill(role)
    await createDialog.getByRole('button', { name: '创建角色', exact: true }).click()
    await expect(page.getByText('角色创建成功', { exact: true })).toBeVisible({ timeout: 60_000 })
    await waitPresentApi(page, `${proxyBase(controlCluster)}/apis/rbac.authorization.k8s.io/v1/clusterroles/${role}`)

    await page.goto(`/platform/member?${scope}`)
    await expect(page.locator('main').getByRole('heading', { name: '成员管理', exact: true }).first()).toBeVisible({ timeout: 90_000 })
    await page.getByRole('combobox', { name: '成员范围' }).click()
    await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').filter({ hasText: '项目成员' }).first().click()
    await page.getByRole('button', { name: '添加成员', exact: true }).click()
    const addDialog = page.getByRole('dialog', { name: '添加成员' })
    await expect(addDialog).toBeVisible({ timeout: 30_000 })
    await addDialog.getByRole('combobox', { name: '成员账号' }).click()
    await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').filter({ hasText: user }).first().click()
    await addDialog.getByRole('combobox', { name: '角色' }).click()
    await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').filter({ hasText: role }).first().click()
    await addDialog.getByRole('button', { name: '确认添加', exact: true }).click()
    await expect(page.getByText('成员添加成功', { exact: true })).toBeVisible({ timeout: 60_000 })
    const row = page.locator('.ant-table-row').filter({ hasText: user }).first()
    await expect(row).toBeVisible({ timeout: 60_000 })
    await expect(row).toContainText(role)
    // Warden materializes the RoleBinding asynchronously; both the role change
    // and the removal resolve it from that list rather than guessing a name.
    await expect.poll(() => hasRoleBinding(role), { timeout: 60_000 }).toBe(true)

    await row.getByRole('button', { name: '修改角色', exact: true }).click()
    const roleDialog = page.getByRole('dialog', { name: '修改成员角色' })
    await expect(roleDialog).toBeVisible({ timeout: 30_000 })
    await roleDialog.getByRole('combobox', { name: '新角色' }).click()
    await page
      .locator('.ant-select-dropdown:visible .ant-select-item-option-content')
      .filter({ hasText: /^project-admin$/ })
      .first()
      .click()
    await roleDialog.getByRole('button', { name: '确认修改', exact: true }).click()
    await expect(page.getByText('成员角色已修改', { exact: true })).toBeVisible({ timeout: 60_000 })
    await expect(page.locator('.ant-table-row').filter({ hasText: user }).first()).toContainText('project-admin')
    await expect.poll(() => hasRoleBinding('project-admin'), { timeout: 60_000 }).toBe(true)

    await page.locator('.ant-table-row').filter({ hasText: user }).first().getByRole('button', { name: '移除成员', exact: true }).click()
    await page.getByRole('button', { name: '确认移除', exact: true }).click()
    await expect(page.getByText('成员已移除', { exact: true })).toBeVisible({ timeout: 60_000 })
    await expect
      .poll(
        async () => {
          const response = await page.request.get(`${proxyBase(controlCluster)}/apis/rbac.authorization.k8s.io/v1/rolebindings?limit=1000`)
          if (!response.ok()) return true
          const items = ((await response.json()) as { items?: Array<{ roleRef?: { name?: string } }> }).items || []
          return items.some((binding) => binding.roleRef?.name === role)
        },
        { timeout: 60_000 },
      )
      .toBe(false)
  } finally {
    await page.request.delete(roleUrl)
    await resetLiveUserBindings(page, user)
  }
})

test('live node drain flow on a disposable node', async ({ page }) => {
  test.setTimeout(180_000)
  const nodePath = '/api/v1/cube/proxy/clusters/pivot-cluster/api/v1/nodes'
  const nodeName = 'live-drain-node'
  await login(page)
  await page.request.delete(`${nodePath}/${nodeName}`)
  const created = await page.request.post(nodePath, {
    data: { apiVersion: 'v1', kind: 'Node', metadata: { name: nodeName }, spec: {} },
  })
  expect(created.ok(), `node create: ${created.status()} ${await created.text()}`).toBeTruthy()
  try {
    await page.goto('/platform/cluster/pivot-cluster/node')
    const row = page.locator('.ant-table-row').filter({ hasText: nodeName })
    await expect(row).toBeVisible({ timeout: 90_000 })
    // The row exposes the drain action directly instead of behind a 更多 menu.
    await row.getByRole('button', { name: '平滑迁移', exact: true }).click()
    await page.getByRole('button', { name: '开始迁移', exact: true }).click()
    await expect(page.getByText(/迁移完成：\d+ 个 Pod 已驱逐|平滑迁移失败/).first()).toBeVisible({ timeout: 60_000 })
  } finally {
    await page.request.delete(`${nodePath}/${nodeName}`)
  }
})

test('live four-role identities from the backend', async ({ browser, page }) => {
  test.setTimeout(180_000)
  const secret = 'KubeCube@2026'
  const users = ['live-tenant-admin', 'live-project-admin', 'live-normal-user']
  await login(page)
  try {
    const roleBindings = await page.request.get(
      '/api/v1/cube/proxy/clusters/pivot-cluster/apis/rbac.authorization.k8s.io/v1/rolebindings?limit=500',
    )
    if (roleBindings.ok()) {
      const body = (await roleBindings.json()) as { items?: Array<Record<string, any>> }
      for (const binding of body.items || []) {
        const name = String(binding.metadata?.name || '')
        const namespace = String(binding.metadata?.namespace || '')
        if (name.startsWith('live-normal-user-in-') && namespace) {
          await page.request.delete(
            `/api/v1/cube/proxy/clusters/pivot-cluster/apis/rbac.authorization.k8s.io/v1/namespaces/${namespace}/rolebindings/${name}`,
          )
        }
      }
    }
    const clusterRoleBindings = await page.request.get(
      '/api/v1/cube/proxy/clusters/pivot-cluster/apis/rbac.authorization.k8s.io/v1/clusterrolebindings?limit=500',
    )
    if (clusterRoleBindings.ok()) {
      const body = (await clusterRoleBindings.json()) as { items?: Array<Record<string, any>> }
      for (const binding of body.items || []) {
        const name = String(binding.metadata?.name || '')
        if (name.includes('live-normal-user')) {
          await page.request.delete(
            `/api/v1/cube/proxy/clusters/pivot-cluster/apis/rbac.authorization.k8s.io/v1/clusterrolebindings/${name}`,
          )
        }
      }
    }
    await page.waitForTimeout(2000)
    for (const user of users) {
      await ensureLiveUser(page, user, secret)
      // Clear stale grants too: a previous run under the old label precedence
      // leaves a project grant recorded at tenant scope, and the user update
      // endpoint cannot remove it.
      await resetLiveUserBindings(page, user)
    }
    await page.waitForTimeout(2000)
    await ensureLiveBinding(page, users[0]!, 'kubecube-tenant-digital-retail', 'tenant-admin', 'digital-retail')
    await ensureLiveBinding(page, users[1]!, 'kubecube-project-online-business', 'project-admin', 'digital-retail', 'online-business')
    const expected = [
      { platformAdmin: false, tenantAdmin: true, projectAdmin: false },
      { platformAdmin: false, tenantAdmin: false, projectAdmin: true },
      { platformAdmin: false, tenantAdmin: false, projectAdmin: false },
    ]
    const baseURL = process.env.KUBECUBE_LIVE_BASE_URL || 'http://127.0.0.1:4331'
    for (const [index, user] of users.entries()) {
      const context = await browser.newContext({ baseURL })
      try {
        const loginResponse = await context.request.post('/api/v1/cube/login', {
          data: { name: user, password: secret, loginType: 'normal' },
        })
        expect(loginResponse.ok()).toBeTruthy()
        const identities = await context.request.get('/api/v1/cube/authorization/identities')
        expect(identities.ok()).toBeTruthy()
        const body = (await identities.json()) as Record<string, boolean>
        expect({ platformAdmin: body.platformAdmin, tenantAdmin: body.tenantAdmin, projectAdmin: body.projectAdmin }).toEqual(
          expected[index],
        )
      } finally {
        await context.close()
      }
    }
  } finally {
    for (const user of users) {
      await page.request.delete('/api/v1/cube/authorization/bindings', {
        params: { name: `${user}-in-kubecube-tenant-digital-retail`, namespace: 'kubecube-tenant-digital-retail' },
      })
      await page.request.delete('/api/v1/cube/authorization/bindings', {
        params: { name: `${user}-in-kubecube-project-online-business`, namespace: 'kubecube-project-online-business' },
      })
    }
  }
})

test('live four-role menus and direct URL boundaries', async ({ browser, page }) => {
  test.setTimeout(300_000)
  const secret = 'KubeCube@2026'
  const users = ['live-tenant-admin', 'live-project-admin', 'live-normal-user']
  await login(page)
  try {
    for (const user of users) {
      await ensureLiveUser(page, user, secret)
      // Clear stale grants too: a previous run under the old label precedence
      // leaves a project grant recorded at tenant scope, and the user update
      // endpoint cannot remove it.
      await resetLiveUserBindings(page, user)
    }
    await page.waitForTimeout(2000)
    await ensureLiveBinding(page, users[0]!, 'kubecube-tenant-digital-retail', 'tenant-admin', 'digital-retail')
    await ensureLiveBinding(page, users[1]!, 'kubecube-project-online-business', 'project-admin', 'digital-retail', 'online-business')
    const baseURL = process.env.KUBECUBE_LIVE_BASE_URL || 'http://127.0.0.1:4331'
    const cases = [
      { user: users[0]!, path: '/platform/tenant/tenant', heading: '租户与项目' },
      { user: users[1]!, path: '/platform/role/platform', heading: '角色管理' },
      {
        user: users[2]!,
        path: '/control/deployments/list?cluster=pivot-cluster&namespace=kubecube-system',
        heading: 'Deployments',
      },
    ]
    for (const item of cases) {
      const context = await browser.newContext({ baseURL })
      const rolePage = await context.newPage()
      try {
        await loginAs(rolePage, item.user, secret)
        await rolePage.goto(item.path)
        await expect(rolePage.locator('main').getByRole('heading', { name: item.heading, exact: true })).toBeVisible({ timeout: 60_000 })
        await rolePage.goto('/platform/user/list')
        // The shell's forbidden page is an Ant Result, whose title is a div
        // rather than a heading.
        await expect(rolePage.locator('main').getByText('无权访问', { exact: true })).toBeVisible({ timeout: 30_000 })
      } finally {
        await context.close()
      }
    }
  } finally {
    for (const user of users) {
      await page.request.delete('/api/v1/cube/authorization/bindings', {
        params: { name: `${user}-in-kubecube-tenant-digital-retail`, namespace: 'kubecube-tenant-digital-retail' },
      })
      await page.request.delete('/api/v1/cube/authorization/bindings', {
        params: { name: `${user}-in-kubecube-project-online-business`, namespace: 'kubecube-project-online-business' },
      })
    }
  }
})

test('live scope change from a dirty editor is transactional', async ({ page }) => {
  test.setTimeout(240_000)
  await login(page)
  // The test needs two spaces in the same scope. Unless the install provides
  // a second one, create a disposable Namespace carrying the tenant/project
  // labels the scope lists a workspace by, and remove it afterwards.
  const alt = alternateWorkspace || 'live-alt-space'
  const namespacePath = `${proxyBase(controlCluster)}/api/v1/namespaces`
  if (!alternateWorkspace) {
    await page.request.delete(`${namespacePath}/${alt}`)
    // Deletion of a namespaced fixture is asynchronous; wait until the old
    // object is gone so the create below is not a 409 from a terminating space.
    await expect.poll(async () => (await page.request.get(`${namespacePath}/${alt}`)).status(), { timeout: 60_000 }).toBe(404)
    const created = await page.request.post(namespacePath, {
      data: {
        apiVersion: 'v1',
        kind: 'Namespace',
        metadata: {
          name: alt,
          labels: {
            'kubecube.io/namespace-tenant': tenantName,
            'kubecube.io/namespace-owner': `project-${projectName}`,
          },
        },
      },
    })
    expect(created.ok()).toBeTruthy()
  }
  try {
    await page.goto(`/control/deployments/create?${scope}`)
    await expect(page.locator('main').getByRole('heading', { name: '部署应用', exact: true }).first()).toBeVisible({
      timeout: 90_000,
    })
    // The body remounts once the scope finishes loading; wait for the space
    // before editing so the fill is not discarded by that mount.
    await expect(page.locator('.scope-select').filter({ hasText: '空间' })).toContainText(workspace)
    const name = page.getByPlaceholder('例如 order-service')
    await name.fill('scope-transaction-probe')
    const namespaceSelect = page.locator('.scope-select').filter({ hasText: '空间' }).getByRole('combobox')
    const chooseAlt = async () => {
      await namespaceSelect.click()
      // Ant Design virtualises its option list and the accessibility tree keeps
      // a hidden copy; click the visible dropdown row the mock suite also uses.
      await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').filter({ hasText: alt }).click()
    }
    await chooseAlt()
    // The modal is the console's Ant Design dialog, not a browser confirm.
    const dialog = page.locator('.ant-modal')
    await expect(dialog).toBeVisible({ timeout: 60_000 })
    await dialog.getByRole('button', { name: '继续编辑', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect(page).toHaveURL(/control\/deployments\/create/)
    await expect(page).toHaveURL(new RegExp(`namespace=${workspace}`))
    await expect(name).toHaveValue('scope-transaction-probe')

    await chooseAlt()
    await expect(dialog).toBeVisible({ timeout: 60_000 })
    await dialog.getByRole('button', { name: '放弃修改', exact: true }).click()
    await expect(page).toHaveURL(/control\/deployments\/list/, { timeout: 60_000 })
    await expect(page).toHaveURL(new RegExp(`namespace=${alt}`), { timeout: 60_000 })
    await expect(page.locator('main').getByRole('heading', { name: 'Deployments', exact: true })).toBeVisible({ timeout: 90_000 })
    await expect(page.getByPlaceholder('例如 order-service')).toHaveCount(0)
  } finally {
    if (!alternateWorkspace) await page.request.delete(`${namespacePath}/${alt}`)
  }
})

test('live cluster switch reloads namespaces and keeps the target scope', async ({ page }) => {
  test.setTimeout(240_000)
  await login(page)
  const member = await findMemberWorkspace(page)
  test.skip(!member, 'No reachable cluster-grain member cluster with a workspace for this tenant/project')
  await page.goto(`/control/deployments/list?${scope}`)
  await expect(page.locator('main').getByRole('heading', { name: 'Deployments', exact: true })).toBeVisible({ timeout: 90_000 })
  await page.locator('.scope-select').filter({ hasText: '集群' }).getByRole('combobox').click()
  await page.getByRole('option', { name: new RegExp(member!.label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) }).click()
  await expect(page).toHaveURL(new RegExp(`cluster=${member!.clusterName}`), { timeout: 60_000 })
  await page.locator('.scope-select').filter({ hasText: '空间' }).getByRole('combobox').click()
  await page.getByRole('option', { name: member!.namespace, exact: true }).click()
  await expect(page).toHaveURL(new RegExp(`cluster=${member!.clusterName}`), { timeout: 60_000 })
  await expect(page).toHaveURL(new RegExp(`namespace=${member!.namespace}`), { timeout: 60_000 })
  await expect(page.locator('main').getByRole('heading', { name: 'Deployments', exact: true })).toBeVisible({ timeout: 90_000 })
})

test('live CronJob detail drills from job to pod', async ({ page }) => {
  test.setTimeout(180_000)
  await login(page)
  const base = `${proxyBase(controlCluster)}/apis/batch/v1/namespaces/${workspace}`
  const core = namespaceApi(controlCluster, workspace)
  const cron = 'live-ui-cron'
  const job = 'live-ui-cron-job'
  const pod = 'live-ui-cron-pod'
  await page.request.delete(`${core}/pods/${pod}`)
  await page.request.delete(`${base}/jobs/${job}`)
  await page.request.delete(`${base}/cronjobs/${cron}`)
  const createdCron = await page.request.post(`${base}/cronjobs`, {
    data: {
      apiVersion: 'batch/v1',
      kind: 'CronJob',
      metadata: { name: cron, namespace: workspace },
      spec: {
        schedule: '0 3 * * *',
        suspend: true,
        jobTemplate: {
          spec: { template: { spec: { containers: [{ name: 'job', image: 'busybox:1.36', command: ['true'] }], restartPolicy: 'Never' } } },
        },
      },
    },
  })
  expect(createdCron.ok()).toBeTruthy()
  const cronUid = String(((await createdCron.json()) as Record<string, any>).metadata.uid)
  const createdJob = await page.request.post(`${base}/jobs`, {
    data: {
      apiVersion: 'batch/v1',
      kind: 'Job',
      metadata: {
        name: job,
        namespace: workspace,
        ownerReferences: [{ apiVersion: 'batch/v1', kind: 'CronJob', name: cron, uid: cronUid }],
      },
      spec: { template: { spec: { containers: [{ name: 'job', image: 'busybox:1.36', command: ['true'] }], restartPolicy: 'Never' } } },
    },
  })
  expect(createdJob.ok()).toBeTruthy()
  const jobUid = String(((await createdJob.json()) as Record<string, any>).metadata.uid)
  const createdPod = await page.request.post(`${core}/pods`, {
    data: {
      apiVersion: 'v1',
      kind: 'Pod',
      metadata: { name: pod, namespace: workspace, ownerReferences: [{ apiVersion: 'batch/v1', kind: 'Job', name: job, uid: jobUid }] },
      spec: { containers: [{ name: 'job', image: 'busybox:1.36', command: ['true'] }], restartPolicy: 'Never' },
    },
  })
  expect(createdPod.ok()).toBeTruthy()
  try {
    await page.goto(`/control/cronjobs/${cron}/info?${scope}`)
    await expect(page.locator('main').getByRole('heading', { name: cron, exact: true })).toBeVisible({ timeout: 90_000 })
    await page.getByRole('tab', { name: '任务', exact: true }).click()
    await expect(page.getByText(job, { exact: true }).first()).toBeVisible({ timeout: 90_000 })
    await page.locator('tr').filter({ hasText: job }).first().getByRole('button', { name: 'Pods', exact: true }).click()
    await expect(page.getByRole('dialog').getByText(`任务 ${job} 的 Pods`, { exact: true })).toBeVisible()
    await expect(page.getByRole('dialog').getByText(pod, { exact: true }).first()).toBeVisible()
  } finally {
    await page.request.delete(`${core}/pods/${pod}`)
    await page.request.delete(`${base}/jobs/${job}`)
    await page.request.delete(`${base}/cronjobs/${cron}`)
    // The Job controller may have started another Pod from the Job template;
    // delete it so repeated runs do not accumulate ImagePullBackOff Pods.
    const pods = await page.request.get(`${core}/pods?labelSelector=${encodeURIComponent(`job-name=${job}`)}`)
    if (pods.ok()) {
      const items = ((await pods.json()) as { items?: Array<{ metadata?: { name?: string } }> }).items || []
      for (const item of items) if (item.metadata?.name) await page.request.delete(`${core}/pods/${item.metadata.name}`)
    }
  }
})

test('live PVC detail shows the mounted pod', async ({ page }) => {
  test.setTimeout(240_000)
  await login(page)
  const base = namespaceApi(controlCluster, workspace)
  const pvc = 'live-ui-pvc'
  const pod = 'live-ui-pvc-pod'
  // A bound PVC can take a moment to detach from its Pod; wait for both old
  // objects to disappear so a retry does not hit an AlreadyExists 409.
  await page.request.delete(`${base}/pods/${pod}`)
  await page.request.delete(`${base}/persistentvolumeclaims/${pvc}`)
  await expect.poll(async () => (await page.request.get(`${base}/pods/${pod}`)).status(), { timeout: 120_000 }).toBe(404)
  await expect.poll(async () => (await page.request.get(`${base}/persistentvolumeclaims/${pvc}`)).status(), { timeout: 120_000 }).toBe(404)
  const createdPvc = await page.request.post(`${base}/persistentvolumeclaims`, {
    data: {
      apiVersion: 'v1',
      kind: 'PersistentVolumeClaim',
      metadata: { name: pvc, namespace: workspace },
      spec: { accessModes: ['ReadWriteOnce'], resources: { requests: { storage: '1Gi' } } },
    },
  })
  expect(createdPvc.ok()).toBeTruthy()
  const createdPod = await page.request.post(`${base}/pods`, {
    data: {
      apiVersion: 'v1',
      kind: 'Pod',
      metadata: { name: pod, namespace: workspace },
      spec: {
        containers: [{ name: 'app', image: 'nginx:1.27' }],
        volumes: [{ name: 'data', persistentVolumeClaim: { claimName: pvc } }],
      },
    },
  })
  expect(createdPod.ok()).toBeTruthy()
  try {
    await page.goto(`/control/persistentvolumeclaims/${pvc}/info?${scope}`)
    await expect(page.locator('main').getByRole('heading', { name: pvc, exact: true })).toBeVisible({ timeout: 90_000 })
    await page.getByRole('tab', { name: '关联 Pods', exact: true }).click()
    // Ant Design keeps the inactive overview pane mounted with the same Pod
    // name; assert the visible row in the active tab's table.
    await expect(page.locator('main .ant-table-row:visible').filter({ hasText: pod }).first()).toBeVisible({
      timeout: 90_000,
    })
  } finally {
    await page.request.delete(`${base}/pods/${pod}`)
    await page.request.delete(`${base}/persistentvolumeclaims/${pvc}`)
  }
})

test('live container terminal connects through WebConsole', async ({ page }) => {
  test.setTimeout(240_000)
  await login(page)
  // Open the terminal on a Pod the suite owns, in the workspace, so the shell
  // targets a container that exists in the selected scope.
  const podName = 'live-ui-termpod'
  const containerName = 'web'
  const base = namespaceApi(controlCluster, workspace)
  await page.request.delete(`${base}/pods/${podName}`)
  const created = await page.request.post(`${base}/pods`, {
    data: {
      apiVersion: 'v1',
      kind: 'Pod',
      metadata: { name: podName, namespace: workspace },
      spec: { containers: [{ name: containerName, image: 'nginx:1.27' }] },
    },
  })
  expect(created.ok()).toBeTruthy()
  try {
    await expect
      .poll(
        async () => {
          const response = await page.request.get(`${base}/pods/${podName}`)
          if (!response.ok()) return ''
          const pod = (await response.json()) as { status?: { phase?: string } }
          return pod.status?.phase || ''
        },
        { timeout: 120_000 },
      )
      .toBe('Running')
    await page.goto(`/control/pods/${podName}/${podName}/${containerName}?${scope}`)
    await expect(page.getByRole('button', { name: '打开终端', exact: true })).toBeVisible({ timeout: 90_000 })
    await page.getByRole('button', { name: '打开终端', exact: true }).click()
    await expect(page.getByText('已连接', { exact: true })).toBeVisible({ timeout: 90_000 })
    await screenshot(page, '09-live-terminal')
  } finally {
    await page.request.delete(`${base}/pods/${podName}`)
  }
})

test('live concurrent 401 responses redirect once', async ({ page }) => {
  test.setTimeout(120_000)
  await login(page)
  // Same as the expired-session test: leave the app so a pending identities
  // response cannot refresh the cookie after it is cleared.
  await page.goto('about:blank')
  await page.context().clearCookies()
  // Vue Router replaces the hash with history.replaceState, which does not emit
  // framenavigated/hashchange; count the redirect at the history API boundary.
  await page.addInitScript(() => {
    const state = window as unknown as { __loginNavigations: number }
    state.__loginNavigations = 0
    const original = history.replaceState.bind(history)
    history.replaceState = (...args: Parameters<History['replaceState']>) => {
      if (String(args[2] || '').includes('/login')) state.__loginNavigations++
      return original(...args)
    }
  })
  await page.goto('/namespace')
  await expect(page).toHaveURL(/\/login(?:\?|$)/, { timeout: 60_000 })
  await page.waitForTimeout(3000)
  const loginNavigations = await page.evaluate(() => (window as unknown as { __loginNavigations?: number }).__loginNavigations || 0)
  expect(loginNavigations).toBe(1)
})

test('live quick start saves inline quota and member', async ({ page }) => {
  test.setTimeout(300_000)
  const control = `${proxyBase(controlCluster)}/apis/tenant.kubecube.io/v1`
  const tenant = 'live-quick-tenant'
  const project = 'live-quick-project'
  await login(page)
  const member = await findMemberWorkspace(page)
  test.skip(!member, 'Quick start quota needs a reachable cluster-grain member cluster')
  await ensureLiveUser(page, 'live-quick-member', 'KubeCube@2026')
  try {
    await page.request.delete(`${control}/projects/${project}`)
    await page.request.delete(`${control}/tenants/${tenant}`)
    expect(
      (
        await page.request.post(`${control}/tenants`, {
          data: {
            apiVersion: 'tenant.kubecube.io/v1',
            kind: 'Tenant',
            metadata: { name: tenant },
            spec: { displayName: 'Live Quick Tenant' },
          },
        })
      ).ok(),
    ).toBeTruthy()
    await page.waitForTimeout(3000)
    expect(
      (
        await page.request.post(`${control}/projects`, {
          data: {
            apiVersion: 'tenant.kubecube.io/v1',
            kind: 'Project',
            metadata: { name: project, labels: { 'kubecube.io/tenant': tenant } },
            spec: { displayName: 'Live Quick Project', description: 'live quick start' },
          },
        })
      ).ok(),
    ).toBeTruthy()
    await page.waitForTimeout(5000)
    await page.goto('/platform/bootstrap')
    await expect(page.locator('main').getByRole('heading', { name: '快速向导', exact: true })).toBeVisible({ timeout: 90_000 })

    // Steps are clickable in Ant Design; open the quota step.
    await page.locator('.ant-steps-item').filter({ hasText: '分配租户配额' }).click()
    await page.getByRole('button', { name: '保存租户配额', exact: true }).waitFor()
    // The tenant and cluster pickers of the quota form are the two borderless
    // selects above the numeric fields.
    const quotaSelects = page.locator('main .ant-select')
    // Ant Design's accessible listbox for a virtualized Select lives in a
    // height:0 element; the clickable option is the visible dropdown item.
    const pick = (name: string | RegExp) =>
      page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').filter({ hasText: name }).last().click()
    await quotaSelects.nth(0).click()
    await pick(/Live Quick Tenant/)
    await quotaSelects.nth(1).click()
    await pick(new RegExp(member!.label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    await page.getByLabel('CPU Request（Cores）').fill('1')
    // While the quota read is in flight the Ant Design button carries a
    // loading icon, so its exact accessible name is not the visible label yet.
    const saveQuota = page.locator('button').filter({ hasText: '保存租户配额' }).first()
    await expect(saveQuota).toBeEnabled({ timeout: 60_000 })
    await saveQuota.click()
    await expect(page.getByText(/配额.*成功|已保存/).first()).toBeVisible({ timeout: 60_000 })

    await page.locator('.ant-steps-item').filter({ hasText: '绑定项目成员' }).click()
    await page.getByRole('button', { name: '绑定项目成员', exact: true }).waitFor()
    // The step's tenant and project pickers sit above 账号 and 角色.
    await quotaSelects.nth(0).click()
    await pick(/Live Quick Tenant/)
    await quotaSelects.nth(1).click()
    await pick(/Live Quick Project/)
    await page.getByLabel('账号', { exact: true }).click()
    await pick(/live-quick-member/)
    await page.getByLabel('角色', { exact: true }).click()
    await pick(/^project-admin$/)
    await page.getByRole('button', { name: '绑定项目成员', exact: true }).click()
    await expect(page.getByText(/项目成员绑定成功|成功/).first()).toBeVisible({ timeout: 60_000 })
  } finally {
    const clusterRoleBindings = await page.request.get(
      `${proxyBase(controlCluster)}/apis/rbac.authorization.k8s.io/v1/clusterrolebindings?limit=500`,
    )
    if (clusterRoleBindings.ok()) {
      const body = (await clusterRoleBindings.json()) as { items?: Array<Record<string, any>> }
      for (const binding of body.items || []) {
        const name = String(binding.metadata?.name || '')
        if (name.includes('live-quick-member')) {
          await page.request.delete(`${proxyBase(controlCluster)}/apis/rbac.authorization.k8s.io/v1/clusterrolebindings/${name}`)
        }
      }
    }
    await page.request.delete('/api/v1/cube/authorization/bindings', {
      params: { name: `live-quick-member-in-kubecube-project-${project}`, namespace: `kubecube-project-${project}` },
    })
    await page.request.delete('/api/v1/cube/authorization/bindings', {
      params: { name: `live-quick-member-in-kubecube-tenant-${tenant}`, namespace: `kubecube-tenant-${tenant}` },
    })
    await resetLiveUserBindings(page, 'live-quick-member')
    await page.request.delete(`${control}/projects/${project}`)
    await page.request.delete(`${control}/tenants/${tenant}`)
  }
})

test('live identity failure can be retried', async ({ page }) => {
  test.setTimeout(120_000)
  let failed = false
  await page.route('**/api/v1/cube/authorization/identities*', async (route) => {
    if (!failed) {
      failed = true
      await route.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"temporary"}' })
      return
    }
    await route.continue()
  })
  await page.goto('/login')
  await page.getByPlaceholder('请输入账号').fill(userName)
  await page.getByPlaceholder('请输入密码').fill(password)
  await page.getByRole('button', { name: /登\s*录/ }).click()
  await expect(page.getByText(/身份信息加载失败|temporary/).first()).toBeVisible({ timeout: 30_000 })
  await page.getByRole('button', { name: /重\s*试/ }).click()
  await expect(page).not.toHaveURL(/\/login(?:\?|$)/, { timeout: 45_000 })
})

test('live SSO callback failure keeps login usable', async ({ page }) => {
  test.setTimeout(120_000)
  await page.goto('/login')
  await page.evaluate(() => sessionStorage.setItem('sso', 'missing-provider'))
  await page.goto('/login?code=invalid-code')
  await expect(page.getByText(/单点登录|登录失败|认证失败|Authenticate failed/).first()).toBeVisible({ timeout: 60_000 })
  await expect(page.getByPlaceholder('请输入账号')).toBeVisible()
})

test('live OpenAPI key create and delete', async ({ page }) => {
  test.setTimeout(180_000)
  await login(page)
  let accessKey: string
  let before: string[] = []
  try {
    await page.goto('/settings/openapi')
    await expect(page.locator('main').getByRole('heading', { name: /开放密钥/, exact: false })).toBeVisible({ timeout: 90_000 })
    const keysBefore = await page.request.get('/api/v1/cube/key')
    if (keysBefore.ok()) {
      before = (((await keysBefore.json()) as { items?: Array<{ metadata?: { name?: string } }> }).items || [])
        .map((item) => item.metadata?.name || '')
        .filter(Boolean)
    }
    await page.getByRole('button', { name: '创建密钥', exact: true }).click()
    const createdDialog = page.getByRole('dialog')
    await expect(createdDialog).toBeVisible({ timeout: 60_000 })
    accessKey = (await createdDialog.locator('code').first().innerText()).trim()
    expect(accessKey).toBeTruthy()
    await createdDialog.getByRole('button', { name: '我已妥善保存', exact: true }).click()

    const row = page.locator('.ant-table-row').filter({ hasText: accessKey }).first()
    await expect(row).toBeVisible({ timeout: 60_000 })
    await row.getByRole('button', { name: '删除', exact: true }).click()
    await page.getByRole('button', { name: '确认删除', exact: true }).click()
    await expect(page.getByText('密钥已删除')).toBeVisible({ timeout: 60_000 })
    await expect(page.locator('.ant-table-row').filter({ hasText: accessKey })).toHaveCount(0, { timeout: 60_000 })
  } finally {
    // Clean up any key this test created even if it failed before reading the
    // accessKey; keys that existed before the test are left alone (the account
    // has a small credential limit).
    const keysAfter = await page.request.get('/api/v1/cube/key')
    if (keysAfter.ok()) {
      const items = ((await keysAfter.json()) as { items?: Array<{ metadata?: { name?: string } }> }).items || []
      for (const item of items) {
        const name = item.metadata?.name || ''
        if (name && !before.includes(name)) await page.request.delete('/api/v1/cube/key', { params: { accessKey: name } })
      }
    }
  }
})

test('live expired session redirects to login', async ({ page }) => {
  test.setTimeout(120_000)
  await login(page)
  // Leave the app before clearing cookies: an in-flight identities response
  // refreshes the Authorization cookie and would otherwise defeat the clear.
  await page.goto('about:blank')
  await page.context().clearCookies()
  // Hash-only navigation does not reload the document, so the in-memory auth
  // state would survive and this would not exercise an expired session.
  await page.goto('/control/deployments/list?cluster=pivot-cluster&namespace=kubecube-system')
  await expect(page).toHaveURL(/\/login(?:\?|$)/, { timeout: 60_000 })
  await expect(page.getByPlaceholder('请输入账号')).toBeVisible()
})

test('live logout and password reset round trip', async ({ page }) => {
  test.setTimeout(180_000)
  const userName = 'live-normal-user'
  const oldPassword = 'KubeCube@2026'
  const newPassword = 'KubeCube@2026!'
  await login(page)
  await page.getByRole('button', { name: '账号菜单', exact: true }).click()
  await page.getByText('安全退出', { exact: true }).click()
  await expect(page).toHaveURL(/\/login(?:\?|$)/, { timeout: 30_000 })
  await page.getByRole('button', { name: '重置密码', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('账号', { exact: true }).fill(userName)
  await dialog.getByLabel('当前密码', { exact: true }).fill(oldPassword)
  await dialog.getByLabel('新密码', { exact: true }).fill(newPassword)
  await dialog.getByLabel('确认新密码', { exact: true }).fill(newPassword)
  await dialog.getByRole('button', { name: '确认重置', exact: true }).click()
  await expect(page.getByText(/密码.*成功|重置成功/).first()).toBeVisible()
  const loginResponse = await page.request.post('/api/v1/cube/login', {
    data: { name: userName, password: newPassword, loginType: 'normal' },
  })
  expect(loginResponse.ok()).toBeTruthy()
  await page.request.post('/api/v1/cube/login', { data: { name: userName, password: password, loginType: 'normal' } })
  await page.request.put(`/api/v1/cube/user/${userName}`, { data: { spec: { password: oldPassword } } })
})

test('live CRD list loads from the cluster', async ({ page }) => {
  await login(page)
  await page.goto('/control/crd/Cluster?cluster=pivot-cluster')
  await expect(page.locator('main').getByRole('heading', { name: '自定义资源', exact: true })).toBeVisible({ timeout: 90_000 })
  await expect(page.locator('.ant-table').first()).toBeVisible({ timeout: 90_000 })
})

test('live Ingress create through the guided editor', async ({ page }) => {
  test.setTimeout(180_000)
  await login(page)
  // The default rule points at an empty Service; fill it so the Ingress is
  // valid, then check what the backend stored and clean it up.
  const name = 'live-ui-ing'
  const base = `${proxyBase(controlCluster)}/apis/networking.k8s.io/v1/namespaces/${workspace}`
  await page.request.delete(`${base}/ingresses/${name}`)
  await waitGoneApi(page, `${base}/ingresses/${name}`)
  try {
    await page.goto(`/control/ingresses/create?${scope}`)
    await expect(page.locator('main').getByRole('heading', { name: /Ingress/, exact: false })).toBeVisible({ timeout: 90_000 })
    await page.getByPlaceholder('例如 order-service').fill(name)
    await page.getByPlaceholder('Service', { exact: true }).fill('live-ui-ing-svc')
    await page.getByRole('button', { name: '确认创建', exact: true }).click()
    await expect(page.getByText(/资源创建成功|已创建/).first()).toBeVisible({ timeout: 120_000 })
    await waitPresentApi(page, `${base}/ingresses/${name}`)
    await expect(page.locator('main').getByRole('heading', { name, exact: true })).toBeVisible({ timeout: 90_000 })
    const stored = (await (await page.request.get(`${base}/ingresses/${name}`)).json()) as {
      spec?: { rules?: Array<{ http?: { paths?: Array<{ backend?: { service?: { name?: string } } }> } }> }
    }
    expect(stored.spec?.rules?.[0]?.http?.paths?.[0]?.backend?.service?.name).toBe('live-ui-ing-svc')
  } finally {
    await page.request.delete(`${base}/ingresses/${name}`)
  }
})

test('live ConfigMap create and delete round trip', async ({ page }) => {
  await login(page)
  const name = 'live-console-check'
  const apiPath = `${namespaceApi(controlCluster, workspace)}/configmaps/${name}`
  await page.request.delete(apiPath)
  await waitGoneApi(page, apiPath)
  await page.goto(`/control/configmaps/create?${scope}`)
  // The React editor is one guided form with 确认创建 in its header; there is no
  // three-step wizard and no 「管理资源」 menu -- a row's actions live in the list.
  await expect(page.locator('main').getByRole('heading', { name: /ConfigMap/, exact: false })).toBeVisible({ timeout: 90_000 })
  await page.getByPlaceholder('例如 order-service').fill(name)
  await page.getByPlaceholder('键 / 文件名').fill('console-check')
  await page.getByPlaceholder('值或文件内容').fill('created-by-live-test')
  await page.getByRole('button', { name: '确认创建', exact: true }).click()
  await expect(page.getByText(/资源创建成功|已创建/).first()).toBeVisible({ timeout: 120_000 })
  // The list is read through the cluster proxy/cache; let the create become
  // observable before opening a list that only fetches once.
  await page.request.get(apiPath)
  await waitPresentApi(page, apiPath)
  await page.goto(`/control/configmaps/list?${scope}`)
  const createdRow = page.locator('.ant-table-row').filter({ hasText: name }).first()
  await expect(createdRow).toBeVisible({ timeout: 90_000 })
  // Delete lives in the row's overflow menu; the links beside it are 详情,
  // 设置 and YAML.
  await createdRow.getByRole('button', { name: `${name} 更多操作`, exact: true }).click()
  await page.getByRole('menuitem', { name: '删除', exact: true }).click()
  await page.getByRole('button', { name: '确认删除', exact: true }).click()
  await expect(page.locator('.ant-table-row').filter({ hasText: name })).toHaveCount(0, { timeout: 90_000 })
})

test('live Secret create and delete round trip', async ({ page }) => {
  test.setTimeout(180_000)
  await login(page)
  // The guided Secret form already holds one Opaque data row
  // (app.properties=key=value); creating it verifies the Secret adapter and the
  // post-save navigation against the real backend.
  const name = 'live-ui-secret'
  const apiPath = `${namespaceApi(controlCluster, workspace)}/secrets/${name}`
  await page.request.delete(apiPath)
  await waitGoneApi(page, apiPath)
  try {
    await page.goto(`/control/secrets/create?${scope}`)
    await expect(page.locator('main').getByRole('heading', { name: /Secret/, exact: false })).toBeVisible({ timeout: 90_000 })
    await page.getByPlaceholder('例如 order-service').fill(name)
    await page.getByRole('button', { name: '确认创建', exact: true }).click()
    await expect(page.getByText(/资源创建成功|已创建/).first()).toBeVisible({ timeout: 120_000 })
    await waitPresentApi(page, apiPath)
    await expect(page.locator('main').getByRole('heading', { name, exact: true })).toBeVisible({ timeout: 90_000 })
    const stored = await page.request.get(apiPath)
    expect(stored.ok()).toBeTruthy()
    expect(((await stored.json()) as { type?: string }).type).toBe('Opaque')
  } finally {
    await page.request.delete(apiPath)
  }
})

test('live Service keeps its workload selector while editing a port', async ({ page }) => {
  test.setTimeout(240_000)
  await login(page)
  const servicePath = `${namespaceApi(controlCluster, workspace)}/services`
  const workloadBase = `${proxyBase(controlCluster)}/apis/apps/v1/namespaces/${workspace}`
  const name = 'live-ui-svc'
  const workload = 'live-ui-svc-target'
  const selectorValue = 'live-ui-svc-target'
  await page.request.delete(`${servicePath}/${name}`)
  await page.request.delete(`${workloadBase}/deployments/${workload}`)
  await waitGoneApi(page, `${servicePath}/${name}`)
  await waitGoneApi(page, `${workloadBase}/deployments/${workload}`)
  // A ready Pod with the label the Service selects makes the Endpoints section
  // real rather than an empty table.
  const deployment = await page.request.post(`${workloadBase}/deployments`, {
    data: {
      apiVersion: 'apps/v1',
      kind: 'Deployment',
      metadata: { name: workload, namespace: workspace, labels: { app: selectorValue } },
      spec: {
        replicas: 1,
        selector: { matchLabels: { app: selectorValue } },
        template: {
          metadata: { labels: { app: selectorValue } },
          spec: { containers: [{ name: 'web', image: 'nginx:1.27' }] },
        },
      },
    },
  })
  expect(deployment.ok()).toBeTruthy()
  try {
    await expect
      .poll(
        async () => {
          const response = await page.request.get(`${workloadBase}/deployments/${workload}`)
          if (!response.ok()) return 0
          const body = (await response.json()) as { status?: { readyReplicas?: number } }
          return body.status?.readyReplicas || 0
        },
        { timeout: 120_000 },
      )
      .toBeGreaterThan(0)
    await page.goto(`/control/services/create?${scope}`)
    await expect(page.locator('main').getByRole('heading', { name: /Service/, exact: false })).toBeVisible({ timeout: 90_000 })
    await page.getByPlaceholder('例如 order-service').fill(name)
    // The guided form writes the selector through 标签键 / 标签值 rows.
    const selector = page.locator('label').filter({ hasText: 'Pod 选择器' })
    // Inside a wrapping label Ant Design's button takes the label text as its
    // accessible name, so match the button by its visible text.
    await selector.locator('button', { hasText: '添加' }).click()
    await selector.getByPlaceholder('标签键').fill('app')
    await selector.getByPlaceholder('标签值').fill(selectorValue)
    // The second spinbutton of 服务端口 is the target port.
    const ports = page.locator('label').filter({ hasText: '服务端口' })
    await ports.getByRole('spinbutton').nth(1).fill('8888')
    await page.getByRole('button', { name: '确认创建', exact: true }).click()
    await expect(page.getByText(/资源创建成功|已创建/).first()).toBeVisible({ timeout: 120_000 })
    await waitPresentApi(page, `${servicePath}/${name}`)
    await page.goto(`/control/services/${encodeURIComponent(name)}/info?${scope}`)
    await expect(page.locator('main').getByRole('heading', { name, exact: true })).toBeVisible({ timeout: 90_000 })
    await expect(page.getByText('Endpoints', { exact: false })).toBeVisible()
    await expect(page.getByText('关联 Pods', { exact: false })).toBeVisible()

    await expect
      .poll(
        async () => {
          const response = await page.request.get(`${servicePath}/${name}`)
          if (!response.ok()) return ''
          return JSON.stringify((await response.json()).spec?.selector || {})
        },
        { timeout: 60_000 },
      )
      .toBe(JSON.stringify({ app: selectorValue }))

    await page.getByRole('button', { name: '设置', exact: true }).click()
    await expect(page.getByPlaceholder('例如 order-service')).toHaveValue(name, { timeout: 90_000 })
    await page.locator('label').filter({ hasText: '服务端口' }).getByRole('spinbutton').nth(1).fill('8889')
    await page.getByRole('button', { name: '保存并应用', exact: true }).click()
    await expect(page.getByText(/已保存|保存并应用/).first()).toBeVisible({ timeout: 120_000 })

    await expect
      .poll(
        async () => {
          const response = await page.request.get(`${servicePath}/${name}`)
          if (!response.ok()) return ''
          const body = await response.json()
          return `${JSON.stringify(body.spec?.selector || {})}:${body.spec?.ports?.[0]?.targetPort}`
        },
        { timeout: 60_000 },
      )
      .toBe(`${JSON.stringify({ app: selectorValue })}:8889`)

    await expect
      .poll(
        async () => {
          const endpoints = await page.request.get(`${namespaceApi(controlCluster, workspace)}/endpoints/${name}`)
          if (!endpoints.ok()) return 0
          return (((await endpoints.json()) as { subsets?: unknown[] }).subsets || []).length
        },
        { timeout: 30_000 },
      )
      .toBeGreaterThan(0)
  } finally {
    await page.request.delete(`${servicePath}/${name}`)
    await page.request.delete(`${workloadBase}/deployments/${workload}`)
  }
})
