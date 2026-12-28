import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Descriptions, Drawer, Empty, Form, Input, Select, Space, Tabs, Tag, Typography } from 'antd'
import { RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { exposureModes, workloadKinds } from '../domain/blueprint'
import type { AgentEnvContext } from '../domain/context'
import { errorMessage } from '../domain/helpers'
import type { ApplicationBlueprint, ApplicationVersion, BuildInput, PipelineRun, SealRequest, VersionInputs } from '../domain/types'
import { buildRequest, canBuildVersion, sealRequest } from '../domain/versions'

interface Props {
  app: Pick<ApplicationBlueprint, 'created_by' | 'id' | 'name' | 'display_name'>
  context: AgentEnvContext
  onClose: () => void
}

function versionKey({ app, context }: Props) {
  return ['agentenv', 'baseline', 'versions', context.scope.tenant, context.scope.project, context.currentUser, app.id]
}

function Digest({ value }: { value?: string }) {
  return value ? (
    <Typography.Text className="break-all font-mono" copyable>
      {value}
    </Typography.Text>
  ) : (
    <span>—</span>
  )
}

const stateNames: Record<string, string> = {
  queued: '排队中',
  pending: '等待中',
  running: '进行中',
  succeeded: '成功',
  failed: '失败',
  cancelled: '已取消',
  skipped: '已跳过',
  passed: '通过',
}
const stageNames: Record<string, string> = {
  git: '检出',
  build: '编译',
  test: '单测',
  verify_source: '源码复核',
  image_build: '打包推送',
  custom_script: '自定义脚本',
}
function Status({ state }: { state?: string }) {
  return (
    <Tag
      color={
        state === 'failed'
          ? 'error'
          : state === 'succeeded' || state === 'passed'
            ? 'success'
            : state === 'running'
              ? 'processing'
              : 'default'
      }
    >
      {state ? (stateNames[state] ?? state) : '未记录'}
    </Tag>
  )
}

function RunProgress({ run }: { run: PipelineRun }) {
  return (
    <div className="grid min-w-0 gap-2">
      <div>
        构建状态 <Status state={run.status} />
        <Digest value={run.id} />
      </div>
      {run.error_message && <Alert type="error" showIcon title={run.error_message} />}
      {(run.stages_status ?? []).map((row) => (
        <details key={String(row.component_name)} open={row.status === 'failed'} className="min-w-0">
          <summary className="cursor-pointer">
            <Status state={row.status} />
            {String(row.component_name)}{' '}
            {row.unit_test_status ? `· 单测 ${stateNames[String(row.unit_test_status)] ?? row.unit_test_status}` : ''}
          </summary>
          <div className="grid gap-1 py-2 pl-3">
            {row.image ? <Digest value={String(row.image)} /> : null}
            {row.stages?.map((step) => (
              <div key={String(step.container)} className="flex flex-wrap items-center gap-2 text-xs">
                <Status state={String(step.status)} />
                <strong>{stageNames[String(step.kind)] ?? String(step.id)}</strong>
                <span>{String(step.id)}</span>
                <span>
                  {String(step.started_at || '—')} → {String(step.finished_at || '—')}
                </span>
                <span>限时 {String(step.timeout_sec)} 秒</span>
                {step.reason ? <span>{String(step.reason)}</span> : null}
                {step.exit_code != null ? <span>退出码 {String(step.exit_code)}</span> : null}
              </div>
            ))}
          </div>
        </details>
      ))}
    </div>
  )
}

function newEvent() {
  return 'console-' + Array.from(crypto.getRandomValues(new Uint8Array(16)), (v) => v.toString(16).padStart(2, '0')).join('')
}

function BuildForm({
  props,
  inputs,
  versions,
  onSealed,
}: {
  props: Props
  inputs: VersionInputs
  versions: ApplicationVersion[]
  onSealed: (version: ApplicationVersion) => void
}) {
  const { context, app } = props
  const [base, setBase] = useState<string>()
  const [event, setEvent] = useState(newEvent)
  const [runID, setRunID] = useState('')
  const [lookup, setLookup] = useState('')
  const client = useQueryClient()
  const key = [...versionKey(props), 'build']
  const submit = useMutation({
    mutationFn: ({ entries }: { entries: BuildInput[] }) =>
      context.api.buildOnly(app.id, buildRequest(inputs, event, entries, Boolean(base))),
    onSuccess: (run) => {
      client.setQueryData([...key, run.id], run)
      setLookup(run.id)
      setRunID(run.id)
      setEvent(newEvent())
    },
  })
  const current = useQuery({
    queryKey: [...key, runID],
    queryFn: ({ signal }) => context.api.applicationBuild(app.id, runID, { signal }),
    enabled: Boolean(runID),
    retry: false,
    refetchInterval: (query) => (['queued', 'running'].includes(query.state.data?.status ?? '') ? 2500 : false),
  })
  const seal = useMutation({
    mutationFn: (payload: SealRequest) => context.api.sealApplicationVersion(app.id, payload),
    onSuccess: onSealed,
  })
  const run = current.data
  const sealed = versions.filter((v) => run && v.components?.some((c) => c.pipeline_run_id === run.id))
  const ready = run && sealRequest(inputs, run, base)
  const pending = submit.isPending || seal.isPending || Boolean(run && ['queued', 'running'].includes(run.status))
  const error = submit.error || current.error || seal.error
  return (
    <div className="grid min-w-0 gap-3">
      <Alert
        type="info"
        showIcon
        title="仅构建不会执行迁移或部署"
        description="所有选中组件成功后可手动封存。留空的组件从指定基础版本继承。"
      />
      <div className="text-xs">
        蓝图修订 <Digest value={inputs.blueprint_sha256} />
      </div>
      <Select
        aria-label="基础版本"
        placeholder="全量构建，或选择要继承的基础版本"
        allowClear
        value={base}
        disabled={pending}
        onChange={setBase}
        options={versions.map((v) => ({ label: `V${v.version_no} · ${v.id}`, value: v.id }))}
      />
      <Form
        layout="vertical"
        onFinish={(value) => {
          seal.reset()
          submit.mutate(value)
        }}
        disabled={pending}
        onValuesChange={() => {
          if (submit.isError) {
            setEvent(newEvent())
            submit.reset()
          }
        }}
      >
        {inputs.components.map((name, index) => (
          <div key={name} className="mb-3 grid min-w-0 gap-1">
            <Form.Item
              className="mb-0"
              name={['entries', index, 'commit_sha']}
              label={name}
              rules={[{ required: !base, message: '请输入完整提交 SHA' }]}
            >
              <Input className="font-mono" placeholder={base ? '留空继承基础版本' : '完整 Git 提交 SHA'} />
            </Form.Item>
            <details>
              <summary className="cursor-pointer text-xs text-ink-sub">绑定阶段 A 证据（可选）</summary>
              <div className="grid gap-2 pt-2 sm:grid-cols-2">
                <Form.Item
                  name={['entries', index, 'evidence_ids']}
                  label="归档 ID"
                  tooltip="选择同一次通过验证的 1 至 4 份归档。仅构建要求验证时工作树干净。"
                >
                  <Select mode="tags" tokenSeparators={[',', ' ']} maxCount={4} placeholder="输入归档 ID 后按回车" />
                </Form.Item>
                {(
                  [
                    ['source_sha256', '源码'],
                    ['suite_sha256', '套件'],
                    ['patch_sha256', '补丁'],
                  ] as const
                ).map(([field, label]) => (
                  <Form.Item key={field} name={['entries', index, field]} label={label + ' SHA-256'}>
                    <Input className="font-mono" />
                  </Form.Item>
                ))}
              </div>
            </details>
          </div>
        ))}
        <Button type="primary" htmlType="submit" loading={submit.isPending} disabled={pending || !inputs.components.length}>
          仅构建
        </Button>
      </Form>
      <Input.Search
        aria-label="构建运行 ID"
        disabled={pending}
        value={lookup}
        onChange={(e) => setLookup(e.target.value)}
        placeholder="输入构建运行 ID"
        enterButton="查看构建"
        onSearch={(id) => {
          if (!id.trim()) return
          submit.reset()
          seal.reset()
          if (id.trim() === runID) void current.refetch()
          else setRunID(id.trim())
        }}
      />
      {error ? (
        <Alert
          type="error"
          showIcon
          title={errorMessage(error)}
          action={current.error ? <Button onClick={() => void current.refetch()}>重试查询</Button> : undefined}
        />
      ) : null}
      {run && <RunProgress run={run} />}
      {sealed.length ? (
        <Space wrap>
          包含本次构建的版本{' '}
          {sealed.map((v) => (
            <Button type="link" key={v.id} onClick={() => onSealed(v)}>
              V{v.version_no} · {v.id}
            </Button>
          ))}
        </Space>
      ) : null}
      {run?.status === 'succeeded' && !ready && (
        <Alert type="warning" showIcon title="暂不能封存" description="请核对蓝图修订和构建回执。仅重建部分组件时需选择基础版本。" />
      )}
      {ready && (
        <div>
          <Button type="primary" loading={seal.isPending} disabled={pending || current.isError} onClick={() => seal.mutate(ready)}>
            封存版本
          </Button>
        </div>
      )}
    </div>
  )
}

function VersionDetail({ props, id }: { props: Props; id: string }) {
  const { app, context } = props
  const key = [...versionKey(props), id]
  const revision = useQuery({
    queryKey: [...key, 'detail'],
    queryFn: ({ signal }) => context.api.applicationVersion(app.id, id, { signal }),
    retry: false,
  })
  const admission = useQuery({
    queryKey: [...key, 'admission'],
    queryFn: ({ signal }) => context.api.versionAdmission(app.id, id, { signal }),
    retry: false,
    enabled: false,
  })
  const v = revision.data
  const gate = admission.data
  if (!v) return revision.error ? <Alert type="error" showIcon title={errorMessage(revision.error)} /> : <div>正在读取版本…</div>
  return (
    <div className="grid min-w-0 gap-3">
      <Space wrap>
        <Tag color={v.preview_only ? 'warning' : 'default'}>{v.preview_only ? '仅限同集群临时预览' : '已封存'}</Tag>
        <span>
          {v.source === 'external_ci' ? '外部 CI' : '内建构建'} · {v.created_by} · {v.created_at}
        </span>
        {canBuildVersion(context, app) ? (
          <Button size="small" loading={admission.isFetching} onClick={() => void admission.refetch()}>
            检查准入
          </Button>
        ) : null}
      </Space>
      {admission.error ? <Alert type="error" showIcon title={errorMessage(admission.error)} /> : null}
      {gate && !admission.isError && gate.version_id === id && gate.manifest_sha256 === v.manifest_sha256 && (
        <Alert
          type={gate.allowed ? 'success' : 'warning'}
          showIcon
          title={gate.allowed ? '准入检查通过' : '暂不可晋级'}
          description={
            <div>
              <div>{gate.checked_at} · 准入结果不代表发布审批。</div>
              {gate.checks?.map((check) => (
                <div key={check.component_name}>
                  {check.component_name} · {check.reason === 'passed' ? '通过' : check.reason}
                </div>
              ))}
            </div>
          }
        />
      )}
      <Descriptions column={1} size="small" bordered>
        <Descriptions.Item label="版本 ID">
          <Digest value={v.id} />
        </Descriptions.Item>
        {v.event_key ? (
          <Descriptions.Item label="CI 事件">
            <Digest value={v.event_key} />
          </Descriptions.Item>
        ) : null}
        {v.base_version_id && (
          <Descriptions.Item label="基础版本">
            <Digest value={v.base_version_id} />
          </Descriptions.Item>
        )}
        <Descriptions.Item label="蓝图 SHA-256">
          <Digest value={v.blueprint_sha256} />
        </Descriptions.Item>
        <Descriptions.Item label="清单 SHA-256">
          <Digest value={v.manifest_sha256} />
        </Descriptions.Item>
      </Descriptions>
      {v.components.map((c) => (
        <details key={c.component_name} className="min-w-0">
          <summary className="cursor-pointer">
            <strong>{c.component_name}</strong> · {workloadKinds[c.workload_kind]} · {exposureModes[c.exposure_mode]}
          </summary>
          <Descriptions className="mt-2" size="small" column={1} bordered>
            <Descriptions.Item label="提交">
              <Digest value={c.commit_sha} />
            </Descriptions.Item>
            <Descriptions.Item label="镜像">
              <Digest value={c.image_repo + '@' + c.image_digest} />
            </Descriptions.Item>
            {c.platforms.map((p) => (
              <Descriptions.Item
                key={p.manifest_digest + p.architecture}
                label={[p.os, p.architecture, p.variant].filter(Boolean).join('/')}
              >
                <div>
                  <Digest value={p.manifest_digest} />
                  {p.config_digest && (
                    <div>
                      配置 <Digest value={p.config_digest} />
                    </div>
                  )}
                </div>
              </Descriptions.Item>
            ))}
            <Descriptions.Item label="单测">
              <Status state={c.unit_test_status} />
            </Descriptions.Item>
            <Descriptions.Item label="阶段 A 归档">{c.evidence_ids?.join('、') || '未绑定'}</Descriptions.Item>
            {(
              [
                ['构建运行', c.pipeline_run_id],
                ['源码摘要', c.source_sha256],
                ['套件摘要', c.suite_sha256],
                ['补丁摘要', c.patch_sha256],
                ['脚本摘要', c.script_sha256],
                ['模板摘要', c.template_sha256],
              ] as const
            ).map(([label, value]) =>
              value ? (
                <Descriptions.Item key={label} label={label}>
                  <Digest value={value} />
                </Descriptions.Item>
              ) : null,
            )}
            {c.template && (
              <Descriptions.Item label="执行模板">
                <pre className="whitespace-pre-wrap break-all">{JSON.stringify(c.template, null, 2)}</pre>
              </Descriptions.Item>
            )}
          </Descriptions>
        </details>
      ))}
    </div>
  )
}

export function ApplicationVersions(props: Props) {
  const { app, context, onClose } = props
  const [tab, setTab] = useState('versions')
  const [selected, setSelected] = useState<string>()
  const owner = canBuildVersion(context, app)
  const versions = useQuery({
    queryKey: versionKey(props),
    queryFn: ({ signal }) => context.api.applicationVersions(app.id, { signal }),
    retry: false,
  })
  const inputs = useQuery({
    queryKey: [...versionKey(props), 'inputs'],
    queryFn: ({ signal }) => context.api.versionInputs(app.id, { signal }),
    enabled: owner && tab === 'build',
    retry: false,
  })
  const items = versions.data?.items ?? []
  const id = selected ?? items[0]?.id
  return (
    <Drawer open size="min(820px, 98vw)" onClose={onClose} title={`${app.display_name || app.name} · 构建与版本`} destroyOnHidden>
      {versions.error ? <Alert type="error" showIcon title={errorMessage(versions.error)} /> : null}
      <Tabs
        activeKey={tab}
        onChange={setTab}
        items={[
          {
            key: 'versions',
            label: '版本清单',
            children: (
              <div className="grid min-w-0 gap-3">
                <div className="flex min-w-0 gap-2">
                  <Select
                    aria-label="已封存版本"
                    className="min-w-0 flex-1"
                    placeholder="选择版本"
                    loading={versions.isFetching}
                    value={id}
                    onChange={setSelected}
                    options={items.map((v) => ({ label: `V${v.version_no} · ${v.created_at} · ${v.created_by}`, value: v.id }))}
                  />
                  <Button icon={<RefreshCw size={14} />} onClick={() => void versions.refetch()}>
                    刷新
                  </Button>
                </div>
                {id ? (
                  <VersionDetail props={props} id={id} />
                ) : !versions.isLoading && !versions.error ? (
                  <Empty description="暂无封存版本" />
                ) : null}
              </div>
            ),
          },
          ...(owner
            ? [
                {
                  key: 'build',
                  label: '仅构建',
                  children: inputs.data ? (
                    <BuildForm
                      props={props}
                      inputs={inputs.data}
                      versions={items}
                      onSealed={(v) => {
                        setSelected(v.id)
                        setTab('versions')
                        void versions.refetch()
                      }}
                    />
                  ) : inputs.error ? (
                    <Alert type="error" showIcon title={errorMessage(inputs.error)} />
                  ) : (
                    <div>正在读取蓝图修订…</div>
                  ),
                },
              ]
            : []),
        ]}
      />
    </Drawer>
  )
}
