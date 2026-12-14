import { describe, expect, it } from 'vitest'
import { resolveLoginDestination, storedLocationPath } from '@/utils/login-destination'

function storageWith(value: string | null) {
  return { get: () => value }
}

describe('login destination', () => {
  it('reads the JSON location the 401 handler stored', () => {
    const stored = JSON.stringify({ path: '/control/pods/shop-web-00-x7d9f/info', query: { cluster: 'prod', namespace: 'shop' } })
    expect(storedLocationPath(storageWith(stored))).toBe('/control/pods/shop-web-00-x7d9f/info?cluster=prod&namespace=shop')
  })

  it('ignores a stored value that is not an internal path', () => {
    expect(storedLocationPath(storageWith(JSON.stringify({ path: 'https://evil.example.com' })))).toBeNull()
    expect(storedLocationPath(storageWith(JSON.stringify({ path: '/login' })))).toBeNull()
    expect(storedLocationPath(storageWith('not-json'))).toBeNull()
    expect(storedLocationPath(storageWith(null))).toBeNull()
  })

  it('resolves next first, then the stored location, then the fallback', () => {
    expect(resolveLoginDestination({ next: '/control/pods/list', stored: '/control/dashboard', fallback: '/namespace' })).toBe(
      '/control/pods/list',
    )
    expect(resolveLoginDestination({ next: null, stored: '/control/dashboard?cluster=prod', fallback: '/namespace' })).toBe(
      '/control/dashboard?cluster=prod',
    )
    expect(resolveLoginDestination({ next: null, stored: null, fallback: '/namespace' })).toBe('/namespace')
  })

  it('refuses an unsafe next and falls through to the stored value', () => {
    expect(resolveLoginDestination({ next: 'https://evil.example.com', stored: '/control/pods/list', fallback: '/namespace' })).toBe(
      '/control/pods/list',
    )
    expect(resolveLoginDestination({ next: '/login?next=/control', stored: '/login', fallback: '/namespace' })).toBe('/namespace')
  })
})
