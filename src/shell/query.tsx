import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useEffect, useRef, useState, type ReactNode } from 'react'

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: Infinity,
        gcTime: 10 * 60 * 1000,
        refetchOnWindowFocus: false,
        retry: 1,
      },
      mutations: { retry: false },
    },
  })
}

export function QueryProvider({ identity, children }: { identity?: string | null; children: ReactNode }) {
  const [queryClient] = useState(createQueryClient)
  const previousIdentity = useRef(identity)

  useEffect(() => {
    if (previousIdentity.current === identity) return
    previousIdentity.current = identity
    queryClient.clear()
  }, [identity, queryClient])

  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
}
