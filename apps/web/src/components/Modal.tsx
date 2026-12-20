import {
  useEffect,
  useRef,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'textarea:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

/** Stack of open modals. Only the topmost one reacts to Escape / Tab / focus guards. */
const modalStack: symbol[] = [];

let lockCount = 0;
let savedBody: { overflow: string; paddingRight: string } | null = null;

function lockDocument(): void {
  if (lockCount === 0) {
    const body = document.body;
    savedBody = { overflow: body.style.overflow, paddingRight: body.style.paddingRight };
    const scrollbar = window.innerWidth - document.documentElement.clientWidth;
    body.style.overflow = 'hidden';
    if (scrollbar > 0) body.style.paddingRight = `${scrollbar}px`;
    document.getElementById('root')?.setAttribute('inert', '');
  }
  lockCount += 1;
}

function unlockDocument(): void {
  lockCount = Math.max(0, lockCount - 1);
  if (lockCount === 0 && savedBody) {
    const body = document.body;
    body.style.overflow = savedBody.overflow;
    body.style.paddingRight = savedBody.paddingRight;
    savedBody = null;
    document.getElementById('root')?.removeAttribute('inert');
  }
}

function getFocusable(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((el) => {
    if (el.hasAttribute('disabled')) return false;
    if (el.getAttribute('aria-hidden') === 'true') return false;
    return el.getClientRects().length > 0;
  });
}

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  /** id of the element that labels the dialog */
  labelledBy?: string;
  /** used when there is no visible heading */
  ariaLabel?: string;
  size?: 'sm' | 'md' | 'lg';
  variant?: 'paper' | 'dark';
  testId?: string;
  closeTestId?: string;
  closeLabel?: string;
  hideClose?: boolean;
  /** While true (e.g. a request is in flight), Escape / backdrop / close are ignored. */
  closeDisabled?: boolean;
  initialFocusRef?: RefObject<HTMLElement | null>;
  /** Focus target when the element that opened the modal has been removed (e.g. a deleted ornament). */
  returnFocusRef?: RefObject<HTMLElement | null>;
  role?: 'dialog' | 'alertdialog';
  className?: string;
  backdropDismiss?: boolean;
}

/**
 * Accessible modal: portal to <body>, focus trap, Escape to close, focus restoration,
 * background scroll lock + inert root, and nested-modal aware stacking.
 */
export function Modal({
  open,
  onClose,
  children,
  labelledBy,
  ariaLabel,
  size = 'md',
  variant = 'paper',
  testId,
  closeTestId = 'modal-close',
  closeLabel = '关闭',
  hideClose = false,
  closeDisabled = false,
  initialFocusRef,
  returnFocusRef,
  role = 'dialog',
  className = '',
  backdropDismiss = true,
}: ModalProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  const closeDisabledRef = useRef(closeDisabled);
  const initialFocusRefRef = useRef(initialFocusRef);
  const returnFocusRefRef = useRef(returnFocusRef);
  onCloseRef.current = onClose;
  closeDisabledRef.current = closeDisabled;
  initialFocusRefRef.current = initialFocusRef;
  returnFocusRefRef.current = returnFocusRef;

  useEffect(() => {
    if (!open) return;
    const id = Symbol('modal');
    const dialog = dialogRef.current;
    if (!dialog) return;
    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    modalStack.push(id);
    lockDocument();

    // Initial focus: explicit target → first focusable → the dialog itself.
    const preferred = initialFocusRefRef.current?.current;
    if (preferred && dialog.contains(preferred) && !preferred.hasAttribute('disabled')) {
      preferred.focus({ preventScroll: true });
    } else {
      const items = getFocusable(dialog);
      if (items.length > 0) items[0]?.focus({ preventScroll: true });
      else dialog.focus({ preventScroll: true });
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (modalStack[modalStack.length - 1] !== id) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        if (!closeDisabledRef.current) onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = getFocusable(dialog);
      if (items.length === 0) {
        event.preventDefault();
        dialog.focus({ preventScroll: true });
        return;
      }
      const first = items[0]!;
      const last = items[items.length - 1]!;
      const active = document.activeElement;
      const inside = active instanceof Node && dialog.contains(active);
      if (event.shiftKey) {
        if (!inside || active === first || active === dialog) {
          event.preventDefault();
          last.focus({ preventScroll: true });
        }
      } else if (!inside || active === last) {
        event.preventDefault();
        first.focus({ preventScroll: true });
      }
    };

    const onFocusIn = (event: FocusEvent) => {
      if (modalStack[modalStack.length - 1] !== id) return;
      if (event.target instanceof Node && dialog.contains(event.target)) return;
      const items = getFocusable(dialog);
      (items[0] ?? dialog).focus({ preventScroll: true });
    };

    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('focusin', onFocusIn, true);

    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('focusin', onFocusIn, true);
      const index = modalStack.indexOf(id);
      if (index >= 0) modalStack.splice(index, 1);
      unlockDocument();
      const fallback = returnFocusRefRef.current?.current ?? null;
      const target = previouslyFocused && previouslyFocused.isConnected ? previouslyFocused : fallback;
      window.requestAnimationFrame(() => {
        if (target && target.isConnected) target.focus({ preventScroll: true });
      });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="modal-layer"
      onMouseDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (!backdropDismiss || closeDisabledRef.current) return;
        onCloseRef.current();
      }}
    >
      <div
        ref={dialogRef}
        className={`modal modal--${variant} modal--${size} modal--${role} ${variant === 'paper' ? 'paper paper-scope' : ''} ${className}`.trim()}
        role={role}
        aria-modal="true"
        aria-labelledby={labelledBy}
        aria-label={ariaLabel}
        tabIndex={-1}
        data-testid={testId}
      >
        {!hideClose ? (
          <button
            type="button"
            className="modal__close"
            aria-label={closeLabel}
            onClick={() => {
              if (!closeDisabledRef.current) onCloseRef.current();
            }}
            disabled={closeDisabled}
            data-testid={closeTestId}
          >
            <X size={18} aria-hidden="true" />
          </button>
        ) : null}
        <div className="modal__scroll">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
