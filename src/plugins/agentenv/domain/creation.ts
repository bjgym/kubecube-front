import type { EnvironmentVariable, MiddlewarePreset } from './types'

interface VariableDraft {
  env_overrides?: string
  env_groups?: string[]
  env_values?: Record<string, string>
  env_secret_sources?: Record<string, 'credential' | 'manual'>
  env_credential_refs?: Record<string, number>
}

export function environmentInputs(values: VariableDraft, schema: EnvironmentVariable[]) {
  const entries = new Map<string, string>()
  const reserved = new Set(schema.map((v) => v.key))
  const credentialRefs: Record<string, number> = {}
  const errors: string[] = []
  for (const [index, raw] of (values.env_overrides ?? '').split('\n').entries()) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const sep = line.indexOf('=')
    const key = line.slice(0, sep).trim()
    const where = '第 ' + (index + 1) + ' 行'
    if (sep < 1 || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) errors.push(where + ' 请使用 KEY=VALUE 格式')
    else if (reserved.has(key)) errors.push(where + ' ' + key + ' 已在模板定义，请在实例参数中修改')
    else if (entries.has(key)) errors.push(where + ' ' + key + ' 重复')
    else entries.set(key, line.slice(sep + 1).trim())
  }
  if (errors.length) throw new Error(errors.join('。'))
  for (const variable of schema) {
    const { group, key } = variable
    if (group && !values.env_groups?.includes(group)) continue
    if (variable.type === 'secret' && variable.credential_type && values.env_secret_sources?.[key] !== 'manual') {
      const id = values.env_credential_refs?.[key]
      if (id) credentialRefs[key] = id
      else if (variable.required) throw new Error('请为 ' + key + ' 选择凭据')
    } else {
      const text = values.env_values?.[key]?.trim()
      if (text) entries.set(key, text)
      else if (variable.required) throw new Error('请填写 ' + key)
    }
  }
  return { overrides: Object.fromEntries(entries), credentialRefs }
}

export function presetChanges(presets: MiddlewarePreset[], submitted: MiddlewarePreset[], replace: boolean) {
  const original = presets.map((p) => p.alias)
  const aliases = submitted.map((p) => p?.alias?.trim()).filter(Boolean)
  const final = [...new Set([...(replace ? [] : original), ...aliases])]
  return {
    final,
    removed: original.filter((name) => !final.includes(name)),
    added: aliases.filter((name) => !original.includes(name)),
    overridden: aliases.filter((name) => original.includes(name)),
    duplicates: aliases.filter((name, i) => aliases.indexOf(name) !== i),
  }
}
