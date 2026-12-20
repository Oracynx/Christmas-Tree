/** Small foil star used as a divider or crest. Purely decorative. */
export function StarGlyph({ size = 12, className = '' }: { size?: number; className?: string }) {
  return (
    <svg
      className={`star-glyph ${className}`.trim()}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M12 1.8l2.5 6.4 6.9.5-5.3 4.4 1.7 6.7L12 16.1 6.2 19.8l1.7-6.7L2.6 8.7l6.9-.5z"
        fill="currentColor"
      />
    </svg>
  );
}

/** A hairline rule with a small star in the middle. */
export function OrnamentRule({ className = '', tone = 'gold' }: { className?: string; tone?: 'gold' | 'pine' }) {
  return (
    <div className={`orn-rule orn-rule--${tone} ${className}`.trim()} aria-hidden="true">
      <span className="orn-rule__line" />
      <StarGlyph size={11} />
      <span className="orn-rule__line" />
    </div>
  );
}
