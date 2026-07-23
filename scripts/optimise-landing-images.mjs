/**
 * Shrinks photos that Figma embedded into landing-page SVGs as base64.
 *
 * These exports carry every photo at its original upload resolution regardless
 * of how small it is drawn. The banner ships a 2000x2000 PNG to paint a 53px
 * avatar circle; testinomial/avatar.svg is 4.8MB to fill a 64x64 box. Together
 * the three files below account for ~22MB of the landing page.
 *
 * For each embedded image this finds the shape that actually paints it (via its
 * <pattern>), resizes the bitmap to 2x that shape's size for retina, and
 * re-embeds it as a WebP data URI. The <image> element keeps its width/height
 * attributes, so the pattern transforms — which scale by 1/width — stay correct
 * no matter what we resize the raster to.
 *
 * The photos stay *inside* the SVG on purpose. These three are consumed as
 * <Image src="/landing/…svg">, and an SVG loaded through <img> renders in
 * secure static mode: it cannot fetch any external resource, so splitting the
 * photos out into sibling .webp files renders the artwork blank. (The `why`
 * illustrations can use external files only because <WhyArt> inlines them into
 * the document, where normal resource loading applies.)
 *
 * Safe to re-run: once an SVG holds no base64 there is nothing left to do.
 * Run with: node scripts/optimise-landing-images.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LANDING = path.join(ROOT, "public/landing");

/* Re-embed as PNG or JPEG — deliberately NOT WebP.
 *
 * librsvg cannot decode a WebP data URI inside an SVG, and librsvg is what sharp
 * uses, which is what next/image's optimiser uses. Chrome renders WebP-in-SVG
 * perfectly, so this passes a browser check and still ships blank artwork: the
 * banner keeps its coloured rings but loses every face. PNG and JPEG are decoded
 * everywhere. verifyRaster() below guards against regressing this. */
const JPEG = { quality: 84, mozjpeg: true };
const PNG = { compressionLevel: 9 };

/* banner + belowbanner moved to the layered generator — they are inlined now, so
 * they can use external .webp. Only this one is still a plain <Image src>. */
const FILES = ["testinomial/avatar.svg"];

/** Size in user units of the shape that paints a given pattern. */
function paintedSize(svg, patternId) {
  const shape = new RegExp(`<(circle|rect|ellipse)([^>]*?)fill="url\\(#${patternId}\\)"([^>]*)>`).exec(svg);
  if (!shape) return null;
  const attrs = shape[2] + shape[3];
  const num = (name) => {
    const m = attrs.match(new RegExp(`\\b${name}="(-?[\\d.]+)"`));
    return m ? Number(m[1]) : null;
  };
  if (shape[1] === "circle") { const r = num("r"); return r ? { w: r * 2, h: r * 2 } : null; }
  const rx = num("rx"), ry = num("ry");
  if (shape[1] === "ellipse") return rx && ry ? { w: rx * 2, h: ry * 2 } : null;
  const w = num("width"), h = num("height");
  return w && h ? { w, h } : null;
}

/**
 * Rasterise before and after through librsvg — the same path next/image takes —
 * and fail loudly if the artwork changed. A browser check is not enough here:
 * Chrome supports embedded formats librsvg does not, so a broken SVG can look
 * perfect in the browser and render blank in production.
 */
async function verifyRaster(originalSvg, newSvg, label) {
  const render = (s) => sharp(Buffer.from(s), { density: 144 }).png().toBuffer();
  const [a, b] = await Promise.all([render(originalSvg), render(newSvg)]);
  const [ra, rb] = await Promise.all([
    sharp(a).greyscale().raw().toBuffer({ resolveWithObject: true }),
    sharp(b).resize({ width: (await sharp(a).metadata()).width }).greyscale().raw().toBuffer(),
  ]);
  const n = Math.min(ra.data.length, rb.length);
  let sum = 0;
  for (let i = 0; i < n; i++) sum += Math.abs(ra.data[i] - rb[i]);
  const mean = sum / n;
  const verdict = mean < 6 ? "ok" : "CHANGED";
  console.log(`  librsvg check: mean diff ${mean.toFixed(2)}/255  ${verdict}`);
  if (mean >= 6) {
    throw new Error(
      `${label}: rasterised output changed (mean ${mean.toFixed(2)}). ` +
        `Embedded images are probably in a format librsvg cannot decode.`,
    );
  }
}

let before = 0, after = 0;

for (const rel of FILES) {
  const file = path.join(LANDING, rel);
  let svg = fs.readFileSync(file, "utf8");
  const startSize = Buffer.byteLength(svg);
  before += startSize;
  console.log(`${rel}  (${(startSize / 1048576).toFixed(2)}MB)`);

  // pattern id -> image id, from the <use> inside each <pattern>
  const owner = new Map();
  for (const p of svg.matchAll(/<pattern[^>]*id="([^"]+)"[\s\S]*?<\/pattern>/g)) {
    const use = p[0].match(/(?:xlink:href|href)="#([^"]+)"/);
    if (use) owner.set(use[1], p[1]);
  }

  const images = [...svg.matchAll(/<image[^>]*?id="([^"]+)"[^>]*?(?:xlink:href|href)="data:image\/([a-z]+);base64,([^"]+)"/g)];
  if (!images.length) { console.log("  already optimised\n"); after += startSize; continue; }

  for (const [, id, fmt, b64] of images) {
    const raw = Buffer.from(b64, "base64");
    const meta = await sharp(raw).metadata();
    const box = paintedSize(svg, owner.get(id));
    // 2x the painted size; fall back to 256 if the shape can't be resolved
    const target = box ? Math.ceil(Math.max(box.w, box.h) * 2) : 256;

    // photos with a cut-out background need PNG's alpha; the rest are far
    // smaller as JPEG
    const resized = sharp(raw).resize({
      width: Math.min(target, meta.width),
      withoutEnlargement: true,
    });
    const outFmt = meta.hasAlpha ? "png" : "jpeg";
    const out = await (meta.hasAlpha ? resized.png(PNG) : resized.jpeg(JPEG)).toBuffer({
      resolveWithObject: true,
    });

    svg = svg.replace(
      `data:image/${fmt};base64,${b64}`,
      `data:image/${outFmt};base64,${out.data.toString("base64")}`,
    );
    console.log(
      `  ${id.padEnd(20)} ${meta.width}x${meta.height} ${(raw.length / 1048576).toFixed(2)}MB` +
        `  ->  ${out.info.width}x${out.info.height} ${(out.info.size / 1024).toFixed(0)}KB ${outFmt}` +
        `   (painted at ${box ? Math.round(box.w) + "x" + Math.round(box.h) : "?"} units)`,
    );
  }

  await verifyRaster(fs.readFileSync(file, "utf8"), svg, rel);

  fs.writeFileSync(file, svg);
  const endSize = Buffer.byteLength(svg);
  after += endSize;
  console.log(`  ${(startSize / 1048576).toFixed(2)}MB -> ${(endSize / 1024).toFixed(0)}KB markup\n`);
}

console.log(`total: ${(before / 1048576).toFixed(2)}MB -> ${(after / 1048576).toFixed(2)}MB`);
