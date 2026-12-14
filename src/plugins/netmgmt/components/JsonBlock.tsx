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
              <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-all rounded-md border border-line-soft bg-lane p-3 text-xs font-mono">
                {JSON.stringify(value ?? null, null, 2)}
              </pre>
            </Typography.Paragraph>
          ),
        },
      ]}
    />
  )
}
