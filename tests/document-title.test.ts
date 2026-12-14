import { describe, expect, it } from 'vitest'
import { documentTitleFor, PRODUCT_TITLE } from '@/utils/document-title'

describe('document title', () => {
  it('names the page the operator is on', () => {
    expect(documentTitleFor('Deployments', '/control/deployments/list')).toBe('Deployments · KubeCube')
    expect(documentTitleFor('全局告警配置', '/platform/AlertmanagerConfig/list')).toBe('全局告警配置 · KubeCube')
  })

  it('falls back to the product title for an unnamed page', () => {
    expect(documentTitleFor(undefined, '/control/unknown')).toBe(PRODUCT_TITLE)
    expect(documentTitleFor('   ', '/control/unknown')).toBe(PRODUCT_TITLE)
    expect(documentTitleFor(undefined, '/login')).toBe('登录 · KubeCube')
  })
})
