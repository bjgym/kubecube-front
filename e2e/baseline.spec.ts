import { expect, test, type Page } from '@playwright/test'

const scope = 'tenant=digital-retail&project=online-business&cluster=production-shanghai&namespace=online-shop'

async function login(page: Page, next: string) {
  await page.goto(`/login?next=${encodeURIComponent(next)}`)
  await page.getByPlaceholder('请输入账号').fill('admin')
  await page.getByPlaceholder('请输入密码').fill('Admin@12345')
  await page.getByRole('button', { name: /登\s*录/ }).click()
  await expect(page).not.toHaveURL(/\/login/, { timeout: 20_000 })
}

function expectScope(page: Page) {
  const url = new URL(page.url())
  expect(url.searchParams.get('tenant')).toBe('digital-retail')
  expect(url.searchParams.get('project')).toBe('online-business')
  expect(url.searchParams.get('cluster')).toBe('production-shanghai')
  expect(url.searchParams.get('namespace')).toBe('online-shop')
}

const presets = [
  ['java', 'Java', 'Maven or Gradle'],
  ['go', 'Go', 'Go modules'],
  ['node', 'Node.js', 'Node service'],
  ['web_spa', 'Web SPA', 'Static frontend'],
  ['python', 'Python', 'Python service'],
  ['dockerfile', 'Dockerfile', 'Repository Dockerfile'],
].map(([type, display_name, description]) => ({
  type,
  display_name,
  description,
  stages: [
    { id: 'git_clone', name: 'Clone source', kind: 'git', enabled: true },
    { id: 'build', name: 'Build', kind: 'build', enabled: true },
    { id: 'package_push', name: 'Build and push image', kind: 'image_build', enabled: true },
  ],
  deploy_spec: { container_port: 8080, dockerfile_mode: 'auto', dockerfile_path: 'Dockerfile' },
}))

const project = {
  id: 7,
  name: 'portal-web',
  display_name: '门户前端',
  tenant: 'digital-retail',
  project: 'online-business',
  repo_url: 'https://git.example.com/shop/portal.git',
  default_branch: 'main',
  project_type: 'web_spa',
  stages: presets[3]!.stages,
  deploy_spec: { container_port: 80, dockerfile_mode: 'auto', dockerfile_path: 'Dockerfile' },
  created_by: 'admin',
  created_at: '2026-12-06T00:00:00Z',
  updated_at: '2026-12-06T00:00:00Z',
}

const application = {
  id: 3,
  name: 'mall',
  display_name: '商城',
  tenant: 'digital-retail',
  project: 'online-business',
  isolation_default: 'dedicated_ns',
  default_ttl_minutes: 240,
  projects: [
    {
      project_id: 7,
      service_name: 'portal-web',
      default_branch: 'main',
      replicas: 1,
      deploy_order: 10,
      env_mappings: {},
    },
  ],
  middleware_presets: [{ alias: 'redis', mode: 'dedicated', template_name: 'redis' }],
  bootstrap_hooks: {},
  ingress_routes: [{ path: '/', service_name: 'portal-web', port: 80 }],
  companion_runtime: { default_enabled: false, browser_enabled: true },
  created_by: 'admin',
  created_at: '2026-12-06T00:00:00Z',
  updated_at: '2026-12-06T00:00:00Z',
}

test('baseline pages render and create an app environment from the service branch matrix', async ({ page }) => {
  let requestPayload: Record<string, unknown> | null = null
  let applicationUpdatePayload: Record<string, unknown> | null = null
  let environment: Record<string, unknown> | null = null
  const run = {
    id: 'prun-baseline-e2e',
    env_id: 'env-baseline-e2e',
    app_id: 3,
    scope: 'app_full',
    trigger_source: 'console',
    trigger_actor: 'admin',
    status: 'running',
    stages_status: [
      {
        id: 'build:portal-web',
        name: 'portal-web build',
        service_name: 'portal-web',
        branch: 'feat/coupon',
        status: 'running',
        job_name: 'baseline-env-baseline-e2e-portal-web-build',
      },
    ],
    created_at: '2026-12-06T01:00:00Z',
    started_at: '2026-12-06T01:00:00Z',
  }

  await page.route('**/api/v1/agentenv/v1/**', (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    const json = (data: unknown, status = 200) => ({
      status,
      contentType: 'application/json',
      body: JSON.stringify(data),
    })

    if (request.method() === 'GET' && path.endsWith('/v1/projects/presets')) return route.fulfill(json({ items: presets, total: 6 }))
    if (request.method() === 'GET' && path.endsWith('/v1/projects')) return route.fulfill(json({ items: [project], total: 1 }))
    if (request.method() === 'GET' && path.endsWith('/v1/middleware/templates'))
      return route.fulfill(
        json({
          items: [
            { id: 1, name: 'nexus', type: 'artifact_repository', version: '1', defaults: {}, form_schema: [] },
            { id: 2, name: 'registry', type: 'image_registry', version: '1', defaults: {}, form_schema: [] },
          ],
          total: 2,
        }),
      )
    if (request.method() === 'GET' && path.endsWith('/v1/middleware/instances'))
      return route.fulfill(
        json({
          items: [
            {
              id: 12,
              name: 'shared-registry',
              template_id: 2,
              template_name: 'registry',
              cluster: 'production-shanghai',
              namespace: 'online-business',
              status: 'running',
              shareable: true,
              spec: {},
              resource_refs: [],
              created_at: '2026-12-06T00:00:00Z',
              updated_at: '2026-12-06T00:00:00Z',
            },
          ],
          total: 1,
        }),
      )
    if (request.method() === 'PUT' && path.endsWith('/v1/projects/7')) {
      return route.fulfill(json({ ...project, ...JSON.parse(request.postData() || '{}') }))
    }
    if (request.method() === 'PUT' && path.endsWith('/v1/applications/3')) {
      applicationUpdatePayload = JSON.parse(request.postData() || '{}') as Record<string, unknown>
      return route.fulfill(json({ ...application, ...applicationUpdatePayload }))
    }
    if (request.method() === 'GET' && path.endsWith('/v1/applications')) return route.fulfill(json({ items: [application], total: 1 }))
    if (request.method() === 'GET' && path.endsWith('/v1/app-environments'))
      return route.fulfill(json({ items: environment ? [environment] : [], total: environment ? 1 : 0 }))
    if (request.method() === 'POST' && path.endsWith('/v1/app-environments')) {
      requestPayload = JSON.parse(request.postData() || '{}') as Record<string, unknown>
      environment = {
        id: 'env-baseline-e2e',
        name: requestPayload.name,
        app_id: 3,
        tenant: 'digital-retail',
        project: 'online-business',
        cluster: 'production-shanghai',
        namespace: requestPayload.namespace,
        isolation_mode: requestPayload.isolation_mode,
        owner_user: 'admin',
        status: 'provisioning',
        runtime_enabled: requestPayload.enable_runtime,
        app_services: [
          {
            name: 'portal-web',
            service_name: 'portal-web',
            project_id: 7,
            branch: 'feat/coupon',
            port: 80,
            replicas: 1,
            deploy_order: 10,
            status: 'pending',
            image_ref: '',
          },
        ],
        branch_overrides: requestPayload.branch_overrides,
        exposed_endpoints: [],
        resource_refs: [],
        expires_at: '2026-12-06T05:00:00Z',
        created_at: '2026-12-06T01:00:00Z',
        updated_at: '2026-12-06T01:00:00Z',
      }
      return route.fulfill(json({ environment, run }, 201))
    }
    if (request.method() === 'GET' && path.endsWith('/v1/app-environments/env-baseline-e2e')) return route.fulfill(json(environment))
    if (request.method() === 'GET' && path.endsWith('/v1/pipeline-runs')) return route.fulfill(json({ items: [run], total: 1 }))
    if (request.method() === 'GET' && path.endsWith('/v1/pipeline-runs/prun-baseline-e2e/logs'))
      return route.fulfill(
        json({
          run_id: run.id,
          status: run.status,
          tail: 300,
          logs: { 'build:portal-web': '==> git-clone <==\nCloning into portal-web...\n==> build <==\nwebpack build complete' },
          stages_status: run.stages_status,
        }),
      )

    if (request.method() === 'GET') return route.fulfill(json({ items: [], total: 0 }))
    return route.fulfill(json({ error: `unexpected mock request ${request.method()} ${path}` }, 501))
  })

  await login(page, `/control/baseline?${scope}`)
  const sidebar = page.locator('.shell-sidebar')
  const parent = sidebar.getByRole('button', { name: '基准环境', exact: true })
  await expect(parent).toHaveAttribute('aria-expanded', 'false')
  await expect(sidebar.getByRole('button', { name: '应用编排', exact: true })).toHaveCount(0)
  await expect(page.getByTestId('baseline-projects-view')).toBeVisible()
  expect(new URL(page.url()).pathname).toBe('/control/baseline/projects')
  expectScope(page)
  await expect(page.getByRole('row').filter({ hasText: 'portal-web' })).toBeVisible()
  await page.getByRole('row').filter({ hasText: 'portal-web' }).getByRole('button', { name: '编辑' }).click()
  const projectDialog = page.getByRole('dialog')
  await projectDialog.getByRole('button', { name: '保存项目' }).click()
  await expect(projectDialog).toBeHidden()

  await parent.click()
  await expect(parent).toHaveAttribute('aria-expanded', 'true')
  await sidebar.getByRole('button', { name: '应用编排', exact: true }).click()
  await expect(page.getByTestId('baseline-applications-view')).toBeVisible()
  await expect(page.getByRole('row').filter({ hasText: 'mall' })).toBeVisible()
  await page.getByRole('row').filter({ hasText: 'mall' }).getByRole('button', { name: '编辑' }).click()
  const applicationDialog = page.getByRole('dialog')
  await applicationDialog.getByLabel('制品库').click()
  await page.getByText('nexus（独立部署）', { exact: true }).click()
  await applicationDialog.getByLabel('镜像库').click()
  await page.getByText('shared-registry（online-business）', { exact: true }).click()
  await applicationDialog.getByRole('button', { name: '保存应用编排' }).click()
  await expect(applicationDialog).toBeHidden()
  expect(applicationUpdatePayload, JSON.stringify(applicationUpdatePayload)).toMatchObject({
    artifact_repository_template: 'nexus',
    image_registry_instance_id: 12,
  })

  await sidebar.getByRole('button', { name: '应用环境', exact: true }).click()
  await expect(page.getByTestId('baseline-environments-view')).toBeVisible()
  await page.getByRole('button', { name: '一键创建', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('环境名称').fill('mall-feature-preview')
  await dialog.getByLabel(/portal-web/).fill('feat/coupon')
  await expect(dialog.getByLabel('访问域名')).toHaveValue('mall-feature-preview.production-shanghai')
  await dialog.getByLabel('访问域名').fill('mall-feature.mall-prod')
  await dialog.getByRole('button', { name: '创建并启动流水线', exact: true }).click()

  await expect(page.getByTestId('baseline-environment-detail')).toBeVisible()
  await expect(page.getByText('portal-web build', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '查看日志', exact: true }).click()
  await expect(page.getByText(/webpack build complete/)).toBeVisible()

  expect(requestPayload).not.toBeNull()
  expect(requestPayload).toMatchObject({
    app_id: 3,
    cluster: 'production-shanghai',
    namespace: 'online-shop',
    isolation_mode: 'dedicated_ns',
    enable_runtime: false,
    gateway_type: 'ingress',
    ingress_host: 'mall-feature.mall-prod.mesh.com',
    branch_overrides: { 'portal-web': 'feat/coupon' },
  })
})
