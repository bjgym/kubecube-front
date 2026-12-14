/**
 * Reading a Kubernetes resource quantity as the number the form shows.
 *
 * Kubernetes writes quantities with a suffix: `500m` is half a core, `1Gi` is
 * 1024 Mi, `20k` is 20000. The quota form stripped every non-digit character,
 * so a tenant's `500m` CPU limit read back as `500` (cores) and `1Gi` of
 * memory read back as `1` -- and the next save wrote those numbers back to the
 * cluster as a thousand-fold over- and under-grant.
 */

const DECIMAL_SUFFIX: Record<string, number> = {
  n: 1e-9,
  u: 1e-6,
  m: 1e-3,
  '': 1,
  k: 1e3,
  K: 1e3,
  M: 1e6,
  G: 1e9,
  T: 1e12,
  P: 1e15,
  E: 1e18,
}

const BINARY_SUFFIX: Record<string, number> = {
  Ki: 1024,
  Mi: 1024 ** 2,
  Gi: 1024 ** 3,
  Ti: 1024 ** 4,
  Pi: 1024 ** 5,
  Ei: 1024 ** 6,
}

/**
 * Splits a quantity into a plain number and its unit family.
 *
 * `{ value: 500, scale: 1/1000, binary: false }` for `500m`;
 * `{ value: 1, scale: 1024**3, binary: true }` for `1Gi`.
 */
export function parseQuantity(raw: unknown): { value: number; scale: number; binary: boolean } | null {
  const text = String(raw ?? '').trim()
  if (!text) return null
  const match = /^(-?\d+(?:\.\d+)?)([A-Za-z]*)$/.exec(text)
  if (!match) return null
  const value = Number(match[1])
  const suffix = match[2] || ''
  if (!Number.isFinite(value)) return null
  if (suffix in BINARY_SUFFIX) return { value, scale: BINARY_SUFFIX[suffix]!, binary: true }
  if (suffix in DECIMAL_SUFFIX) return { value, scale: DECIMAL_SUFFIX[suffix]!, binary: false }
  // An exponent form such as `1e3`.
  if (/^e\d+$/i.test(suffix)) return { value, scale: Number(`1${suffix}`), binary: false }
  return null
}

export type QuantityFamily = 'cpu' | 'memory' | 'count'

/**
 * The number the quota form edits, in that field's own unit.
 *
 * CPU is shown in cores (so `500m` becomes `0.5`), memory in Gi, and a plain
 * count stays a count. A quantity that cannot be parsed is `null`, never zero:
 * a broken quota must not silently become a zero limit.
 */
export function quantityForForm(raw: unknown, family: QuantityFamily): number | null {
  const parsed = parseQuantity(raw)
  if (!parsed) return null
  if (family === 'cpu') return parsed.value * parsed.scale
  if (family === 'memory') {
    const bytes = parsed.value * parsed.scale
    return bytes / 1024 ** 3
  }
  return parsed.value * parsed.scale
}

/**
 * The quantity a form value writes, in that field's own unit.
 *
 * An empty field returns `null`, which the caller omits: a form opened on a
 * quantity the console could not read must not save a zero limit in its place.
 * An explicit `0` is a real zero limit and is written.
 */
export function quantityFromForm(value: number | string | null | undefined, family: QuantityFamily): string | null {
  if (value === undefined || value === null || value === '') return null
  const number = Number(value)
  if (!Number.isFinite(number) || number < 0) return null
  if (family === 'memory') return `${number}Gi`
  return String(number)
}

/** The `hard` map for a form, with unread fields omitted. */
export function hardFromForm(form: Record<string, number | string | null | undefined>): Record<string, string> {
  const hard: Record<string, string> = {}
  for (const [key, value] of Object.entries(form)) {
    const quantity = quantityFromForm(
      value,
      key.includes('memory') || key.includes('storage') ? 'memory' : key.includes('gpu') ? 'count' : 'cpu',
    )
    if (quantity !== null) hard[key] = quantity
  }
  return hard
}
