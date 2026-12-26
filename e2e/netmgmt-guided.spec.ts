import { expect, test } from '@playwright/test'

test('netmgmt walks from a workload to a denied connection, compares alternatives and rechecks the reviewed path', async ({ page }) => {
  const namespace = 'online-shop',
    cluster = 'production-shanghai'
  const ref = (name: string) => ({ namespace, name, kind: 'ReplicaSet' })
  const orders = ref('orders'),
    reports = ref('reports'),
    mysql = ref('mysql')
  const items = [orders, reports, mysql].map((workload) => ({
    workload,
    pods: [{ name: workload.name + '-pod', labels: { app: workload.name }, hostNetwork: false, containerPorts: [] }],
  }))
  const subject = { matchLabels: { app: 'mysql' } }
  const rule = (name: string) => ({ from: [{ podSelector: { matchLabels: { app: name } } }], ports: [{ protocol: 'TCP', port: 3306 }] })
  const policy = { namespace, name: 'db-ingress' }
  const spec = { podSelector: subject, policyTypes: ['Ingress'], ingress: [rule('reports')] }
  const object = { kind: 'NetworkPolicy', apiVersion: 'networking.k8s.io/v1', metadata: { ...policy, labels: { managed: 'test' } }, spec }
  const targetUID = 'policy-v1',
    targetResourceVersion = '7'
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
  const ports = [{ protocol: 'TCP', allPorts: false, ports: [{ from: 3306 }] }]
  const prefix = '/api/v1/netmgmt/v1/clusters/' + cluster
  let writes = 0
  const calls: string[] = []
  const previewed: string[] = []
  await page.route('**/api/v1/netmgmt/**', (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const endpoint = url.pathname.slice(prefix.length)
    const send = (data: unknown) => route.fulfill({ json: data })
    if (endpoint === '/namespaces') return send({ total: 1, items: [namespace] })
    if (endpoint === '/workloads') return send({ total: items.length, items })
    if (endpoint === '/explain') {
      const port = url.searchParams.get('port')
      const allowed = port === '3307' || !!writes
      calls.push(port!)
      return send({
        coverage,
        verdict: allowed ? 'allowed' : 'denied',
        from: orders,
        to: mysql,
        protocol: 'TCP',
        port,
        replicas: { from: 1, to: 1 },
        sourceEgress: { verdict: 'allowed', basis: 'unisolated' },
        destinationIngress: allowed ? { verdict: 'allowed', basis: 'allowed-by-rule' } : { verdict: 'denied', basis: 'no-matching-rule' },
        sourcePolicies: [],
        destinationPolicies: [policy],
      })
    }
    if (endpoint === '/impact') {
      const body = request.postDataJSON()
      const replace = body.operation === 'update'
      previewed.push(body.operation)
      expect(body.candidate.spec).toMatchObject({ podSelector: subject, ingress: [rule('orders')] })
      if (replace) {
        expect(body).toMatchObject({ target: policy, editorTargetUID: targetUID, editorTargetResourceVersion: targetResourceVersion })
        expect(body.candidate.metadata.labels).toEqual({ managed: 'test' })
      }
      return send({
        coverage,
        admission: { writeGate: 'clear', mutatingWebhookState: 'clear' },
        targetUID: replace ? targetUID : '',
        targetResourceVersion: replace ? targetResourceVersion : '',
        targetObjectDigest: replace ? 'old' : '',
        candidateDigest: 'c',
        effectiveCandidateDigest: 'e',
        commitObjectDigest: 'obj',
        semanticInputDigest: 's',
        impactDigest: body.operation,
        targetObject: replace ? object : null,
        commitObject: body.candidate,
        impact: {
          added: [{ src: orders, dst: mysql, after: ports }],
          removed: replace ? [{ src: reports, dst: mysql, before: ports }] : [],
          changed: [],
          intraWorkload: [],
          externalCidrs: { added: [], changed: [], removed: [] },
        },
      })
    }
    if (request.method() !== 'GET') {
      expect(request.method()).toBe('PUT')
      expect(endpoint).toBe('/namespaces/' + namespace + '/policies/' + policy.name)
      expect(request.postDataJSON().preview.impactDigest).toBe('update')
      writes++
      return send({
        writeState: 'written',
        deletionState: 'not-applicable',
        target: { cluster, ...policy, uid: targetUID, resourceVersion: targetResourceVersion },
        writeResultUID: targetUID,
        writeResultResourceVersion: '8',
      })
    }
    if (endpoint.endsWith('/policies'))
      return send({
        total: 1,
        items: [
          {
            ...policy,
            uid: targetUID,
            resourceVersion: targetResourceVersion,
            spec,
            ruleSummary: { podSelector: 'app=mysql', policyTypes: ['Ingress'], ingressRuleCount: 1, egressRuleCount: 0 },
          },
        ],
      })
    if (endpoint.endsWith('/db-ingress')) return send({ object, targetUID, targetResourceVersion })
    return route.fulfill({ status: 404 })
  })
  await page.goto('/login?next=' + encodeURIComponent('/platform/cluster/' + cluster + '/netmgmt?policyNamespace=' + namespace))
  await page.getByPlaceholder('请输入账号').fill('admin')
  await page.getByPlaceholder('请输入密码').fill('Admin@12345')
  await page.getByRole('button', { name: /登\s*录/ }).click()
  const net = page.getByTestId('netmgmt-console'),
    editor = net.getByTestId('editor-view'),
    diagnosis = net.getByTestId('explain-view')
  await expect(net.getByRole('tab', { name: '策略清单' })).toHaveAttribute('aria-selected', 'true')
  await net.getByRole('tab', { name: '工作负载' }).click()
  const desktop = page.viewportSize()!
  await page.setViewportSize({ width: 320, height: 812 })
  const work = net.getByTestId('workloads-view')
  await expect(work.getByRole('columnheader')).toHaveCount(1)
  const inspect = work.getByRole('button', { name: '查看策略' }).first()
  await inspect.scrollIntoViewIfNeeded()
  await expect(inspect).toBeInViewport({ ratio: 0.95 })
  await expect.poll(() => work.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
  await expect(work.locator('.ant-table-row').first()).toContainText('入站')
  await expect(work.locator('.ant-table-row').first()).toContainText('出站')
  await net.getByRole('button', { name: 'mysql', exact: true }).click()
  const detail = net.getByTestId('workload-detail')
  await expect(detail).toContainText('db-ingress')
  await detail.getByRole('button', { name: '检查入站连接' }).click()
  await diagnosis.getByLabel('来源工作负载名称').fill('orders')
  await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').filter({ hasText: '/orders' }).click()
  const port = diagnosis.getByLabel('目标端口', { exact: true })
  const check = diagnosis.getByRole('button', { name: /诊\s*断$/ })
  await port.fill('3306')
  await check.click()
  const explanation = diagnosis.getByTestId('explain-result')
  await expect(explanation).toContainText('拒绝 · TCP 3306')
  expect(await diagnosis.locator('form').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  await page.setViewportSize(desktop)
  await diagnosis.getByRole('button', { name: '放行这条连接' }).click()
  await expect(editor.getByRole('radio', { name: '保留原访问' })).toBeChecked()
  const preview = editor.getByRole('button', { name: '预览影响', exact: true })
  await preview.click()
  await expect(editor.getByTestId('impact-preview')).toContainText('可能中断 0 条')
  await editor.getByRole('button', { name: '返回编辑' }).click()
  await editor.getByText('替换原规则', { exact: true }).click()
  await net.getByRole('button', { name: '返回网络策略' }).click()
  await net.locator('header').getByRole('button', { name: '检查连接' }).click()
  await port.fill('3307')
  await check.click()
  await expect(diagnosis.getByTestId('explain-result')).toContainText('允许 ·')
  await net.getByRole('button', { name: '继续编辑' }).click()
  await preview.click()
  await expect(editor.getByTestId('impact-preview')).toContainText('可能中断 1 条')
  expect(previewed).toEqual(['create', 'update'])
  expect(writes).toBe(0)
  const submit = editor.getByRole('button', { name: '确认更新策略' })
  await expect(submit).toBeDisabled()
  await editor.getByRole('checkbox', { name: /可以中断/ }).check()
  await submit.click()
  await editor.getByRole('button', { name: '复核原连通路径' }).click()
  await expect(net).toContainText('提交前的诊断 · 拒绝')
  await expect(port).toHaveValue('3306')
  await check.click()
  await expect(diagnosis.getByTestId('explain-result')).toContainText('允许 ·')
  expect(calls).toEqual(['3306', '3307', '3306'])
  expect(writes).toBe(1)
})
