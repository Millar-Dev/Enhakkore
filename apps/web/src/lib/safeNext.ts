/**
 * Where to go after signing in or onboarding. Only a path on this website is accepted:
 * it must start with one "/" and must not start with "//" or "/\" (browsers read both
 * as another website), so a link such as /signin?next=https://evil.example or
 * next=javascript:… cannot send a member off the site.
 */
export function safeNext(next: string | null | undefined, fallback: string): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return fallback;
  if (/[\u0000-\u001f\u007f]/.test(next)) return fallback;
  return next;
}
