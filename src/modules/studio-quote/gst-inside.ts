/**
 * Who sees the "GST inside the total" tick in the quotation builder (owner,
 * 12 Dec 2026: only Dehuti's builder, for her accounting, and tied to
 * nothing else). It is a view: it changes no figure, PDF, stage or project.
 * Studio member ids, not people's names, so a rename changes nothing.
 */
const GST_INSIDE_MEMBER_IDS: ReadonlySet<string> = new Set([
  'cmvjvyj4x000dib04yggxm6f5', // Dehuti Patil, Hauspire
]);

export function seesGstInside(member: { id: string } | null): boolean {
  return member !== null && GST_INSIDE_MEMBER_IDS.has(member.id);
}
