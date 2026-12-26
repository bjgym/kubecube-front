import { createContext, useContext, useMemo, useSyncExternalStore } from 'react'

// The usable page width excludes navigation, padding and the scrollbar.
export const ContentWidthContext = createContext(Number.POSITIVE_INFINITY)

export function useCompactLayout(minWidth: number): boolean {
  return useContext(ContentWidthContext) < minWidth
}

export const compactNavigation = '(max-width: 991px)'

export function useMediaQuery(query: string): boolean {
  const media = useMemo(() => window.matchMedia(query), [query])
  return useSyncExternalStore(
    (notify) => {
      media.addEventListener('change', notify)
      return () => media.removeEventListener('change', notify)
    },
    () => media.matches,
  )
}
