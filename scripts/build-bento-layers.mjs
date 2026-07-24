/**
 * Rebuilds the bento cards at 2x from the per-component PNGs the client exported
 * into public/landing/business/card{N}/, to fix the "blurry on retina" note —
 * WITHOUT Figma (its REST quota is spent).
 *
 * The provided crops carry no placement, so each is LOCATED by template-matching
 * it against the original flat card (back{N}.png): a crop's pixels appear at one
 * spot in the composed card. Matching is coarse-to-fine, occlusion-aware (place
 * top layer first, then match lower layers only on still-visible pixels), and
 * scored over opaque pixels. The matched 2x crops are then composited over a 2x
 * dots tile to form a sharp card, which is validated against the flat.
 *
 * NOTE: this works for cards whose elements are well separated. Heavily
 * OVERLAPPING stacks (card1 screenshots, card5/7 message cards) can't be placed
 * reliably and are caught in review, not shipped — data.ts only points cards
 * 2/3/6 at the rebuilt .webp; the rest keep their original .png until a clean 2x
 * export exists. The structural-diff check here is a guard, not proof: verify
 * the output visually before switching a card over.
 *
 * Output: sharp public/landing/business/back{N}.webp (review before wiring)
 * Run: node scripts/build-bento-layers.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BIZ = path.join(ROOT, "public/landing/business");
const OUT = path.join(BIZ, "layers");
const GEN = path.join(ROOT, "src/components/landing/bento-art.generated.ts");
const WEBP = { quality: 90, effort: 6, smartSubsample: true };

/* Output card -> its flat image and the folder the hand-export used (card1/card2
 * were swapped there). Card display size in its own units. */
const CARDS = {
  card1: { w: 606, h: 247, flat: "back1.png", folder: "card2" },
  card2: { w: 606, h: 247, flat: "back2.png", folder: "card1" },
  card3: { w: 395, h: 255, flat: "back3.png", folder: "card3" },
  card4: { w: 395, h: 255, flat: "back4.png", folder: "card4" },
  card5: { w: 395, h: 255, flat: "back5.png", folder: "card5" },
  card6: { w: 606, h: 247, flat: "back6.png", folder: "card6" },
  card7: { w: 606, h: 247, flat: "back7.png", folder: "card7" },
};

const raw = async (buf) => {
  const { data, info } = await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, w: info.width, h: info.height };
};
const grey = (img, x, y) => {
  const i = (y * img.w + x) * 4;
  return (img.data[i] + img.data[i + 1] + img.data[i + 2]) / 3;
};
const alpha = (img, x, y) => img.data[(y * img.w + x) * 4 + 3];

/** Mean abs grey diff of `crop` at (ox,oy) in `flat`, over opaque crop pixels
 *  that are NOT already occluded by a higher layer (occ). Requires a minimum
 *  visible-pixel count so a layer can't "match" on a tiny sliver. */
function cost(flat, crop, ox, oy, step, occ) {
  let sum = 0, n = 0;
  for (let y = 0; y < crop.h; y += step) {
    for (let x = 0; x < crop.w; x += step) {
      if (alpha(crop, x, y) < 40) continue;
      const fx = ox + x, fy = oy + y;
      if (fx < 0 || fy < 0 || fx >= flat.w || fy >= flat.h) continue;
      if (occ && occ[fy * flat.w + fx]) continue; // hidden behind a placed layer
      sum += Math.abs(grey(flat, fx, fy) - grey(crop, x, y));
      n++;
    }
  }
  return { cost: n ? sum / n : Infinity, n };
}

/** Best (x,y) for crop in flat, ignoring occluded regions: coarse scan + refine. */
function locate(flat, crop, occ) {
  const rangeX = [Math.min(0, flat.w - crop.w), Math.max(0, flat.w - crop.w)];
  const rangeY = [Math.min(0, flat.h - crop.h), Math.max(0, flat.h - crop.h)];
  let best = { cost: Infinity, x: 0, y: 0, n: 0 };
  for (let y = rangeY[0]; y <= rangeY[1]; y += 4) {
    for (let x = rangeX[0]; x <= rangeX[1]; x += 4) {
      const r = cost(flat, crop, x, y, 4, occ);
      if (r.cost < best.cost) best = { cost: r.cost, x, y, n: r.n };
    }
  }
  const refined = { ...best };
  for (let y = best.y - 4; y <= best.y + 4; y++) {
    for (let x = best.x - 4; x <= best.x + 4; x++) {
      const r = cost(flat, crop, x, y, 2, occ);
      if (r.cost < refined.cost) Object.assign(refined, { cost: r.cost, x, y, n: r.n });
    }
  }
  return refined;
}

/** Mark a placed crop's opaque pixels as occluded. */
function occlude(occ, flat, crop, ox, oy) {
  for (let y = 0; y < crop.h; y++) {
    for (let x = 0; x < crop.w; x++) {
      if (alpha(crop, x, y) < 40) continue;
      const fx = ox + x, fy = oy + y;
      if (fx < 0 || fy < 0 || fx >= flat.w || fy >= flat.h) continue;
      occ[fy * flat.w + fx] = 1;
    }
  }
}

fs.mkdirSync(OUT, { recursive: true });
const results = [];

for (const [key, card] of Object.entries(CARDS)) {
  const dir = path.join(BIZ, card.folder);
  const flat = await raw(fs.readFileSync(path.join(BIZ, card.flat)));
  const files = fs.readdirSync(dir).filter((f) => /\.(png|webp)$/i.test(f));

  fs.mkdirSync(path.join(OUT, key), { recursive: true });
  // load every layer crop (at 1x for matching)
  const items = [];
  for (const f of files) {
    const buf = fs.readFileSync(path.join(dir, f));
    const meta = await sharp(buf).metadata();
    const crop = await raw(await sharp(buf).resize(Math.round(meta.width / 2), Math.round(meta.height / 2)).toBuffer());
    const name = f.toLowerCase().replace(/\.[a-z]+$/, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    items.push({ buf, crop, name });
  }

  // Greedy top-to-bottom placement: repeatedly place the layer that currently
  // matches best over its still-visible pixels, then mark its area occluded so
  // layers beneath it are matched only on the parts that actually show. This is
  // what lets the overlapping stacks (message cards, screenshots) localise.
  const occ = new Uint8Array(flat.w * flat.h);
  const placed = [];
  const remaining = [...items];
  while (remaining.length) {
    let bestI = -1, bestHit = null;
    for (let i = 0; i < remaining.length; i++) {
      const hit = locate(flat, remaining[i].crop, occ);
      // require a real amount of visible evidence, scaled to the crop's size
      const minVis = Math.max(30, (remaining[i].crop.w * remaining[i].crop.h) / 400);
      const score = hit.n < minVis ? Infinity : hit.cost;
      if (!bestHit || score < bestHit.score) { bestI = i; bestHit = { ...hit, score }; }
    }
    const [item] = remaining.splice(bestI, 1);
    occlude(occ, flat, item.crop, bestHit.x, bestHit.y);
    placed.push({ item, hit: bestHit, z: placed.length });
  }

  // Composite the ORIGINAL 2x layers at 2x their matched position, over a 2x
  // dots base, to rebuild the card at double resolution (the sharpness the
  // client asked for). placed[0] is topmost, so paint in reverse.
  const W2 = card.w * 2, H2 = card.h * 2;
  const base = await sharp(path.join(OUT, "dots-tile.webp"))
    .resize(W2, H2, { fit: "cover" }).toBuffer();
  const comp = [];
  for (const { item, hit } of [...placed].reverse()) {
    comp.push({ input: item.buf, left: Math.max(0, Math.round(hit.x * 2)), top: Math.max(0, Math.round(hit.y * 2)) });
  }
  const sharpCard = await sharp(base).composite(comp).png().toBuffer();

  // Validate: does the rebuild match the original flat? If a layer mis-placed
  // (the overlapping stacks can), the structural diff spikes and we keep the
  // clean upscale of the original instead of shipping a broken card.
  const a = await sharp(flat.buf ? flat.buf : fs.readFileSync(path.join(BIZ, card.flat)))
    .resize(card.w, card.h, { fit: "fill" }).greyscale().raw().toBuffer();
  const b = await sharp(sharpCard).resize(card.w, card.h, { fit: "fill" }).greyscale().raw().toBuffer();
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
  const diff = sum / a.length;

  const dest = path.join(BIZ, `${card.flat.replace(".png", "")}.webp`);
  if (diff <= 8) {
    fs.writeFileSync(dest, await sharp(sharpCard).webp(WEBP).toBuffer());
    results.push({ key, mode: "sharp composite", diff: diff.toFixed(1) });
  } else {
    // rebuild is unreliable — ship a clean 2x upscale of the original so the
    // card is at least correct (no worse than before), never broken
    fs.writeFileSync(dest, await sharp(fs.readFileSync(path.join(BIZ, card.flat)))
      .resize(W2, H2, { fit: "fill", kernel: "lanczos3" }).webp(WEBP).toBuffer());
    results.push({ key, mode: "upscaled (match unreliable)", diff: diff.toFixed(1) });
  }
}

for (const r of results) {
  console.log(`  ${r.key}: ${r.mode.padEnd(28)} structural diff ${r.diff}`);
}
console.log("wrote sharp public/landing/business/back{1..7}.webp");
