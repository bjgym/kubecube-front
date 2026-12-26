import { Spin } from 'antd'
import type { Context } from '@deepseek-ai/cordis'
import { lazy, Suspense, useEffect, useRef, useSyncExternalStore, type ComponentType } from 'react'
import type { editor } from 'monaco-editor'
import { fontFamily } from '@/shell/token-values.ts'

type Monaco = typeof import('monaco-editor')

export interface MonacoYamlEditorProps {
  ctx: Context
  value: string
  onChange?: (value: string) => void
  readOnly?: boolean
  height?: string | number
  path?: string
  ariaLabel?: string
  reveal?: { line: number }
}

interface EditorProps extends Omit<MonacoYamlEditorProps, 'ctx'> {
  isDark: boolean
  monaco: Monaco
}

type PublicEditorProps = Omit<EditorProps, 'monaco'>

let workerConfigured = false

const LazyMonaco = lazy(async () => {
  if (!workerConfigured) {
    if (!globalThis.MonacoEnvironment) {
      const { default: EditorWorker } = await import('monaco-editor/editor/editor.worker.js?worker')
      globalThis.MonacoEnvironment = { getWorker: () => new EditorWorker() }
    }
    workerConfigured = true
  }
  const monaco = await import('monaco-editor')
  const Editor = (props: PublicEditorProps) => <MonacoEditorCore {...props} monaco={monaco} />
  return { default: Editor as ComponentType<PublicEditorProps> }
})

function MonacoEditorCore({ monaco, value, onChange, readOnly = false, height = 420, path, ariaLabel, isDark, reveal }: EditorProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const editorRef = useRef<editor.IStandaloneCodeEditor | null>(null)
  const onChangeRef = useRef(onChange)
  const initialValueRef = useRef(value)
  const initialReadOnlyRef = useRef(readOnly)

  useEffect(() => {
    onChangeRef.current = onChange
  }, [onChange])

  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    const model = monaco.editor.createModel(initialValueRef.current, 'yaml', path ? monaco.Uri.parse(path) : undefined)
    const instance = monaco.editor.create(container, {
      model,
      readOnly: initialReadOnlyRef.current,
      automaticLayout: true,
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      // Monaco measures character widths on a canvas, which cannot resolve a
      // CSS variable: resolve the role to the concrete stack.
      fontFamily: fontFamily('font-num'),
      fontSize: 12,
      lineHeight: 19,
      renderWhitespace: 'selection',
      tabSize: 2,
    })
    editorRef.current = instance
    const subscription = instance.onDidChangeModelContent(() => {
      onChangeRef.current?.(instance.getValue())
    })
    return () => {
      subscription.dispose()
      editorRef.current = null
      instance.dispose()
      model.dispose()
    }
  }, [monaco, path])

  useEffect(() => {
    const instance = editorRef.current
    if (!instance || instance.getValue() === value) return
    instance.setValue(value)
  }, [value])

  useEffect(() => {
    editorRef.current?.updateOptions({ readOnly })
  }, [readOnly])

  useEffect(() => {
    const editor = editorRef.current
    if (!editor || !reveal) return
    editor.setPosition({ lineNumber: reveal.line, column: 1 })
    editor.revealLineInCenter(reveal.line)
    editor.focus()
  }, [reveal])

  useEffect(() => {
    monaco.editor.setTheme(isDark ? 'vs-dark' : 'vs')
  }, [isDark, monaco])

  return (
    <div
      ref={containerRef}
      role="textbox"
      aria-label={ariaLabel}
      className="w-full overflow-hidden rounded-md border border-line"
      style={{ height }}
    />
  )
}

export function MonacoYamlEditor(props: MonacoYamlEditorProps) {
  const isDark = useSyncExternalStore(
    (listener) => props.ctx.theme.subscribe(listener),
    () => props.ctx.theme.isDark,
  )
  const { ctx: _ctx, ...editorProps } = props
  return (
    <Suspense
      fallback={
        <div className="grid place-items-center rounded-md border border-line" style={{ height: props.height ?? 420 }}>
          <Spin />
        </div>
      }
    >
      <LazyMonaco {...editorProps} isDark={isDark} />
    </Suspense>
  )
}
