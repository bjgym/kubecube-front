import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApplicationVersions } from '@/plugins/agentenv/components/ApplicationVersions'
import { AgentEnvApi } from '@/plugins/agentenv/domain/api'
import { blueprintComponents, componentForm } from '@/plugins/agentenv/domain/blueprint'
import type { AgentEnvContext } from '@/plugins/agentenv/domain/context'
import type { ApplicationBlueprint, PipelineRun } from '@/plugins/agentenv/domain/types'
import { buildRequest, sealRequest } from '@/plugins/agentenv/domain/versions'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})
const hash = 'a'.repeat(64)
const commit = 'b'.repeat(40)
const project = { project_id: 7, service_name: 'web', replicas: 0, deploy_order: 0 }
const routes = [{ service_name: 'web', path: '/' }]
const inputs = { app_id: 3, blueprint_sha256: hash, components: ['web'] }
const run = {
  id: 'build-123',
  app_id: 3,
  env_id: '',
  scope: 'build_only',
  trigger_source: 'console',
  trigger_actor: 'alice',
  created_at: 'now',
  finished_at: 'now',
  status: 'succeeded',
  stages_status: [{ id: 'receipt', kind: 'component_receipt', component_name: 'web', status: 'succeeded', blueprint_sha256: hash }],
} satisfies PipelineRun
const version = {
  id: 'ver-1',
  app_id: 3,
  version_no: 1,
  source: 'builtin_build',
  created_at: 'now',
  created_by: 'alice',
  blueprint_sha256: hash,
  manifest_sha256: hash,
  preview_only: false,
  components: [
    {
      component_name: 'web',
      workload_kind: 'service',
      exposure_mode: 'external',
      commit_sha: commit,
      image_repo: 'registry.test/team/web',
      image_digest: 'sha256:' + hash,
      platforms: [{ os: 'linux', architecture: 'amd64', manifest_digest: 'sha256:' + hash }],
    },
  ],
}
function mount(owner: boolean) {
  const api = {
    applicationVersions: vi.fn().mockResolvedValue({ items: [version] }),
    applicationVersion: vi.fn().mockResolvedValue(version),
    versionAdmission: vi.fn().mockResolvedValue({
      version_id: version.id,
      manifest_sha256: hash,
      allowed: false,
      checked_at: 'now',
      checks: [{ component_name: 'web', reason: 'evidence expired' }],
    }),
    versionInputs: vi.fn().mockResolvedValue(inputs),
    buildOnly: vi.fn().mockResolvedValue(run),
    applicationBuild: vi.fn().mockResolvedValue(run),
    sealApplicationVersion: vi.fn().mockResolvedValue(version),
  }
  const context: AgentEnvContext = {
    scope: { tenant: 'tenant', project: 'team', cluster: 'cluster', namespace: 'dev' },
    api: api as unknown as AgentEnvApi,
    currentUser: owner ? 'alice' : 'observer',
  }
  const app = { id: 3, name: 'orders', projects: [project], created_by: 'alice' } as ApplicationBlueprint
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
      <ApplicationVersions app={app} context={context} onClose={vi.fn()} />
    </QueryClientProvider>,
  )
  return api
}

describe('blueprint components', () => {
  it('preserves legacy access, explicit zero and the exact command arguments', () => {
    const legacy = componentForm(project, routes)
    expect(blueprintComponents([legacy], routes)[0]).toMatchObject({
      workload_kind: 'service',
      exposure_mode: 'external',
      replicas: 0,
      deploy_order: 0,
    })
    expect(componentForm(project, []).exposure_mode).toBe('internal')
    expect(componentForm({ ...project, workload_kind: 'service' }, []).exposure_mode).toBe('none')
    const worker = {
      ...legacy,
      workload_kind: 'worker' as const,
      port_override: 8080,
      liveness_json: '["check","a b","a b"]',
      validation_json: '["check","--verify"]',
    }
    expect(blueprintComponents([worker], [])[0]).toMatchObject({
      workload_kind: 'worker',
      exposure_mode: 'none',
      port_override: 0,
      replicas: 0,
      liveness_exec: ['check', 'a b', 'a b'],
      validation_exec: ['check', '--verify'],
    })
    expect(() => blueprintComponents([worker], routes)).toThrow('入口路由')
    expect(() => blueprintComponents([{ ...worker, liveness_json: '{}' }], [])).toThrow('存活检查')
  })
  it('keeps cron controls and clears incompatible migration or worker fields', () => {
    const item = componentForm(project, [])
    const cron = {
      ...item,
      workload_kind: 'cronjob' as const,
      cron_job: {
        schedule: '0 3 * * *',
        time_zone: 'Asia/Shanghai',
        concurrency_policy: 'Forbid' as const,
        starting_deadline_seconds: 300,
        suspend: true,
      },
    }
    expect(blueprintComponents([cron], [])[0]?.cron_job).toEqual(cron.cron_job)
    expect(() => blueprintComponents([{ ...cron, cron_job: { ...cron.cron_job, schedule: 'wrong' } }], [])).toThrow('五段')
    const pre = {
      ...cron,
      workload_kind: 'hook_job' as const,
      script_sha256: hash,
      hook: { phase: 'pre' as const, migration_id: 'db-001', timeout_seconds: 30, retry: 9, irreversible: true },
    }
    const out = blueprintComponents([pre], [])[0]
    expect(out?.cron_job).toBeUndefined()
    expect(out?.hook).toEqual({ ...pre.hook, retry: 0 })
    expect(blueprintComponents([{ ...pre, hook: { ...pre.hook, phase: 'post' } }], [])[0]?.hook).toEqual({
      phase: 'post',
      timeout_seconds: 30,
      retry: 9,
    })
    expect(() => blueprintComponents([{ ...pre, script_sha256: undefined }], [])).toThrow('脚本')
  })
})

describe('isolated build and version controls', () => {
  it('requires full commits, complete optional QA evidence and matching successful receipts', () => {
    const component = { component_name: 'web', commit_sha: commit }
    expect(() => buildRequest(inputs, 'event', [{ ...component, commit_sha: 'main' }], false)).toThrow('提交')
    expect(() => buildRequest(inputs, 'event', [{ ...component, evidence_ids: ['report'] }], false)).toThrow('归档')
    const partial = { ...inputs, components: ['web', 'api'] }
    expect(buildRequest(partial, 'event', [component], true).components).toEqual([component])
    expect(sealRequest(partial, run)).toBeUndefined()
    expect(sealRequest(partial, run, 'base')?.base_version_id).toBe('base')
    expect(sealRequest(inputs, { ...run, status: 'failed' })).toBeUndefined()
    expect(sealRequest({ ...inputs, blueprint_sha256: 'd'.repeat(64) }, run)).toBeUndefined()
  })
  it('limits an observer to version details', async () => {
    const api = mount(false)
    expect(await screen.findByText('已封存')).toBeTruthy()
    expect(screen.queryByRole('tab', { name: '仅构建' })).toBeNull()
    expect(api.versionInputs).not.toHaveBeenCalled()
    expect(api.versionAdmission).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: '检查准入' })).toBeNull()
  })
  it('allows an owner to check admission separately from sealing', async () => {
    const api = mount(true)
    fireEvent.click(await screen.findByRole('button', { name: '检查准入' }))
    expect(await screen.findByText('暂不可晋级')).toBeTruthy()
    expect(screen.getByText(/evidence expired/)).toBeTruthy()
    expect(api.sealApplicationVersion).not.toHaveBeenCalled()
  })
  it('reuses the event on a lost response, explicitly seals a successful run and never deploys', async () => {
    const api = mount(true)
    api.buildOnly.mockRejectedValueOnce(new Error('response lost'))
    fireEvent.click(await screen.findByRole('tab', { name: '仅构建' }))
    fireEvent.change(await screen.findByPlaceholderText('完整 Git 提交 SHA'), { target: { value: commit } })
    const button = screen.getByRole('button', { name: '仅构建' })
    fireEvent.click(button)
    await screen.findByText('response lost')
    fireEvent.click(button)
    const seal = await screen.findByRole('button', { name: '封存版本' })
    expect(api.buildOnly.mock.calls[0]).toEqual(api.buildOnly.mock.calls[1])
    expect(api.buildOnly.mock.calls[0]?.[1]).toMatchObject({
      blueprint_sha256: hash,
      components: [{ component_name: 'web', commit_sha: commit }],
    })
    expect(api.sealApplicationVersion).not.toHaveBeenCalled()
    fireEvent.click(seal)
    await waitFor(() => expect(api.sealApplicationVersion).toHaveBeenCalledWith(3, sealRequest(inputs, run)))
  })
  it('keeps the scoped same-origin API contract and encodes resource IDs', async () => {
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => new Response('{}', { headers: { 'Content-Type': 'application/json' } }))
    const api = new AgentEnvApi('/api/v1/agentenv')
    await api.versionInputs(3)
    await api.buildOnly(3, buildRequest(inputs, 'event', [{ component_name: 'web', commit_sha: commit }], false))
    await api.applicationBuild(3, 'run/1')
    await api.sealApplicationVersion(3, sealRequest(inputs, run)!)
    await api.applicationVersions(3)
    await api.applicationVersion(3, 'v#1')
    await api.versionAdmission(3, 'v#1')
    expect(fetch.mock.calls.map(([url, opts]) => [opts?.method, String(url).split('/applications/3/')[1]])).toEqual([
      ['GET', 'versions:inputs'],
      ['POST', 'builds'],
      ['GET', 'builds/run%2F1'],
      ['POST', 'versions'],
      ['GET', 'versions'],
      ['GET', 'versions/v%231'],
      ['GET', 'versions/v%231/admission'],
    ])
  })
})
