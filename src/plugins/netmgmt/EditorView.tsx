import { Alert, Button, Checkbox, Input, Space, Tag, Typography } from 'antd'
import { ArrowLeft, FlaskConical, Save, ShieldCheck } from 'lucide-react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { Section } from '@/shell/components/primitives.tsx'
import { previewFromError, writeResponseFromError, type ApiClient } from './domain/api'
import { classifyFailure, type FailureInfo } from './domain/reasons'
import { draftFromObject, draftToCandidate, emptyDraft, parseCandidateJson, validateDraft, type PolicyDraft } from './domain/policy-form'
import type { Coverage, ImpactResponse, Operation, PolicyDetail, PolicyListItem, WriteResponse } from './domain/types'
import { ImpactPreview } from './components/ImpactPreview'
import { JsonBlock } from './components/JsonBlock'
import { PolicyForm } from './components/PolicyForm'
import { StateBlock } from './components/StateBlock'
import { WriteResultPanel } from './components/WriteResultPanel'

export interface EditorLaunch {
  mode: Operation
  namespace: string
  name?: string
  listItem?: PolicyListItem
}

export function EditorView({
  api,
  cluster,
  launch,
  readOnly,
  onBack,
  onCoverage,
}: {
  api: ApiClient
  cluster: string
  launch: EditorLaunch | null
  readOnly: boolean
  onBack: () => void
  onCoverage?: (coverage: Coverage) => void
}) {
  const detail = useQuery({
    queryKey: ['netmgmt', 'editor-detail', cluster, launch?.namespace, launch?.name],
    queryFn: ({ signal }) => api.getPolicy(cluster, launch!.namespace, launch!.name!, signal),
    enabled: Boolean(launch && launch.mode !== 'create' && launch.name),
  })

  if (!launch) {
    return <Alert type="info" showIcon message="请从网络策略列表选择编辑、删除或新建策略，再进入影响预览。" />
  }

  const detailError = detail.error ? classifyFailure(detail.error) : null
  return (
    <StateBlock loading={detail.isLoading} error={detailError} minHeight={260} onRetry={() => void detail.refetch()}>
      {launch.mode === 'create' || detail.data ? (
        <EditorSession
          key={`${launch.mode}:${launch.namespace}:${launch.name ?? ''}:${detail.data?.targetResourceVersion ?? ''}`}
          api={api}
          cluster={cluster}
          launch={launch}
          target={detail.data ?? null}
          readOnly={readOnly}
          onBack={onBack}
          onReload={() => void detail.refetch()}
          onCoverage={onCoverage}
        />
      ) : null}
    </StateBlock>
  )
}

function EditorSession({
  api,
  cluster,
  launch,
  target,
  readOnly,
  onBack,
  onReload,
  onCoverage,
}: {
  api: ApiClient
  cluster: string
  launch: EditorLaunch
  target: PolicyDetail | null
  readOnly: boolean
  onBack: () => void
  onReload: () => void
  onCoverage?: (coverage: Coverage) => void
}) {
  const queryClient = useQueryClient()
  const mode = launch.mode
  const namespace = launch.namespace
  const parsedTarget = target ? draftFromObject(target.object, namespace) : null
  const [draft, setDraft] = useState<PolicyDraft>(parsedTarget?.draft ?? emptyDraft(namespace))
  const [rawMode, setRawMode] = useState(Boolean(parsedTarget?.unrepresentable.length))
  const [rawText, setRawText] = useState(parsedTarget?.unrepresentable.length && target ? JSON.stringify(target.object, null, 2) : '')
  const [unrepresentable] = useState<string[]>(parsedTarget?.unrepresentable ?? [])
  const [formErrors, setFormErrors] = useState<string[]>([])
  const [preview, setPreview] = useState<ImpactResponse | null>(null)
  const [previewKey, setPreviewKey] = useState('')
  const [previewError, setPreviewError] = useState<FailureInfo | null>(null)
  const [previewing, setPreviewing] = useState(false)
  const [writing, setWriting] = useState(false)
  const [writeError, setWriteError] = useState<FailureInfo | null>(null)
  const [writeResult, setWriteResult] = useState<WriteResponse | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)

  useEffect(() => {
    if (preview) onCoverage?.(preview.coverage)
  }, [onCoverage, preview])

  const candidate = mode === 'delete' ? null : rawMode ? parseCandidateJson(rawText) : { candidate: draftToCandidate(draft) }
  const candidateObject = candidate && 'candidate' in candidate ? candidate.candidate : null
  const candidateKey = JSON.stringify(candidateObject)
  const previewStale = Boolean(preview && !writeResult && previewKey !== candidateKey)
  const targetName = mode === 'create' ? draft.name.trim() : (launch.name ?? '')
  const canWrite =
    !readOnly &&
    Boolean(preview) &&
    !previewStale &&
    !writing &&
    !writeResult &&
    Boolean(preview?.coverage.writeEligible) &&
    preview?.admission.writeGate === 'clear' &&
    preview?.admission.mutatingWebhookState === 'clear' &&
    (mode === 'delete' ? confirmDelete : candidateObject !== null)
  const blocks = Boolean(preview && !preview.coverage.writeEligible)
  const impactSummary = preview
    ? `连通对差异 ${
        preview.impact.added.length + preview.impact.removed.length + preview.impact.changed.length
      } 项 · 同一工作负载内 ${preview.impact.intraWorkload.length} 项 · 外部 CIDR ${
        preview.impact.externalCidrs.added.length +
        preview.impact.externalCidrs.removed.length +
        preview.impact.externalCidrs.changed.length
      } 项`
    : ''

  const validateCandidate = () => {
    setFormErrors([])
    if (mode === 'delete') return true
    if (rawMode) {
      const parsed = parseCandidateJson(rawText)
      if ('error' in parsed) {
        setFormErrors([parsed.error])
        return false
      }
      return true
    }
    const errors = validateDraft(draft)
    if (errors.length) {
      setFormErrors(errors)
      return false
    }
    return true
  }

  const runPreview = async () => {
    if (!validateCandidate()) return
    if (!targetName) {
      setFormErrors(['策略名称不能为空。'])
      return
    }
    setPreviewing(true)
    setPreviewError(null)
    try {
      const result = await api.impact(cluster, {
        scope: 'cluster',
        operation: mode,
        target: { namespace, name: targetName },
        editorTargetUID: target?.targetUID ?? '',
        editorTargetResourceVersion: target?.targetResourceVersion ?? '',
        candidate: candidateObject,
      })
      setPreview(result)
      setPreviewKey(candidateKey)
    } catch (caught) {
      const fresh = previewFromError(caught)
      if (fresh) {
        setPreview(fresh)
        setPreviewKey(candidateKey)
      }
      const failure = classifyFailure(caught)
      setPreviewError(failure)
      if (failure.requiresReload) onReload()
    } finally {
      setPreviewing(false)
    }
  }

  const runWrite = async () => {
    if (!preview || !canWrite) return
    setWriting(true)
    setWriteError(null)
    try {
      let result: WriteResponse
      if (mode === 'create') {
        if (!candidateObject) return
        result = await api.createPolicy(cluster, namespace, candidateObject, preview)
      } else if (mode === 'update') {
        if (!candidateObject) return
        result = await api.updatePolicy(cluster, namespace, targetName, candidateObject, preview)
      } else {
        result = await api.deletePolicy(cluster, namespace, targetName, preview)
      }
      setWriteResult(result)
    } catch (caught) {
      const machineResult = writeResponseFromError(caught)
      if (machineResult) {
        setWriteResult(machineResult)
        return
      }
      const fresh = previewFromError(caught)
      if (fresh) {
        setPreview(fresh)
        setPreviewKey(candidateKey)
      }
      const failure = classifyFailure(caught)
      if (failure.requiresReload || failure.requiresRepreview) {
        setPreviewError(failure)
        if (failure.requiresReload) onReload()
      } else {
        setWriteError(failure)
      }
    } finally {
      setWriting(false)
    }
  }

  const goBack = () => {
    void queryClient.invalidateQueries({ queryKey: ['netmgmt', 'policies'] })
    onBack()
  }

  const startOver = () => {
    setPreview(null)
    setPreviewError(null)
    setWriteError(null)
    setWriteResult(null)
    setPreviewKey('')
    setConfirmDelete(false)
  }

  const switchToRaw = () => {
    setRawText(JSON.stringify(candidateObject ?? draftToCandidate(draft), null, 2))
    setRawMode(true)
    setFormErrors([])
  }

  const switchToForm = () => {
    const parsed = parseCandidateJson(rawText)
    if ('error' in parsed) {
      setFormErrors([parsed.error])
      return
    }
    const converted = draftFromObject(parsed.candidate, namespace)
    setDraft(converted.draft)
    if (converted.unrepresentable.length) {
      setFormErrors([`对象包含表单无法表示的字段：${converted.unrepresentable.join('、')}，请继续使用 JSON 模式。`])
      return
    }
    setRawMode(false)
    setFormErrors([])
  }

  const modeLabel = mode === 'create' ? '新建 NetworkPolicy' : mode === 'update' ? '编辑 NetworkPolicy' : '删除 NetworkPolicy'

  return (
    <section className="grid gap-3" data-testid="editor-view">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="small" icon={<ArrowLeft size={14} />} onClick={goBack}>
          返回清单
        </Button>
        <Typography.Text strong>{modeLabel}</Typography.Text>
        <Tag>{namespace}</Tag>
        {launch.name ? <Tag>{launch.name}</Tag> : null}
        {target?.targetUID ? <Tag>目标 UID {target.targetUID}</Tag> : null}
        {target?.targetResourceVersion ? <Tag>版本 {target.targetResourceVersion}</Tag> : null}
      </div>

      {readOnly ? <Alert type="warning" showIcon message="命名空间作用域只读，编辑、删除与真实写入均不可用。" /> : null}

      {writeResult ? (
        <WriteResultPanel
          response={writeResult}
          operation={mode}
          actions={
            <>
              <Button type="primary" size="small" onClick={goBack}>
                返回清单并刷新
              </Button>
              <Button size="small" onClick={startOver}>
                重新预览
              </Button>
            </>
          }
        />
      ) : (
        <div className="grid gap-4">
          {writeError ? <Alert type="error" showIcon message={writeError.title} description={writeError.message} /> : null}
          {previewError ? <Alert type="warning" showIcon message={previewError.title} description={previewError.message} /> : null}

          {mode === 'delete' ? (
            <>
              <Alert type="error" showIcon message="删除操作不可自动回滚：请先预览影响，确认后才会发出真实删除请求。" />
              <Section title="当前目标对象" description="请保存该对象与摘要，删除后人工回滚需要它。">
                <JsonBlock title="目标对象 targetObject" value={target?.object} open />
              </Section>
              <Button
                type="primary"
                icon={<FlaskConical size={14} />}
                loading={previewing}
                disabled={readOnly}
                onClick={() => void runPreview()}
              >
                计算连通性影响预览 (Preview & Dry-Run)
              </Button>
              {preview ? (
                <Space orientation="vertical" size={12} className="w-full">
                  <Typography.Text type="secondary">{impactSummary}</Typography.Text>
                  <div className="flex flex-wrap items-center gap-3">
                    <Checkbox checked={confirmDelete} onChange={(event) => setConfirmDelete(event.target.checked)}>
                      我已确认删除该策略，并已保存变更前对象
                    </Checkbox>
                    <Button danger icon={<Save size={14} />} disabled={!canWrite} loading={writing} onClick={() => void runWrite()}>
                      确认提交写入
                    </Button>
                  </div>
                </Space>
              ) : null}
              {preview ? <ImpactPreview preview={preview} stale={previewStale} /> : null}
            </>
          ) : (
            <>
              {unrepresentable.length ? (
                <Alert
                  type="warning"
                  showIcon
                  message={`当前对象包含表单无法表示的字段：${unrepresentable.join('、')}；已切换到 JSON 模式。`}
                />
              ) : null}
              <div className="flex flex-wrap gap-2">
                <Button size="small" type={rawMode ? 'primary' : 'default'} onClick={switchToRaw}>
                  JSON 模式
                </Button>
                <Button size="small" type={rawMode ? 'default' : 'primary'} onClick={switchToForm}>
                  表单模式
                </Button>
              </div>
              {rawMode ? (
                <Input.TextArea
                  value={rawText}
                  rows={18}
                  spellCheck={false}
                  aria-label="NetworkPolicy JSON"
                  onChange={(event) => setRawText(event.target.value)}
                />
              ) : (
                <PolicyForm draft={draft} mode={mode} disabled={previewing || writing || readOnly} onChange={setDraft} />
              )}
              {formErrors.map((formError) => (
                <Alert key={formError} type="warning" showIcon message={formError} />
              ))}
              <Button
                type="primary"
                icon={<FlaskConical size={14} />}
                loading={previewing}
                disabled={writing || readOnly}
                onClick={() => void runPreview()}
              >
                计算连通性影响预览 (Preview & Dry-Run)
              </Button>
              {preview ? (
                <Space orientation="vertical" size={12} className="w-full">
                  <Typography.Text type="secondary">{impactSummary}</Typography.Text>
                  {blocks ? <Alert type="warning" showIcon message="当前预览不具备写入资格，只能作为只读参考。" /> : null}
                  <Button
                    type={mode === 'create' ? 'primary' : 'default'}
                    icon={<ShieldCheck size={14} />}
                    disabled={!canWrite}
                    loading={writing}
                    onClick={() => void runWrite()}
                  >
                    确认提交写入
                  </Button>
                </Space>
              ) : null}
              {preview ? <ImpactPreview preview={preview} stale={previewStale} /> : null}
            </>
          )}
        </div>
      )}
    </section>
  )
}
