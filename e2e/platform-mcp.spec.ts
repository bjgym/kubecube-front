import { expect, test, type Page, type Route } from '@playwright/test'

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

test('narrow OpenAPI rows keep the masked key state and last use in view', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 812 })
  await login(page, '/settings/openapi')
  const row = page.locator('main tr[data-row-key]').first()
  await expect(row.getByRole('cell')).toHaveCount(1)
  await expect(row).toContainText('AccessKey')
  await expect(row).toContainText('最近使用')
  await expect(row).toContainText(/仅创建时展示|不可见/)
  expect(await row.locator('td').evaluate((cell) => cell.scrollWidth - cell.clientWidth)).toBeLessThanOrEqual(1)
})

interface GrantFixture {
  id: string
  owner: string
  client: string
  description?: string
  tools?: string[]
  createdAt: string
  expiresAt: string
  revoked: boolean
  revokedAt?: string
}

const capabilities = {
  total: 3,
  items: [
    {
      name: 'list_clusters',
      title: '查询集群',
      description: 'List clusters visible to the user.',
      readOnly: true,
      assistantOnly: false,
      grantable: true,
    },
    {
      name: 'navigate',
      title: '打开控制台页面',
      description: 'Open a console page.',
      readOnly: true,
      assistantOnly: true,
      grantable: false,
    },
    {
      name: 'update_user',
      title: '修改用户',
      description: 'Update a platform user.',
      readOnly: false,
      assistantOnly: false,
      grantable: true,
    },
  ],
}

function toolCallResult(id: number, structured: unknown, isError = false) {
  return {
    jsonrpc: '2.0',
    id,
    result: {
      content: [{ type: 'text', text: JSON.stringify(structured) }],
      isError,
      structuredContent: structured,
      _meta: { 'kubecube.io/mode': 'assistant' },
    },
  }
}

test('the personal centre manages platform grants and revokes them without touching resource sessions', async ({ page }) => {
  const now = Date.now()
  let grants: GrantFixture[] = [
    {
      id: 'g-active',
      owner: 'admin',
      client: 'Claude Code',
      description: '个人终端',
      tools: ['list_clusters'],
      createdAt: new Date(now - 3_600_000).toISOString(),
      expiresAt: new Date(now + 3_600_000).toISOString(),
      revoked: false,
    },
    {
      id: 'g-revoked',
      owner: 'admin',
      client: 'ci-runner',
      description: '旧的外部客户端',
      tools: [],
      createdAt: new Date(now - 7_200_000).toISOString(),
      expiresAt: new Date(now - 3_600_000).toISOString(),
      revoked: true,
      revokedAt: new Date(now - 3_600_000).toISOString(),
    },
  ]
  let createPayload: Record<string, unknown> | null = null
  const revoked: string[] = []

  const json = (data: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(data) })
  await page.route('**/api/v1/cube/platformmcp/**', async (route: Route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname.slice('/api/v1/cube/platformmcp'.length)
    if (path === '/grants' && request.method() === 'GET') {
      return route.fulfill(json({ items: grants, total: grants.length }))
    }
    if (path === '/grants' && request.method() === 'POST') {
      createPayload = JSON.parse(request.postData() || '{}') as Record<string, unknown>
      const created: GrantFixture = {
        id: 'g-e2e',
        owner: 'admin',
        client: String(createPayload.client || 'e2e-client'),
        description: typeof createPayload.description === 'string' ? createPayload.description : undefined,
        tools: Array.isArray(createPayload.tools) ? (createPayload.tools as string[]) : [],
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + Number(createPayload.expiresInSeconds || 86_400) * 1000).toISOString(),
        revoked: false,
      }
      grants = [created, ...grants]
      return route.fulfill(json({ grant: created, token: 'kcpmcp_e2e.secret' }))
    }
    const revokeMatch = path.match(/^\/grants\/([^/]+)\/revoke$/)
    if (revokeMatch && request.method() === 'POST') {
      const id = decodeURIComponent(revokeMatch[1])
      revoked.push(id)
      const grant = grants.find((item) => item.id === id)
      if (grant) {
        grant.revoked = true
        grant.revokedAt = new Date().toISOString()
      }
      return route.fulfill(json({ grant }))
    }
    if (path === '/capabilities' && request.method() === 'GET') return route.fulfill(json(capabilities))
    if (path === '/me' && request.method() === 'GET') return route.fulfill(json({ user: 'admin' }))
    return route.fulfill(json({ message: `unexpected platformmcp request ${request.method()} ${path}` }, 404))
  })

  await login(page, '/settings/platform-mcp')

  const pageRoot = page.locator('[data-test="platform-mcp-page"]')
  await expect(pageRoot).toBeVisible()
  await expect(page.getByRole('heading', { name: '平台 MCP 授权', exact: true })).toBeVisible()
  await expect(page.getByText('平台 MCP 与资源 MCP 相互隔离', { exact: true })).toBeVisible()
  await expect(page.getByRole('row').filter({ hasText: 'Claude Code' }).first()).toContainText('有效')
  await expect(page.getByRole('row').filter({ hasText: 'ci-runner' }).first()).toContainText('已吊销')
  await expect(page.getByRole('row').filter({ hasText: 'navigate' }).first()).toContainText('仅助手')
  await expect(page.getByRole('row').filter({ hasText: '查询集群' }).first()).toContainText('可授权')

  const desktop = page.viewportSize()!
  await page.setViewportSize({ width: 320, height: 812 })
  const client = pageRoot.getByRole('row').filter({ hasText: 'Claude Code' }).first()
  const capability = pageRoot.getByRole('row').filter({ hasText: '查询集群' }).first()
  await expect(client.getByRole('cell')).toHaveCount(1)
  await expect(client.getByRole('button', { name: /^吊\s*销$/ })).toBeVisible()
  await expect(capability.getByRole('cell')).toHaveCount(1)
  await expect(capability).toContainText('list_clusters')
  await expect(capability).toContainText('只读')
  await expect(capability).toContainText('可授权')
  for (const row of [client, capability]) {
    expect(await row.locator('td').evaluate((cell) => cell.scrollWidth - cell.clientWidth)).toBeLessThanOrEqual(1)
  }
  await page.setViewportSize(desktop)

  await expect(page.locator('[data-test="platform-mcp-manual-agentenv"]')).toBeVisible()
  await expect(page.locator('[data-test="platform-mcp-resource-groups"]')).toBeVisible()

  await page.locator('[data-test="platform-mcp-create"]').click()
  const createDialog = page.getByRole('dialog', { name: '新建平台 MCP 授权' })
  await expect(createDialog).toBeVisible()
  await createDialog.getByPlaceholder('例如 Claude Code 或 vscode').fill('e2e-client')
  await createDialog.getByRole('checkbox', { name: '授权全部可授权平台能力' }).check()
  await createDialog.getByRole('button', { name: '签发授权', exact: true }).click()

  const onboarding = page.getByRole('dialog').filter({ hasText: '平台 MCP 授权已创建' })
  await expect(onboarding).toBeVisible()
  await expect(onboarding.getByLabel('MCP 令牌明文')).toHaveValue('kcpmcp_e2e.secret')
  await expect(onboarding.getByText(/\/mcp\/platform/).first()).toBeVisible()
  await expect(onboarding.getByLabel('dsh 配置')).toHaveValue(/serverName: kubecube-platform/)
  expect(await onboarding.getByLabel('dsh 配置').inputValue()).toContain(new URL('/mcp/platform', page.url()).href)
  await onboarding.getByRole('button', { name: '我已妥善保存', exact: true }).click()
  await expect(onboarding).toBeHidden()
  await expect(page.getByRole('row').filter({ hasText: 'e2e-client' }).first()).toContainText('有效')
  expect(createPayload).toMatchObject({ client: 'e2e-client', tools: [], expiresInSeconds: 86400 })

  const activeRow = page.getByRole('row').filter({ hasText: 'Claude Code' }).first()
  await activeRow.getByRole('button', { name: /吊\s*销/ }).click()
  const confirm = page.getByRole('dialog').filter({ hasText: '吊销平台 MCP 授权' })
  await expect(confirm).toBeVisible()
  await confirm.getByRole('button', { name: '吊销授权', exact: true }).click()
  await expect(page.getByRole('row').filter({ hasText: 'Claude Code' }).first()).toContainText('已吊销')
  expect(revoked).toContain('g-active')
})

test('the assistant uses only the platform MCP, opens associated pages and confirms non-read-only tools', async ({ page }) => {
  const rpcCalls: Array<{ path: string; method: string; name?: string; authorization?: string }> = []
  const resourceRequests: string[] = []
  const assistantCalls: string[] = []
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname
    if (path === '/mcp' || (path.startsWith('/mcp/') && path !== '/mcp/platform')) resourceRequests.push(path)
  })

  // The drawer uses the model-only WebSocket path; no deterministic planner is
  // available anymore, so the test server must drive every tool call.
  await page.route('**/api/v1/agentenv/v1/assistant', async (route: Route) => {
    assistantCalls.push(`GET ${new URL(route.request().url()).pathname}`)
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        available: true,
        mode: 'unavailable',
        planner: 'dsh',
        endpoint: '/v1/assistant',
        resourceSession: false,
        credentialToModel: false,
        humanConfirmation: true,
      }),
    })
  })
  const assistantWire: Array<Record<string, unknown>> = []
  let assistantCallId = 0
  await page.routeWebSocket('**/api/v1/agentenv/v1/assistant', (ws) => {
    ws.onMessage((raw) => {
      const frame = JSON.parse(typeof raw === 'string' ? raw : raw.toString('utf8')) as Record<string, unknown>
      assistantWire.push(frame)
      if (frame.type === 'start') return
      if (frame.type === 'prompt') {
        const text = typeof frame.text === 'string' ? frame.text : ''
        assistantCallId += 1
        const name = text.includes('修改用户') ? 'update_user' : 'list_clusters'
        ws.send(
          JSON.stringify({
            type: 'tool',
            id: `e2e-${assistantCallId}`,
            name,
            arguments: name === 'update_user' ? { user: 'alice' } : {},
          }),
        )
        return
      }
      if (frame.type === 'result') {
        ws.send(JSON.stringify({ type: 'message', text: '平台工具已返回结果。' }))
        ws.send(JSON.stringify({ type: 'done' }))
      }
    })
  })

  await page.route('**/mcp/platform', async (route: Route) => {
    const request = route.request()
    const body = JSON.parse(request.postData() || '{}') as {
      id?: number
      method?: string
      params?: { name?: string; arguments?: Record<string, unknown> }
    }
    rpcCalls.push({
      path: new URL(request.url()).pathname,
      method: body.method || '',
      name: body.params?.name,
      authorization: request.headers()['authorization'],
    })
    const id = body.id ?? 0
    if (body.method === 'initialize') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          jsonrpc: '2.0',
          id,
          result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'test', version: '1' } },
        }),
      })
    }
    if (body.method === 'tools/list') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          jsonrpc: '2.0',
          id,
          result: {
            tools: [
              {
                name: 'list_clusters',
                title: '查询集群',
                description: 'List clusters.',
                annotations: { readOnlyHint: true, destructiveHint: false },
              },
              {
                name: 'update_user',
                title: '修改用户',
                description: 'Update a platform user.',
                annotations: { readOnlyHint: false, destructiveHint: true },
              },
            ],
          },
        }),
      })
    }
    if (body.method === 'tools/call' && body.params?.name === 'list_clusters') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          toolCallResult(id, {
            result: { items: [{ name: 'production-shanghai', displayName: '生产集群' }], total: 1 },
            navigation: { path: '/platform/cluster/list', label: '集群列表' },
          }),
        ),
      })
    }
    if (body.method === 'tools/call' && body.params?.name === 'update_user') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(toolCallResult(id, { result: { updated: true } })),
      })
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify({ code: 400, message: 'unsupported test method' }) }],
          isError: true,
        },
      }),
    })
  })

  await login(page, `/control/deployments/list?${scope}`)
  await page.getByRole('button', { name: '打开 KubeCube 助手', exact: true }).click()
  const assistant = page.locator('[data-test="platform-assistant"]')
  await expect(assistant).toBeVisible()
  // The status API is preserved; it no longer implies a local-planning fallback.
  await expect(page.locator('[data-test="platform-assistant-runtime"]')).toContainText('小助手运行时或模型不可用，请联系平台管理员。')
  await expect(page.locator('[data-test="platform-assistant-runtime"]')).not.toContainText('已接入平台模型')

  const quickClusters = page.getByRole('button', { name: '查看集群', exact: true })
  await expect(quickClusters).toBeEnabled()
  await quickClusters.click()

  await expect(page).toHaveURL(/\/platform\/cluster\/list/)
  const messages = page.locator('[data-test="platform-assistant-messages"]')
  await expect(messages).toContainText('已返回 1 项')
  await expect(messages).toContainText('已自动打开「集群列表」')
  expect(rpcCalls.some((call) => call.method === 'initialize')).toBe(true)
  expect(rpcCalls.some((call) => call.method === 'tools/list')).toBe(true)
  expect(rpcCalls.filter((call) => call.method === 'tools/call' && call.name === 'list_clusters')).toHaveLength(1)
  expect(rpcCalls.every((call) => call.path === '/mcp/platform')).toBe(true)
  expect(rpcCalls.every((call) => call.authorization === undefined)).toBe(true)
  expect(resourceRequests).toEqual([])
  // The first prompt carries start before prompt, and the tool call is relayed
  // from the browser's MCP result.
  expect(assistantWire[0]?.type).toBe('start')
  expect(assistantWire[1]?.type).toBe('prompt')
  expect(assistantWire.some((frame) => frame.type === 'result')).toBe(true)
  expect(assistantCalls).toEqual(['GET /api/v1/agentenv/v1/assistant'])

  await page.getByLabel('平台助手输入').fill('修改用户')
  await page.getByRole('button', { name: /发\s*送/ }).click()
  const confirm = page.getByRole('dialog').filter({ hasText: '确认执行平台操作' })
  await expect(confirm).toBeVisible()
  expect(rpcCalls.filter((call) => call.method === 'tools/call' && call.name === 'update_user')).toHaveLength(0)
  await confirm.getByRole('button', { name: '确认执行', exact: true }).click()
  await expect.poll(() => rpcCalls.filter((call) => call.method === 'tools/call' && call.name === 'update_user').length).toBe(1)
  expect(resourceRequests).toEqual([])
})
