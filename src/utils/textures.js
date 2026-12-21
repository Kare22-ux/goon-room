import * as THREE from 'three';
import { mulberry32, clamp } from './math.js';

export function createCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function toTexture(canvas, anisotropy = 1) {
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = anisotropy;
  texture.needsUpdate = true;
  return texture;
}

/** Average sRGB colour (0..1 channels) of a canvas, returned as a plain object. */
export function averageColorOfCanvas(canvas) {
  try {
    const c = createCanvas(24, 24);
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(canvas, 0, 0, 24, 24);
    const data = ctx.getImageData(0, 0, 24, 24).data;
    let r = 0;
    let g = 0;
    let b = 0;
    let total = 0;
    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3] / 255;
      if (a <= 0) continue;
      r += data[i] * a;
      g += data[i + 1] * a;
      b += data[i + 2] * a;
      total += a;
    }
    if (total === 0) return { r: 0.35, g: 0.4, b: 0.55 };
    return { r: r / total / 255, g: g / total / 255, b: b / total / 255 };
  } catch {
    return { r: 0.35, g: 0.4, b: 0.55 };
  }
}

function applyVignette(ctx, w, h, strength = 0.45) {
  const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.2, w / 2, h / 2, Math.max(w, h) * 0.72);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(1, `rgba(0,0,0,${strength})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}

function addSpeckle(ctx, w, h, rng, count, alpha = 0.06) {
  ctx.save();
  for (let i = 0; i < count; i++) {
    const v = rng() > 0.5 ? 255 : 0;
    ctx.fillStyle = `rgba(${v},${v},${v},${alpha * rng()})`;
    ctx.fillRect(rng() * w, rng() * h, 1 + rng() * 1.5, 1 + rng() * 1.5);
  }
  ctx.restore();
}

const SCREEN_PALETTES = [
  ['#0b1f2f', '#123b4d', '#45d8ff', '#9b6bff'],
  ['#141026', '#2c1743', '#c25cff', '#ff5cb8'],
  ['#0c1f27', '#143b3b', '#3de0c0', '#3f9bff'],
  ['#201426', '#3a1d3a', '#ff7ad1', '#ffb86b'],
  ['#10182c', '#1a2c52', '#5c7dff', '#3fdcff'],
  ['#101c22', '#1d2e34', '#7bf1c4', '#45d8ff'],
  ['#181229', '#312147', '#d05cff', '#7c8cff'],
  ['#201a26', '#3a2832', '#ff8a8a', '#ffb86b'],
  ['#0d1a27', '#153044', '#62c7ff', '#9b6bff'],
];

/** Neutral, abstract startup art for an unloaded screen. Returns `{ texture, avgColor }`. */
export function createScreenPlaceholder(index) {
  const W = 800;
  const H = 360;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  const [deep, mid, accentA, accentB] = SCREEN_PALETTES[index % SCREEN_PALETTES.length];
  const rng = mulberry32(1337 + index * 97);

  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, deep);
  bg.addColorStop(0.55, mid);
  bg.addColorStop(1, deep);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  const variant = index % 3;
  ctx.save();
  if (variant === 0) {
    const cx = W * 0.72;
    const cy = H * 0.52;
    const halo = ctx.createRadialGradient(cx, cy, 8, cx, cy, 230);
    halo.addColorStop(0, accentA);
    halo.addColorStop(0.35, `${accentA}55`);
    halo.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.globalAlpha = 0.55;
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = 1;
    for (let i = 0; i < 4; i++) {
      ctx.beginPath();
      ctx.arc(cx, cy, 72 + i * 44, -1.15 + i * 0.1, 1.35 + i * 0.12);
      ctx.strokeStyle = i % 2 ? `${accentB}aa` : 'rgba(255,255,255,0.28)';
      ctx.lineWidth = 3;
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(cx - 22, cy - 14, 14, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.82)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.lineWidth = 1.5;
    for (let x = 40; x < W; x += 40) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, H);
      ctx.stroke();
    }
  } else if (variant === 1) {
    ctx.translate(W * 0.7, H * 0.5);
    ctx.rotate(-0.42);
    for (let i = -4; i <= 4; i++) {
      const grad = ctx.createLinearGradient(0, 0, 0, 46);
      grad.addColorStop(0, i % 3 === 0 ? accentB : accentA);
      grad.addColorStop(1, 'rgba(20,20,45,0.15)');
      ctx.globalAlpha = i % 2 === 0 ? 0.55 : 0.28;
      ctx.fillStyle = grad;
      ctx.fillRect(-460, i * 66, 920, 32);
    }
    ctx.globalAlpha = 1;
    ctx.strokeStyle = 'rgba(255,255,255,0.2)';
    ctx.lineWidth = 2;
    ctx.strokeRect(-260, -170, 520, 340);
  } else {
    const cx = W * 0.68;
    const cy = H * 0.48;
    for (let i = 0; i < 7; i++) {
      const size = 250 - i * 32;
      ctx.beginPath();
      ctx.roundRect(cx - size / 2, cy - size * 0.28, size, size * 0.56, 26);
      ctx.fillStyle = i === 6 ? 'rgba(255,255,255,0.8)' : i % 2 ? `${accentA}2e` : `${accentB}40`;
      ctx.fill();
      ctx.strokeStyle = i % 2 ? `${accentA}cc` : 'rgba(255,255,255,0.25)';
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(0, H * 0.8);
    ctx.lineTo(W, H * 0.72);
    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  ctx.restore();

  // Soft left-side scrim keeps text legible over any composition.
  const scrim = ctx.createLinearGradient(0, 0, W * 0.62, 0);
  scrim.addColorStop(0, 'rgba(4,6,14,0.72)');
  scrim.addColorStop(0.65, 'rgba(4,6,14,0.25)');
  scrim.addColorStop(1, 'rgba(4,6,14,0)');
  ctx.fillStyle = scrim;
  ctx.fillRect(0, 0, W, H);
  addSpeckle(ctx, W, H, rng, 260, 0.08);
  applyVignette(ctx, W, H, 0.42);

  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = 'rgba(255,255,255,0.62)';
  ctx.font = '600 17px "Avenir Next", "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('ROOM SIMULATOR', 42, 52);
  ctx.textAlign = 'right';
  ctx.fillStyle = accentA;
  ctx.fillText(`SLOT 0${index + 1}`, W - 42, 52);

  ctx.textAlign = 'left';
  ctx.fillStyle = 'rgba(255,255,255,0.95)';
  ctx.font = '700 62px "Avenir Next", "Segoe UI", system-ui, sans-serif';
  ctx.fillText(`SCREEN ${String(index + 1).padStart(2, '0')}`, 40, 164);
  ctx.fillStyle = 'rgba(255,255,255,0.66)';
  ctx.font = '500 21px "Avenir Next", "Segoe UI", system-ui, sans-serif';
  ctx.fillText('Placeholder art · neutral by design', 43, 200);

  // Load affordance pill.
  ctx.strokeStyle = 'rgba(255,255,255,0.36)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(42, 262, 248, 48, 24);
  ctx.stroke();
  ctx.fillStyle = accentA;
  ctx.beginPath();
  ctx.arc(72, 286, 13, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(6,8,18,0.9)';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(66, 286);
  ctx.lineTo(78, 286);
  ctx.moveTo(72, 280);
  ctx.lineTo(72, 292);
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.font = '600 17px "Avenir Next", "Segoe UI", system-ui, sans-serif';
  ctx.fillText('LOAD FROM MAIN MENU', 96, 292);

  return { texture: toTexture(canvas), avgColor: averageColorOfCanvas(canvas) };
}

const POSTER_DESIGNS = [
  { title: 'ORBIT', a: '#0e1430', b: '#2c1d5c', accent: '#ffcf7a', pale: '#8fe6ff' },
  { title: 'TIDE', a: '#071c24', b: '#144555', accent: '#7bf1c4', pale: '#ffd8a6' },
  { title: 'SOLACE', a: '#211225', b: '#53243d', accent: '#ffb86b', pale: '#ff7ad1' },
  { title: 'ECHO', a: '#14122b', b: '#37306e', accent: '#b59bff', pale: '#ff8ecb' },
];

/** Neutral abstract placeholder posters. Returns `{ texture, avgColor }`. */
export function createPosterPlaceholder(index) {
  const W = 600;
  const H = 800;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  const design = POSTER_DESIGNS[index % POSTER_DESIGNS.length];
  const rng = mulberry32(4242 + index * 131);

  const bg = ctx.createLinearGradient(0, 0, W * 0.6, H);
  bg.addColorStop(0, design.a);
  bg.addColorStop(1, design.b);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  ctx.save();
  if (index % 4 === 0) {
    // ORBIT — concentric arcs around a warm disc.
    const cx = W * 0.5;
    const cy = H * 0.43;
    const halo = ctx.createRadialGradient(cx, cy, 10, cx, cy, 250);
    halo.addColorStop(0, `${design.accent}cc`);
    halo.addColorStop(0.3, `${design.accent}33`);
    halo.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, W, H);
    for (let i = 6; i >= 1; i--) {
      ctx.beginPath();
      ctx.arc(cx, cy, 48 + i * 42, 0, Math.PI * 2);
      ctx.strokeStyle = i % 2 ? `${design.pale}77` : 'rgba(255,255,255,0.22)';
      ctx.lineWidth = i === 3 ? 8 : 2.5;
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(cx, cy, 62, 0, Math.PI * 2);
    ctx.fillStyle = design.accent;
    ctx.fill();
    for (let i = 0; i < 26; i++) {
      ctx.beginPath();
      ctx.arc(60 + rng() * (W - 120), 70 + rng() * (H - 140), 1 + rng() * 2.2, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(255,255,255,${0.3 + rng() * 0.5})`;
      ctx.fill();
    }
  } else if (index % 4 === 1) {
    // TIDE — layered rolling bands and a pale moon.
    ctx.beginPath();
    ctx.arc(W * 0.68, H * 0.27, 76, 0, Math.PI * 2);
    ctx.fillStyle = design.pale;
    ctx.fill();
    for (let layer = 0; layer < 4; layer++) {
      const base = H * (0.5 + layer * 0.1);
      ctx.beginPath();
      ctx.moveTo(0, H);
      for (let x = 0; x <= W; x += 12) {
        const y = base + Math.sin(x * 0.013 + layer * 1.4) * (26 + layer * 8) + Math.sin(x * 0.03 + layer) * 8;
        ctx.lineTo(x, y);
      }
      ctx.lineTo(W, H);
      ctx.closePath();
      ctx.fillStyle = layer === 0 ? `${design.accent}aa` : layer === 1 ? `${design.accent}66` : layer === 2 ? `${design.pale}44` : 'rgba(5,10,18,0.55)';
      ctx.fill();
    }
  } else if (index % 4 === 2) {
    // SOLACE — stacked arches and a low sun.
    const sun = ctx.createLinearGradient(0, H * 0.22, 0, H * 0.55);
    sun.addColorStop(0, design.accent);
    sun.addColorStop(1, design.pale);
    ctx.fillStyle = sun;
    ctx.beginPath();
    ctx.arc(W * 0.5, H * 0.52, 168, Math.PI, 0);
    ctx.lineTo(W * 0.5 + 168, H * 0.58);
    ctx.lineTo(W * 0.5 - 168, H * 0.58);
    ctx.closePath();
    ctx.fill();
    for (let i = 0; i < 4; i++) {
      const w = 360 - i * 54;
      const y = H * 0.56 + i * 8;
      ctx.beginPath();
      ctx.roundRect(W / 2 - w / 2, y, w, 34, 6);
      ctx.fillStyle = i % 2 ? 'rgba(8,6,18,0.5)' : 'rgba(255,255,255,0.16)';
      ctx.fill();
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.25)';
    ctx.lineWidth = 2;
    for (let y = 90; y < 640; y += 60) {
      ctx.beginPath();
      ctx.moveTo(70, y);
      ctx.lineTo(W - 70, y);
      ctx.stroke();
    }
  } else {
    // ECHO — overlapping translucent discs and diagonal ribbons.
    ctx.translate(W / 2, H * 0.44);
    ctx.rotate(-0.38);
    for (let i = -3; i <= 3; i++) {
      ctx.fillStyle = i % 2 ? `${design.accent}44` : `${design.pale}30`;
      ctx.fillRect(-440, i * 78, 880, 42);
    }
    ctx.rotate(0.38);
    const discs = [
      [-110, -90, 145, `${design.accent}99`],
      [95, -20, 170, `${design.pale}66`],
      [-20, 130, 130, 'rgba(255,255,255,0.2)'],
    ];
    for (const [x, y, r, color] of discs) {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
    }
  }
  ctx.restore();

  addSpeckle(ctx, W, H, rng, 360, 0.09);
  applyVignette(ctx, W, H, 0.4);

  ctx.strokeStyle = 'rgba(255,255,255,0.28)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(28, 28, W - 56, H - 56);

  ctx.fillStyle = 'rgba(255,255,255,0.62)';
  ctx.font = '600 15px "Avenir Next", "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('ROOM SIMULATOR · PRINT', 48, 62);
  ctx.textAlign = 'right';
  ctx.fillText(`0${(index % 4) + 1} / 04`, W - 48, 62);

  ctx.textAlign = 'left';
  ctx.fillStyle = 'rgba(255,255,255,0.95)';
  ctx.font = '700 58px "Avenir Next", "Segoe UI", system-ui, sans-serif';
  ctx.fillText(design.title, 46, H - 92);
  ctx.fillStyle = 'rgba(255,255,255,0.62)';
  ctx.font = '500 17px "Avenir Next", "Segoe UI", system-ui, sans-serif';
  ctx.fillText('Placeholder poster · replace in main menu', 49, H - 56);

  return { texture: toTexture(canvas), avgColor: averageColorOfCanvas(canvas) };
}

/** Ruled notebook page with faint handwritten notes for the foreground notebook. */
export function createNotebookPageTexture() {
  const W = 512;
  const H = 720;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  const rng = mulberry32(5150);
  ctx.fillStyle = '#f3eee4';
  ctx.fillRect(0, 0, W, H);
  const shade = ctx.createLinearGradient(0, 0, W, 0);
  shade.addColorStop(0, 'rgba(60,40,30,0.16)');
  shade.addColorStop(0.12, 'rgba(60,40,30,0)');
  shade.addColorStop(1, 'rgba(60,40,30,0.05)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = 'rgba(90,120,160,0.35)';
  ctx.lineWidth = 1.5;
  for (let y = 70; y < H - 40; y += 30) {
    ctx.beginPath();
    ctx.moveTo(36, y);
    ctx.lineTo(W - 28, y);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(210,90,110,0.4)';
  ctx.beginPath();
  ctx.moveTo(52, 0);
  ctx.lineTo(52, H);
  ctx.stroke();
  // Faint ink squiggles that read as handwriting without spelling anything.
  ctx.strokeStyle = 'rgba(40,44,70,0.62)';
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  for (let row = 0; row < 12; row++) {
    const y = 86 + row * 52;
    const indent = rng() > 0.7 ? 30 : 0;
    let x = 68 + indent;
    const end = W - 60 - rng() * 120;
    while (x < end) {
      const wordLen = 18 + rng() * 52;
      ctx.beginPath();
      ctx.moveTo(x, y);
      for (let k = 0; k < wordLen; k += 5) {
        ctx.lineTo(x + k, y + Math.sin(k * 0.55 + rng() * 2) * 5);
      }
      ctx.stroke();
      x += wordLen + 10 + rng() * 8;
    }
  }
  return toTexture(canvas, 4);
}

/** Soft, white radial sprite used for vapour and haze particles. */
export function createSoftParticleTexture(size = 128) {
  const canvas = createCanvas(size, size);
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,0.95)');
  g.addColorStop(0.22, 'rgba(255,255,255,0.62)');
  g.addColorStop(0.55, 'rgba(255,255,255,0.2)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/** Procedural dark walnut plank floor. */
export function createWoodFloorTexture(anisotropy = 1) {
  const W = 1024;
  const H = 1024;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  const rng = mulberry32(2026);
  const planks = 8;
  const plankW = W / planks;

  ctx.fillStyle = '#1d1717';
  ctx.fillRect(0, 0, W, H);

  for (let p = 0; p < planks; p++) {
    const tone = 30 + Math.floor(rng() * 16);
    const x0 = p * plankW;
    const grad = ctx.createLinearGradient(x0, 0, x0 + plankW, 0);
    grad.addColorStop(0, `rgb(${tone + 8},${tone - 3},${tone - 6})`);
    grad.addColorStop(0.5, `rgb(${tone + 15},${tone + 3},${tone - 2})`);
    grad.addColorStop(1, `rgb(${tone + 2},${tone - 6},${tone - 8})`);
    ctx.fillStyle = grad;
    ctx.fillRect(x0, 0, plankW, H);

    // Grain streaks.
    for (let i = 0; i < 46; i++) {
      const gx = x0 + rng() * plankW;
      const alpha = 0.05 + rng() * 0.1;
      ctx.strokeStyle = rng() > 0.45 ? `rgba(115,82,62,${alpha})` : `rgba(6,4,6,${alpha * 1.3})`;
      ctx.lineWidth = 1 + rng() * 2.2;
      ctx.beginPath();
      const offset = rng() * 14 - 7;
      ctx.moveTo(gx, 0);
      for (let y = 0; y <= H; y += 64) {
        ctx.lineTo(gx + Math.sin(y * 0.011 + i * 1.7) * 6 + offset * 0.25, y);
      }
      ctx.stroke();
    }

    // Board end seams at staggered heights (tileable if seam stays inside).
    const seamY = 140 + ((p * 257) % 700);
    ctx.fillStyle = 'rgba(5,4,7,0.55)';
    ctx.fillRect(x0, seamY, plankW, 3);
    ctx.fillStyle = 'rgba(130,96,70,0.12)';
    ctx.fillRect(x0, seamY + 3, plankW, 2);

    // Plank gap.
    ctx.fillStyle = 'rgba(4,4,8,0.72)';
    ctx.fillRect(x0, 0, 4, H);
    ctx.fillStyle = 'rgba(120,90,70,0.12)';
    ctx.fillRect(x0 + 4, 0, 2, H);
  }

  addSpeckle(ctx, W, H, rng, 1400, 0.05);
  const texture = toTexture(canvas, anisotropy);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  return texture;
}

/** Procedural geometric rug. */
export function createRugTexture(anisotropy = 1) {
  const W = 1024;
  const H = 720;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  const rng = mulberry32(77);

  ctx.fillStyle = '#171522';
  ctx.fillRect(0, 0, W, H);

  const border = 44;
  ctx.strokeStyle = '#3b2c3a';
  ctx.lineWidth = 22;
  ctx.strokeRect(border, border, W - border * 2, H - border * 2);
  ctx.strokeStyle = '#567a80';
  ctx.lineWidth = 5;
  ctx.strokeRect(border + 24, border + 24, W - (border + 24) * 2, H - (border + 24) * 2);
  ctx.strokeStyle = '#7a5338';
  ctx.lineWidth = 4;
  ctx.strokeRect(border + 38, border + 38, W - (border + 38) * 2, H - (border + 38) * 2);

  // Repeating diamonds in the central field.
  const cols = 8;
  const rows = 5;
  const fieldX = 120;
  const fieldY = 120;
  const fieldW = W - 240;
  const fieldH = H - 240;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const cx = fieldX + ((c + 0.5) / cols) * fieldW;
      const cy = fieldY + ((r + 0.5) / rows) * fieldH;
      const size = 34;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = (r + c) % 2 ? 'rgba(85,122,128,0.24)' : 'rgba(120,78,58,0.24)';
      ctx.fillRect(-size / 2, -size / 2, size, size);
      ctx.strokeStyle = 'rgba(214,192,164,0.25)';
      ctx.lineWidth = 2;
      ctx.strokeRect(-size / 2, -size / 2, size, size);
      ctx.fillStyle = 'rgba(224,200,170,0.3)';
      ctx.fillRect(-3, -3, 6, 6);
      ctx.restore();
    }
  }

  // Central medallion.
  ctx.save();
  ctx.translate(W / 2, H / 2);
  for (let i = 0; i < 4; i++) {
    ctx.rotate(Math.PI / 4);
    const s = 118 - i * 28;
    ctx.strokeStyle = i % 2 ? 'rgba(224,196,160,0.36)' : 'rgba(104,158,168,0.5)';
    ctx.lineWidth = 5 - i;
    ctx.strokeRect(-s / 2, -s / 2, s, s);
  }
  ctx.restore();

  ctx.fillStyle = 'rgba(255,255,255,0.09)';
  for (let i = 0; i < W; i += 28) {
    ctx.fillRect(i, 16, 12, 7);
    ctx.fillRect(i + 6, H - 23, 12, 7);
  }
  addSpeckle(ctx, W, H, rng, 2200, 0.1);

  return toTexture(canvas, anisotropy);
}

/** Night-window view: gradient sky, moon and a quiet skyline. */
export function createWindowTexture() {
  const W = 512;
  const H = 384;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  const rng = mulberry32(909);
  const sky = ctx.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, '#060b1f');
  sky.addColorStop(0.55, '#142a55');
  sky.addColorStop(1, '#3d4f80');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);

  const halo = ctx.createRadialGradient(370, 104, 6, 370, 104, 130);
  halo.addColorStop(0, 'rgba(210,228,255,0.65)');
  halo.addColorStop(0.25, 'rgba(140,178,255,0.25)');
  halo.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, W, H);
  ctx.beginPath();
  ctx.arc(370, 104, 34, 0, Math.PI * 2);
  ctx.fillStyle = '#eef3ff';
  ctx.fill();

  for (let i = 0; i < 70; i++) {
    ctx.beginPath();
    ctx.arc(rng() * W, rng() * H * 0.62, 0.6 + rng() * 1.3, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(255,255,255,${0.35 + rng() * 0.55})`;
    ctx.fill();
  }

  // Distant skyline with a few warm windows.
  let x = 0;
  while (x < W) {
    const bw = 26 + rng() * 42;
    const bh = 50 + rng() * 120;
    ctx.fillStyle = `rgb(${10 + Math.floor(rng() * 12)},${15 + Math.floor(rng() * 14)},${32 + Math.floor(rng() * 20)})`;
    ctx.fillRect(x, H - bh, bw, bh);
    for (let wy = H - bh + 12; wy < H - 12; wy += 16) {
      for (let wx = x + 6; wx < x + bw - 6; wx += 12) {
        if (rng() > 0.72) {
          ctx.fillStyle = `rgba(255,${190 + Math.floor(rng() * 40)},120,${0.35 + rng() * 0.4})`;
          ctx.fillRect(wx, wy, 5, 7);
        }
      }
    }
    x += bw + 3;
  }
  applyVignette(ctx, W, H, 0.35);
  return toTexture(canvas);
}

function neonTextPass(ctx, text, cx, y, spacing, font, lineWidth, blur) {
  ctx.font = font;
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.shadowColor = 'rgba(255,255,255,0.95)';
  ctx.shadowBlur = blur;
  ctx.strokeStyle = 'rgba(255,255,255,0.92)';
  ctx.fillStyle = 'rgba(255,255,255,0.96)';
  ctx.lineWidth = lineWidth;
  const chars = [...text];
  const widths = chars.map((ch) => ctx.measureText(ch).width);
  const total = widths.reduce((a, b) => a + b, 0) + spacing * (chars.length - 1);
  let x = cx - total / 2;
  const prevAlign = ctx.textAlign;
  ctx.textAlign = 'left';
  chars.forEach((ch, i) => {
    ctx.strokeText(ch, x, y);
    ctx.fillText(ch, x, y);
    x += widths[i] + spacing;
  });
  ctx.textAlign = prevAlign;
  ctx.shadowBlur = 0;
}

/** White-on-transparent neon artwork; tinted at runtime with the neon colour. */
export function createNeonTexture() {
  const W = 1024;
  const H = 384;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');

  // Rounded tube frame.
  ctx.shadowColor = 'rgba(255,255,255,0.9)';
  ctx.shadowBlur = 26;
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.lineWidth = 9;
  ctx.beginPath();
  ctx.roundRect(34, 34, W - 68, H - 68, 46);
  ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = 'rgba(255,255,255,0.98)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.roundRect(34, 34, W - 68, H - 68, 46);
  ctx.stroke();

  ctx.save();
  ctx.shadowColor = 'rgba(255,255,255,0.95)';
  ctx.shadowBlur = 36;
  neonTextPass(ctx, 'ROOM', W / 2, 158, 26, '800 152px "Avenir Next", "Segoe UI", system-ui, sans-serif', 5, 38);
  neonTextPass(ctx, 'SIMULATOR', W / 2, 282, 20, '700 50px "Avenir Next", "Segoe UI", system-ui, sans-serif', 3, 24);
  ctx.restore();

  // Decorative tube dots.
  ctx.fillStyle = 'rgba(255,255,255,0.95)';
  ctx.shadowColor = 'rgba(255,255,255,0.9)';
  ctx.shadowBlur = 18;
  for (const x of [128, W - 128]) {
    ctx.beginPath();
    ctx.arc(x, 282, 7, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.shadowBlur = 0;

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/** Light-on-dark radio dial face, tinted warm amber by its material. */
export function createRadioDialTexture() {
  const W = 512;
  const H = 192;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#2a2118');
  bg.addColorStop(1, '#120e0c');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  ctx.fillStyle = 'rgba(255,244,225,0.92)';
  ctx.strokeStyle = 'rgba(255,244,225,0.9)';
  for (let i = 0; i <= 44; i++) {
    const x = 34 + (i / 44) * (W - 68);
    const major = i % 4 === 0;
    ctx.lineWidth = major ? 3 : 1.5;
    ctx.beginPath();
    ctx.moveTo(x, 70);
    ctx.lineTo(x, major ? 102 : 88);
    ctx.stroke();
  }
  ctx.font = '600 26px "Avenir Next", "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ['88', '94', '100', '106', '108'].forEach((label, i) => {
    ctx.fillText(label, 52 + (i / 4) * (W - 104), 140);
  });
  ctx.font = '600 17px "Avenir Next", "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('FM', 30, 44);
  ctx.textAlign = 'right';
  ctx.fillText('STEREO', W - 30, 44);
  ctx.strokeStyle = 'rgba(255,244,225,0.35)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(30, 54);
  ctx.lineTo(W - 30, 54);
  ctx.stroke();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/** Dark speaker grille with concentric rings. */
export function createSpeakerGrilleTexture() {
  const S = 256;
  const canvas = createCanvas(S, S);
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(S * 0.42, S * 0.4, 4, S / 2, S / 2, S / 2);
  g.addColorStop(0, '#33313a');
  g.addColorStop(0.55, '#17161c');
  g.addColorStop(1, '#07070a');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  for (let r = 16; r < S / 2; r += 13) {
    ctx.beginPath();
    ctx.arc(S / 2, S / 2, r, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(190,180,170,0.16)';
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(S / 2, S / 2, r + 2.5, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(0,0,0,0.5)';
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

function ensureBaseUV(geometry) {
  if (!geometry.userData.baseUV) geometry.userData.baseUV = geometry.attributes.uv.array.slice();
}

/** Crops the UVs of a 1x1 plane so the source image covers it without stretching. */
export function applyCoverUV(geometry, srcAspect, dstAspect) {
  ensureBaseUV(geometry);
  const base = geometry.userData.baseUV;
  const uv = geometry.attributes.uv;
  let uMin = 0;
  let uMax = 1;
  let vMin = 0;
  let vMax = 1;
  if (srcAspect > dstAspect) {
    const f = clamp(dstAspect / srcAspect, 0.01, 1);
    uMin = (1 - f) / 2;
    uMax = 1 - uMin;
  } else if (srcAspect < dstAspect) {
    const f = clamp(srcAspect / dstAspect, 0.01, 1);
    vMin = (1 - f) / 2;
    vMax = 1 - vMin;
  }
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uMin + base[i * 2] * (uMax - uMin), vMin + base[i * 2 + 1] * (vMax - vMin));
  }
  uv.needsUpdate = true;
}

/** Restores the full 0..1 UV range on a plane geometry. */
export function resetFullUV(geometry) {
  ensureBaseUV(geometry);
  const base = geometry.userData.baseUV;
  const uv = geometry.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, base[i * 2], base[i * 2 + 1]);
  uv.needsUpdate = true;
}
