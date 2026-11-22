import { describe, expect, it } from 'vitest'
import { normalizeNetmgmtEntry, parseNetmgmtManifest } from '@/components/netmgmt/entry'

const origin = 'https://console.example.com'

describe('netmgmt manifest', () => {
  it('accepts the v1 manifest shape', () => {
    expect(parseNetmgmtManifest({ contractVersion: 'v1', bundleVersion: '0.1.0', entry: '/api/v1/netmgmt/ui/0.1.0/netmgmt.js' })).toEqual({
      contractVersion: 'v1',
      bundleVersion: '0.1.0',
      entry: '/api/v1/netmgmt/ui/0.1.0/netmgmt.js',
    })
  })

  it('rejects a non-v1 contract, a missing version and a missing entry', () => {
    expect(() => parseNetmgmtManifest({ contractVersion: 'v2', bundleVersion: '0.1.0', entry: '/x' })).toThrow('组件版本不兼容')
    expect(() => parseNetmgmtManifest({ contractVersion: 'v1', entry: '/x' })).toThrow('版本号')
    expect(() => parseNetmgmtManifest({ contractVersion: 'v1', bundleVersion: '0.1.0' })).toThrow('入口地址')
    expect(() => parseNetmgmtManifest(null)).toThrow('格式无效')
  })
})

describe('netmgmt entry confinement', () => {
  it('accepts the same-origin versioned bundle path', () => {
    expect(normalizeNetmgmtEntry('/api/v1/netmgmt/ui/0.1.0/netmgmt.js', origin).href).toBe(
      'https://console.example.com/api/v1/netmgmt/ui/0.1.0/netmgmt.js',
    )
    expect(normalizeNetmgmtEntry('https://console.example.com/api/v1/netmgmt/ui/0.1.0/netmgmt.js', origin).pathname).toBe(
      '/api/v1/netmgmt/ui/0.1.0/netmgmt.js',
    )
  })

  it('rejects another origin', () => {
    expect(() => normalizeNetmgmtEntry('https://evil.example.com/api/v1/netmgmt/ui/0.1.0/netmgmt.js', origin)).toThrow('同源')
    expect(() => normalizeNetmgmtEntry('//evil.example.com/api/v1/netmgmt/ui/0.1.0/netmgmt.js', origin)).toThrow('同源')
  })

  it('rejects a non-http scheme', () => {
    expect(() => normalizeNetmgmtEntry('javascript:alert(1)', origin)).toThrow()
    expect(() => normalizeNetmgmtEntry('blob:https://console.example.com/x', origin)).toThrow()
    expect(() => normalizeNetmgmtEntry('data:text/javascript,1', origin)).toThrow()
  })

  it('rejects paths outside /api/v1/netmgmt/ui/ after normalization', () => {
    expect(() => normalizeNetmgmtEntry('/api/v1/netmgmt/ui/../other', origin)).toThrow('/api/v1/netmgmt/ui/')
    expect(() => normalizeNetmgmtEntry('/api/v1/netmgmt/ui/%2e%2e/other', origin)).toThrow('/api/v1/netmgmt/ui/')
    expect(() => normalizeNetmgmtEntry('/api/v1/cube/login', origin)).toThrow('/api/v1/netmgmt/ui/')
    expect(() => normalizeNetmgmtEntry('/api/v1/netmgmt/ui', origin)).toThrow('/api/v1/netmgmt/ui/')
  })

  it('rejects backslashes and credential-bearing URLs', () => {
    expect(() => normalizeNetmgmtEntry('/api/v1/netmgmt/ui\\..\\..\\cube.js', origin)).toThrow('反斜杠')
    expect(() => normalizeNetmgmtEntry('/api/v1/netmgmt/ui/%5C..%5Ccube.js', origin)).toThrow('反斜杠')
    expect(() => normalizeNetmgmtEntry('https://user:pass@console.example.com/api/v1/netmgmt/ui/a.js', origin)).toThrow('凭据')
  })
})
