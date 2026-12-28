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
  const parent = sidebar.getByRole('button', { name: '应用交付', exact: true })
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

  await sidebar.getByRole('button', { name: '预览环境', exact: true }).click()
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

test('release centre scopes direct app links, requires explicit waves and masks stale targets', async ({ page }) => {
  const app = { app_id: application.id, tenant: application.tenant, project: application.project }
  const identity = {
    cluster: 'production-shanghai',
    namespace: 'online-shop',
    cluster_uid: 'physical',
    registration_uid: 'pivot',
    channel: 'native_k8s',
  }
  const target = {
    ...app,
    ...identity,
    id: 'a',
    resource_group_name: 'mall-group',
    resource_group_uid: 'group-uid',
    environment_id: 'dev',
    observe_only: false,
    architecture: 'amd64',
  }
  const request = {
    version_id: 'v2',
    environment_id: 'dev',
    expires_at: '2099-01-01T00:00:00Z',
    min_healthy_targets: 1,
    waves: [
      { targets: ['a'], max_parallel: 1 },
      { targets: ['b'], max_parallel: 1 },
    ],
  }
  const plan = {
    ...app,
    id: 'plan',
    version_id: 'v2',
    environment_id: 'dev',
    digest: 'approved-digest',
    target_ids: ['a', 'b'],
    created_by: 'release',
    created_at: '2026-12-01T09:59:00Z',
    payload: {
      request,
      manifest_sha256: 'manifest',
      tier: 'dev',
      targets: [
        { ...identity, target_id: 'a', group_name: 'mall-group', group_uid: 'group-uid', stable_version_id: 'v1' },
        {
          ...identity,
          namespace: 'standby',
          target_id: 'b',
          group_name: 'mall-standby',
          group_uid: 'standby-uid',
          stable_version_id: 'v1',
        },
      ],
    },
  }
  const execution = {
    ...app,
    id: 'release',
    version_id: 'v2',
    environment_id: 'dev',
    plan_id: plan.id,
    digest: plan.digest,
    target_ids: plan.target_ids,
    wave: 0,
    status: 'PausedUnknown',
    created_by: 'operator',
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-01T10:01:00Z',
  }
  let writeCount = 0
  let submitted: unknown
  let stale = false
  let role = 'reader'
  await page.route('**/api/v1/agentenv/v1/**', (route) => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    if (req.method() !== 'GET') {
      writeCount++
      if (req.method() === 'POST' && path.endsWith('/applications/3/release-plans')) {
        submitted = req.postDataJSON()
        return route.fulfill({ status: 201, json: plan })
      }
      return route.fulfill({ status: 409, json: {} })
    }
    const entries: Record<string, unknown> = {
      '/applications': { items: [] },
      '/applications/3/release-plans': {
        ...app,
        items: [plan],
        permissions: { can_execute: false, can_plan: role === 'manager', can_submit_approval: false, can_manage_targets: false },
      },
      '/applications/3/logical-environments': { items: [{ ...app, id: 'dev', name: '预发布', tier: 'dev' }] },
      '/applications/3/targets': {
        items: [
          stale ? { ...target, resource_group_uid: 'replaced' } : target,
          { ...target, namespace: 'standby', id: 'b', resource_group_name: 'mall-standby', resource_group_uid: 'standby-uid' },
        ],
      },
      '/applications/3/releases': { items: [execution] },
      '/applications/3/versions': { items: [{ app_id: 3, id: 'v2', version_no: 2 }] },
      '/release-plans/plan': plan,
      '/releases/release': {
        execution,
        steps: [
          {
            step: 'target.ready',
            id: 'ready-receipt',
            release_id: execution.id,
            target_id: target.id,
            attempt: 1,
            status: 'passed',
            created_at: execution.updated_at,
            payload: { group_uid: 'group-uid', version_id: 'v2' },
          },
        ],
        audit: [],
      },
    }
    const data = entries[path.split('/agentenv/v1')[1]!]
    return data ? route.fulfill({ json: data }) : route.fulfill({ status: 403, json: { message: 'denied' } })
  })
  await login(page, `/control/baseline/releases?${scope}&app=3`)
  const view = page.getByTestId('baseline-releases-view')
  await expect(view.getByText('mall-group', { exact: true })).toBeVisible()
  await expect(view.getByRole('button', { name: '执行发布' })).toHaveCount(0)
  await expect(view.getByRole('button', { name: '新建发布计划' })).toHaveCount(0)
  await view.getByRole('tab', { name: '发布详情' }).click()
  await expect(view.getByText('证据 ready-receipt', { exact: true })).toBeVisible()
  await expect(view.getByText('已暂停，结果未知', { exact: true })).toBeVisible()
  await expect(view.getByRole('button', { name: '只读对账' })).toHaveCount(0)
  await expect(view.getByText('处理建议')).toBeVisible()
  expectScope(page)
  stale = true
  await view.getByRole('button', { name: /刷\s*新/ }).click()
  await expect(view.getByText('部分可见', { exact: true })).toBeVisible()
  await expect(view.getByText('证据 ready-receipt', { exact: true })).toHaveCount(0)
  stale = false
  role = 'manager'
  await page.goBack()
  await page.reload()
  await view.getByRole('button', { name: '新建发布计划' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: '生成计划' }).click()
  await expect(dialog.getByText('至少选择一个具体目标')).toBeVisible()
  expect(writeCount).toBe(0)
  await dialog.getByRole('combobox', { name: /候选版本/ }).click()
  await page.getByText('V2 · v2', { exact: true }).click()
  await dialog.getByRole('combobox', { name: /逻辑环境/ }).click()
  await page.locator('.ant-select-dropdown:visible').getByText('预发布 · 开发', { exact: true }).click()
  await dialog.getByRole('combobox', { name: /波目标/ }).click()
  await page.locator('.ant-select-dropdown:visible').getByText('production-shanghai/online-shop · mall-group · a', { exact: true }).click()
  await page.keyboard.press('Escape')
  await expect(page.locator('.ant-select-dropdown:visible')).toHaveCount(0)
  await dialog.getByRole('button', { name: '添加波次' }).click()
  await dialog.getByRole('combobox', { name: /第 2 波目标/ }).click()
  await page.locator('.ant-select-dropdown:visible').getByText('production-shanghai/standby · mall-standby · b', { exact: true }).click()
  await page.keyboard.press('Escape')
  const minimum = dialog.getByRole('spinbutton', { name: /最少健康目标数/ })
  await expect(minimum).toHaveValue('0')
  await minimum.fill('1')
  await dialog.getByRole('button', { name: '生成计划' }).click()
  await expect(dialog).toBeHidden()
  expect(writeCount).toBe(1)
  expect(submitted).toMatchObject({ version_id: 'v2', environment_id: 'dev', waves: request.waves, min_healthy_targets: 1 })
  expectScope(page)
})

test('target managers import a pinned Helm binding and detach only the delivery association', async ({ page }) => {
  const app = { app_id: application.id, tenant: application.tenant, project: application.project }
  const changes: string[] = []
  let submitted: Record<string, unknown> | undefined
  let active = false
  await page.route('**/api/v1/agentenv/v1/**', (route) => {
    const req = route.request()
    const path = new URL(req.url()).pathname.split('/agentenv/v1')[1]!
    if (req.method() !== 'GET') {
      changes.push(req.method() + ' ' + path)
      if (req.method() === 'POST' && path === '/applications/3/targets') {
        submitted = req.postDataJSON()
        active = true
        return route.fulfill({ status: 201, json: { ...app, ...submitted, id: 'stored' } })
      }
      if (req.method() === 'DELETE' && path === '/applications/3/targets/stored') {
        active = false
        return route.fulfill({ status: 204 })
      }
      return route.fulfill({ status: 403, json: {} })
    }
    const entries: Record<string, unknown> = {
      '/applications': { items: [application] },
      '/applications/3/release-plans': { ...app, items: [], permissions: { can_manage_targets: true } },
      '/applications/3/logical-environments': { items: [{ ...app, id: 'stage', name: '验证', tier: 'staging', revision: 1 }] },
      '/applications/3/targets': {
        items: active
          ? [
              {
                ...app,
                ...submitted,
                id: 'stored',
                revision: 1,
                cluster_uid: 'physical',
                registration_uid: 'reg',
                last_reconciled_at: '2026-12-26T12:12:12Z',
              },
            ]
          : [],
      },
      '/applications/3/releases': { items: [] },
    }
    return route.fulfill(entries[path] ? { json: entries[path] } : { status: 404, json: {} })
  })
  await login(page, `/control/baseline/releases?${scope}&app=3&panel=topology`)
  const view = page.getByTestId('baseline-releases-view')
  await view.getByRole('button', { name: '从资源组导入' }).click()
  const dialog = page.getByRole('dialog')
  const choose = async (label: string, option: string) => {
    await dialog.getByRole('combobox', { name: label }).click()
    await page.locator('.ant-select-dropdown:visible').getByText(option, { exact: true }).click()
  }
  await choose('导入资源组', 'shop-web')
  await dialog.getByRole('button', { name: '查看组外候选' }).click()
  await expect(dialog.getByText(/请在资源组声明成员后重新导入|没有可导入的组外候选/)).toBeVisible()
  await choose('已绑定 Helm 发布', 'shop-web-release · 修订 3')
  await dialog.getByRole('button', { name: '填写绑定信息' }).click()
  await expect(dialog.getByText(/Helm 修订 3 · UID helm-release-shop-web-uid/)).toBeVisible()
  await choose('逻辑环境', '验证 · 预发')
  await choose('目标架构', 'linux/amd64')
  expect(changes).toEqual([])
  await dialog.getByRole('button', { name: /确\s*定|OK/ }).click()
  await expect(view.getByText('存量基线 · 无平台构建来源证明')).toBeVisible()
  expect(submitted).toMatchObject({
    environment_id: 'stage',
    cluster: 'production-shanghai',
    namespace: 'online-shop',
    resource_group_name: 'shop-web',
    resource_group_uid: 'rg-shop-web-7f1c4a62',
    channel: 'helm',
    imported: true,
    helm_release: 'shop-web-release',
    helm_revision: 3,
    helm_revision_uid: 'helm-release-shop-web-uid',
    observe_only: true,
  })
  expect(submitted).not.toHaveProperty('resources')
  await view.getByRole('button', { name: '解除绑定' }).click()
  await expect(page.getByText(/仅解除当前应用的交付关联/)).toBeVisible()
  expect(changes).toEqual(['POST /applications/3/targets'])
  await page.getByRole('button', { name: '确认解绑' }).click()
  await expect(view.getByText('尚未绑定目标')).toBeVisible()
  expect(changes).toEqual(['POST /applications/3/targets', 'DELETE /applications/3/targets/stored'])
  expectScope(page)
})
