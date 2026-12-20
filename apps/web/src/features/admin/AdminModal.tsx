import { useEffect, useId, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { AdminSpinner } from './admin-ui';

const FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  '[href]',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

export interface AdminModalProps {
  title: string;
  eyebrow?: string;
  tone?: 'default' | 'danger';
  icon?: ReactNode;
  /** Concise summary referenced by aria-describedby. */
  description?: ReactNode;
  confirmLabel: string;
  confirmBusyLabel?: string;
  cancelLabel?: string;
  busy?: boolean;
  confirmDisabled?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  children?: ReactNode;
  size?: 'sm' | 'md';
  kind?: string;
}

/**
 * Accessible modal used for every destructive confirmation and the reset-password form.
 * Mount it only while open: focus capture/trap, ESC, scroll lock and focus return all
 * follow the component lifecycle.
 */
export function AdminModal({
  title,
  eyebrow,
  tone = 'default',
  icon,
  description,
  confirmLabel,
  confirmBusyLabel = '正在处理…',
  cancelLabel = '取消',
  busy = false,
  confirmDisabled = false,
  onConfirm,
  onCancel,
  children,
  size = 'md',
  kind,
}: AdminModalProps) {
  const titleId = useId();
  const descId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const cancelRef = useRef(onCancel);
  cancelRef.current = onCancel;

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    const previousPaddingRight = document.body.style.paddingRight;
    const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;

    document.body.style.overflow = 'hidden';
    if (scrollbarWidth > 0) document.body.style.paddingRight = `${scrollbarWidth}px`;

    const focusTimer = window.setTimeout(() => {
      const dialog = dialogRef.current;
      if (!dialog) return;
      const preferred = dialog.querySelector<HTMLElement>('[data-autofocus]');
      const first = dialog.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
      (preferred ?? first ?? dialog).focus({ preventScroll: true });
    }, 0);

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        if (!busyRef.current) cancelRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      const focusables = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (!first || !last) {
        event.preventDefault();
        dialog.focus({ preventScroll: true });
        return;
      }
      const active = document.activeElement;
      if (event.shiftKey) {
        if (active === first || active === dialog || !dialog.contains(active)) {
          event.preventDefault();
          last.focus({ preventScroll: true });
        }
      } else if (active === last || active === dialog || !dialog.contains(active)) {
        event.preventDefault();
        first.focus({ preventScroll: true });
      }
    };

    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener('keydown', handleKeyDown, true);
      document.body.style.overflow = previousOverflow;
      document.body.style.paddingRight = previousPaddingRight;
      if (previousFocus && document.contains(previousFocus)) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, []);

  const sidebarTone = tone === 'danger' ? 'admin-btn--danger' : 'admin-btn--primary';

  return (
    <div
      className="admin-modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onCancel();
      }}
    >
      <div
        ref={dialogRef}
        className={`admin-modal admin-modal--${tone} admin-modal--${size}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined}
        tabIndex={-1}
        data-testid="admin-modal"
        data-modal-tone={tone}
        {...(kind ? { 'data-modal-kind': kind } : {})}
      >
        <div className="admin-modal-head">
          <div className="admin-modal-heading">
            {icon ? (
              <span className={`admin-modal-icon admin-modal-icon--${tone}`} aria-hidden="true">
                {icon}
              </span>
            ) : null}
            <div className="admin-modal-heading-text">
              {eyebrow ? <p className="admin-modal-eyebrow">{eyebrow}</p> : null}
              <h2 id={titleId} className="admin-modal-title">
                {title}
              </h2>
            </div>
          </div>
          <button
            type="button"
            className="admin-icon-btn admin-modal-close"
            onClick={() => {
              if (!busy) onCancel();
            }}
            disabled={busy}
            aria-label="关闭弹窗"
            data-testid="admin-modal-close"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <form
          className="admin-modal-form"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (!busy && !confirmDisabled) onConfirm();
          }}
        >
          {description ? (
            <div id={descId} className="admin-modal-description">
              {description}
            </div>
          ) : null}
          {children ? <div className="admin-modal-body">{children}</div> : null}
          <div className="admin-modal-actions">
            <button
              type="button"
              className="admin-btn admin-btn--outline"
              onClick={onCancel}
              disabled={busy}
              data-testid="admin-modal-cancel"
              data-autofocus={tone === 'danger' ? '' : undefined}
            >
              {cancelLabel}
            </button>
            <button
              type="submit"
              className={`admin-btn ${sidebarTone}`}
              disabled={busy || confirmDisabled}
              data-testid="admin-modal-confirm"
              aria-busy={busy || undefined}
            >
              {busy ? <AdminSpinner size={15} /> : null}
              {busy ? confirmBusyLabel : confirmLabel}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
