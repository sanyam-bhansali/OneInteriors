/**
 * Each studio's own terms for its electrical bills, by studio slug, in the same
 * light markup as the quotation's terms (parseTerms). The words are the
 * studio's (Hauspire's: owner, 16 Dec 2026), brand of wire included, so no
 * other studio's bill may print them.
 */
export const ELECTRICAL_TERMS: Readonly<Record<string, string>> = {
  'hauspire-luxury-design-studio': `# Terms & Conditions

### Note
- Any material which is not mentioned in the above rate list will be charged extra (for example: switches, switch plates, plug points, TV cables, LAN cables, surface lights, spot lights).
- All these charges are considering point shifts on the same wall. In case of shifting more than 10 feet or to separate walls, the charges will vary accordingly.

### Material used
- **Wire:** Polycab
- **Panel light:** In client's scope

### Client's scope
- Any kind of decorative light is in the client's scope.
- Fitting charges for decorative lights, or any other work done on site, will be in the client's scope.`,
};
