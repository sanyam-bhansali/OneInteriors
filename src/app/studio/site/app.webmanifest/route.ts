import { STUDIO_SITE_MANIFEST } from '@/modules/studio/site-app';

/**
 * The studio's own install (owner, 6 Dec 2026: "make this an app", for the
 * site supervisors): on a phone, "Install app" on the studio adds a "Site"
 * icon that opens site mode full-screen, not the clients' One Interiors app
 * (src/app/manifest.ts). Under /studio/site so a phone may fetch it
 * (studio/phone-rules.ts). Linked from the studio's pages and its sign-in.
 */
export const dynamic = 'force-static';

export function GET(): Response {
  return new Response(JSON.stringify(STUDIO_SITE_MANIFEST), {
    headers: { 'Content-Type': 'application/manifest+json', 'Cache-Control': 'public, max-age=3600' },
  });
}
