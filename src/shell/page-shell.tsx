import type { Context } from '@deepseek-ai/cordis'
import type { ReactNode } from 'react'
import { contributionKey } from './ui-service.ts'
import { useSlot } from './slot.tsx'

export function PageShell({
  ctx,
  activeId,
  header,
  rail,
  sidebar,
  scopeBar,
  showScope,
  floating,
  children,
}: {
  ctx: Context
  activeId: string | null
  header: ReactNode
  rail: ReactNode
  sidebar: ReactNode
  scopeBar: ReactNode
  showScope: boolean
  floating: ReactNode
  children: ReactNode
}) {
  const pages = useSlot(ctx, 'page')
  const page = pages.find((entry) => contributionKey(entry.owner, entry.id) === activeId)
  const layout = page?.layout ?? 'default'

  if (layout === 'bare') {
    return (
      <div className="shell" data-testid="page-shell" data-page-layout={layout}>
        <main className="shell-main">{children}</main>
        <div className="shell-floating">{floating}</div>
      </div>
    )
  }

  return (
    <div className="shell" data-testid="page-shell" data-page-layout={layout}>
      <header className="shell-header">{header}</header>
      <div className="shell-rail-stack">
        {rail}
        <div className="shell-floating">{floating}</div>
      </div>
      {layout !== 'full-width' && sidebar}
      {showScope && (
        <div className="shell-scopebar">
          <div className="shell-scopebar-inner">{scopeBar}</div>
        </div>
      )}
      <main className="shell-main">{children}</main>
    </div>
  )
}
