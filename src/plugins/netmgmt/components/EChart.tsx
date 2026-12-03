import type { ECharts, EChartsOption } from 'echarts'
import { useEffect, useRef } from 'react'

export function EChart({
  option,
  ariaLabel,
  onClick,
  height = 360,
}: {
  option: EChartsOption
  ariaLabel: string
  onClick?: (params: unknown) => void
  height?: number
}) {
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
      const instance = init(element.current, undefined, { renderer: 'canvas' })
      chart.current = instance
      instance.setOption(option, true)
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
  }, [option])

  return <div ref={element} role="img" aria-label={ariaLabel} style={{ width: '100%', height }} />
}
