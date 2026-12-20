import { useRef, type ReactNode, type RefObject } from 'react';
import { AlertCircle, AlertTriangle } from 'lucide-react';
import { Modal } from './Modal';

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  busyLabel?: string;
  tone?: 'danger' | 'default';
  busy?: boolean;
  error?: string | null;
  onConfirm: () => void;
  onClose: () => void;
  icon?: ReactNode;
  /**
   * Where focus should go when the element that opened the confirm has been
   * removed (e.g. deleting a wish from the export list removes its row).
   */
  returnFocusRef?: RefObject<HTMLElement | null>;
}

/** A compact confirmation card used for destructive actions (e.g. deleting an opened wish). */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = '确认',
  cancelLabel = '再想想',
  busyLabel = '正在处理…',
  tone = 'danger',
  busy = false,
  error = null,
  onConfirm,
  onClose,
  icon,
  returnFocusRef,
}: ConfirmDialogProps) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="sm"
      variant="paper"
      testId="confirm-dialog"
      closeTestId="confirm-close"
      closeLabel="关闭确认弹层"
      labelledBy="confirm-dialog-title"
      initialFocusRef={cancelRef}
      returnFocusRef={returnFocusRef}
      closeDisabled={busy}
    >
      <div className="confirm">
        <div className={`confirm__icon ${tone === 'danger' ? 'confirm__icon--danger' : ''}`.trim()} aria-hidden="true">
          {icon ?? <AlertTriangle size={22} />}
        </div>
        <h2 id="confirm-dialog-title" className="modal-title modal-title--sm">
          {title}
        </h2>
        {description ? <div className="confirm__desc">{description}</div> : null}
        {error ? (
          <div className="form-error" role="alert" data-testid="confirm-error">
            <AlertCircle size={16} aria-hidden="true" />
            <span>{error}</span>
          </div>
        ) : null}
        <div className="modal-actions">
          <button
            ref={cancelRef}
            type="button"
            className="btn btn--ghost"
            onClick={onClose}
            disabled={busy}
            data-testid="confirm-cancel"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            className={`btn ${tone === 'danger' ? 'btn--danger' : 'btn--primary'}`}
            onClick={onConfirm}
            disabled={busy}
            aria-busy={busy}
            data-testid="confirm-action"
          >
            {busy ? busyLabel : confirmLabel}
          </button>
        </div>
      </div>
    </Modal>
  );
}
