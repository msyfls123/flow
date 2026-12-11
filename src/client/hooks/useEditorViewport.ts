import { useEffect } from 'react';

/**
 * Keeps the editor sized to the visual viewport so the mobile keyboard cannot
 * grow the layout or push the toolbar off-screen. Exposes:
 * - `--app-height`: visible viewport height
 * - `--app-top`: visual viewport offset from the layout viewport
 * - `--app-quarter`: a quarter of the visible height (mobile drawer cap)
 */
export function useEditorViewport(): void {
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add('flow-editor');

    const viewport = window.visualViewport;
    let frame = 0;

    const apply = () => {
      frame = 0;
      const height = viewport?.height ?? window.innerHeight;
      const top = viewport?.offsetTop ?? 0;
      root.style.setProperty('--app-height', `${height}px`);
      root.style.setProperty('--app-top', `${top}px`);
      root.style.setProperty('--app-quarter', `${height / 4}px`);
      root.style.setProperty(
        '--app-bottom',
        `${Math.max(0, window.innerHeight - height - top)}px`,
      );
    };

    const schedule = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(apply);
    };

    apply();
    viewport?.addEventListener('resize', schedule);
    viewport?.addEventListener('scroll', schedule);
    window.addEventListener('resize', schedule);
    window.addEventListener('orientationchange', schedule);

    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      viewport?.removeEventListener('resize', schedule);
      viewport?.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('orientationchange', schedule);
      root.classList.remove('flow-editor');
      root.style.removeProperty('--app-height');
      root.style.removeProperty('--app-top');
      root.style.removeProperty('--app-quarter');
      root.style.removeProperty('--app-bottom');
    };
  }, []);
}
