/**
 * Re-exports the seven "בדיוק מה שהעסק שלך צריך" bento cards at 3x —
 * Dev Corrections (10) §7 ("keep the existing images and current design, but
 * replace the images with higher-resolution versions").
 *
 * The shipped flats (public/landing/business/back{n}.png) are 1x: 606×247 for
 * a card drawn 606 CSS px wide, so every retina screen upscales them, and on
 * phones the cover-crop enlarges them further. That is the blur.
 *
 * The flats are the Figma card frames WITHOUT their heading and body copy (the
 * page renders those as live text on top). The REST API cannot hide a layer,
 * so this renders the whole frame at 3x and then erases the copy:
 *
 *   1. /nodes gives each card's copy TEXT nodes — the ones sitting directly in
 *      the card, or in a direct child frame holding nothing but text. Text
 *      INSIDE the illustrations (names, chips, table cells) is deeper and is
 *      never touched. Their `absoluteRenderBounds` (padded: the headings are
 *      10-unit boxes whose glyphs overflow them) bound the erase.
 *   2. Inside those boxes, every pixel that differs clearly from the 1x flat
 *      (upscaled) is ink. The flat is the same frame without the text, and
 *      what sits under the copy is only the soft gradient and dot texture, so
 *      the flat is an exact stand-in there. Ink is dilated 3px (glyph edges
 *      are 1px antialias rims a blur would not reach), feathered, and
 *      replaced with the flat.
 *   3. Verification: the result, downscaled to 1x, is compared against the
 *      flat. A card whose Figma frame has drifted from the flat the site
 *      ships fails here rather than quietly changing the design.
 *
 * Figma's image-render quota on this token is small and, once spent, locks
 * both /images and /nodes for DAYS (observed: retry-after ≈ 4.6 days). So
 * every API response is cached under the OS temp dir and a re-run reuses it —
 * tune the erase freely without spending another render.
 *
 * Output: public/landing/business/hd/back{n}.webp (3x). FIGMA_TOKEN from .env,
 * sent only as a request header. Run:  node scripts/export-bento-hd.mjs
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

// sharp keeps input files open on Windows; with the cache on, writing the
// output over a file read earlier in the run fails with EUNKNOWN.
sharp.cache(false);

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BIZ = path.join(ROOT, "public/landing/business");
const OUT = path.join(BIZ, "hd");
const CACHE = path.join(os.tmpdir(), "label-figma-cache");
const FILE_KEY = "QM1amHJkqqMWJvpo1Y9cF4";
const SCALE = 3;
const WEBP = { quality: 94, alphaQuality: 100, effort: 6, smartSubsample: true };
/** Ink threshold: mean channel difference (0-255) over the card background. */
const INK = 14;
/** Mean abs difference (0-255) above which a card is judged to have drifted. */
const MAX_DRIFT = 4;
const CARD_BG = [0xf5, 0xf6, 0xff];

/* Card node → the flat it replaces (same numbering as RB() in data.ts). */
const CARDS = [
  { id: "135:9077", n: 1 },
  { id: "135:9488", n: 2 },
  { id: "135:9525", n: 3 },
  { id: "135:10253", n: 4 },
  { id: "135:10344", n: 5 },
  { id: "135:10418", n: 6 },
  { id: "143:1214", n: 7 },
];

function readToken() {
  const env = fs.readFileSync(path.join(ROOT, ".env"), "utf8");
  const line = env.split(/\r?\n/).find((l) => /^\s*FIGMA_TOKEN\s*=/.test(l));
  if (!line) throw new Error("FIGMA_TOKEN not found in .env");
  return line.slice(line.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "");
}

async function api(url, attempt = 0) {
  const res = await fetch(url, { headers: { "X-Figma-Token": readToken() } });
  if (res.status === 429 && attempt < 6) {
    const hinted = Number(res.headers.get("retry-after")) || 5 * 2 ** attempt;
    if (hinted > 120) throw new Error(`Figma quota exhausted (retry-after ${hinted}s)`);
    await new Promise((r) => setTimeout(r, Math.min(60, hinted) * 1000));
    return api(url, attempt + 1);
  }
  if (!res.ok) throw new Error(`Figma ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const json = await res.json();
  if (json.err) throw new Error(`Figma error: ${json.err}`);
  return json;
}

/** A JSON response, from the cache when present. */
async function cachedJson(name, url) {
  const file = path.join(CACHE, name);
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, "utf8"));
  const json = await api(url);
  fs.mkdirSync(CACHE, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(json));
  return json;
}

/** Rendered PNGs by node id; only the ones not cached are requested. */
async function cachedRenders(ids) {
  const fileOf = (id) => path.join(CACHE, `render-${id.replace(/\W/g, "_")}@${SCALE}x.png`);
  const missing = ids.filter((id) => !fs.existsSync(fileOf(id)));
  if (missing.length) {
    const res = await api(
      `https://api.figma.com/v1/images/${FILE_KEY}?ids=${encodeURIComponent(missing.join(","))}&format=png&scale=${SCALE}`,
    );
    fs.mkdirSync(CACHE, { recursive: true });
    for (const id of missing) {
      const url = res.images?.[id];
      if (!url) throw new Error(`no render for ${id}`);
      fs.writeFileSync(fileOf(id), Buffer.from(await (await fetch(url)).arrayBuffer()));
    }
  }
  return new Map(ids.map((id) => [id, fs.readFileSync(fileOf(id))]));
}

/** The card's own copy: direct TEXT children, or text-only direct frames. */
function copyNodes(card) {
  const found = [];
  for (const child of card.children ?? []) {
    if (child.type === "TEXT") found.push(child);
    else if (child.children?.length && child.children.every((c) => c.type === "TEXT")) {
      found.push(...child.children);
    }
  }
  return found;
}

// 1. Geometry.
const tree = await cachedJson(
  "bento-nodes.json",
  `https://api.figma.com/v1/files/${FILE_KEY}/nodes?ids=${encodeURIComponent(
    CARDS.map((c) => c.id).join(","),
  )}&depth=2`,
);

const plan = CARDS.map((card) => {
  const doc = tree.nodes[card.id].document;
  const box = doc.absoluteBoundingBox;
  const copy = copyNodes(doc).map((t) => {
    const rb = t.absoluteRenderBounds ?? t.absoluteBoundingBox;
    return { chars: t.characters, x: rb.x - box.x, y: rb.y - box.y, w: rb.width, h: rb.height };
  });
  if (copy.length !== 2) throw new Error(`card${card.n}: expected heading + body, found ${copy.length}`);
  return { ...card, w: box.width, h: box.height, copy };
});

const renders = await cachedRenders(plan.map((p) => p.id));
fs.mkdirSync(OUT, { recursive: true });

for (const p of plan) {
  const W = Math.round(p.w * SCALE);
  const H = Math.round(p.h * SCALE);
  const card = await sharp(renders.get(p.id)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  if (card.info.width !== W || card.info.height !== H) {
    throw new Error(`card${p.n}: render is ${card.info.width}x${card.info.height}, expected ${W}x${H}`);
  }
  const flatPath = path.join(BIZ, `back${p.n}.png`);
  const fill = await sharp(fs.readFileSync(flatPath))
    .resize(W, H, { kernel: "lanczos3" })
    .ensureAlpha()
    .raw()
    .toBuffer();

  // 2a. Ink inside the (padded) copy boxes, compared as the page shows it:
  // premultiplied over the card background, since the frame is translucent.
  const ink = new Uint8Array(W * H);
  for (const t of p.copy) {
    const x0 = Math.max(0, Math.floor((t.x - 4) * SCALE));
    const y0 = Math.max(0, Math.floor((t.y - 4) * SCALE));
    const x1 = Math.min(W - 1, Math.ceil((t.x + t.w + 4) * SCALE));
    const y1 = Math.min(H - 1, Math.ceil((t.y + t.h + 4) * SCALE));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const i = y * W + x;
        const a1 = card.data[i * 4 + 3] / 255;
        const a2 = fill[i * 4 + 3] / 255;
        let d = 0;
        for (let c = 0; c < 3; c++) {
          d += Math.abs(
            card.data[i * 4 + c] * a1 + CARD_BG[c] * (1 - a1) -
              (fill[i * 4 + c] * a2 + CARD_BG[c] * (1 - a2)),
          );
        }
        if (d / 3 > INK) ink[i] = 1;
      }
    }
  }

  // 2b. Dilate 3px — the rims are single-pixel antialias lines, which a blur
  // alone would thin out to ~15% instead of covering.
  const grown = Buffer.alloc(W * H);
  for (let i = 0; i < W * H; i++) {
    if (!ink[i]) continue;
    const x = i % W;
    const y = (i / W) | 0;
    for (let dy = -3; dy <= 3; dy++) {
      for (let dx = -3; dx <= 3; dx++) {
        const xx = x + dx;
        const yy = y + dy;
        if (xx >= 0 && yy >= 0 && xx < W && yy < H) grown[yy * W + xx] = 255;
      }
    }
  }
  const mask = await sharp(grown, { raw: { width: W, height: H, channels: 1 } })
    .blur(1.2)
    .linear(1.6, 0)
    // Without this sharp hands back 3-channel sRGB, and indexing it as one
    // byte per pixel reads the wrong pixels entirely.
    .toColourspace("b-w")
    .raw()
    .toBuffer();

  const out = Buffer.alloc(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    const k = mask[i] / 255;
    for (let c = 0; c < 4; c++) {
      out[i * 4 + c] = Math.round(card.data[i * 4 + c] * (1 - k) + fill[i * 4 + c] * k);
    }
  }

  // 3. Verify against the shipped flat at 1x.
  const bg = { r: CARD_BG[0], g: CARD_BG[1], b: CARD_BG[2] };
  const flat = await sharp(fs.readFileSync(flatPath))
    .flatten({ background: bg })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const down = await sharp(out, { raw: { width: W, height: H, channels: 4 } })
    .flatten({ background: bg })
    .resize(flat.info.width, flat.info.height, { kernel: "lanczos3" })
    .raw()
    .toBuffer();
  let sum = 0;
  const px = flat.info.width * flat.info.height * 3;
  for (let i = 0; i < px; i++) sum += Math.abs(down[i] - flat.data[i]);
  const drift = sum / px;
  console.log(`card${p.n}: mean drift vs flat ${drift.toFixed(2)}`);
  if (drift > MAX_DRIFT) {
    throw new Error(`card${p.n}: Figma frame differs from the shipped flat — review before replacing`);
  }

  const buf = await sharp(out, { raw: { width: W, height: H, channels: 4 } }).webp(WEBP).toBuffer();
  fs.writeFileSync(path.join(OUT, `back${p.n}.webp`), buf);
  console.log(`  -> hd/back${p.n}.webp ${W}x${H} ${(buf.length / 1024).toFixed(0)}KB`);
}
