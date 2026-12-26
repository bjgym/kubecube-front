import { Breadcrumb, Space, Typography } from 'antd'
import type { ReactNode } from 'react'

export interface PageHeaderProps {
  title: ReactNode
  description?: ReactNode
  subtitle?: ReactNode
  breadcrumbs?: ReactNode[]
  actions?: ReactNode
}

/**
 * The one page header.
 *
 * Every console page opens with this: level-2 breadcrumb, a title at the
 * console's page-title step, an optional full-width description and a right-aligned
 * action group that wraps instead of clipping. Pages that hand-rolled an
 * `<h2>`/`Typography.Title` instead produced four different title sizes and
 * three different bottom margins; this is the only place the page title size
 * is decided.
 */
export function PageHeader({ title, description, subtitle, breadcrumbs, actions }: PageHeaderProps) {
  const supportingText = description ?? subtitle
  return (
    <header className="mb-5 min-w-0 [overflow-wrap:anywhere]">
      {breadcrumbs?.length ? <Breadcrumb className="mb-2" items={breadcrumbs.map((item) => ({ title: item }))} /> : null}
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <Typography.Title level={1} className="!mb-0 min-w-0 !text-xl !leading-7">
          {title}
        </Typography.Title>
        {actions ? (
          <Space wrap className="min-w-0 max-w-full">
            {actions}
          </Space>
        ) : null}
      </div>
      {supportingText ? <div className="mt-2 text-ink-weak">{supportingText}</div> : null}
    </header>
  )
}
