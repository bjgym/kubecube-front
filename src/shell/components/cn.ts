/**
 * Joins class names, dropping falsy entries.
 *
 * The primitives take a `className` prop so a caller can adjust spacing in
 * place. They never take colour, radius or type overrides: those are the
 * contract the primitives exist to keep.
 */
export function cn(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(' ')
}
