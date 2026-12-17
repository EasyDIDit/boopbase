/**
 * Form-origin (CSRF) check for cookie-signed requests (Dec 16, 2026 security fix).
 * A state-changing /api request that carries the Boop session cookie must come from a Boop page: its Origin (or, when a
 * browser leaves Origin out, its Referer) has to be this site's host or a boopbase.com host. Requests without the session
 * cookie (server-to-server calls signed with HMAC or an API key, cron) are not affected, because there is no cookie to abuse.
 */
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function hostOf(value: string | null | undefined): string | null {
  if (!value || value === 'null') return null;
  try {
    return new URL(value).host.toLowerCase();
  } catch {
    return null;
  }
}

export function allowedHost(host: string, requestHost: string): boolean {
  const h = host.toLowerCase();
  const own = requestHost.toLowerCase();
  if (own && h === own) return true;
  return h === 'boopbase.com' || h.endsWith('.boopbase.com');
}

export function csrfBlocked(input: {
  method: string;
  pathname: string;
  hasSessionCookie: boolean;
  origin: string | null;
  referer: string | null;
  requestHost: string;
}): boolean {
  if (SAFE_METHODS.has(input.method.toUpperCase())) return false;
  if (!input.pathname.startsWith('/api/')) return false;
  if (!input.hasSessionCookie) return false;
  const from = hostOf(input.origin) ?? hostOf(input.referer);
  if (!from) return true;
  return !allowedHost(from, input.requestHost);
}
