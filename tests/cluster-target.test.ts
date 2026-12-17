import { describe, expect, it } from 'vitest'
import type { ClusterInfo, NamespaceInfo } from '@/types/api'
import { clusterTargetOption, clusterTargetUnavailable, namespaceTargetOption } from '@/domain/cluster-target'

function cluster(overrides: Partial<ClusterInfo> = {}): ClusterInfo {
  return {
    clusterName: 'sit-98',
    clusterDisplayName: '98',
    isMemberCluster: true,
    status: 'normal',
    ...overrides,
  }
}

function namespace(phase?: string): NamespaceInfo {
  return { metadata: { name: 'gym' }, status: phase ? { phase } : undefined }
}

describe('target options', () => {
  it('keeps a usable target selectable', () => {
    expect(clusterTargetUnavailable(cluster())).toBe(false)
    expect(clusterTargetOption(cluster(), '98')).toEqual({ value: 'sit-98', label: '98' })
  })

  it('keeps an abnormal target in the list but disables it with the reason', () => {
    const option = clusterTargetOption(cluster({ status: 'abnormal', statusReason: 'warden unreachable' }), '98')
    expect(option).toEqual({
      value: 'sit-98',
      label: '98（异常）',
      disabled: true,
      title: '集群当前为「异常」：warden unreachable',
    })
  })

  it('uses the stuck onboarding label for an old processing target', () => {
    const option = clusterTargetOption(cluster({ status: 'processing', createTime: '2024-01-01T00:00:00Z' }), '98')
    expect(option.disabled).toBe(true)
    expect(option.label).toBe('98（接入停滞）')
  })

  it('keeps a failed onboarding target visible and disabled with a readable status', () => {
    const option = clusterTargetOption(cluster({ status: 'initFailed', statusReason: 'init failed' }), 'member-arm64-6002')
    expect(option).toEqual({
      value: 'sit-98',
      label: 'member-arm64-6002（初始化失败）',
      disabled: true,
      title: '集群当前为「初始化失败」：init failed',
    })
  })

  it('treats an unknown status as usable and deleting as unavailable', () => {
    expect(clusterTargetUnavailable(cluster({ status: undefined }))).toBe(false)
    expect(clusterTargetUnavailable(cluster({ status: 'deleting' }))).toBe(true)
  })

  it('does not grey a restricted target that is otherwise normal', () => {
    const restricted = cluster({ accessScope: 'namespace', status: 'normal', managedNamespace: 'vendor-prod' })
    expect(clusterTargetOption(restricted, '供应商环境 · 苏州（受限）')).toEqual({
      value: 'sit-98',
      label: '供应商环境 · 苏州（受限）',
    })
  })

  it('keeps a terminating namespace listed but disabled', () => {
    expect(namespaceTargetOption(namespace('Active'))).toEqual({ value: 'gym', label: 'gym' })
    expect(namespaceTargetOption(namespace('Terminating'), 'gym（受限）')).toEqual({
      value: 'gym',
      label: 'gym（受限）（终止中）',
      disabled: true,
      title: '命名空间当前为「终止中」，暂不可选',
    })
  })
})
