import { useState } from 'react';

interface AdminMarkProps {
  size?: number;
  className?: string;
}

/**
 * Brand mark. Uses the shared `/assets/mark.svg` when present and falls back to a small
 * hand-drawn SVG (star + pine) so the console still feels branded before assets land.
 */
export function AdminMark({ size = 40, className }: AdminMarkProps) {
  const [failed, setFailed] = useState(false);
  const classes = className ? `admin-mark ${className}` : 'admin-mark';

  if (!failed) {
    return (
      <img
        src="/assets/mark.svg"
        alt=""
        aria-hidden="true"
        width={size}
        height={size}
        className={classes}
        onError={() => setFailed(true)}
      />
    );
  }

  return (
    <svg
      viewBox="0 0 64 64"
      width={size}
      height={size}
      className={`${classes} admin-mark--fallback`}
      aria-hidden="true"
      focusable="false"
    >
      <circle cx="32" cy="32" r="31" fill="#0e2a22" stroke="#ecc27a" strokeOpacity="0.62" strokeWidth="1.2" />
      <circle cx="32" cy="32" r="27" fill="none" stroke="#ecc27a" strokeOpacity="0.18" strokeWidth="1" />
      <path
        d="M32 8.6l3 7.4 8 .6-6.1 5.2 1.9 7.8L32 25.4l-6.8 4.2 1.9-7.8-6.1-5.2 8-.6z"
        fill="#f6d89b"
      />
      <path d="M32 26.2l8.8 11.6h-4.8l6.4 8.7H21.6l6.4-8.7h-4.8z" fill="#2f6a54" />
      <path d="M32 26.2l8.8 11.6h-4.8l6.4 8.7H32z" fill="#1b4a39" opacity="0.8" />
      <rect x="29.4" y="46.2" width="5.2" height="7" rx="1.3" fill="#9c6f2f" />
      <circle cx="25.4" cy="35.4" r="1.35" fill="#e07a6d" />
      <circle cx="38.4" cy="37.6" r="1.35" fill="#f6d89b" />
      <circle cx="32" cy="41.4" r="1.2" fill="#e07a6d" />
    </svg>
  );
}
