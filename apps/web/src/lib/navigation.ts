import { formatDateTime } from './format';

/**
 * Only allow same-origin, in-app paths as a post-login destination.
 * Rejects protocol-relative URLs, backslashes, control characters and the login page itself.
 */
export function safeNextPath(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const value = raw.trim();
  if (!value || value.length > 500) return null;
  if (!value.startsWith('/') || value.startsWith('//')) return null;
  if (value.includes('\\') || /[\u0000-\u001f\u007f]/.test(value)) return null;
  if (value === '/login' || value.startsWith('/login?') || value.startsWith('/login#') || value.startsWith('/login/')) {
    return null;
  }
  return value;
}

/**
 * The canonical share link: opening it as a guest who can still leave a wish
 * automatically opens the "hang a wish" sheet once. Used for the link input,
 * copy-link, invite copy, system share, the QR code and the invitation poster.
 */
export function shareUrlFor(shareCode: string): string {
  return `${window.location.origin}/t/${encodeURIComponent(shareCode)}?wish=1`;
}

export function inviteTextFor(options: { title: string; unlockAt: string; url: string }): string {
  const date = formatDateTime(options.unlockAt, { year: true, weekday: false });
  return [
    `「${options.title}」已经种好啦。`,
    `来挂一颗祝福吧，等 ${date} 一起拆开。`,
    options.url,
  ].join('\n');
}

/** Login URL that returns the visitor to the current page after signing in. */
export function loginHrefFor(nextPath: string | null | undefined): string {
  const next = safeNextPath(nextPath ?? null);
  return next ? `/login?next=${encodeURIComponent(next)}` : '/login';
}
