import { msg, useMessage } from '@/shell/i18n/messages'
import { logSearchHref } from '@/domain/log-query'
import type { Context } from '@deepseek-ai/cordis'
import { useQuery } from '@tanstack/react-query'
import { findContainer, containerImports, commandPreview } from '@/domain/resource-detail'
import { Button, Descriptions, Space, Table, Tag, Typography, message } from 'antd'
import { RefreshCw, ScrollText, TerminalSquare } from 'lucide-react'
import { useState } from 'react'
import { resourceApi } from '@/api/resource'
import { containerPorts } from '@/domain/pod-containers'
import { PageHeader } from '@/shell/components/PageHeader'
import { ErrorState, StatusBadge } from '@/shell/components/feedback.tsx'
import { CodeBlock, Panel, PanelBody, Section, SectionTitle } from '@/shell/components/primitives.tsx'
import { statusLabel } from '@/domain/status-label'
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
    return `Secret ${ref.name}/${ref.key}${ref.optional ? msg('（可选）') : ''}`
  }
  if (valueFrom.configMapKeyRef) {
    const ref = record(valueFrom.configMapKeyRef)
    return `ConfigMap ${ref.name}/${ref.key}${ref.optional ? msg('（可选）') : ''}`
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
  return msg('其他卷')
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
  const msg = useMessage()

  const scope = useScopeState()

  const [logsOpen, setLogsOpen] = useState(false)
  const ready = scopeReady(scope, podDefinition)
  const podQuery = useQuery({
    queryKey: ['container-pod', scope.cluster, scope.namespace, podName],
    queryFn: () => resourceApi.get(podDefinition, resourceContext(scope, podName)),
    enabled: ready,
  })
  const pod = podQuery.data
  const {
    container,
    kind,
    status: containerStatus,
  } = findContainer(pod, containerName, new URLSearchParams(ctx.router.search).get('containerKind'))
  const imports = containerImports(container)
  const state = record(containerStatus?.state)
  const statusText = state.running
    ? msg('运行中 · {{0}}', formatDate(record(state.running).startedAt, true))
    : state.waiting
      ? msg('等待中{{0}}', record(state.waiting).reason ? ` · ${record(state.waiting).reason}` : '')
      : state.terminated
        ? msg('已退出{{0}}', record(state.terminated).reason ? ` · ${record(state.terminated).reason}` : '')
        : msg('未知')
  const logsQuery = useQuery({
    queryKey: ['container-logs', scope.cluster, scope.namespace, podName, pod?.metadata.uid, kind, containerName],
    queryFn: () => resourceApi.podLogs(scope.cluster, scope.namespace, podName, podLogQuery(containerName, 500)),
    enabled: ready && Boolean(container) && logsOpen,
  })
  const mounts: Array<{ name: string; mountPath: string; source: string; readOnly: string }> = (
    Array.isArray(container?.volumeMounts) ? container.volumeMounts : []
  ).map((mountValue: unknown) => {
    const mount = record(mountValue)
    return {
      name: asText(mount.name),
      mountPath: asText(mount.mountPath),
      source: pod ? volumeSource(pod, String(mount.name || '')) : '—',
      readOnly: mount.readOnly ? msg('是') : msg('否'),
    }
  })
  const probes: Array<{ type: string; method: string; target: string; timing: string }> = [
    probeRow(msg('存活探针'), container?.livenessProbe),
    probeRow(msg('就绪探针'), container?.readinessProbe),
    probeRow(msg('启动探针'), container?.startupProbe),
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
  const text = formatPodLogs(logsQuery.data, true)
  const canCopy = Boolean(text.trim()) && !logsQuery.isFetching && !logsQuery.isError
  const copyLogs = async () => {
    if (!canCopy) return
    try {
      await navigator.clipboard.writeText(text)
      void message.success(msg('已复制') + ' ' + logsQuery.data!.logs.length + (' ' + msg('行日志')))
    } catch {
      void message.warning(msg('复制失败，请手动选择日志内容'))
    }
  }

  return (
    <div>
      <PageHeader
        breadcrumbs={[msg('资源控制台'), 'Pods', podName, containerName]}
        title={containerName}
        description={msg('{{0}} · {{1}}容器详情', podName, msg(kind))}
        actions={
          <>
            <Button onClick={() => void ctx.router.navigate(scopedPath(ctx, `/control/pods/${encodeURIComponent(podName)}/info`))}>
              {msg('返回')}
            </Button>
            {ctx.actions.has('shell') ? (
              <Button
                type="primary"
                disabled={!container || Boolean(state.waiting || state.terminated)}
                title={state.waiting || state.terminated ? msg('容器未运行，无法连接终端') : undefined}
                icon={<TerminalSquare size={14} />}
                onClick={openShell}
              >
                {msg('打开终端')}
              </Button>
            ) : null}
          </>
        }
      />
      {podQuery.isError ? (
        <ErrorState title={msg('容器配置加载失败')} description={userFacingError(podQuery.error)} className="mb-4" />
      ) : null}
      {pod && !container && (
        <ErrorState
          title={msg('未找到该容器，Pod 可能已经重建')}
          description={msg('请返回 Pod 详情核对容器类型和名称。')}
          onRetry={() => void podQuery.refetch()}
        />
      )}
      {container && (
        <Panel>
          <PanelBody>
            <Space className="mb-3" wrap>
              <SectionTitle>{msg('容器配置')}</SectionTitle>
              <Tag>{asText(container?.image)}</Tag>
              <StatusBadge status={containerStatus?.ready ? 'Running' : 'NotReady'}>
                {statusLabel(containerStatus?.ready ? 'Running' : 'NotReady')}
              </StatusBadge>
            </Space>
            <Descriptions
              bordered
              size="small"
              column={{ xs: 1, md: 2 }}
              items={[
                { key: 'name', label: msg('容器名称'), children: containerName },
                { key: 'pod', label: msg('所在 Pod'), children: podName },
                { key: 'policy', label: msg('镜像拉取策略'), children: asText(container?.imagePullPolicy) },
                { key: 'restarts', label: msg('重启次数'), children: asText(containerStatus?.restartCount ?? 0) },
                { key: 'state', label: msg('运行状态'), children: statusText },
                { key: 'image-id', label: msg('镜像 ID'), children: asText(containerStatus?.imageID) },
                {
                  key: 'cpu',
                  label: msg('CPU 请求 / 限制'),
                  children: `${asText(record(record(container?.resources).requests).cpu)} / ${asText(record(record(container?.resources).limits).cpu)}`,
                },
                {
                  key: 'memory',
                  label: msg('内存请求 / 限制'),
                  children: `${asText(record(record(container?.resources).requests).memory)} / ${asText(record(record(container?.resources).limits).memory)}`,
                },
              ]}
            />
            {(() => {
              const ports = containerPorts(container)
              // The ports are what an operator checks before wiring a Service; an
              // empty table says the container declares none, which is itself an
              // answer and not a reason to hide the section.
              return (
                <Section title={msg('端口')} className="mt-4">
                  {ports.length ? (
                    <Table<Record<string, any>>
                      size="small"
                      pagination={false}
                      rowKey={(row) => `${row.name}-${row.port}-${row.protocol}`}
                      dataSource={ports}
                      columns={[
                        { title: msg('名称'), render: (_value, row) => row.name || '—' },
                        { title: msg('容器端口'), render: (_value, row) => row.port },
                        { title: msg('协议'), render: (_value, row) => row.protocol },
                        { title: msg('宿主端口'), render: (_value, row) => row.hostPort ?? '—' },
                      ]}
                    />
                  ) : (
                    <Typography.Text type="secondary">{msg('该容器没有声明端口。')}</Typography.Text>
                  )}
                </Section>
              )
            })()}
            <Section title={msg('启动命令')} className="mt-4">
              <CodeBlock>{commandPreview(container)}</CodeBlock>
            </Section>
            <Section title={msg('环境变量')} className="mt-4">
              <Table<Record<string, any>>
                size="small"
                pagination={false}
                rowKey={(row) => row.name}
                dataSource={envRows}
                columns={[
                  { title: msg('名称'), dataIndex: 'name' },
                  { title: msg('来源'), render: (_, row) => (row.valueFrom ? msg('单键或字段引用') : msg('直接值')) },
                  { title: msg('值'), render: (_value, row) => envValue(row) },
                ]}
                locale={{ emptyText: imports.length ? msg('无单独变量，见下方整组导入') : msg('未配置环境变量') }}
              />
              {imports.map((item, i) => (
                <p key={i}>
                  {msg('整组导入 ·')} {item.kind}{' '}
                  <Button
                    type="link"
                    onClick={() =>
                      void ctx.router.navigate(scopedPath(ctx, '/control/' + item.resource + '/' + encodeURIComponent(item.name) + '/info'))
                    }
                  >
                    {item.name}
                  </Button>{' '}
                  {msg('· 前缀')} {item.prefix || msg('无')} · {item.optional ? msg('可选') : msg('必需')}
                </p>
              ))}
            </Section>
            <Section title={msg('挂载卷')} className="mt-4">
              <Table<{ name: string; mountPath: string; source: string; readOnly: string }>
                size="small"
                pagination={false}
                rowKey={(row) => `${row.name}-${row.mountPath}`}
                dataSource={mounts}
                columns={[
                  { title: msg('卷'), dataIndex: 'name' },
                  { title: msg('挂载路径'), dataIndex: 'mountPath' },
                  { title: msg('来源'), dataIndex: 'source' },
                  { title: msg('只读'), dataIndex: 'readOnly', width: 80 },
                ]}
                locale={{ emptyText: msg('未挂载存储卷') }}
              />
            </Section>
            <Section title={msg('健康探针')} className="mt-4">
              <Table<{ type: string; method: string; target: string; timing: string }>
                size="small"
                pagination={false}
                rowKey={(row) => row.type}
                dataSource={probes}
                columns={[
                  { title: msg('类型'), dataIndex: 'type' },
                  { title: msg('检查方式'), dataIndex: 'method' },
                  { title: msg('目标'), dataIndex: 'target', ellipsis: true },
                  { title: msg('参数'), dataIndex: 'timing', ellipsis: true },
                ]}
                locale={{ emptyText: msg('未配置探针') }}
              />
            </Section>
            <Section
              title={msg('容器日志')}
              className="mt-4"
              extra={
                <>
                  <Button
                    size="small"
                    onClick={() => void ctx.router.navigate(logSearchHref(ctx.router.search, { pod: podName, container: containerName }))}
                  >
                    {msg('检索此容器日志')}
                  </Button>
                  <Button size="small" icon={<ScrollText size={13} />} onClick={() => setLogsOpen((value) => !value)}>
                    {logsOpen ? msg('收起日志') : msg('查看日志')}
                  </Button>
                  {logsOpen ? (
                    <>
                      <Button size="small" disabled={!canCopy} onClick={() => void copyLogs()}>
                        {msg('复制日志')}
                      </Button>
                      <Button
                        size="small"
                        icon={<RefreshCw size={13} />}
                        loading={logsQuery.isFetching}
                        onClick={() => void logsQuery.refetch()}
                      >
                        {msg('刷新')}
                      </Button>
                    </>
                  ) : null}
                </>
              }
            >
              {!logsOpen ? (
                <Typography.Text type="secondary">{msg('展开后加载该容器最近 500 行日志。')}</Typography.Text>
              ) : (
                <>
                  {logsQuery.isError ? (
                    <div className="mb-3">
                      <ErrorState title={msg('日志加载失败')} description={userFacingError(logsQuery.error)} />
                    </div>
                  ) : null}
                  <CodeBlock>{logsQuery.isLoading ? msg('正在加载日志…') : text || msg('暂无可复制的日志，请刷新重试。')}</CodeBlock>
                </>
              )}
            </Section>
          </PanelBody>
        </Panel>
      )}
    </div>
  )
}
