import { it, expect } from 'vitest'
import { parseStringMapJSON } from './baseline'
import { sharedOptions, validateSQL, mergeKeys } from './sharing'
import type { MiddlewareInstance } from './types'
it('rejects numeric environment variables and identifies the stage and key', () => {
  expect(() => parseStringMapJSON('{"PORT":8080}', '编译')).toThrow(/编译.*PORT.*字符串/)
  expect(() => parseStringMapJSON('{\n"PORT":}', '编译')).toThrow(/第 2 行/)
})
it('displays only effective keys and override sources', () => {
  expect(mergeKeys('{"key":"a"}', '{"key":"b"}')).toBe('key（服务覆盖全局）')
})
it('rejects partial and dangling SQL rows and keeps all valid scripts verbatim', () => {
  expect(() => validateSQL([{ alias: 'db', script: '' }], ['db'])).toThrow(/第 1 行/)
  expect(() => validateSQL([{ alias: 'bad', script: '1' }], ['db'])).toThrow(/别名/)
  const rows = [
    { alias: 'db', script: 'SELECT 1' },
    { alias: 'db', script: 'SELECT 2' },
  ]
  expect(validateSQL([{ alias: '', script: '' }, ...rows], ['db'])).toEqual(rows)
})
it('explains disabled private, unready, cross-project and absent bindings', () => {
  const base = {
    id: 1,
    tenant: 't',
    cluster: 'c',
    share_scope: 'project',
    project: 'p',
    shareable: true,
    status: 'running',
  } as MiddlewareInstance
  const options = sharedOptions([base, { ...base, status: 'failed' }, { ...base, shareable: false }, { ...base, project: 'a' }], {
    tenant: 't',
    cluster: 'c',
    project: 'p',
    namespace: 'space',
  })
  expect(options.map((o) => o.disabled)).toEqual([false, true, true, true])
  expect(options[3]?.label).toContain('项目')
})
