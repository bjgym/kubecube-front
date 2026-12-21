const DEFAULT_BRAND = 'KubeCube'

/**
 * The build-time product name. The old Vue console read the same
 * `VITE_BRAND_NAME` build argument for its logo, login and tab title, so a
 * branded image keeps working in the React shell instead of ignoring the ARG.
 */
export function brandName(): string {
  const configured = import.meta.env.VITE_BRAND_NAME
  return typeof configured === 'string' && configured.trim() ? configured.trim() : DEFAULT_BRAND
}
