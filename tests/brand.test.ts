import { afterEach, describe, expect, it, vi } from 'vitest'
import { brandName } from '@/utils/brand'

describe('build-time brand', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('defaults to KubeCube when the build argument is absent or blank', () => {
    vi.stubEnv('VITE_BRAND_NAME', '')
    expect(brandName()).toBe('KubeCube')
    vi.stubEnv('VITE_BRAND_NAME', '   ')
    expect(brandName()).toBe('KubeCube')
  })

  it('uses the trimmed build argument', () => {
    vi.stubEnv('VITE_BRAND_NAME', ' My Cloud ')
    expect(brandName()).toBe('My Cloud')
  })
})
