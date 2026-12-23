import type { ClusterInfo, KubeResource } from '@/types/api'
import type {
  AgentChangeRequest,
  AgentModificationPolicy,
  AgentModificationRequest,
  AgentModificationTarget,
  AgentModificationTechnical,
  AgentObjectRef,
  AgentPermission,
  AgentPermissionRequest,
  AgentPermissionResolved,
  AgentSession,
  ResourceGroup,
} from '@/types/agent'
import type { AgentChangeApprovalPolicy, AgentSessionUnified } from '@/types/agent-session-unified'

const created = (hoursAgo: number) => new Date(Date.now() - hoursAgo * 3_600_000).toISOString()

export const clusters: ClusterInfo[] = [
  // The control plane's own cluster. The platform did not onboard it, so it
  // carries no onboard mode and the list must say so rather than guess.
  {
    clusterName: 'pivot-cluster',
    clusterDisplayName: '管控集群',
    clusterDescription: '平台管控与租户资源',
    isMemberCluster: false,
    usedCpu: 18.6,
    totalCpu: 64,
    usedMem: 42_100,
    totalMem: 131_072,
    nodeReadyCount: 3,
    nodeCount: 3,
    managedNamespaceCount: 4,
    namespaceCount: 12,
    status: 'normal',
    isWritable: true,
    pushOnboardAvailable: true,
    annotations: { 'cluster.kubecube.io/cn-name': '管控集群' },
  },
  // Both member paths are exercised: the pivot installed into this one and kept
  // its administrator kubeconfig, so it is the one the console reports as `push`
  // and as holding an admin credential.
  {
    clusterName: 'production-shanghai',
    clusterDisplayName: '生产集群 · 上海',
    clusterDescription: '核心生产业务',
    isMemberCluster: true,
    usedCpu: 86.4,
    totalCpu: 128,
    usedMem: 198_000,
    totalMem: 262_144,
    nodeReadyCount: 7,
    nodeCount: 8,
    managedNamespaceCount: 6,
    namespaceCount: 26,
    status: 'normal',
    isWritable: true,
    pushOnboardAvailable: true,
    onboardMode: 'push',
    credentialKind: 'admin',
    networkType: 'cilium',
    annotations: {
      'cluster.kubecube.io/cn-name': '生产集群 · 上海',
      'cluster.kubecube.io/onboard-mode': 'push',
    },
  },
  // This one registered itself and the installer replaced the admin kubeconfig
  // with a ServiceAccount token, which is the credential the console reports.
  {
    clusterName: 'staging-hangzhou',
    clusterDisplayName: '预发集群 · 杭州',
    clusterDescription: '预发布与集成测试',
    isMemberCluster: true,
    usedCpu: 12.2,
    totalCpu: 48,
    usedMem: 28_000,
    totalMem: 98_304,
    nodeReadyCount: 3,
    nodeCount: 3,
    managedNamespaceCount: 2,
    namespaceCount: 9,
    status: 'normal',
    isWritable: true,
    pushOnboardAvailable: true,
    onboardMode: 'register',
    credentialKind: 'serviceaccount',
    networkType: 'calico',
    annotations: {
      'cluster.kubecube.io/cn-name': '预发集群 · 杭州',
      'cluster.kubecube.io/onboard-mode': 'register',
    },
  },
  // A member whose onboarding stopped: it never reported a heartbeat and the
  // scout only writes `abnormal` over a state it already saw as `normal`, so the
  // status stays `processing` forever. The list has to derive the stall from the
  // creation time, and this fixture is what proves it does.
  {
    clusterName: 'edge-qingdao',
    clusterDisplayName: '边缘集群 · 青岛',
    clusterDescription: '接入中断的测试集群',
    isMemberCluster: true,
    nodeCount: 0,
    namespaceCount: 0,
    status: 'processing',
    createTime: '2024-01-01T00:00:00Z',
    isWritable: true,
    pushOnboardAvailable: true,
    onboardMode: 'push',
    credentialKind: 'admin',
    statusReason: 'waiting for a heartbeat from the member cluster',
    annotations: { 'cluster.kubecube.io/cn-name': '边缘集群 · 青岛' },
  },
  // A namespace-grain member: the platform owns one namespace of a cluster it
  // does not manage. Its grain and verification level are the facts the list's
  // role tag and the detail page render; node aggregates are absent by design.
  {
    clusterName: 'vendor-suzhou',
    clusterDisplayName: '供应商环境 · 苏州',
    clusterDescription: '只接入供应商集群的一个命名空间',
    isMemberCluster: true,
    managedNamespaceCount: 1,
    status: 'normal',
    isWritable: true,
    accessScope: 'namespace',
    managedNamespace: 'vendor-prod',
    verifiedLevel: 'observed',
    onboardMode: 'push',
    credentialKind: 'serviceaccount',
    statusReason: 'cluster(vendor-suzhou) is observed',
    annotations: { 'cluster.kubecube.io/cn-name': '供应商环境 · 苏州' },
  },
]

// A cluster record written before the platform stamped its onboard mode. The
// console reports it as unknown; this fixture is what keeps that path covered.
export const legacyCluster: ClusterInfo = {
  clusterName: 'legacy-member',
  clusterDisplayName: '历史集群',
  clusterDescription: '接入方式未记录的集群',
  isMemberCluster: true,
  nodeReadyCount: 2,
  nodeCount: 2,
  managedNamespaceCount: 1,
  namespaceCount: 4,
  status: 'normal',
  annotations: { 'cluster.kubecube.io/cn-name': '历史集群' },
}

const metadata = (name: string, namespace = 'online-shop', hoursAgo = 72) => ({
  name,
  namespace,
  uid: crypto.randomUUID(),
  creationTimestamp: created(hoursAgo),
  labels: { 'app.kubernetes.io/name': name, 'kubecube.io/tenant': 'digital-retail', 'kubecube.io/project': 'online-business' },
  annotations: {},
  resourceVersion: '128639',
})

const ownershipLabels = (tenant: string, project: string, level: 'tenant' | 'project' | 'space') => ({
  'kubecube.io/namespace-owner': level === 'tenant' ? `tenant-${tenant}` : `project-${project}`,
  'kubecube.io/namespace-tenant': tenant,
  'kubecube.io/namespace-level': level,
})

const namespaceMetadata = (name: string, tenant: string, project: string, hoursAgo: number) => {
  const base = metadata(name, '', hoursAgo)
  return { ...base, labels: { ...base.labels, ...ownershipLabels(tenant, project, 'space') } }
}

const containers = [
  {
    name: 'app',
    image: 'registry.example.com/shop/web:v2.8.1',
    resources: { requests: { cpu: '250m', memory: '256Mi' }, limits: { cpu: '1', memory: '1Gi' } },
  },
]

const agentNamespace = 'online-shop'
const agentCluster = 'production-shanghai'
const agentGroupUID = 'rg-shop-web-7f1c4a62'
const agentGroupRef = { name: 'shop-web', uid: agentGroupUID, cluster: agentCluster, namespace: agentNamespace }
const shopWebEnvironmentId = 'env-shop-web-prod'
const shopWebEnvironmentName = '在线商城生产环境'
const shopWebAnchorUID = 'anchor-shop-web-prod'
const vendorGroupUID = 'rg-vendor-portal-4c8e1d27'

const workload = (kind: string, name: string, replicas: number, available = replicas, namespace = 'online-shop'): KubeResource => ({
  apiVersion: 'apps/v1',
  kind,
  metadata: { ...metadata(name, namespace), ...(kind === 'Deployment' ? { uid: `deployment-${name}` } : {}) },
  spec: { replicas, selector: { matchLabels: { app: name } }, template: { metadata: { labels: { app: name } }, spec: { containers } } },
  status: { replicas, readyReplicas: available, availableReplicas: available, updatedReplicas: replicas, observedGeneration: 12 },
})

export const resources: Record<string, KubeResource[]> = {
  resourcequotas: [
    {
      apiVersion: 'v1',
      kind: 'ResourceQuota',
      cluster: 'production-shanghai',
      metadata: {
        ...metadata('production-shanghai.digital-retail.online-business.online-shop', 'online-shop', 24 * 80),
        labels: {
          'kubecube.io/quota': 'production-shanghai.digital-retail',
          'kubecube.io/cluster': 'production-shanghai',
          'kubecube.io/tenant': 'digital-retail',
          'kubecube.io/project': 'online-business',
        },
      },
      spec: {
        hard: { 'requests.cpu': '8', 'limits.cpu': '16', 'requests.memory': '16Gi', 'limits.memory': '32Gi', 'requests.storage': '100Gi' },
      },
      status: {
        used: { 'requests.cpu': '3.5', 'limits.cpu': '6', 'requests.memory': '7Gi', 'limits.memory': '12Gi', 'requests.storage': '40Gi' },
      },
    },
  ],
  nodes: [1, 2, 3].map((index) => ({
    apiVersion: 'v1',
    kind: 'Node',
    metadata: {
      ...metadata(`worker-${index}`, '', 24 * 120),
      labels: {
        'kubernetes.io/hostname': `worker-${index}`,
        'node-role.kubernetes.io/worker': '',
        'node.kubernetes.io/instance-type': index === 1 ? 'gpu.a10' : 'c6.2xlarge',
        ...(index === 1 ? { 'nvidia.com/gpu.product': 'NVIDIA A10' } : {}),
      },
    },
    spec: { podCIDR: `10.244.${index}.0/24`, unschedulable: false },
    status: {
      capacity: { cpu: '16', memory: '64Gi', pods: '110', ...(index === 1 ? { 'nvidia.com/gpu': '1' } : {}) },
      allocatable: { cpu: '15', memory: '62Gi', pods: '110', ...(index === 1 ? { 'nvidia.com/gpu': '1' } : {}) },
      addresses: [
        { type: 'InternalIP', address: `192.168.10.${10 + index}` },
        { type: 'Hostname', address: `worker-${index}` },
      ],
      conditions: [
        {
          type: 'Ready',
          status: 'True',
          reason: 'KubeletReady',
          message: 'kubelet is posting ready status',
          lastTransitionTime: created(2),
        },
      ],
      nodeInfo: { kubeletVersion: 'v1.33.5', osImage: 'Ubuntu 24.04 LTS', containerRuntimeVersion: 'containerd://2.1.4' },
    },
  })),
  storageclasses: [
    {
      apiVersion: 'storage.k8s.io/v1',
      kind: 'StorageClass',
      metadata: { ...metadata('local-path', '', 24 * 150), annotations: { 'storageclass.kubernetes.io/is-default-class': 'true' } },
      provisioner: 'rancher.io/local-path',
      reclaimPolicy: 'Delete',
      volumeBindingMode: 'WaitForFirstConsumer',
      allowVolumeExpansion: true,
    },
  ],
  persistentvolumes: [
    {
      apiVersion: 'v1',
      kind: 'PersistentVolume',
      metadata: metadata('pvc-4b79f0', '', 24 * 60),
      spec: {
        capacity: { storage: '50Gi' },
        accessModes: ['ReadWriteOnce'],
        storageClassName: 'local-path',
        persistentVolumeReclaimPolicy: 'Delete',
        claimRef: { namespace: 'online-shop', name: 'postgresql-data' },
      },
      status: { phase: 'Bound' },
    },
  ],
  networkpolicies: [
    {
      apiVersion: 'networking.k8s.io/v1',
      kind: 'NetworkPolicy',
      metadata: metadata('allow-shop-web'),
      spec: {
        podSelector: { matchLabels: { app: 'shop-web' } },
        policyTypes: ['Ingress'],
        ingress: [{ from: [{ podSelector: { matchLabels: { app: 'shop-web' } } }] }],
      },
    },
  ],
  clusterrolebindings: [
    {
      apiVersion: 'rbac.authorization.k8s.io/v1',
      kind: 'ClusterRoleBinding',
      metadata: metadata('platform-admin-binding', '', 120),
      roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'ClusterRole', name: 'platform-admin' },
      subjects: [
        { apiGroup: 'rbac.authorization.k8s.io', kind: 'User', name: 'admin' },
        { kind: 'ServiceAccount', name: 'metrics-reader', namespace: 'kube-system' },
      ],
    },
  ],
  rolebindings: [
    {
      apiVersion: 'rbac.authorization.k8s.io/v1',
      kind: 'RoleBinding',
      metadata: metadata('tenant-admin-binding', 'kubecube-tenant-digital-retail', 90),
      roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'ClusterRole', name: 'tenant-admin' },
      subjects: [{ apiGroup: 'rbac.authorization.k8s.io', kind: 'User', name: 'tenant-owner' }],
    },
  ],
  events: [
    {
      apiVersion: 'v1',
      kind: 'Event',
      metadata: metadata('shop-web-scaled'),
      type: 'Normal',
      reason: 'ScalingReplicaSet',
      message: 'Scaled up replica set shop-web to 6',
      lastTimestamp: created(1),
      count: 1,
      source: { component: 'deployment-controller' },
    },
  ],
  customresourcedefinitions: [
    {
      apiVersion: 'apiextensions.k8s.io/v1',
      kind: 'CustomResourceDefinition',
      metadata: metadata('widgets.cube.kubecube.io', '', 24 * 20),
      spec: {
        group: 'cube.kubecube.io',
        scope: 'Namespaced',
        names: { plural: 'widgets', singular: 'widget', kind: 'Widget', listKind: 'WidgetList' },
        versions: [{ name: 'v1', served: true, storage: true }],
      },
    },
  ],
  deployments: [
    workload('Deployment', 'shop-web', 6),
    workload('Deployment', 'order-service', 4),
    workload('Deployment', 'payment-gateway', 3, 2),
    workload('Deployment', 'inventory-service', 3),
    workload('Deployment', 'search-api', 2),
    // The namespace-grain vendor workspace has its own objects so its member
    // picker can offer real candidates instead of only manual entry.
    workload('Deployment', 'vendor-portal', 2, 2, 'vendor-prod'),
    workload('Deployment', 'vendor-portal-api', 2, 2, 'vendor-prod'),
  ],
  statefulsets: [workload('StatefulSet', 'redis-cart', 3), workload('StatefulSet', 'postgresql-order', 2)],
  replicasets: [
    {
      apiVersion: 'apps/v1',
      kind: 'ReplicaSet',
      metadata: {
        ...metadata('shop-web-6d8f', 'online-shop', 6),
        uid: 'replicaset-shop-web-6d8f',
        annotations: { 'deployment.kubernetes.io/revision': '2' },
        ownerReferences: [{ apiVersion: 'apps/v1', kind: 'Deployment', name: 'shop-web', uid: 'deployment-shop-web' }],
      },
      spec: { replicas: 3, selector: { matchLabels: { app: 'shop-web' } } },
      status: { replicas: 3, readyReplicas: 3 },
    },
    {
      apiVersion: 'apps/v1',
      kind: 'ReplicaSet',
      metadata: {
        ...metadata('shop-web-54b7', 'online-shop', 30),
        uid: 'replicaset-shop-web-54b7',
        annotations: { 'deployment.kubernetes.io/revision': '1' },
        ownerReferences: [{ apiVersion: 'apps/v1', kind: 'Deployment', name: 'shop-web', uid: 'deployment-shop-web' }],
      },
      spec: { replicas: 0, selector: { matchLabels: { app: 'shop-web' } } },
      status: { replicas: 0, readyReplicas: 0 },
    },
  ],
  daemonsets: [workload('DaemonSet', 'node-log-collector', 8)],
  pods: Array.from({ length: 12 }, (_, index) => ({
    apiVersion: 'v1',
    kind: 'Pod',
    metadata: {
      ...metadata(`${index % 2 ? 'order-service' : 'shop-web'}-${String(index).padStart(2, '0')}-x7d9f`, 'online-shop', 4 + index),
      labels: {
        ...metadata(`${index % 2 ? 'order-service' : 'shop-web'}-${String(index).padStart(2, '0')}-x7d9f`).labels,
        app: index % 2 ? 'order-service' : 'shop-web',
      },
      ...(index % 2 === 0
        ? {
            ownerReferences: [
              {
                apiVersion: 'apps/v1',
                kind: 'ReplicaSet',
                name: index < 6 ? 'shop-web-6d8f' : 'shop-web-54b7',
                uid: index < 6 ? 'replicaset-shop-web-6d8f' : 'replicaset-shop-web-54b7',
              },
            ],
          }
        : {}),
    },
    spec: {
      nodeName: `worker-${(index % 3) + 1}`,
      ...(index < 2 ? { volumes: [{ name: 'data', persistentVolumeClaim: { claimName: 'postgresql-data' } }] } : {}),
      containers:
        index === 0
          ? [
              ...containers,
              {
                name: 'sidecar',
                image: 'registry.example.com/shop/audit-sidecar:v1.2.0',
                resources: { requests: { cpu: '50m', memory: '64Mi' }, limits: { cpu: '200m', memory: '128Mi' } },
              },
            ]
          : containers,
    },
    status: {
      phase: index === 7 ? 'Pending' : 'Running',
      podIP: `10.244.${(index % 3) + 1}.${20 + index}`,
      hostIP: `192.168.10.${10 + (index % 3)}`,
      startTime: created(4 + index),
      containerStatuses: [{ ready: index !== 7, restartCount: index === 7 ? 2 : index % 2 }],
    },
  })),
  services: [
    {
      apiVersion: 'v1',
      kind: 'Service',
      metadata: metadata('shop-web'),
      spec: {
        type: 'ClusterIP',
        clusterIP: '10.96.18.24',
        ports: [{ port: 80, targetPort: 8080, protocol: 'TCP' }],
        selector: { app: 'shop-web' },
      },
    },
    {
      apiVersion: 'v1',
      kind: 'Service',
      metadata: metadata('payment-gateway'),
      spec: { type: 'NodePort', clusterIP: '10.96.20.16', ports: [{ port: 443, nodePort: 31443, protocol: 'TCP' }] },
    },
    {
      apiVersion: 'v1',
      kind: 'Service',
      metadata: metadata('vendor-portal', 'vendor-prod', 10),
      spec: {
        type: 'ClusterIP',
        clusterIP: '10.96.24.12',
        ports: [{ port: 80, targetPort: 8080, protocol: 'TCP' }],
        selector: { app: 'vendor-portal' },
      },
    },
  ],
  endpoints: [
    {
      apiVersion: 'v1',
      kind: 'Endpoints',
      metadata: metadata('shop-web'),
      subsets: [
        {
          addresses: [
            { ip: '10.244.2.11', targetRef: { kind: 'Pod', name: 'shop-web-00-x7d9f' } },
            { ip: '10.244.2.12', targetRef: { kind: 'Pod', name: 'shop-web-02-x7d9f' } },
          ],
          ports: [{ port: 8080, protocol: 'TCP' }],
        },
      ],
    },
  ],
  ingresses: [
    {
      apiVersion: 'networking.k8s.io/v1',
      kind: 'Ingress',
      metadata: metadata('shop-ingress'),
      spec: { ingressClassName: 'nginx', rules: [{ host: 'shop.example.com', http: { paths: [{ path: '/', pathType: 'Prefix' }] } }] },
      status: { loadBalancer: { ingress: [{ ip: '10.20.0.18' }] } },
    },
  ],
  configmaps: [
    {
      apiVersion: 'v1',
      kind: 'ConfigMap',
      metadata: metadata('shop-web-config'),
      data: { 'application.yaml': 'server:\n  port: 8080\nfeature:\n  recommendations: true', LOG_LEVEL: 'info' },
    },
    {
      apiVersion: 'v1',
      kind: 'ConfigMap',
      metadata: metadata('vendor-portal-config', 'vendor-prod', 10),
      data: { 'portal.yaml': 'title: 供应商门户\nlocale: zh-CN', ROUTE_PREFIX: '/vendor' },
    },
  ],
  agentenvironments: [
    {
      apiVersion: 'app.kubecube.io/v1',
      kind: 'AgentEnvironment',
      metadata: {
        ...metadata(shopWebEnvironmentId, agentNamespace, 5),
        uid: shopWebAnchorUID,
        labels: { 'kubecube.io/resource-group': agentGroupUID },
      },
      spec: {
        environmentId: shopWebEnvironmentId,
        environmentName: shopWebEnvironmentName,
        templateName: 'builtin-agent-runtime',
        middlewareTemplates: [],
      },
    },
    {
      apiVersion: 'app.kubecube.io/v1',
      kind: 'AgentEnvironment',
      metadata: {
        ...metadata('env-shop-web-canary', agentNamespace, 2),
        uid: 'anchor-shop-web-canary',
        labels: {},
      },
      spec: {
        environmentId: 'env-shop-web-canary',
        environmentName: '在线商城金丝雀环境',
        templateName: 'builtin-agent-runtime',
        middlewareTemplates: [],
      },
    },
    {
      apiVersion: 'app.kubecube.io/v1',
      kind: 'AgentEnvironment',
      metadata: {
        ...metadata('env-order-preview', agentNamespace, 1),
        uid: 'anchor-order-preview',
        labels: {},
      },
      spec: {
        environmentId: 'env-order-preview',
        environmentName: '订单服务预览环境',
        templateName: 'builtin-agent-runtime',
        middlewareTemplates: [],
      },
    },
  ],
  secrets: [
    {
      apiVersion: 'v1',
      kind: 'Secret',
      metadata: metadata('shop-registry'),
      type: 'kubernetes.io/dockerconfigjson',
      data: { '.dockerconfigjson': 'ZXlKaGJY...' },
    },
  ],
  persistentvolumeclaims: [
    {
      apiVersion: 'v1',
      kind: 'PersistentVolumeClaim',
      metadata: metadata('postgresql-data'),
      spec: {
        accessModes: ['ReadWriteOnce'],
        storageClassName: 'local-path',
        resources: { requests: { storage: '50Gi' } },
        volumeName: 'pvc-4b79f0',
      },
      status: { phase: 'Bound', capacity: { storage: '50Gi' } },
    },
  ],
  jobs: [
    {
      apiVersion: 'batch/v1',
      kind: 'Job',
      metadata: {
        ...metadata('order-report-nightly', 'online-shop', 12),
        ownerReferences: [{ apiVersion: 'batch/v1', kind: 'CronJob', name: 'order-report', uid: 'cronjob-order-report' }],
      },
      spec: { completions: 1, template: { spec: { containers } } },
      status: { succeeded: 1, startTime: created(12), completionTime: created(11) },
    },
  ],
  cronjobs: [
    {
      apiVersion: 'batch/v1',
      kind: 'CronJob',
      metadata: { ...metadata('order-report'), uid: 'cronjob-order-report' },
      spec: { schedule: '0 2 * * *', suspend: false, jobTemplate: { spec: { template: { spec: { containers } } } } },
      status: { lastScheduleTime: created(6), active: [] },
    },
  ],
  prometheusrules: [
    {
      apiVersion: 'monitoring.coreos.com/v1',
      kind: 'PrometheusRule',
      metadata: metadata('shop-service-alerts', 'online-business'),
      spec: {
        groups: [
          {
            name: 'availability',
            rules: [
              {
                alert: 'HighErrorRate',
                expr: 'rate(http_requests_total{code=~"5.."}[5m]) > 0.1',
                for: '5m',
                labels: { severity: 'critical' },
              },
            ],
          },
        ],
      },
    },
  ],
  alertmanagerconfigs: [
    {
      apiVersion: 'monitoring.coreos.com/v1alpha1',
      kind: 'AlertmanagerConfig',
      metadata: metadata('shop-notifications', 'online-business'),
      spec: { route: { receiver: 'feishu-oncall' }, receivers: [{ name: 'feishu-oncall' }] },
    },
  ],
  logconfigs: [
    {
      apiVersion: 'logging.kubecube.io/v1',
      kind: 'LogConfig',
      metadata: metadata('shop-stdout'),
      spec: { type: 'dockerStdout', path: '/var/log/containers', matchLabels: { app: 'shop-web' } },
      status: { status: 'loaded' },
    },
  ],
}

export const namespaces: KubeResource[] = [
  {
    apiVersion: 'v1',
    kind: 'Namespace',
    cluster: 'production-shanghai',
    metadata: namespaceMetadata('online-shop', 'digital-retail', 'online-business', 24 * 90),
    status: { phase: 'Active' },
  },
  {
    apiVersion: 'v1',
    kind: 'Namespace',
    cluster: 'production-shanghai',
    metadata: namespaceMetadata('member-center', 'digital-retail', 'customer-growth', 24 * 65),
    status: { phase: 'Active' },
  },
  {
    apiVersion: 'v1',
    kind: 'Namespace',
    cluster: 'staging-hangzhou',
    metadata: namespaceMetadata('data-platform', 'data-ai', 'data-ai', 24 * 40),
    status: { phase: 'Active' },
  },
  {
    apiVersion: 'v1',
    kind: 'Namespace',
    cluster: 'staging-hangzhou',
    metadata: namespaceMetadata('shop-staging', 'digital-retail', 'online-business', 24 * 32),
    status: { phase: 'Active' },
  },
  {
    apiVersion: 'v1',
    kind: 'Namespace',
    cluster: 'production-shanghai',
    unmanaged: true,
    metadata: { ...metadata('legacy-import', '', 24 * 10), labels: {} },
    status: { phase: 'Active' },
  },
]

export const tenants: KubeResource[] = [
  {
    apiVersion: 'tenant.kubecube.io/v1',
    kind: 'Tenant',
    metadata: metadata('digital-retail', '', 24 * 180),
    spec: { displayName: '数字零售事业部', description: '线上商城与会员业务' },
  },
  {
    apiVersion: 'tenant.kubecube.io/v1',
    kind: 'Tenant',
    metadata: metadata('data-ai', '', 24 * 120),
    spec: { displayName: '数据与智能中心', description: '数据平台与算法服务' },
  },
]

export const projects: KubeResource[] = [
  {
    apiVersion: 'tenant.kubecube.io/v1',
    kind: 'Project',
    metadata: metadata('online-business', '', 24 * 160),
    spec: { displayName: '线上业务', namespace: 'online-business', description: '商城交易核心业务' },
  },
  {
    apiVersion: 'tenant.kubecube.io/v1',
    kind: 'Project',
    metadata: metadata('customer-growth', '', 24 * 90),
    spec: { displayName: '用户增长', namespace: 'customer-growth', description: '会员、营销与增长' },
  },
]

export const users: KubeResource[] = [
  {
    name: 'admin',
    metadata: metadata('admin', '', 24 * 200),
    spec: {
      displayName: '平台管理员',
      email: 'admin@kubecube.io',
      state: 'active',
      loginType: 'normal',
      // The backend writes the login facts to status (see KubeCube/pkg/apis/user/v1);
      // the fixtures keep the same shape so a page reading spec alone shows nothing.
      status: { lastLoginTime: created(2), lastLoginIP: '10.0.0.12' },
      scopeBindings: [{ scopeType: 'platform', scopeName: 'platform', role: 'platform-admin' }],
    },
  },
  {
    name: 'zhang.wei',
    metadata: metadata('zhang.wei', '', 24 * 100),
    spec: {
      displayName: '张 伟',
      email: 'zhang.wei@example.com',
      state: 'active',
      loginType: 'normal',
      status: { lastLoginTime: created(8), lastLoginIP: '10.0.0.34' },
      scopeBindings: [
        { scopeType: 'tenant', scopeName: 'digital-retail', role: 'tenant-admin' },
        { scopeType: 'project', scopeName: 'online-business', role: 'project-admin' },
      ],
    },
  },
  {
    name: 'li.na',
    metadata: metadata('li.na', '', 24 * 80),
    spec: {
      displayName: '李 娜',
      email: 'li.na@example.com',
      state: 'active',
      loginType: 'normal',
      status: { lastLoginTime: created(30), lastLoginIP: '10.0.0.56' },
      scopeBindings: [{ scopeType: 'project', scopeName: 'online-business', role: 'project-viewer' }],
    },
  },
]

const role = (
  name: string,
  scope: string,
  displayName: string,
  description: string,
  builtIn: boolean,
  items: Record<string, string>,
): KubeResource => ({
  apiVersion: 'rbac.authorization.k8s.io/v1',
  kind: 'ClusterRole',
  ...(builtIn ? { aggregationRule: {} } : {}),
  metadata: { ...metadata(name, '', 24 * 220), labels: { 'kubecube.io/rbac': 'true', 'kubecube.io/role': scope } },
  spec: { displayName, description, builtIn, items },
})

export const roles: KubeResource[] = [
  role('platform-admin', 'platform', '平台管理员', '管理整个平台', true, {
    'dashboard.read': 'all',
    'users.manage': 'all',
    'tenants.manage': 'all',
    'projects.manage': 'all',
  }),
  role('tenant-admin', 'tenant', '租户管理员', '管理租户及项目', true, {
    'dashboard.read': 'all',
    'tenants.manage': 'all',
    'projects.manage': 'all',
    'deployments.manage': 'all',
    'services.manage': 'all',
    'configmaps.manage': 'all',
  }),
  role('project-admin', 'project', '项目管理员', '管理项目内资源', true, {
    'dashboard.read': 'all',
    'projects.manage': 'all',
    'deployments.manage': 'all',
    'services.manage': 'all',
    'configmaps.manage': 'all',
  }),
  role('project-viewer', 'project', '项目只读成员', '查看项目内工作负载与配置', false, {
    'dashboard.read': 'read',
    'deployments.manage': 'read',
    'services.manage': 'read',
    'configmaps.manage': 'read',
  }),
]

export const roleCatalogue = {
  items: {
    'dashboard.read': { resources: 'dashboards', levels: ['platform', 'tenant', 'project'] },
    'users.manage': { resources: 'users', levels: ['platform'] },
    'tenants.manage': { resources: 'tenants', levels: ['platform', 'tenant'] },
    'projects.manage': { resources: 'projects', levels: ['platform', 'tenant', 'project'] },
    'deployments.manage': { resources: 'deployments;deployments/scale', levels: ['tenant', 'project'] },
    'services.manage': { resources: 'services', levels: ['tenant', 'project'] },
    'configmaps.manage': { resources: 'configmaps', levels: ['tenant', 'project'] },
  },
}

export const quotas: KubeResource[] = [
  {
    apiVersion: 'quota.kubecube.io/v1',
    kind: 'CubeResourceQuota',
    metadata: {
      ...metadata('production-shanghai.digital-retail', '', 24 * 100),
      labels: { 'kubecube.io/cluster': 'production-shanghai', 'kubecube.io/tenant': 'digital-retail' },
      annotations: { 'kubecube.io/sync': 'true' },
    },
    spec: {
      hard: {
        'requests.cpu': '32',
        'limits.cpu': '64',
        'requests.memory': '64Gi',
        'limits.memory': '128Gi',
        'requests.nvidia.com/gpu': '2',
        'limits.nvidia.com/gpu': '4',
      },
      target: { name: 'digital-retail', kind: 'Tenant' },
    },
    status: {
      hard: {
        'requests.cpu': '32',
        'limits.cpu': '64',
        'requests.memory': '64Gi',
        'limits.memory': '128Gi',
        'requests.nvidia.com/gpu': '2',
        'limits.nvidia.com/gpu': '4',
      },
      used: {
        'requests.cpu': '8',
        'limits.cpu': '16',
        'requests.memory': '16Gi',
        'limits.memory': '32Gi',
        'requests.nvidia.com/gpu': '0',
        'limits.nvidia.com/gpu': '0',
      },
    },
  },
]

export const apiKeys: KubeResource[] = [
  {
    apiVersion: 'user.kubecube.io/v1',
    kind: 'Key',
    name: '自动化发布密钥',
    metadata: metadata('ak_prod_9f27c1a684f24bd2', '', 24 * 30),
    spec: { secretKey: 'sk_mock_64ac071c3ab948f28e0b7f56e9294a11', user: 'admin' },
    lastUsedAt: created(1),
  },
]

export const auditItems = Array.from({ length: 18 }, (_, index) => ({
  id: `audit-${index + 1}`,
  user: index % 3 === 0 ? 'admin' : 'zhang.wei',
  action: ['更新', '创建', '删除', '查询'][index % 4],
  resourceType: ['Deployment', 'ConfigMap', 'Namespace', 'User'][index % 4],
  resourceName: ['shop-web', 'shop-web-config', 'online-shop', 'li.na'][index % 4],
  cluster: index % 2 ? 'production-shanghai' : 'pivot-cluster',
  namespace: 'online-shop',
  sourceIp: `10.20.1.${30 + index}`,
  status: index === 6 ? 'failed' : 'success',
  timestamp: created(index + 1),
}))

// ---- MCP application centre (mock fixtures) -------------------------------
// One group, two sessions, one absorbed authorization, one pending change
// request and one pending permission request: the minimum the console pages and
// the API contract tests need.

export const resourceGroups: ResourceGroup[] = [
  {
    apiVersion: 'app.kubecube.io/v1',
    kind: 'ResourceGroup',
    metadata: {
      name: 'shop-web',
      namespace: agentNamespace,
      uid: agentGroupUID,
      creationTimestamp: created(30),
      labels: { 'kubecube.io/tenant': 'digital-retail', 'kubecube.io/project': 'online-business' },
      resourceVersion: '501',
    },
    spec: {
      displayName: '在线商城',
      description: 'shop-web 前端与配置，供 AI 会话只读排查与沙箱验证。',
      cluster: agentCluster,
      scope: { deniedKinds: ['v1/Secret'] },
      templatePolicy: {
        allowedEnvironmentTemplates: ['builtin-agent-runtime'],
        deniedMiddlewareTemplates: ['redis'],
      },
      helmBindings: [
        {
          cluster: agentCluster,
          namespace: agentNamespace,
          name: 'shop-web-release',
          uid: 'helm-release-shop-web-uid',
          chartVersion: '1.2.0',
          revision: 3,
          resources: [
            {
              apiVersion: 'apps/v1',
              kind: 'Deployment',
              name: 'shop-web',
              namespace: agentNamespace,
              uid: 'deployment-shop-web',
            },
          ],
        },
      ],
      agent: { defaultMode: 'readonly', maxSessionTTL: '2h' },
    },
    status: {
      phase: 'Ready',
      groupUID: agentGroupUID,
      environment: 'prod',
      members: { declared: 1, derived: 8, unlabelledWarnings: 0 },
      conditions: [
        {
          type: 'Ready',
          status: 'True',
          reason: 'MembersDeclared',
          message: "1 declared member(s) and their owner chains are the group's reach",
          lastTransitionTime: created(30),
        },
      ],
      observedGeneration: 1,
    },
    members: [{ apiVersion: 'app.kubecube.io/v1', kind: 'AgentEnvironment', name: shopWebEnvironmentId }],
  },
  // A namespace-grain workspace: the platform owns one namespace (vendor-prod)
  // of a cluster it does not manage (vendor-suzhou). The group keeps the logical
  // member namespace in metadata.namespace, exactly as the human API presents
  // it, and its only session mode is readonly.
  {
    apiVersion: 'app.kubecube.io/v1',
    kind: 'ResourceGroup',
    metadata: {
      name: 'vendor-portal',
      namespace: 'vendor-prod',
      uid: 'rg-vendor-portal-4c8e1d27',
      creationTimestamp: created(12),
      resourceVersion: '12',
    },
    spec: {
      displayName: '供应商门户',
      description: '供应商门户前端与配置；受限工作空间只提供只读会话，读取范围由资源组与组默认授权决定。',
      cluster: 'vendor-suzhou',
      scope: { deniedKinds: ['v1/Secret'] },
      agent: { defaultMode: 'readonly', maxSessionTTL: '2h' },
    },
    status: {
      // A namespace-grain workspace cannot host environment anchors, but it can
      // declare ordinary Kubernetes or custom resources; this group holds its
      // Deployment and is ready.
      phase: 'Ready',
      groupUID: vendorGroupUID,
      environment: 'prod',
      members: { declared: 1, derived: 0, unlabelledWarnings: 0 },
      conditions: [
        {
          type: 'Ready',
          status: 'True',
          reason: 'MembersDeclared',
          message: "1 declared member(s) and their owner chains are the group's reach",
          lastTransitionTime: created(12),
        },
      ],
      observedGeneration: 1,
    },
    members: [{ apiVersion: 'apps/v1', kind: 'Deployment', name: 'vendor-portal' }],
  },
]

/**
 * The derived members of one group, keyed by group name: the objects the
 * owner chain reached, and the owner each was reached through. The member
 * list endpoint answers "why is this object in here" with this table; a count
 * never could.
 */
export const agentDerivedMembers: Record<
  string,
  Array<{ apiVersion: string; kind: string; name: string; derivedFrom: string; environmentName?: string }>
> = {
  'shop-web': [
    { apiVersion: 'apps/v1', kind: 'Deployment', name: 'shop-web', derivedFrom: 'AgentEnvironment/env-shop-web-prod' },
    { apiVersion: 'v1', kind: 'ConfigMap', name: 'shop-config', derivedFrom: 'AgentEnvironment/env-shop-web-prod' },
    { apiVersion: 'apps/v1', kind: 'ReplicaSet', name: 'shop-web-7f9d4b86c5', derivedFrom: 'Deployment/shop-web' },
    { apiVersion: 'v1', kind: 'Pod', name: 'shop-web-7f9d4b86c5-lhzz6', derivedFrom: 'ReplicaSet/shop-web-7f9d4b86c5' },
    { apiVersion: 'v1', kind: 'Pod', name: 'shop-web-7f9d4b86c5-s2b75', derivedFrom: 'ReplicaSet/shop-web-7f9d4b86c5' },
    { apiVersion: 'v1', kind: 'Pod', name: 'shop-web-6d8f-lhzz6', derivedFrom: 'ReplicaSet/shop-web-7f9d4b86c5' },
    { apiVersion: 'v1', kind: 'Pod', name: 'shop-web-6d8f-s2b75', derivedFrom: 'ReplicaSet/shop-web-7f9d4b86c5' },
    { apiVersion: 'apps/v1', kind: 'DaemonSet', name: 'node-log-collector', derivedFrom: 'AgentEnvironment/env-shop-web-prod' },
  ],
}

export const agentSessions: AgentSession[] = [
  {
    apiVersion: 'app.kubecube.io/v1',
    kind: 'AgentSession',
    metadata: { name: 'sess-audit-readonly', namespace: agentNamespace, uid: 'sess-audit-readonly-uid', creationTimestamp: created(6) },
    spec: {
      owner: { user: 'admin', client: 'Claude Desktop' },
      groupRef: agentGroupRef,
      mode: 'readonly',
      tools: ['list_group_resources', 'list_permissions', 'describe_group', 'get_resource', 'get_events', 'get_logs'],
      modificationApproval: {
        defaultAction: 'Manual',
        decisionTimeout: '10m',
        allowedTools: ['request_scale_workload', 'request_set_container_image', 'request_restart_workload', 'request_delete_workload'],
        defaultApprovedMembers: [
          {
            cluster: agentCluster,
            namespace: agentNamespace,
            kind: 'Deployment',
            name: 'shop-web',
            uid: 'deployment-shop-web',
            tools: ['request_scale_workload', 'request_set_container_image'],
          },
        ],
      },
    },
    status: {
      phase: 'Ready',
      expiresAt: new Date(Date.now() + 90 * 60_000).toISOString(),
      tokenJTI: '9a3f5c1d7b2e',
      lastUsedAt: created(0.2),
      actions: 42,
    },
  },
  {
    apiVersion: 'app.kubecube.io/v1',
    kind: 'AgentSession',
    metadata: { name: 'sess-sandbox-deploy', namespace: agentNamespace, uid: 'sess-sandbox-deploy-uid', creationTimestamp: created(3) },
    spec: {
      owner: { user: 'ai-assistant', client: 'Claude Code' },
      groupRef: agentGroupRef,
      mode: 'sandbox',
      tools: [
        'list_group_resources',
        'list_permissions',
        'describe_group',
        'get_resource',
        'get_logs',
        'validate_change',
        'sandbox_apply',
        'propose_change',
      ],
      sandbox: { ttl: '1h' },
    },
    status: {
      phase: 'Ready',
      expiresAt: new Date(Date.now() + 55 * 60_000).toISOString(),
      sandboxNamespace: 'kubecube-agent-shop-web',
      sandboxNamespaceUID: 'sandbox-7a12c4e9',
      tokenJTI: '4b7e09ac13df',
      lastUsedAt: created(0.1),
      actions: 17,
    },
  },
]

export const agentPermissions: AgentPermission[] = [
  {
    apiVersion: 'app.kubecube.io/v1',
    kind: 'AgentPermission',
    metadata: {
      name: 'baseline-shop-web',
      namespace: agentNamespace,
      uid: 'baseline-shop-web-uid',
      creationTimestamp: created(31),
      labels: { 'kubecube.io/agent-baseline': 'true' },
    },
    spec: {
      cluster: agentCluster,
      groupRef: agentGroupRef,
      effect: 'Allow',
      source: 'Baseline',
    },
    status: { phase: 'Active', resolved: { objects: 5, namespaces: 1, truncated: false } },
  },
  {
    apiVersion: 'app.kubecube.io/v1',
    kind: 'AgentPermission',
    metadata: { name: 'perm-shop-wide', namespace: agentNamespace, uid: 'perm-shop-wide-uid', creationTimestamp: created(20) },
    spec: {
      cluster: agentCluster,
      sessionRef: { namespace: agentNamespace, name: 'sess-sandbox-deploy', uid: 'sess-sandbox-deploy-uid' },
      namespaces: [agentNamespace, 'shop-staging'],
      target: { kinds: ['apps/v1/Deployment', 'v1/ConfigMap'], matchLabels: { app: 'shop-web' } },
      tools: ['get_resource', 'get_events', 'get_logs'],
      effect: 'Allow',
      ttl: '72h',
      source: 'Manual',
    },
    status: { phase: 'Active', absorbedCount: 1, resolved: { objects: 12, namespaces: 2, truncated: false } },
  },
  {
    apiVersion: 'app.kubecube.io/v1',
    kind: 'AgentPermission',
    metadata: { name: 'perm-shop-label', namespace: agentNamespace, uid: 'perm-shop-label-uid', creationTimestamp: created(26) },
    spec: {
      cluster: agentCluster,
      sessionRef: { namespace: agentNamespace, name: 'sess-sandbox-deploy', uid: 'sess-sandbox-deploy-uid' },
      namespaces: [agentNamespace],
      target: { kinds: ['apps/v1/Deployment'], matchLabels: { app: 'shop-web' } },
      tools: ['get_resource'],
      effect: 'Allow',
      source: 'Manual',
    },
    status: { phase: 'Active', absorbedBy: 'perm-shop-wide', resolved: { objects: 4, namespaces: 1, truncated: false } },
  },
  {
    // An authorization produced by an approved request, before a lifecycle pass
    // has written its phase. It carries no `status.phase` on purpose: that is what
    // the platform produces today, and the table has to render it as "not
    // recorded" rather than inventing a Pending the resource never holds.
    apiVersion: 'app.kubecube.io/v1',
    kind: 'AgentPermission',
    metadata: { name: 'perm-shop-request', namespace: agentNamespace, uid: 'perm-shop-request-uid', creationTimestamp: created(30) },
    spec: {
      cluster: agentCluster,
      sessionRef: { namespace: agentNamespace, name: 'sess-sandbox-deploy', uid: 'sess-sandbox-deploy-uid' },
      namespaces: ['shop-staging'],
      target: { kinds: ['apps/v1/Deployment'] },
      tools: ['get_resource', 'get_logs'],
      effect: 'Allow',
      ttl: '1h',
      source: 'Request',
    },
  },
]

/** What `GET .../resolved` answers, keyed by authorization name. */
export const agentPermissionResolved: Record<string, AgentPermissionResolved> = {
  'baseline-shop-web': {
    objects: 5,
    members: 5,
    namespaces: 1,
    truncated: false,
    tools: ['get_resource', 'get_events', 'get_logs', 'render_member', 'validate_change', 'list_chart_versions'],
    source: 'Baseline',
  },
  'perm-shop-wide': {
    objects: 12,
    namespaces: 2,
    truncated: false,
    sample: ['online-shop/shop-web', 'online-shop/shop-config', 'shop-staging/shop-web'],
    tools: ['get_resource', 'get_events', 'get_logs'],
    kinds: ['apps/v1/Deployment', 'v1/ConfigMap'],
    matchLabels: { app: 'shop-web' },
    ttl: '72h0m0s',
    source: 'Manual',
    byKind: { Deployment: 9, ConfigMap: 3 },
  },
  'perm-shop-label': {
    objects: 4,
    namespaces: 1,
    truncated: false,
    sample: ['online-shop/shop-web'],
    tools: ['get_resource'],
    kinds: ['apps/v1/Deployment'],
    matchLabels: { app: 'shop-web' },
    source: 'Manual',
    byKind: { Deployment: 4 },
    absorbedBy: 'perm-shop-wide',
  },
  'perm-shop-request': {
    objects: 2,
    namespaces: 1,
    truncated: false,
    sample: ['online-shop/Deployment/shop-web', 'online-shop/Deployment/shop-config'],
    tools: ['get_resource', 'get_logs'],
    kinds: ['apps/v1/Deployment'],
    ttl: '1h0m0s',
    source: 'Request',
    request: 'pr-3d91c4a0b7f18e22',
    byKind: { Deployment: 2 },
  },
}

export const agentPermissionRequestResolved: Record<string, AgentPermissionResolved> = {
  'pr-3d91c4a0b7f18e22': {
    objects: 6,
    namespaces: 1,
    truncated: false,
    sample: ['shop-staging/Deployment/shop-web', 'shop-staging/ConfigMap/shop-config'],
    tools: ['get_resource'],
    kinds: ['apps/v1/Deployment'],
    matchLabels: { app: 'shop-web' },
    source: 'Request',
    request: 'pr-3d91c4a0b7f18e22',
    byKind: { Deployment: 6 },
  },
}

export const agentPermissionRequests: AgentPermissionRequest[] = [
  {
    apiVersion: 'app.kubecube.io/v1',
    kind: 'PermissionRequest',
    metadata: { name: 'pr-3d91c4a0b7f18e22', namespace: agentNamespace, uid: 'pr-3d91c4a0-uid', creationTimestamp: created(2) },
    spec: {
      sessionRef: { namespace: agentNamespace, name: 'sess-sandbox-deploy', uid: 'sess-sandbox-deploy-uid' },
      namespaces: ['shop-staging'],
      target: { kinds: ['apps/v1/Deployment', 'v1/ConfigMap'], matchLabels: { app: 'shop-web' } },
      tools: ['get_resource', 'get_logs'],
      reason: '需要读取预发环境 shop-web 的发布状态，以核对回滚影响面。',
      ttl: '1h',
    },
    status: { phase: 'Pending', requester: 'ai-assistant', approvals: [], requiredApprovers: 1 },
    resolved: {
      objects: 6,
      namespaces: 1,
      truncated: false,
      sample: ['shop-staging/shop-web', 'shop-staging/shop-config'],
    },
  },
]

export const agentChangeRequests: AgentChangeRequest[] = [
  {
    apiVersion: 'app.kubecube.io/v1',
    kind: 'ChangeRequest',
    metadata: { name: 'cr-7a12c4e9d0b3', namespace: agentNamespace, uid: 'cr-7a12c4e9-uid', creationTimestamp: created(1) },
    spec: {
      groupRef: agentGroupRef,
      sessionRef: { namespace: agentNamespace, name: 'sess-sandbox-deploy', uid: 'sess-sandbox-deploy-uid' },
      summary: '将 shop-web 镜像从 v2.8.1 升级到 v2.8.2，并调整就绪探针。',
      changeSet: {
        namespace: 'kubecube-agent-shop-web',
        configMapRef: 'change-cr-7a12c4e9d0b3',
        digest: 'sha256:8f3ac1d9e07b4a62',
        sandboxUID: 'sandbox-7a12c4e9',
      },
      evidence: {
        digest: 'sha256:8f3ac1d9e07b4a62',
        sandboxUID: 'sandbox-7a12c4e9',
        dryRun: 'passed',
        policy: 'passed',
        quota: {
          delta: { 'requests.cpu': '500m', 'requests.memory': '512Mi' },
          remaining: { 'requests.cpu': '4.5', 'requests.memory': '8Gi' },
        },
        smokeTest: 'passed',
      },
    },
    status: { phase: 'Pending', requester: 'ai-assistant', approvals: [], requiredApprovers: 2 },
  },
]

// ---- Modification requests, their read-only snapshots and administrator guardrails ----
//
// A modification request is a content-bound human decision: the session owner
// consents first, then a target-scope authority approves. The final approval
// performs the one member write. The mock adapter derives every row's actions,
// quorum and execution flag the way the backend does, so the console never
// computes authority from roles or counters.
//
// The default mock account is `admin` with platform/tenant/project identities.
// The mock stands in as the authority for the demo tenant `digital-retail` and
// its project `online-business`; the `data-ai` row stays read-only. `admin` is
// also the owner of the digital-retail requests, so the owner consent step and
// the authority approval step are both reachable from the default mock role.
// The embedded policy seeded on `sess-audit-readonly` belongs to `admin`, and
// one request is already in `Executing` from that standing approval: it skips
// consent and approvals and carries `status.defaultApproval` instead. The
// session object is the policy reference recorded on that request.
const modificationNamespace = agentNamespace
const modificationCluster = agentCluster
const modificationPolicyNamespace = 'kubecube-system'
const modificationPolicyRefs = {
  tenantDigitalRetail: 'map-tenant-b1cb3f6c2883',
  tenantDataAi: 'map-tenant-faf7df0c5820',
  projectOnlineBusiness: 'map-project-7f302126fa2a',
  projectCustomerGrowth: 'map-project-55d692220b5b',
  platform: 'map-platform-d032718b4345',
} as const
const auditReadonlySessionRef: AgentObjectRef = {
  namespace: agentNamespace,
  name: 'sess-audit-readonly',
  uid: 'sess-audit-readonly-uid',
}

const modificationPolicyRef = (name: string): AgentObjectRef => ({
  namespace: modificationPolicyNamespace,
  name,
  uid: `policy-${name}-uid`,
})

const modificationSnapshotRef = (name: string, namespace = modificationNamespace): AgentObjectRef => ({
  namespace,
  name: `${name}-tech`,
  uid: `${name}-tech-uid`,
})

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
const minutesFromNow = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString()

/**
 * Administrator guardrail policies: tenant, project and platform only.
 *
 * The names use the backend's deterministic `map-<scope>-<hex>` shape (the mock
 * computes the same names for the seeded scope keys). The set covers every
 * admin scope and the three levers a guardrail owns: immediate rejection, a
 * shorter decision window and a narrowed tool allowlist. Session default
 * approvals are embedded on their AgentSession and are not stored here.
 * Timeouts stay at or below the platform's 15-minute default, because a
 * guardrail may only tighten it.
 */
export const agentModificationPolicies: AgentModificationPolicy[] = [
  {
    apiVersion: 'app.kubecube.io/v1',
    kind: 'ModificationApprovalPolicy',
    metadata: {
      name: modificationPolicyRefs.tenantDigitalRetail,
      namespace: modificationPolicyNamespace,
      uid: `policy-${modificationPolicyRefs.tenantDigitalRetail}-uid`,
      creationTimestamp: created(110),
      resourceVersion: '1',
    },
    spec: {
      scope: 'tenant',
      tenant: 'digital-retail',
      defaultAction: 'Manual',
      decisionTimeout: '12m',
      // Restart is allowed, delete is not: the table shows the restriction as
      // tags, and a delete request would be refused at submission.
      allowedTools: ['request_scale_workload', 'request_set_container_image', 'request_restart_workload'],
    },
  },
  {
    apiVersion: 'app.kubecube.io/v1',
    kind: 'ModificationApprovalPolicy',
    metadata: {
      name: modificationPolicyRefs.tenantDataAi,
      namespace: modificationPolicyNamespace,
      uid: `policy-${modificationPolicyRefs.tenantDataAi}-uid`,
      creationTimestamp: created(80),
      resourceVersion: '1',
    },
    spec: {
      scope: 'tenant',
      tenant: 'data-ai',
      defaultAction: 'Manual',
      decisionTimeout: '10m',
      allowedTools: ['request_scale_workload'],
    },
  },
  {
    apiVersion: 'app.kubecube.io/v1',
    kind: 'ModificationApprovalPolicy',
    metadata: {
      name: modificationPolicyRefs.projectOnlineBusiness,
      namespace: modificationPolicyNamespace,
      uid: `policy-${modificationPolicyRefs.projectOnlineBusiness}-uid`,
      creationTimestamp: created(100),
      resourceVersion: '1',
    },
    spec: {
      scope: 'project',
      project: 'online-business',
      defaultAction: 'Manual',
      decisionTimeout: '10m',
    },
  },
  {
    apiVersion: 'app.kubecube.io/v1',
    kind: 'ModificationApprovalPolicy',
    metadata: {
      name: modificationPolicyRefs.projectCustomerGrowth,
      namespace: modificationPolicyNamespace,
      uid: `policy-${modificationPolicyRefs.projectCustomerGrowth}-uid`,
      creationTimestamp: created(70),
      resourceVersion: '1',
    },
    spec: {
      scope: 'project',
      project: 'customer-growth',
      defaultAction: 'Reject',
      decisionTimeout: '5m',
    },
  },
  {
    apiVersion: 'app.kubecube.io/v1',
    kind: 'ModificationApprovalPolicy',
    metadata: {
      name: modificationPolicyRefs.platform,
      namespace: modificationPolicyNamespace,
      uid: `policy-${modificationPolicyRefs.platform}-uid`,
      creationTimestamp: created(130),
      resourceVersion: '1',
    },
    spec: {
      scope: 'platform',
      defaultAction: 'Manual',
    },
  },
]

// The policy set that resolved for each target scope, recorded by the backend
// on a request. A matching session's embedded policy is recorded first using
// the AgentSession reference, then the administrator guardrails sorted by
// name; requests on other sessions keep the guardrails alone, while the
// `data-ai` request (owned by zhang.wei) keeps only the platform and data-ai
// tenant policies.
const onlineBusinessPolicies = [
  modificationPolicyRef(modificationPolicyRefs.platform),
  modificationPolicyRef(modificationPolicyRefs.projectOnlineBusiness),
  modificationPolicyRef(modificationPolicyRefs.tenantDigitalRetail),
]
const customerGrowthPolicies = [
  modificationPolicyRef(modificationPolicyRefs.platform),
  modificationPolicyRef(modificationPolicyRefs.projectCustomerGrowth),
  modificationPolicyRef(modificationPolicyRefs.tenantDigitalRetail),
]
const dataAiPolicies = [modificationPolicyRef(modificationPolicyRefs.platform), modificationPolicyRef(modificationPolicyRefs.tenantDataAi)]
const sessionAuditPolicies = [
  auditReadonlySessionRef,
  modificationPolicyRef(modificationPolicyRefs.platform),
  modificationPolicyRef(modificationPolicyRefs.projectOnlineBusiness),
  modificationPolicyRef(modificationPolicyRefs.tenantDigitalRetail),
]

const shopSessionRef = { namespace: agentNamespace, name: 'sess-sandbox-deploy', uid: 'sess-sandbox-deploy-uid' }

const deploymentTarget = (
  cluster: string,
  namespace: string,
  name: string,
  uid: string,
  resourceVersion: string,
): AgentModificationTarget => ({
  cluster,
  apiVersion: 'apps/v1',
  kind: 'Deployment',
  namespace,
  name,
  uid,
  resourceVersion,
})

const shopWebStagingTarget = (resourceVersion: string) =>
  deploymentTarget(modificationCluster, 'shop-staging', 'shop-web', 'deployment-shop-web-staging-8c4e2f1a', resourceVersion)
const shopWebOnlineTarget = (resourceVersion: string) =>
  deploymentTarget(modificationCluster, 'online-shop', 'shop-web', 'deployment-shop-web', resourceVersion)
const orderServiceStagingTarget = (resourceVersion: string) =>
  deploymentTarget(modificationCluster, 'shop-staging', 'order-service', 'deployment-order-service-staging-5b2d9c7e', resourceVersion)
const paymentGatewayStagingTarget = (resourceVersion: string) =>
  deploymentTarget(modificationCluster, 'shop-staging', 'payment-gateway', 'deployment-payment-gateway-staging-4a7f1e90', resourceVersion)
const searchApiMemberCenterTarget = (resourceVersion: string) =>
  deploymentTarget(modificationCluster, 'member-center', 'search-api', 'deployment-search-api-member-center-2c6b8d14', resourceVersion)
const dataPipelineTarget = (resourceVersion: string) =>
  deploymentTarget('staging-hangzhou', 'data-platform', 'data-pipeline', 'deployment-data-pipeline-data-platform-9e3a1c56', resourceVersion)

/**
 * The modification request fixtures.
 *
 * One row per phase and relationship the queue must render:
 *  - `mr-1e03053fe0a7d467` PendingUser, prod quorum 2: the owner consent demo.
 *  - `mr-44c31f6d0b3bd3e7` PendingAuthority, 1/2 approvals: the final approval
 *    that executes the one bound write.
 *  - `mr-78b7422ed86243ca` Executing: the attempt is claimed and read-only.
 *  - `mr-cee380011f3d94b6` Applied, `mr-ee5d46ef2b278e5d` Rejected by policy,
 *    `mr-999a778509ed6914` TimedOut, `mr-118bad670d532242` Cancelled,
 *    `mr-501c2f253bd64534` Failed and `mr-cb31f3aa60a3d9ef` Unknown: terminals.
 *  - `mr-fe68749c59a417b0` PendingAuthority in `data-ai`: visible read-only to
 *    the platform administrator because it is another tenant's request.
 *  - `mr-6f1c2a8d9e4b7f30` Executing from the session default approval policy:
 *    no consent or approvals and no human action; the owner executes once.
 */
export const agentModificationRequests: AgentModificationRequest[] = [
  {
    // Owner consent pending: prod quorum 2. The owner's consent counts as the
    // first approval (once the owner holds live target RBAC), leaving one
    // authority approval — the final one — before the single write executes.
    apiVersion: 'app.kubecube.io/v1',
    kind: 'ModificationRequest',
    metadata: {
      name: 'mr-1e03053fe0a7d467',
      namespace: modificationNamespace,
      uid: 'mr-1e03053fe0a7d467-uid',
      creationTimestamp: minutesAgo(1),
    },
    spec: {
      sessionRef: shopSessionRef,
      groupRef: agentGroupRef,
      target: shopWebStagingTarget('88421'),
      operation: { tool: 'request_scale_workload', version: 'v1', replicas: 8 },
      preview: {
        summary: '将 shop-staging/Deployment shop-web 的副本数从 6 调整为 8',
        changes: [{ field: 'spec.replicas', from: '6', to: '8' }],
        impact: '预计新增 2 个 Pod',
        snapshotRef: modificationSnapshotRef('mr-1e03053fe0a7d467'),
      },
      reason: '双十二预热流量预计增长约 35%，提前扩容 2 个副本，并保留回滚余量。',
      requestDigest: 'sha256:70db3f082aa968f0196d14ff2f830d04ed1a66eede687114b1e2ac8ab3ff07d5',
      requestedTimeout: '10m',
      idempotencyKey: 'scale-shop-web-6-to-8',
      argsDigest: 'sha256:5a0ca55e17f143d6eb50d8de46e9de1179a35f149f23ad7a09ce0f9bd2297c53',
    },
    status: {
      phase: 'PendingUser',
      owner: 'admin',
      environment: 'prod',
      requiredAuthorityApprovers: 2,
      decisionDeadline: minutesFromNow(9),
      approvals: [],
      policies: onlineBusinessPolicies,
      observedGeneration: 1,
    },
  },
  {
    // Authority approval pending: owner consent is recorded and counted as the
    // first of two approvals, so the next authority approval executes.
    apiVersion: 'app.kubecube.io/v1',
    kind: 'ModificationRequest',
    metadata: {
      name: 'mr-44c31f6d0b3bd3e7',
      namespace: modificationNamespace,
      uid: 'mr-44c31f6d0b3bd3e7-uid',
      creationTimestamp: minutesAgo(2),
    },
    spec: {
      sessionRef: shopSessionRef,
      groupRef: agentGroupRef,
      target: shopWebStagingTarget('88424'),
      operation: {
        tool: 'request_set_container_image',
        version: 'v1',
        container: 'app',
        image: 'registry.example.com/shop/web:v2.8.2',
      },
      preview: {
        summary:
          '将 shop-staging/Deployment shop-web 的容器 app 镜像从 registry.example.com/shop/web:v2.8.1 更换为 registry.example.com/shop/web:v2.8.2',
        changes: [
          {
            field: 'spec.template.spec.containers[0].image',
            from: 'registry.example.com/shop/web:v2.8.1',
            to: 'registry.example.com/shop/web:v2.8.2',
          },
        ],
        impact: '将触发工作负载滚动更新',
        snapshotRef: modificationSnapshotRef('mr-44c31f6d0b3bd3e7'),
      },
      reason: '修复购物车偶发超时：v2.8.2 调整了会话缓存连接池，先在预发命名空间完成灰度验证。',
      requestDigest: 'sha256:c15b249fac0b031176b821f6f25da1d25dc8b3f13c8dcd8379aa2da7a935d0d4',
      requestedTimeout: '10m',
      idempotencyKey: 'image-shop-web-v2.8.2',
      argsDigest: 'sha256:eead2ea1fc6c0a8fc45cb5facc13884f6ff831556b7faadfc4fa0acf2cb39bba',
    },
    status: {
      phase: 'PendingAuthority',
      owner: 'admin',
      environment: 'prod',
      requiredAuthorityApprovers: 2,
      decisionDeadline: minutesFromNow(8),
      consent: {
        user: 'admin',
        decision: 'approve',
        at: minutesAgo(1),
        digest: 'sha256:c15b249fac0b031176b821f6f25da1d25dc8b3f13c8dcd8379aa2da7a935d0d4',
      },
      approvals: [
        {
          user: 'admin',
          at: minutesAgo(1),
          digest: 'sha256:c15b249fac0b031176b821f6f25da1d25dc8b3f13c8dcd8379aa2da7a935d0d4',
        },
      ],
      escalation: { reason: 'QuorumNotMet', at: minutesAgo(1) },
      message: '所有者已同意并计入 1/2 位审批；还需 1 位管理员审批，最后一位审批人将立即执行一次绑定写入。',
      policies: onlineBusinessPolicies,
      observedGeneration: 1,
    },
  },
  {
    // Executing: the final approval claimed the one attempt; no human action
    // remains while the executor's write is in flight.
    apiVersion: 'app.kubecube.io/v1',
    kind: 'ModificationRequest',
    metadata: {
      name: 'mr-78b7422ed86243ca',
      namespace: modificationNamespace,
      uid: 'mr-78b7422ed86243ca-uid',
      creationTimestamp: minutesAgo(12),
    },
    spec: {
      sessionRef: shopSessionRef,
      groupRef: agentGroupRef,
      target: shopWebStagingTarget('88430'),
      operation: { tool: 'request_restart_workload', version: 'v1' },
      preview: {
        summary: '重启 shop-staging/Deployment shop-web',
        changes: [
          {
            field: 'spec.template.metadata.annotations[kubecube.io/modification-request]',
            from: '',
            to: 'mr-78b7422ed86243ca',
          },
        ],
        impact: '将更新 Pod 模板注解并触发滚动更新',
        snapshotRef: modificationSnapshotRef('mr-78b7422ed86243ca'),
      },
      reason: '部分 Pod 的会话缓存未刷新，按发布流程重启工作负载使配置生效。',
      requestDigest: 'sha256:e59dfe20669d2676c55add87667f469f885ddbd2ef70b0f1169ad3c24fef9faa',
      requestedTimeout: '10m',
      idempotencyKey: 'restart-shop-web-20261220',
      argsDigest: 'sha256:46a328a458d22faf250044a55e2446a57b1ffd81432c97268b909fe14c11579f',
    },
    status: {
      phase: 'Executing',
      owner: 'admin',
      environment: 'prod',
      requiredAuthorityApprovers: 2,
      decisionDeadline: minutesAgo(2),
      consent: {
        user: 'admin',
        decision: 'approve',
        at: minutesAgo(10),
        digest: 'sha256:e59dfe20669d2676c55add87667f469f885ddbd2ef70b0f1169ad3c24fef9faa',
      },
      approvals: [
        {
          user: 'admin',
          at: minutesAgo(10),
          digest: 'sha256:e59dfe20669d2676c55add87667f469f885ddbd2ef70b0f1169ad3c24fef9faa',
        },
        {
          user: 'live-tenant-admin',
          at: minutesAgo(8),
          digest: 'sha256:e59dfe20669d2676c55add87667f469f885ddbd2ef70b0f1169ad3c24fef9faa',
        },
      ],
      escalation: { reason: 'QuorumNotMet', at: minutesAgo(10) },
      execution: {
        attemptUID: 'attempt-mr-78b7422ed86243ca',
        executor: 'live-tenant-admin',
        startedAt: minutesAgo(0.25),
        message: '最终审批已通过，正在执行已绑定的写入；平台不会自动重试。',
      },
      message: '最终审批已通过，正在执行已绑定的写入；平台不会自动重试。',
      policies: onlineBusinessPolicies,
      observedGeneration: 1,
    },
  },
  {
    // Applied: Kubernetes accepted the write; rollout completion is not claimed.
    apiVersion: 'app.kubecube.io/v1',
    kind: 'ModificationRequest',
    metadata: {
      name: 'mr-cee380011f3d94b6',
      namespace: modificationNamespace,
      uid: 'mr-cee380011f3d94b6-uid',
      creationTimestamp: created(4),
    },
    spec: {
      sessionRef: shopSessionRef,
      groupRef: agentGroupRef,
      target: shopWebOnlineTarget('88210'),
      operation: {
        tool: 'request_set_container_image',
        version: 'v1',
        container: 'app',
        image: 'registry.example.com/shop/web:v2.8.1',
      },
      preview: {
        summary:
          '将 online-shop/Deployment shop-web 的容器 app 镜像从 registry.example.com/shop/web:v2.8.0 更换为 registry.example.com/shop/web:v2.8.1',
        changes: [
          {
            field: 'spec.template.spec.containers[0].image',
            from: 'registry.example.com/shop/web:v2.8.0',
            to: 'registry.example.com/shop/web:v2.8.1',
          },
        ],
        impact: '将触发工作负载滚动更新',
        snapshotRef: modificationSnapshotRef('mr-cee380011f3d94b6'),
      },
      reason: '发布 v2.8.1：修复结算页偶发重复提交并更新依赖。',
      requestDigest: 'sha256:3636510b482ad1a922dbfe98cda26fbcbc660d14de87e8bc90dad67653713566',
      requestedTimeout: '10m',
      idempotencyKey: 'image-shop-web-v2.8.1',
      argsDigest: 'sha256:6bb11df6298b3b7cea4b3efba4862c2e4b39bf4019fec658507cb4917aed304f',
    },
    status: {
      phase: 'Applied',
      owner: 'admin',
      environment: 'prod',
      requiredAuthorityApprovers: 2,
      decisionDeadline: minutesAgo(230),
      consent: {
        user: 'admin',
        decision: 'approve',
        at: minutesAgo(236),
        digest: 'sha256:3636510b482ad1a922dbfe98cda26fbcbc660d14de87e8bc90dad67653713566',
      },
      approvals: [
        {
          user: 'admin',
          at: minutesAgo(236),
          digest: 'sha256:3636510b482ad1a922dbfe98cda26fbcbc660d14de87e8bc90dad67653713566',
        },
        {
          user: 'live-tenant-admin',
          at: minutesAgo(235),
          digest: 'sha256:3636510b482ad1a922dbfe98cda26fbcbc660d14de87e8bc90dad67653713566',
        },
      ],
      escalation: { reason: 'QuorumNotMet', at: minutesAgo(236) },
      execution: {
        attemptUID: 'attempt-mr-cee380011f3d94b6',
        executor: 'live-tenant-admin',
        startedAt: minutesAgo(235),
        finishedAt: minutesAgo(234.9),
        outcome: 'Applied',
        memberRequestUID: 'member-req-mr-cee380011f3d94b6',
        message: '成员写入已由 live-tenant-admin 执行并被 Kubernetes 接受；不代表工作负载已完成滚动或就绪。',
      },
      message: '最终审批已通过，成员写入已被 Kubernetes 接受；平台不会自动重试。',
      policies: onlineBusinessPolicies,
      observedGeneration: 1,
    },
  },
  {
    // Rejected at submission by the customer-growth project policy (Reject).
    apiVersion: 'app.kubecube.io/v1',
    kind: 'ModificationRequest',
    metadata: {
      name: 'mr-ee5d46ef2b278e5d',
      namespace: modificationNamespace,
      uid: 'mr-ee5d46ef2b278e5d-uid',
      creationTimestamp: created(6),
    },
    spec: {
      sessionRef: shopSessionRef,
      groupRef: agentGroupRef,
      target: searchApiMemberCenterTarget('77302'),
      operation: { tool: 'request_scale_workload', version: 'v1', replicas: 4 },
      preview: {
        summary: '将 member-center/Deployment search-api 的副本数从 2 调整为 4',
        changes: [{ field: 'spec.replicas', from: '2', to: '4' }],
        impact: '预计新增 2 个 Pod',
        snapshotRef: modificationSnapshotRef('mr-ee5d46ef2b278e5d'),
      },
      reason: '搜索索引重建期间临时扩容，预计持续 2 小时。',
      requestDigest: 'sha256:b9c1421b5297b0d8461d3d18b359692890ae54b9b2bc8daf7441cbaf87612d23',
      requestedTimeout: '5m',
      idempotencyKey: 'scale-search-api-2-to-4',
      argsDigest: 'sha256:713dbb2eb2e4d8c5b567e88f07789b2e602081ee25da2aa65b6ce64fa1071ac2',
    },
    status: {
      phase: 'Rejected',
      owner: 'admin',
      environment: 'prod',
      requiredAuthorityApprovers: 2,
      decisionDeadline: minutesAgo(355),
      approvals: [],
      rejectedByPolicy: modificationPolicyRef(modificationPolicyRefs.projectCustomerGrowth),
      message: '提交时被修改策略 kubecube-system/map-project-55d692220b5b 拒绝：项目 customer-growth 的修改策略默认立即拒绝，不进入审批。',
      policies: customerGrowthPolicies,
      observedGeneration: 1,
    },
  },
  {
    // TimedOut: the absolute decision window passed before quorum was reached.
    apiVersion: 'app.kubecube.io/v1',
    kind: 'ModificationRequest',
    metadata: {
      name: 'mr-999a778509ed6914',
      namespace: modificationNamespace,
      uid: 'mr-999a778509ed6914-uid',
      creationTimestamp: created(2),
    },
    spec: {
      sessionRef: shopSessionRef,
      groupRef: agentGroupRef,
      target: orderServiceStagingTarget('77310'),
      operation: { tool: 'request_scale_workload', version: 'v1', replicas: 6 },
      preview: {
        summary: '将 shop-staging/Deployment order-service 的副本数从 4 调整为 6',
        changes: [{ field: 'spec.replicas', from: '4', to: '6' }],
        impact: '预计新增 2 个 Pod',
        snapshotRef: modificationSnapshotRef('mr-999a778509ed6914'),
      },
      reason: '订单晚高峰提前扩容；申请未能在决策期限内完成管理员审批。',
      requestDigest: 'sha256:bd4dfe8355e3f58e07c52ae8654eb3c3ffce4e3118003859bc559de6c636a5b5',
      requestedTimeout: '10m',
      idempotencyKey: 'scale-order-service-4-to-6',
      argsDigest: 'sha256:2aac3103e12bdc7b45a7f6993046779ea6445528f66c02d75204122072af0ee2',
    },
    status: {
      phase: 'TimedOut',
      owner: 'admin',
      environment: 'staging',
      requiredAuthorityApprovers: 2,
      decisionDeadline: minutesAgo(110),
      approvals: [],
      message: '决策期限已过，未达到所需审批人数；申请自动进入 TimedOut，不会执行任何写入。',
      policies: onlineBusinessPolicies,
      observedGeneration: 1,
    },
  },
  {
    // Cancelled: withdrawn before any execution claim.
    apiVersion: 'app.kubecube.io/v1',
    kind: 'ModificationRequest',
    metadata: {
      name: 'mr-118bad670d532242',
      namespace: modificationNamespace,
      uid: 'mr-118bad670d532242-uid',
      creationTimestamp: created(8),
    },
    spec: {
      sessionRef: shopSessionRef,
      groupRef: agentGroupRef,
      target: orderServiceStagingTarget('77318'),
      operation: {
        tool: 'request_set_container_image',
        version: 'v1',
        container: 'app',
        image: 'registry.example.com/shop/order:v3.4.1',
      },
      preview: {
        summary:
          '将 shop-staging/Deployment order-service 的容器 app 镜像从 registry.example.com/shop/order:v3.4.0 更换为 registry.example.com/shop/order:v3.4.1',
        changes: [
          {
            field: 'spec.template.spec.containers[0].image',
            from: 'registry.example.com/shop/order:v3.4.0',
            to: 'registry.example.com/shop/order:v3.4.1',
          },
        ],
        impact: '将触发工作负载滚动更新',
        snapshotRef: modificationSnapshotRef('mr-118bad670d532242'),
      },
      reason: '订单服务补丁版本演练；发布窗口调整后由所有者取消。',
      requestDigest: 'sha256:00c4def3f369155e6ed629cddfdffcaba8ea242bbff7909ae2a162e1cca08ecc',
      requestedTimeout: '10m',
      idempotencyKey: 'image-order-service-v3.4.1',
      argsDigest: 'sha256:a9af6ae7e0acfe8cb1fa80893ea74d365200431abf679bcf47e1dcb9543be5bd',
    },
    status: {
      phase: 'Cancelled',
      owner: 'admin',
      environment: 'staging',
      requiredAuthorityApprovers: 2,
      decisionDeadline: minutesAgo(470),
      approvals: [],
      message: '所有者取消了本次修改申请：变更窗口与发布计划冲突。',
      policies: onlineBusinessPolicies,
      observedGeneration: 1,
    },
  },
  {
    // Failed: the member write definitely failed; a retry needs a fresh request.
    apiVersion: 'app.kubecube.io/v1',
    kind: 'ModificationRequest',
    metadata: {
      name: 'mr-501c2f253bd64534',
      namespace: modificationNamespace,
      uid: 'mr-501c2f253bd64534-uid',
      creationTimestamp: minutesAgo(25),
    },
    spec: {
      sessionRef: shopSessionRef,
      groupRef: agentGroupRef,
      target: paymentGatewayStagingTarget('79220'),
      operation: { tool: 'request_scale_workload', version: 'v1', replicas: 5 },
      preview: {
        summary: '将 shop-staging/Deployment payment-gateway 的副本数从 3 调整为 5',
        changes: [{ field: 'spec.replicas', from: '3', to: '5' }],
        impact: '预计新增 2 个 Pod',
        snapshotRef: modificationSnapshotRef('mr-501c2f253bd64534'),
      },
      reason: '支付通道压测前扩容；最终审批后目标对象已被其他人更新，写入被拒绝。',
      requestDigest: 'sha256:15078d1a45c8afa348e16d93ba8e372b2d15d183ec2317fd18982a11996dbe73',
      requestedTimeout: '10m',
      idempotencyKey: 'scale-payment-gateway-3-to-5',
      argsDigest: 'sha256:8bbf3f2bf7c6957c439313aec1465c962b3e8574cc5899a331469ac2db613de1',
    },
    status: {
      phase: 'Failed',
      owner: 'admin',
      environment: 'prod',
      requiredAuthorityApprovers: 2,
      decisionDeadline: minutesAgo(15),
      consent: {
        user: 'admin',
        decision: 'approve',
        at: minutesAgo(17),
        digest: 'sha256:15078d1a45c8afa348e16d93ba8e372b2d15d183ec2317fd18982a11996dbe73',
      },
      approvals: [
        {
          user: 'admin',
          at: minutesAgo(17),
          digest: 'sha256:15078d1a45c8afa348e16d93ba8e372b2d15d183ec2317fd18982a11996dbe73',
        },
        {
          user: 'live-tenant-admin',
          at: minutesAgo(16),
          digest: 'sha256:15078d1a45c8afa348e16d93ba8e372b2d15d183ec2317fd18982a11996dbe73',
        },
      ],
      escalation: { reason: 'QuorumNotMet', at: minutesAgo(17) },
      execution: {
        attemptUID: 'attempt-mr-501c2f253bd64534',
        executor: 'live-tenant-admin',
        startedAt: minutesAgo(16),
        finishedAt: minutesAgo(15.95),
        outcome: 'Failed',
        memberRequestUID: 'member-req-mr-501c2f253bd64534',
        message: '成员写入失败：目标对象的 resourceVersion 已变化（TARGET_CHANGED），Kubernetes 拒绝了本次写入；请重新提交申请。',
      },
      message: '执行失败：目标对象的 resourceVersion 已变化（TARGET_CHANGED），平台不会自动重试。',
      policies: onlineBusinessPolicies,
      observedGeneration: 1,
    },
  },
  {
    // Unknown: the write outcome is unknown; the platform never retries itself.
    apiVersion: 'app.kubecube.io/v1',
    kind: 'ModificationRequest',
    metadata: {
      name: 'mr-cb31f3aa60a3d9ef',
      namespace: modificationNamespace,
      uid: 'mr-cb31f3aa60a3d9ef-uid',
      creationTimestamp: minutesAgo(45),
    },
    spec: {
      sessionRef: shopSessionRef,
      groupRef: agentGroupRef,
      target: paymentGatewayStagingTarget('79226'),
      operation: {
        tool: 'request_set_container_image',
        version: 'v1',
        container: 'app',
        image: 'registry.example.com/shop/payment:v1.9.3',
      },
      preview: {
        summary:
          '将 shop-staging/Deployment payment-gateway 的容器 app 镜像从 registry.example.com/shop/payment:v1.9.2 更换为 registry.example.com/shop/payment:v1.9.3',
        changes: [
          {
            field: 'spec.template.spec.containers[0].image',
            from: 'registry.example.com/shop/payment:v1.9.2',
            to: 'registry.example.com/shop/payment:v1.9.3',
          },
        ],
        impact: '将触发工作负载滚动更新',
        snapshotRef: modificationSnapshotRef('mr-cb31f3aa60a3d9ef'),
      },
      reason: '支付回调签名校验升级，需要灰度到预发命名空间验证。',
      requestDigest: 'sha256:962b96035a1dc0cc53c91186956f7eb9966cdc1ac4fdfbc491c1b51640103f97',
      requestedTimeout: '10m',
      idempotencyKey: 'image-payment-gateway-v1.9.3',
      argsDigest: 'sha256:5c7ee500557e4bd89ec93831f8717b84a499d6cbafa7d6b0b839fb69386b6075',
    },
    status: {
      phase: 'Unknown',
      owner: 'admin',
      environment: 'prod',
      requiredAuthorityApprovers: 2,
      decisionDeadline: minutesAgo(35),
      consent: {
        user: 'admin',
        decision: 'approve',
        at: minutesAgo(37),
        digest: 'sha256:962b96035a1dc0cc53c91186956f7eb9966cdc1ac4fdfbc491c1b51640103f97',
      },
      approvals: [
        {
          user: 'admin',
          at: minutesAgo(37),
          digest: 'sha256:962b96035a1dc0cc53c91186956f7eb9966cdc1ac4fdfbc491c1b51640103f97',
        },
        {
          user: 'live-tenant-admin',
          at: minutesAgo(36),
          digest: 'sha256:962b96035a1dc0cc53c91186956f7eb9966cdc1ac4fdfbc491c1b51640103f97',
        },
      ],
      escalation: { reason: 'QuorumNotMet', at: minutesAgo(37) },
      execution: {
        attemptUID: 'attempt-mr-cb31f3aa60a3d9ef',
        executor: 'live-tenant-admin',
        startedAt: minutesAgo(36),
        finishedAt: minutesAgo(35.9),
        outcome: 'Unknown',
        memberRequestUID: 'member-req-mr-cb31f3aa60a3d9ef',
        message: '成员写入结果未知：请求超时，无法确认写入是否生效；平台不会自动重试，请人工核对目标状态。',
      },
      message: '执行结果未知：请求超时；请人工核对目标状态，平台不会自动重试。',
      policies: onlineBusinessPolicies,
      observedGeneration: 1,
    },
  },
  {
    // Another tenant's pending request: visible to the platform administrator
    // but read-only, because the platform administrator is neither its owner
    // nor an authority over data-ai. This is the `why` row in the queue.
    apiVersion: 'app.kubecube.io/v1',
    kind: 'ModificationRequest',
    metadata: {
      name: 'mr-fe68749c59a417b0',
      namespace: 'data-platform',
      uid: 'mr-fe68749c59a417b0-uid',
      creationTimestamp: minutesAgo(2),
    },
    spec: {
      sessionRef: { namespace: 'data-platform', name: 'sess-data-pipeline', uid: 'sess-data-pipeline-uid' },
      groupRef: { name: 'data-pipeline', namespace: 'data-platform', cluster: 'staging-hangzhou', uid: 'rg-data-pipeline-4d7e2a91' },
      target: dataPipelineTarget('66104'),
      operation: { tool: 'request_scale_workload', version: 'v1', replicas: 4 },
      preview: {
        summary: '将 data-platform/Deployment data-pipeline 的副本数从 2 调整为 4',
        changes: [{ field: 'spec.replicas', from: '2', to: '4' }],
        impact: '预计新增 2 个 Pod',
        snapshotRef: modificationSnapshotRef('mr-fe68749c59a417b0', 'data-platform'),
      },
      reason: '数据管道夜间批处理任务积压，需要临时扩容两个副本；由数据与智能中心管理员审批。',
      requestDigest: 'sha256:8024538fc65c5f16bc16bd4ba797f08dfbea7b5cb11c05beacc567e3665b524f',
      requestedTimeout: '10m',
      idempotencyKey: 'scale-data-pipeline-2-to-4',
      argsDigest: 'sha256:ef4d73724230c9c139297f47344959135bb0feed1cd5f9989ce7e6a95795e098',
    },
    status: {
      phase: 'PendingAuthority',
      owner: 'zhang.wei',
      environment: 'prod',
      requiredAuthorityApprovers: 2,
      decisionDeadline: minutesFromNow(8),
      consent: {
        user: 'zhang.wei',
        decision: 'approve',
        at: minutesAgo(1),
        digest: 'sha256:8024538fc65c5f16bc16bd4ba797f08dfbea7b5cb11c05beacc567e3665b524f',
      },
      approvals: [
        {
          user: 'data-ai-admin',
          at: minutesAgo(1),
          digest: 'sha256:8024538fc65c5f16bc16bd4ba797f08dfbea7b5cb11c05beacc567e3665b524f',
        },
      ],
      escalation: { reason: 'QuorumNotMet', at: minutesAgo(1) },
      message: '所有者已同意并计入 1/2 位审批；还需 1 位目标范围管理员审批。',
      policies: dataAiPolicies,
      observedGeneration: 1,
    },
  },
  {
    // Default-approved by the session policy for `sess-audit-readonly`: the
    // owner granted the standing approval, so no consent or authority ledger
    // exists and no human action is offered; the owner is the executor.
    apiVersion: 'app.kubecube.io/v1',
    kind: 'ModificationRequest',
    metadata: {
      name: 'mr-6f1c2a8d9e4b7f30',
      namespace: modificationNamespace,
      uid: 'mr-6f1c2a8d9e4b7f30-uid',
      creationTimestamp: minutesAgo(0.5),
    },
    spec: {
      sessionRef: { namespace: agentNamespace, name: 'sess-audit-readonly', uid: 'sess-audit-readonly-uid' },
      groupRef: agentGroupRef,
      target: shopWebOnlineTarget('88220'),
      operation: { tool: 'request_scale_workload', version: 'v1', replicas: 8 },
      preview: {
        summary: '将 online-shop/Deployment shop-web 的副本数从 6 调整为 8',
        changes: [{ field: 'spec.replicas', from: '6', to: '8' }],
        impact: '预计新增 2 个 Pod',
        snapshotRef: modificationSnapshotRef('mr-6f1c2a8d9e4b7f30'),
      },
      reason: '大促前按会话默认审批直接扩容；会话所有者已预授权该工作负载的副本数调整。',
      requestDigest: 'sha256:4b7c9e2a1f6d8c03a5e7b9d1f3c5e7a9b1d3f5c7e9a1b3d5f7c9e1a3b5d7f9c1',
      requestedTimeout: '10m',
      idempotencyKey: 'default-approved-scale-shop-web-6-to-8',
      argsDigest: 'sha256:2d4f6a8c0e1b3d5f7a9c1e3b5d7f9a1c3e5b7d9f1a3c5e7b9d1f3a5c7e9b1d3f',
    },
    status: {
      phase: 'Executing',
      owner: 'admin',
      environment: 'prod',
      requiredAuthorityApprovers: 0,
      decisionDeadline: minutesFromNow(9),
      defaultApproval: {
        policy: auditReadonlySessionRef,
        tool: 'request_scale_workload',
        owner: 'admin',
        at: minutesAgo(0.5),
        digest: 'sha256:4b7c9e2a1f6d8c03a5e7b9d1f3c5e7a9b1d3f5c7e9a1b3d5f7c9e1a3b5d7f9c1',
        message: 'default-approved by session policy online-shop/sess-audit-readonly; executing once as admin',
      },
      execution: {
        attemptUID: 'attempt-mr-6f1c2a8d9e4b7f30',
        executor: 'admin',
        startedAt: minutesAgo(0.4),
      },
      message: 'default-approved by session policy online-shop/sess-audit-readonly; executing once as admin',
      policies: sessionAuditPolicies,
      observedGeneration: 1,
    },
  },
]

// The normalized workload state each request pinned at submission. The
// technical endpoint renders these as YAML; the diff shows only the typed
// change the operation makes, never server-managed metadata or status.
const modificationSnapshotWorkloads: Record<string, { replicas: number; image: string; project: string; tenant: string }> = {
  'shop-staging/shop-web': {
    replicas: 6,
    image: 'registry.example.com/shop/web:v2.8.1',
    project: 'online-business',
    tenant: 'digital-retail',
  },
  'online-shop/shop-web': {
    replicas: 6,
    image: 'registry.example.com/shop/web:v2.8.0',
    project: 'online-business',
    tenant: 'digital-retail',
  },
  'shop-staging/order-service': {
    replicas: 4,
    image: 'registry.example.com/shop/order:v3.4.0',
    project: 'online-business',
    tenant: 'digital-retail',
  },
  'shop-staging/payment-gateway': {
    replicas: 3,
    image: 'registry.example.com/shop/payment:v1.9.2',
    project: 'online-business',
    tenant: 'digital-retail',
  },
  'member-center/search-api': {
    replicas: 2,
    image: 'registry.example.com/shop/search:v1.2.0',
    project: 'customer-growth',
    tenant: 'digital-retail',
  },
  'data-platform/data-pipeline': {
    replicas: 2,
    image: 'registry.example.com/ai/pipeline:v0.9.7',
    project: 'data-ai',
    tenant: 'data-ai',
  },
}

function modificationWorkloadYaml(
  target: AgentModificationTarget,
  workload: { project: string; tenant: string },
  replicas: number,
  image: string,
  restartAnnotation?: string,
): string {
  return [
    `apiVersion: ${target.apiVersion}`,
    `kind: ${target.kind}`,
    'metadata:',
    '  labels:',
    `    app: ${target.name}`,
    `    app.kubernetes.io/name: ${target.name}`,
    `    kubecube.io/project: ${workload.project}`,
    `    kubecube.io/tenant: ${workload.tenant}`,
    `  name: ${target.name}`,
    `  namespace: ${target.namespace}`,
    'spec:',
    `  replicas: ${replicas}`,
    '  selector:',
    '    matchLabels:',
    `      app: ${target.name}`,
    '  template:',
    '    metadata:',
    ...(restartAnnotation ? ['      annotations:', `        kubecube.io/modification-request: ${restartAnnotation}`] : []),
    '      labels:',
    `        app: ${target.name}`,
    '    spec:',
    '      containers:',
    `      - image: ${image}`,
    '        name: app',
    '        resources:',
    '          limits:',
    '            cpu: "1"',
    '            memory: 1Gi',
    '          requests:',
    '            cpu: 250m',
    '            memory: 256Mi',
    '',
  ].join('\n')
}

/** A single-hunk unified diff, matching the backend's before.yaml/after.yaml shape. */
function modificationSnapshotDiff(before: string, after: string): string {
  const beforeLines = before.replace(/\n$/, '').split('\n')
  const afterLines = after.replace(/\n$/, '').split('\n')
  let start = 0
  while (start < beforeLines.length && start < afterLines.length && beforeLines[start] === afterLines[start]) start += 1
  let endBefore = beforeLines.length
  let endAfter = afterLines.length
  while (endBefore > start && endAfter > start && beforeLines[endBefore - 1] === afterLines[endAfter - 1]) {
    endBefore -= 1
    endAfter -= 1
  }
  const context = 3
  const from = Math.max(0, start - context)
  const toBefore = Math.min(beforeLines.length, endBefore + context)
  const toAfter = Math.min(afterLines.length, endAfter + context)
  return [
    '--- before.yaml',
    '+++ after.yaml',
    `@@ -${from + 1},${toBefore - from} +${from + 1},${toAfter - from} @@`,
    ...beforeLines.slice(from, start).map((line) => ` ${line}`),
    ...beforeLines.slice(start, endBefore).map((line) => `-${line}`),
    ...afterLines.slice(start, endAfter).map((line) => `+${line}`),
    ...beforeLines.slice(endBefore, toBefore).map((line) => ` ${line}`),
    '',
  ].join('\n')
}

function modificationTechnicalOf(request: AgentModificationRequest): AgentModificationTechnical {
  const target = request.spec.target
  const operation = request.spec.operation
  const workload = modificationSnapshotWorkloads[`${target.namespace}/${target.name}`] || {
    replicas: 1,
    image: 'registry.example.com/shop/app:v1.0.0',
    project: '',
    tenant: '',
  }
  const before = modificationWorkloadYaml(target, workload, workload.replicas, workload.image)
  let after = before
  if (operation.tool === 'request_scale_workload') {
    after = modificationWorkloadYaml(target, workload, operation.replicas ?? workload.replicas, workload.image)
  } else if (operation.tool === 'request_set_container_image') {
    after = modificationWorkloadYaml(target, workload, workload.replicas, operation.image || workload.image)
  } else if (operation.tool === 'request_restart_workload') {
    after = modificationWorkloadYaml(target, workload, workload.replicas, workload.image, request.metadata.name)
  }
  return {
    requestId: request.metadata.name,
    target: { ...target },
    snapshot: {
      before,
      diff: modificationSnapshotDiff(before, after),
    },
    note: '只读快照，来自提交时目标；不是执行输入。',
  }
}

/**
 * The read-only technical evidence for each request, keyed by
 * `<namespace>/<name>`.
 *
 * It mirrors the normalized YAML and unified diff the backend stores in the
 * request's `-tech` ConfigMap. It contains no Secret content and is never an
 * execution input; the mock only renders it for the collapsed technical panel.
 */
export const agentModificationTechnicals: Record<string, AgentModificationTechnical> = Object.fromEntries(
  agentModificationRequests.map((request) => [
    `${request.metadata.namespace || ''}/${request.metadata.name}`,
    modificationTechnicalOf(request),
  ]),
)

/**
 * Three-level sessions served by the unified `GET/POST /agentsessions`
 * endpoints. These mirror `session_scope_types.go` and `agentsession_types.go`
 * so the session-management page and the four-step wizard can be exercised
 * against realistic records.
 */
export const agentUnifiedSessions: AgentSessionUnified[] = [
  {
    apiVersion: 'app.kubecube.io/v1',
    kind: 'AgentSession',
    metadata: {
      name: 'sess-tenant-inspect',
      namespace: 'kubecube-system',
      uid: 'sess-tenant-inspect-uid',
      creationTimestamp: created(5),
    },
    spec: {
      owner: { user: 'admin', client: 'Claude Code' },
      scope: {
        kind: 'Tenant',
        ref: {
          name: 'digital-retail',
          uid: tenants[0]?.metadata.uid || 'tenant-digital-retail-uid',
          cluster: 'pivot-cluster',
        },
      },
      selection: { mode: 'All' },
      capabilities: ['kubernetes'],
      tools: ['list_resources', 'get_resource', 'get_events', 'get_logs'],
      approval: { defaultAction: 'Deny' },
      sandbox: { enabled: false },
      ttl: '2h',
      mode: 'readonly',
    },
    status: {
      phase: 'Ready',
      expiresAt: new Date(Date.now() + 110 * 60_000).toISOString(),
      tokenJTI: 'jti-tenant-inspect',
      lastUsedAt: created(0.5),
      actions: 8,
    },
  },
  {
    apiVersion: 'app.kubecube.io/v1',
    kind: 'AgentSession',
    metadata: {
      name: 'sess-project-troubleshoot',
      namespace: 'kubecube-system',
      uid: 'sess-project-troubleshoot-uid',
      creationTimestamp: created(3),
    },
    spec: {
      owner: { user: 'admin', client: 'Cursor' },
      scope: {
        kind: 'Project',
        ref: {
          name: 'online-business',
          uid: projects[0]?.metadata.uid || 'project-online-business-uid',
          cluster: 'pivot-cluster',
          namespace: 'online-business',
        },
      },
      selection: { mode: 'All' },
      capabilities: ['kubernetes'],
      tools: ['list_resources', 'get_resource', 'get_events', 'get_logs', 'request_permission'],
      approval: { defaultAction: 'Deny' },
      sandbox: { enabled: false },
      ttl: '4h',
      mode: 'readonly',
    },
    status: { phase: 'Pending', actions: 0 },
  },
  {
    apiVersion: 'app.kubecube.io/v1',
    kind: 'AgentSession',
    metadata: {
      name: 'sess-group-env-dev',
      namespace: agentNamespace,
      uid: 'sess-group-env-dev-uid',
      creationTimestamp: created(2),
    },
    spec: {
      owner: { user: 'admin', client: 'Claude Code' },
      scope: {
        kind: 'ResourceGroup',
        ref: {
          name: 'shop-web',
          uid: agentGroupUID,
          cluster: agentCluster,
          namespace: agentNamespace,
        },
      },
      selection: {
        mode: 'Explicit',
        resources: [
          {
            apiVersion: 'app.kubecube.io/v1',
            kind: 'AgentEnvironment',
            name: shopWebEnvironmentId,
            namespace: agentNamespace,
            uid: shopWebAnchorUID,
          },
        ],
      },
      capabilities: ['environment'],
      environmentCapabilities: ['status', 'access', 'file_read'],
      tools: ['list_group_resources', 'list_permissions', 'describe_group', 'agent_environment'],
      approval: {
        defaultAction: 'Manual',
        kindRules: [
          { kind: 'AgentEnvironment', operations: ['reset', 'mount_middleware'], action: 'Manual' },
          { kind: 'AgentEnvironment', operations: ['delete'], action: 'Deny' },
        ],
      },
      sandbox: { enabled: false },
      ttl: '8h',
      mode: 'readonly',
    },
    status: {
      phase: 'Ready',
      expiresAt: new Date(Date.now() + 7 * 3_600_000).toISOString(),
      tokenJTI: 'jti-group-env-dev',
      lastUsedAt: created(0.1),
      actions: 3,
    },
  },
  {
    apiVersion: 'app.kubecube.io/v1',
    kind: 'AgentSession',
    metadata: {
      name: 'sess-group-old',
      namespace: agentNamespace,
      uid: 'sess-group-old-uid',
      creationTimestamp: created(48),
    },
    spec: {
      owner: { user: 'admin' },
      scope: {
        kind: 'ResourceGroup',
        ref: {
          name: 'shop-web',
          uid: agentGroupUID,
          cluster: agentCluster,
          namespace: agentNamespace,
        },
      },
      selection: { mode: 'All' },
      capabilities: ['kubernetes'],
      tools: ['list_resources', 'get_resource'],
      approval: { defaultAction: 'Deny' },
      ttl: '2h',
      mode: 'readonly',
    },
    status: { phase: 'Revoked', actions: 1 },
  },
]

export const agentChangeApprovalPolicies: AgentChangeApprovalPolicy[] = [
  {
    apiVersion: 'app.kubecube.io/v1',
    kind: 'ChangeApprovalPolicy',
    metadata: {
      name: 'platform',
      namespace: 'kubecube-system',
      uid: 'change-approval-platform-uid',
      creationTimestamp: created(200),
      resourceVersion: '1',
    },
    spec: {
      requiredApprovers: { dev: 0, staging: 1, prod: 2 },
    },
  },
]
