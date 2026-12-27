'use client';

import { useEffect, useRef } from 'react';

/** Rappelle `callback` à intervalle régulier tant que l'onglet est visible, et dès qu'il le redevient. */
export function usePolling(callback: () => void, intervalMs: number) {
  const callbackRef = useRef(callback);
  useEffect(() => { callbackRef.current = callback; }, [callback]);

  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === 'visible') callbackRef.current();
    };
    const timer = window.setInterval(tick, intervalMs);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [intervalMs]);
}
