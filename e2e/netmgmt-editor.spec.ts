import { test, expect, type Page } from '@playwright/test'

const cluster = 'production-shanghai'
const namespace = 'online-shop'
const name = 'shop-frontend'
const coverage = {
  scope: 'cluster',
  pairScope: 'cluster',
  status: 'complete',
  derived: true,
  writeEligible: true,
  policyProfile: { name: 'mock', state: 'verified' },
  endpointModel: { source: 'pods', mixed: false, hostNetwork: 'none' },
  intraWorkload: 'modeled',
  supportedPolicyKinds: ['NetworkPolicy'],
  unsupportedPolicyKinds: [],
  apiStates: [],
  missingInputs: [],
  engineWarnings: [],
}
const current = {
  apiVersion: 'networking.k8s.io/v1',
  kind: 'NetworkPolicy',
  metadata: { namespace, name },
  spec: { podSelector: { matchLabels: { app: 'web' } }, policyTypes: ['Ingress'], ingress: [{ from: [{ podSelector: {} }] }] },
}

test.use({ viewport: { width: 1440, height: 960 } })
async function openEditor(page: Page, mode: 'create' | 'delete') {
  const writes: { method: string; path: string; body: Record<string, unknown> }[] = []
  const previews: Record<string, unknown>[] = []
  const existed = mode === 'delete'
  const targetUID = existed ? 'np-old' : ''
  const targetResourceVersion = existed ? '15' : ''
  const prefix = `/api/v1/netmgmt/v1/clusters/${cluster}`
  await page.route('**/api/v1/netmgmt/**', (route) => {
    const req = route.request()
    const path = new URL(req.url()).pathname.slice(prefix.length)
    const json = (data: unknown) => route.fulfill({ json: data })
    if (path === '/namespaces') return json({ total: 2, items: [namespace, 'shop-staging'] })
    if (path === '/graph') return json({ scope: 'cluster', pairScope: 'cluster', nodes: [], edges: [], denied: [], coverage })
    if (path === '/impact') {
      const body = req.postDataJSON()
      previews.push(body)
      return json({
        candidateDigest: 'candidate',
        effectiveCandidateDigest: 'effective',
        semanticInputDigest: 'semantic',
        impactDigest: 'impact-' + previews.length,
        commitObjectDigest: existed ? '' : 'commit',
        targetObjectDigest: existed ? 'old' : '',
        targetUID,
        targetResourceVersion,
        targetObject: existed ? current : null,
        commitObject: body.candidate,
        admission: { writeGate: 'clear', mutatingWebhookState: 'clear' },
        coverage,
        impact: {
          added: [],
          removed: [],
          changed: [],
          intraWorkload: [],
          externalCidrs: {
            added: [
              {
                workload: { kind: 'Deployment', namespace, name: 'web' },
                protocol: 'TCP',
                cidrs: ['192.0.2.0/24'],
                direction: 'from',
                beforePorts: [],
                afterPorts: [{ from: 443 }],
                hostNetwork: false,
              },
            ],
            removed: [],
            changed: [],
          },
        },
      })
    }
    if (req.method() !== 'GET') {
      writes.push({ method: req.method(), path, body: req.postDataJSON() })
      return json({
        writeState: 'written',
        deletionState: existed ? 'deletion-accepted' : 'not-applicable',
        target: { cluster, namespace, name, uid: targetUID, resourceVersion: targetResourceVersion },
        writeResultUID: existed ? '' : 'np-new',
        writeResultResourceVersion: existed ? '' : '16',
      })
    }
    if (path === `/namespaces/${namespace}/policies/${name}`) return json({ object: current, targetUID, targetResourceVersion })
    if (existed && path === `/namespaces/${namespace}/policies`)
      return json({
        total: 1,
        items: [
          {
            namespace,
            name,
            uid: targetUID,
            resourceVersion: targetResourceVersion,
            ruleSummary: { podSelector: 'app=web', ingressRuleCount: 1, egressRuleCount: 0, policyTypes: ['Ingress'] },
          },
        ],
      })
    return json({ items: [], total: 0 })
  })
  await page.addInitScript(() => {
    if (location.protocol.startsWith('http')) localStorage.setItem('kubecube-cordis.locale', 'zh-Hans')
  })
  await page.goto('/login?next=' + encodeURIComponent(`/platform/cluster/${cluster}/netmgmt`))
  await page.getByPlaceholder('请输入账号').fill('admin')
  await page.getByPlaceholder('请输入密码').fill('Admin@12345')
  await page.getByRole('button', { name: /登\s*录/ }).click()
  const panel = page.getByTestId('netmgmt-console')
  await expect(panel.getByRole('tab', { name: '策略清单' })).toHaveAttribute('aria-selected', 'true', { timeout: 20000 })
  const list = panel.getByTestId('policies-view')
  if (mode === 'create') {
    await panel.getByRole('button', { name: '新建策略' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('button', { name: '开始编排' })).toBeDisabled()
    await dialog.getByRole('button', { name: /取\s*消/ }).click()
    await panel.getByRole('combobox', { name: '命名空间' }).click()
    await page
      .locator('.ant-select-dropdown:visible .ant-select-item-option-content')
      .filter({ hasText: /^online-shop$/ })
      .click()
    await panel.getByRole('button', { name: '新建策略' }).click()
  } else {
    await list.getByRole('button', { name: '删除并预览' }).click()
  }
  return { panel, editor: panel.getByTestId('editor-view'), writes, previews }
}

test('netmgmt wraps editable policy names without changing their value on phones', async ({ page }) => {
  const { editor, previews, writes } = await openEditor(page, 'create')
  await page.setViewportSize({ width: 320, height: 844 })
  const field = editor.getByLabel('策略名称', { exact: true })
  const longName = 'allow-external-to-mysql-compact-layout-check'
  const assertNameFits = async () => {
    await expect(field).toBeEditable()
    await expect(field).toHaveValue(longName)
    await expect.poll(() => field.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    await expect.poll(() => field.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1)
    await field.press('Enter')
    await expect(field).toHaveValue(longName)
  }
  await field.fill(longName)
  await assertNameFits()
  await field.fill('my\r\npolicy')
  await expect(field).toHaveValue('mypolicy')
  await field.clear()
  await editor.getByRole('button', { name: 'JSON 模式' }).click()
  const json = editor.getByRole('textbox', { name: 'NetworkPolicy JSON' })
  await json.fill(JSON.stringify({ ...current, metadata: { namespace, name: longName } }))
  await editor.getByRole('button', { name: '表单模式' }).click()
  await assertNameFits()
  await field.fill('invalid_name')
  await editor.getByRole('button', { name: '预览影响', exact: true }).click()
  await expect(editor.getByText(/策略名称应为小写 DNS 子域名/)).toBeVisible()
  expect(previews).toHaveLength(0)
  expect(writes).toHaveLength(0)
})

test('netmgmt keeps drafts across analysis views and only commits the reviewed revision', async ({ page }) => {
  const { panel, editor, writes, previews } = await openEditor(page, 'create')
  const preview = editor.getByRole('button', { name: '预览影响', exact: true })
  const submit = editor.getByRole('button', { name: '确认创建策略' })
  const draftName = editor.getByLabel('策略名称', { exact: true })
  await draftName.fill('partial-policy')
  await expect(editor.getByRole('button', { name: '表单模式' })).toBeDisabled()
  await expect(editor.getByRole('button', { name: 'JSON 模式' })).toBeDisabled()
  await editor.getByRole('button', { name: '清空向导' }).click()
  await page.getByRole('button', { name: '保留输入' }).click()
  await expect(draftName).toHaveValue('partial-policy')
  await draftName.clear()
  await editor.getByRole('button', { name: '表单模式' }).click()
  await editor.getByRole('button', { name: '添加选择器标签' }).click()
  const key = editor.getByPlaceholder('标签键', { exact: true })
  await key.pressSequentially('app.kubernetes.io/name')
  await expect(key).toHaveValue('app.kubernetes.io/name')
  await editor.getByRole('button', { name: 'JSON 模式' }).click()
  const document = editor.getByRole('textbox', { name: 'NetworkPolicy JSON' })
  await document.fill(JSON.stringify({ ...current, metadata: { name, namespace: 'shop-staging' } }))
  await preview.click()
  await expect(editor.getByText(/策略必须位于当前命名空间/)).toBeVisible()
  expect(previews).toHaveLength(0)
  await document.fill(JSON.stringify(current))
  await preview.click()
  await expect(submit).toBeEnabled()
  const external = editor.getByRole('row').filter({ hasText: '192.0.2.0/24' })
  await expect(external.getByRole('cell').nth(5)).toHaveText('无')
  await expect(external.getByRole('cell').nth(6)).toHaveText('443')
  expect(previews[0]).toMatchObject({ operation: 'create', target: { namespace, name }, candidate: current })
  await panel.getByRole('button', { name: '返回网络策略' }).click()
  await panel.getByRole('tab', { name: '网络分析' }).click()
  await expect(panel.locator('header .ant-select-content')).toHaveText(namespace)
  await expect(editor).toBeHidden()
  await panel.getByRole('button', { name: '继续编辑' }).click()
  await expect(document).toHaveValue(JSON.stringify(current))
  await expect(submit).toBeDisabled()
  await preview.click()
  await expect(submit).toBeEnabled()
  expect(writes).toHaveLength(0)
  await submit.click()
  await expect(editor.getByTestId('write-result')).toContainText('写入版本 16')
  await expect(editor.getByRole('button', { name: '重新读取策略' })).toBeVisible()
  expect(writes).toHaveLength(1)
  expect(writes[0]).toMatchObject({
    method: 'POST',
    path: `/namespaces/${namespace}/policies`,
    body: { candidate: current, preview: { impactDigest: 'impact-2' } },
  })
})

test('netmgmt requires a fresh delete confirmation and shows pending deletion without offering retry', async ({ page }) => {
  const { editor, writes, previews } = await openEditor(page, 'delete')
  const preview = editor.getByRole('button', { name: '预览影响', exact: true })
  const submit = editor.getByRole('button', { name: '确认删除策略' })
  await preview.click()
  await expect(submit).toBeDisabled()
  expect(previews[0]).toMatchObject({
    operation: 'delete',
    target: { name, namespace },
    editorTargetUID: 'np-old',
    editorTargetResourceVersion: '15',
    candidate: null,
  })
  const confirm = editor.getByRole('checkbox', { name: /已保存变更前对象/ })
  await confirm.check()
  await expect(submit).toBeEnabled()
  await preview.click()
  await expect(confirm).not.toBeChecked()
  await expect(submit).toBeDisabled()
  await expect(editor.getByRole('button', { name: '导出回滚材料' })).toBeVisible()
  await editor.getByRole('button', { name: '查看变更记录' }).click()
  const record = page.getByLabel('完整变更记录 JSON')
  expect(JSON.parse(await record.inputValue())).toMatchObject({
    targetObject: current,
    preview: { impactDigest: 'impact-2', targetUID: 'np-old', targetResourceVersion: '15' },
  })
  await page.keyboard.press('Escape')
  await expect(record).toBeHidden()
  expect(writes).toHaveLength(0)
  await confirm.check()
  await submit.click()
  await expect(editor.getByTestId('write-result')).toContainText('删除已受理')
  await expect(editor.getByRole('button', { name: '返回编辑' })).toHaveCount(0)
  expect(writes).toHaveLength(1)
  expect(writes[0]).toMatchObject({
    method: 'DELETE',
    path: `/namespaces/${namespace}/policies/${name}`,
    body: { preview: { impactDigest: 'impact-2', targetUID: 'np-old', targetResourceVersion: '15' } },
  })
})
