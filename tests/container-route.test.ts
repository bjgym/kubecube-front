import { describe, expect, it } from 'vitest'
import { containerDetailPath, parseContainerDetailPath } from '@/domain/container-route'

describe('container detail route', () => {
  it('names the Pod in both the instance and the pod segment', () => {
    expect(containerDetailPath('shop-web-00-x7d9f', 'app')).toBe('/control/pods/shop-web-00-x7d9f/shop-web-00-x7d9f/app')
  })

  it('encodes names that need it', () => {
    const path = containerDetailPath('pod with space', 'side car')
    expect(parseContainerDetailPath(path)).toEqual({ podName: 'pod with space', containerName: 'side car' })
  })

  it('round-trips every container of one Pod to the same Pod', () => {
    const paths = ['app', 'sidecar', 'init-db'].map((container) => parseContainerDetailPath(containerDetailPath('shop-web-00', container)))
    expect(paths.map((entry) => entry?.podName)).toEqual(['shop-web-00', 'shop-web-00', 'shop-web-00'])
    expect(paths.map((entry) => entry?.containerName)).toEqual(['app', 'sidecar', 'init-db'])
  })

  it('rejects a path that does not name both parts', () => {
    expect(parseContainerDetailPath('/control/pods/shop-web/info')).toBeNull()
    expect(parseContainerDetailPath('/control/deployments/shop-web/shop-web/app')).toBeNull()
    expect(parseContainerDetailPath('/control/pods/shop-web')).toBeNull()
  })
})
