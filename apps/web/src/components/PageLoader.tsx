import { BrandMark } from './Brand';

/** Branded loading state used before the first paint of a page (never an error). */
export function PageLoader({ label = '正在点亮圣诞树…', fullscreen = true }: { label?: string; fullscreen?: boolean }) {
  return (
    <div
      className={`page-loader ${fullscreen ? 'page-loader--full' : ''}`.trim()}
      role="status"
      aria-live="polite"
      data-testid="page-loader"
    >
      <div className="page-loader__mark" aria-hidden="true">
        <span className="page-loader__halo" />
        <span className="page-loader__ring" />
        <BrandMark size={46} />
      </div>
      <p className="page-loader__label">{label}</p>
      <span className="page-loader__dots" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
    </div>
  );
}
