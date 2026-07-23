/**
 * Turns the flat Figma SVG exports in `public/landing/` into layered, animatable
 * markup for the landing page.
 *
 * The exports arrive as one flat SVG per illustration with every part — the
 * photo, the dashed arcs, each floating chip — sitting as a sibling at the top
 * level, plus a <defs> block holding the photos as base64 PNGs. That is fine to
 * look at and impossible to animate, and the base64 makes each file ~1.7MB.
 *
 * This script does two things:
 *   1. lifts the base64 photos out into external .webp files (~94% smaller), and
 *   2. wraps each top-level element in a <g> carrying the motion classes, so the
 *      individual parts can float / pop in independently. Document order is
 *      preserved exactly, because in SVG that *is* the z-order.
 *
 * Output: public/landing/why/*.webp + src/components/landing/landing-art.generated.ts
 * Run with: node scripts/build-landing-art.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
/* The flat exports are design source, not something the site serves — they live
 * outside public/ so 3.4MB of superseded SVG does not ship with the build. */
const SRC_DIR = path.join(ROOT, "design/landing");
const OUT_DIR = path.join(ROOT, "public/landing");

/* ---------------------------------------------------------------- helpers */

/**
 * Bake static backdrop elements into a single raster.
 *
 * The flow cards draw their dot grid as ~960 individual dots, each with its own
 * <linearGradient> — around 200KB of <defs> per card, all of it genuinely
 * referenced. Inlining that so a few chips can animate would put ~1.7MB of
 * markup in the HTML. The grid never moves, so it renders once to a .webp and
 * the whole run of elements collapses to one <image>.
 */
async function bakeBackdrop(svg, viewBox, parts, indices, name, dir) {
  const [, , vbW, vbH] = viewBox.split(/\s+/).map(Number);
  const defsAt = svg.indexOf("<defs>");
  const defs = defsAt < 0 ? "" : svg.slice(defsAt, svg.lastIndexOf("</defs>") + 7);
  const temp =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" ` +
    `width="${vbW * 2}" height="${vbH * 2}">` +
    indices.map((i) => parts[i]).join("\n") +
    defs +
    "</svg>";
  // density must stay at the 96dpi baseline: it multiplies the explicit
  // width/height above, and 144 silently rendered these at 4x instead of 2x.
  // The grid is fine dots, so file size tracks resolution, not quality — q80
  // costs a fifth of what the extra pixels did.
  const info = await sharp(Buffer.from(temp), { density: 96 })
    .webp({ quality: 80, effort: 6 })
    .toFile(path.join(OUT_DIR, dir, `${name}.webp`));
  console.log(`  ${name}.webp  backdrop baked -> ${(info.size / 1024).toFixed(0)}KB`);
  return (
    `<image href="/landing/${dir}/${name}.webp" x="0" y="0" ` +
    `width="${vbW}" height="${vbH}" preserveAspectRatio="none"/>`
  );
}

/** Drop <defs> entries nothing references any more (transitively). */
function pruneDefs(markup) {
  const start = markup.indexOf("<defs>");
  if (start < 0) return markup;
  const end = markup.lastIndexOf("</defs>");
  const children = splitElements(markup.slice(start + 6, end));
  const rest = markup.slice(0, start) + markup.slice(end + 7);
  const idOf = (el) => (el.match(/^<[\w:-]+[^>]*\sid="([^"]+)"/) || [])[1];
  const refs = new Set();
  const collect = (txt) => {
    for (const m of txt.matchAll(/url\(#([^)]+)\)/g)) refs.add(m[1]);
    for (const m of txt.matchAll(/(?:xlink:href|href)="#([^"]+)"/g)) refs.add(m[1]);
  };
  collect(rest);
  const byId = new Map(children.filter(idOf).map((c) => [idOf(c), c]));
  const keep = new Set();
  for (let changed = true; changed; ) {
    changed = false;
    for (const [id, el] of byId) {
      if (refs.has(id) && !keep.has(id)) { keep.add(id); collect(el); changed = true; }
    }
  }
  const kept = children.filter((c) => { const id = idOf(c); return !id || keep.has(id); });
  const dropped = children.length - kept.length;
  if (dropped) console.log(`  pruned ${dropped} now-unreferenced defs`);
  return (
    markup.slice(0, start) + "<defs>" + kept.join("\n") + "</defs>" + markup.slice(end + 7)
  );
}

/** Split a run of markup into sibling elements, ignoring nesting. */
function splitElements(inner) {
  const re = /<(\/?)([a-zA-Z][\w:-]*)([^>]*?)(\/?)>/g;
  const out = [];
  let depth = 0;
  let start = -1;
  let m;
  while ((m = re.exec(inner))) {
    const [full, close, , , self] = m;
    if (!close && !self) {
      if (depth === 0) start = m.index;
      depth++;
    } else if (close) {
      depth--;
      if (depth === 0) out.push(inner.slice(start, re.lastIndex));
    } else if (self && depth === 0) {
      out.push(full);
    }
  }
  return out;
}

/** Split an SVG's children into top-level elements. */
function topLevel(svg) {
  return splitElements(svg.slice(svg.indexOf(">") + 1, svg.lastIndexOf("</svg>")));
}

/**
 * Some exports put everything inside a single clipping <g> — the banners wrap
 * their whole composition in one so it stays inside the rounded corners. Their
 * animatable parts are that group's children, so descend one level and hand back
 * the wrapper to rebuild afterwards. Anything following the group (the <defs>)
 * is carried through untouched.
 */
function openWrapper(svg) {
  const [wrapper, ...rest] = topLevel(svg);
  const openTag = wrapper.slice(0, wrapper.indexOf(">") + 1);
  const body = wrapper.slice(openTag.length, wrapper.lastIndexOf("</"));
  const closeTag = wrapper.slice(wrapper.lastIndexOf("</"));
  return {
    parts: splitElements(body),
    rebuild: (markup) => `${openTag}\n${markup}\n${closeTag}\n${rest.join("\n")}`,
  };
}

/* These are photographs of faces shown at a decent size, and WebP's default
 * chroma subsampling smears skin and hair long before the file gets small.
 * q92 + smartSubsample is visually indistinguishable from the source PNG here
 * while still being ~80% smaller; anything below ~q88 is visibly mushy. */
const WEBP = { quality: 92, effort: 6, smartSubsample: true };

/* The portrait's source is 525x626 — that is Figma's original upload, confirmed
 * by exporting the node at 4x and measuring *less* real detail than our file, so
 * it is upscaling the same bitmap. On a 2x display the photo lands at ~1.15x,
 * close enough to 1:1 that resampling softness shows next to the razor-sharp
 * vector chips beside it. A light unsharp mask buys back most of the crispness
 * (~+22% edge energy) without haloing skin; sigma 1.0 starts to look retouched. */
const SHARPEN = { sigma: 0.7, m1: 0.6, m2: 1.6 };

/** Replace an embedded base64 photo with a reference to an external .webp. */
async function externalise(svg, id, name, targetWidth, dir) {
  const re = new RegExp(
    `(<image[^>]*id="${id}"[^>]*?(?:xlink:href|href)=")(data:image/[a-z]+;base64,[^"]+)(")`,
  );
  const m = svg.match(re);
  if (!m) throw new Error(`no embedded image with id="${id}"`);

  const raw = Buffer.from(m[2].split(",")[1], "base64");
  const meta = await sharp(raw).metadata();
  const info = await sharp(raw)
    .resize({ width: Math.min(targetWidth, meta.width), withoutEnlargement: true })
    .sharpen(SHARPEN) // after the resize — sharpening then downscaling undoes itself
    .webp(WEBP)
    .toFile(path.join(OUT_DIR, dir, `${name}.webp`));

  console.log(
    `  ${name}.webp  ${(raw.length / 1024).toFixed(0)}KB png -> ${(info.size / 1024).toFixed(0)}KB webp` +
      `  (${meta.width}x${meta.height} -> ${info.width}x${info.height})`,
  );
  // The <image> keeps its width/height attrs, so the pattern transforms that
  // scale by 1/width stay correct no matter what we resize the raster to.
  return svg.replace(re, `$1/landing/${dir}/${name}.webp$3`);
}

/**
 * Remove dash patterns that the export applies twice.
 *
 * When a dashed stroke sits on a vector-network shape, Figma outlines the dashes
 * into the path geometry — the `d` becomes a square wave of H/V steps — but the
 * export *also* keeps the `stroke-dasharray` that generated them. Rendering both
 * dashes the dashes: segments come out chunky, uneven and ~45% too long against
 * the design (measured 17.8px vs Figma's 12.3px at 4x).
 *
 * Genuine dashed shapes — the connector arcs in `before`, the big ring in
 * `after` — are smooth curves or primitives with no H/V run, so they keep theirs.
 */
function undoubleDashes(svg) {
  let fixed = 0;
  const out = svg.replace(/<path\b[^>]*>/g, (tag) => {
    if (!/stroke-dasharray=/.test(tag)) return tag;
    const d = (tag.match(/ d="([^"]+)"/) || [])[1] || "";
    if ((d.match(/[HV]-?[\d.]+/g) || []).length < 20) return tag;
    fixed++;
    return tag.replace(/\s*stroke-dasharray="[^"]*"/, "");
  });
  if (fixed) console.log(`  un-doubled ${fixed} baked-in dash pattern(s)`);
  return out;
}

/**
 * Wrap the elements named by each layer spec.
 *
 * `float` layers get two nested groups: the outer one owns the entrance
 * (opacity + scale), the inner one the endless drift. They have to be separate
 * elements — both animate `transform`, so on one element the later rule would
 * simply win and the entrance would never play.
 */
function layer(parts, spec, pxPerUnit, tally, keepDashes) {
  let body = spec.at.map((i) => parts[i]).join("\n");
  /* Rescaling fixes sub-pixel dashes, and is wrong wherever the design pattern
   * already resolves: the flow cards draw ~2 unit dashes at ~1 CSS px per unit,
   * so they are correct as authored, and the arc target would also repaint
   * their blue connectors grey. */
  if (!keepDashes) {
    const styled = restyleDashes(body, pxPerUnit, spec.kind === "arc" ? "arc" : "ui");
    body = styled.markup;
    tally[spec.kind === "arc" ? "arc" : "ui"] += styled.count;
  }
  if (spec.kind === "raw" || spec.kind === "base") return body;
  if (spec.kind === "ring") return `<g class="la-ring">\n${body}\n</g>`;
  if (spec.kind === "arc") return `<g class="la-arc" style="${spec.float}">\n${body}\n</g>`;
  if (spec.kind === "orb") return `<g class="la-float" style="${spec.float}">\n${body}\n</g>`;
  return (
    `<g class="la-pop" style="--i:${spec.i}">` +
    `<g class="la-float" style="${spec.float}">\n${body}\n</g></g>`
  );
}

/* Figma draws the dashed borders and connector arcs at ~1.5 unit strokes with
 * ~3 unit dashes. On the page that lands at roughly one CSS pixel, i.e. below a
 * device pixel on a 1x display, so the browser antialiases the pattern into a
 * grey speckle instead of drawing dashes — it reads as a dirty line, not a
 * dashed one. (Figma's own canvas looks fine only because you view it zoomed.)
 *
 * Rescale every dashed stroke to land on whole pixels at the size we actually
 * render. Targets are in CSS px and converted per scene, since the two scenes
 * have different viewBox widths and so different units-per-pixel. */
const DASH_TARGETS = {
  /* Chip borders and the ring — foreground UI, meant to be clearly dashed. */
  ui: { dash: 5.1, gap: 3.7, stroke: 1.7 },
  /* The connector arcs are decorative hairlines that should recede. Giving them
   * the UI weight turns them into bold black dashes that fight the artwork, so
   * they get only enough stroke to resolve, plus a grey that reproduces the
   * faintness the old sub-pixel black stroke was getting by accident: 0.43px of
   * black coverage on white reads as roughly 57% grey. */
  arc: { dash: 4.4, gap: 3.4, stroke: 1, color: "#8E93A0" },
};

function restyleDashes(markup, pxPerUnit, kind) {
  const t = DASH_TARGETS[kind];
  let n = 0;
  const out = markup.replace(/<[^>]*stroke-dasharray="[^"]*"[^>]*>/g, (tag) => {
    n += 1;
    let next = tag
      .replace(
        /stroke-dasharray="[^"]*"/,
        `stroke-dasharray="${(t.dash / pxPerUnit).toFixed(2)} ${(t.gap / pxPerUnit).toFixed(2)}"`,
      )
      .replace(/stroke-width="[^"]*"/, `stroke-width="${(t.stroke / pxPerUnit).toFixed(2)}"`);
    if (t.color) next = next.replace(/stroke="[^"]*"/, `stroke="${t.color}"`);
    return next;
  });
  return { markup: out, count: n };
}

function assemble(parts, specs, pxPerUnit, keepDashes) {
  const claimed = new Set(specs.flatMap((s) => s.at));
  for (let i = 0; i < parts.length; i++) {
    if (!claimed.has(i)) throw new Error(`element ${i} is not assigned to a layer`);
  }
  const tally = { arc: 0, ui: 0 };
  const markup = specs.map((s) => layer(parts, s, pxPerUnit, tally, keepDashes)).join("\n");
  return { markup, tally };
}

/* ------------------------------------------------------------ layer specs */

/* "before" — the overwhelmed scene. Everything orbiting the person nags for
 * attention, so the chips pop in fast and drift on short, busy cycles. */
const BEFORE = [
  { at: [0], kind: "arc", float: "--dur:11s;--amp:-6px;--delay:-1s" },
  { at: [1], kind: "arc", float: "--dur:13s;--amp:5px;--delay:-4s" },
  { at: [2], kind: "pop", i: 4, float: "--dur:6.2s;--amp:-10px;--delay:-0.4s" }, // message icon
  { at: [3], kind: "pop", i: 5, float: "--dur:7.4s;--amp:-8px;--delay:-2.6s" }, // envelope icon
  { at: [4, 5], kind: "base" }, // person (mask + masked group)
  { at: [6], kind: "pop", i: 1, float: "--dur:6.8s;--amp:-11px;--delay:-1.2s" }, // "מה פתוח להיום?"
  { at: [7], kind: "pop", i: 3, float: "--dur:8.1s;--amp:-9px;--delay:-3.4s" }, // "איפה השיחה האחרונה?"
  { at: [8, 9, 10], kind: "pop", i: 2, float: "--dur:7.1s;--amp:-12px;--delay:-0.8s" }, // "מה היה צריך לעשות?"
  { at: [11], kind: "pop", i: 6, float: "--dur:9s;--amp:-7px;--delay:-5s" }, // bell icon
  { at: [12], kind: "base" }, // laptop
  { at: [13], kind: "raw" }, // defs
];

/* "after" — the calm scene. Slower, longer drifts, and the three chat elements
 * pop in as a little story: card, then the request, then the ✓ confirmation. */
const AFTER = [
  { at: [0], kind: "ring" }, // dashed circle
  { at: [1, 2, 3, 4, 5, 6], kind: "base" }, // ground shadows
  { at: [7], kind: "base" }, // person
  { at: [8, 9], kind: "orb", float: "--dur:7.6s;--amp:-13px;--delay:-1.5s" },
  { at: [10, 11], kind: "orb", float: "--dur:9.2s;--amp:-10px;--delay:-4.2s" },
  { at: [12], kind: "pop", i: 0, float: "--dur:8.4s;--amp:-6px;--delay:-2s" }, // chat card
  { at: [13, 14], kind: "pop", i: 2, float: "--dur:7.9s;--amp:-7px;--delay:-0.6s" }, // dark request bubble
  { at: [15, 16, 17, 18], kind: "pop", i: 4, float: "--dur:8.8s;--amp:-9px;--delay:-3.1s" }, // "כרטיס לקוח עודכן"
  { at: [19, 20], kind: "orb", float: "--dur:6.9s;--amp:-14px;--delay:-2.8s" },
  { at: [21], kind: "raw" }, // defs
];

/* ------------------------------------------------------------------- main */

/* Final-CTA banner: a flat panel with five avatar bubbles stacked at the end.
 * Each avatar is a triplet — colour disc, photo, white ring — that has to move
 * as one, so all three share a layer. They deal in one at a time, left to right. */
const BANNER = [
  { at: [0], kind: "base" }, // panel
  { at: [1], kind: "base" }, // white swoosh
  { at: [2, 3, 4], kind: "pop", i: 0, float: "--dur:7.2s;--amp:-7px;--delay:-0.5s" },
  { at: [5, 6, 7], kind: "pop", i: 1, float: "--dur:8.1s;--amp:-9px;--delay:-2.3s" },
  { at: [8, 9, 10], kind: "pop", i: 2, float: "--dur:6.6s;--amp:-8px;--delay:-4.1s" },
  { at: [11, 12, 13], kind: "pop", i: 3, float: "--dur:8.8s;--amp:-6px;--delay:-1.7s" },
  { at: [14, 15, 16], kind: "pop", i: 4, float: "--dur:7.6s;--amp:-10px;--delay:-3.2s" },
];

/* Below-banner: four people dotted around the panel, each with a speech bubble
 * and a little pointer aimed at them. Avatar, bubble and pointer are separate
 * siblings but read as one object, so each group shares identical float settings —
 * give them their own and the pointer visibly drifts off its bubble. They keep
 * their document positions rather than being merged into one layer, so the
 * original z-order survives. */
const BLUE = "--dur:7.4s;--amp:-8px;--delay:-0.6s";
const PEACH = "--dur:8.6s;--amp:-7px;--delay:-2.9s";
const GREEN = "--dur:6.9s;--amp:-9px;--delay:-4.4s";
const PINK = "--dur:9.2s;--amp:-6px;--delay:-1.8s";
const BELOWBANNER = [
  { at: [0], kind: "base" }, // panel
  { at: [1], kind: "base" }, // white swoosh
  { at: [2], kind: "arc", float: "--dur:12s;--amp:-5px;--delay:-1s" },
  { at: [3], kind: "arc", float: "--dur:14s;--amp:4px;--delay:-5s" },
  { at: [4, 5], kind: "pop", i: 1, float: PEACH }, // peach avatar
  { at: [6, 7, 8], kind: "pop", i: 0, float: BLUE }, // blue avatar
  { at: [9, 10], kind: "pop", i: 1, float: PEACH }, // "כל כך פשוט"
  { at: [11, 12], kind: "pop", i: 0, float: BLUE }, // "מושלם!!"
  { at: [13], kind: "pop", i: 3, float: PINK }, // "מפנה לי זמן לעבוד"
  { at: [14], kind: "pop", i: 1, float: PEACH }, // pointers
  { at: [15], kind: "pop", i: 2, float: GREEN },
  { at: [16], kind: "pop", i: 3, float: PINK },
  { at: [17], kind: "pop", i: 0, float: BLUE },
  { at: [18], kind: "pop", i: 2, float: GREEN }, // green avatar
  { at: [19, 20], kind: "pop", i: 3, float: PINK }, // pink avatar
  { at: [21], kind: "arc", float: "--dur:13s;--amp:-4px;--delay:-2.5s" },
];

/* ---- Lead-source flow cards -------------------------------------------
 * Three panels in the 'from every channel into Label' row. They carry no
 * embedded photos, so these scenes only layer — nothing to externalise.
 * Element indices come from measuring each child's getBBox() in a browser,
 * since the Figma layer names were not reachable (plan tool-call limit). */
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, k) => a + k);

/* Card 1 — Instagram / website form / Facebook feeding the Label hub. Each
 * source icon and its label chip share float settings so the pair travels as
 * one; the hub lands first and the channels arrive around it. */
const IG = "--dur:7.1s;--amp:-8px;--delay:-0.4s";
const WEB = "--dur:8.3s;--amp:-7px;--delay:-2.2s";
const FB = "--dur:6.8s;--amp:-9px;--delay:-4s";
const HUB = "--dur:9.4s;--amp:-5px;--delay:-1.3s";
const FLOW1 = [
  { at: [0], kind: "base" }, // panel wash
  { at: [1], kind: "base" }, // dot grid
  { at: [2, 3], kind: "pop", i: 3, float: FB }, // facebook mark
  { at: [4, 5], kind: "pop", i: 1, float: IG }, // instagram mark
  { at: [6], kind: "pop", i: 2, float: WEB }, // globe mark
  { at: [7], kind: "arc", float: "--dur:12s;--amp:-4px;--delay:-1s" },
  { at: [8], kind: "arc", float: "--dur:13.5s;--amp:3px;--delay:-4s" },
  { at: [9], kind: "arc", float: "--dur:11.2s;--amp:-3px;--delay:-2.5s" },
  { at: [10], kind: "pop", i: 0, float: HUB }, // hub backdrop
  { at: [11], kind: "pop", i: 0, float: HUB }, // Label ring
  { at: [12, 13, 14], kind: "pop", i: 3, float: FB },
  { at: [15, 16, 17, 18], kind: "pop", i: 0, float: HUB },
  { at: [19, 20, 21], kind: "pop", i: 1, float: IG },
  { at: [22, 23, 24], kind: "pop", i: 2, float: WEB },
];

/* Card 2 — four copies of the same record stacked behind each other, plus the
 * lime 'חדש' badge. Dealing the stack in back-to-front is the whole point of
 * the illustration, so each copy is one layer. */
const FLOW2 = [
  { at: [0], kind: "base" },
  { at: [1], kind: "base" },
  { at: range(2, 41), kind: "pop", i: 0, float: "--dur:9.1s;--amp:-5px;--delay:-3.2s" },
  { at: range(42, 90), kind: "pop", i: 1, float: "--dur:8.4s;--amp:-6px;--delay:-1.6s" },
  { at: range(91, 135), kind: "pop", i: 2, float: "--dur:7.8s;--amp:-7px;--delay:-4.4s" },
  { at: [136, 137, 138], kind: "pop", i: 4, float: "--dur:6.4s;--amp:-9px;--delay:-0.7s" }, // 'חדש'
  { at: range(139, 180), kind: "pop", i: 3, float: "--dur:8.9s;--amp:-6px;--delay:-2.8s" },
];

/* Card 3 — one record with the blue 'בטיפול' status badge. */
const FLOW3 = [
  { at: [0], kind: "base" },
  { at: [1], kind: "base" },
  { at: [2, 3], kind: "pop", i: 0, float: "--dur:8.7s;--amp:-6px;--delay:-2.1s" },
  { at: [4, 5, 6], kind: "pop", i: 1, float: "--dur:6.9s;--amp:-9px;--delay:-0.5s" }, // 'בטיפול'
];

const SCENES = [
  {
    file: "why/before.svg",
    key: "BEFORE",
    dir: "why",
    specs: BEFORE,
    /* Target widths are 2x the on-page size, for retina. The scene caps at
     * max-w-[540px], so a part W units wide in a 708-unit viewBox renders at
     * W / 708 * 540 CSS px. The person is only 525px at source — that is
     * Figma's original upload, so it is the ceiling, not a choice. */
    images: [
      { id: "image0_135_6268", name: "before-person", width: 525 }, // 229 CSS px
      { id: "image1_135_6268", name: "before-laptop", width: 480 }, // 230 CSS px
    ],
  },
  {
    file: "why/after.svg",
    key: "AFTER",
    dir: "why",
    specs: AFTER,
    // 405 units in a 530-unit viewBox -> 413 CSS px, so 2x is ~826.
    images: [{ id: "image0_140_2748", name: "after-person", width: 840 }],
  },
  {
    file: "banner/back.svg",
    key: "BANNER",
    specs: BANNER,
    inner: true,
    cssWidth: 1240, // full-width panel inside the 1240 container
    dir: "banner",
    // avatar discs are r=26.5 units in a 1240 viewBox -> 53 CSS px, so 2x is 106
    images: [
      { id: "image0_135_6621", name: "banner-1", width: 106 },
      { id: "image1_135_6621", name: "banner-2", width: 106 },
      { id: "image2_135_6621", name: "banner-3", width: 106 },
      { id: "image3_135_6621", name: "banner-4", width: 106 },
    ],
  },
  {
    file: "belowbanner/back.svg",
    key: "BELOWBANNER",
    specs: BELOWBANNER,
    inner: true,
    cssWidth: 1280,
    dir: "belowbanner",
    // discs are r=52-61 units in a 1280 viewBox, so 2x lands at 209-244
    images: [
      { id: "image0_135_6362", name: "below-1", width: 244 },
      { id: "image1_135_6362", name: "below-2", width: 234 },
      { id: "image2_135_6362", name: "below-3", width: 209 },
      { id: "image3_135_6362", name: "below-4", width: 209 },
    ],
  },
{
    file: "flow/1.svg",
    key: "FLOW1",
    bakeBase: [0, 1], // panel wash + ~960-gradient dot grid
    specs: FLOW1,
    inner: true,
    keepDashes: true,
    cssWidth: 386, // (1240 container - 2x40 gap) / 3 columns
    dir: "flow",
    images: [],
  },
  {
    file: "flow/2.svg",
    key: "FLOW2",
    bakeBase: [0, 1], // panel wash + ~960-gradient dot grid
    specs: FLOW2,
    inner: true,
    keepDashes: true,
    cssWidth: 386,
    dir: "flow",
    images: [],
  },
  {
    file: "flow/3.svg",
    key: "FLOW3",
    bakeBase: [0, 1], // panel wash + ~960-gradient dot grid
    specs: FLOW3,
    inner: true,
    keepDashes: true,
    cssWidth: 386,
    dir: "flow",
    images: [],
  },
];

let out = `/* Generated by scripts/build-landing-art.mjs — do not edit by hand.
 * Layered markup for the landing page illustrations. Rendered with
 * dangerouslySetInnerHTML from a server component, so none of this reaches the
 * client as JavaScript. See <WhyArt> for the wrapper and globals.css for the
 * .la-* motion rules. */\n\n`;

for (const scene of SCENES) {
  const src = path.join(SRC_DIR, scene.file);
  let svg = fs.readFileSync(src, "utf8");
  const originalSize = Buffer.byteLength(svg);
  console.log(`${scene.file}:`);

  for (const img of scene.images)
    svg = await externalise(svg, img.id, img.name, img.width, scene.dir);
  svg = undoubleDashes(svg);

  const head = svg.slice(0, svg.indexOf(">") + 1);
  const viewBox = head.match(/viewBox="([^"]+)"/)[1];
  // <WhyArt> hardcodes fill="none" to match the export. If a future export ever
  // drops it, fail here rather than silently shipping black-filled artwork.
  if (!/fill="none"/.test(head)) {
    throw new Error(`${scene.file}: root <svg> lost fill="none" — update <WhyArt>`);
  }
  // banners nest their whole composition inside one clipping <g>
  const wrapped = scene.inner ? openWrapper(svg) : null;
  const parts = wrapped ? wrapped.parts : topLevel(svg);
  if (scene.bakeBase) {
    const baked = await bakeBackdrop(svg, viewBox, parts, scene.bakeBase, `${scene.key.toLowerCase()}-bg`, scene.dir);
    // collapse the run into the single <image>, keeping indices stable
    scene.bakeBase.forEach((i, n) => { parts[i] = n === 0 ? baked : ""; });
  }
  // CSS px per SVG unit at the size the scene actually renders
  const pxPerUnit = (scene.cssWidth ?? 540) / Number(viewBox.split(/\s+/)[2]);
  const assembled = assemble(parts, scene.specs, pxPerUnit, scene.keepDashes);
  const tally = assembled.tally;
  let markup = wrapped ? wrapped.rebuild(assembled.markup) : assembled.markup;
  if (scene.bakeBase) markup = pruneDefs(markup);
  console.log(
    `  rescaled dashes: ${tally.ui} ui + ${tally.arc} arc  (${pxPerUnit.toFixed(3)} CSS px/unit)`,
  );

  out +=
    `export const ${scene.key}_VIEWBOX = ${JSON.stringify(viewBox)};\n` +
    `export const ${scene.key}_MARKUP = ${JSON.stringify(markup)};\n\n`;

  console.log(
    `  ${(originalSize / 1048576).toFixed(2)}MB -> ${(Buffer.byteLength(markup) / 1024).toFixed(0)}KB markup\n`,
  );
}

const dest = path.join(ROOT, "src/components/landing/landing-art.generated.ts");
fs.writeFileSync(dest, out);
console.log(`wrote ${path.relative(ROOT, dest)}`);
