import type { Context } from '@deepseek-ai/cordis'
import { useEffect, useRef, useSyncExternalStore, type ComponentType } from 'react'
import type { SlotName, SlotProps, UiContribution } from './ui-service.ts'
import { contributionKey } from './ui-service.ts'

export function useSlot<K extends SlotName>(ctx: Context, slot: K): readonly UiContribution<SlotProps<K>>[] {
  return useSyncExternalStore(
    (listener) => ctx.ui.subscribe(listener),
    () => ctx.ui.list(slot),
  )
}

function MountHost<P>({ entry, ownerProps }: { entry: UiContribution<P>; ownerProps: P }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const container = ref.current
    if (!container || !entry.mount) return
    return entry.mount(container, ownerProps)
  }, [entry, ownerProps])
  return <div ref={ref} className="slot-mount" />
}

export function Contribution<P>({ entry, ownerProps }: { entry: UiContribution<P>; ownerProps?: P }) {
  if (entry.mount) return <MountHost entry={entry} ownerProps={ownerProps as P} />
  const Component = entry.component as ComponentType<P> | undefined
  if (!Component) return null
  return <Component {...(ownerProps as any)} />
}

export function Slot<K extends SlotName>({
  ctx,
  name,
  ownerProps,
  activeId,
}: {
  ctx: Context
  name: K
  ownerProps?: SlotProps<K>
  activeId?: string
}) {
  const all = useSlot(ctx, name)
  const entries =
    activeId === undefined ? all : all.filter((entry) => contributionKey(entry.owner, entry.id) === activeId || entry.id === activeId)
  return (
    <>
      {entries.map((entry) => (
        <Contribution key={contributionKey(entry.owner, entry.id)} entry={entry} ownerProps={ownerProps as SlotProps<K>} />
      ))}
    </>
  )
}
