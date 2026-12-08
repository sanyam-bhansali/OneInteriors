'use client';

import { useEffect } from 'react';

const ASKED = 'site-location-asked';

/**
 * In the installed Site app (owner, 6 Dec 2026: "package this like a proper
 * apk so that we can give permission of location"), ask for the phone's
 * location once, as the app opens, so the Android permission prompt comes
 * up front and not in the middle of taking a site photo. In a browser tab
 * nothing is asked here; the photo screens ask when they need it.
 */
export function AskLocation() {
  useEffect(() => {
    try {
      const installed = window.matchMedia('(display-mode: standalone)').matches || new URLSearchParams(window.location.search).get('source') === 'app';
      if (!installed || !navigator.geolocation || window.localStorage.getItem(ASKED)) return;
      window.localStorage.setItem(ASKED, '1');
      navigator.geolocation.getCurrentPosition(
        () => undefined,
        () => undefined,
        { enableHighAccuracy: false, maximumAge: 5 * 60_000, timeout: 15_000 },
      );
    } catch {
      /* private mode or no storage: the photo screens ask when they need it */
    }
  }, []);
  return null;
}
