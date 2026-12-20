import {
  ORNAMENT_COLORS,
  ORNAMENT_SHAPES,
  type OrnamentColor,
  type OrnamentShape,
} from './constants.js';
import type { OrnamentBase } from './types.js';

export interface SlotPosition {
  x: number;
  y: number;
}

/**
 * Hand-tuned row envelope of the tree. The tree artwork is designed so that
 * every one of these points sits comfortably on foliage.
 */
const ROWS: ReadonlyArray<{ y: number; xs: readonly number[] }> = [
  { y: 28, xs: [44, 56] },
  { y: 35, xs: [38, 50, 62] },
  { y: 42, xs: [32, 43, 57, 68] },
  { y: 49, xs: [28, 38, 50, 62, 72] },
  { y: 56, xs: [25, 35, 45, 55, 65, 75] },
  { y: 63, xs: [25, 35, 45, 55, 65, 75] },
  { y: 70, xs: [22, 31, 40, 50, 60, 69, 78] },
  { y: 77, xs: [20, 30, 40, 50, 60, 70, 80] },
  { y: 84, xs: [18, 27, 36, 45, 55, 64, 73, 82] },
];

const ALL_SLOTS: readonly SlotPosition[] = ROWS.flatMap((row) => row.xs.map((x) => ({ x, y: row.y })));

/**
 * Assigns slot numbers in a "farthest point" order so that even a tree with only
 * a handful of wishes looks balanced rather than top-heavy. Coordinates are
 * percentages of the tree stage (4:5 aspect ratio).
 */
function buildSlots(): SlotPosition[] {
  const remaining = ALL_SLOTS.map((_, index) => index);
  const ordered: SlotPosition[] = [];
  if (remaining.length === 0) return ordered;

  const distanceSq = (a: SlotPosition, b: SlotPosition): number => {
    const dx = (a.x - b.x) * 0.8;
    const dy = a.y - b.y;
    return dx * dx + dy * dy;
  };
  const target: SlotPosition = { x: 50, y: 56 };
  let firstIndex = 0;
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < remaining.length; i += 1) {
    const pos = ALL_SLOTS[remaining[i]!]!;
    const d = distanceSq(pos, target);
    if (d < best) {
      best = d;
      firstIndex = i;
    }
  }
  const first = remaining.splice(firstIndex, 1)[0]!;
  ordered.push(ALL_SLOTS[first]!);

  while (remaining.length > 0) {
    let nextRemainingIndex = 0;
    let nextBest = -1;
    for (let i = 0; i < remaining.length; i += 1) {
      const candidate = ALL_SLOTS[remaining[i]!]!;
      let minDistance = Number.POSITIVE_INFINITY;
      for (const chosen of ordered) {
        const d = distanceSq(candidate, chosen);
        if (d < minDistance) minDistance = d;
      }
      if (minDistance > nextBest) {
        nextBest = minDistance;
        nextRemainingIndex = i;
      }
    }
    const picked = remaining.splice(nextRemainingIndex, 1)[0]!;
    ordered.push(ALL_SLOTS[picked]!);
  }

  return ordered;
}

/**
 * The 48 hand-tuned base positions. Trees are no longer capped at 48 wishes:
 * extra wishes are clustered around these base positions on additional layers
 * (smaller ornaments), so the first 48 keep the original balanced look.
 */
export const ORNAMENT_SLOTS: readonly SlotPosition[] = buildSlots();

const BASE_SLOT_COUNT = ORNAMENT_SLOTS.length;

/** Deterministic 32-bit FNV-1a hash. Used only for decoration, never for security. */
export function hashSeed(seed: string): number {
  let hash = 0x811c9dc5;
  for (const char of seed) {
    hash ^= char.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Extra wishes (slot >= 48) have no fixed tree capacity: each one is placed on
 * a deterministic "layer" around a base position, with the layer number
 * reducing its size. Slots never move as the tree grows, so ornaments already
 * on the tree stay where the owner last saw them.
 */
function overflowSlotPosition(slot: number): SlotPosition {
  const layer = Math.floor(slot / BASE_SLOT_COUNT);
  const base = ORNAMENT_SLOTS[slot % BASE_SLOT_COUNT]!;
  const jitter = hashSeed(`layer:${slot}`);
  const angle = ((jitter % 360) / 180) * Math.PI;
  // Keep extra ornaments visibly clear of the base ornament they cluster around
  // (roughly 2.7–5% of the stage away) so their smaller hit area stays usable.
  const radius = Math.min(6.6, 4.0 + layer * 0.6);
  const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));
  return {
    x: Number(clamp(base.x + Math.cos(angle) * radius * 0.82, 16, 84).toFixed(2)),
    y: Number(clamp(base.y + Math.sin(angle) * radius, 24, 87).toFixed(2)),
  };
}

export function slotPosition(slot: number): SlotPosition {
  if (!Number.isInteger(slot) || slot < 0) {
    throw new RangeError(`Invalid ornament slot: ${slot}`);
  }
  if (slot < BASE_SLOT_COUNT) return ORNAMENT_SLOTS[slot]!;
  return overflowSlotPosition(slot);
}

/** Per-layer scale for the decoration on a slot (extra layers are smaller). */
export function ornamentScaleForSlot(slot: number, position: SlotPosition): number {
  if (slot < BASE_SLOT_COUNT) {
    return Number((0.86 + ((position.y - 28) / 56) * 0.16).toFixed(2));
  }
  const layer = Math.floor(slot / BASE_SLOT_COUNT);
  return Number(Math.max(0.4, 0.6 - (layer - 1) * 0.06).toFixed(2));
}

/**
 * Maps a message id + slot to a stable ornament. Same message always yields the
 * same shape, colour, tilt and position; visitors and the owner see identical art.
 * There is intentionally no upper bound on `slot`; extra wishes simply densify
 * the tree on smaller layers.
 */
export function ornamentForSlot(slot: number, seed: string, id: string): OrnamentBase {
  const position = slotPosition(slot);
  const hash = hashSeed(seed);
  const shape = ORNAMENT_SHAPES[(slot + hash) % ORNAMENT_SHAPES.length] as OrnamentShape;
  const color = ORNAMENT_COLORS[(slot * 5 + ((hash >>> 8) % ORNAMENT_COLORS.length)) % ORNAMENT_COLORS.length] as OrnamentColor;
  const rotation = -10 + ((hash >>> 12) % 21) + ((slot % 3) - 1);
  const scale = ornamentScaleForSlot(slot, position);
  return {
    id,
    shape,
    color,
    x: position.x,
    y: position.y,
    rotation,
    scale,
  };
}
