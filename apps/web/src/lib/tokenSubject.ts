// tokenSubject — the session token's `sub`, read client-side for DISPLAY
// decisions only (Main-Context Governance, feature 20260903-101046: which
// waiting findings are the viewer's own, so the widget can offer "Withdraw").
//
// No signature is checked here and none needs to be: the server is the
// authority on every write, and `AdmissionService.withdraw` refuses a
// non-author regardless of what this returns. Same base64url decode the redeem
// and connect pages already use (`RedeemSharePage.tsx`, `ConnectAssistantPage.tsx`).
export function tokenSubject(token: string | null | undefined): string | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length < 2) return null;
  try {
    const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/'))) as { sub?: unknown };
    return typeof payload.sub === 'string' && payload.sub ? payload.sub : null;
  } catch {
    return null;
  }
}
