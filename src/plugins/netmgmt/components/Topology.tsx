import { Button } from 'antd'
import { RotateCcw } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { EChart } from '@/shell/components/EChart.tsx'
import { Panel } from '@/shell/components/primitives.tsx'
import { formatWorkload } from '../domain/format'
import { buildTopology, nodeId, workloadLabels } from '../domain/graph-option'
import type { GraphResponse } from '../domain/types'

interface TopologyProps {
  graph: GraphResponse
  colors: Map<string, string>
  focus: string
  onFocus: (id: string) => void
  onSelect: (id: string) => void
  onPublished: () => void
}

export function Topology({ graph, colors, focus, onFocus, onSelect, onPublished }: TopologyProps) {
  const root = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [revision, setRevision] = useState(0)
  const [showAll, setShowAll] = useState(false)
  useEffect(() => {
    const container = root.current
    if (!container) return
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)))
    observer.observe(container)
    return () => observer.disconnect()
  }, [])

  const { plot, hosts, hostLabel, namespaces } = useMemo(() => {
    // Keep both ends of every returned path on the canvas, including mixed workloads.
    const endpoints = new Set([...graph.edges, ...(graph.denied ?? [])].flatMap((path) => [nodeId(path.src), nodeId(path.dst)]))
    const hosts = graph.nodes.filter((node) => node.hostNetwork && !endpoints.has(nodeId(node.workload)))
    const nodes = graph.nodes.filter((node) => !node.hostNetwork || endpoints.has(nodeId(node.workload)))
    const namespaces = [...new Set(graph.nodes.map((node) => node.namespace))].sort()
    return { plot: { ...graph, nodes }, hosts, hostLabel: workloadLabels(hosts), namespaces }
  }, [graph])
  const chart = useMemo(
    () => (width && plot.nodes.length ? buildTopology(plot, width, colors, focus, showAll) : null),
    [plot, width, colors, focus, showAll],
  )
  const toggle = (id: string) => onFocus(id === focus ? '' : id)
  return (
    <Panel>
      <div ref={root}>
        {chart ? (
          <>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 pt-2 text-xs text-ink-weak">
              {plot.edges.some((edge) => !edge.published) ? (
                <span className="flex items-center gap-1">
                  <span className="w-5 border-t-2 border-online" />
                  允许
                </span>
              ) : null}
              {plot.denied?.length ? (
                <span className="flex items-center gap-1">
                  <span className="w-5 border-0 border-t-2 border-dashed border-danger" />
                  拒绝
                </span>
              ) : null}
              {plot.edges.some((edge) => edge.published) ? (
                <span className="flex items-center gap-2">
                  <span className="size-2 rotate-45 bg-info" />
                  发布入口
                </span>
              ) : null}
              <span>{chart.dense && !showAll ? '路径密集，已收起连线。点节点查看相关路径。' : '点节点聚焦，点连线查看路径'}</span>
              {chart.dense ? (
                <Button size="small" onClick={() => setShowAll(!showAll)}>
                  {showAll ? '收起连线' : '显示全部连线'}
                </Button>
              ) : null}
              {chart.roam ? (
                <Button
                  type="text"
                  size="small"
                  className="ml-auto"
                  icon={<RotateCcw size={13} />}
                  onClick={() => setRevision((value) => value + 1)}
                >
                  复位
                </Button>
              ) : null}
            </div>
            <div className="max-h-[620px] overflow-y-auto">
              <EChart
                key={revision}
                option={chart.option}
                ariaLabel="派生连通图"
                height={chart.height}
                onClick={(raw) => {
                  const { dataType, data } = raw as { dataType?: string; data?: { id?: string; virtual?: boolean } }
                  if (!data?.id) return
                  if (dataType === 'edge') onSelect(data.id)
                  else if (data.virtual) onPublished()
                  else toggle(data.id)
                }}
              />
            </div>
          </>
        ) : null}
        <div
          className="flex max-h-24 flex-wrap justify-center gap-x-4 gap-y-1 overflow-auto px-3 py-2 text-xs text-ink-weak"
          aria-label="命名空间图例"
        >
          {namespaces.map((name) => (
            <span key={name} className="flex min-w-0 items-center gap-1.5">
              <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: colors.get(name) }} />
              {name}
            </span>
          ))}
        </div>
        {hosts.length ? (
          <div className="grid gap-2 border-t border-line-soft bg-lane px-3 py-2 text-xs text-ink-weak">
            <span>宿主机网络 · {hosts.length} 个工作负载无法推导连通性</span>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,18rem),1fr))] gap-x-4 gap-y-1">
              {hosts.map(({ workload, namespace }) => (
                <button
                  type="button"
                  key={nodeId(workload)}
                  className="flex min-w-0 cursor-pointer items-center gap-1.5 border-0 bg-transparent px-0 py-1 text-left text-ink hover:text-info hover:underline"
                  title={formatWorkload(workload)}
                  aria-label={formatWorkload(workload)}
                  aria-pressed={focus === nodeId(workload)}
                  onClick={() => toggle(nodeId(workload))}
                >
                  <span className="size-2.5 shrink-0 rounded-full border-2" style={{ borderColor: colors.get(namespace) }} />
                  <span className="truncate">{hostLabel(workload)}</span>
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </Panel>
  )
}
