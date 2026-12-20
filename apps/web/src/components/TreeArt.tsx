import { useId, useState } from 'react';

/**
 * The original tree illustration (`/assets/tree.svg`, 4:5).
 * If the asset is unavailable, a restrained inline pine silhouette is used as a fallback
 * so the stage still reads as a tree; the original artwork is never replaced when present.
 */
export function TreeArt({ className = '', alt = '一棵挂满暖灯与祝福的圣诞树' }: { className?: string; alt?: string }) {
  const [failed, setFailed] = useState(false);
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');

  if (failed) {
    return (
      <svg
        className={`tree-art tree-art--fallback ${className}`.trim()}
        viewBox="0 0 800 1000"
        role="img"
        aria-label={alt}
      >
        <defs>
          <radialGradient id={`tf-glow-${uid}`} cx="50%" cy="12%" r="62%">
            <stop offset="0" stopColor="#f6d89b" stopOpacity="0.5" />
            <stop offset="0.55" stopColor="#ecc27a" stopOpacity="0.12" />
            <stop offset="1" stopColor="#ecc27a" stopOpacity="0" />
          </radialGradient>
          <linearGradient id={`tf-pine-${uid}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#3a7a60" />
            <stop offset="0.55" stopColor="#20503f" />
            <stop offset="1" stopColor="#102e25" />
          </linearGradient>
          <linearGradient id={`tf-pine-dark-${uid}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#2a5f4b" />
            <stop offset="1" stopColor="#0b211b" />
          </linearGradient>
          <linearGradient id={`tf-star-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#fff6df" />
            <stop offset="1" stopColor="#dfae5c" />
          </linearGradient>
        </defs>
        <ellipse cx="400" cy="150" rx="330" ry="280" fill={`url(#tf-glow-${uid})`} />
        <rect x="373" y="850" width="54" height="112" rx="16" fill="#3a2a1c" />
        <rect x="345" y="940" width="110" height="28" rx="12" fill="#4b3320" />
        <path
          d="M400 190 C430 240 452 280 470 318 L438 318 C470 380 498 430 524 470 L484 470 C524 548 562 614 596 668 L548 668 C596 758 642 830 678 878 L500 878 L484 906 L316 906 L300 878 L122 878 C158 830 204 758 252 668 L204 668 C238 614 276 548 316 470 L276 470 C302 430 330 380 362 318 L330 318 C348 280 370 240 400 190 Z"
          fill={`url(#tf-pine-${uid})`}
        />
        <path
          d="M400 300 C418 332 432 356 444 380 L422 380 C446 424 466 460 484 488 L456 488 C486 546 514 596 538 636 L504 636 C540 704 574 760 600 796 L500 796 L484 822 L316 822 L300 796 L200 796 C226 760 260 704 296 636 L262 636 C286 596 314 546 344 488 L316 488 C334 460 354 424 378 380 L356 380 C368 356 382 332 400 300 Z"
          fill={`url(#tf-pine-dark-${uid})`}
          opacity="0.55"
        />
        <g fill="#f6d89b" opacity="0.9">
          <circle cx="330" cy="500" r="9" />
          <circle cx="470" cy="540" r="8" />
          <circle cx="280" cy="650" r="9" />
          <circle cx="520" cy="660" r="10" />
          <circle cx="360" cy="760" r="9" />
          <circle cx="450" cy="790" r="8" />
        </g>
        <path
          d="M400 42l20 44 48 6-35 34 9 47-42-22-42 22 9-47-35-34 48-6z"
          fill={`url(#tf-star-${uid})`}
        />
      </svg>
    );
  }

  return (
    <img
      src="/assets/tree.svg"
      alt={alt}
      width={800}
      height={1000}
      className={`tree-art ${className}`.trim()}
      decoding="async"
      draggable={false}
      onError={() => setFailed(true)}
    />
  );
}
