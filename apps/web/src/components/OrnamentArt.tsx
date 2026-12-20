import { useState } from 'react';
import { ornamentAssetPath, type OrnamentColor, type OrnamentShape } from '@gift-tree/core';

const FALLBACK_PALETTE: Record<OrnamentColor, { base: string; light: string; dark: string }> = {
  gold: { base: '#E7B45A', light: '#FBE5B0', dark: '#A9782E' },
  crimson: { base: '#C84A3E', light: '#F08E7C', dark: '#7E2A25' },
  ivory: { base: '#F3E8D2', light: '#FFF9EE', dark: '#C9B58E' },
  blush: { base: '#DFA092', light: '#F6D3C8', dark: '#A5665B' },
  sky: { base: '#82B4C8', light: '#C7E3EC', dark: '#4B7D92' },
  emerald: { base: '#2F7D5B', light: '#79B99A', dark: '#174A35' },
};

interface OrnamentArtProps {
  shape: OrnamentShape;
  color: OrnamentColor;
  size?: number;
  className?: string;
  /** Decorative images are hidden from assistive tech; the surrounding button carries the label. */
  decorative?: boolean;
  eager?: boolean;
}

/**
 * One of the 36 original ornament SVGs (`/assets/ornaments/{shape}-{color}.svg`).
 * Falls back to a small glazed bauble in the same palette only if the asset is missing.
 */
export function OrnamentArt({
  shape,
  color,
  size = 40,
  className = '',
  decorative = true,
  eager = false,
}: OrnamentArtProps) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    const palette = FALLBACK_PALETTE[color];
    return (
      <span
        className={`ornament-art ornament-art--fallback ${className}`.trim()}
        style={{
          width: size,
          height: size,
          background: `radial-gradient(circle at 34% 26%, ${palette.light} 0%, transparent 42%), linear-gradient(145deg, ${palette.base}, ${palette.dark})`,
        }}
        aria-hidden="true"
      />
    );
  }

  return (
    <img
      src={ornamentAssetPath(shape, color)}
      alt=""
      width={size}
      height={size}
      className={`ornament-art ${className}`.trim()}
      draggable={false}
      decoding="async"
      loading={eager ? 'eager' : 'lazy'}
      aria-hidden={decorative ? 'true' : undefined}
      onError={() => setFailed(true)}
    />
  );
}
