import { Alert, Button, Checkbox, Collapse, Input, Popconfirm, Space, Tag, Typography } from 'antd'
import { ArrowLeft, Download, FlaskConical, ShieldCheck } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { Section } from '@/shell/components/primitives.tsx'
import { previewFromError, writeResponseFromError, type ApiClient } from './domain/api'
import { normalizeWriteResponse, previewFromImpact } from './domain/normalize'
import { classifyFailure, type FailureInfo } from './domain/reasons'
import { draftFromObject, draftToCandidate, emptyDraft, parseCandidateJson, validateDraft, type PolicyDraft } from './domain/policy-form'
import { canPreviewAgain, describeWriteOutcome, previewBlockReasons } from './domain/write-state'
import type {
  Coverage,
  ImpactRequest,
  ImpactResponse,
  Operation,
  PolicyDetail,
  PolicyListItem,
  PolicyRef,
  WriteResponse,
} from './domain/types'
import { ImpactPreview } from './components/ImpactPreview'
import { PolicyReach, PolicySummary, TargetList } from './components/PolicyReader'
import { PolicyForm } from './components/PolicyForm'
import { StateBlock } from './components/StateBlock'
import { WriteResultPanel } from './components/WriteResultPanel'

export interface EditorLaunch {
  mode: Operation
  namespace: string
  name?: string
  listItem?: PolicyListItem
}

interface EditorProps {
  api: ApiClient
  cluster: string
  launch: EditorLaunch | null
  active: boolean
  readOnly: boolean
  onBack: () => void
  onCoverage?: (coverage: Coverage) => void
  onInspect: (ref: PolicyRef) => void
  onReviewPath?: () => void
  onWriting?: (writing: boolean) => void
}

export function EditorView(props: EditorProps) {
  const { api, cluster, launch, onBack } = props
  const [revision, setRevision] = useState(0)
  const detail = useQuery({
    queryKey: ['netmgmt', 'editor-detail', cluster, launch?.namespace, launch?.name],
    queryFn: ({ signal }) => api.getPolicy(cluster, launch!.namespace, launch!.name!, signal),
    enabled: Boolean(launch && launch.mode !== 'create' && launch.name),
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    gcTime: 0,
  })
  if (!launch) return <Button onClick={onBack}>从策略列表选择操作</Button>
  return (
    <>
      {detail.isError && !detail.data ? <Button onClick={onBack}>返回策略列表</Button> : null}
      <StateBlock
        loading={detail.isLoading}
        error={!detail.data && detail.error ? classifyFailure(detail.error) : null}
        minHeight={260}
        onRetry={() => void detail.refetch()}
      >
        {launch.mode === 'create' || detail.data ? (
          <EditorSession
            key={JSON.stringify([cluster, launch.mode, launch.namespace, launch.name, revision])}
            {...props}
            launch={launch}
            initial={detail.data ?? null}
            onReload={async () => {
              const latest = await detail.refetch()
              if (latest.isSuccess) setRevision((value) => value + 1)
            }}
          />
        ) : null}
      </StateBlock>
      {detail.data && detail.isError ? (
        <Alert type="warning" showIcon title="未能重新加载策略，原草稿已保留。" description={classifyFailure(detail.error).message} />
      ) : null}
    </>
  )
}

interface Review {
  request: ImpactRequest
  response: ImpactResponse
  stale: boolean
}

function downloadReview(cluster: string, review: Review) {
  const { request, response } = review
  const { namespace, name } = request.target
  const record = {
    exportedAt: new Date().toISOString(),
    cluster,
    operation: request.operation,
    target: request.target,
    preview: previewFromImpact(response),
    targetObject: response.targetObject,
    commitObject: response.commitObject,
    impact: response.impact,
  }
  const url = URL.createObjectURL(new Blob([JSON.stringify(record, null, 2)], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = `${namespace}-${name}-${request.operation}-preview.json`
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const labels = { create: '创建', update: '更新', delete: '删除' }

function EditorSession({
  api,
  cluster,
  launch,
  initial,
  active,
  readOnly,
  onBack,
  onCoverage,
  onInspect,
  onReviewPath,
  onWriting,
  onReload,
}: EditorProps & { launch: EditorLaunch; initial: PolicyDetail | null; onReload: () => Promise<void> }) {
  const { mode, namespace } = launch
  // Keep the initial identity and draft together. A background refetch must not rebase the draft.
  const [target] = useState(initial)
  const [parsed] = useState(() => (target ? draftFromObject(target.object, namespace) : null))
  const [draft, setDraft] = useState<PolicyDraft>(() => parsed?.draft ?? emptyDraft(namespace))
  const [raw, setRaw] = useState<string | null>(() =>
    parsed?.unrepresentable.length && target ? JSON.stringify(target.object, null, 2) : null,
  )
  const [errors, setErrors] = useState<string[]>([])
  const [review, setReview] = useState<Review | null>(null)
  const [failure, setFailure] = useState<FailureInfo | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [previewing, setPreviewing] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [writing, setWriting] = useState(false)
  const [result, setResult] = useState<WriteResponse | null>(null)
  const previewPanel = useRef<HTMLDivElement>(null)
  const editorPanel = useRef<HTMLElement>(null)
  useEffect(() => {
    if (result) editorPanel.current?.scrollIntoView?.({ block: 'start' })
    else if (review && !review.stale) previewPanel.current?.scrollIntoView?.({ block: 'start' })
  }, [review, result])
  const pending = useRef<AbortController | null>(null)
  const rawCandidate = raw !== null ? parseCandidateJson(raw, launch) : null
  const candidate =
    mode === 'delete' ? null : rawCandidate ? ('candidate' in rawCandidate ? rawCandidate.candidate : null) : draftToCandidate(draft)
  const name =
    mode !== 'create' ? launch.name : rawCandidate ? ('target' in rawCandidate ? rawCandidate.target.name : '') : draft.name.trim()
  const busy = previewing || writing
  const disabled = busy || !active || readOnly

  useEffect(() => {
    if (!active) pending.current?.abort()
    return () => pending.current?.abort()
  }, [active])
  if (!active && review && !review.stale && !result && !writing) setReview({ ...review, stale: true })
  const coverage = active && !review?.stale ? review?.response.coverage : undefined
  useEffect(() => {
    if (coverage) onCoverage?.(coverage)
  }, [coverage, onCoverage])

  const invalidate = () => {
    setErrors([])
    setFailure(null)
    setConfirmDelete(false)
    setReview((previous) => (previous ? { ...previous, stale: true } : null))
  }
  const toForm = () => {
    if (!rawCandidate) return
    if ('error' in rawCandidate) {
      setErrors([rawCandidate.error])
      return
    }
    const converted = draftFromObject(rawCandidate.candidate, namespace)
    if (converted.unrepresentable.length) {
      setErrors([`表单无法保留 ${converted.unrepresentable.join('、')}，请继续使用 JSON 模式。`])
      return
    }
    invalidate()
    setDraft(converted.draft)
    setRaw(null)
  }

  const runPreview = async () => {
    if (disabled) return
    invalidate()
    if (mode !== 'delete') {
      const issues = rawCandidate ? ('error' in rawCandidate ? [rawCandidate.error] : []) : validateDraft(draft)
      if (issues.length) {
        setErrors(issues)
        return
      }
    }
    if (!name) return
    const request: ImpactRequest = {
      scope: 'cluster',
      operation: mode,
      target: { namespace, name },
      candidate,
      editorTargetUID: target?.targetUID ?? '',
      editorTargetResourceVersion: target?.targetResourceVersion ?? '',
    }
    const controller = new AbortController()
    pending.current = controller
    setPreviewing(true)
    setReview(null)
    try {
      const response = await api.impact(cluster, request, controller.signal)
      if (!controller.signal.aborted) setReview({ request, response, stale: false })
    } catch (error) {
      if (!controller.signal.aborted) {
        const response = previewFromError(error)
        if (response) setReview({ request, response, stale: true })
        setFailure(classifyFailure(error))
      }
    } finally {
      pending.current = null
      setPreviewing(false)
    }
  }

  const blocks = review ? previewBlockReasons(review.response, review.request) : []
  const canWrite = review && !review.stale && !failure && !disabled && !result && !blocks.length && (mode !== 'delete' || confirmDelete)
  const runWrite = async () => {
    if (!review || !canWrite) return
    const { response, request } = review
    const { namespace, name } = request.target
    setWriting(true)
    onWriting?.(true)
    try {
      // Submit the exact document sent to the successful preview, never a later draft.
      if (mode === 'delete') setResult(await api.deletePolicy(cluster, namespace, name, response))
      else if (request.candidate)
        setResult(
          mode === 'create'
            ? await api.createPolicy(cluster, namespace, request.candidate, response)
            : await api.updatePolicy(cluster, namespace, name, request.candidate, response),
        )
    } catch (error) {
      const outcome = writeResponseFromError(error)
      const problem = classifyFailure(error)
      const fresh = previewFromError(error)
      setFailure(problem)
      setConfirmDelete(false)
      if (outcome) setResult(outcome)
      else if (
        problem.kind === 'network' ||
        problem.kind === 'unknown' ||
        problem.reason === 'UPSTREAM_HEADER_INVALID' ||
        problem.reason === 'ADMISSION_MISMATCH'
      ) {
        setResult(
          normalizeWriteResponse({
            target: { cluster, namespace, name },
            writeState: 'unknown',
            deletionState: mode === 'delete' ? 'unknown' : 'not-applicable',
          }),
        )
      } else setReview({ ...review, response: fresh ?? response, stale: true })
    } finally {
      setWriting(false)
      onWriting?.(false)
    }
  }
  const download = review ? (
    <Button size="small" icon={<Download size={14} />} onClick={() => downloadReview(cluster, review)}>
      {mode === 'create' ? '导出变更记录' : '导出回滚材料'}
    </Button>
  ) : null
  const edited = mode === 'delete' ? target?.object : candidate
  return (
    <section ref={editorPanel} className="grid min-w-0 scroll-mt-4 grid-cols-1 gap-4" data-testid="editor-view">
      <div className="flex flex-wrap items-center gap-2">
        <Popconfirm
          disabled={!dirty || !!result}
          title="放弃当前草稿？"
          description="如需保留草稿，可通过上方视图切换到策略列表。"
          okText="放弃并返回"
          okButtonProps={{ danger: true }}
          cancelText="继续编辑"
          onConfirm={onBack}
        >
          <Button size="small" disabled={writing} icon={<ArrowLeft size={14} />} onClick={dirty && !result ? undefined : onBack}>
            返回策略列表
          </Button>
        </Popconfirm>
        <Typography.Text strong>{labels[mode]}网络策略</Typography.Text>
        <Tag>
          {namespace}
          {name ? `/${name}` : ''}
        </Tag>
        {target?.targetResourceVersion ? <Tag>原版本 {target.targetResourceVersion}</Tag> : null}
      </div>
      {readOnly ? <Alert type="warning" showIcon title="命名空间视图只读，请在集群视图中操作。" /> : null}
      {result && review ? (
        <WriteResultPanel
          response={result}
          operation={mode}
          actions={
            <>
              {result.deletionState !== 'deleted' ? (
                <Button type="primary" onClick={() => onInspect(review.request.target)}>
                  重新读取策略
                </Button>
              ) : null}
              {onReviewPath ? <Button onClick={onReviewPath}>复核原连通路径</Button> : null}
              {download}
              {canPreviewAgain(describeWriteOutcome(result, mode)) ? (
                <Button
                  onClick={() => {
                    invalidate()
                    setResult(null)
                    setReview(null)
                  }}
                >
                  返回编辑
                </Button>
              ) : null}
            </>
          }
        />
      ) : (
        <>
          {mode === 'delete' ? (
            <Alert
              type="warning"
              showIcon
              title={`删除 ${namespace}/${name} 后无法自动恢复`}
              description="删除策略可能使原本隔离的 Pod 对外开放，也可能移除其他服务依赖的访问许可。请预览后保存回滚材料。"
            />
          ) : (
            <>
              <Space wrap>
                <Button size="small" disabled={disabled || raw === null} type={raw === null ? 'primary' : 'default'} onClick={toForm}>
                  表单模式
                </Button>
                <Button
                  size="small"
                  disabled={disabled || raw !== null}
                  type={raw !== null ? 'primary' : 'default'}
                  onClick={() => {
                    invalidate()
                    setRaw(JSON.stringify(candidate, null, 2))
                  }}
                >
                  JSON 模式
                </Button>
              </Space>
              {raw !== null ? (
                <Section
                  title="策略 JSON"
                  description={`目标命名空间为 ${namespace}，未填写 metadata.namespace 时自动补全。`}
                  className="grid gap-2"
                >
                  {parsed?.unrepresentable.length ? (
                    <Alert
                      type="info"
                      showIcon
                      title="已使用 JSON 保留表单无法表示的字段"
                      description={parsed.unrepresentable.join('、')}
                    />
                  ) : null}
                  <Input.TextArea
                    rows={16}
                    spellCheck={false}
                    aria-label="NetworkPolicy JSON"
                    className="font-mono"
                    value={raw}
                    disabled={disabled}
                    onChange={(event) => {
                      invalidate()
                      setDirty(true)
                      setRaw(event.target.value)
                    }}
                  />
                </Section>
              ) : (
                <PolicyForm
                  draft={draft}
                  mode={mode}
                  disabled={disabled}
                  onChange={(next) => {
                    invalidate()
                    setDirty(true)
                    setDraft(next)
                  }}
                />
              )}
            </>
          )}
          {edited ? (
            <Section title={mode === 'delete' ? '将删除的规则' : '当前规则摘要'}>
              <PolicyReach object={edited} cluster={cluster} namespace={namespace} />
              <PolicySummary object={edited} />
              <Collapse
                size="small"
                destroyOnHidden
                items={[
                  {
                    key: 'matches',
                    label: '查看当前匹配的 Pod 与其他适用策略',
                    children: <TargetList object={edited} cluster={cluster} namespace={namespace} onInspect={onInspect} />,
                  },
                ]}
              />
            </Section>
          ) : null}
          {errors.length ? (
            <Alert
              type="warning"
              showIcon
              title="请检查以下内容"
              description={
                <ul className="m-0 pl-5">
                  {errors.map((error, i) => (
                    <li key={i}>{error}</li>
                  ))}
                </ul>
              }
            />
          ) : null}
          {failure ? (
            <Alert
              type="warning"
              showIcon
              title={failure.title}
              description={failure.message}
              action={
                failure.requiresReload && name ? (
                  <Space wrap>
                    <Button size="small" onClick={() => onInspect({ namespace, name })}>
                      读取最新策略
                    </Button>
                    {mode !== 'create' ? (
                      <Popconfirm
                        title={`按最新版本重新加载 ${namespace}/${name}？`}
                        description="将清除当前草稿和预览。"
                        okText="重新加载"
                        cancelText="保留草稿"
                        onConfirm={onReload}
                      >
                        <Button size="small" disabled={disabled}>
                          按最新版重置
                        </Button>
                      </Popconfirm>
                    ) : null}
                  </Space>
                ) : undefined
              }
            />
          ) : null}
          <Space wrap>
            <Button
              type="primary"
              icon={<FlaskConical size={14} />}
              loading={previewing}
              disabled={readOnly || writing || !active}
              onClick={() => void runPreview()}
            >
              预览影响
            </Button>
            <Typography.Text type="secondary">先模拟提交并分析整个集群，此步不会保存变更。</Typography.Text>
          </Space>
          {review ? (
            <div ref={previewPanel} className="min-w-0 scroll-mt-4">
              <Section title="影响预览" extra={download} className="grid min-w-0 grid-cols-1 gap-3">
                <ImpactPreview preview={review.response} stale={review.stale} blocks={blocks} />
                {review.request.candidate && !review.stale ? (
                  <PolicyReach object={review.request.candidate} cluster={cluster} namespace={namespace} />
                ) : null}
                {mode === 'delete' ? (
                  <Checkbox
                    checked={confirmDelete && !review.stale}
                    disabled={disabled || review.stale || !!blocks.length}
                    onChange={(event) => setConfirmDelete(event.target.checked)}
                  >
                    我已保存变更前对象，并确认删除 {namespace}/{name}
                  </Checkbox>
                ) : null}
                <Space wrap>
                  <Button
                    type="primary"
                    danger={mode === 'delete'}
                    icon={<ShieldCheck size={14} />}
                    disabled={!canWrite}
                    loading={writing}
                    onClick={() => void runWrite()}
                  >
                    确认{labels[mode]}策略
                  </Button>
                  <Typography.Text type="secondary">
                    {cluster} / {review.request.target.namespace} / {review.request.target.name}
                  </Typography.Text>
                </Space>
              </Section>
            </div>
          ) : null}
        </>
      )}
    </section>
  )
}
