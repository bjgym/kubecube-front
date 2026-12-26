import type { Context } from '@deepseek-ai/cordis'
import { useCallback, useState, type ReactNode } from 'react'
import { PlatformDraftNotice } from '@/domain/console-draft'
import { ContentWidthContext } from './use-media-query.ts'
import { contributionKey } from './ui-service.ts'
import { useSlot } from './slot.tsx'

function PageContent({ children }: { children: ReactNode }) {
  const [width, setWidth] = useState(Number.POSITIVE_INFINITY)
  const observe = useCallback((main: HTMLElement | null) => {
    if (!main || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => {
      if (entry && entry.contentRect.width > 0) setWidth(entry.contentRect.width)
    })
    observer.observe(main)
    return () => observer.disconnect()
  }, [])
  return (
    <main className="shell-main" ref={observe}>
      <ContentWidthContext value={width}>{children}</ContentWidthContext>
    </main>
  )
}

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
      <PageContent>
        <PlatformDraftNotice />
        {children}
      </PageContent>
    </div>
  )
}
