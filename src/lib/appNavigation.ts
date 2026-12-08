export type AppSurfaceType = 'tracking' | 'storefront' | 'inventory' | 'operations';

export const APP_NAVIGATE_EVENT = 'mido:navigate';

export function resolveBasePathPrefix(pathname: string): string {
  return /^\/MidoOpticWeb(?=\/|$)/.test(pathname) ? '/MidoOpticWeb' : '';
}

export function normalizeAppPath(pathname: string): string {
  return pathname.replace(/^\/MidoOpticWeb(?=\/|$)/, '') || '/';
}

export function resolveAppSurface(pathname: string, hash = ''): AppSurfaceType {
  const path = normalizeAppPath(pathname);
  if (
    path === '/track' ||
    path.startsWith('/track/') ||
    path === '/tracking' ||
    path.startsWith('/tracking/')
  ) {
    return 'tracking';
  }
  if (
    path === '/shop' ||
    path.startsWith('/shop/') ||
    path === '/shop-admin' ||
    path.startsWith('/shop-admin/')
  ) {
    return 'storefront';
  }
  if (
    path === '/inventory' ||
    path.startsWith('/inventory/') ||
    hash === '#standalone-inventory'
  ) {
    return 'inventory';
  }
  return 'operations';
}

export function buildAppUrl(targetPathAndHash: string, currentPathname?: string): string {
  const normalizedTarget = targetPathAndHash.startsWith('/')
    ? targetPathAndHash
    : `/${targetPathAndHash}`;
  const base =
    currentPathname !== undefined
      ? resolveBasePathPrefix(currentPathname)
      : typeof window !== 'undefined'
        ? resolveBasePathPrefix(window.location.pathname)
        : '';
  return `${base}${normalizedTarget}`;
}

export function navigateAppInPlace(targetPathAndHash: string): void {
  if (typeof window === 'undefined') return;
  const targetUrl = buildAppUrl(targetPathAndHash, window.location.pathname);
  try {
    window.history.pushState({}, '', targetUrl);
    window.dispatchEvent(new CustomEvent(APP_NAVIGATE_EVENT, { detail: { url: targetUrl } }));
    window.scrollTo({ top: 0 });
  } catch {
    window.location.assign(targetUrl);
  }
}
