import { lazy, Suspense, useEffect, useState } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { APP_NAVIGATE_EVENT, resolveAppSurface } from './lib/appNavigation';

const Storefront = lazy(() => import('./shop/ShopApp').then((module) => ({ default: module.ShopApp })));
const Operations = lazy(() => import('./OperationsApp').then((module) => ({ default: module.OperationsApp })));
const StandaloneTracking = lazy(() =>
  import('./tracking/TrackingApp').then((module) => ({ default: module.TrackingApp }))
);
const StandaloneInventory = lazy(() =>
  import('./inventory/InventoryApp').then((module) => ({ default: module.InventoryApp }))
);

function AppSurface() {
  const [surface, setSurface] = useState(() =>
    resolveAppSurface(window.location.pathname, window.location.hash)
  );

  useEffect(() => {
    const syncSurface = () => {
      setSurface(resolveAppSurface(window.location.pathname, window.location.hash));
    };
    window.addEventListener('popstate', syncSurface);
    window.addEventListener('hashchange', syncSurface);
    window.addEventListener(APP_NAVIGATE_EVENT, syncSurface);
    return () => {
      window.removeEventListener('popstate', syncSurface);
      window.removeEventListener('hashchange', syncSurface);
      window.removeEventListener(APP_NAVIGATE_EVENT, syncSurface);
    };
  }, []);

  return (
    <Suspense fallback={<div className="min-h-screen grid place-items-center text-sm text-slate-500">mido optics</div>}>
      {surface === 'tracking' ? (
        <StandaloneTracking />
      ) : surface === 'storefront' ? (
        <Storefront />
      ) : surface === 'inventory' ? (
        <StandaloneInventory />
      ) : (
        <Operations />
      )}
    </Suspense>
  );
}

export default function App() {
  return <ErrorBoundary><AppSurface /></ErrorBoundary>;
}
