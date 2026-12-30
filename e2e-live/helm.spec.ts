import { randomUUID } from 'node:crypto'
import { test as base, expect, type Browser, type BrowserContext, type Page, type Locator } from '@playwright/test'
import type { Action, Change, Inventory, Release, SourceSelection } from '../src/api/helm'
import { controlCluster, namespaceApi, password, projectName, scope, userName, workspace } from './env'

// Opt in per source with either a disposable ConfigMap chart or podinfo.
// Test data must be non-sensitive. Both versions expose the same string Values field.
// Repository setup, grants and role bindings are deliberately outside this test.
const env = (key: string) => process.env['KUBECUBE_LIVE_HELM_' + key] || ''
const prefix = env('PREFIX') || 'kc-helm'
const replicas = Number(env('REPLICAS') || '1')
const root = '/api/v1/cube/helm'
const query = '?' + scope
const actionTimeout = 530_000
const basePath = '/control/helm/'
const user = (role: 'REQUESTER' | 'REVIEWER') => env(role + '_USER') || userName
const secret = (role: 'REQUESTER' | 'REVIEWER') =>
  env(role + '_PASSWORD') || (!env(role + '_USER') || user(role) === userName ? password : '')
const writer = user('REQUESTER')
const reviewer = user('REVIEWER')
const note = 'KubeCube Helm live '
const sourceTypes = ['git', 'https'] as const
type Source = (typeof sourceTypes)[number]
interface Fixture {
  type: Source
  deployment: boolean
  valueKey: string
  repo: string
  chart: string
  path: string
  valuesFile: string
  version: string
  upgrade: string
}
function fixture(type: Source): Fixture {
  const git = type === 'git'
  const key = type.toUpperCase() + '_'
  const deployment = env('RESOURCE') ? env('RESOURCE') === 'deployment' : env(key + 'CHART') === 'podinfo'
  return {
    type,
    deployment,
    valueKey: env('VALUE_KEY') || (deployment ? 'ui.message' : 'message'),
    repo: env(key + 'REPO'),
    chart: env(key + 'CHART'),
    path: git ? env('GIT_PATH') : '',
    valuesFile: git ? env('GIT_VALUES_FILE') : '',
    version: env(key + (git ? 'REF' : 'VERSION')),
    upgrade: env(key + (git ? 'UPGRADE_REF' : 'UPGRADE_VERSION')),
  }
}

interface Sessions {
  admin?: Page
  requester: Page
  approver: Page
}
async function login(page: Page, name: string, pass: string, path: string) {
  page.setDefaultTimeout(60_000)
  await page.goto('/login?next=' + encodeURIComponent(path))
  await page.getByPlaceholder('请输入账号').fill(name)
  await page.getByPlaceholder('请输入密码').fill(pass)
  await page.getByRole('button', { name: /登\s*录/ }).click()
  await expect(page).not.toHaveURL(/\/login/)
}

async function authenticate(browser: Browser, baseURL: string | undefined, contexts: BrowserContext[], role: 'REQUESTER' | 'REVIEWER') {
  const ctx = await browser.newContext({ baseURL, ignoreHTTPSErrors: true, locale: 'zh-CN' })
  contexts.push(ctx)
  const page = await ctx.newPage()
  await login(page, user(role), secret(role), basePath + 'releases' + query)
  await expect(page.getByTestId('helm-console')).toBeVisible()
  return page
}
const test = base.extend<{ sessions: Sessions }>({
  sessions: async ({ page, browser, baseURL }, use) => {
    expect(writer, 'A separate reviewer must approve this test release').not.toBe(reviewer)
    expect(!!secret('REQUESTER') && !!secret('REVIEWER'), 'Set requester and reviewer credentials').toBe(true)
    expect(prefix).toMatch(/^[a-z0-9](?:[a-z0-9-]{0,31}[a-z0-9])?$/)
    const contexts: BrowserContext[] = []
    try {
      const admin = env('PROJECT_ONLY') === '1' ? undefined : page
      if (admin) {
        expect(!!password, 'Set administrator credentials or enable PROJECT_ONLY').toBe(true)
        await login(admin, userName, password, '/platform/helm/repositories')
      }
      const requester = admin && writer === userName ? admin : await authenticate(browser, baseURL, contexts, 'REQUESTER')
      const approver = admin && reviewer === userName ? admin : await authenticate(browser, baseURL, contexts, 'REVIEWER')
      await use({ admin, requester, approver })
    } finally {
      await Promise.all(contexts.map((ctx) => ctx.close()))
    }
  },
})
// Trace archives include login fields, Values and response bodies. A retry must
// never repeat an uncertain write to a real cluster.
test.use({ trace: 'off', screenshot: 'off', video: 'off' })
test.describe.configure({ retries: 0, timeout: 1_800_000 })

function button(page: Page | Locator, name: string | RegExp) {
  return page.getByRole('button', { name, exact: typeof name === 'string' })
}
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true })
async function read<T>(page: Page, path: string): Promise<T> {
  const result = await page.request.get(root + path + query)
  expect(result.status(), path).toBe(200)
  return result.json()
}

async function preflight({ admin, requester, approver }: Sessions, source: Fixture, name: string) {
  if (source.deployment) expect(Number.isInteger(replicas) && replicas >= 0, 'Set REPLICAS to a nonnegative integer').toBe(true)
  expect(source.chart, 'Set the Helm chart name').not.toBe('')
  expect(source.version, 'Set an initial Git reference or chart version').not.toBe('')
  expect(source.upgrade, 'Set a different upgrade reference or chart version').not.toBe('')
  expect(source.upgrade).not.toBe(source.version)
  if (admin) {
    await admin.getByRole('textbox', { name: '搜索仓库' }).fill(source.repo)
    const repo = admin.getByRole('row').filter({ has: button(admin, source.repo) })
    await expect(repo).toContainText('已同步')
    await expect(repo).toContainText(projectName)
  } else {
    expect((await requester.request.get(root + '/admin/repositories')).status()).toBe(403)
  }
  const inventory = await read<Inventory>(requester, '/releases')
  expect(inventory.permissions.write, 'Requester needs Helm write permission').toBe(true)
  expect(
    inventory.items.some((r) => r.name === name),
    'A new release must not replace an existing instance',
  ).toBe(false)
  expect((await read<Inventory>(approver, '/releases')).permissions.approve, 'Reviewer needs independent approval rights').toBe(true)
  const list = await read<{ items: { name: string; type: string }[] }>(requester, '/repositories')
  expect(
    list.items.some((x) => x.name === source.repo && x.type === source.type),
    'Repository must be granted to this project',
  ).toBe(true)
}

async function choose(page: Page, label: string, value: string, search = false) {
  const select = page.getByRole('combobox', { name: label, exact: true })
  await select.click()
  if (search) await select.fill(value)
  await page.locator('.ant-select-dropdown:visible').getByText(value, { exact: true }).last().click()
}
function parseReference(raw: string) {
  const match = /^(branch|tag|commit):(.+)$/.exec(raw)
  return { kind: match?.[1] || 'branch', ref: match?.[2] || raw }
}

async function selectArtifact(page: Page, source: Fixture, name: string, upgrade: boolean) {
  const git = source.type === 'git'
  const target = upgrade ? source.upgrade : source.version
  if (upgrade) {
    await button(page, '升级 Chart').click()
  } else {
    await page.goto(basePath + 'charts' + query)
    await tab(page, git ? 'Git 仓库' : 'Chart 仓库').click()
    await choose(page, git ? 'Git 仓库' : '来源仓库', source.repo)
  }
  if (git) {
    await expect(button(page, '固定此提交')).toBeVisible({ timeout: 100_000 })
    const { kind, ref } = parseReference(target)
    if (kind === 'commit') {
      expect(ref).toMatch(/^[0-9a-f]{40}$/)
      await page.locator('.helm-filters').getByText('提交', { exact: true }).click()
      await page.getByRole('textbox', { name: '提交 SHA' }).fill(ref)
    } else {
      if (kind === 'tag') await page.locator('.helm-filters').getByText('标签', { exact: true }).click()
      await choose(page, kind === 'tag' ? '标签名称' : '分支名称', ref, true)
    }
  }
  const selector = page
    .locator('.helm-paths button')
    .filter({ has: page.getByText(source.chart, { exact: true }) })
    .filter({ has: page.getByText(git ? source.path || './' : target, { exact: true }) })
  await expect(selector).toHaveCount(1, { timeout: 100_000 })
  await selector.click()
  if (source.valuesFile) await choose(page, 'Values 文件', source.valuesFile)
  await expect(page.getByTestId('helm-install')).toBeEnabled({ timeout: 100_000 })
  await page.getByTestId('helm-install').click()
  const field = page.locator('#helm-name')
  if (upgrade) {
    await expect(field).toBeDisabled()
    await expect(field).toHaveValue(name)
  } else await field.fill(name)
  await page.getByTestId('helm-next').click()
  await expect(page.getByTestId('helm-preview')).toBeEnabled()
  if (source.deployment) {
    const count = page.getByRole('spinbutton', { name: 'replicaCount', exact: true })
    await count.fill(String(replicas))
    await count.blur()
    await expect(count).toHaveValue(String(replicas))
  }
}

async function command(page: Page, endpoint: string, trigger: Locator): Promise<Change> {
  const [response] = await Promise.all([
    page.waitForResponse((res) => res.request().method() === 'POST' && new URL(res.url()).pathname === root + endpoint, {
      timeout: actionTimeout,
    }),
    trigger.click(),
  ])
  const params = new URL(response.url()).searchParams
  for (const [key, value] of new URLSearchParams(scope)) expect(params.get(key), key).toBe(value)
  if (!response.ok()) {
    const failure = await response.json().catch(() => undefined)
    throw new Error(endpoint + ' HTTP ' + response.status() + (typeof failure?.message === 'string' ? ' · ' + failure.message : ''))
  }
  expect(response.status(), endpoint).toBe(200)
  return response.json()
}

async function openChange(page: Page, change: Change) {
  await page.goto(basePath + 'changes' + query)
  await page.getByRole('textbox', { name: '搜索变更' }).fill(change.id)
  const row = page.getByRole('row').filter({ hasText: change.id })
  await button(row, change.name).click()
  await expect(page.getByTestId('helm-console')).toContainText(change.id)
}
function verifySource(sel: SourceSelection | undefined, fixture: Fixture, upgrade: boolean) {
  expect(sel?.repo).toBe(fixture.repo)
  expect(sel?.chart).toBe(fixture.chart)
  expect(sel?.digest).toBeTruthy()
  const target = upgrade ? fixture.upgrade : fixture.version
  if (fixture.type === 'https') {
    expect(sel?.version).toBe(target)
    return
  }
  const { kind, ref } = parseReference(target)
  expect(sel?.refType).toBe(kind)
  expect(sel?.ref).toBe(ref)
  expect(sel?.commit).toMatch(/^[0-9a-f]{40}$/)
  if (kind === 'commit') expect(sel?.commit).toBe(ref)
  expect(sel?.path || '').toBe(fixture.path)
  expect(sel?.valuesFile || '').toBe(fixture.valuesFile)
}

async function perform(
  { requester: page, approver }: Sessions,
  source: Fixture,
  name: string,
  revision: number,
  action: Action,
  previous?: SourceSelection,
) {
  const preview = await command(page, '/preview', page.getByTestId('helm-preview'))
  expect(preview).toMatchObject({
    status: 'preview',
    action,
    requester: writer,
    namespace: workspace,
    cluster: controlCluster,
    name,
    revision,
  })
  const digest = preview.plan?.digest
  expect(digest).toBeTruthy()
  if (env('REQUIRE_APPROVAL') === '1') expect(preview.approval).toBe(true)
  const upgraded = action === 'upgrade'
  if (action === 'install' || upgraded) verifySource(preview.source, source, upgraded)
  if (upgraded) {
    expect(preview.previousSource?.digest).toBe(previous?.digest)
    if (source.type === 'git') expect(preview.source?.commit).not.toBe(previous?.commit)
  }
  if (action === 'rollback') expect(preview.targetRevision).toBe(1)
  const submit = page.getByTestId('helm-submit')
  await expect(page.getByTestId('helm-console')).toContainText(digest!)
  await page.getByRole('textbox', { name: '变更说明' }).fill(note + name)
  if (action === 'uninstall') {
    expect(preview.approval).toBe(true)
    await expect(submit).toBeDisabled()
    await page.getByRole('textbox', { name: /请输入实例名称/ }).fill(name)
  }
  const path = '/changes/' + preview.id
  let outcome = await command(page, path + '/submit', submit)
  expect(outcome.id).toBe(preview.id)
  if (preview.approval) {
    expect(outcome.status).toBe('pending')
    await expect(page.getByTestId('helm-console')).toContainText('申请人不能自审')
    await expect(button(page, /^批\s*准$/)).toHaveCount(0)
    await openChange(approver, preview)
    await expect(approver.getByTestId('helm-console')).toContainText(digest!)
    await button(approver, /^批\s*准$/).click()
    await approver.getByRole('textbox', { name: '审批意见' }).fill(note + name)
    const decision = await command(approver, path + '/approve', button(approver, '确认批准'))
    expect(decision).toMatchObject({ status: 'approved', id: preview.id, reviewer, requester: writer })
    await openChange(page, preview)
    outcome = await command(page, path + '/execute', button(page, '确认执行'))
    expect(outcome.executor).toBe(writer)
  }
  expect(outcome.status, action + ' ' + preview.id + ' ' + (outcome.message || '')).toBe('succeeded')
  expect(outcome.id).toBe(preview.id)
  expect(outcome.source?.digest).toBe(preview.source?.digest)
  await expect(page.getByTestId('helm-console')).toContainText('已执行')
  test.info().annotations.push({ type: action, description: [name, preview.id, outcome.status, outcome.reviewer].join(' ') })
  return outcome
}

interface LiveObject {
  metadata: { name: string; namespace: string; annotations?: Record<string, string> }
  data?: Record<string, string>
  spec?: {
    replicas?: number
    template?: { metadata?: { labels?: Record<string, string> }; spec?: { containers?: { image: string }[] } }
    selector?: Record<string, string>
  }
  status?: { readyReplicas?: number; updatedReplicas?: number }
}

async function inspect(
  page: Page,
  fixture: Fixture,
  name: string,
  revision: number,
  source: SourceSelection | undefined,
  expected?: string,
) {
  await button(page, '查看实例').click()
  await expect(button(page, '更新配置')).toBeEnabled()
  const release = await read<Release>(page, '/releases/' + name)
  expect(release).toMatchObject({ name, revision, namespace: workspace, status: 'deployed', owner: 'workspace' })
  expect(release.source?.digest).toBe(source?.digest)
  expect(release.source?.commit).toBe(source?.commit)
  const marker = fixture.valueKey
    .split('.')
    .reduce<unknown>(
      (value, key) => (value && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined),
      release.values,
    )
  expect(typeof marker, 'The fixture chart needs a string value named ' + fixture.valueKey).toBe('string')
  if (expected !== undefined) expect(marker).toBe(expected)
  const paths: string[] = []
  const member = async (kind: 'Deployment' | 'Service' | 'ConfigMap') => {
    const object = release.resources?.find((x) => x.kind === kind && x.namespace === workspace)
    expect(object, 'Missing namespaced ' + kind).toBeDefined()
    const api = kind === 'Deployment' ? 'apis/apps/v1' : 'api/v1'
    const path = namespaceApi(controlCluster, workspace, api) + '/' + kind.toLowerCase() + 's/' + encodeURIComponent(object!.name)
    const response = await page.request.get(path)
    expect(response.status(), path).toBe(200)
    const live: LiveObject = await response.json()
    expect(live.metadata.annotations?.['meta.helm.sh/release-name']).toBe(name)
    expect(live.metadata.namespace).toBe(workspace)
    paths.push(path)
    return live
  }
  if (fixture.deployment) {
    const deployment = await member('Deployment')
    const service = await member('Service')
    expect(deployment.spec?.replicas).toBe(replicas)
    // A rolling update can briefly have both the old and new Pods ready.
    await expect
      .poll(
        async () => {
          const status = (await member('Deployment')).status
          return [status?.readyReplicas ?? 0, status?.updatedReplicas ?? 0]
        },
        { timeout: 90_000 },
      )
      .toEqual([replicas, replicas])
    if (fixture.chart === 'podinfo') {
      expect(release.version).toBe(source?.version)
      const images = deployment.spec?.template?.spec?.containers?.map((container) => container.image)
      expect(images?.some((image) => image.endsWith(':' + release.version))).toBe(true)
      if (expected === '') expect(JSON.stringify(deployment.spec?.template)).not.toContain('override-' + name)
    }
    const labels = deployment.spec?.template?.metadata?.labels
    expect(Object.keys(service.spec?.selector || {}).length).toBeGreaterThan(0)
    expect(labels).toMatchObject(service.spec!.selector!)
    if (marker)
      expect(JSON.stringify(deployment.spec?.template).includes(String(marker)), 'The Deployment must reflect the UI message').toBe(true)
  } else {
    const config = await member('ConfigMap')
    expect(config.data?.[env('CONFIGMAP_KEY') || fixture.valueKey]).toBe(marker)
  }
  return { release, marker: marker as string, paths: new Set(paths) }
}

for (const type of sourceTypes) {
  const source = fixture(type)
  test.describe('Helm live ' + type, () => {
    test.skip(!source.repo, 'Set KUBECUBE_LIVE_HELM_' + type.toUpperCase() + '_REPO for this lifecycle')
    test('real Helm ' + type + ' installation, configuration, upgrade, rollback and approved uninstall', async ({ sessions }) => {
      const { requester: page } = sessions
      const name = prefix + '-' + type + '-' + randomUUID().replaceAll('-', '').slice(0, 10)
      test.info().annotations.push({ type: 'release', description: [controlCluster, workspace, name].join('/') })
      await test.step('Check grants, role separation and unused release ' + name, () => preflight(sessions, source, name))
      const first = await test.step('Install from the selected artifact', async () => {
        await selectArtifact(page, source, name, false)
        const installed = await perform(sessions, source, name, 0, 'install')
        return inspect(page, source, name, 1, installed.source)
      })
      const marker = 'override-' + name
      const configured = await test.step('Modify Values and check the live resources', async () => {
        await button(page, '更新配置').click()
        await page.getByRole('textbox', { name: source.valueKey, exact: true }).fill(marker)
        const updated = await perform(sessions, source, name, 1, 'update')
        return inspect(page, source, name, 2, updated.source, marker)
      })
      await test.step('Upgrade while keeping manual overrides', async () => {
        await selectArtifact(page, source, name, true)
        const upgraded = await perform(sessions, source, name, 2, 'upgrade', configured.release.source)
        await inspect(page, source, name, 3, upgraded.source, marker)
      })
      await test.step('Compare and restore the initial revision', async () => {
        await tab(page, '修订历史').click()
        const row = page.locator('tr[data-row-key="1"]')
        await button(row, /^对\s*比$/).click()
        const drawer = page.getByRole('dialog', { name: 'r1 → r3' })
        await expect(drawer).toBeVisible()
        if (first.marker) await expect(drawer).toContainText(first.marker)
        await expect(drawer).toContainText(marker)
        await page.keyboard.press('Escape')
        await expect(drawer).toBeHidden()
        await button(row, /^回\s*滚$/).click()
        await perform(sessions, source, name, 3, 'rollback')
        await inspect(page, source, name, 4, first.release.source, first.marker)
      })
      await test.step('Independently approve removal and verify both Helm and Kubernetes', async () => {
        await button(page, '卸载实例').click()
        const removed = await perform(sessions, source, name, 4, 'uninstall')
        expect(removed.reviewer).toBe(reviewer)
        expect(removed.executor).toBe(writer)
        await expect.poll(async () => (await read<Inventory>(page, '/releases')).items.some((x) => x.name === name)).toBe(false)
        for (const path of first.paths) await expect.poll(async () => (await page.request.get(path)).status()).toBe(404)
      })
    })
  })
}
