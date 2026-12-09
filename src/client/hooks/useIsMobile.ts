import { useSyncExternalStore } from 'react';

function subscribe(onChange: () => void) {
  if (typeof window === 'undefined') return () => {};
  const media = window.matchMedia('(max-width: 1023px)');
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
}

function getSnapshot() {
  return typeof window !== 'undefined' && window.matchMedia('(max-width: 1023px)').matches;
}

function getServerSnapshot() {
  return false;
}

/**
 * True on screens narrower than the `lg` breakpoint. Kept in sync with the
 * desktop Inspector's `lg:flex` breakpoint.
 */
export function useIsMobile(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
