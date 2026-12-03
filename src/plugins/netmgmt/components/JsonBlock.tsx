import { Collapse, Typography } from 'antd'

export function JsonBlock({ title, value, open = false }: { title: string; value: unknown; open?: boolean }) {
  return (
    <Collapse
      size="small"
      defaultActiveKey={open ? ['json'] : undefined}
      items={[
        {
          key: 'json',
          label: title,
          children: (
            <Typography.Paragraph>
              <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-all rounded border border-[var(--color-line-soft)] bg-[var(--color-bg-layout)] p-3 text-xs">
                {JSON.stringify(value ?? null, null, 2)}
              </pre>
            </Typography.Paragraph>
          ),
        },
      ]}
    />
  )
}
