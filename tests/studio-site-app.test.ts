import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { STUDIO_APP_METADATA, STUDIO_SITE_MANIFEST, STUDIO_SITE_MANIFEST_PATH } from '@/modules/studio/site-app';
import { phoneMayOpen } from '@/modules/studio/phone-rules';
import { STUDIO_SIGN_IN } from '@/lib/host';

/** Site mode as an app on the phone (owner, 6 Dec 2026: "make this an app", for the site supervisors). */
describe('the studio Site app', () => {
  it('opens site mode, full-screen, with the sign-in inside the app', () => {
    expect(STUDIO_SITE_MANIFEST.short_name).toBe('Site');
    expect(STUDIO_SITE_MANIFEST.display).toBe('standalone');
    expect(STUDIO_SITE_MANIFEST.start_url.startsWith('/studio/site')).toBe(true);
    expect(STUDIO_SIGN_IN.startsWith(STUDIO_SITE_MANIFEST.scope)).toBe(true);
  });

  it('is reachable from a phone: its manifest and its start page are both site mode', () => {
    expect(phoneMayOpen(STUDIO_SITE_MANIFEST_PATH)).toBe(true);
    expect(phoneMayOpen(STUDIO_SITE_MANIFEST.start_url.split('?')[0]!)).toBe(true);
  });

  it('is linked from every studio page and the studio sign-in, not the clients’ app', () => {
    expect(STUDIO_APP_METADATA.manifest).toBe(STUDIO_SITE_MANIFEST_PATH);
    expect(readFileSync('src/app/studio/layout.tsx', 'utf8')).toContain('...STUDIO_APP_METADATA');
    expect(readFileSync('src/app/studio-sign-in/page.tsx', 'utf8')).toContain('...STUDIO_APP_METADATA');
    expect(readFileSync('src/app/studio/site/app.webmanifest/route.ts', 'utf8')).toContain('STUDIO_SITE_MANIFEST');
    // The clients' app stays as it was.
    expect(readFileSync('src/app/manifest.ts', 'utf8')).toContain("start_url: '/app?source=app'");
  });
});
