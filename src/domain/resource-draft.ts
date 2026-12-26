// Apply only the edits made in the form. The source can contain fields
// the form cannot render, or omit defaults displayed by its controls.
export function applyFormChanges<T>(source: T, initial: T, edited: T): T {
  const isMap = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value))
  const merge = (original: unknown, before: unknown, after: unknown): unknown => {
    if (JSON.stringify(before) === JSON.stringify(after)) return original
    if (after === undefined) return undefined
    if (Array.isArray(after) && Array.isArray(before) && Array.isArray(original)) {
      return after.map((item, index) => {
        const named = isMap(item) && typeof item.name === 'string' && item.name
        const position = named ? before.findIndex((row) => row?.name === item.name) : index
        return position < 0 || position >= original.length ? item : merge(original[position], before[position], item)
      })
    }
    if (!isMap(before) || !isMap(after) || !isMap(original)) return after
    const result = { ...original }
    for (const field of new Set([...Object.keys(before), ...Object.keys(after)])) {
      const value = merge(original[field], before[field], after[field])
      if (value === undefined) delete result[field]
      else Object.defineProperty(result, field, { value, enumerable: true, configurable: true, writable: true })
    }
    return result
  }
  return merge(source, initial, edited) as T
}
