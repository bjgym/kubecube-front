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
 * console's page-title step, an optional two-line description and a right-aligned
 * action group that wraps instead of clipping. Pages that hand-rolled an
 * `<h2>`/`Typography.Title` instead produced four different title sizes and
 * three different bottom margins; this is the only place the page title size
 * is decided.
 */
export function PageHeader({ title, description, subtitle, breadcrumbs, actions }: PageHeaderProps) {
  const supportingText = description ?? subtitle
  return (
    <header className="mb-5 flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
      <div className="min-w-0">
        {breadcrumbs?.length ? <Breadcrumb className="mb-2" items={breadcrumbs.map((item) => ({ title: item }))} /> : null}
        <Typography.Title level={1} className="!mb-1 !text-xl !leading-7">
          {title}
        </Typography.Title>
        {supportingText ? (
          <Typography.Paragraph className="!mb-0 !text-ink-weak" ellipsis={{ rows: 2 }}>
            {supportingText}
          </Typography.Paragraph>
        ) : null}
      </div>
      {actions ? (
        <Space wrap className="max-w-full">
          {actions}
        </Space>
      ) : null}
    </header>
  )
}
