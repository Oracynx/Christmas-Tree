import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useId } from 'react';

/** Brand mark. Uses the original artwork; an inline star-and-tree mark is shown only if the asset is missing. */
export function BrandMark({ size = 32, className = '' }: { size?: number; className?: string }) {
  const [failed, setFailed] = useState(false);
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');

  if (failed) {
    return (
      <svg
        className={`brand-mark brand-mark--fallback ${className}`.trim()}
        width={size}
        height={size}
        viewBox="0 0 64 64"
        aria-hidden="true"
        focusable="false"
      >
        <defs>
          <linearGradient id={`bm-gold-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#fbe8bf" />
            <stop offset="1" stopColor="#dfae5c" />
          </linearGradient>
          <linearGradient id={`bm-pine-${uid}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#467f67" />
            <stop offset="1" stopColor="#173d31" />
          </linearGradient>
        </defs>
        <path
          d="M32 5.5l3.6 7.7 8.4 1.2-6.1 6 1.4 8.4L32 24.8l-7.3 4 1.4-8.4-6.1-6 8.4-1.2z"
          fill={`url(#bm-gold-${uid})`}
        />
        <path
          d="M32 26c3.2 0 5 2.3 4.4 5.1 3.6.8 5.2 3.6 4 6.5 3.2 1 4.6 3.8 3.4 6.7 3.6 2 4.2 6.3 1.6 9.3H18.6c-2.6-3-2-7.3 1.6-9.3-1.2-2.9.2-5.7 3.4-6.7-1.2-2.9.4-5.7 4-6.5C27 28.3 28.8 26 32 26z"
          fill={`url(#bm-pine-${uid})`}
        />
        <rect x="29.4" y="53" width="5.2" height="5.5" rx="1.6" fill="#8a5c2c" />
      </svg>
    );
  }

  return (
    <img
      src="/assets/mark.svg"
      alt=""
      width={size}
      height={size}
      className={`brand-mark ${className}`.trim()}
      aria-hidden="true"
      decoding="async"
      onError={() => setFailed(true)}
    />
  );
}

export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <Link to="/" className="brand" aria-label="Christmas Tree · 圣诞树 · 回到首页">
      <BrandMark size={compact ? 28 : 32} />
      <span className="brand__text">
        <span className="brand__en">Christmas Tree</span>
        <span className="brand__cn">圣诞树</span>
      </span>
    </Link>
  );
}
