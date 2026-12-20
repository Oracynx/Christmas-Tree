import {
  ornamentAssetPath,
  type OpenedMessageView,
  type OrnamentBase,
  type OrnamentColor,
} from '@gift-tree/core';
import { formatDateTime, formatDateTimeShort } from '../../lib/format';

/**
 * Client-side "book of wishes" PDF.
 *
 * Every A4 page is composed on a <canvas> (so Chinese text is rendered with the
 * already-loaded CT Serif / system serif stack — no embedded font files and no
 * server round-trip), converted to a full-page JPEG and assembled with jsPDF,
 * which is loaded lazily on the first export so it never touches the initial
 * bundle. Page 1 is the cover; each opened wish gets exactly one page.
 */

const PAGE = { width: 1240, height: 1754 } as const;
const A4_PT = { width: 595.28, height: 841.89 } as const;

const FONT_DISPLAY = '"CT Serif", "Noto Serif SC", "Songti SC", "STSong", "SimSun", Georgia, serif';
const FONT_BODY = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", sans-serif';

const INK = '#18342a';
const INK_DEEP = '#173d31';
const INK_SOFT = '#445a4e';
const INK_MUTED = '#6b7c70';
const GOLD = '#9c6f2f';
const GOLD_DEEP = '#c49242';
const GOLD_LIGHT = '#f6d89b';
const CREAM = '#fbf7ec';

const ORNAMENT_PALETTE: Record<OrnamentColor, { base: string; light: string; dark: string }> = {
  gold: { base: '#E7B45A', light: '#FBE5B0', dark: '#A9782E' },
  crimson: { base: '#C84A3E', light: '#F08E7C', dark: '#7E2A25' },
  ivory: { base: '#F3E8D2', light: '#FFF9EE', dark: '#C9B58E' },
  blush: { base: '#DFA092', light: '#F6D3C8', dark: '#A5665B' },
  sky: { base: '#82B4C8', light: '#C7E3EC', dark: '#4B7D92' },
  emerald: { base: '#2F7D5B', light: '#79B99A', dark: '#174A35' },
};

export interface WishesPdfOptions {
  title: string;
  ownerUsername: string;
  unlockAt: string;
  shareCode: string;
  messages: OpenedMessageView[];
  /** Current tree ornaments, drawn on the cover. Falls back to the wishes' own ornaments. */
  ornaments?: OrnamentBase[];
  onProgress?: (done: number, total: number) => void;
}

export interface WishesPdfResult {
  blob: Blob;
  pageCount: number;
  fileName: string;
}

export function wishesPdfFileName(shareCode: string): string {
  return `christmas-tree-${shareCode}-wishes.pdf`;
}

/* ------------------------------------------------------------------ */
/* Small utilities                                                     */
/* ------------------------------------------------------------------ */

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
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

function tick(): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, 0));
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
    const loaded = Promise.all([
      fonts.ready,
      fonts.load('600 56px "CT Serif"').catch(() => []),
      fonts.load('500 40px "CT Serif"').catch(() => []),
      fonts.load('400 24px "CT Serif"').catch(() => []),
    ]).catch(() => undefined);
    await Promise.race([loaded, new Promise((resolve) => window.setTimeout(resolve, 2600))]);
  } catch {
    // Fall back to the serif stack; Chinese still renders via the system font.
  }
}

/* ------------------------------------------------------------------ */
/* Canvas primitives                                                   */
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

/** Four-point foil sparkle. */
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

function drawFivePointStar(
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

/** Draws a single line, truncating with an ellipsis if wider than maxWidth. */
function drawFittedLine(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  baseline: number,
  maxWidth: number,
  font: string,
  color: string,
  align: 'left' | 'center' | 'right' = 'center',
  alpha = 1,
): number {
  ctx.save();
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.globalAlpha = alpha;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  let value = text;
  const measure = () => ctx.measureText(value).width;
  if (measure() > maxWidth) {
    let chars = Array.from(value);
    while (chars.length > 1 && ctx.measureText(`${chars.join('')}…`).width > maxWidth) chars.pop();
    value = `${chars.join('')}…`;
  }
  const width = measure();
  const startX = align === 'center' ? x - width / 2 : align === 'right' ? x - width : x;
  ctx.fillText(value, startX, baseline);
  ctx.restore();
  return width;
}

/** Wraps text character-by-character, preserving explicit line breaks. */
function wrapParagraphs(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const lines: string[] = [];
  const paragraphs = text.replace(/\r\n?/g, '\n').split('\n');
  for (const paragraph of paragraphs) {
    if (!paragraph.trim()) {
      lines.push('');
      continue;
    }
    let line = '';
    for (const char of Array.from(paragraph)) {
      const candidate = line + char;
      if (line && ctx.measureText(candidate).width > maxWidth) {
        lines.push(line);
        line = char;
      } else {
        line = candidate;
      }
    }
    if (line) lines.push(line);
  }
  return lines.length > 0 ? lines : [''];
}

/** Wraps a title into at most `maxLines` lines, truncating with an ellipsis. */
function wrapTitle(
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
/* Cover page                                                          */
/* ------------------------------------------------------------------ */

const COVER_ARCH = { x: 345, y: 426, w: 550, h: 700 };
const COVER_TREE = { x: 380, y: 444, w: 480, h: 600 };

function paintNightBackground(ctx: CanvasRenderingContext2D, seed: number): void {
  const W = PAGE.width;
  const H = PAGE.height;
  const sky = ctx.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, '#0b241d');
  sky.addColorStop(0.44, '#081a15');
  sky.addColorStop(1, '#051310');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);

  const warm = ctx.createRadialGradient(620, 520, 30, 620, 520, 720);
  warm.addColorStop(0, 'rgba(236, 194, 122, 0.26)');
  warm.addColorStop(0.42, 'rgba(236, 194, 122, 0.09)');
  warm.addColorStop(1, 'rgba(236, 194, 122, 0)');
  ctx.fillStyle = warm;
  ctx.fillRect(0, 0, W, H);

  const cool = ctx.createRadialGradient(90, 1450, 20, 90, 1450, 620);
  cool.addColorStop(0, 'rgba(47, 106, 84, 0.32)');
  cool.addColorStop(1, 'rgba(47, 106, 84, 0)');
  ctx.fillStyle = cool;
  ctx.fillRect(0, 0, W, H);

  const cool2 = ctx.createRadialGradient(1160, 260, 10, 1160, 260, 480);
  cool2.addColorStop(0, 'rgba(47, 106, 84, 0.22)');
  cool2.addColorStop(1, 'rgba(47, 106, 84, 0)');
  ctx.fillStyle = cool2;
  ctx.fillRect(0, 0, W, H);

  const vignette = ctx.createRadialGradient(620, 780, 320, 620, 780, 1080);
  vignette.addColorStop(0, 'rgba(0, 0, 0, 0)');
  vignette.addColorStop(0.72, 'rgba(2, 8, 6, 0.2)');
  vignette.addColorStop(1, 'rgba(2, 8, 6, 0.64)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, W, H);

  const random = mulberry32(seed ^ 0x5eedc0de);
  for (let i = 0; i < 110; i += 1) {
    const x = random() * W;
    const y = random() * H;
    const radius = 0.7 + random() * 2.2;
    const alpha = 0.1 + random() * 0.42;
    ctx.beginPath();
    ctx.fillStyle = `rgba(255, 246, 223, ${alpha.toFixed(3)})`;
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
  }

  const sparkles: Array<[number, number, number, number]> = [
    [112, 150, 9, 0.76],
    [1112, 122, 7, 0.66],
    [88, 760, 6, 0.5],
    [1148, 660, 9, 0.7],
    [142, 1180, 7, 0.52],
    [1120, 1170, 6, 0.48],
    [250, 74, 5, 0.6],
    [1004, 300, 5, 0.55],
    [66, 400, 5, 0.42],
    [1174, 470, 5, 0.42],
  ];
  for (const [x, y, radius, alpha] of sparkles) {
    drawSparkle(ctx, x, y, radius, GOLD_LIGHT, alpha);
  }

  // gold double frame
  ctx.save();
  ctx.strokeStyle = 'rgba(236, 194, 122, 0.42)';
  ctx.lineWidth = 2.5;
  roundRectPath(ctx, 40, 40, W - 80, H - 80, 42);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(236, 194, 122, 0.16)';
  ctx.lineWidth = 1.5;
  roundRectPath(ctx, 54, 54, W - 108, H - 108, 32);
  ctx.stroke();
  ctx.restore();
}

function drawFallbackTree(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  const cx = x + w / 2;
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

  const starGradient = ctx.createLinearGradient(cx, y + h * 0.03, cx, y + h * 0.15);
  starGradient.addColorStop(0, '#fff6df');
  starGradient.addColorStop(1, '#dfae5c');
  drawFivePointStar(ctx, cx, y + h * 0.08, w * 0.078, starGradient);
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

function drawOrnamentLayer(
  ctx: CanvasRenderingContext2D,
  ornaments: OrnamentBase[],
  map: Map<string, HTMLImageElement | null>,
  tree: { x: number; y: number; w: number; h: number },
  baseSize: number,
): void {
  for (const ornament of ornaments) {
    const image = map.get(ornamentAssetPath(ornament.shape, ornament.color)) ?? null;
    const xPercent = clamp(Number.isFinite(ornament.x) ? ornament.x : 50, 0, 100);
    const yPercent = clamp(Number.isFinite(ornament.y) ? ornament.y : 50, 0, 100);
    const scale = clamp(Number.isFinite(ornament.scale) ? ornament.scale : 1, 0.3, 1.4);
    const rotation = ((Number.isFinite(ornament.rotation) ? ornament.rotation : 0) * Math.PI) / 180;
    const cx = tree.x + (xPercent / 100) * tree.w;
    const cy = tree.y + (yPercent / 100) * tree.h;
    const size = baseSize * scale;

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
}

function drawCover(
  ctx: CanvasRenderingContext2D,
  options: WishesPdfOptions,
  treeImage: HTMLImageElement | null,
  ornamentImages: Map<string, HTMLImageElement | null>,
  messageCount: number,
): void {
  const W = PAGE.width;
  const H = PAGE.height;
  const title = (options.title || '我的圣诞树').trim();
  const owner = (options.ownerUsername || '树主人').trim();
  const unlockText = formatDateTime(options.unlockAt);
  const seed = hashString(options.shareCode);

  paintNightBackground(ctx, seed);

  // Eyebrow
  const eyebrowFont = `600 22px ${FONT_DISPLAY}`;
  const eyebrowWidth = drawSpacedText(ctx, 'A BOOK OF WISHES', 620, 104, 9, eyebrowFont, '#ecc27a', 'center');
  drawSparkle(ctx, 620 - eyebrowWidth / 2 - 28, 97, 8, GOLD_LIGHT, 0.9);
  drawSparkle(ctx, 620 + eyebrowWidth / 2 + 28, 97, 8, GOLD_LIGHT, 0.9);

  // Tree name as the cover title
  const titleChars = Array.from(title);
  const titleSize = titleChars.length <= 10 ? 78 : titleChars.length <= 16 ? 66 : titleChars.length <= 22 ? 56 : 48;
  ctx.save();
  ctx.font = `600 ${titleSize}px ${FONT_DISPLAY}`;
  const titleLines = wrapTitle(ctx, title, 960, 2);
  ctx.fillStyle = CREAM;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.42)';
  ctx.shadowBlur = 26;
  ctx.shadowOffsetY = 6;
  const firstBaseline = titleLines.length > 1 ? 156 : 190;
  titleLines.forEach((line, index) => {
    ctx.fillText(line, 620, firstBaseline + index * titleSize * 1.15);
  });
  ctx.restore();

  // Owner & reveal time
  const ownerFont = `500 30px ${FONT_DISPLAY}`;
  const ownerText = `树主人 · ${owner}`;
  const ownerWidth = drawFittedLine(ctx, ownerText, 620, 322, 860, ownerFont, GOLD_LIGHT, 'center');
  drawSparkle(ctx, 620 - ownerWidth / 2 - 26, 312, 8, GOLD_LIGHT, 0.85);
  drawSparkle(ctx, 620 + ownerWidth / 2 + 26, 312, 8, GOLD_LIGHT, 0.85);
  drawFittedLine(
    ctx,
    `揭晓时间 · ${unlockText}`,
    620,
    374,
    900,
    `400 24px ${FONT_BODY}`,
    'rgba(179, 192, 174, 0.96)',
    'center',
  );

  // Arch + tree + all current ornaments
  ctx.save();
  archPath(ctx, COVER_ARCH.x, COVER_ARCH.y, COVER_ARCH.w, COVER_ARCH.h, 34);
  ctx.fillStyle = 'rgba(10, 31, 26, 0.52)';
  ctx.fill();
  ctx.save();
  archPath(ctx, COVER_ARCH.x, COVER_ARCH.y, COVER_ARCH.w, COVER_ARCH.h, 34);
  ctx.clip();
  const archGlow = ctx.createRadialGradient(620, 560, 20, 620, 560, 460);
  archGlow.addColorStop(0, 'rgba(236, 194, 122, 0.22)');
  archGlow.addColorStop(0.52, 'rgba(236, 194, 122, 0.06)');
  archGlow.addColorStop(1, 'rgba(236, 194, 122, 0)');
  ctx.fillStyle = archGlow;
  ctx.fillRect(COVER_ARCH.x, COVER_ARCH.y, COVER_ARCH.w, COVER_ARCH.h);
  ctx.restore();
  archPath(ctx, COVER_ARCH.x, COVER_ARCH.y, COVER_ARCH.w, COVER_ARCH.h, 34);
  ctx.strokeStyle = 'rgba(236, 194, 122, 0.48)';
  ctx.lineWidth = 2.5;
  ctx.stroke();
  archPath(ctx, COVER_ARCH.x + 9, COVER_ARCH.y + 9, COVER_ARCH.w - 18, COVER_ARCH.h - 18, 26);
  ctx.strokeStyle = 'rgba(236, 194, 122, 0.16)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();

  const treeGlow = ctx.createRadialGradient(620, 720, 40, 620, 720, 420);
  treeGlow.addColorStop(0, 'rgba(236, 194, 122, 0.24)');
  treeGlow.addColorStop(0.6, 'rgba(236, 194, 122, 0.05)');
  treeGlow.addColorStop(1, 'rgba(236, 194, 122, 0)');
  ctx.fillStyle = treeGlow;
  ctx.fillRect(COVER_ARCH.x, COVER_ARCH.y, COVER_ARCH.w, COVER_ARCH.h);

  if (treeImage) {
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
    ctx.shadowBlur = 38;
    ctx.shadowOffsetY = 22;
    ctx.drawImage(treeImage, COVER_TREE.x, COVER_TREE.y, COVER_TREE.w, COVER_TREE.h);
    ctx.restore();
  } else {
    drawFallbackTree(ctx, COVER_TREE.x, COVER_TREE.y, COVER_TREE.w, COVER_TREE.h);
  }

  const coverOrnaments = options.ornaments ?? options.messages.map((message) => message.ornament);
  drawOrnamentLayer(ctx, coverOrnaments, ornamentImages, COVER_TREE, 66);

  // Divider + wish count + quote
  ctx.save();
  ctx.strokeStyle = 'rgba(236, 194, 122, 0.3)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(250, 1168);
  ctx.lineTo(560, 1168);
  ctx.moveTo(680, 1168);
  ctx.lineTo(990, 1168);
  ctx.stroke();
  ctx.restore();
  drawSparkle(ctx, 620, 1168, 9, '#ecc27a', 0.9);

  const countText = `共 ${messageCount} 颗祝福`;
  const countFont = `600 36px ${FONT_DISPLAY}`;
  ctx.save();
  ctx.font = countFont;
  const countWidth = ctx.measureText(countText).width;
  ctx.restore();
  drawFittedLine(ctx, countText, 620, 1238, 820, countFont, GOLD_LIGHT, 'center');
  drawSparkle(ctx, 620 - countWidth / 2 - 30, 1226, 9, GOLD_LIGHT, 0.85);
  drawSparkle(ctx, 620 + countWidth / 2 + 30, 1226, 9, GOLD_LIGHT, 0.85);

  drawFittedLine(
    ctx,
    '「把每一句真心话，好好收进这本册子里。」',
    620,
    1300,
    940,
    `500 26px ${FONT_DISPLAY}`,
    'rgba(251, 247, 236, 0.86)',
    'center',
  );

  // Brand
  const brandText = 'Christmas Tree · 把祝福留在时间里';
  const brandFont = `600 29px ${FONT_DISPLAY}`;
  const brandWidth = drawFittedLine(ctx, brandText, 620, 1544, 900, brandFont, GOLD_LIGHT, 'center');
  drawSparkle(ctx, 620 - brandWidth / 2 - 28, 1534, 9, '#ecc27a', 0.9);
  drawSparkle(ctx, 620 + brandWidth / 2 + 28, 1534, 9, '#ecc27a', 0.9);
  drawSpacedText(ctx, 'A TREE OF WISHES', 620, 1592, 8, `600 15px ${FONT_DISPLAY}`, 'rgba(236, 194, 122, 0.72)', 'center');
  drawSpacedText(ctx, '封面', 620, 1660, 8, `500 17px ${FONT_DISPLAY}`, 'rgba(246, 216, 155, 0.55)', 'center');
}

/* ------------------------------------------------------------------ */
/* Wish page                                                           */
/* ------------------------------------------------------------------ */

function paintPaperPage(ctx: CanvasRenderingContext2D, seed: number): void {
  const W = PAGE.width;
  const H = PAGE.height;
  const paper = ctx.createLinearGradient(0, 0, 0, H);
  paper.addColorStop(0, '#fdfaf2');
  paper.addColorStop(0.5, '#faf4e6');
  paper.addColorStop(1, '#f3ebd8');
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, W, H);

  const highlight = ctx.createRadialGradient(250, 170, 20, 250, 170, 820);
  highlight.addColorStop(0, 'rgba(255, 255, 255, 0.58)');
  highlight.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = highlight;
  ctx.fillRect(0, 0, W, H);

  // warm corner wash
  const warm = ctx.createRadialGradient(1120, 1560, 20, 1120, 1560, 620);
  warm.addColorStop(0, 'rgba(236, 194, 122, 0.14)');
  warm.addColorStop(1, 'rgba(236, 194, 122, 0)');
  ctx.fillStyle = warm;
  ctx.fillRect(0, 0, W, H);

  // very light paper grain
  const random = mulberry32(seed ^ 0x0a9e1);
  for (let i = 0; i < 280; i += 1) {
    const alpha = 0.02 + random() * 0.035;
    ctx.beginPath();
    ctx.fillStyle = `rgba(156, 111, 47, ${alpha.toFixed(3)})`;
    ctx.arc(random() * W, random() * H, 0.8 + random() * 1.5, 0, Math.PI * 2);
    ctx.fill();
  }

  // gold double frame
  ctx.save();
  ctx.strokeStyle = 'rgba(156, 111, 47, 0.44)';
  ctx.lineWidth = 2.5;
  roundRectPath(ctx, 44, 44, W - 88, H - 88, 28);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(156, 111, 47, 0.18)';
  ctx.lineWidth = 1.5;
  roundRectPath(ctx, 58, 58, W - 116, H - 116, 20);
  ctx.stroke();
  ctx.restore();
  drawSparkle(ctx, 86, 86, 7, 'rgba(156, 111, 47, 0.55)', 0.8);
  drawSparkle(ctx, W - 86, 86, 7, 'rgba(156, 111, 47, 0.55)', 0.8);
  drawSparkle(ctx, 86, H - 86, 7, 'rgba(156, 111, 47, 0.55)', 0.8);
  drawSparkle(ctx, W - 86, H - 86, 7, 'rgba(156, 111, 47, 0.55)', 0.8);
}

function drawPaperRule(ctx: CanvasRenderingContext2D, y: number, centerX = 620, width = 160): void {
  ctx.save();
  ctx.strokeStyle = 'rgba(156, 111, 47, 0.32)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(centerX - width - 22, y);
  ctx.lineTo(centerX - 22, y);
  ctx.moveTo(centerX + 22, y);
  ctx.lineTo(centerX + width + 22, y);
  ctx.stroke();
  ctx.restore();
  drawSparkle(ctx, centerX, y, 8, GOLD_DEEP, 0.9);
}

function drawWishPage(
  ctx: CanvasRenderingContext2D,
  options: WishesPdfOptions,
  message: OpenedMessageView,
  index: number,
  total: number,
): void {
  const W = PAGE.width;
  const H = PAGE.height;
  const seed = hashString(`${options.shareCode}:${message.id}`);
  paintPaperPage(ctx, seed);

  // Top: eyebrow + "第 N 颗祝福"
  drawSpacedText(ctx, 'A BOOK OF WISHES', 620, 112, 8, `600 18px ${FONT_DISPLAY}`, GOLD, 'center', 0.92);

  const heading = `第 ${index + 1} 颗祝福`;
  ctx.save();
  ctx.font = `600 54px ${FONT_DISPLAY}`;
  ctx.fillStyle = INK;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(heading, 620, 194);
  const headingWidth = ctx.measureText(heading).width;
  ctx.restore();
  drawSparkle(ctx, 620 - headingWidth / 2 - 34, 180, 10, GOLD_DEEP, 0.9);
  drawSparkle(ctx, 620 + headingWidth / 2 + 34, 180, 10, GOLD_DEEP, 0.9);

  // Tree name, owner, reveal time — repeated on every page so a single page
  // still identifies the tree it belongs to.
  drawFittedLine(ctx, `「${(options.title || '我的圣诞树').trim()}」`, 620, 252, 920, `600 30px ${FONT_DISPLAY}`, INK_DEEP, 'center');
  drawFittedLine(
    ctx,
    `树主人 · ${(options.ownerUsername || '树主人').trim()}`,
    620,
    298,
    900,
    `500 22px ${FONT_DISPLAY}`,
    INK_SOFT,
    'center',
  );
  drawFittedLine(
    ctx,
    `揭晓时间 · ${formatDateTime(options.unlockAt)}`,
    620,
    334,
    900,
    `400 20px ${FONT_BODY}`,
    INK_MUTED,
    'center',
  );

  drawPaperRule(ctx, 380);

  // Body: preserve line breaks, wrap by character, centre short letters vertically.
  const contentMaxWidth = 940;
  const contentTop = 428;
  const contentBottom = 1356;
  let fontSize = 40;
  let lineHeight = 68;
  ctx.font = `500 ${fontSize}px ${FONT_DISPLAY}`;
  let lines = wrapParagraphs(ctx, message.content, contentMaxWidth);
  const heightOf = (items: string[], lh: number): number =>
    items.reduce((sum, line) => sum + (line === '' ? lh * 0.55 : lh), 0);
  while (heightOf(lines, lineHeight) > contentBottom - contentTop && fontSize > 26) {
    fontSize -= 4;
    lineHeight = Math.round(fontSize * 1.7);
    ctx.font = `500 ${fontSize}px ${FONT_DISPLAY}`;
    lines = wrapParagraphs(ctx, message.content, contentMaxWidth);
  }
  const blockHeight = heightOf(lines, lineHeight);
  let cursor = contentTop + Math.max(0, (contentBottom - contentTop - blockHeight) / 2);
  ctx.save();
  ctx.fillStyle = '#1c3128';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  for (const line of lines) {
    if (line === '') {
      cursor += lineHeight * 0.55;
      continue;
    }
    ctx.fillText(line, 620, cursor + fontSize * 0.84);
    cursor += lineHeight;
  }
  ctx.restore();

  drawPaperRule(ctx, 1396);

  // From / time
  const from = message.anonymous ? '匿名访客' : message.displayName || '匿名访客';
  drawSparkle(ctx, 126, 1462, 9, GOLD_DEEP, 0.9);
  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `400 19px ${FONT_BODY}`;
  ctx.fillStyle = INK_MUTED;
  ctx.fillText('来自', 148, 1468);
  ctx.restore();

  const nameFont =
    Array.from(from).length <= 8
      ? `600 38px ${FONT_DISPLAY}`
      : Array.from(from).length <= 14
        ? `600 32px ${FONT_DISPLAY}`
        : `600 27px ${FONT_DISPLAY}`;
  const nameWidth = drawFittedLine(ctx, from, 148, 1518, 600, nameFont, INK_DEEP, 'left');

  if (message.anonymous) {
    const tagX = 148 + nameWidth + 16;
    const tagY = 1490;
    ctx.save();
    roundRectPath(ctx, tagX, tagY, 74, 34, 17);
    ctx.fillStyle = 'rgba(24, 52, 42, 0.07)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(24, 52, 42, 0.16)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.font = `500 17px ${FONT_BODY}`;
    ctx.fillStyle = INK_SOFT;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('匿名', tagX + 37, tagY + 18);
    ctx.restore();
  }

  drawFittedLine(
    ctx,
    `写于 ${formatDateTimeShort(message.createdAt)}`,
    1116,
    1512,
    360,
    `400 21px ${FONT_BODY}`,
    INK_MUTED,
    'right',
  );

  // Footer: brand + wish ordinal
  drawSparkle(ctx, 126, 1638, 8, GOLD_DEEP, 0.85);
  drawFittedLine(
    ctx,
    'Christmas Tree · 把祝福留在时间里',
    148,
    1646,
    640,
    `600 21px ${FONT_DISPLAY}`,
    GOLD,
    'left',
  );
  drawFittedLine(
    ctx,
    `第 ${index + 1} 颗 / 共 ${total} 颗`,
    1116,
    1646,
    260,
    `500 18px ${FONT_BODY}`,
    INK_MUTED,
    'right',
  );
}

/* ------------------------------------------------------------------ */
/* Public entry                                                        */
/* ------------------------------------------------------------------ */

/**
 * Renders the whole book and returns a PDF Blob. jsPDF itself is imported
 * dynamically, so this module is only fetched when the owner asks to export.
 */
export async function renderWishesPdf(options: WishesPdfOptions): Promise<WishesPdfResult> {
  const { messages } = options;
  const pageCount = messages.length + 1;
  const fileName = wishesPdfFileName(options.shareCode);

  // Lazy-load jsPDF (kept out of the initial bundle) and wait for fonts/images.
  const [{ jsPDF }] = await Promise.all([
    import('jspdf'),
    waitForFonts(),
    (async () => {
      // Warm the page canvas; images are loaded below once we know the cover list.
    })(),
  ]);

  const coverOrnaments = options.ornaments ?? messages.map((message) => message.ornament);
  const uniqueOrnamentUrls = Array.from(
    new Set(coverOrnaments.map((ornament) => ornamentAssetPath(ornament.shape, ornament.color))),
  );

  const [treeImage, ornamentPairs] = await Promise.all([
    loadImage('/assets/tree.svg', 7000),
    Promise.all(
      uniqueOrnamentUrls.map(async (src) => [src, await loadImage(src, 6000)] as const),
    ),
  ]);
  const ornamentImages = new Map<string, HTMLImageElement | null>(ornamentPairs);

  const canvas = document.createElement('canvas');
  canvas.width = PAGE.width;
  canvas.height = PAGE.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('CANVAS_UNAVAILABLE');

  const pageImages: string[] = [];

  // Page 1 — cover
  drawCover(ctx, options, treeImage, ornamentImages, messages.length);
  pageImages.push(canvas.toDataURL('image/jpeg', 0.9));
  options.onProgress?.(1, pageCount);
  await tick();

  // Page 2..N+1 — one wish per page
  for (let i = 0; i < messages.length; i += 1) {
    const message = messages[i]!;
    drawWishPage(ctx, options, message, i, messages.length);
    pageImages.push(canvas.toDataURL('image/jpeg', 0.9));
    options.onProgress?.(i + 2, pageCount);
    await tick();
  }

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'pt',
    format: 'a4',
    compress: true,
  });
  try {
    doc.setProperties({
      title: `${(options.title || '我的圣诞树').trim()} · 祝福册`,
      subject: 'Christmas Tree · 把祝福留在时间里',
      author: options.ownerUsername || 'Christmas Tree',
      creator: 'Christmas Tree',
    });
  } catch {
    // Metadata is optional.
  }

  pageImages.forEach((image, index) => {
    if (index > 0) doc.addPage();
    doc.addImage(image, 'JPEG', 0, 0, A4_PT.width, A4_PT.height);
  });

  const blob = doc.output('blob');
  if (!(blob instanceof Blob) || blob.size === 0) throw new Error('PDF_EMPTY');
  return { blob, pageCount, fileName };
}
