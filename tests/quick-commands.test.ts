import { describe, expect, it } from 'vitest'
import { INSTALL_PATHS, quickCommands } from '@/domain/quick-commands'

describe('quick commands', () => {
  it('fills the current space into the commands that need one', () => {
    const commands = quickCommands('online-shop')
    expect(commands.find((entry) => entry.id === 'namespace-pods')?.command).toBe('kubectl get pods -n online-shop')
    expect(commands.find((entry) => entry.id === 'logs')?.command).toBe('kubectl logs -f <pod-name> -n online-shop')
  })

  it('requires a target when all namespaces are selected', () => {
    expect(quickCommands('').find((entry) => entry.id === 'namespace-pods')?.command).toBe('kubectl get pods -n <namespace>')
  })

  it('offers the eight commands the console documented', () => {
    expect(quickCommands('shop').map((entry) => entry.id)).toEqual([
      'nodes',
      'pods',
      'namespace-pods',
      'describe',
      'logs',
      'apply',
      'crd',
      'contexts',
    ])
  })
})

describe('install paths', () => {
  it('keeps a real Linux command instead of a pointer to the docs', () => {
    const linux = INSTALL_PATHS.find((entry) => entry.platform === 'Linux')
    expect(linux?.command).toContain('dl.k8s.io')
    expect(linux?.note).toContain('arm64')
  })

  it('lists one path per platform', () => {
    expect(INSTALL_PATHS.map((entry) => entry.platform)).toEqual(['Windows', 'macOS', 'Linux'])
  })
})
