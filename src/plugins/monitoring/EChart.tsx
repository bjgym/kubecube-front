import type { Context } from '@deepseek-ai/cordis'
import type { ECharts, EChartsOption } from 'echarts'
import { useSyncExternalStore, type CSSProperties } from 'react'
import { useEffect, useRef } from 'react'

export function EChart({
  ctx,
  option,
  ariaLabel,
  className,
  style,
}: {
  ctx: Context
  option: EChartsOption
  ariaLabel: string
  className?: string
  style?: CSSProperties
}) {
  const isDark = useSyncExternalStore(
    (listener) => ctx.theme.subscribe(listener),
    () => ctx.theme.isDark,
  )
  const element = useRef<HTMLDivElement>(null)
  const chart = useRef<ECharts | null>(null)

  useEffect(() => {
    const container = element.current
    if (!container) return
    let disposed = false
    let resizeObserver: ResizeObserver | undefined
    void import('echarts').then(({ init }) => {
      if (disposed || !element.current) return
      const instance = init(element.current, isDark ? 'dark' : undefined, { renderer: 'canvas' })
      chart.current = instance
      instance.setOption(option, true)
      resizeObserver = new ResizeObserver(() => instance.resize())
      resizeObserver.observe(element.current)
    })
    return () => {
      disposed = true
      resizeObserver?.disconnect()
      chart.current?.dispose()
      chart.current = null
    }
  }, [isDark, option])

  return <div ref={element} className={className} role="img" aria-label={ariaLabel} style={{ width: '100%', height: 280, ...style }} />
}
