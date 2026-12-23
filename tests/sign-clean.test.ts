import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { cleanSignImage } from '@/modules/storage/sign-clean';

/** Signature and stamp photos lose their paper (owner, 19 Dec 2026: "the photo is not properly added"). */

/** A phone-photo stand-in: grey paper lit unevenly, ruled lines, and blue ink. */
async function photoOfInk(kind: 'signature' | 'stamp', colour = '#3b3f9a', lineColour = '#9aa6b8'): Promise<Buffer> {
  const ink =
    kind === 'stamp'
      ? `<circle cx="300" cy="230" r="120" stroke="${colour}" stroke-width="9" fill="none"/><circle cx="300" cy="230" r="80" stroke="${colour}" stroke-width="5" fill="none"/><text x="300" y="240" font-size="34" font-family="Arial" text-anchor="middle" fill="${colour}">STAMP</text>`
      : `<path d="M120 300 C 180 140, 240 140, 270 280 S 360 330, 400 200 S 480 160, 520 290" stroke="#1d3a9e" stroke-width="7" fill="none"/>`;
  const lines = Array.from({ length: 12 }, (_, i) => `<line x1="0" y1="${40 + i * 38}" x2="640" y2="${40 + i * 38}" stroke="${lineColour}" stroke-width="2"/>`).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480">
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#d9d9d6"/><stop offset="1" stop-color="#a9a9a6"/></linearGradient></defs>
    <rect width="640" height="480" fill="url(#g)"/>${lines}${ink}</svg>`;
  return sharp(Buffer.from(svg)).jpeg({ quality: 85 }).toBuffer();
}

async function pixels(png: Buffer) {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const alphas: number[] = [];
  for (let i = 3; i < data.length; i += 4) alphas.push(data[i]!);
  return { info, alphas };
}

describe('cleanSignImage', () => {
  it('keeps the signature ink and drops the grey paper and its ruled lines', async () => {
    const r = await cleanSignImage(await photoOfInk('signature'));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const { info, alphas } = await pixels(r.png);
    expect((await sharp(r.png).metadata()).format).toBe('png');
    const clear = alphas.filter((a) => a === 0).length / alphas.length;
    const solid = alphas.filter((a) => a > 200).length;
    expect(clear).toBeGreaterThan(0.7); // the paper is gone
    expect(solid).toBeGreaterThan(1000); // the stroke is there
    /* Trimmed to the ink: much narrower than the 640 × 480 photo's ruled lines would leave. */
    expect(info.height).toBeLessThan(260);
    /* The four corners are paper. */
    const at = (x: number, y: number) => alphas[y * info.width + x]!;
    expect([at(0, 0), at(info.width - 1, 0), at(0, info.height - 1), at(info.width - 1, info.height - 1)]).toEqual([0, 0, 0, 0]);
  });

  it('keeps the stamp rings', async () => {
    const r = await cleanSignImage(await photoOfInk('stamp'));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const { info, alphas } = await pixels(r.png);
    expect(info.width).toBeLessThan(300);
    expect(alphas.filter((a) => a > 200).length).toBeGreaterThan(3000);
  });

  it('keeps a faded stamp too', async () => {
    const r = await cleanSignImage(await photoOfInk('stamp', '#7479bd'));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const { info, alphas } = await pixels(r.png);
    expect(info.width).toBeGreaterThan(230);
    expect(info.width).toBeLessThan(300);
    expect(alphas.filter((a) => a > 120).length).toBeGreaterThan(2000);
  });

  it('drops dark grey ruled lines under a dark purple stamp (the real photo, 19 Dec 2026)', async () => {
    const r = await cleanSignImage(await photoOfInk('stamp', '#1c1430', '#6f6f6b'));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const { info, alphas } = await pixels(r.png);
    /* Lines across the whole photo would keep it 600+ wide; the stamp alone is about 260. */
    expect(info.width).toBeLessThan(300);
    expect(alphas.filter((a) => a > 200).length).toBeGreaterThan(3000);
  });

  it('keeps black ink, lines and all treated as marks only when far darker', async () => {
    const r = await cleanSignImage(await photoOfInk('signature', '#3b3f9a', '#c4c4c1'));
    expect(r.ok).toBe(true);
  });

  it('puts a transparent PNG on white, so the see-through part is not read as black ink', async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200"><path d="M20 150 C 80 20, 160 20, 200 140 S 320 180, 380 60" stroke="#1d3a9e" stroke-width="8" fill="none"/></svg>`;
    const png = await sharp(Buffer.from(svg)).png().toBuffer();
    const r = await cleanSignImage(png);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const { alphas } = await pixels(r.png);
    expect(alphas.filter((a) => a === 0).length / alphas.length).toBeGreaterThan(0.7);
  });

  it('says so when there is no ink, or the file is not an image', async () => {
    const blank = await sharp({ create: { width: 300, height: 200, channels: 3, background: '#cfcfcc' } }).jpeg().toBuffer();
    expect(await cleanSignImage(blank)).toMatchObject({ ok: false });
    expect(await cleanSignImage(Buffer.from('not an image'))).toMatchObject({ ok: false });
  });
});
