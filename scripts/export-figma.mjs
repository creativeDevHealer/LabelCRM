/**
 * Exports the bento card artwork from Figma, without the card's text.
 *
 * The Figma MCP connector is capped by this workspace's Starter plan and
 * refuses most calls; the REST API has its own far larger quota, so that is
 * what this uses. FIGMA_TOKEN comes from .env (gitignored) and is only ever
 * sent as a request header, never logged.
 *
 * Why it composes rather than exporting the card frame directly: the frame
 * contains the heading and body copy, but the page renders those as real DOM
 * text on top, so exporting the frame whole prints every caption twice. The
 * images API cannot hide a layer, so this asks Figma for each *child* of the
 * card, skips any subtree containing a TEXT node, and reassembles the rest.
 *
 * Placement uses `absoluteRenderBounds` (which accounts for shadows, blurs and
 * the frame's own clipping) rather than `absoluteBoundingBox` — the two differ
 * by tens of pixels here, and using the wrong one silently misplaces layers.
 *
 * Run with: node scripts/export-figma.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT_DIR = path.join(ROOT, "public/landing");
const FILE_KEY = "QM1amHJkqqMWJvpo1Y9cF4";
const SCALE = 2; // the cards render at their 1x layout width, so 2x is retina

/* UI screenshots with flat fills and text — WebP handles them far better than
 * the PNG Figma returns, at around a third of the bytes. */
const WEBP = { quality: 90, effort: 6, smartSubsample: true };

const CARDS = [
  { id: "135:9077", out: "business/back1.webp", label: "כל התהליכים במבט על" },
  { id: "135:9488", out: "business/back2.webp", label: "חיבורים פשוטים" },
  { id: "135:9525", out: "business/back3.webp", label: "כולם פה" },
  { id: "135:10253", out: "business/back4.webp", label: "כל שיחה במקום שלה" },
  { id: "135:10344", out: "business/back5.webp", label: "ניהול מסמכים בקליק" },
  { id: "135:10418", out: "business/back6.webp", label: "פשוט לדבר עם המערכת" },
  { id: "143:1214", out: "business/back7.webp", label: "משימות או לא להיות" },
];

function readToken() {
  const env = fs.readFileSync(path.join(ROOT, ".env"), "utf8");
  const line = env.split(/\r?\n/).find((l) => /^\s*FIGMA_TOKEN\s*=/.test(l));
  if (!line) throw new Error("FIGMA_TOKEN not found in .env");
  return line.slice(line.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "");
}

const token = readToken();
/* Figma rate-limits per minute and answers 429 with a Retry-After. Back off and
 * wait it out rather than failing the run — a full export is only a handful of
 * requests, so this costs nothing in the normal case. */
const api = async (url, attempt = 0) => {
  const res = await fetch(url, { headers: { "X-Figma-Token": token } });
  if (res.status === 429 && attempt < 6) {
    const wait = Number(res.headers.get("retry-after")) || Math.min(60, 5 * 2 ** attempt);
    console.log(`  rate limited, waiting ${wait}s…`);
    await new Promise((r) => setTimeout(r, wait * 1000));
    return api(url, attempt + 1);
  }
  if (!res.ok) throw new Error(`Figma ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const json = await res.json();
  if (json.err) throw new Error(`Figma error: ${json.err}`);
  return json;
};
const bytes = async (url) => Buffer.from(await (await fetch(url)).arrayBuffer());

const holdsText = (node) =>
  node.type === "TEXT" || (node.children ?? []).some(holdsText);

// 1. geometry + types for every card and its immediate children
const tree = await api(
  `https://api.figma.com/v1/files/${FILE_KEY}/nodes?ids=${encodeURIComponent(
    CARDS.map((c) => c.id).join(","),
  )}&depth=2`,
);

const plan = CARDS.map((card) => {
  const doc = tree.nodes[card.id].document;
  const box = doc.absoluteBoundingBox;
  const keep = [];
  const dropped = [];
  for (const child of doc.children ?? []) {
    const rb = child.absoluteRenderBounds ?? child.absoluteBoundingBox;
    if (holdsText(child)) {
      dropped.push(child.name);
      continue;
    }
    if (!rb || rb.width <= 0 || rb.height <= 0) continue;
    keep.push({ id: child.id, left: rb.x - box.x, top: rb.y - box.y });
  }
  return { ...card, box, keep, dropped };
});

// 2. one images request for every layer we intend to keep
const layerIds = plan.flatMap((p) => p.keep.map((k) => k.id));
const rendered = await api(
  `https://api.figma.com/v1/images/${FILE_KEY}?ids=${encodeURIComponent(
    layerIds.join(","),
  )}&format=png&scale=${SCALE}`,
);

// 3. reassemble each card from its non-text layers
for (const card of plan) {
  const width = Math.round(card.box.width * SCALE);
  const height = Math.round(card.box.height * SCALE);

  const layers = [];
  for (const layer of card.keep) {
    const url = rendered.images?.[layer.id];
    if (!url) {
      console.log(`  ${card.out}  !! no render for ${layer.id}`);
      continue;
    }
    let img = await bytes(url);
    let left = Math.round(layer.left * SCALE);
    let top = Math.round(layer.top * SCALE);

    // a layer may still poke outside the canvas — trim it rather than let
    // sharp reject a negative offset
    const meta = await sharp(img).metadata();
    const cropLeft = Math.max(0, -left);
    const cropTop = Math.max(0, -top);
    const cropW = Math.min(meta.width - cropLeft, width - Math.max(0, left));
    const cropH = Math.min(meta.height - cropTop, height - Math.max(0, top));
    if (cropW <= 0 || cropH <= 0) continue;
    if (cropLeft || cropTop || cropW !== meta.width || cropH !== meta.height) {
      img = await sharp(img)
        .extract({ left: cropLeft, top: cropTop, width: cropW, height: cropH })
        .toBuffer();
    }
    layers.push({ input: img, left: Math.max(0, left), top: Math.max(0, top) });
  }

  const out = await sharp({
    create: { width, height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  })
    .composite(layers)
    .webp(WEBP)
    .toBuffer();

  fs.writeFileSync(path.join(OUT_DIR, card.out), out);
  console.log(
    `  ${card.out.padEnd(20)} ${width}x${height}  ${(out.length / 1024).toFixed(0)}KB` +
      `  ${layers.length} layers, dropped text: ${card.dropped.join(", ") || "none"}`,
  );
}
