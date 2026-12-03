import { Typography } from 'antd'

export function JsonPreview({ value, empty = '暂无数据' }: { value: unknown; empty?: string }) {
  if (value === undefined || value === null || value === '') {
    return <Typography.Text type="secondary">{empty}</Typography.Text>
  }
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2)
  return <pre className="agentenv-code">{text}</pre>
}
