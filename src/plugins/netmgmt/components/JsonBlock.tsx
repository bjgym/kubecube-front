import { Collapse, Typography } from 'antd'
import { CodeBlock } from '@/shell/components/primitives.tsx'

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
              <CodeBlock wrap="anywhere">{JSON.stringify(value ?? null, null, 2)}</CodeBlock>
            </Typography.Paragraph>
          ),
        },
      ]}
    />
  )
}
