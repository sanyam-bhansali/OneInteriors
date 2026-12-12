/**
 * Narrowing a list of names as you type (owner, 3 Dec 2026: "salesperson
 * should be able to search societies and when searching only the searched
 * name should be present there"). Every typed word must appear in the name,
 * in any order, ignoring case, spaces and punctuation: "godrej hill" finds
 * "Godrej Hill Retreat", "vtp sierra" finds "Vtp Sierra Phase1".
 */
export function nameMatches(name: string, typed: string): boolean {
  const flat = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const hay = flat(name);
  const words = flat(typed).split(' ').filter(Boolean);
  if (!words.length) return true;
  const squashed = hay.replace(/ /g, '');
  return words.every((w) => hay.includes(w) || squashed.includes(w));
}
