import { Breadcrumb, Space, Typography } from 'antd'
import type { ReactNode } from 'react'

export interface PageHeaderProps {
  title: ReactNode
  description?: ReactNode
  subtitle?: ReactNode
  breadcrumbs?: ReactNode[]
  actions?: ReactNode
}

export function PageHeader({ title, description, subtitle, breadcrumbs, actions }: PageHeaderProps) {
  const supportingText = description ?? subtitle
  return (
    <header className="mb-5 flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
      <div className="min-w-0">
        {breadcrumbs?.length ? <Breadcrumb className="mb-2" items={breadcrumbs.map((item) => ({ title: item }))} /> : null}
        <Typography.Title level={2} className="!mb-1 !text-[20px] !leading-7">
          {title}
        </Typography.Title>
        {supportingText ? (
          <Typography.Paragraph className="!mb-0 !text-[var(--color-text-weak)]" ellipsis={{ rows: 2 }}>
            {supportingText}
          </Typography.Paragraph>
        ) : null}
      </div>
      {actions ? (
        <Space wrap className="shrink-0">
          {actions}
        </Space>
      ) : null}
    </header>
  )
}
