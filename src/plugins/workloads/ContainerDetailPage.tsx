import type { Context } from '@deepseek-ai/cordis'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Descriptions, Space, Table, Tag, Typography, message } from 'antd'
import { RefreshCw, ScrollText, TerminalSquare } from 'lucide-react'
import { resourceApi } from '@/api/resource'
import { PageHeader } from '@/shell/components/PageHeader'
import { StatusBadge } from '@/shell/components/StatusBadge'
import { useScopeState } from '@/shell/scope-service'
import type { KubeResource } from '@/types/api'
import { asText, formatDate } from '@/utils/format'
import { formatPodLogs, podLogQuery } from '@/utils/pod-log'
import { podDefinition, record, resourceContext, scopeReady, scopedPath, userFacingError } from '../shared'

function envValue(env: Record<string, any>): string {
  if (env.value !== undefined) return String(env.value)
  const valueFrom = record(env.valueFrom)
  if (valueFrom.secretKeyRef) {
    const ref = record(valueFrom.secretKeyRef)
    return `Secret ${ref.name}/${ref.key}${ref.optional ? '（可选）' : ''}`
  }
  if (valueFrom.configMapKeyRef) {
    const ref = record(valueFrom.configMapKeyRef)
    return `ConfigMap ${ref.name}/${ref.key}${ref.optional ? '（可选）' : ''}`
  }
  if (valueFrom.fieldRef) return `FieldRef ${record(valueFrom.fieldRef).fieldPath}`
  if (valueFrom.resourceFieldRef) return `ResourceFieldRef ${record(valueFrom.resourceFieldRef).resource}`
  return '—'
}

function volumeSource(pod: KubeResource, name: string): string {
  const volume = (Array.isArray(record(pod.spec).volumes) ? record(pod.spec).volumes : [])
    .map((item: unknown) => record(item))
    .find((item: Record<string, any>) => item.name === name)
  if (!volume) return '—'
  if (volume.persistentVolumeClaim) return `PVC ${record(volume.persistentVolumeClaim).claimName}`
  if (volume.configMap) return `ConfigMap ${record(volume.configMap).name}`
  if (volume.secret) return `Secret ${record(volume.secret).secretName}`
  if (volume.emptyDir) return 'EmptyDir'
  if (volume.hostPath) return `HostPath ${record(volume.hostPath).path}`
  if (volume.projected) return 'Projected'
  return '其他卷'
}

function probeRow(label: string, probeValue: unknown) {
  const probe = record(probeValue)
  if (!Object.keys(probe).length) return null
  let method = 'Exec'
  let target = (Array.isArray(probe.exec?.command) ? probe.exec.command : []).join(' ')
  if (probe.httpGet) {
    method = 'HTTP'
    target = `${record(probe.httpGet).scheme || 'HTTP'} :${record(probe.httpGet).port}${record(probe.httpGet).path || '/'}`
  } else if (probe.tcpSocket) {
    method = 'TCP'
    target = `:${record(probe.tcpSocket).port}`
  }
  return {
    type: label,
    method,
    target: target || '—',
    timing: `initial ${probe.initialDelaySeconds ?? 0}s · period ${probe.periodSeconds ?? 10}s · failure ${probe.failureThreshold ?? 3}`,
  }
}

export function ContainerDetailPage({ ctx, podName, containerName }: { ctx: Context; podName: string; containerName: string }) {
  const scope = useScopeState()
  const queryClient = useQueryClient()
  const ready = scopeReady(scope, podDefinition)
  const podQuery = useQuery({
    queryKey: ['container-pod', scope.cluster, scope.namespace, podName],
    queryFn: () => resourceApi.get(podDefinition, resourceContext(scope, podName)),
    enabled: ready,
  })
  const pod = podQuery.data
  const container = (Array.isArray(record(pod?.spec).containers) ? record(pod?.spec).containers : [])
    .map((item: unknown) => record(item))
    .find((item: Record<string, any>) => item.name === containerName)
  const containerStatus = (Array.isArray(record(pod?.status).containerStatuses) ? record(pod?.status).containerStatuses : [])
    .map((item: unknown) => record(item))
    .find((item: Record<string, any>) => item.name === containerName)
  const state = record(containerStatus?.state)
  const statusText = state.running
    ? `Running · ${formatDate(record(state.running).startedAt, true)}`
    : state.waiting
      ? `Waiting · ${record(state.waiting).reason || '等待中'}`
      : state.terminated
        ? `Terminated · ${record(state.terminated).reason || '已退出'}`
        : '未知'
  const logsQuery = useQuery({
    queryKey: ['container-logs', scope.cluster, scope.namespace, podName, containerName],
    queryFn: () => resourceApi.podLogs(scope.cluster, scope.namespace, podName, podLogQuery(containerName, 500)),
    enabled: ready && Boolean(container),
  })
  const mounts: Array<{ name: string; mountPath: string; source: string; readOnly: string }> = (
    Array.isArray(container?.volumeMounts) ? container.volumeMounts : []
  ).map((mountValue: unknown) => {
    const mount = record(mountValue)
    return {
      name: asText(mount.name),
      mountPath: asText(mount.mountPath),
      source: pod ? volumeSource(pod, String(mount.name || '')) : '—',
      readOnly: mount.readOnly ? '是' : '否',
    }
  })
  const probes: Array<{ type: string; method: string; target: string; timing: string }> = [
    probeRow('存活探针', container?.livenessProbe),
    probeRow('就绪探针', container?.readinessProbe),
    probeRow('启动探针', container?.startupProbe),
  ].filter((item): item is NonNullable<typeof item> => Boolean(item))
  const envRows: Array<Record<string, any>> = (Array.isArray(container?.env) ? container.env : []).map((item: unknown) => record(item))

  const openShell = () => {
    if (!ctx.actions.has('shell')) return
    void ctx.actions.invoke('shell', {
      cluster: scope.cluster,
      namespace: scope.namespace,
      pod: podName,
      container: containerName,
    })
  }
  const copyLogs = async () => {
    try {
      await navigator.clipboard.writeText(formatPodLogs(logsQuery.data || undefined, true))
      void message.success('日志已复制')
    } catch {
      void message.warning('复制失败，请手动选择日志内容')
    }
  }

  return (
    <div>
      <PageHeader
        breadcrumbs={['资源控制台', 'Pods', podName, containerName]}
        title={containerName}
        description={`${podName} · 容器详情`}
        actions={
          <>
            <Button onClick={() => void ctx.router.navigate(scopedPath(ctx, `/control/pods/${encodeURIComponent(podName)}/info`))}>
              返回
            </Button>
            <Button icon={<RefreshCw size={14} />} loading={logsQuery.isFetching} onClick={() => void logsQuery.refetch()}>
              刷新日志
            </Button>
            {ctx.actions.has('shell') ? (
              <Button type="primary" icon={<TerminalSquare size={14} />} onClick={openShell}>
                打开终端
              </Button>
            ) : null}
          </>
        }
      />
      {podQuery.isError ? <Alert className="mb-4" type="error" showIcon message={userFacingError(podQuery.error)} /> : null}
      <section className="console-panel">
        <div className="console-panel-body">
          <Space className="mb-3" wrap>
            <Typography.Title level={4} className="!mb-0">
              容器配置
            </Typography.Title>
            <Tag>{asText(container?.image)}</Tag>
            <StatusBadge status={containerStatus?.ready ? 'Running' : 'NotReady'} />
          </Space>
          <Descriptions
            bordered
            size="small"
            column={{ xs: 1, md: 2 }}
            items={[
              { key: 'name', label: '容器名称', children: containerName },
              { key: 'pod', label: '所在 Pod', children: podName },
              { key: 'policy', label: '镜像拉取策略', children: asText(container?.imagePullPolicy) },
              { key: 'restarts', label: '重启次数', children: asText(containerStatus?.restartCount ?? 0) },
              { key: 'state', label: '运行状态', children: statusText },
              { key: 'image-id', label: '镜像 ID', children: asText(containerStatus?.imageID) },
              {
                key: 'cpu',
                label: 'CPU 请求 / 限制',
                children: `${asText(record(record(container?.resources).requests).cpu)} / ${asText(record(record(container?.resources).limits).cpu)}`,
              },
              {
                key: 'memory',
                label: '内存请求 / 限制',
                children: `${asText(record(record(container?.resources).requests).memory)} / ${asText(record(record(container?.resources).limits).memory)}`,
              },
            ]}
          />
          <section className="console-section">
            <Typography.Title level={4} className="console-section-title">
              启动命令
            </Typography.Title>
            <pre className="console-code">
              {Array.isArray(container?.command) && container.command.length
                ? `command: ${container.command.join(' ')}${Array.isArray(container?.args) && container.args.length ? `\nargs: ${container.args.join(' ')}` : ''}`
                : '使用镜像默认 Entrypoint / Cmd'}
            </pre>
          </section>
          <section className="console-section">
            <Typography.Title level={4} className="console-section-title">
              环境变量
            </Typography.Title>
            <Table<Record<string, any>>
              size="small"
              pagination={false}
              rowKey={(row) => row.name}
              dataSource={envRows}
              columns={[
                { title: '名称', dataIndex: 'name' },
                { title: '值', render: (_value, row) => envValue(row) },
              ]}
              locale={{ emptyText: '未配置环境变量' }}
            />
          </section>
          <section className="console-section">
            <Typography.Title level={4} className="console-section-title">
              挂载卷
            </Typography.Title>
            <Table<{ name: string; mountPath: string; source: string; readOnly: string }>
              size="small"
              pagination={false}
              rowKey={(row) => `${row.name}-${row.mountPath}`}
              dataSource={mounts}
              columns={[
                { title: '卷', dataIndex: 'name' },
                { title: '挂载路径', dataIndex: 'mountPath' },
                { title: '来源', dataIndex: 'source' },
                { title: '只读', dataIndex: 'readOnly', width: 80 },
              ]}
              locale={{ emptyText: '未挂载存储卷' }}
            />
          </section>
          <section className="console-section">
            <Typography.Title level={4} className="console-section-title">
              健康探针
            </Typography.Title>
            <Table<{ type: string; method: string; target: string; timing: string }>
              size="small"
              pagination={false}
              rowKey={(row) => row.type}
              dataSource={probes}
              columns={[
                { title: '类型', dataIndex: 'type' },
                { title: '检查方式', dataIndex: 'method' },
                { title: '目标', dataIndex: 'target', ellipsis: true },
                { title: '参数', dataIndex: 'timing', ellipsis: true },
              ]}
              locale={{ emptyText: '未配置探针' }}
            />
          </section>
          <section className="console-section">
            <Space className="mb-3">
              <Typography.Title level={4} className="!mb-0">
                容器日志
              </Typography.Title>
              <Button size="small" onClick={() => void copyLogs()}>
                复制日志
              </Button>
              <Button
                size="small"
                icon={<ScrollText size={13} />}
                loading={logsQuery.isFetching}
                onClick={() => queryClient.invalidateQueries({ queryKey: ['container-logs'] }).then(() => logsQuery.refetch())}
              >
                刷新
              </Button>
            </Space>
            {logsQuery.isError ? <Alert className="mb-3" type="error" showIcon message={userFacingError(logsQuery.error)} /> : null}
            <pre className="console-code resource-log-output">{logsQuery.data ? formatPodLogs(logsQuery.data, true) : '暂无日志'}</pre>
          </section>
        </div>
      </section>
    </div>
  )
}
