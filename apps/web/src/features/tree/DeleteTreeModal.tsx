import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import { AlertCircle, TriangleAlert } from 'lucide-react';
import { ApiError, deleteTree } from '../../lib/api';
import type { ApiErrorCode } from '../../lib/errors';
import { Modal } from '../../components/Modal';
import { OrnamentRule } from '../../components/OrnamentRule';

interface DeleteTreeModalProps {
  open: boolean;
  shareCode: string;
  title: string;
  onClose: () => void;
  onDeleted: () => void;
  onInterrupt: (code: ApiErrorCode, message: string) => void;
}

const INTERRUPT_CODES: ReadonlySet<string> = new Set([
  'TREE_BLOCKED',
  'TREE_NOT_FOUND',
  'NOT_TREE_OWNER',
  'AUTH_REQUIRED',
]);

export function DeleteTreeModal({
  open,
  shareCode,
  title,
  onClose,
  onDeleted,
  onInterrupt,
}: DeleteTreeModalProps) {
  const [confirmTitle, setConfirmTitle] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setConfirmTitle('');
    setError(null);
    setBusy(false);
  }, [open, title]);

  const handleClose = () => {
    if (busy) return;
    onClose();
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;

    if (confirmTitle.trim() !== title) {
      setError('请输入完整的树名以确认删除');
      inputRef.current?.focus();
      return;
    }

    setError(null);
    setBusy(true);
    try {
      await deleteTree(shareCode, confirmTitle.trim());
      onDeleted();
    } catch (caught) {
      if (caught instanceof ApiError) {
        const message = caught.message || '圣诞树没有删除成功，请稍后再试';
        if (INTERRUPT_CODES.has(caught.code)) {
          onInterrupt(caught.code, message);
        } else {
          setError(message);
        }
      } else {
        setError('圣诞树没有删除成功，请稍后再试');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={handleClose}
      size="sm"
      variant="paper"
      role="alertdialog"
      testId="confirm-dialog"
      closeTestId="delete-tree-close"
      closeLabel="关闭删除圣诞树弹层"
      labelledBy="delete-tree-title"
      closeDisabled={busy}
      initialFocusRef={inputRef}
    >
      <div className="sheet-body delete-tree" data-testid="delete-tree-modal">
        <header className="sheet-head">
          <span className="delete-tree__icon" aria-hidden="true">
            <TriangleAlert size={22} />
          </span>
          <h2 id="delete-tree-title" className="modal-title modal-title--sm">
            删除这棵圣诞树？
          </h2>
          <p className="modal-sub">
            删除后，树上所有的祝福、拆开记录和举报都会一并消失，<strong>无法恢复</strong>
            。你的账号会保留，之后可以重新种一棵。
          </p>
        </header>

        <OrnamentRule tone="pine" className="sheet-rule" />

        <form className="form" onSubmit={handleSubmit} noValidate>
          <div className="field">
            <label className="field__label" htmlFor="delete-tree-input">
              请输入完整的树名「<strong className="ink-danger">{title}</strong>」以确认
            </label>
            <input
              ref={inputRef}
              id="delete-tree-input"
              name="confirmTitle"
              type="text"
              className="input"
              value={confirmTitle}
              onChange={(event) => {
                setConfirmTitle(event.target.value);
                setError(null);
              }}
              placeholder={title}
              autoComplete="off"
              spellCheck={false}
              aria-invalid={Boolean(error)}
              aria-describedby={error ? 'delete-tree-error' : 'delete-tree-hint'}
              data-testid="delete-tree-input"
              disabled={busy}
            />
            <p className="field__hint" id="delete-tree-hint">
              需要与当前树名完全一致，包括标点和空格。
            </p>
          </div>

          {error ? (
            <div className="form-error" role="alert" data-testid="delete-tree-error">
              <AlertCircle size={16} aria-hidden="true" />
              <span>{error}</span>
            </div>
          ) : null}

          <div className="modal-actions">
            <button
              type="button"
              className="btn btn--ghost"
              onClick={handleClose}
              disabled={busy}
              data-testid="confirm-cancel"
            >
              再想想
            </button>
            <button
              type="submit"
              className="btn btn--danger"
              disabled={busy}
              aria-busy={busy}
              data-testid="confirm-action"
            >
              {busy ? '正在删除…' : '确认删除这棵树'}
            </button>
          </div>
        </form>
      </div>
    </Modal>
  );
}
