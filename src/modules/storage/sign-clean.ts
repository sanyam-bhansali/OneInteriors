import sharp, { type OutputInfo } from 'sharp';

/**
 * Lift the ink off a photo of a signature or a stamp (owner, 19 Dec 2026:
 * "the photo is not properly added"). The images were phone photos: the grey
 * paper, its ruled lines and the photo's edges printed on every invoice and
 * statement, two grey boxes overlapping under the signatory's name.
 *
 * What it does, once, at upload:
 * - turns the photo upright (EXIF), puts a transparent PNG on white, and
 *   caps it at 1200 px on the long side;
 * - finds the paper's own brightness around each spot (a coarse grid of the
 *   brightest pixels, smoothed), so shade across the sheet does not matter;
 * - keeps only what is clearly darker than the paper there, fading in between
 *   (faint ruled lines and paper grain fall below the start and go);
 * - with coloured ink (a blue pen, a purple stamp), drops grey marks too:
 *   the darker ruled lines, shadows and specks on a phone photo;
 * - deepens the ink a little, so a pale pen still prints;
 * - cuts to the solid ink and saves a PNG with a transparent background.
 *
 * Pure image work, no network: the storage module calls it before upload.
 */

const MAX_SIDE = 1200;
const CELL = 24;
/** Darker than the paper by this share of the paper's brightness: below it nothing shows, above FULL the ink is solid. */
const START = 0.25;
const FULL = 0.5;
/** Ink whose solid strokes are at least this colourful (0–255) counts as coloured: blue or purple, not black. */
const COLOURED = 20;

export type CleanResult = { ok: true; png: Buffer } | { ok: false; error: string };

export async function cleanSignImage(input: Buffer | Uint8Array): Promise<CleanResult> {
  let raw: { data: Buffer; info: OutputInfo };
  try {
    raw = await sharp(input)
      .rotate()
      .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .toColourspace('srgb')
      .raw()
      .toBuffer({ resolveWithObject: true });
  } catch {
    return { ok: false, error: 'We could not read that image. Try a PNG or JPG photo.' };
  }
  const { data, info } = raw;
  const w = info.width;
  const h = info.height;
  const ch = info.channels;
  const n = w * h;

  const lum = new Float32Array(n);
  for (let i = 0; i < n; i++) lum[i] = 0.299 * data[i * ch]! + 0.587 * data[i * ch + 1]! + 0.114 * data[i * ch + 2]!;

  const paper = paperLevel(lum, w, h);

  /* How dark against the paper, and how coloured (blue pen, purple stamp ink against grey paper and grey ruled lines). */
  const alpha = new Float32Array(n);
  const chroma = new Float32Array(n);
  const solidChroma: number[] = [];
  for (let i = 0; i < n; i++) {
    const bg = Math.max(paper[i]!, 1);
    const dark = (bg - lum[i]!) / bg;
    const a = dark <= START ? 0 : dark >= FULL ? 1 : (dark - START) / (FULL - START);
    if (a <= 0) continue;
    alpha[i] = a;
    const r = data[i * ch]!;
    const g = data[i * ch + 1]!;
    const b = data[i * ch + 2]!;
    chroma[i] = ((Math.max(r, g, b) - Math.min(r, g, b)) / bg) * 255;
    if (a >= 0.9) solidChroma.push(chroma[i]!);
  }
  /* Coloured ink: grey marks are the paper's lines, shadows and specks, so they go. Black ink keeps every dark mark. */
  solidChroma.sort((x, y) => x - y);
  const inkChroma = solidChroma[Math.floor(solidChroma.length / 2)] ?? 0;
  const coloured = inkChroma >= COLOURED;
  const greyBelow = inkChroma * 0.35;

  const out = Buffer.alloc(n * 4);
  let inked = 0;
  let left = w;
  let right = -1;
  let top = h;
  let bottom = -1;
  for (let i = 0; i < n; i++) {
    let a = alpha[i]!;
    if (a <= 0) continue;
    if (coloured) a *= Math.max(0, Math.min(1, (chroma[i]! - greyBelow) / greyBelow));
    if (a <= 0.02) continue;
    inked++;
    const bg = Math.max(paper[i]!, 1);
    /* The ink's own colour, as if on white paper, then a touch darker. */
    for (let c = 0; c < 3; c++) {
      const v = (data[i * ch + c]! / bg) * 255;
      out[i * 4 + c] = Math.max(0, Math.min(255, Math.round(v * 0.8)));
    }
    out[i * 4 + 3] = Math.round(a * 255);
    if (a >= 0.5) {
      const x = i % w;
      const y = (i - x) / w;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  if (inked < n * 0.0005 || right < 0) return { ok: false, error: 'We could not find the ink in that photo. Sign or stamp on plain white paper and photograph it in good light.' };

  try {
    /* Cut to the solid ink and a small margin; stray specks outside it go with the paper. */
    const pad = 8;
    const x0 = Math.max(0, left - pad);
    const y0 = Math.max(0, top - pad);
    const png = await sharp(out, { raw: { width: w, height: h, channels: 4 } })
      .extract({ left: x0, top: y0, width: Math.min(w, right + pad + 1) - x0, height: Math.min(h, bottom + pad + 1) - y0 })
      .png({ compressionLevel: 9 })
      .toBuffer();
    return { ok: true, png };
  } catch {
    return { ok: false, error: 'We could not prepare that image. Try another photo.' };
  }
}

/**
 * The paper's brightness at every pixel: the 90th-percentile brightness of
 * each CELL×CELL square (ink is a small part of any square, so this is the
 * paper), the grid smoothed over its neighbours, then spread back smoothly.
 */
function paperLevel(lum: Float32Array, w: number, h: number): Float32Array {
  const gw = Math.max(1, Math.ceil(w / CELL));
  const gh = Math.max(1, Math.ceil(h / CELL));
  const grid = new Float32Array(gw * gh);
  const bucket: number[] = [];
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      bucket.length = 0;
      for (let y = gy * CELL; y < Math.min(h, (gy + 1) * CELL); y++) for (let x = gx * CELL; x < Math.min(w, (gx + 1) * CELL); x++) bucket.push(lum[y * w + x]!);
      bucket.sort((a, b) => a - b);
      grid[gy * gw + gx] = bucket[Math.floor(bucket.length * 0.9)] ?? 255;
    }
  }
  /* A square mostly covered by ink (a thick stamp border) reads dark: take the brightest of it and its eight neighbours. */
  const lifted = new Float32Array(gw * gh);
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      let m = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const x = gx + dx;
        const y = gy + dy;
        if (x >= 0 && y >= 0 && x < gw && y < gh) m = Math.max(m, grid[y * gw + x]!);
      }
      lifted[gy * gw + gx] = m;
    }
  }
  const paper = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const fy = Math.min(gh - 1, Math.max(0, (y + 0.5) / CELL - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(gh - 1, y0 + 1);
    const ty = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(gw - 1, Math.max(0, (x + 0.5) / CELL - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(gw - 1, x0 + 1);
      const tx = fx - x0;
      const top = lifted[y0 * gw + x0]! * (1 - tx) + lifted[y0 * gw + x1]! * tx;
      const bottom = lifted[y1 * gw + x0]! * (1 - tx) + lifted[y1 * gw + x1]! * tx;
      paper[y * w + x] = top * (1 - ty) + bottom * ty;
    }
  }
  return paper;
}
