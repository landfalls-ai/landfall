// refreshRefusal.ts — which `/auth/session-refresh` answers end a session.
//
// The endpoint collapses every refusal (unknown, expired, reused, revoked)
// into one 401; 400 and 403 are kept for safety. Anything else (a 5xx while a
// deploy restarts the API, a 429 from the edge rate limit) says nothing about
// the token, and treating it as a refusal signed people out (2026-09-27).
export function isRefreshRefusal(status: number): boolean {
  return status === 400 || status === 401 || status === 403;
}
