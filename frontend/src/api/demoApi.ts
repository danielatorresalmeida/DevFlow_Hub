import { apiRequest } from './apiClient'
import type { AuthSession, LoginResponse } from '../types/auth'

// A separate build-time opt-in. The server independently decides whether
// allocation is enabled. Never use this switch as an authorisation boundary.
export function isDemoMode(): boolean {
  return import.meta.env.VITE_DEMO_MODE === 'true'
}

export function startDemoSession(): Promise<LoginResponse> {
  return apiRequest<LoginResponse>('/api/demo/session', {
    method: 'POST',
    headers: { 'X-DevFlow-Demo': '1' },
    cache: 'no-store',
  })
}

export function endDemoSession(session: AuthSession): Promise<void> {
  return apiRequest<void>('/api/demo/session/end', {
    method: 'POST',
    cache: 'no-store',
    signal: AbortSignal.timeout(10000),
  }, session)
}
