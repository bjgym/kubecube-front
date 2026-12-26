import { expect, test, type Locator } from '@playwright/test'

async function fits(view: Locator) {
  await expect
    .poll(() =>
      view.evaluate((el) =>
        [el, ...el.querySelectorAll('.ant-table-content, td, .ant-pagination, .ant-descriptions-view, pre')]
          .filter((node) => node.scrollWidth > node.clientWidth + 1)
          .map((node) => [node.className, node.scrollWidth, node.clientWidth]),
      ),
    )
    .toEqual([])
}

test('netmgmt impact keeps the three change lists, audit objects and coverage readable on phones', async ({ page }) => {
  const cluster = 'production-shanghai'
  const namespace = 'online-shop'
  const name = 'checkout-isolation'
  const targetUID = '11c67552-2ce2-4381-8f21-0e28291f87a0'
  const targetResourceVersion = '30548'
  const targetObject = {
    apiVersion: 'networking.k8s.io/v1',
    kind: 'NetworkPolicy',
    metadata: { name, namespace, ownerReferences: [{ kind: 'Application', name: 'shop', uid: 'app-1', apiVersion: 'example.io/v1' }] },
    spec: { podSelector: {}, policyTypes: ['Ingress'], ingress: [{ ports: [{ protocol: 'TCP', port: 443 }] }] },
  }
  const workload = { kind: 'StatefulSet', namespace, name: 'checkout' + 'worker'.repeat(8) }
  const before = [{ protocol: 'TCP', ports: [{ from: 443 }] }]
  const after = [{ protocol: 'TCP', ports: [{ from: 8443, to: 8445 }] }]
  const cidrs = ['2001:db8:abcd:1234:4567:89ab:cdef:0/112', '192.0.2.0/24']
  const resource = 'globalnetworkpolicies.crd.projectcalico.org'
  const coverage = {
    scope: 'cluster',
    pairScope: 'cluster',
    status: 'complete',
    derived: true,
    writeEligible: true,
    policyProfile: { name: 'mock', state: 'verified', evidence: ['evidence-' + 'a'.repeat(120)] },
    endpointModel: { source: 'pods', mixed: false, hostNetwork: 'present' },
    intraWorkload: 'modeled',
    supportedPolicyKinds: ['NetworkPolicy'],
    unsupportedPolicyKinds: [],
    apiStates: [{ resource, state: 'registered-empty' }],
    missingInputs: [],
    engineWarnings: [],
  }
  await page.route('**/api/v1/netmgmt/**', (route) => {
    const { pathname } = new URL(route.request().url())
    const json = (data: unknown) => route.fulfill({ json: data })
    if (pathname.endsWith('/namespaces')) return json({ items: [namespace], total: 1 })
    if (pathname.endsWith('/policies/' + name)) return json({ object: targetObject, targetUID, targetResourceVersion })
    if (pathname.endsWith('/impact')) {
      return json({
        targetUID,
        targetResourceVersion,
        targetObject,
        commitObject: route.request().postDataJSON().candidate,
        candidateDigest: 'a'.repeat(64),
        effectiveCandidateDigest: 'b'.repeat(64),
        commitObjectDigest: 'c'.repeat(64),
        semanticInputDigest: 'd'.repeat(64),
        impactDigest: 'e'.repeat(64),
        targetObjectDigest: 'f'.repeat(64),
        admission: { writeGate: 'clear', mutatingWebhookState: 'clear' },
        coverage,
        impact: {
          added: [],
          removed: [],
          changed: Array.from({ length: 9 }, (_, i) => ({
            src: { kind: 'Deployment', namespace, name: 'client-' + i },
            dst: workload,
            before,
            after,
          })),
          intraWorkload: [{ workload, before, after }],
          externalCidrs: {
            added: [],
            removed: [],
            changed: [
              {
                workload,
                direction: 'from',
                protocol: 'TCP',
                cidrs,
                hostNetwork: true,
                beforePorts: before[0].ports,
                afterPorts: after[0].ports,
              },
            ],
          },
        },
      })
    }
    return json({ items: [], total: 0 })
  })
  await page.setViewportSize({ width: 320, height: 844 })
  await page.goto(
    '/login?next=' + encodeURIComponent('/platform/cluster/' + cluster + '/netmgmt?policyNamespace=' + namespace + '&policy=' + name),
  )
  await page.getByPlaceholder('请输入账号').fill('admin')
  await page.getByPlaceholder('请输入密码').fill('Admin@12345')
  await page.getByRole('button', { name: /登\s*录/ }).click()
  await page.getByRole('dialog').getByRole('button', { name: '编辑并预览' }).click()
  const editor = page.getByTestId('editor-view')
  const json = editor.getByLabel('NetworkPolicy JSON')
  await json.fill(
    JSON.stringify({
      ...targetObject,
      spec: { ...targetObject.spec, ingress: [{ ports: [{ protocol: 'TCP', port: 8443, endPort: 8445 }] }] },
    }),
  )
  await editor.getByRole('button', { name: '预览影响', exact: true }).click()
  const preview = editor.getByTestId('impact-preview')
  const changes = preview.locator('.ant-table-content')
  await expect(changes).toHaveCount(3)
  await fits(preview)
  const first = changes.nth(0).locator('.ant-table-row').first()
  const replicas = changes.nth(1).locator('.ant-table-row')
  const external = changes.nth(2).locator('.ant-table-row')
  const target = 'StatefulSet ' + namespace + '/' + workload.name
  await expect(first.locator('dt')).toHaveText(['访问变化', '来源', '目标', '变更前允许', '变更后允许'])
  await expect(first.locator('dd')).toHaveText(['端口变化', 'Deployment online-shop/client-0', target, 'TCP 443', 'TCP 8443-8445'])
  await expect(replicas.locator('dt')).toHaveText(['工作负载', '变更前允许', '变更后允许'])
  await expect(replicas.locator('dd')).toHaveText([target, 'TCP 443', 'TCP 8443-8445'])
  await expect(external.locator('dt')).toHaveText(['变化', '工作负载', '方向', '网段', '协议', '变更前允许端口', '变更后允许端口'])
  await expect(external.locator('dd')).toHaveText(['变化', target + ' 主机网络', '入站', cidrs.join('、'), 'TCP', '443', '8443-8445'])
  await preview.locator('.ant-pagination-next button').click()
  await expect(first).toContainText('client-8')
  await preview.getByText('变更前后对象与审计摘要').click()
  await preview.getByText('变更前对象', { exact: true }).click()
  await preview.getByText('预计提交对象', { exact: true }).click()
  await expect(preview.locator('pre').first()).toContainText('443')
  await expect(preview.locator('pre').last()).toContainText('8445')
  await expect(preview.getByTitle(targetUID)).toBeVisible()
  await preview.getByText('覆盖与准入检查').click()
  await preview.getByRole('button', { name: '覆盖详情' }).click()
  const dialog = page.getByRole('dialog', { name: '写入预览检查' })
  await expect(dialog).toContainText(resource)
  await expect(dialog).toContainText('准入检查 通过')
  for (const width of [320, 390, 768, 992, 1280, 1440]) {
    await page.setViewportSize({ width, height: 844 })
    await expect(first.getByRole('cell')).toHaveCount(width >= 1280 ? 5 : 1)
    await expect(replicas.getByRole('cell')).toHaveCount(width >= 1280 ? 3 : 1)
    await expect(external.getByRole('cell')).toHaveCount(width >= 1280 ? 7 : 1)
    await fits(preview)
    await fits(dialog.locator('.ant-modal-body'))
  }
})
