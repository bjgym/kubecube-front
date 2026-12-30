import { randomUUID } from 'node:crypto'
import { chromium, expect, test as base, type Page } from '@playwright/test'
import type { AIEnvironmentOptions, AIEnvironmentRecord } from '../src/api/agent-environment'
import { controlCluster, password, scope, userName, workspace } from './env'

const cdp = process.env.KUBECUBE_LIVE_IDE_CDP
const api = '/api/v1/agentenv/v1/ai-environments'
const source = { cluster: controlCluster, namespace: workspace }
const home = '/control/agentenv/environments?' + scope

async function createEnvironment(page: Page, name: string) {
  const options = await page.request.get(api + '/options', { params: source })
  expect(options.status()).toBe(200)
  const { templates, models, unlimitedAllowed }: AIEnvironmentOptions = await options.json()
  expect(unlimitedAllowed, 'Use a dedicated project member').toBe(false)
  const template = templates.find((item) => item.name === 'builtin-agent-runtime' && !item.disabled_reason)
  if (!template) throw new Error('The project needs the built-in AI runtime template')
  const model = template.model_required && !template.llm_provider_id ? models[0] : undefined
  const result = await page.request.post(api, {
    data: {
      ...source,
      name,
      template_id: template.id,
      ttl_seconds: 1800,
      llm_provider_id: model?.provider_id,
      llm_model: model?.model,
    },
  })
  expect(result.status()).toBe(202)
}

// Use the authenticated page context for teardown even if the create response is lost.
const test = base.extend<{ ai: AIEnvironmentRecord }>({
  browser: [
    async ({ browserName }, use) => {
      expect(browserName).toBe('chromium')
      if (!cdp) throw new Error('A browser sidecar is required')
      const browser = await chromium.connectOverCDP(cdp)
      try {
        await use(browser)
      } finally {
        await browser.close()
      }
    },
    { scope: 'worker' },
  ],
  ai: async ({ page }, use) => {
    for (const key of ['BASE_URL', 'TENANT', 'PROJECT', 'CLUSTER', 'NAMESPACE', 'USER', 'PASSWORD']) {
      if (!process.env['KUBECUBE_LIVE_' + key]) throw new Error('Set KUBECUBE_LIVE_' + key + ' for this test')
    }
    await page.goto('/login')
    await page.getByPlaceholder('请输入账号').fill(userName)
    await page.getByPlaceholder('请输入密码').fill(password)
    await page.getByRole('button', { name: /登\s*录/ }).click()
    await page.waitForURL((url) => url.pathname !== '/login')
    const name = 'ide-live-' + randomUUID()
    const lookup = async () => {
      const result = await page.request.get(api, { params: source })
      expect(result.status()).toBe(200)
      const data: { items: AIEnvironmentRecord[] } = await result.json()
      return data.items.find(
        (item) => item.name === name && item.owner_user === userName && item.cluster === controlCluster && item.namespace === workspace,
      )
    }
    try {
      await createEnvironment(page, name)
      await expect.poll(async () => (await lookup())?.state, { timeout: 180_000 }).toMatch(/^(ready|failed|stopped)$/)
      const record = await lookup()
      if (!record?.environment_id || record.state !== 'ready') throw new Error('AI runtime did not become ready: ' + name)
      await use(record)
    } finally {
      await expect
        .poll(
          async () => {
            const record = await lookup()
            if (!record) return true
            if (record.state !== 'preparing') {
              const result = await page.request.delete(api + '/' + encodeURIComponent(record.id))
              expect([200, 404, 409]).toContain(result.status())
            }
            return false
          },
          { timeout: 120_000, message: 'Remove only the test environment ' + name },
        )
        .toBe(true)
    }
  },
})

test.skip(!cdp, 'Set KUBECUBE_LIVE_IDE_CDP to opt into live Cloud IDE testing with a sidecar')
test.use({ trace: 'off', screenshot: 'off' })
test.describe.configure({ retries: 0, timeout: 480_000 })

test('a project member renews an AI runtime without disconnecting its Cloud IDE', async ({ page, ai }) => {
  await page.goto(home)
  const row = page.getByRole('row').filter({ hasText: ai.name })
  const triggerId = 'agentenv-cloud-ide-' + ai.environment_id
  const trigger = row.getByTestId(triggerId)
  const ide = '/api/v1/agentenv/v1/environments/' + ai.environment_id + '/ide'
  await trigger.click()
  await page.getByRole('button', { name: '启动 VS Code' }).click()
  const open = page.getByRole('button', { name: '打开 VS Code' })
  await expect(open).toBeEnabled({ timeout: 180_000 })

  const channels: { sent: boolean; received: boolean; closed: boolean }[] = []
  page.context().once('page', (tab) => {
    tab.on('websocket', (socket) => {
      if (!new URL(socket.url()).pathname.startsWith(ide + '/vscode/proxy/')) return
      const channel = { sent: false, received: false, closed: false }
      channels.push(channel)
      socket.on('framesent', () => {
        channel.sent = true
      })
      socket.on('framereceived', () => {
        channel.received = true
      })
      socket.on('close', () => {
        channel.closed = true
      })
    })
  })
  const [editor] = await Promise.all([page.context().waitForEvent('page'), open.click()])
  await expect(editor.locator('.monaco-workbench').first()).toBeVisible()
  const active = () => channels.filter((ch) => ch.sent && ch.received && !ch.closed)
  await expect.poll(() => active().length).toBeGreaterThan(0)
  const original = active()

  await page.bringToFront()
  if (await open.isVisible()) await trigger.click()
  await row.getByRole('button', { name: /续\s*期/ }).click()
  const renew = page.getByRole('dialog', { name: '续期 AI 工作环境' })
  await expect(renew).toContainText(ai.name)
  await renew.getByRole('combobox', { name: '续期时长' }).click()
  await page.locator('.ant-select-dropdown:visible').getByText('2 小时', { exact: true }).click()
  const path = api + '/' + ai.id
  const [response] = await Promise.all([
    page.waitForResponse((res) => new URL(res.url()).pathname === path + '/renew'),
    renew.getByRole('button', { name: /续\s*期/ }).click(),
  ])
  expect(response.status()).toBe(200)
  const read = async (url: string) => {
    const result = await page.request.get(url)
    expect(result.status()).toBe(200)
    return result.json()
  }
  const renewed: AIEnvironmentRecord = (await read(path)).environment
  expect(renewed.environment_id).toBe(ai.environment_id)
  expect(Date.parse(renewed.expires_at ?? '') - Date.parse(ai.expires_at ?? '')).toBe(7_200_000)
  expect((await read(ide)).status).toBe('running')
  expect(original.every((ch) => !ch.closed)).toBe(true)
  await editor.close()

  await row.getByRole('button', { name: '打开 AI 工作台', exact: true }).click()
  await page.getByRole('dialog', { name: 'AI 工作台' }).getByTestId(triggerId).click()
  await page.getByRole('button', { name: '停止 IDE' }).click()
  const stop = page.getByRole('dialog', { name: /停止.*云端 IDE/ })
  await expect(stop).toContainText(ai.name)
  await stop.getByRole('button', { name: '确认停止' }).click()
  await expect.poll(async () => (await read(ide)).status).toBe('stopped')
  const final: AIEnvironmentRecord = (await read(path)).environment
  expect(final.state).toBe('ready')
  expect(final.environment_id).toBe(ai.environment_id)
})
