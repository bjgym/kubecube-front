import { useState } from 'react'
import { Input } from 'antd'
import { Search } from 'lucide-react'
import { useMessage } from '@/shell/i18n/messages'

export function SessionKindNav({ kinds, active, onSelect }: { kinds: string[]; active: string; onSelect: (kind: string) => void }) {
  const msg = useMessage()
  const [keyword, setKeyword] = useState('')
  const filtered = kinds.filter((kind) => kind.toLowerCase().includes(keyword.trim().toLowerCase()))
  return (
    <div className="session-kind-nav" data-test="wizard-kind-nav">
      <Input
        allowClear
        prefix={<Search size={14} />}
        placeholder={msg('搜索资源类型')}
        aria-label={msg('搜索资源类型')}
        value={keyword}
        onChange={(event) => setKeyword(event.target.value)}
      />
      <div className="mt-2 flex flex-col gap-1">
        <button type="button" aria-pressed={active === ''} onClick={() => onSelect('')}>
          {msg('全部资源')}
        </button>
        {!filtered.length && <span className="p-2 text-xs text-ink-weak">{msg('没有匹配的资源类型')}</span>}
        {filtered.map((kind) => (
          <button key={kind} type="button" aria-pressed={active === kind} onClick={() => onSelect(kind)}>
            {kind}
          </button>
        ))}
      </div>
    </div>
  )
}
