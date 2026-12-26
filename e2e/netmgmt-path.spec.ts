import { expect, test } from '@playwright/test'

test('netmgmt keeps a diagnosed path through policy inspection, preview, update and verification', async ({ page }) => {
  const namespace = 'online-shop'
  const cluster = 'production-shanghai'
  const web = { kind: 'Deployment', namespace, name: 'web' }
  const db = { kind: 'StatefulSet', namespace, name: 'db' }
  const cache = { kind: 'StatefulSet', namespace, name: 'cache' }
  const policy = { namespace, name: 'allow-cache' }
  const targetUID = 'cache-policy-id'
  const policyPath = '/namespaces/online-shop/policies/allow-cache'
  const current = {
    kind: 'NetworkPolicy',
    apiVersion: 'networking.k8s.io/v1',
    metadata: policy,
    spec: {
      policyTypes: ['Ingress'],
      podSelector: { matchLabels: { app: 'cache' } },
      ingress: [{ from: [{ podSelector: { matchLabels: { app: 'web' } } }], ports: [{ protocol: 'TCP', port: 6379 }] }],
    },
  }
  const candidate = { ...current, spec: { ...current.spec, ingress: [] } }
  const preview = {
    candidateDigest: 'candidate',
    effectiveCandidateDigest: 'effective',
    semanticInputDigest: 'semantic',
    impactDigest: 'remove-cache-path',
    commitObjectDigest: 'commit',
    targetObjectDigest: 'old',
    targetUID,
    targetResourceVersion: '5',
  }
  const cachePorts = [{ protocol: 'TCP', allPorts: false, ports: [{ from: 6379 }] }]
  let committed = false
  const coverage = {
    status: 'complete',
    scope: 'cluster',
    pairScope: 'cluster',
    supportedPolicyKinds: ['NetworkPolicy'],
    unsupportedPolicyKinds: [],
    missingInputs: [],
    apiStates: [],
    engineWarnings: [],
    derived: true,
    writeEligible: false,
    policyProfile: { name: 'calico', state: 'verified' },
    endpointModel: { source: 'pods', mixed: false, hostNetwork: 'none' },
    intraWorkload: 'modeled',
  }
  const calls: Record<string, string>[] = []
  const previews: unknown[] = []
  const writes: { method: string; path: string; body: unknown }[] = []
  const base = '/api/v1/netmgmt/v1/clusters/' + cluster
  await page.route('**/api/v1/netmgmt/**', async (route) => {
    const request = route.request()
    const { pathname, searchParams } = new URL(request.url())
    const endpoint = pathname.slice(base.length)
    const json = (data: object) => route.fulfill({ json: data })
    if (endpoint === '/impact' && request.method() === 'POST') {
      const body = request.postDataJSON()
      previews.push(body)
      return json({
        ...preview,
        targetObject: current,
        commitObject: body.candidate,
        admission: { writeGate: 'clear', mutatingWebhookState: 'clear' },
        coverage: { ...coverage, writeEligible: true },
        impact: {
          added: [],
          changed: [],
          intraWorkload: [],
          removed: [{ src: web, dst: cache, before: cachePorts }],
          externalCidrs: { added: [], removed: [], changed: [] },
        },
      })
    }
    if (request.method() !== 'GET') {
      writes.push({ method: request.method(), path: pathname, body: request.postDataJSON() })
      if (request.method() !== 'PUT' || pathname !== base + policyPath) return route.fulfill({ status: 405 })
      committed = true
      return json({
        writeState: 'written',
        deletionState: 'not-applicable',
        target: { cluster, ...policy, uid: targetUID, resourceVersion: '5' },
        writeResultUID: targetUID,
        writeResultResourceVersion: '6',
        details: {},
      })
    }
    if (endpoint === '/namespaces') return json({ items: [namespace], total: 1 })
    if (endpoint === '/workloads')
      return json({
        total: 3,
        items: [web, db, cache].map((workload) => ({
          workload,
          pods: [{ name: workload.name, labels: { app: workload.name }, hostNetwork: false, containerPorts: [] }],
        })),
      })
    if (endpoint === '/graph')
      return json({
        coverage,
        scope: 'cluster',
        pairScope: 'cluster',
        nodes: [web, db, cache].map((workload) => ({ workload, replicas: 1 })),
        edges: committed ? [] : [{ src: web, dst: cache, ports: cachePorts, derived: true }],
        denied: [{ src: web, dst: db }, ...(committed ? [{ src: web, dst: cache }] : [])],
      })
    if (endpoint === '/exposure') return json({ coverage, items: [] })
    if (endpoint === '/explain') {
      calls.push(Object.fromEntries(searchParams))
      const isCache = searchParams.get('to') === 'StatefulSet/online-shop/cache'
      const allowed = isCache && !committed && searchParams.get('port') === '6379'
      return json({
        from: web,
        to: isCache ? cache : db,
        protocol: 'TCP',
        port: searchParams.get('port'),
        verdict: allowed ? 'allowed' : 'denied',
        replicas: { from: 1, to: 1 },
        summary: 'engine-verdict',
        verdictBasis: 'visible-standard-policies',
        confidence: 'partial',
        clusterCoverage: 'unknown',
        coverage: { ...coverage, scope: 'namespace', pairScope: 'same-namespace-only' },
        sourcePolicies: [],
        destinationPolicies: isCache ? [policy] : [],
      })
    }
    if (endpoint === policyPath) {
      const resourceVersion = committed ? '6' : '5'
      return json({
        targetUID,
        targetResourceVersion: resourceVersion,
        object: {
          ...(committed ? candidate : current),
          metadata: { ...policy, uid: targetUID, resourceVersion },
        },
      })
    }
    return json({ items: [], total: 0 })
  })
  await page.goto('/login?next=' + encodeURIComponent('/platform/cluster/' + cluster + '/netmgmt'))
  await page.getByPlaceholder('请输入账号').fill('admin')
  await page.getByPlaceholder('请输入密码').fill('Admin@12345')
  await page.getByRole('button', { name: /登\s*录/ }).click()
  await page.getByRole('tab', { name: '网络分析' }).click()
  const graph = page.getByTestId('graph-view')
  const row = graph.getByRole('row').filter({ hasText: '拒绝' })
  await expect(row.getByRole('button', { name: /online-shop\/db$/ })).toBeVisible()
  await row.getByRole('button', { name: '诊断路径' }).click()
  const diagnosis = page.getByTestId('explain-view')
  const port = diagnosis.getByLabel('目标端口', { exact: true })
  const target = diagnosis.getByLabel('目标工作负载名称', { exact: true })
  const submit = diagnosis.getByRole('button', { name: /诊\s*断$/ })
  const result = diagnosis.getByTestId('explain-result')
  await expect(diagnosis.getByLabel('来源工作负载名称', { exact: true })).toHaveValue('web')
  await expect(target).toHaveValue('db')
  await submit.click()
  await expect(diagnosis).toContainText('请输入目标端口号或命名端口')
  expect(calls).toHaveLength(0)
  await port.fill('5432')
  await submit.click()
  await expect(result).toContainText('拒绝')
  const initial = {
    scope: 'namespace',
    namespace,
    from: 'Deployment/online-shop/web',
    to: 'StatefulSet/online-shop/db',
    port: '5432',
    protocol: 'TCP',
  }
  expect(calls).toEqual([initial])

  await port.fill('6379')
  await expect(result).toBeHidden()
  await target.fill('cache')
  await page
    .locator('.ant-select-dropdown:visible .ant-select-item-option-content')
    .filter({ hasText: 'StatefulSet online-shop/cache' })
    .click()
  await submit.click()
  await expect(result).toContainText('允许')
  await expect(result).toContainText('online-shop/cache')
  const cacheQuery = { ...initial, to: 'StatefulSet/online-shop/cache', port: '6379' }
  expect(calls).toEqual([initial, cacheQuery])

  await result.getByRole('button', { name: 'online-shop/allow-cache' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByTestId('policy-summary')).toContainText('6379')
  await dialog.getByRole('button', { name: '编辑并预览' }).click()
  const editor = page.getByTestId('editor-view')
  await expect(editor).toContainText('allow-cache')
  await editor.getByRole('button', { name: 'JSON 模式' }).click()
  await editor.getByRole('textbox', { name: 'NetworkPolicy JSON' }).fill(JSON.stringify(candidate))
  await editor.getByRole('button', { name: '预览影响', exact: true }).click()
  const impact = editor.getByTestId('impact-preview')
  await expect(impact).toContainText('移除允许 1')
  await expect(impact.getByRole('row').filter({ hasText: 'online-shop/cache' })).toContainText('TCP 6379')
  expect(previews).toEqual([
    {
      scope: 'cluster',
      operation: 'update',
      target: policy,
      candidate,
      editorTargetUID: targetUID,
      editorTargetResourceVersion: '5',
    },
  ])
  expect(writes).toEqual([])
  await expect(editor.getByRole('button', { name: '确认更新策略' })).toBeDisabled()
  await editor.getByRole('checkbox', { name: /已确认这些访问可以中断/ }).check()
  await editor.getByRole('button', { name: '确认更新策略' }).click()
  await expect(editor.getByTestId('write-result')).toContainText('写入版本 6')
  const expectedWrite = { method: 'PUT', path: base + policyPath, body: { scope: 'cluster', candidate, preview } }
  expect(writes).toEqual([expectedWrite])

  await editor.getByRole('button', { name: '复核原连通路径' }).click()
  await expect(page.getByText('提交前的诊断 · 允许', { exact: true })).toBeVisible()
  await expect(diagnosis.getByLabel('来源工作负载名称', { exact: true })).toHaveValue('web')
  await expect(target).toHaveValue('cache')
  await expect(port).toHaveValue('6379')
  await expect(result).toBeHidden()
  expect(calls).toEqual([initial, cacheQuery])
  await submit.click()
  await expect(result).toContainText('拒绝 · Deployment online-shop/web → StatefulSet online-shop/cache · TCP 6379')
  expect(calls).toEqual([initial, cacheQuery, cacheQuery])
  expect(previews).toHaveLength(1)
  expect(writes).toEqual([expectedWrite])
})
