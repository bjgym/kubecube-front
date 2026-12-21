import { afterEach, describe, expect, it, vi } from 'vitest'
import { documentTitleFor, productTitle } from '@/utils/document-title'

describe('document title', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('names the page the operator is on', () => {
    expect(documentTitleFor('Deployments', '/control/deployments/list')).toBe('Deployments · KubeCube')
    expect(documentTitleFor('全局告警配置', '/platform/AlertmanagerConfig/list')).toBe('全局告警配置 · KubeCube')
  })

  it('falls back to the product title for an unnamed page', () => {
    expect(documentTitleFor(undefined, '/control/unknown')).toBe(productTitle())
    expect(documentTitleFor('   ', '/control/unknown')).toBe(productTitle())
    expect(documentTitleFor(undefined, '/login')).toBe('登录 · KubeCube')
  })

  it('uses the configured build-time brand everywhere', () => {
    vi.stubEnv('VITE_BRAND_NAME', ' My Cloud ')
    expect(documentTitleFor('Deployments', '/control/deployments/list')).toBe('Deployments · My Cloud')
    expect(documentTitleFor(undefined, '/login')).toBe('登录 · My Cloud')
    expect(documentTitleFor(undefined, '/control/unknown')).toBe('My Cloud · 云原生管理平台')
  })
})
