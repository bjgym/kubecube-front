import { msg } from '@/shell/i18n/messages'
import { Typography } from 'antd'
import { CodeBlock } from '@/shell/components/primitives.tsx'

/** One JSON preview for the console; the block itself is the shell's. */
export function JsonPreview({ value, empty = msg('暂无数据') }: { value: unknown; empty?: string }) {
  if (value === undefined || value === null || value === '') {
    return <Typography.Text type="secondary">{empty}</Typography.Text>
  }
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2)
  return <CodeBlock wrap="anywhere">{text}</CodeBlock>
}
