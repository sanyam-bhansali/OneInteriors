/**
 * Site mode as an app on the phone (owner, 6 Dec 2026: "make this an app",
 * for the site supervisors). The studio's web app manifest: installed from
 * studio.oneinteriors.in it opens site mode full-screen; signed out, the
 * studio sends them to its sign-in first, inside the same app.
 *
 * Kept apart from the clients' manifest (src/app/manifest.ts), which opens
 * the One Interiors app at /app. Tested in tests/studio-site-app.test.ts.
 */

/** Where the studio's manifest is served (app/studio/site/app.webmanifest/route.ts): under site mode, which a phone may open. */
export const STUDIO_SITE_MANIFEST_PATH = '/studio/site/app.webmanifest';

export const STUDIO_SITE_MANIFEST = {
  id: '/studio/site',
  name: 'Site · One Interiors Studio',
  short_name: 'Site',
  description: 'Site mode for the studio team: today’s sites, photo updates and snags.',
  start_url: '/studio/site?source=app',
  scope: '/studio',
  display: 'standalone',
  orientation: 'portrait',
  background_color: '#ffffff',
  theme_color: '#1F5C4D',
  categories: ['business', 'productivity'],
  icons: [
    { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
} as const;

/** The studio pages' metadata for installing: this manifest, and the home-screen name on an iPhone. */
export const STUDIO_APP_METADATA = {
  manifest: STUDIO_SITE_MANIFEST_PATH,
  appleWebApp: { capable: true, title: 'Site', statusBarStyle: 'default' as const },
};
