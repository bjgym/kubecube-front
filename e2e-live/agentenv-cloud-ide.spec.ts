import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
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

// Only trust the disposable workspace created by the fixture. This check requires
// the built-in AgentEnv extension and a browser that can load VS Code WebViews.
async function seedWorkspace(editor: Page, envId: string) {
  await editor.bringToFront()
  const trust = editor.locator('.monaco-dialog-box:visible').filter({ hasText: /是否信任此文件夹中的文件的作者|Do you trust the authors/ })
  if (
    await trust.waitFor({ state: 'visible', timeout: 12_000 }).then(
      () => true,
      () => false,
    )
  ) {
    await trust
      .locator('.monaco-button')
      .filter({ hasText: /是.*信任|Yes, I trust/ })
      .click()
    await expect(trust).toBeHidden()
  }
  await editor.locator('.activitybar [aria-label*="AgentEnv"]').first().click()
  // A WebView can replace its frames during startup.
  await expect(async () => {
    for (const frame of editor.frames()) {
      const refresh = frame.locator('#refresh-btn')
      if (!(await refresh.isVisible())) continue
      await refresh.click({ timeout: 3000 })
      await expect(frame.locator('#env-id')).toContainText(envId, { timeout: 5000 })
      return
    }
    throw new Error('AgentEnv sidebar missing. Check WebView availability and the sidecar trust store.')
  }).toPass({ timeout: 40_000 })

  const terminal = editor.locator('.terminal-wrapper.active .xterm:visible').first()
  const openTerminal = async (label: string, host: RegExp) => {
    await editor.keyboard.press('F1')
    const palette = editor.locator('.quick-input-widget:visible').first()
    await palette.locator('input:visible').fill('>' + label)
    await expect(palette.locator('.monaco-list-row:visible').filter({ hasText: label }).first()).toBeVisible()
    await editor.keyboard.press('Enter')
    await expect(palette).toBeHidden()
    await expect.poll(() => terminal.innerText()).toMatch(host)
  }
  await openTerminal('打开 IDE 本地终端', /@(?:env-[0-9a-f]+-)?ide-vscode-[a-z0-9-]+:/)
  await openTerminal('打开 Runtime 终端', /@(?:env-[0-9a-f]+-)?runtime-[a-z0-9-]+:/)
  await terminal.click()
  await editor.keyboard.type(
    'cd /workspace && set -C && head -c 7340032 /dev/urandom > live.bin && echo sample > .env.live && echo omit.txt > .agentenvignore && echo sample > omit.txt && sha256sum live.bin',
  )
  await editor.keyboard.press('Enter')
  const checksum = async () => (await terminal.innerText()).replace(/\s/g, '').match(/([a-f0-9]{64})live\.bin/)?.[1]
  await expect.poll(checksum).toBeTruthy()
  return (await checksum())!
}

async function checkWorkspaceExport(page: Page, ai: AIEnvironmentRecord, digest: string) {
  const path = api + '/' + ai.id
  const runtime = '/api/v1/agentenv/v1/environments/' + ai.environment_id
  const releases: string[] = []
  page.on('request', (req) => {
    const url = new URL(req.url()).pathname
    if ((req.method() === 'POST' && url === path + '/stop') || (req.method() === 'DELETE' && [path, runtime].includes(url)))
      releases.push(url)
  })
  const workbench = page.getByRole('dialog', { name: 'AI 工作台' })
  await workbench.getByRole('button', { name: '关闭', exact: true }).click()
  await expect(workbench).toBeHidden()
  const row = page.getByRole('row').filter({ hasText: ai.name })
  await row.getByRole('button', { name: /^停\s*用$/ }).click()
  const confirm = page.getByRole('dialog', { name: /停用 AI 工作环境/ })
  await expect(confirm).toContainText('当前集群未启用对象存储归档')
  const link = confirm.getByRole('link', { name: '导出工作区' })
  await expect(link).toHaveAttribute('href', runtime + '/workspace/export.tar.gz')
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 150_000 }), link.click()])
  try {
    expect(download.suggestedFilename()).toBe('workspace.tar.gz')
    expect(await download.failure()).toBeNull()
    // CDP saves on the browser host. Read only known test members, never extract the archive to disk.
    const file = await download.path()
    const files = execFileSync('tar', ['-tzf', file], { encoding: 'utf8' }).split('\n')
    expect(files).toContain('vscode/User/settings.json')
    expect(files).not.toContain('workspace/.env.live')
    expect(files).not.toContain('workspace/omit.txt')
    const marker = execFileSync('tar', ['-xzOf', file, 'workspace/live.bin'], { maxBuffer: 8 * 1024 * 1024 })
    expect(marker.length).toBe(7 * 1024 * 1024)
    expect(createHash('sha256').update(marker).digest('hex')).toBe(digest)
  } finally {
    await download.delete()
  }
  await confirm.getByRole('button', { name: /取\s*消/ }).click()
  await expect(confirm).toBeHidden()
  expect(releases).toEqual([])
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
  const trigger = row.getByTestId(triggerId).getByRole('button')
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
  const digest =
    process.env.KUBECUBE_LIVE_IDE_NO_S3 === '1'
      ? await test.step('Refresh the AgentEnv sidebar and seed the workspace via the Runtime terminal', () =>
          seedWorkspace(editor, ai.environment_id!))
      : undefined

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
  await page.getByRole('dialog', { name: 'AI 工作台' }).getByTestId(triggerId).getByRole('button').click()
  await page.getByRole('button', { name: '停止 IDE' }).click()
  const stop = page.getByRole('dialog', { name: /停止.*云端 IDE/ })
  await expect(stop).toContainText(ai.name)
  await stop.getByRole('button', { name: '确认停止' }).click()
  await expect.poll(async () => (await read(ide)).status).toBe('stopped')
  if (digest) {
    await test.step('Download the workspace and cancel deactivation', () => checkWorkspaceExport(page, ai, digest))
  }
  const final: AIEnvironmentRecord = (await read(path)).environment
  expect(final.state).toBe('ready')
  expect(final.environment_id).toBe(ai.environment_id)
})
