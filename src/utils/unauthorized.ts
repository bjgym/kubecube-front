import type { StoredLocation } from './last-location'

export type UnauthorizedHandler = (location: StoredLocation) => void

let registeredHandler: UnauthorizedHandler | null = null

export function registerUnauthorizedHandler(handler: UnauthorizedHandler): () => void {
  registeredHandler = handler
  return () => {
    if (registeredHandler === handler) registeredHandler = null
  }
}

export function notifyUnauthorizedHandler(location: StoredLocation): void {
  registeredHandler?.(location)
}

export function createUnauthorizedGate(windowMs = 1000): (now?: number) => boolean {
  let lastHandled = 0
  return (now = Date.now()) => {
    if (lastHandled && now - lastHandled < windowMs) return false
    lastHandled = now
    return true
  }
}
