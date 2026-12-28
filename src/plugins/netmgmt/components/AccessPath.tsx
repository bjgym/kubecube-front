import { useMessage } from '@/shell/i18n/messages'
import { ArrowRight, Boxes, Box, Network, LockKeyhole } from 'lucide-react'
import { StatusBadge } from '@/shell/components/feedback'
import type { AccessLine } from '../domain/inventory'

export function Endpoint({ name, target = false }: { name: string; target?: boolean }) {
  const Icon = target ? Boxes : name.includes('/') && /^\d|:/.test(name) ? Network : Box
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5 break-all">
      <span
        className={`inline-grid size-6 shrink-0 place-items-center rounded-md ${target ? 'bg-info/10 text-info' : 'bg-lane text-ink-weak'}`}
      >
        <Icon size={14} />
      </span>
      {name}
    </span>
  )
}

export function AccessPath({ line }: { line: AccessLine }) {
  const msg = useMessage()

  const ingress = line.direction === 'ingress'
  if (!line.ports.length)
    return (
      <span className="flex flex-wrap items-center gap-2">
        <Endpoint target name={line.from || line.to} />
        <StatusBadge tone="warning">
          <LockKeyhole size={12} /> {ingress ? msg('无入站允许规则') : msg('无出站允许规则')}
        </StatusBadge>
      </span>
    )
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-2">
      <Endpoint name={line.from} target={!ingress} />
      <ArrowRight size={15} className="shrink-0 text-ink-sub" aria-label={msg('访问')} />
      <Endpoint name={line.to} target={ingress} />
    </span>
  )
}
