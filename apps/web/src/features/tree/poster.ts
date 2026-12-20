import {
  ornamentAssetPath,
  type OrnamentBase,
  type OrnamentColor,
} from '@gift-tree/core';
import { formatDateTime } from '../../lib/format';

export const POSTER_WIDTH = 1080;
export const POSTER_HEIGHT = 1440;

export interface InvitePosterOptions {
  title: string;
  /** Public tree owner name, shown as `树主人 · <name>` under the title. */
  ownerUsername?: string;
  unlockAt: string;
  shareCode: string;
  /** Share URL including `?wish=1`; also encoded into the QR code. */
  url: string;
  ornaments: OrnamentBase[];
}

export function posterFileName(shareCode: string): string {
  return `christmas-tree-${shareCode}.png`;
}

const FONT_DISPLAY = '"CT Serif", "Noto Serif SC", "Songti SC", "STSong", "SimSun", Georgia, serif';
const FONT_BODY = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", sans-serif';
const FONT_MONO = '"SFMono-Regular", Consolas, "Cascadia Code", "Liberation Mono", monospace';

const ORNAMENT_PALETTE: Record<OrnamentColor, { base: string; light: string; dark: string }> = {
  gold: { base: '#E7B45A', light: '#FBE5B0', dark: '#A9782E' },
  crimson: { base: '#C84A3E', light: '#F08E7C', dark: '#7E2A25' },
  ivory: { base: '#F3E8D2', light: '#FFF9EE', dark: '#C9B58E' },
  blush: { base: '#DFA092', light: '#F6D3C8', dark: '#A5665B' },
  sky: { base: '#82B4C8', light: '#C7E3EC', dark: '#4B7D92' },
  emerald: { base: '#2F7D5B', light: '#79B99A', dark: '#174A35' },
};

/* ------------------------------------------------------------------ */
/* Small utilities                                                     */
/* ------------------------------------------------------------------ */

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function loadImage(src: string, timeoutMs = 7000): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(value);
    };
    const timer = window.setTimeout(() => finish(null), timeoutMs);
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => finish(image);
    image.onerror = () => finish(null);
    image.src = src;
  });
}

async function waitForFonts(): Promise<void> {
  try {
    const fonts = document.fonts;
    if (!fonts) return;
    const load = Promise.all([
      fonts.ready,
      fonts.load('600 64px "CT Serif"').catch(() => []),
      fonts.load('500 26px "CT Serif"').catch(() => []),
    ]).catch(() => undefined);
    await Promise.race([load, new Promise((resolve) => window.setTimeout(resolve, 2600))]);
  } catch {
    // Fonts are a nicety; draw with the serif fallback if the font API is unavailable.
  }
}

function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    if (typeof canvas.toBlob === 'function') {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error('POSTER_EMPTY'));
      }, 'image/png');
      return;
    }
    try {
      const dataUrl = canvas.toDataURL('image/png');
      const bytes = atob(dataUrl.split(',')[1] ?? '');
      const buffer = new Uint8Array(bytes.length);
      for (let i = 0; i < bytes.length; i += 1) buffer[i] = bytes.charCodeAt(i);
      resolve(new Blob([buffer], { type: 'image/png' }));
    } catch {
      reject(new Error('POSTER_EMPTY'));
    }
  });
}

function hashString(input: string): number {
  let hash = 0x811c9dc5;
  for (const char of input) {
    hash ^= char.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ------------------------------------------------------------------ */
/* Paths & shapes                                                      */
/* ------------------------------------------------------------------ */

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
): void {
  const r = Math.min(radius, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.arcTo(x + w, y, x + w, y + r, r);
  ctx.lineTo(x + w, y + h - r);
  ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
  ctx.lineTo(x + r, y + h);
  ctx.arcTo(x, y + h, x, y + h - r, r);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
}

/** Rounded-top arch: half-circle on top, straight sides, soft bottom corners. */
function archPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  bottomRadius: number,
): void {
  const r = w / 2;
  const rb = Math.min(bottomRadius, h - r, w / 2);
  ctx.beginPath();
  ctx.moveTo(x, y + r);
  ctx.arc(x + r, y + r, r, Math.PI, 0, false);
  ctx.lineTo(x + w, y + h - rb);
  ctx.arcTo(x + w, y + h, x + w - rb, y + h, rb);
  ctx.lineTo(x + rb, y + h);
  ctx.arcTo(x, y + h, x, y + h - rb, rb);
  ctx.closePath();
}

/** Soft four-point sparkle. */
function drawSparkle(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  color: string,
  alpha = 1,
): void {
  const k = radius * 0.24;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(cx, cy - radius);
  ctx.quadraticCurveTo(cx + k, cy - k, cx + radius, cy);
  ctx.quadraticCurveTo(cx + k, cy + k, cx, cy + radius);
  ctx.quadraticCurveTo(cx - k, cy + k, cx - radius, cy);
  ctx.quadraticCurveTo(cx - k, cy - k, cx, cy - radius);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/** Classic five-point star, used only by the tree fallback. */
function drawStar(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  fill: string | CanvasGradient,
): void {
  ctx.save();
  ctx.fillStyle = fill;
  ctx.beginPath();
  for (let i = 0; i < 10; i += 1) {
    const angle = -Math.PI / 2 + (i * Math.PI) / 5;
    const r = i % 2 === 0 ? radius : radius * 0.42;
    const px = cx + Math.cos(angle) * r;
    const py = cy + Math.sin(angle) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/* ------------------------------------------------------------------ */
/* Text helpers                                                        */
/* ------------------------------------------------------------------ */

/** Letter-spaced text; returns the drawn width. `x` is the left edge (align=left) or centre (align=center). */
function drawSpacedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  baseline: number,
  spacing: number,
  font: string,
  color: string,
  align: 'left' | 'center' = 'center',
  alpha = 1,
): number {
  ctx.save();
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.globalAlpha = alpha;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  const chars = Array.from(text);
  const widths = chars.map((char) => ctx.measureText(char).width);
  const total = widths.reduce((sum, width) => sum + width, 0) + spacing * Math.max(0, chars.length - 1);
  let cursor = align === 'center' ? x - total / 2 : x;
  chars.forEach((char, index) => {
    ctx.fillText(char, cursor, baseline);
    cursor += (widths[index] ?? 0) + spacing;
  });
  ctx.restore();
  return total;
}

/** Draws one centred line, truncating with an ellipsis when wider than maxWidth. Returns drawn width. */
function drawFittedLine(
  ctx: CanvasRenderingContext2D,
  text: string,
  cx: number,
  baseline: number,
  maxWidth: number,
  font: string,
  color: string,
  alpha = 1,
): number {
  ctx.save();
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.globalAlpha = alpha;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  let value = text;
  if (ctx.measureText(value).width > maxWidth) {
    const chars = Array.from(value);
    while (chars.length > 1 && ctx.measureText(`${chars.join('')}…`).width > maxWidth) chars.pop();
    value = `${chars.join('')}…`;
  }
  const width = ctx.measureText(value).width;
  ctx.fillText(value, cx - width / 2, baseline);
  ctx.restore();
  return width;
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const chars = Array.from(text.trim());
  const lines: string[] = [];
  let index = 0;
  while (index < chars.length && lines.length < maxLines) {
    let line = '';
    while (index < chars.length) {
      const candidate = line + chars[index];
      if (line && ctx.measureText(candidate).width > maxWidth) break;
      line = candidate;
      index += 1;
    }
    lines.push(line);
  }
  if (index < chars.length && lines.length > 0) {
    const last = Array.from(lines[lines.length - 1] ?? '');
    while (last.length > 1 && ctx.measureText(`${last.join('')}…`).width > maxWidth) last.pop();
    lines[lines.length - 1] = `${last.join('')}…`;
  }
  return lines;
}

/* ------------------------------------------------------------------ */
/* Fallback tree & ornaments (only used if an SVG asset fails to load) */
/* ------------------------------------------------------------------ */

function drawFallbackTree(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  const cx = x + w / 2;
  // trunk
  ctx.save();
  ctx.fillStyle = '#3b2a1c';
  roundRectPath(ctx, cx - w * 0.035, y + h * 0.84, w * 0.07, h * 0.13, w * 0.02);
  ctx.fill();
  ctx.restore();

  const layers = [
    { top: 0.13, bottom: 0.43, half: 0.24 },
    { top: 0.34, bottom: 0.64, half: 0.33 },
    { top: 0.54, bottom: 0.8, half: 0.41 },
    { top: 0.7, bottom: 0.93, half: 0.48 },
  ];
  layers.forEach((layer, index) => {
    const topY = y + layer.top * h;
    const bottomY = y + layer.bottom * h;
    const half = layer.half * w;
    const gradient = ctx.createLinearGradient(cx - half, topY, cx + half, bottomY);
    gradient.addColorStop(0, index % 2 === 0 ? '#3a7a60' : '#2f6a54');
    gradient.addColorStop(0.55, '#20503f');
    gradient.addColorStop(1, '#102e25');
    ctx.save();
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.moveTo(cx, topY);
    ctx.quadraticCurveTo(cx + half * 0.55, topY + (bottomY - topY) * 0.55, cx + half, bottomY);
    ctx.quadraticCurveTo(cx + half * 0.6, bottomY + 14, cx + half * 0.36, bottomY - 8);
    ctx.quadraticCurveTo(cx + half * 0.18, bottomY + 14, cx, bottomY - 4);
    ctx.quadraticCurveTo(cx - half * 0.18, bottomY + 14, cx - half * 0.36, bottomY - 8);
    ctx.quadraticCurveTo(cx - half * 0.6, bottomY + 14, cx - half, bottomY);
    ctx.quadraticCurveTo(cx - half * 0.55, topY + (bottomY - topY) * 0.55, cx, topY);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  });

  // warm lights
  ctx.save();
  const lights: Array<[number, number]> = [
    [0.42, 0.32],
    [0.58, 0.38],
    [0.34, 0.52],
    [0.66, 0.56],
    [0.44, 0.68],
    [0.58, 0.74],
    [0.3, 0.78],
    [0.7, 0.82],
  ];
  for (const [px, py] of lights) {
    const glow = ctx.createRadialGradient(cx + (px - 0.5) * w, y + py * h, 0, cx + (px - 0.5) * w, y + py * h, 16);
    glow.addColorStop(0, 'rgba(255,240,200,0.95)');
    glow.addColorStop(0.35, 'rgba(246,216,155,0.65)');
    glow.addColorStop(1, 'rgba(246,216,155,0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(cx + (px - 0.5) * w, y + py * h, 16, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // star
  const starGradient = ctx.createLinearGradient(cx, y + h * 0.03, cx, y + h * 0.15);
  starGradient.addColorStop(0, '#fff6df');
  starGradient.addColorStop(1, '#dfae5c');
  drawStar(ctx, cx, y + h * 0.08, w * 0.078, starGradient);
}

function drawBauble(
  ctx: CanvasRenderingContext2D,
  radius: number,
  color: OrnamentColor,
): void {
  const palette = ORNAMENT_PALETTE[color] ?? ORNAMENT_PALETTE.gold;
  const gradient = ctx.createRadialGradient(-radius * 0.32, -radius * 0.36, radius * 0.08, 0, 0, radius * 1.15);
  gradient.addColorStop(0, palette.light);
  gradient.addColorStop(0.55, palette.base);
  gradient.addColorStop(1, palette.dark);
  ctx.save();
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,246,223,0.6)';
  ctx.lineWidth = Math.max(1.5, radius * 0.09);
  ctx.stroke();
  ctx.restore();
}

/* ------------------------------------------------------------------ */
/* Poster                                                              */
/* ------------------------------------------------------------------ */

const QR_CARD = { x: 716, y: 1078, w: 288, h: 288 };
const QR_IMAGE = { x: 732, y: 1094, size: 256 };

/**
 * Composes a collectible 1080×1440 invitation card on the client:
 * deep-pine night, warm gold glow, the original tree + current ornaments, the tree
 * title, reveal time, brand line and a scannable QR code pointing at `?wish=1`.
 *
 * Every remote-ish asset is optional: if the tree SVG (or an ornament) fails to load,
 * a restrained fallback is drawn instead of failing the whole poster. The QR code is
 * required, because a poster without it defeats its purpose.
 */
export async function renderInvitePoster(options: InvitePosterOptions): Promise<Blob> {
  const { title, ownerUsername, unlockAt, shareCode, url, ornaments } = options;

  // 1. QR code (the one truly required asset).
  const qrModule = (await import('qrcode')) as typeof import('qrcode') & {
    default?: typeof import('qrcode');
  };
  const qrCode = qrModule.default ?? qrModule;
  const qrDataUrl = await qrCode.toDataURL(url, {
    width: 720,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: { dark: '#0b211b', light: '#fbf7ec' },
  });

  // 2. Fonts + images in parallel (all failures degrade gracefully).
  const uniqueOrnamentUrls = Array.from(
    new Set(ornaments.map((ornament) => ornamentAssetPath(ornament.shape, ornament.color))),
  );

  const [qrImage, treeImage, ornamentList] = await Promise.all([
    loadImage(qrDataUrl, 6000),
    loadImage('/assets/tree.svg', 7000),
    (async () => {
      const loaded = await Promise.all(
        uniqueOrnamentUrls.map(async (src) => [src, await loadImage(src, 6000)] as const),
      );
      return new Map(loaded);
    })(),
    waitForFonts(),
  ]);

  if (!qrImage) throw new Error('QR_IMAGE_FAILED');

  // 3. Canvas.
  const canvas = document.createElement('canvas');
  canvas.width = POSTER_WIDTH;
  canvas.height = POSTER_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('CANVAS_UNAVAILABLE');

  const W = POSTER_WIDTH;
  const H = POSTER_HEIGHT;
  const random = mulberry32(hashString(shareCode) ^ 0x5eedc0de);

  // Layout is computed up-front: the owner line sits between the title and the
  // reveal date, and the arch/tree shrink just enough to keep the footer fixed.
  const titleChars = Array.from(title.trim() || '我的圣诞树');
  const titleSize = titleChars.length <= 10 ? 76 : titleChars.length <= 16 ? 66 : titleChars.length <= 22 ? 56 : 48;
  const titleFont = `600 ${titleSize}px ${FONT_DISPLAY}`;
  ctx.save();
  ctx.font = titleFont;
  const titleLines = wrapText(ctx, titleChars.join(''), 840, 2);
  ctx.restore();
  const firstBaseline = titleLines.length > 1 ? 162 : 188;
  const titleLastBaseline = firstBaseline + (titleLines.length - 1) * titleSize * 1.16;
  const ownerBaseline = titleLastBaseline + 46;
  const dateBaseline = ownerBaseline + 42;
  const ARCH_BOTTOM = 1008;
  const archRect = { x: 240, y: dateBaseline + 30, w: 600, h: ARCH_BOTTOM - (dateBaseline + 30) };
  const treeH = archRect.h - 22;
  const treeW = Math.round(treeH * 0.8);
  const treeRect = { x: 540 - treeW / 2, y: archRect.y + 12, w: treeW, h: treeH };

  /* ------------------------- Night sky ------------------------- */
  const sky = ctx.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, '#0b241d');
  sky.addColorStop(0.44, '#081a15');
  sky.addColorStop(1, '#051310');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);

  // warm light spilling from above the tree
  const warm = ctx.createRadialGradient(540, 420, 30, 540, 420, 660);
  warm.addColorStop(0, 'rgba(236, 194, 122, 0.26)');
  warm.addColorStop(0.42, 'rgba(236, 194, 122, 0.09)');
  warm.addColorStop(1, 'rgba(236, 194, 122, 0)');
  ctx.fillStyle = warm;
  ctx.fillRect(0, 0, W, H);

  // cool pine light in the lower corners
  const cool = ctx.createRadialGradient(80, 1240, 20, 80, 1240, 560);
  cool.addColorStop(0, 'rgba(47, 106, 84, 0.32)');
  cool.addColorStop(1, 'rgba(47, 106, 84, 0)');
  ctx.fillStyle = cool;
  ctx.fillRect(0, 0, W, H);

  const cool2 = ctx.createRadialGradient(1040, 260, 10, 1040, 260, 460);
  cool2.addColorStop(0, 'rgba(47, 106, 84, 0.22)');
  cool2.addColorStop(1, 'rgba(47, 106, 84, 0)');
  ctx.fillStyle = cool2;
  ctx.fillRect(0, 0, W, H);

  // subtle vignette
  const vignette = ctx.createRadialGradient(540, 660, 300, 540, 660, 1020);
  vignette.addColorStop(0, 'rgba(0, 0, 0, 0)');
  vignette.addColorStop(0.72, 'rgba(2, 8, 6, 0.2)');
  vignette.addColorStop(1, 'rgba(2, 8, 6, 0.62)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, W, H);

  /* ------------------------- Stars & snow ---------------------- */
  for (let i = 0; i < 96; i += 1) {
    const x = random() * W;
    const y = random() * H;
    const radius = 0.7 + random() * 2.1;
    const alpha = 0.1 + random() * 0.42;
    ctx.beginPath();
    ctx.fillStyle = `rgba(255, 246, 223, ${alpha.toFixed(3)})`;
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
  }

  const sparkles: Array<[number, number, number, number]> = [
    [112, 150, 9, 0.78],
    [972, 118, 7, 0.68],
    [86, 688, 6, 0.5],
    [986, 604, 9, 0.72],
    [134, 982, 7, 0.55],
    [978, 992, 6, 0.5],
    [214, 76, 5, 0.6],
    [872, 250, 5, 0.55],
    [64, 366, 5, 0.42],
    [1020, 436, 5, 0.42],
  ];
  for (const [x, y, radius, alpha] of sparkles) {
    drawSparkle(ctx, x, y, radius, '#f6d89b', alpha);
  }

  /* ------------------------- Gold frame ------------------------ */
  ctx.save();
  ctx.strokeStyle = 'rgba(236, 194, 122, 0.42)';
  ctx.lineWidth = 2.5;
  roundRectPath(ctx, 34, 34, W - 68, H - 68, 42);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(236, 194, 122, 0.16)';
  ctx.lineWidth = 1.5;
  roundRectPath(ctx, 48, 48, W - 96, H - 96, 32);
  ctx.stroke();
  ctx.restore();

  /* ------------------------- Arch ------------------------------ */
  const { x: ax, y: ay, w: aw, h: ah } = archRect;
  ctx.save();
  archPath(ctx, ax, ay, aw, ah, 34);
  ctx.fillStyle = 'rgba(10, 31, 26, 0.52)';
  ctx.fill();
  ctx.save();
  archPath(ctx, ax, ay, aw, ah, 34);
  ctx.clip();
  const archGlowY = ay + ah * 0.24;
  const archGlow = ctx.createRadialGradient(540, archGlowY, 20, 540, archGlowY, aw * 0.72);
  archGlow.addColorStop(0, 'rgba(236, 194, 122, 0.22)');
  archGlow.addColorStop(0.52, 'rgba(236, 194, 122, 0.06)');
  archGlow.addColorStop(1, 'rgba(236, 194, 122, 0)');
  ctx.fillStyle = archGlow;
  ctx.fillRect(ax, ay, aw, ah);
  ctx.restore();
  archPath(ctx, ax, ay, aw, ah, 34);
  ctx.strokeStyle = 'rgba(236, 194, 122, 0.48)';
  ctx.lineWidth = 2.5;
  ctx.stroke();
  archPath(ctx, ax + 9, ay + 9, aw - 18, ah - 18, 26);
  ctx.strokeStyle = 'rgba(236, 194, 122, 0.16)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();

  /* ------------------------- Tree & ornaments ------------------ */
  const { x: tx, y: ty, w: tw, h: th } = treeRect;

  // soft glow behind the tree
  const treeGlow = ctx.createRadialGradient(tx + tw / 2, ty + th * 0.42, 40, tx + tw / 2, ty + th * 0.42, tw * 0.82);
  treeGlow.addColorStop(0, 'rgba(236, 194, 122, 0.24)');
  treeGlow.addColorStop(0.6, 'rgba(236, 194, 122, 0.05)');
  treeGlow.addColorStop(1, 'rgba(236, 194, 122, 0)');
  ctx.fillStyle = treeGlow;
  ctx.fillRect(ax, ay, aw, ah);

  if (treeImage) {
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
    ctx.shadowBlur = 38;
    ctx.shadowOffsetY = 22;
    ctx.drawImage(treeImage, tx, ty, tw, th);
    ctx.restore();
  } else {
    drawFallbackTree(ctx, tx, ty, tw, th);
  }

  // Trees are no longer capped at 48 wishes: draw every ornament the server returns
  // (extra ones carry a smaller `scale`, so they read as smaller decorations naturally).
  for (const ornament of ornaments) {
    const image = ornamentList.get(ornamentAssetPath(ornament.shape, ornament.color)) ?? null;
    const xPercent = clamp(Number.isFinite(ornament.x) ? ornament.x : 50, 0, 100);
    const yPercent = clamp(Number.isFinite(ornament.y) ? ornament.y : 50, 0, 100);
    const scale = clamp(Number.isFinite(ornament.scale) ? ornament.scale : 1, 0.6, 1.4);
    const rotation = ((Number.isFinite(ornament.rotation) ? ornament.rotation : 0) * Math.PI) / 180;
    const cx = tx + (xPercent / 100) * tw;
    const cy = ty + (yPercent / 100) * th;
    const size = 72 * scale;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rotation);
    if (image) {
      ctx.save();
      ctx.shadowColor = 'rgba(0, 0, 0, 0.42)';
      ctx.shadowBlur = 10;
      ctx.shadowOffsetY = 5;
      ctx.drawImage(image, -size / 2, -size / 2, size, size);
      ctx.restore();
    } else {
      drawBauble(ctx, size * 0.34, ornament.color);
    }
    ctx.restore();
  }

  /* ------------------------- Eyebrow --------------------------- */
  const eyebrowFont = `600 22px ${FONT_DISPLAY}`;
  ctx.save();
  ctx.font = eyebrowFont;
  const eyebrowWidth = drawSpacedText(
    ctx,
    'A TREE OF WISHES',
    540,
    86,
    9,
    eyebrowFont,
    '#ecc27a',
    'center',
  );
  ctx.restore();
  drawSparkle(ctx, 540 - eyebrowWidth / 2 - 28, 79, 8, '#f6d89b', 0.9);
  drawSparkle(ctx, 540 + eyebrowWidth / 2 + 28, 79, 8, '#f6d89b', 0.9);

  /* ------------------------- Title ----------------------------- */
  ctx.save();
  ctx.font = titleFont;
  ctx.fillStyle = '#fbf7ec';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.42)';
  ctx.shadowBlur = 26;
  ctx.shadowOffsetY = 6;
  titleLines.forEach((line, index) => {
    ctx.fillText(line, 540, firstBaseline + index * titleSize * 1.16);
  });
  ctx.restore();

  /* ------------------------- Owner ----------------------------- */
  const ownerText = `树主人 · ${(ownerUsername ?? '').trim() || '树主人'}`;
  const ownerWidth = drawFittedLine(
    ctx,
    ownerText,
    540,
    ownerBaseline,
    620,
    `500 24px ${FONT_DISPLAY}`,
    '#f6d89b',
    0.95,
  );
  drawSparkle(ctx, 540 - ownerWidth / 2 - 24, ownerBaseline - 8, 7, '#ecc27a', 0.85);
  drawSparkle(ctx, 540 + ownerWidth / 2 + 24, ownerBaseline - 8, 7, '#ecc27a', 0.85);

  /* ------------------------- Reveal date ----------------------- */
  const dateText = `揭晓时间 · ${formatDateTime(unlockAt)}`;
  const dateFont = `500 26px ${FONT_DISPLAY}`;
  ctx.save();
  ctx.font = dateFont;
  const dateWidth = ctx.measureText(dateText).width;
  ctx.fillStyle = '#f6d89b';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(dateText, 540, dateBaseline);
  ctx.restore();
  drawSparkle(ctx, 540 - dateWidth / 2 - 24, dateBaseline - 9, 7, '#ecc27a', 0.85);
  drawSparkle(ctx, 540 + dateWidth / 2 + 24, dateBaseline - 9, 7, '#ecc27a', 0.85);

  /* ------------------------- Divider --------------------------- */
  ctx.save();
  ctx.strokeStyle = 'rgba(236, 194, 122, 0.3)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(96, 1038);
  ctx.lineTo(502, 1038);
  ctx.moveTo(578, 1038);
  ctx.lineTo(984, 1038);
  ctx.stroke();
  ctx.restore();
  drawSparkle(ctx, 540, 1038, 9, '#ecc27a', 0.9);

  /* ------------------------- Bottom-left copy ------------------ */
  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';

  ctx.fillStyle = '#fbf7ec';
  ctx.font = `600 42px ${FONT_DISPLAY}`;
  ctx.fillText('把祝福，留在时间里', 96, 1132);

  ctx.fillStyle = 'rgba(179, 192, 174, 0.96)';
  ctx.font = `500 22px ${FONT_BODY}`;
  ctx.fillText('打开链接，或扫一扫二维码，来挂一颗祝福', 96, 1182);

  const urlFont = `500 19px ${FONT_MONO}`;
  ctx.font = urlFont;
  ctx.fillStyle = '#f6d89b';
  const urlLines = wrapText(ctx, url, 600, 2);
  urlLines.forEach((line, index) => {
    ctx.fillText(line, 96, 1238 + index * 34);
  });

  // brand line
  drawSparkle(ctx, 106, 1318, 9, '#ecc27a', 0.9);
  ctx.fillStyle = '#f6d89b';
  ctx.font = `600 24px ${FONT_DISPLAY}`;
  ctx.fillText('Christmas Tree · 把祝福留在时间里', 126, 1327);

  // tiny English kicker
  drawSpacedText(
    ctx,
    'A TREE OF WISHES',
    126,
    1364,
    7,
    `600 14px ${FONT_DISPLAY}`,
    'rgba(236, 194, 122, 0.72)',
    'left',
  );
  ctx.restore();

  /* ------------------------- QR card --------------------------- */
  ctx.save();
  ctx.font = `500 21px ${FONT_BODY}`;
  ctx.fillStyle = '#f6d89b';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText('扫码，来挂一颗祝福', 1004, 1064);

  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.38)';
  ctx.shadowBlur = 30;
  ctx.shadowOffsetY = 14;
  roundRectPath(ctx, QR_CARD.x, QR_CARD.y, QR_CARD.w, QR_CARD.h, 24);
  ctx.fillStyle = '#fbf7ec';
  ctx.fill();
  ctx.restore();

  roundRectPath(ctx, QR_CARD.x, QR_CARD.y, QR_CARD.w, QR_CARD.h, 24);
  ctx.strokeStyle = 'rgba(236, 194, 122, 0.72)';
  ctx.lineWidth = 2;
  ctx.stroke();

  roundRectPath(ctx, QR_CARD.x + 8, QR_CARD.y + 8, QR_CARD.w - 16, QR_CARD.h - 16, 18);
  ctx.strokeStyle = 'rgba(156, 111, 47, 0.24)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.drawImage(qrImage, QR_IMAGE.x, QR_IMAGE.y, QR_IMAGE.size, QR_IMAGE.size);
  ctx.restore();

  return canvasToBlob(canvas);
}
