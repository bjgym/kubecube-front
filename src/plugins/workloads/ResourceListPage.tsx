import type { Context } from '@deepseek-ai/cordis'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Dropdown, Input, InputNumber, Modal, Space, Table, Tag, Typography, message } from 'antd'
import type { MenuProps, TableColumnsType } from 'antd'
import { Box, FileCode2, MoreHorizontal, Plus, RefreshCw, Search, TerminalSquare } from 'lucide-react'
import { useState } from 'react'
import { resourceApi } from '@/api/resource'
import { useResourceDefinition } from '@/api/resource-catalog'
import { getResourceConfig, valueForColumn, type ResourceConfig } from '@/config/resources'
import { PageHeader } from '@/shell/components/PageHeader'
import { StatusBadge } from '@/shell/components/StatusBadge'
import { useScopeState } from '@/shell/scope-service'
import type { PageProps } from '@/shell/ui-service'
import type { KubeResource, PaginationQuery } from '@/types/api'
import { formatDate } from '@/utils/format'
import { fromYAML, toYAML, validateYAML } from '@/utils/yaml'
import { containerNames, protectedSecret, record, resourceContext, scopeReady, scopedPath, userFacingError } from '../shared'
import { YamlEditorModal as YamlModal } from '../shared'

const PAGE_SIZES = [10, 20, 50, 100]

export function ResourceListPage({ ctx, config }: { ctx: Context; config: ResourceConfig }) {
  const scope = useScopeState()
  // The definition speaks the version the scope's own cluster serves, read
  // from the platform's resource catalogue rather than a literal baked at
  // build time — a beta-spelled resource lands right on an old cluster and
  // a removed one never gets asked of a new one.
  const clusterInfo = scope.clusters.find((c) => c.clusterName === scope.cluster)
  const effectiveConfig = useResourceDefinition(config, clusterInfo)
  const queryClient = useQueryClient()
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [pagination, setPagination] = useState<Pick<PaginationQuery, 'pageNum' | 'pageSize'>>({ pageNum: 1, pageSize: 10 })
  const [yamlOpen, setYamlOpen] = useState(false)
  const [yamlContent, setYamlContent] = useState('')
  const [yamlTarget, setYamlTarget] = useState<KubeResource>()
  const [yamlSaving, setYamlSaving] = useState(false)
  const [scaleOpen, setScaleOpen] = useState(false)
  const [scaleTarget, setScaleTarget] = useState<KubeResource>()
  const [replicas, setReplicas] = useState(1)
  const [scaleSaving, setScaleSaving] = useState(false)

  const ready = scopeReady(scope, config)
  const writeAllowed = ctx.scope.canWrite(config.key) || ctx.scope.canWrite(config.plural)
  const queryKey = ['resource-list', config.key, scope.cluster, scope.namespace, search, pagination.pageNum, pagination.pageSize]
  const listQuery = useQuery({
    queryKey,
    queryFn: () =>
      resourceApi.list(
        effectiveConfig,
        resourceContext(scope),
        {
          ...pagination,
          selector: search ? `metadata.name~${search}` : undefined,
          sortName: 'metadata.creationTimestamp',
          sortOrder: 'desc',
          sortFunc: 'time',
        },
        { silent: true },
      ),
    enabled: ready,
    placeholderData: keepPreviousData,
  })

  const deleteMutation = useMutation({
    mutationFn: (resource: KubeResource) => resourceApi.delete(config, resourceContext(scope, resource.metadata.name)),
    onSuccess: async (_result, resource) => {
      void message.success(`${resource.metadata.name} 已删除`)
      await queryClient.invalidateQueries({ queryKey: ['resource-list', config.key] })
    },
  })

  const restartMutation = useMutation({
    mutationFn: (resource: KubeResource) =>
      resourceApi.patch(
        config,
        resourceContext(scope, resource.metadata.name),
        {
          spec: {
            template: {
              metadata: {
                annotations: { 'kubectl.kubernetes.io/restartedAt': new Date().toISOString() },
              },
            },
          },
        },
        'merge',
      ),
    onSuccess: async (_result, resource) => {
      void message.success(`${resource.metadata.name} 已触发重建`)
      await queryClient.invalidateQueries({ queryKey: ['resource-list', config.key] })
    },
  })

  const evictMutation = useMutation({
    mutationFn: (resource: KubeResource) =>
      resourceApi.evictPod(scope.cluster, scope.namespace, resource.metadata.name, {
        apiVersion: 'policy/v1',
        kind: 'Eviction',
        metadata: { name: resource.metadata.name, namespace: scope.namespace },
      }),
    onSuccess: async (_result, resource) => {
      void message.success(`${resource.metadata.name} 的驱逐请求已提交`)
      await queryClient.invalidateQueries({ queryKey: ['resource-list', config.key] })
    },
  })

  const rows = listQuery.data?.items || []
  const total = listQuery.data?.total ?? rows.length

  const navigate = (path: string) => void ctx.router.navigate(scopedPath(ctx, path))
  const detailPath = (resource: KubeResource) => `/control/${config.key}/${encodeURIComponent(resource.metadata.name)}/info`

  const openYaml = async (resource: KubeResource) => {
    try {
      const loaded = await resourceApi.get(effectiveConfig, resourceContext(scope, resource.metadata.name))
      setYamlTarget(loaded)
      setYamlContent(toYAML(loaded))
      setYamlOpen(true)
    } catch (error) {
      void message.error(userFacingError(error))
    }
  }

  const saveYaml = async () => {
    const issue = validateYAML(yamlContent)
    if (issue) {
      void message.warning(issue)
      return
    }
    if (!yamlTarget) return
    setYamlSaving(true)
    try {
      await resourceApi.replace(effectiveConfig, resourceContext(scope, yamlTarget.metadata.name), fromYAML(yamlContent))
      void message.success('YAML 已保存并应用')
      setYamlOpen(false)
      await queryClient.invalidateQueries({ queryKey: ['resource-list', config.key] })
    } catch (error) {
      void message.error(userFacingError(error))
    } finally {
      setYamlSaving(false)
    }
  }

  const openScale = (resource: KubeResource) => {
    setScaleTarget(resource)
    setReplicas(Number(record(resource.spec).replicas ?? 1))
    setScaleOpen(true)
  }

  const saveScale = async () => {
    if (!scaleTarget || !Number.isInteger(replicas) || replicas < 0 || replicas > 1000) {
      void message.warning('副本数必须是 0-1000 的整数')
      return
    }
    setScaleSaving(true)
    try {
      await resourceApi.patch(config, resourceContext(scope, scaleTarget.metadata.name), { spec: { replicas } }, 'merge')
      void message.success(`副本数已调整为 ${replicas}`)
      setScaleOpen(false)
      await queryClient.invalidateQueries({ queryKey: ['resource-list', config.key] })
    } catch (error) {
      void message.error(userFacingError(error))
    } finally {
      setScaleSaving(false)
    }
  }

  const confirmDelete = (resource: KubeResource) => {
    if (protectedSecret(resource)) {
      void message.warning('默认镜像拉取 Secret 不能删除')
      return
    }
    Modal.confirm({
      title: '删除资源',
      content: `删除后无法恢复，确定删除 ${config.shortTitle} “${resource.metadata.name}” 吗？`,
      okText: '确认删除',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: () => deleteMutation.mutateAsync(resource),
    })
  }

  const confirmRestart = (resource: KubeResource) => {
    Modal.confirm({
      title: '重建工作负载',
      content: `将按滚动策略重建 ${resource.metadata.name} 的副本，是否继续？`,
      okText: '确认重建',
      cancelText: '取消',
      onOk: () => restartMutation.mutateAsync(resource),
    })
  }

  const confirmEvict = (resource: KubeResource) => {
    Modal.confirm({
      title: '驱逐 Pod',
      content: `驱逐会终止 Pod ${resource.metadata.name}，并由其控制器重建；确定继续吗？`,
      okText: '确认驱逐',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: () => evictMutation.mutateAsync(resource),
    })
  }

  const openTerminal = (resource: KubeResource) => {
    void ctx.actions.invoke('shell', {
      cluster: scope.cluster,
      namespace: scope.namespace,
      pod: resource.metadata.name,
      container: containerNames(resource)[0],
    })
  }

  const moreActions = (resource: KubeResource): MenuProps['items'] => [
    config.canRestart
      ? {
          key: 'restart',
          label: '滚动重启',
          disabled: !writeAllowed,
          onClick: () => confirmRestart(resource),
        }
      : null,
    config.key === 'deployments'
      ? {
          key: 'update-image',
          label: '滚动更新镜像',
          disabled: !writeAllowed,
          onClick: () => navigate(`/control/${config.key}/${encodeURIComponent(resource.metadata.name)}/updateImage`),
        }
      : null,
    config.key === 'pods'
      ? {
          key: 'logs',
          label: '查看日志',
          onClick: () => navigate(`/control/pods/${encodeURIComponent(resource.metadata.name)}/log`),
        }
      : null,
    config.key === 'pods'
      ? {
          key: 'evict',
          label: <span style={{ color: 'var(--color-danger)' }}>驱逐 Pod</span>,
          disabled: !writeAllowed,
          onClick: () => confirmEvict(resource),
        }
      : null,
    {
      key: 'delete',
      label: <span style={{ color: 'var(--color-danger)' }}>删除</span>,
      disabled: !writeAllowed || protectedSecret(resource),
      onClick: () => confirmDelete(resource),
    },
  ]

  const columns: TableColumnsType<KubeResource> = [
    ...config.columns.map((column) => ({
      title: column.label,
      key: column.prop,
      width: column.width,
      ellipsis: true,
      sorter: column.sortable,
      render: (_value: unknown, row: KubeResource) =>
        column.prop === 'metadata.name' ? (
          <Button type="link" className="!px-0" onClick={() => navigate(detailPath(row))}>
            <Space size={7}>
              <span className="console-name-icon">
                <Box size={14} />
              </span>
              <strong>{row.metadata.name}</strong>
            </Space>
          </Button>
        ) : column.kind === 'status' ? (
          <StatusBadge status={valueForColumn(row, column)} children={valueForColumn(row, column)} />
        ) : column.kind === 'date' ? (
          formatDate(valueForColumn(row, column))
        ) : (
          valueForColumn(row, column)
        ),
    })),
    {
      title: '操作',
      key: 'actions',
      fixed: 'right',
      width: config.canScale || config.key === 'pods' ? 230 : 178,
      align: 'right',
      render: (_value, resource) => (
        <Space size={2} wrap>
          <Button type="link" size="small" onClick={() => navigate(detailPath(resource))}>
            详情
          </Button>
          {config.canEdit ? (
            <Button
              type="link"
              size="small"
              disabled={!writeAllowed}
              onClick={() => navigate(`/control/${config.key}/${encodeURIComponent(resource.metadata.name)}/edit`)}
            >
              设置
            </Button>
          ) : null}
          <Button
            type="link"
            size="small"
            icon={<FileCode2 size={13} />}
            aria-label={`${resource.metadata.name} YAML`}
            onClick={() => void openYaml(resource)}
          >
            YAML
          </Button>
          {config.canScale ? (
            <Button
              type="link"
              size="small"
              disabled={!writeAllowed}
              aria-label={`${resource.metadata.name} 调整副本数`}
              onClick={() => openScale(resource)}
            >
              副本数
            </Button>
          ) : null}
          {config.key === 'pods' && ctx.actions.has('shell') ? (
            <Button type="link" size="small" icon={<TerminalSquare size={13} />} onClick={() => openTerminal(resource)}>
              终端
            </Button>
          ) : null}
          <Dropdown trigger={['click']} menu={{ items: moreActions(resource) }}>
            <Button type="text" size="small" aria-label={`${resource.metadata.name} 更多操作`}>
              <MoreHorizontal size={15} />
            </Button>
          </Dropdown>
        </Space>
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        breadcrumbs={['资源控制台', scope.namespace || '未选择空间']}
        title={config.title}
        description={config.description}
        actions={
          <>
            <Button
              icon={<FileCode2 size={14} />}
              disabled={!ctx.actions.has('yaml') || !scope.cluster}
              onClick={() => void ctx.actions.invoke('yaml')}
            >
              YAML 编排
            </Button>
            <Button icon={<RefreshCw size={14} />} loading={listQuery.isFetching} onClick={() => void listQuery.refetch()}>
              刷新
            </Button>
            {config.canCreate ? (
              <Button
                type="primary"
                icon={<Plus size={14} />}
                disabled={!writeAllowed}
                onClick={() => navigate(`/control/${config.key}/create`)}
              >
                {config.createLabel || `创建${config.shortTitle}`}
              </Button>
            ) : null}
          </>
        }
      />
      {!ready ? (
        <Alert className="mb-4" type="warning" showIcon message={scope.cluster ? '请选择一个空间后再加载资源' : '请先选择集群和空间'} />
      ) : null}
      {listQuery.isError ? (
        <Alert
          className="mb-4"
          type="error"
          showIcon
          message="资源刷新失败，当前仍显示上次成功加载的数据。"
          description={userFacingError(listQuery.error)}
        />
      ) : null}
      <section className="console-panel">
        <div className="console-toolbar">
          <div className="console-toolbar-left">
            <Input
              allowClear
              className="console-search"
              prefix={<Search size={14} />}
              placeholder="按名称搜索…"
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              onPressEnter={() => {
                setSearch(searchInput.trim())
                setPagination((current) => ({ ...current, pageNum: 1 }))
              }}
            />
            <Button
              onClick={() => {
                setSearch(searchInput.trim())
                setPagination((current) => ({ ...current, pageNum: 1 }))
              }}
            >
              搜索
            </Button>
            {search ? <Typography.Text type="secondary">筛选结果 {total} 项</Typography.Text> : null}
          </div>
          <div className="console-toolbar-right">
            {!writeAllowed ? <Tag>只读权限</Tag> : null}
            <Typography.Text type="secondary">共 {total} 项</Typography.Text>
          </div>
        </div>
        <Table<KubeResource>
          rowKey={(row) => row.metadata.uid || row.metadata.name}
          loading={listQuery.isLoading}
          columns={columns}
          dataSource={rows}
          scroll={{ x: 900 }}
          pagination={{
            current: pagination.pageNum,
            pageSize: pagination.pageSize,
            total,
            pageSizeOptions: PAGE_SIZES,
            showSizeChanger: true,
            onChange: (pageNum, pageSize) => setPagination({ pageNum, pageSize }),
          }}
          locale={{
            emptyText: listQuery.isError ? '资源加载失败，请检查连接后重试' : search ? '没有匹配的资源' : `暂无${config.shortTitle}`,
          }}
        />
      </section>

      <YamlModal
        ctx={ctx}
        open={yamlOpen}
        title={`${yamlTarget?.metadata.name || ''} · YAML`}
        value={yamlContent}
        readOnly={config.key === 'pods' || !writeAllowed}
        submitting={yamlSaving}
        onChange={setYamlContent}
        onCancel={() => setYamlOpen(false)}
        onSubmit={saveYaml}
      />

      <Modal
        open={scaleOpen}
        title="调整副本数"
        okText="确认调整"
        cancelText="取消"
        confirmLoading={scaleSaving}
        onCancel={() => setScaleOpen(false)}
        onOk={() => void saveScale()}
      >
        <Typography.Paragraph type="secondary">
          为 <strong>{scaleTarget?.metadata.name}</strong> 设置期望副本数。
        </Typography.Paragraph>
        <InputNumber min={0} max={1000} value={replicas} onChange={(value) => setReplicas(Number(value ?? 0))} />
      </Modal>
    </div>
  )
}

export function WorkloadListContribution({ ctx, params }: { ctx: Context; params: PageProps['params'] }) {
  const config = getResourceConfig(params.workload || '')
  if (!config) {
    return (
      <Alert type="error" showIcon message="未知资源类型" description={`/control/${params.workload || ''}/list 没有对应的资源定义。`} />
    )
  }
  return <ResourceListPage ctx={ctx} config={config} />
}
