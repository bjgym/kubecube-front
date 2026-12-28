import { useMessage } from '@/shell/i18n/messages'
import { Alert, Button, Checkbox, Collapse, Input, Modal, Popconfirm, Space, Tag, Typography } from 'antd'
import { ArrowLeft, Download, FlaskConical, ShieldCheck } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { Section } from '@/shell/components/primitives.tsx'
import { previewFromError, writeResponseFromError, type ApiClient } from './domain/api'
import { nodeId } from './domain/paths'
import { normalizeWriteResponse, previewFromImpact } from './domain/normalize'
import { classifyFailure, type FailureInfo } from './domain/reasons'
import { draftFromObject, draftToCandidate, emptyDraft, parseCandidateJson, validateDraft, type PolicyDraft } from './domain/policy-form'
import { interruptionCount, canPreviewAgain, describeWriteOutcome, previewBlockReasons } from './domain/write-state'
import type {
  Coverage,
  DiagnosisSeed,
  ImpactRequest,
  ImpactResponse,
  Operation,
  PolicyDetail,
  PolicyListItem,
  PolicyRef,
  WriteResponse,
} from './domain/types'
import { JsonBlock } from './components/JsonBlock'
import { ImpactPreview } from './components/ImpactPreview'
import { PolicyReach, PolicySummary, TargetList } from './components/PolicyReader'
import { usePolicyWizard } from './usePolicyWizard'
import { PolicyWizard } from './components/PolicyWizard'
import { PolicyForm } from './components/PolicyForm'
import { StateBlock } from './components/StateBlock'
import { WriteResultPanel } from './components/WriteResultPanel'

export interface EditorLaunch {
  mode: Operation
  namespace: string
  name?: string
  listItem?: PolicyListItem
  seed?: DiagnosisSeed
  direction?: 'ingress' | 'egress'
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
  onReviewSeed?: (seed: DiagnosisSeed) => void
  onDirtyChange?: (dirty: boolean) => void
  onWriting?: (writing: boolean) => void
}

export function EditorView(props: EditorProps) {
  const msg = useMessage()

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
  if (!launch) return <Button onClick={onBack}>{msg('从策略列表选择操作')}</Button>
  return (
    <>
      {detail.isError && !detail.data ? <Button onClick={onBack}>{msg('返回策略列表')}</Button> : null}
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
        <Alert
          type="warning"
          showIcon
          title={msg('未能重新加载策略，原草稿已保留。')}
          description={classifyFailure(detail.error).message}
        />
      ) : null}
    </>
  )
}

interface Review {
  request: ImpactRequest
  response: ImpactResponse
  stale: boolean
  seed?: DiagnosisSeed
}

function reviewRecord(cluster: string, review: Review) {
  const { request, response } = review
  return {
    exportedAt: new Date().toISOString(),
    cluster,
    operation: request.operation,
    target: request.target,
    preview: previewFromImpact(response),
    targetObject: response.targetObject,
    commitObject: response.commitObject,
    impact: response.impact,
    coverage: response.coverage,
    admission: response.admission,
    stale: review.stale,
  }
}

function downloadReview(cluster: string, review: Review) {
  const { request } = review
  const { namespace, name } = request.target
  const record = reviewRecord(cluster, review)
  const url = URL.createObjectURL(new Blob([JSON.stringify(record, null, 2)], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = `${namespace}-${name}-${request.operation}-preview.json`
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}

const labels = {
  create: { title: '创建网络策略', preview: '创建前预览', submit: '确认创建策略' },
  update: { title: '更新网络策略', preview: '更新前预览', submit: '确认更新策略' },
  delete: { title: '删除网络策略', preview: '删除前预览', submit: '确认删除策略' },
}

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
  onReviewSeed,
  onDirtyChange,
  onWriting,
  onReload,
}: EditorProps & { launch: EditorLaunch; initial: PolicyDetail | null; onReload: () => Promise<void> }) {
  const msg = useMessage()

  const { namespace } = launch
  // Keep the initial identity and draft together. A background refetch must not rebase the draft.
  const [original] = useState(initial)
  const [parsed] = useState(() => (original ? draftFromObject(original.object, namespace) : null))
  const [guided, setGuided] = useState(launch.mode === 'create')
  const [expertEdits, setExpertEdits] = useState(false)
  const [draft, setDraft] = useState<PolicyDraft>(() => parsed?.draft ?? emptyDraft(namespace))
  const [raw, setRaw] = useState<string | null>(() =>
    parsed?.unrepresentable.length && original ? JSON.stringify(original.object, null, 2) : null,
  )
  const [errors, setErrors] = useState<string[]>([])
  const [review, setReview] = useState<Review | null>(null)
  const [recordText, setRecordText] = useState('')
  const [failure, setFailure] = useState<FailureInfo | null>(null)
  const [confirmed, setConfirmed] = useState(false)
  const [previewing, setPreviewing] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [writing, setWriting] = useState(false)
  const [result, setResult] = useState<WriteResponse | null>(null)
  const wizard = usePolicyWizard(api, cluster, launch, active && guided && !result)
  const replacing = guided && !!wizard.values.replace
  const target = replacing ? wizard.selection?.policy : undefined
  const mode = replacing ? 'update' : launch.mode
  const currentDraft = guided ? wizard.plan.draft : draft
  const unsaved = dirty && (!result || result.writeState === 'not-written')
  useEffect(() => {
    onDirtyChange?.(unsaved)
  }, [onDirtyChange, unsaved])
  const previewPanel = useRef<HTMLDivElement>(null)
  const editorPanel = useRef<HTMLElement>(null)
  useEffect(() => {
    if (result) editorPanel.current?.scrollIntoView?.({ block: 'start' })
    else if (review && !review.stale) previewPanel.current?.scrollIntoView?.({ block: 'start' })
  }, [review, result])
  const pending = useRef<AbortController | null>(null)
  const rawCandidate = raw !== null ? parseCandidateJson(raw, launch) : null
  const candidate =
    mode === 'delete'
      ? null
      : replacing
        ? wizard.candidate
        : rawCandidate
          ? 'candidate' in rawCandidate
            ? rawCandidate.candidate
            : null
          : draftToCandidate(currentDraft)
  const name = replacing
    ? target?.name
    : mode !== 'create'
      ? launch.name
      : rawCandidate
        ? 'target' in rawCandidate
          ? rawCandidate.target.name
          : ''
        : currentDraft.name.trim()
  const busy = previewing || writing
  const disabled = busy || !active || readOnly
  const expertBlocked = guided && !wizard.canTransfer
  const previewBlocked = guided && (wizard.blocked || !!wizard.duplicate)
  const version = target?.resourceVersion ?? original?.targetResourceVersion ?? ''
  const uid = target?.uid ?? original?.targetUID ?? ''

  useEffect(() => {
    if (!active) pending.current?.abort()
    return () => pending.current?.abort()
  }, [active])
  // A refresh can change the labels used for a generated selector without an input event.
  if (
    review &&
    !review.stale &&
    !result &&
    !writing &&
    (!active ||
      (guided &&
        (wizard.stale ||
          wizard.unavailable ||
          review.request.editorTargetResourceVersion !== version ||
          JSON.stringify(candidate) !== JSON.stringify(review.request.candidate))))
  )
    setReview({ ...review, stale: true })
  const coverage = active && !review?.stale ? review?.response.coverage : undefined
  useEffect(() => {
    if (coverage) onCoverage?.(coverage)
  }, [coverage, onCoverage])

  const invalidate = () => {
    setErrors([])
    setFailure(null)
    setConfirmed(false)
    setReview((previous) => (previous ? { ...previous, stale: true } : null))
  }
  const editedDraft = () => {
    invalidate()
    setDirty(true)
  }
  const toWizard = () => {
    invalidate()
    setGuided(true)
    setExpertEdits(false)
    setRaw(null)
  }
  const toExpert = (json: boolean) => {
    if (expertBlocked) return
    invalidate()
    setGuided(false)
    setDraft(currentDraft)
    setRaw(json ? JSON.stringify(draftToCandidate(currentDraft), null, 2) : null)
  }
  const toForm = () => {
    if (!rawCandidate) return toExpert(false)
    if ('error' in rawCandidate) {
      setErrors([rawCandidate.error])
      return
    }
    const converted = draftFromObject(rawCandidate.candidate, namespace)
    if (converted.unrepresentable.length) {
      setErrors([msg('表单无法保留 {{0}}，请继续使用 JSON 模式。', converted.unrepresentable.join(msg('、')))])
      return
    }
    invalidate()
    setDraft(converted.draft)
    setRaw(null)
  }

  const runPreview = async () => {
    if (disabled || previewBlocked) return
    invalidate()
    if (mode !== 'delete') {
      const issues = rawCandidate
        ? 'error' in rawCandidate
          ? [rawCandidate.error]
          : []
        : validateDraft(replacing && name ? { ...currentDraft, name } : currentDraft)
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
      editorTargetUID: uid,
      editorTargetResourceVersion: version,
    }
    const seed = launch.mode === 'create' ? wizard.plan.seed : launch.seed
    const controller = new AbortController()
    pending.current = controller
    setPreviewing(true)
    setReview(null)
    try {
      const response = await api.impact(cluster, request, controller.signal)
      if (!controller.signal.aborted) setReview({ request, response, seed, stale: false })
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
  const needsConfirmation = review && (review.request.operation === 'delete' || interruptionCount(review.response.impact) > 0)
  const canWrite =
    review && !review.stale && !failure && !disabled && !previewBlocked && !result && !blocks.length && (!needsConfirmation || confirmed)
  const runWrite = async () => {
    if (!review || !canWrite) return
    const { response, request } = review
    const { namespace, name } = request.target
    const mode = request.operation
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
      setConfirmed(false)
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
    <Space wrap size="small">
      <Button size="small" onClick={() => setRecordText(JSON.stringify(reviewRecord(cluster, review), null, 2))}>
        {msg('查看变更记录')}
      </Button>
      <Button size="small" icon={<Download size={14} />} onClick={() => downloadReview(cluster, review)}>
        {review.request.operation === 'create' ? msg('导出变更记录') : msg('导出回滚材料')}
      </Button>
    </Space>
  ) : null
  const edited = mode === 'delete' ? original?.object : guided && previewBlocked ? null : candidate
  const displayedName = result && review ? review.request.target.name : name
  const displayedVersion = result && review ? review.request.editorTargetResourceVersion : version
  const showWizard = launch.mode === 'create'
  const reviewedSeed = review?.seed
  const originalSeed = launch.seed
  const samePath =
    reviewedSeed?.from &&
    reviewedSeed.to &&
    originalSeed?.from &&
    originalSeed.to &&
    nodeId(reviewedSeed.from) === nodeId(originalSeed.from) &&
    nodeId(reviewedSeed.to) === nodeId(originalSeed.to) &&
    reviewedSeed.protocol === originalSeed.protocol &&
    reviewedSeed.port === originalSeed.port
  const reviewPath =
    reviewedSeed && onReviewSeed && (!samePath || !onReviewPath)
      ? () => onReviewSeed(reviewedSeed)
      : launch.mode === 'create' && !reviewedSeed
        ? undefined
        : onReviewPath
  const wizardButton = (
    <Button
      size="small"
      aria-pressed={guided}
      type={guided ? 'primary' : 'default'}
      disabled={disabled}
      onClick={guided || expertEdits ? undefined : toWizard}
    >
      {msg('工作负载向导')}
    </Button>
  )
  return (
    <section ref={editorPanel} className="grid min-w-0 scroll-mt-4 grid-cols-1 gap-4" data-testid="editor-view">
      <Modal
        open={!!recordText}
        title={msg('完整变更记录')}
        width={780}
        onCancel={() => setRecordText('')}
        footer={<Button onClick={() => setRecordText('')}>{msg('关闭')}</Button>}
      >
        <Typography.Paragraph copyable={{ text: recordText }}>
          {msg('可复制或选中全部内容，保存本次预览的对象、影响和版本信息。')}
        </Typography.Paragraph>
        <Input.TextArea
          aria-label={msg('完整变更记录 JSON')}
          readOnly
          rows={16}
          value={recordText}
          className="font-mono"
          onFocus={(event) => event.target.select()}
        />
      </Modal>
      <div className="flex flex-wrap items-center gap-2">
        <Typography.Text strong>{msg(labels[mode].title)}</Typography.Text>
        <Tag>
          {namespace}
          {displayedName ? '/' + displayedName : ''}
        </Tag>
        {displayedVersion ? (
          <Tag>
            {msg('原版本')} {displayedVersion}
          </Tag>
        ) : null}
        {unsaved || result ? (
          <Popconfirm
            disabled={!unsaved}
            title={msg('放弃当前草稿？')}
            description={msg('点击上方的“返回网络策略”可以保留草稿。')}
            okText={msg('放弃并返回')}
            okButtonProps={{ danger: true }}
            cancelText={msg('继续编辑')}
            onConfirm={onBack}
          >
            <Button
              className="ml-auto"
              size="small"
              disabled={writing}
              type={unsaved ? 'text' : 'default'}
              icon={unsaved ? undefined : <ArrowLeft size={14} />}
              onClick={unsaved ? undefined : onBack}
            >
              {unsaved ? msg('放弃草稿') : msg('返回策略列表')}
            </Button>
          </Popconfirm>
        ) : null}
      </div>
      {readOnly ? <Alert type="warning" showIcon title={msg('命名空间视图只读，请在集群视图中操作。')} /> : null}
      {result && review ? (
        <WriteResultPanel
          response={result}
          operation={review.request.operation}
          seed={review.seed}
          actions={
            <>
              {result.deletionState !== 'deleted' ? (
                <Button type="primary" onClick={() => onInspect(review.request.target)}>
                  {msg('重新读取策略')}
                </Button>
              ) : null}
              {reviewPath ? <Button onClick={reviewPath}>{msg('复核原连通路径')}</Button> : null}
              {download}
              {canPreviewAgain(describeWriteOutcome(result, mode)) ? (
                <Button
                  onClick={() => {
                    invalidate()
                    setResult(null)
                    setReview(null)
                  }}
                >
                  {msg('返回编辑')}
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
              title={msg('删除 {{0}}/{{1}} 后无法自动恢复', namespace, name)}
              description={msg('删除策略可能使原本隔离的 Pod 对外开放，也可能移除其他服务依赖的访问许可。请预览后保存回滚材料。')}
            />
          ) : (
            <>
              <Space wrap>
                {showWizard ? (
                  expertEdits ? (
                    <Popconfirm
                      title={msg('放弃专业编辑并返回上次的向导？')}
                      description={msg('当前表单或 JSON 修改将被清除。')}
                      okText={msg('返回向导')}
                      cancelText={msg('继续编辑')}
                      onConfirm={toWizard}
                    >
                      {wizardButton}
                    </Popconfirm>
                  ) : (
                    wizardButton
                  )
                ) : null}
                <Button
                  size="small"
                  disabled={disabled || expertBlocked}
                  aria-pressed={!guided && raw === null}
                  type={!guided && raw === null ? 'primary' : 'default'}
                  onClick={!guided && raw === null ? undefined : toForm}
                >
                  {msg('表单模式')}
                </Button>
                <Button
                  size="small"
                  disabled={disabled || expertBlocked}
                  aria-pressed={raw !== null}
                  type={raw !== null ? 'primary' : 'default'}
                  onClick={raw !== null ? undefined : () => toExpert(true)}
                >
                  {msg('JSON 模式')}
                </Button>
                {replacing ? (
                  <Typography.Text type="secondary">
                    {msg('替换仅修改指定规则。需要编辑其他字段时，请从策略清单打开原策略。')}
                  </Typography.Text>
                ) : expertBlocked ? (
                  <>
                    <Typography.Text type="secondary">
                      {wizard.loading ? msg('正在核对选择范围。') : msg('请补全向导后切换模式，或清空向导重新填写。')}
                    </Typography.Text>
                    <Popconfirm
                      title={msg('清空向导中的输入和预览？')}
                      okText={msg('确认清空')}
                      cancelText={msg('保留输入')}
                      okButtonProps={{ danger: true }}
                      onConfirm={() => {
                        invalidate()
                        setReview(null)
                        setDirty(false)
                        wizard.reset()
                      }}
                    >
                      <Button type="link" size="small" disabled={disabled}>
                        {msg('清空向导')}
                      </Button>
                    </Popconfirm>
                  </>
                ) : null}
              </Space>
              {guided ? (
                <PolicyWizard wizard={wizard} disabled={disabled} onChange={editedDraft} onRefresh={invalidate} />
              ) : raw !== null ? (
                <Section
                  title={msg('策略 JSON')}
                  description={msg(
                    '目标命名空间为 {{0}}，留空时自动补全 metadata.namespace。原属主由服务端保留，不能新增或更改 metadata.ownerReferences。',
                    namespace,
                  )}
                  className="grid grid-cols-1 gap-2 [overflow-wrap:anywhere]"
                >
                  {parsed?.unrepresentable.length ? (
                    <Alert
                      className="min-w-0 max-sm:!p-3"
                      type="info"
                      showIcon
                      title={msg('已使用 JSON 保留表单无法表示的字段')}
                      description={parsed.unrepresentable.join(msg('、'))}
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
                      editedDraft()
                      setExpertEdits(true)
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
                    editedDraft()
                    setExpertEdits(true)
                    setDraft(next)
                  }}
                />
              )}
            </>
          )}
          {edited && guided ? (
            <Collapse
              size="small"
              destroyOnHidden
              items={[
                {
                  key: 'summary',
                  label: msg('核对选择器、规则与匹配的 Pod'),
                  children: (
                    <div className="grid min-w-0 grid-cols-1 gap-2">
                      <PolicySummary object={edited} />
                      <TargetList
                        api={api}
                        object={edited}
                        cluster={cluster}
                        namespace={namespace}
                        onInspect={busy ? undefined : onInspect}
                      />
                      <JsonBlock title={msg('策略 JSON')} value={edited} />
                    </div>
                  ),
                },
              ]}
            />
          ) : edited ? (
            <Section title={mode === 'delete' ? msg('将删除的规则') : msg('当前规则摘要')}>
              <PolicyReach api={api} object={edited} cluster={cluster} namespace={namespace} />
              <PolicySummary object={edited} />
              <Collapse
                size="small"
                destroyOnHidden
                items={[
                  {
                    key: 'matches',
                    label: msg('查看当前匹配的 Pod 与其他适用策略'),
                    children: (
                      <TargetList
                        api={api}
                        object={edited}
                        cluster={cluster}
                        namespace={namespace}
                        onInspect={busy ? undefined : onInspect}
                      />
                    ),
                  },
                ]}
              />
            </Section>
          ) : null}
          {errors.length ? (
            <Alert
              type="warning"
              showIcon
              title={msg('请检查以下内容')}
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
                      {msg('读取最新策略')}
                    </Button>
                    {launch.mode !== 'create' ? (
                      <Popconfirm
                        title={msg('按最新版本重新加载 {{0}}/{{1}}？', namespace, name)}
                        description={msg('将清除当前草稿和预览。')}
                        okText={msg('重新加载')}
                        cancelText={msg('保留草稿')}
                        onConfirm={onReload}
                      >
                        <Button size="small" disabled={disabled}>
                          {msg('按最新版重置')}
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
              disabled={readOnly || writing || !active || previewBlocked}
              onClick={() => void runPreview()}
            >
              {msg('预览影响')}
            </Button>
            <Typography.Text type="secondary">{msg('先模拟提交并分析整个集群，此步不会保存变更。')}</Typography.Text>
          </Space>
          {review ? (
            <div ref={previewPanel} className="min-w-0 scroll-mt-4">
              <Section title={msg(labels[review.request.operation].preview)} extra={download} className="grid min-w-0 grid-cols-1 gap-3">
                <ImpactPreview
                  preview={review.response}
                  operation={review.request.operation}
                  seed={review.seed}
                  stale={review.stale}
                  blocks={blocks}
                />
                {(review.response.commitObject || review.response.targetObject) && !review.stale ? (
                  <PolicyReach
                    api={api}
                    object={(review.response.commitObject ?? review.response.targetObject)!}
                    cluster={cluster}
                    namespace={namespace}
                  />
                ) : null}
                {needsConfirmation ? (
                  <Checkbox
                    checked={confirmed && !review.stale}
                    disabled={disabled || review.stale || !!blocks.length}
                    onChange={(event) => setConfirmed(event.target.checked)}
                  >
                    {review.request.operation === 'delete'
                      ? msg('我已保存变更前对象，核对访问变化并确认删除') + ' ' + namespace + '/' + review.request.target.name
                      : msg('已确认这些访问可以中断')}
                  </Checkbox>
                ) : null}
                <Space wrap>
                  <Button
                    disabled={busy}
                    onClick={() => {
                      if (mode === 'delete') onBack()
                      else {
                        invalidate()
                        setReview(null)
                        editorPanel.current?.scrollIntoView?.({ block: 'start' })
                      }
                    }}
                  >
                    {mode === 'delete' ? msg('取消删除') : msg('返回编辑')}
                  </Button>
                  <Button
                    type="primary"
                    danger={review.request.operation === 'delete'}
                    icon={<ShieldCheck size={14} />}
                    disabled={!canWrite}
                    loading={writing}
                    onClick={() => void runWrite()}
                  >
                    {msg(labels[review.request.operation].submit)}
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
