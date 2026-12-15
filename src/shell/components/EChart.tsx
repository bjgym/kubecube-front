import type { ECharts, EChartsOption } from 'echarts'
import { useEffect, useRef } from 'react'
import type { CSSProperties } from 'react'
import { useThemeDark } from '@/shell/theme-service.ts'
import { resolveColorsIn } from '@/shell/token-values.ts'

/**
 * The console's one chart wrapper.
 *
 * Monitoring and netmgmt each carried a copy: one followed the theme and
 * exposed className/style, the other was pinned light and offered a click
 * handler and a height. A change to the chart's lifecycle (dispose, resize,
 * theme) reached whichever copy was edited. The shell now owns it and both
 * callers share it — `height`, `onClick`, `className` and `style` cover the
 * differences between the copies.
 *
 * Theme comes from `ThemeContext` rather than a `ctx` prop, so a chart rendered
 * by any plugin follows the console's dark mode without threading the context.
 */
export function EChart({
  option,
  ariaLabel,
  height = 280,
  className,
  style,
  onClick,
}: {
  option: EChartsOption
  ariaLabel: string
  height?: number
  className?: string
  style?: CSSProperties
  onClick?: (params: unknown) => void
}) {
  const isDark = useThemeDark()
  const element = useRef<HTMLDivElement>(null)
  const chart = useRef<ECharts | null>(null)
  const clickHandler = useRef(onClick)

  useEffect(() => {
    clickHandler.current = onClick
  }, [onClick])

  useEffect(() => {
    const container = element.current
    if (!container) return
    let disposed = false
    let resizeObserver: ResizeObserver | undefined
    void import('echarts').then(({ init }) => {
      if (disposed || !element.current) return
      const instance = init(element.current, isDark ? 'dark' : undefined, { renderer: 'canvas' })
      chart.current = instance
      // A canvas cannot resolve a CSS variable: the option builders emit role
      // references and the concrete `tokens.css` value is resolved here, once,
      // at the boundary. `isDark` is already a dependency, so a theme switch
      // re-resolves against the new values.
      instance.setOption(resolveColorsIn(option), true)
      instance.on('click', (params) => clickHandler.current?.(params))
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

  return <div ref={element} className={className} role="img" aria-label={ariaLabel} style={{ width: '100%', height, ...style }} />
}
