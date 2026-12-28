import { msg } from '@/shell/i18n/messages'
import { Context, Service } from '@deepseek-ai/cordis'
import { createContext, useContext, useSyncExternalStore } from 'react'
import { accountFromLogin, authApi, type LoginPayload, type LoginResponse } from '@/api/auth'
import { ApiError } from '@/api/http'
import type { RoleIdentities, UserAccount } from '@/types/api'
import { storage } from '@/utils/storage'
import { hasAnyRole, managerRoles } from '@/config/access'
import { registerUnauthorizedHandler } from '@/utils/unauthorized'

export type SessionStatus = 'unknown' | 'authenticated' | 'unauthenticated'

export interface AuthState {
  signOutReason?: 'expired' | 'manual'
  user: UserAccount | null
  identities: RoleIdentities
  sessionStatus: SessionStatus
  loading: boolean
  error: string | null
}

export class AuthService extends Service {
  static readonly provide = 'auth'

  private state: AuthState
  private readonly listeners = new Set<() => void>()
  private initializePromise: Promise<UserAccount | null> | null = null

  constructor(ctx: Context) {
    super(ctx, 'auth')
    const user = storage.getJSON<UserAccount>('user')
    this.state = Object.freeze({
      user,
      identities: {},
      sessionStatus: user ? 'unknown' : 'unauthenticated',
      loading: false,
      error: null,
    })
    const removeHandler = registerUnauthorizedHandler(() => this.handleUnauthorized())
    ctx.effect(() => removeHandler)
  }

  get user(): UserAccount | null {
    return this.state.user
  }

  get identities(): RoleIdentities {
    return this.state.identities
  }

  get sessionStatus(): SessionStatus {
    return this.state.sessionStatus
  }

  get canManage(): boolean {
    return hasAnyRole(this.state.identities, managerRoles)
  }

  list(): AuthState {
    return this.state
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  initialize(): Promise<UserAccount | null> {
    if (this.initializePromise) return this.initializePromise
    const user = this.state.user
    if (!user) {
      this.update({ sessionStatus: 'unauthenticated', loading: false, error: null })
      return Promise.resolve(null)
    }
    if (this.state.sessionStatus === 'authenticated') return Promise.resolve(user)
    this.initializePromise = this.loadIdentities(user)
    return this.initializePromise
  }

  async login(payload: LoginPayload): Promise<UserAccount> {
    this.update({ loading: true, error: null, sessionStatus: 'unknown' })
    try {
      const response = await authApi.login(payload)
      return await this.loginWithResponse(response)
    } catch (error) {
      this.update({
        loading: false,
        error: errorMessage(error),
        sessionStatus: this.state.user ? 'unknown' : 'unauthenticated',
      })
      throw error
    }
  }

  async loginWithResponse(response: LoginResponse): Promise<UserAccount> {
    const user = accountFromLogin(response)
    storage.setJSON('user', user)
    this.state = Object.freeze({
      user,
      identities: {},
      sessionStatus: 'unknown',
      loading: true,
      error: null,
    })
    this.notify()
    this.initializePromise = null
    const authenticated = await this.initialize()
    if (!authenticated) throw new Error(msg('登录响应缺少用户信息'))
    return authenticated
  }

  logout(reason: 'expired' | 'manual' = 'manual'): void {
    storage.remove('user')
    this.initializePromise = null
    this.state = Object.freeze({
      signOutReason: reason,
      user: null,
      identities: {},
      sessionStatus: 'unauthenticated',
      loading: false,
      error: null,
    })
    this.notify()
  }

  handleUnauthorized(): void {
    if (this.state.sessionStatus === 'unauthenticated' && !this.state.user) return
    this.logout('expired')
  }

  private async loadIdentities(user: UserAccount): Promise<UserAccount | null> {
    this.update({ loading: true, error: null, sessionStatus: 'unknown' })
    try {
      const identities = await authApi.identities(user.AccountId)
      this.state = Object.freeze({
        ...this.state,
        user,
        identities,
        sessionStatus: 'authenticated',
        loading: false,
        error: null,
      })
      this.notify()
      return user
    } catch (error) {
      const unauthorized = error instanceof ApiError && error.status === 401
      if (unauthorized) this.logout('expired')
      else {
        this.update({
          loading: false,
          error: errorMessage(error),
          sessionStatus: 'unknown',
        })
      }
      throw error
    } finally {
      this.initializePromise = null
    }
  }

  private update(patch: Partial<AuthState>): void {
    this.state = Object.freeze({ ...this.state, ...patch })
    this.notify()
  }

  private notify(): void {
    for (const listener of this.listeners) listener()
  }
}

export const AuthContext = createContext<AuthService | null>(null)

export function useAuthService(): AuthService {
  const service = useContext(AuthContext)
  if (!service) throw new Error('useAuthService must be used inside AuthContext.Provider')
  return service
}

export function useAuthState(): AuthState {
  const service = useAuthService()
  return useSyncExternalStore(
    (listener) => service.subscribe(listener),
    () => service.list(),
  )
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    auth: AuthService
  }
}
