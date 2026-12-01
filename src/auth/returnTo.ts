export const LOGIN_RETURN_COOKIE = 'erpnext_login_return_to';

export function safeReturnTo(value: unknown): string | null {
  if (typeof value !== 'string' || !value.startsWith('/')) return null;

  try {
    const target = new URL(value, 'https://erpnext.invalid');
    if (target.origin !== 'https://erpnext.invalid') return null;
    if (target.pathname === '/login' || target.pathname.startsWith('/auth/')) return null;
    return `${target.pathname}${target.search}${target.hash}`;
  } catch {
    return null;
  }
}
