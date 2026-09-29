/**
 * Cuts the six hero avatars out of the desktop cluster art, for the mobile
 * hero — Dev Corrections (10) §8.
 *
 * On desktop the avatars ship as two flat composites (cluster-left/right.png)
 * with the dashed connector arcs baked in. Those composites are ~390px wide at
 * 1x, sized for the gutters beside a 720px headline; a phone has no gutters,
 * so the avatars have to be placed one by one in the free bands above and
 * below the copy. That needs each avatar (photo disc + label chip + its arrow
 * tip) on its own, WITHOUT the arcs — a clipped half-arc hanging off a
 * relocated avatar would read as a rendering bug.
 *
 * How: an avatar is a large solid blob and an arc is a ~3px dashed line. A
 * morphological opening (erode, then dilate) at radius 4 deletes every dash
 * and keeps every blob, so the opened mask is exactly "the shapes, no lines".
 * Each blob's alpha is kept only inside that mask (grown by 2px so the
 * antialiased edge survives), and cropped to its own box.
 *
 * The arrow tips are the exception: an opening also blunts a small triangle's
 * corners, so each arrow is taken whole instead — flood-filled from its
 * centre over the un-opened mask. Finally any speck under 150px (the stub
 * where an arc met a disc) is dropped.
 *
 * Source is the 2x art, so the output stays retina-sharp at the ~0.6x size the
 * phone layout shows it. Run:  node scripts/build-hero-mobile-avatars.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = path.join(ROOT, "public/landing/hero");
const OUT = path.join(SRC, "mobile");
const WEBP = { quality: 92, alphaQuality: 100, effort: 6, smartSubsample: true };
const R = 4; // opening radius: wider than a dash (~3px), far narrower than a chip
const PAD = R + 3;

/** Blob boxes (eroded coordinates) from a probe of the 2x art, in reading
 *  order per cluster. `arrow` is the little triangle that belongs to it. */
const AVATARS = [
  { file: "cluster-left", key: "ai", blob: [347, 73, 598, 224], arrow: [621, 161, 637, 174] },
  { file: "cluster-left", key: "marketing", blob: [461, 351, 741, 502], arrow: [752, 439, 767, 452] },
  { file: "cluster-left", key: "web", blob: [182, 523, 455, 674] },
  { file: "cluster-right", key: "campaigns", blob: [71, 78, 308, 229], arrow: [41, 171, 56, 184] },
  { file: "cluster-right", key: "designer", blob: [43, 367, 269, 518], arrow: [14, 427, 29, 440] },
  { file: "cluster-right", key: "lawyer", blob: [324, 518, 509, 669], arrow: [295, 612, 310, 624] },
];

/** Square-kernel erosion / dilation over a 0/1 mask. */
function morph(src, W, H, r, erode) {
  // Separable: rows then columns, O(W·H·r) instead of O(W·H·r²).
  const pass = (inp, horizontal) => {
    const out = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        let v = erode ? 1 : 0;
        for (let d = -r; d <= r; d++) {
          const xx = horizontal ? x + d : x;
          const yy = horizontal ? y : y + d;
          const inside = xx >= 0 && yy >= 0 && xx < W && yy < H;
          const p = inside ? inp[yy * W + xx] : 0;
          if (erode && !p) { v = 0; break; }
          if (!erode && p) { v = 1; break; }
        }
        out[y * W + x] = v;
      }
    }
    return out;
  };
  return pass(pass(src, true), false);
}

const cache = new Map();
async function load(file) {
  if (!cache.has(file)) {
    const { data, info } = await sharp(path.join(SRC, `${file}.png`))
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const W = info.width;
    const H = info.height;
    const solid = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) solid[i] = data[i * 4 + 3] > 128 ? 1 : 0;
    // Opening, then grown by 2 more so the soft outer edge is kept.
    const shapes = morph(morph(solid, W, H, R, true), W, H, R + 2, false);
    cache.set(file, { data, W, H, solid, shapes });
  }
  return cache.get(file);
}

/** Pixels of `mask` 4-connected to (sx, sy), limited to a box. */
function flood(mask, W, sx, sy, [bx0, by0, bx1, by1]) {
  const hit = new Set();
  const stack = [sy * W + sx];
  while (stack.length) {
    const i = stack.pop();
    if (hit.has(i) || !mask[i]) continue;
    const x = i % W;
    const y = (i / W) | 0;
    if (x < bx0 || x > bx1 || y < by0 || y > by1) continue;
    hit.add(i);
    stack.push(i - 1, i + 1, i - W, i + W);
  }
  return hit;
}

/** Zero the alpha of every 8-connected island smaller than `min` pixels. */
function dropSpecks(buf, w, h, min) {
  const seen = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    if (seen[i] || buf[i * 4 + 3] === 0) continue;
    const island = [];
    const stack = [i];
    seen[i] = 1;
    while (stack.length) {
      const j = stack.pop();
      island.push(j);
      const x = j % w;
      const y = (j / w) | 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const k = yy * w + xx;
          if (!seen[k] && buf[k * 4 + 3] > 0) {
            seen[k] = 1;
            stack.push(k);
          }
        }
      }
    }
    if (island.length < min) for (const j of island) buf[j * 4 + 3] = 0;
  }
}

fs.mkdirSync(OUT, { recursive: true });
const manifest = {};

for (const a of AVATARS) {
  const { data, W, H, solid, shapes } = await load(a.file);
  const boxes = [a.blob, a.arrow].filter(Boolean);
  // The arrow's full triangle, from its centre, within a generous box.
  const arrowPx = a.arrow
    ? flood(
        solid,
        W,
        Math.round((a.arrow[0] + a.arrow[2]) / 2),
        Math.round((a.arrow[1] + a.arrow[3]) / 2),
        [a.arrow[0] - 16, a.arrow[1] - 16, a.arrow[2] + 16, a.arrow[3] + 16],
      )
    : new Set();
  const arrowBox = a.arrow
    ? [a.arrow[0] - 16, a.arrow[1] - 16, a.arrow[2] + 16, a.arrow[3] + 16]
    : null;
  const all = arrowBox ? [...boxes, arrowBox] : boxes;
  const x0 = Math.max(0, Math.min(...all.map((b) => b[0])) - PAD);
  const y0 = Math.max(0, Math.min(...all.map((b) => b[1])) - PAD);
  const x1 = Math.min(W - 1, Math.max(...all.map((b) => b[2])) + PAD);
  const y1 = Math.min(H - 1, Math.max(...all.map((b) => b[3])) + PAD);
  const w = x1 - x0 + 1;
  const h = y1 - y0 + 1;

  const out = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const si = (y0 + y) * W + (x0 + x);
      const di = (y * w + x) * 4;
      // Arrow pixels keep their soft 1-2px edge too: grow the fill by one.
      const nearArrow =
        arrowPx.has(si) ||
        arrowPx.has(si - 1) ||
        arrowPx.has(si + 1) ||
        arrowPx.has(si - W) ||
        arrowPx.has(si + W);
      const keep = shapes[si] || nearArrow;
      out[di] = data[si * 4];
      out[di + 1] = data[si * 4 + 1];
      out[di + 2] = data[si * 4 + 2];
      out[di + 3] = keep ? data[si * 4 + 3] : 0;
    }
  }

  dropSpecks(out, w, h, 150);

  // Trim the transparent margin the arrow's search box added.
  const file = path.join(OUT, `${a.key}.webp`);
  const trimmed = await sharp(out, { raw: { width: w, height: h, channels: 4 } })
    .trim({ threshold: 0 })
    .webp(WEBP)
    .toBuffer({ resolveWithObject: true });
  fs.writeFileSync(file, trimmed.data);
  const size = { w: trimmed.info.width, h: trimmed.info.height };
  manifest[a.key] = size;
  console.log(`  ${a.key}: ${size.w}x${size.h} (2x)  ${trimmed.data.length} bytes`);
}

console.log(JSON.stringify(manifest));
