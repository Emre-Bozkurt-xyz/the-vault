// Draws the Vault mark (a V made of two sheets of paper, the front one with a
// folded corner) from geometry and writes every icon the site and the desktop
// app use, so all sizes come from one source and stay sharp.
//
//   node scripts/generate-icons.mjs                 # write the web icons
//   node scripts/generate-icons.mjs --desktop       # also write desktop/src-tauri/icon-source.png and tray.png
//   node scripts/generate-icons.mjs --preview out.png   # a comparison sheet of fold colours, writes nothing else
//   node scripts/generate-icons.mjs --fold "#8c8c8c"    # override the fold colour
//
// After --desktop, regenerate the Windows icon set (run inside desktop/), then
// delete the Android, iOS, Store and .icns outputs it also writes:
//   npx tauri icon src-tauri/icon-source.png

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);

const TILE = "#0d0d0d"; // the app's dark background; keep in sync with app/manifest.ts
const PAPER = "#f2f2f2";
const FOLD = option("--fold") ?? "#8c8c8c";

// --- The mark, in its own 840 x 667 box -----------------------------------

const MARK = { width: 840, height: 667 };
const ARM = 280; // width of each sheet
const LEAN = 280; // how far a sheet leans over its height
const RADIUS = 46;
const EAR = 135; // size of the folded corner

/** A closed path through `points`, each corner rounded by its own `r`. */
function roundedPath(points) {
  const n = points.length;
  let d = "";
  for (let i = 0; i < n; i += 1) {
    const prev = points[(i + n - 1) % n];
    const cur = points[i];
    const next = points[(i + 1) % n];
    const toPrev = unit(prev.x - cur.x, prev.y - cur.y);
    const toNext = unit(next.x - cur.x, next.y - cur.y);
    const r = cur.r ?? 0;
    if (r === 0) {
      d += `${i === 0 ? "M" : "L"}${fmt(cur.x)} ${fmt(cur.y)}`;
      continue;
    }
    const angle = Math.acos(toPrev.x * toNext.x + toPrev.y * toNext.y);
    const cut = r / Math.tan(angle / 2);
    const start = { x: cur.x + toPrev.x * cut, y: cur.y + toPrev.y * cut };
    const end = { x: cur.x + toNext.x * cut, y: cur.y + toNext.y * cut };
    const sweep = toPrev.x * toNext.y - toPrev.y * toNext.x < 0 ? 1 : 0;
    d += `${i === 0 ? "M" : "L"}${fmt(start.x)} ${fmt(start.y)}A${r} ${r} 0 0 ${sweep} ${fmt(end.x)} ${fmt(end.y)}`;
  }
  return `${d}Z`;
}

function unit(x, y) {
  const length = Math.hypot(x, y);
  return { x: x / length, y: y / length };
}

function fmt(value) {
  return Number(value.toFixed(2)).toString();
}

function markShapes() {
  const H = MARK.height;
  // Back sheet: leans right as it goes down.
  const back = roundedPath([
    { x: 0, y: 0, r: RADIUS },
    { x: ARM, y: 0, r: RADIUS },
    { x: ARM + LEAN, y: H, r: RADIUS },
    { x: LEAN, y: H, r: RADIUS },
  ]);

  // Front sheet: leans right as it goes up; its top-right corner is folded.
  const topRight = { x: 2 * LEAN + ARM, y: 0 };
  const edge = unit(-LEAN, H); // down the front sheet's right edge
  const earTop = { x: topRight.x - EAR, y: 0 };
  const earSide = { x: topRight.x + edge.x * EAR, y: edge.y * EAR };
  // The folded corner lands where the removed corner reflects across the crease.
  const earTip = { x: earTop.x + earSide.x - topRight.x, y: earTop.y + earSide.y - topRight.y };

  const front = roundedPath([
    { x: 2 * LEAN, y: 0, r: RADIUS },
    { x: earTop.x, y: earTop.y },
    { x: earSide.x, y: earSide.y },
    { x: ARM + LEAN, y: H, r: RADIUS },
    { x: LEAN, y: H, r: RADIUS },
  ]);
  const ear = roundedPath([earTop, earSide, { ...earTip, r: 24 }]);

  // A soft shadow the front sheet casts on the back one, along their overlap.
  const notch = { x: (ARM + 2 * LEAN) / 2, y: (H * (2 * LEAN - ARM)) / (2 * LEAN) };
  const shadowTo = { x: notch.x - 0.922 * 150, y: notch.y - 0.387 * 150 };

  return { back, front, ear, notch, shadowTo };
}

/**
 * The mark as SVG markup, `width` px wide and centred in a `size` square.
 * `mono` draws a single-colour version (for the tray): the fold is a lighter tint.
 */
function markGroup({ size, width, fold, mono = false, id = "m" }) {
  const { back, front, ear, notch, shadowTo } = markShapes();
  const scale = width / MARK.width;
  const x = (size - width) / 2;
  const y = (size - MARK.height * scale) / 2;
  const paper = mono ? "#ffffff" : PAPER;
  const shadow = mono
    ? ""
    : `<path d="${back}" fill="url(#${id}-shadow)"/>`;
  const earMarkup = mono
    ? `<path d="${ear}" fill="#ffffff" fill-opacity="0.55"/>`
    : `<path d="${ear}" fill="${fold}"/>`;
  return `
  <defs>
    <linearGradient id="${id}-shadow" gradientUnits="userSpaceOnUse" x1="${fmt(notch.x)}" y1="${fmt(notch.y)}" x2="${fmt(shadowTo.x)}" y2="${fmt(shadowTo.y)}">
      <stop offset="0" stop-color="#000" stop-opacity="0.2"/>
      <stop offset="1" stop-color="#000" stop-opacity="0"/>
    </linearGradient>
  </defs>
  <g transform="translate(${fmt(x)} ${fmt(y)}) scale(${fmt(scale)})">
    <path d="${back}" fill="${paper}"/>
    ${shadow}
    <path d="${front}" fill="${paper}"/>
    ${earMarkup}
  </g>`;
}

/**
 * A full icon. `shape`: "tile" (rounded square, transparent corners),
 * "bleed" (square, for maskable/iOS, which crop it themselves) or "none".
 * `fill` is the share of the canvas width the mark takes.
 */
function iconSvg({ shape, fill, fold = FOLD, mono = false, size = 1024 }) {
  const background =
    shape === "tile"
      ? `<rect width="${size}" height="${size}" rx="${size * 0.225}" fill="${TILE}"/>
  <rect x="${size * 0.004}" y="${size * 0.004}" width="${size * 0.992}" height="${size * 0.992}" rx="${size * 0.221}" fill="none" stroke="#fff" stroke-opacity="0.09" stroke-width="${size * 0.008}"/>`
      : shape === "bleed"
        ? `<rect width="${size}" height="${size}" fill="${TILE}"/>`
        : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}">
  ${background}${markGroup({ size, width: size * fill, fold, mono })}
</svg>
`;
}

async function png(svg, size) {
  return sharp(Buffer.from(svg), { density: 300 }).resize(size, size).png().toBuffer();
}

/** An .ico holding PNG images (supported since Windows Vista). */
function ico(images) {
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, data }, index) => {
    const entry = 6 + 16 * index;
    header.writeUInt8(size >= 256 ? 0 : size, entry);
    header.writeUInt8(size >= 256 ? 0 : size, entry + 1);
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(data.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += data.length;
  });
  return Buffer.concat([header, ...images.map((image) => image.data)]);
}

async function write(relativePath, data) {
  const target = path.join(root, relativePath);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, data);
  console.log(`wrote ${relativePath}`);
}

// --- Outputs ---------------------------------------------------------------

async function writeWebIcons() {
  const tile = iconSvg({ shape: "tile", fill: 0.66 });
  // Small sizes get a larger mark so the V survives at 16 px.
  const small = iconSvg({ shape: "tile", fill: 0.72 });
  const bleed = iconSvg({ shape: "bleed", fill: 0.56 }); // inside the maskable safe zone

  await write("app/icon.svg", small);
  await write(
    "app/favicon.ico",
    ico(
      await Promise.all(
        [16, 32, 48, 256].map(async (size) => ({ size, data: await png(size <= 48 ? small : tile, size) })),
      ),
    ),
  );
  await write("app/apple-icon.png", await png(iconSvg({ shape: "bleed", fill: 0.62 }), 180));
  await write("public/icons/icon-192.png", await png(tile, 192));
  await write("public/icons/icon-512.png", await png(tile, 512));
  await write("public/icons/icon-maskable-192.png", await png(bleed, 192));
  await write("public/icons/icon-maskable-512.png", await png(bleed, 512));
}

async function writeDesktopIcons() {
  await write("desktop/src-tauri/icon-source.png", await png(iconSvg({ shape: "tile", fill: 0.66 }), 1024));
  await write("desktop/src-tauri/icons/tray.png", await png(iconSvg({ shape: "none", fill: 0.92, mono: true }), 64));
  await write("desktop/splash/icon.png", await png(iconSvg({ shape: "tile", fill: 0.66 }), 256));
}

async function writePreview(target) {
  const options = [
    ["Amber (original)", "#f4a83a"],
    ["Light grey", "#c4c4c4"],
    ["Mid grey", "#8c8c8c"],
    ["Dark grey", "#4d4d4d"],
    ["Blue", "#5a9df0"],
    ["Indigo", "#7377e6"],
    ["Green", "#45b58a"],
    ["Coral", "#ec6f5e"],
  ];
  const column = 300;
  const width = column * options.length;
  const rows = [
    { y: 60, size: 220 },
    { y: 320, size: 64 },
    { y: 410, size: 32 },
    { y: 470, size: 16 },
  ];
  const height = 760;
  const labels = options
    .map(
      ([name, colour], i) =>
        `<text x="${i * column + column / 2}" y="36" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="20" fill="#ddd">${i + 1}. ${name}</text>
         <text x="${i * column + column / 2}" y="745" text-anchor="middle" font-family="Consolas, monospace" font-size="16" fill="#555">${colour}</text>`,
    )
    .join("");
  const base = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <rect width="${width}" height="520" fill="#202020"/>
    <rect y="520" width="${width}" height="${height - 520}" fill="#f3f3f3"/>
    ${labels}
  </svg>`;
  const composites = [];
  for (const [i, [, colour]] of options.entries()) {
    for (const row of rows) {
      const fill = row.size <= 48 ? 0.72 : 0.66;
      composites.push({
        input: await png(iconSvg({ shape: "tile", fill, fold: colour }), row.size),
        left: Math.round(i * column + (column - row.size) / 2),
        top: row.y,
      });
    }
    // On a light surface, at taskbar and large sizes.
    composites.push({
      input: await png(iconSvg({ shape: "tile", fill: 0.66, fold: colour }), 128),
      left: Math.round(i * column + (column - 128) / 2 - 40),
      top: 560,
    });
    composites.push({
      input: await png(iconSvg({ shape: "tile", fill: 0.72, fold: colour }), 32),
      left: Math.round(i * column + column / 2 + 50),
      top: 608,
    });
  }
  await sharp(Buffer.from(base)).composite(composites).png().toFile(target);
  console.log(`wrote ${target}`);
}

const previewTarget = option("--preview");
if (previewTarget) {
  await writePreview(path.resolve(previewTarget));
} else {
  await writeWebIcons();
  if (flag("--desktop")) await writeDesktopIcons();
}
