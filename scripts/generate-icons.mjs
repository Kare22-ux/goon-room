// Generates original placeholder PWA icons (and iOS icon/splash when the iOS project exists)
// as PNGs with no image dependencies.
// Usage: npm run icons
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { deflateSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(__dirname, '../public/icons');
const IOS_ASSETS = path.resolve(__dirname, '../ios/App/App/Assets.xcassets');

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function encodePng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const smooth = (a, b, x) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const mix = (a, b, t) => a + (b - a) * t;
const hexToRgb = (hex) => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];

function sdRoundBox(px, py, cx, cy, hw, hh, r) {
  const qx = Math.abs(px - cx) - (hw - r);
  const qy = Math.abs(py - cy) - (hh - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

function coverage(sd, px) {
  return 1 - smooth(-px, px, sd);
}

const TILE_COLORS = ['#3fdcff', '#5c7dff', '#9b6bff', '#2cb9e8', '#d05cff', '#ff5cb8', '#3de0c0', '#ff7ad1', '#ffb86b'];

/** The 3x3 glowing screen wall on a dark backing panel. ux/uy are normalized [-1, 1]; returns [r, g, b] in 0..255. */
function shadeIcon(ux, uy, px) {
  const bgA = hexToRgb('#080a18');
  const bgB = hexToRgb('#17122c');
  const frame = [6, 8, 16];
  const tiles = TILE_COLORS.map(hexToRgb);
  const pitch = 0.32;
  const half = 0.13;
  const frameHalfW = 0.58;
  const frameHalfH = 0.54;

  // Background gradient with two soft colored auras.
  const t = clamp01((uy + 1) / 2);
  let r = mix(bgA[0], bgB[0], t);
  let g = mix(bgA[1], bgB[1], t);
  let b = mix(bgA[2], bgB[2], t);

  const auraA = Math.exp(-(((ux + 0.55) ** 2 + (uy - 0.5) ** 2) / 0.34));
  const auraB = Math.exp(-(((ux - 0.5) ** 2 + (uy + 0.45) ** 2) / 0.3));
  r += auraA * 12 + auraB * 44;
  g += auraA * 52 + auraB * 6;
  b += auraA * 70 + auraB * 36;

  // Fine original floor grid lines.
  const lineA = 0.035 * (1 - smooth(0.0, 0.018, Math.abs(((ux + 1) * 5) % 1 - 0.5) / 5));
  const horizon = Math.exp(-(((uy - 0.73) ** 2) / 0.002));
  r += horizon * 6 + lineA * 10;
  g += horizon * 16 + lineA * 38;
  b += horizon * 30 + lineA * 48;

  // Dark rounded backing panel with a thin luminous rim.
  const sdFrame = sdRoundBox(ux, uy, 0, 0.0, frameHalfW, frameHalfH, 0.14);
  const rim = coverage(Math.abs(sdFrame + 0.012) - 0.011, px * 1.4);
  const frameCov = coverage(sdFrame, px * 1.4);
  r = mix(r, 120, rim * 0.34);
  g = mix(g, 220, rim * 0.34);
  b = mix(b, 255, rim * 0.34);
  r = mix(r, frame[0], frameCov * 0.9);
  g = mix(g, frame[1], frameCov * 0.9);
  b = mix(b, frame[2], frameCov * 0.9);

  // 3x3 miniature screen wall with soft glow and glass highlights.
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 3; col++) {
      const idx = row * 3 + col;
      const cx = (col - 1) * pitch;
      const cy = (row - 1) * pitch;
      const color = tiles[idx];
      const sd = sdRoundBox(ux, uy, cx, cy, half, half * 0.62, 0.055);

      // Outer glow halo.
      const glow = Math.exp(-(Math.max(sd, 0) ** 2) / 0.0022) * 0.3;
      r += color[0] * glow;
      g += color[1] * glow;
      b += color[2] * glow;

      const cov = coverage(sd, px * 1.6);
      if (cov > 0) {
        const local = clamp01((uy - cy + half) / (half * 1.24));
        const base = 1.08 - local * 0.34;
        let tr = color[0] * base;
        let tg = color[1] * base;
        let tb = color[2] * base;

        // Glowing "picture" pane inside each tile.
        const sdInner = sdRoundBox(ux, uy, cx, cy - 0.01, half * 0.74, half * 0.36, 0.028);
        const inner = coverage(sdInner, px * 1.8);
        tr = mix(tr, Math.min(255, color[0] * 0.55 + 128), inner * 0.55);
        tg = mix(tg, Math.min(255, color[1] * 0.55 + 128), inner * 0.55);
        tb = mix(tb, Math.min(255, color[2] * 0.55 + 128), inner * 0.55);

        // Specular top edge.
        const highlight = Math.exp(-(((uy - cy + half * 0.38) ** 2) / 0.0008)) * 0.22;
        tr = Math.min(255, tr + 255 * highlight);
        tg = Math.min(255, tg + 255 * highlight);
        tb = Math.min(255, tb + 255 * highlight);

        r = mix(r, tr, cov);
        g = mix(g, tg, cov);
        b = mix(b, tb, cov);
      }
    }
  }

  // Soft vignette and grain-free finish.
  const vignette = 1 - 0.22 * smooth(0.65, 1.55, Math.hypot(ux * 0.92, uy * 0.92));
  return [clamp01(r / 255) * vignette * 255, clamp01(g / 255) * vignette * 255, clamp01(b / 255) * vignette * 255];
}

function renderIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const px = 1 / size; // one pixel in normalized units [-1, 1]
  for (let y = 0; y < size; y++) {
    const uy = ((y + 0.5) / size) * 2 - 1;
    for (let x = 0; x < size; x++) {
      const ux = ((x + 0.5) / size) * 2 - 1;
      const [r, g, b] = shadeIcon(ux, uy, px);
      const offset = (y * size + x) * 4;
      rgba[offset] = Math.round(r);
      rgba[offset + 1] = Math.round(g);
      rgba[offset + 2] = Math.round(b);
      rgba[offset + 3] = 255;
    }
  }
  return encodePng(size, size, rgba);
}

/** Launch-screen art: the room mark centred on the app's night-blue background. */
function renderSplash(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const scale = 0.34; // mark half-size relative to the splash half-size
  const bgA = hexToRgb('#070810');
  const bgB = hexToRgb('#0c0f22');
  const px = 1 / (size * scale);
  for (let y = 0; y < size; y++) {
    const sy = ((y + 0.5) / size) * 2 - 1;
    for (let x = 0; x < size; x++) {
      const sx = ((x + 0.5) / size) * 2 - 1;
      const ty = clamp01((sy + 1) / 2);
      let r = mix(bgA[0], bgB[0], ty);
      let g = mix(bgA[1], bgB[1], ty);
      let b = mix(bgA[2], bgB[2], ty);

      // Faint ambient auras echoing the icon palette.
      const auraA = Math.exp(-(((sx + 0.55) ** 2 + (sy - 0.4) ** 2) / 0.6));
      const auraB = Math.exp(-(((sx - 0.5) ** 2 + (sy + 0.55) ** 2) / 0.55));
      r += auraA * 8 + auraB * 18;
      g += auraA * 26 + auraB * 4;
      b += auraA * 36 + auraB * 20;

      const ux = sx / scale;
      const uy = sy / scale;
      const sd = sdRoundBox(ux, uy, 0, 0, 0.985, 0.985, 0.2);

      // Soft halo hugging the mark.
      const halo = Math.exp(-((Math.max(sd, 0) / 0.16) ** 2)) * 0.6;
      r += halo * 20;
      g += halo * 70;
      b += halo * 92;

      const cov = coverage(sd, px * 1.4);
      if (cov > 0) {
        const [ir, ig, ib] = shadeIcon(ux, uy, px);
        r = mix(r, ir, cov);
        g = mix(g, ig, cov);
        b = mix(b, ib, cov);
      }

      const offset = (y * size + x) * 4;
      rgba[offset] = Math.round(clamp01(r / 255) * 255);
      rgba[offset + 1] = Math.round(clamp01(g / 255) * 255);
      rgba[offset + 2] = Math.round(clamp01(b / 255) * 255);
      rgba[offset + 3] = 255;
    }
  }
  return encodePng(size, size, rgba);
}

await mkdir(OUT_DIR, { recursive: true });
const outputs = [
  ['icon-192.png', 192],
  ['icon-512.png', 512],
  ['icon-maskable-512.png', 512],
  ['apple-touch-icon.png', 180],
  ['favicon-32.png', 32],
];
for (const [name, size] of outputs) {
  await writeFile(path.join(OUT_DIR, name), renderIcon(size));
  console.log(`wrote icons/${name} (${size}x${size})`);
}

// iOS app icon and launch screen, only when the Capacitor iOS project is present.
const iosIcon = path.join(IOS_ASSETS, 'AppIcon.appiconset');
const iosSplash = path.join(IOS_ASSETS, 'Splash.imageset');
if (existsSync(iosIcon)) {
  await writeFile(path.join(iosIcon, 'AppIcon-512@2x.png'), renderIcon(1024));
  console.log('wrote iOS AppIcon-512@2x.png (1024x1024)');
}
if (existsSync(iosSplash)) {
  const splash = renderSplash(1366);
  for (const name of ['splash-2732x2732.png', 'splash-2732x2732-1.png', 'splash-2732x2732-2.png']) {
    await writeFile(path.join(iosSplash, name), splash);
  }
  console.log('wrote iOS launch screen art (1366x1366)');
}
