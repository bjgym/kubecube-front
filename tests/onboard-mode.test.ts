import { describe, expect, it } from 'vitest'
import type { ClusterInfo } from '@/types/api'
import { CLUSTER_RESTRICTED_LABEL, clusterIsRestricted } from '@/domain/cluster-grain'
import {
  clusterActions,
  clusterCredentialKind,
  clusterNodeCountLabel,
  clusterOnboardMode,
  clusterSpaceCountLabel,
  clusterStatusLabel,
  clusterStatusTone,
  credentialLabel,
  onboardPathLabel,
  onboardingStuck,
  ONBOARDING_STUCK_AFTER_MS,
} from '@/plugins/platform-cluster/onboard-mode'

const member = (patch: Partial<ClusterInfo>): ClusterInfo => ({
  clusterName: 'c1',
  isMemberCluster: true,
  ...patch,
})

describe('onboard mode', () => {
  it('reads the mode the API projects', () => {
    expect(clusterOnboardMode(member({ onboardMode: 'push' }))).toBe('push')
    expect(clusterOnboardMode(member({ onboardMode: 'register' }))).toBe('register')
  })

  it('falls back to the annotation a backend that predates the field already wrote', () => {
    expect(
      clusterOnboardMode({ clusterName: 'c1', isMemberCluster: true, annotations: { 'cluster.kubecube.io/onboard-mode': 'push' } }),
    ).toBe('push')
  })

  it('reports an unknown record as unknown rather than guessing one of the two', () => {
    expect(clusterOnboardMode(member({}))).toBe('')
    expect(onboardPathLabel('')).toBe('未记录')
  })

  it('derives the credential the pivot holds from the mode', () => {
    expect(clusterCredentialKind(member({ onboardMode: 'push' }))).toBe('admin')
    expect(clusterCredentialKind(member({ onboardMode: 'register' }))).toBe('serviceaccount')
    expect(clusterCredentialKind(member({}))).toBe('')
    expect(credentialLabel('admin')).toBe('集群管理员 KubeConfig')
    expect(credentialLabel('serviceaccount')).toBe('受限 ServiceAccount')
    expect(credentialLabel('')).toBe('未记录')
  })
})

describe('onboarding stall', () => {
  const now = Date.parse('2026-12-10T00:00:00Z')

  it('calls a processing cluster stuck once it is past the bound', () => {
    const created = new Date(now - ONBOARDING_STUCK_AFTER_MS - 1000).toISOString()
    const cluster = member({ status: 'processing', createTime: created })
    expect(onboardingStuck(cluster, now)).toBe(true)
    expect(clusterStatusLabel(cluster, now)).toBe('接入停滞')
    expect(clusterStatusTone(cluster, now)).toBe('abnormal')
  })

  it('keeps a processing cluster that is still inside the bound as onboarding', () => {
    const created = new Date(now - ONBOARDING_STUCK_AFTER_MS + 60_000).toISOString()
    const cluster = member({ status: 'processing', createTime: created })
    expect(onboardingStuck(cluster, now)).toBe(false)
    expect(clusterStatusLabel(cluster, now)).toBe('接入中')
    expect(clusterStatusTone(cluster, now)).toBe('processing')
  })

  it('says nothing about a cluster that is not processing', () => {
    expect(onboardingStuck(member({ status: 'normal', createTime: '2020-01-01T00:00:00Z' }), now)).toBe(false)
    expect(clusterStatusLabel(member({ status: 'normal' }), now)).toBe('正常')
  })

  it('labels the other failed states as abnormal', () => {
    expect(clusterStatusLabel(member({ status: 'initFailed' }), now)).toBe('初始化失败')
    expect(clusterStatusTone(member({ status: 'initFailed' }), now)).toBe('abnormal')
    expect(clusterStatusLabel(member({ status: 'reconnectedFailed' }), now)).toBe('重连失败')
    expect(clusterStatusTone(member({ status: 'reconnectedFailed' }), now)).toBe('abnormal')
  })

  it('does not invent a stall when the record carries no creation time', () => {
    expect(onboardingStuck(member({ status: 'processing' }), now)).toBe(false)
    expect(onboardingStuck(member({ status: 'processing', createTime: 'not-a-date' }), now)).toBe(false)
  })
})

describe('cluster count labels', () => {
  it('shows ready/total nodes and managed/total spaces for a whole cluster', () => {
    const cluster = member({
      status: 'normal',
      nodeReadyCount: 2,
      nodeCount: 3,
      managedNamespaceCount: 1,
      namespaceCount: 15,
    })
    expect(clusterNodeCountLabel(cluster)).toBe('2/3')
    expect(clusterSpaceCountLabel(cluster)).toBe('1/15')
  })

  it('hides the node count for a namespace-grain member and leaves the space total unknown', () => {
    const cluster = member({
      status: 'normal',
      accessScope: 'namespace',
      managedNamespace: 'gym',
      managedNamespaceCount: 1,
    })
    expect(clusterNodeCountLabel(cluster)).toBe('—')
    expect(clusterSpaceCountLabel(cluster)).toBe('1/—')
  })

  it('shows dashes before livedata has been collected', () => {
    const cluster = member({ status: 'abnormal', nodeCount: 0, namespaceCount: 0 })
    expect(clusterNodeCountLabel(cluster)).toBe('—')
    expect(clusterSpaceCountLabel(cluster)).toBe('—')
  })

  it('does not fabricate counts from a backend that predates the split', () => {
    const cluster = member({ status: 'normal', nodeCount: 3, namespaceCount: 12 })
    expect(clusterNodeCountLabel(cluster)).toBe('—')
    expect(clusterSpaceCountLabel(cluster)).toBe('—')
  })
})

describe('restricted membership', () => {
  it('marks namespace-grain members as restricted and leaves whole clusters unmarked', () => {
    expect(CLUSTER_RESTRICTED_LABEL).toBe('受限')
    expect(clusterIsRestricted(member({ accessScope: 'namespace' }))).toBe(true)
    expect(clusterIsRestricted(member({ accessScope: 'cluster' }))).toBe(false)
    expect(clusterIsRestricted(member({}))).toBe(false)
  })
})

describe('cluster actions', () => {
  it('offers removal for a settled member and names the right guidance', () => {
    expect(clusterActions(member({ status: 'normal', onboardMode: 'push' })).removeGuidance).toBe('push')
    expect(clusterActions(member({ status: 'normal', onboardMode: 'register' })).removeGuidance).toBe('register')
    expect(clusterActions(member({ status: 'normal' })).removeGuidance).toBe('unknown')
  })

  it('never offers removal of the control plane cluster', () => {
    const actions = clusterActions({ clusterName: 'pivot-cluster', isMemberCluster: false, status: 'normal' })
    expect(actions.canRemove).toBe(false)
  })

  it('does not offer a second action while a change is in flight', () => {
    expect(clusterActions(member({ status: 'deleting' })).canRemove).toBe(false)
    expect(clusterActions(member({ status: 'processing' })).canEdit).toBe(false)
  })
})
