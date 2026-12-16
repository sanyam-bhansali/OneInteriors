/**
 * The frames of "Your home's story" (src/app/app/story): every site photo,
 * oldest first. From the daily site log (site mode, where studios post now)
 * and the older notes. Pure, and tested (tests/app-story.test.ts).
 */

export interface StoryFrame {
  src: string;
  /** The moment shown on the photo. */
  at: string;
  /** Its IST day, for "Days". */
  day: string;
}

interface StoryEntry {
  postedAt: string;
  photos: readonly { url: string; takenAt: string }[];
}

export interface StorySource {
  updates: readonly { at: string; photos: readonly string[] }[];
  siteLogs?: readonly (StoryEntry & { day: string; corrections: readonly StoryEntry[] })[];
}

const istDay = (iso: string): string => new Date(Date.parse(iso) + 330 * 60_000).toISOString().slice(0, 10);

export function storyFrames(p: StorySource): StoryFrame[] {
  const posts: { at: string; day: string; photos: string[] }[] = [
    ...p.updates.map((u) => ({ at: u.at, day: istDay(u.at), photos: [...u.photos] })),
    ...(p.siteLogs ?? []).flatMap((d) => [d, ...d.corrections].map((e) => ({ at: e.postedAt, day: d.day, photos: e.photos.map((x) => x.url) }))),
  ];
  return posts
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
    .flatMap((x) => x.photos.filter(Boolean).map((src) => ({ src, at: x.at, day: x.day })));
}
