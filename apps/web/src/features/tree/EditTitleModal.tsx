import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import { AlertCircle, Pencil } from 'lucide-react';
import {
  AppError,
  MAX_TITLE_LENGTH,
  countChars,
  validateTitle,
  type TreeSummary,
} from '@gift-tree/core';
import { ApiError, updateTree } from '../../lib/api';
import type { ApiErrorCode } from '../../lib/errors';
import { Modal } from '../../components/Modal';
import { OrnamentRule } from '../../components/OrnamentRule';

interface EditTitleModalProps {
  open: boolean;
  shareCode: string;
  currentTitle: string;
  onClose: () => void;
  onSaved: (tree: TreeSummary) => void;
  onInterrupt: (code: ApiErrorCode, message: string) => void;
}

const INTERRUPT_CODES: ReadonlySet<string> = new Set([
  'TREE_BLOCKED',
  'TREE_NOT_FOUND',
  'NOT_TREE_OWNER',
  'AUTH_REQUIRED',
]);

export function EditTitleModal({
  open,
  shareCode,
  currentTitle,
  onClose,
  onSaved,
  onInterrupt,
}: EditTitleModalProps) {
  const [title, setTitle] = useState(currentTitle);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setTitle(currentTitle);
    setFieldError(null);
    setFormError(null);
    setBusy(false);
  }, [open, currentTitle]);

  const count = countChars(title);
  const handleClose = () => {
    if (busy) return;
    onClose();
  };

  const clearErrors = () => {
    setFieldError(null);
    setFormError(null);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;

    let cleanTitle = '';
    try {
      cleanTitle = validateTitle(title);
    } catch (error) {
      const message = error instanceof AppError ? error.message : '请给圣诞树起个名字';
      setFieldError(message);
      setFormError(message);
      inputRef.current?.focus();
      return;
    }

    setFieldError(null);
    setFormError(null);
    setBusy(true);
    try {
      const result = await updateTree(shareCode, cleanTitle);
      onSaved(result.tree);
    } catch (error) {
      if (error instanceof ApiError) {
        const message = error.message || '树名没有改成，请稍后再试';
        setFormError(message);
        if (error.field === 'title') {
          setFieldError(message);
          inputRef.current?.focus();
        } else if (INTERRUPT_CODES.has(error.code)) {
          onInterrupt(error.code, message);
        }
      } else {
        setFormError('树名没有改成，请稍后再试');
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
      testId="edit-title-modal"
      closeTestId="edit-title-close"
      closeLabel="关闭修改树名弹层"
      labelledBy="edit-title-title"
      closeDisabled={busy}
      initialFocusRef={inputRef}
    >
      <div className="sheet-body">
        <header className="sheet-head">
          <p className="modal-eyebrow">
            <Pencil size={12} aria-hidden="true" />
            <span>RENAME THE TREE</span>
          </p>
          <h2 id="edit-title-title" className="modal-title">
            修改树名
          </h2>
          <p className="modal-sub">换一个更合心意的名字。揭晓时间不会改变，已经挂上的祝福也都还在。</p>
        </header>

        <OrnamentRule tone="pine" className="sheet-rule" />

        <form className="form" onSubmit={handleSubmit} noValidate>
          <div className="field">
            <div className="field__label-row">
              <label className="field__label" htmlFor="edit-title-input">
                新的树名
              </label>
              <span className={`counter ${count > MAX_TITLE_LENGTH ? 'counter--over' : ''}`.trim()}>
                {count} / {MAX_TITLE_LENGTH}
              </span>
            </div>
            <input
              ref={inputRef}
              id="edit-title-input"
              name="title"
              type="text"
              className="input"
              value={title}
              onChange={(event) => {
                setTitle(event.target.value);
                clearErrors();
              }}
              placeholder="例如：小林的平安夜"
              autoComplete="off"
              aria-invalid={Boolean(fieldError)}
              aria-describedby={fieldError ? 'edit-title-error' : 'edit-title-hint'}
              data-testid="edit-title-input"
              disabled={busy}
            />
            <p className="field__hint" id="edit-title-hint">
              1–{MAX_TITLE_LENGTH} 个字符。分享链接不会改变，朋友之前打开的链接依然有效。
            </p>
          </div>

          {formError ? (
            <div className="form-error" role="alert" data-testid="edit-title-error">
              <AlertCircle size={16} aria-hidden="true" />
              <span>{formError}</span>
            </div>
          ) : null}

          <div className="modal-actions">
            <button type="button" className="btn btn--ghost" onClick={handleClose} disabled={busy}>
              取消
            </button>
            <button
              type="submit"
              className="btn btn--primary"
              disabled={busy}
              aria-busy={busy}
              data-testid="edit-title-submit"
            >
              {busy ? '正在保存…' : '保存新名字'}
            </button>
          </div>
        </form>
      </div>
    </Modal>
  );
}
