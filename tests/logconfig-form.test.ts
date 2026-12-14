import { describe, expect, it } from 'vitest'
import { emptyLogConfigForm, logConfigFormFromResource, logConfigInput, logConfigProblem, logConfigSpec } from '@/domain/logconfig-form'
import type { KubeResource } from '@/types/api'

describe('logconfig form', () => {
  it('starts as the platform default stdout config, with nothing invented', () => {
    const form = emptyLogConfigForm()
    expect(form.type).toBe('dockerStdout')
    expect(logConfigInput(form).paths).toEqual(['stdout'])
    expect(logConfigInput(form).ignoreOlder).toBe('0h')
    expect(logConfigSpec(form).labelSelector).toEqual({})
  })

  it('writes the file path only for a log-file config', () => {
    const form = { ...emptyLogConfigForm(), type: 'k8sLogfile' as const, path: '/var/log/app.log', containerName: 'app' }
    const input = logConfigInput(form)
    expect(input.paths).toEqual(['/var/log/app.log'])
    expect(input.containerName).toBe('app')
  })

  it('turns match fields into the list the service matches on', () => {
    const form = { ...emptyLogConfigForm(), matchFields: [{ key: 'app', value: 'shop-web, admin-api' }] }
    expect(logConfigInput(form).matchFields).toEqual({ app: ['shop-web', 'admin-api'] })
  })

  it('keeps a single label selector value a scalar and a list a list', () => {
    const form = {
      ...emptyLogConfigForm(),
      labelSelector: [
        { key: 'app', value: 'shop-web' },
        { key: 'tier', value: 'web, api' },
      ],
    }
    expect(logConfigSpec(form).labelSelector).toEqual({ app: 'shop-web', tier: ['web', 'api'] })
  })

  it('round-trips a stored config so an edit is not a re-entry', () => {
    const resource = {
      metadata: { name: 'shop-logs' },
      spec: {
        labelSelector: { app: 'shop-web' },
        inputs: [
          {
            name: '',
            paths: ['/var/log/app.log'],
            containerName: 'app',
            matchFields: { app: ['shop-web'] },
            fields: { level: 'json.level' },
            multiline: { active: true, pattern: '^\\d{4}-' },
            ignoreOlder: '6h',
            excludeFiles: ['/var/log/app.log.1'],
            cleanLogs: { retainDays: 7, retainNum: 3 },
          },
        ],
      },
    } as unknown as KubeResource
    const form = logConfigFormFromResource(resource)
    expect(form.type).toBe('k8sLogfile')
    expect(form.path).toBe('/var/log/app.log')
    expect(form.matchFields).toEqual([{ key: 'app', value: 'shop-web' }])
    expect(form.fields).toEqual([{ key: 'level', value: 'json.level' }])
    expect(form.multilineActive).toBe(true)
    expect(form.ignoreOlder).toBe('6h')
    expect(form.excludeFiles).toEqual(['/var/log/app.log.1'])
    expect(form.retainDays).toBe(7)
    expect(form.labelSelector).toEqual([{ key: 'app', value: 'shop-web' }])
    // Saving the untouched form writes the same selector and the same input.
    expect(logConfigSpec(form).labelSelector).toEqual({ app: 'shop-web' })
    expect(logConfigInput(form).ignoreOlder).toBe('6h')
  })
})

describe('logconfig validation', () => {
  it('refuses a log-file config without a path', () => {
    expect(logConfigProblem({ ...emptyLogConfigForm(), type: 'k8sLogfile' })).toContain('文件路径')
  })

  it('refuses multiline mode without a pattern', () => {
    expect(logConfigProblem({ ...emptyLogConfigForm(), multilineActive: true })).toContain('起始正则')
  })

  it('refuses a duration the service cannot parse', () => {
    expect(logConfigProblem({ ...emptyLogConfigForm(), ignoreOlder: '7 days' })).toContain('时长')
    expect(logConfigProblem({ ...emptyLogConfigForm(), ignoreOlder: '7d' })).toBeNull()
  })

  it('accepts the default form', () => {
    expect(logConfigProblem(emptyLogConfigForm())).toBeNull()
  })
})
