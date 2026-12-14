import { Typography } from 'antd'

/** The console's mapped code block, so a token edit reaches every preview. */
const codeBlock = 'm-0 max-h-72 overflow-auto whitespace-pre-wrap break-all rounded-md border border-line-soft bg-lane p-3 text-xs font-mono text-ink'

export function JsonPreview({ value, empty = '暂无数据' }: { value: unknown; empty?: string }) {
  if (value === undefined || value === null || value === '') {
    return <Typography.Text type="secondary">{empty}</Typography.Text>
  }
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2)
  return <pre className={codeBlock}>{text}</pre>
}
