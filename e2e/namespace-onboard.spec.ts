import { expect, test } from '@playwright/test'

test('namespace onboarding binds both the refusal and the accepted preflight to the submitted namespace', async ({ page }) => {
  await page.goto('/login?next=' + encodeURIComponent('/platform/cluster/list'))
  await page.getByPlaceholder('请输入账号').fill('admin')
  await page.getByPlaceholder('请输入密码').fill('Admin@12345')
  await page.getByRole('button', { name: /登\s*录/ }).click()
  await page.getByRole('button', { name: '接入集群' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('radio', { name: /^命名空间接入/ }).click()
  await dialog.getByLabel('集群标识').fill('edge-qingdao')
  const namespace = dialog.getByPlaceholder('你在该集群中拥有全部权限的命名空间')
  await namespace.fill('other')
  const config = JSON.stringify({
    kind: 'Config',
    apiVersion: 'v1',
    'current-context': 'lab',
    contexts: [{ name: 'lab', context: { cluster: 'target' } }],
    clusters: [{ name: 'target', cluster: { server: 'https://example.test' } }],
  })
  await dialog.locator('input[type=file]').setInputFiles({ name: 'lab.yaml', mimeType: 'application/yaml', buffer: Buffer.from(config) })
  await expect(dialog.getByText(/上下文 lab/)).toContainText('目标空间 other')
  await dialog.getByRole('button', { name: '提交接入' }).click()
  await expect(dialog.getByText('接入未完成 · edge-qingdao / other')).toBeVisible()
  await dialog.getByLabel('集群标识').fill('edge')
  await namespace.fill('owned')
  await expect(dialog.getByText(/上下文 lab/)).toContainText('目标空间 owned')
  await dialog.getByRole('button', { name: '提交接入' }).click()
  await expect(page.getByText(/目标空间 owned 已通过凭据预检/)).toBeVisible()
})
