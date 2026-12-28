// Options expose translated labels through getters. Keep the same lazy lookup
// in indexes created before the console initializes or changes its language.
export function labelsByValue<T extends string>(options: readonly { value: T; label: string }[]): Record<T, string> {
  const labels = Object.create(null) as Record<T, string>
  for (const option of options) {
    Object.defineProperty(labels, option.value, { enumerable: true, get: () => option.label })
  }
  return labels
}
