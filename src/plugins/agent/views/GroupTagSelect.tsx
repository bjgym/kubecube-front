import { Select, type SelectProps } from 'antd'
import { useState } from 'react'

/** Keep the dialog actions reachable after a choice. Typing the next tag reopens the list. */
export function GroupTagSelect({ onChange, showSearch, ...props }: SelectProps<string[]>) {
  const [open, setOpen] = useState(false)
  return (
    <Select<string[]>
      {...props}
      mode="tags"
      tokenSeparators={[',', '，', '\n']}
      open={open}
      onOpenChange={setOpen}
      onChange={(values, options) => {
        setOpen(false)
        onChange?.(values, options)
      }}
      showSearch={{
        ...(typeof showSearch === 'object' ? showSearch : {}),
        onSearch: (input) => {
          if (input) setOpen(true)
        },
      }}
    />
  )
}
