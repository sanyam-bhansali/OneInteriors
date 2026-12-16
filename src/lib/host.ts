/**
 * Which of the three products is this request for?
 *
 * One deployment serves three audiences that have nothing to do with each
 * other: the studios who run their practice on us, the two or three of us who
 * run operations, and the homeowners the marketplace is for. Until now they
 * were all one origin and told apart only by a path prefix.
 *
 * They are now told apart by hostname:
 *
 *   studio.oneinteriors.in   the practice software
 *   ops.oneinteriors.in      the console
 *   oneinteriors.in          the public site
 *   app.oneinteriors.in      the clients' project app (APP_HOST, 1 Nov 2026)
 *
 * ## Why this is worth doing rather than just tidy
 *
 * **The customer software stops having a public address.** While it is behind
 * a waitlist, the strongest possible gate is not a flag somebody can
 * misconfigure — it is that no hostname routes to it. A `/match` typed into a
 * browser reaches nothing, because nothing answers for it on any host we have
 * pointed at this app.
 *
 * It also means an ops session cookie is never sent to the studio host and
 * vice versa. Cookies are host-only by default — we do not set a `domain` —
 * so splitting the hosts splits the sessions, with no extra code and nothing
 * to remember. See `session.ts`; if anybody ever adds `domain` there, that
 * property is lost and this file's second paragraph becomes false.
 *
 * ## Degrading to one host
 *
 * When `STUDIO_HOST` and `OPS_HOST` are unset — local development, preview
 * deployments, and production until the DNS is cut over — every request is
 * `'all'` and the app behaves exactly as it did before: one origin, paths for
 * everything. That is deliberate. A change that only works once DNS is right
 * cannot be tested before it is live, which is the worst moment to find out.
 *
 * Pure, per CONTRIBUTING §9.5 — no `server-only`, because middleware runs on
 * the edge runtime and the tests import it directly.
 */

export type Audience = 'studio' | 'ops' | 'public' | 'app' | 'all';

/**
 * What these functions read.
 *
 * An open shape rather than a closed one, because `process.env` carries an
 * index signature and TypeScript refuses to pass it to an object type with no
 * properties in common. Naming it once also means a test can hand in a plain
 * object with only the keys it cares about.
 */
export interface HostEnv {
  STUDIO_HOST?: string | undefined;
  OPS_HOST?: string | undefined;
  PUBLIC_HOST?: string | undefined;
  /** The clients' project app, app.oneinteriors.in (owner, 1 Nov 2026). */
  APP_HOST?: string | undefined;
  CUSTOMER_LIVE?: string | undefined;
  /** The project app alone, without the choosing journey (owner, 1 Nov 2026). */
  CUSTOMER_PROJECTS_LIVE?: string | undefined;
  [key: string]: string | undefined;
}

/**
 * Strip the port and lowercase. `Host` carries `:3000` locally and can arrive
 * with odd casing; neither is part of the identity we are matching on.
 */
export function normaliseHost(host: string | null | undefined): string {
  if (!host) return '';
  return host.split(':')[0]!.trim().toLowerCase();
}

/**
 * Which surface answers for this host.
 *
 * Exact matches only. A wildcard like "anything starting with studio." would
 * match `studio.evil.example` pointed at our deployment by somebody else,
 * which is a free way to serve our practice software from a domain we do not
 * control.
 */
export function audienceFor(
  host: string | null | undefined,
  env: HostEnv = process.env,
): Audience {
  const studioHost = normaliseHost(env.STUDIO_HOST);
  const opsHost = normaliseHost(env.OPS_HOST);
  const publicHost = normaliseHost(env.PUBLIC_HOST);
  const appHost = normaliseHost(env.APP_HOST);

  // None configured: one origin, everything on. See the header.
  if (!studioHost && !opsHost && !appHost) return 'all';

  const h = normaliseHost(host);
  if (appHost && h === appHost) return 'app';
  if (studioHost && h === studioHost) return 'studio';
  if (opsHost && h === opsHost) return 'ops';
  if (publicHost && (h === publicHost || h === `www.${publicHost}`)) return 'public';

  /**
   * An unrecognised host is `all`, not `public`, and the difference matters
   * every working day.
   *
   * Vercel gives every preview deployment its own `*.vercel.app` hostname,
   * which by definition matches none of the three. Treating that as `public`
   * would 404 `/studio` and `/ops` on every preview — so the one place you
   * test a change before it reaches a studio would be the one place the
   * change cannot be tested.
   *
   * This is safe rather than a hole: `all` still refuses the customer app
   * unless `CUSTOMER_LIVE` is set, and reaching `/studio` or `/ops` on a
   * preview still requires a real session and a real role. The hostname split
   * is defence in depth over those gates, never instead of them.
   */
  return 'all';
}

/**
 * The customer software — everything a homeowner would use, as opposed to
 * read. None of this is reachable while `CUSTOMER_LIVE` is unset.
 *
 * `/quotes` is in the list although it only redirects: a redirect that fires
 * is still a page that answered, and it would hand a visitor `/match`.
 */
const CUSTOMER_APP = [
  // The installable app (the owner's v1 screens, 8 Oct 2026).
  '/app',
  '/quiz',
  '/tier',
  '/match',
  '/compare',
  '/expert',
  '/prepare',
  '/account',
  '/quotes',
  '/shared',
];

/**
 * The project app: what a client uses once their home's work has started
 * (owner, 1 Nov 2026: Hauspire's clients first, before the choosing journey
 * opens). `CUSTOMER_PROJECTS_LIVE` opens these alone; `CUSTOMER_LIVE` opens
 * them with everything else. `/app` itself is the choosing journey's welcome,
 * so it is not here, and nor are Coins, family, referrals, the dream board and
 * 3D, which wait for their own plan.
 */
const PROJECT_APP = [
  '/app/home',
  '/app/project',
  '/app/site',
  /* Every site photo played in order; the On site screen links to it (16 Dec 2026: the link was dead on the live app). */
  '/app/story',
  '/app/snags',
  /* Warranty claims and paid service visits after the handover (owner, 20 Nov 2026; docs/studio-os/AFTERCARE.md). */
  '/app/aftercare',
  /* The client agreement, e-signed at design closure (owner, 21 Nov 2026; docs/studio-os/CLIENT-AGREEMENT.md). */
  '/app/agreement',
  '/app/decision',
  '/app/signoff',
  /* The Locker's signed and design final quotations open here, the client's own project only (portal/choose.ts `finalQuoteView`; 13 Dec 2026). */
  '/app/choose/quote',
  '/app/locker',
  '/app/me',
  '/app/notifications',
  '/app/chats',
  /* The requirement form the designer sends with the mood board (owner, 1 Nov 2026). */
  '/app/requirements',
  /* The orb in the tab bar. Basic plans see it locked (geio-ask.ts `plan`), as decided 11 Oct. */
  '/app/geio',
  '/app/join',
  '/app/connect',
  '/app/sign-in',
  '/app/password',
  '/app/session',
  /* Deleting an account from the web: the stores ask for a web address (owner, 3 Nov 2026). */
  '/app/delete-account',
];

/**
 * The public-facing pages that are marketing rather than software.
 *
 * Listed separately because the waitlist decision is about the *software*, and
 * a later decision to put the roster back in front of people should not
 * require re-reading the gate. Today the waitlist is bare and none of these
 * are served; the list is here so that turning one back on is one line.
 */
const PUBLIC_PAGES = ['/studios', '/verification'];

/**
 * Always reachable, on every host. Auth, health, assets, and the webhooks.
 *
 * ## This list is the whole sign-in round trip, not just the sign-in page
 *
 * `/set-password` was missing and the ops host 404'd it — so redeeming an
 * approval link signed you in, redirected you to choose a password, and hit a
 * dead end on the page that was supposed to finish the job. The session was
 * real; there was simply nothing at the address.
 *
 * That is the second time a path in this round trip has been left off.
 * `/sign-in` was missing from the cookie pre-filter and redirected to itself.
 * The pattern to watch for: anything `/auth/verify` can hand somebody, or that
 * a signed-out person must reach to become signed in, belongs here — a page
 * being reachable is not the same as it being ON A HOST.
 */
const ALWAYS = [
  '/api',
  '/auth',
  // Referral links (modules/portal/referral.ts) — valid on any host.
  '/r',
  // A booked call's private link (modules/consultation/manage.ts).
  '/call',
  '/sign-in',
  '/set-password',
  /**
   * The studios' own enquiry forms.
   *
   * Third time this list has been the answer, and the first where the person
   * reaching it has no account at all. A studio copies this link from the
   * studio host and pastes it into an Instagram bio, where it is opened by
   * strangers on whichever host the link carries — so it has to answer on all
   * of them or the link is dead for everybody except the studio that tested
   * it while signed in.
   */
  '/f',
  /**
   * The privacy notice. Every consent row points at it, and studios give us
   * personal data too — on the studio host as much as the public one.
   */
  '/privacy',
  /**
   * Item pages (owner, 10 Nov 2026): every quotation line links to one, from
   * the studio's builder, the client's app and the public site alike, so
   * they answer on every host. Public by design: our words and photos only,
   * no studio name or rate (modules/items/rules.ts).
   */
  '/items',
  '/_next',
  '/favicon',
  '/robots.txt',
  '/sitemap.xml',
];

function under(path: string, prefixes: string[]): boolean {
  return prefixes.some((p) => path === p || path.startsWith(`${p}/`));
}

export function isAlwaysAllowed(path: string): boolean {
  return under(path, ALWAYS);
}

export function isCustomerApp(path: string): boolean {
  return under(path, CUSTOMER_APP);
}

export function isProjectApp(path: string): boolean {
  return under(path, PROJECT_APP);
}

export function isPublicPage(path: string): boolean {
  return under(path, PUBLIC_PAGES);
}

/** Has the customer marketplace been opened to the public? */
export function customerLive(env: HostEnv = process.env): boolean {
  return env.CUSTOMER_LIVE?.trim() === '1';
}

/** Is the project app open: on its own (`CUSTOMER_PROJECTS_LIVE`), or with the whole customer side? */
export function projectsLive(env: HostEnv = process.env): boolean {
  return customerLive(env) || env.CUSTOMER_PROJECTS_LIVE?.trim() === '1';
}

/** Only the project app is open: the choosing journey is still closed. */
export function projectsOnly(env: HostEnv = process.env): boolean {
  return projectsLive(env) && !customerLive(env);
}

/** May this customer path answer? Everything when the marketplace is live; the project app when it alone is. */
export function customerOpen(path: string, env: HostEnv = process.env): boolean {
  return customerLive(env) || (projectsLive(env) && isProjectApp(path));
}

/** The path being rendered, set by `middleware.ts` on every request it passes on. */
export const PATH_HEADER = 'x-oi-path';

/** The studio phone sign-in's address, and the page that serves it (see `route`). */
export const STUDIO_SIGN_IN = '/studio/sign-in';
export const STUDIO_SIGN_IN_PAGE = '/studio-sign-in';

export type Decision =
  | { kind: 'next' }
  | { kind: 'rewrite'; to: string }
  | { kind: 'redirect'; to: string }
  | { kind: 'notFound' };

/**
 * What to do with a request, given its host and path.
 *
 * Pure so the whole routing table can be asserted in a test rather than
 * discovered in production — a mistake here either exposes a surface that
 * should be hidden or locks somebody out of their own software, and both are
 * the kind you find out about from a customer.
 *
 * ## The rules
 *
 * - On the studio host: `/` is the practice software. Ops and the customer app
 *   are not there at all — a 404, not a redirect, because a redirect confirms
 *   the path exists somewhere.
 * - On the ops host: the mirror image.
 * - On the public host: the waitlist, and nothing else until `CUSTOMER_LIVE`.
 *   `/studio` and `/ops` 404 here rather than redirecting to their subdomains,
 *   for the same reason.
 * - `all` (no hosts configured) keeps every path where it is and gates only
 *   the customer app.
 */
export function route(
  host: string | null | undefined,
  path: string,
  env: HostEnv = process.env,
): Decision {
  if (isAlwaysAllowed(path)) return { kind: 'next' };

  const audience = audienceFor(host, env);

  /* The studio phone sign-in. Its address is under /studio, but it has to be
     reachable signed out, and everything under app/studio sits inside the
     layout that sends signed-out people away. So it is served from a page
     outside that layout, wherever /studio itself is served. The internal
     path answers 404 on the studio and public hosts. */
  if (path === STUDIO_SIGN_IN && (audience === 'studio' || audience === 'all')) {
    return { kind: 'rewrite', to: STUDIO_SIGN_IN_PAGE };
  }

  if (audience === 'studio') {
    if (path === '/') return { kind: 'rewrite', to: '/studio/home' };
    if (under(path, ['/studio', '/apply'])) return { kind: 'next' };
    return { kind: 'notFound' };
  }

  if (audience === 'ops') {
    if (path === '/') return { kind: 'rewrite', to: '/ops' };
    if (under(path, ['/ops'])) return { kind: 'next' };
    return { kind: 'notFound' };
  }

  /* The clients' app (owner, 1 Nov 2026): the customer pages that are open,
     and nothing else — not the waitlist, not the studio, not ops. `/` opens
     the client's home, which sends a signed-out visitor to sign in. */
  if (audience === 'app') {
    if (!projectsLive(env)) return { kind: 'notFound' };
    if (path === '/') return { kind: 'redirect', to: '/app/home' };
    if (isCustomerApp(path) || isPublicPage(path)) return customerOpen(path, env) ? { kind: 'next' } : { kind: 'notFound' };
    return { kind: 'notFound' };
  }

  if (audience === 'public') {
    // The two products live on their own hostnames now.
    if (under(path, ['/studio', '/ops', STUDIO_SIGN_IN_PAGE])) return { kind: 'notFound' };
    if (isPublicPage(path) && !customerLive(env)) return { kind: 'redirect', to: '/' };
    if (isCustomerApp(path) && !customerOpen(path, env)) {
      return path === '/' ? { kind: 'next' } : { kind: 'redirect', to: '/' };
    }
    return { kind: 'next' };
  }

  // 'all' — one origin. Only the customer gate applies.
  if (isCustomerApp(path) && !customerOpen(path, env)) return { kind: 'redirect', to: '/' };
  return { kind: 'next' };
}
