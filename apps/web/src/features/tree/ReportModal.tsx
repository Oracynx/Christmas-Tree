import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import { AlertCircle, Flag } from 'lucide-react';
import {
  AppError,
  MAX_REPORT_DETAIL_LENGTH,
  REPORT_REASONS,
  countChars,
  validateReportDetail,
  type OpenedMessageView,
  type ReportReason,
} from '@gift-tree/core';
import { ApiError, reportMessage } from '../../lib/api';
import type { ApiErrorCode } from '../../lib/errors';
import { Modal } from '../../components/Modal';
import { OrnamentRule } from '../../components/OrnamentRule';

interface ReportModalProps {
  open: boolean;
  message: OpenedMessageView | null;
  shareCode: string;
  onClose: () => void;
  onReported: (message: OpenedMessageView, alreadyReported: boolean) => void;
  onInterrupt: (code: ApiErrorCode, message: string) => void;
}

const INTERRUPT_CODES: ReadonlySet<string> = new Set([
  'TREE_BLOCKED',
  'TREE_NOT_FOUND',
  'NOT_TREE_OWNER',
  'MESSAGE_NOT_FOUND',
  'MESSAGE_NOT_OPENED',
  'AUTH_REQUIRED',
  'TREE_LOCKED',
]);

export function ReportModal({
  open,
  message,
  shareCode,
  onClose,
  onReported,
  onInterrupt,
}: ReportModalProps) {
  const [reason, setReason] = useState<ReportReason | ''>('');
  const [detail, setDetail] = useState('');
  const [fieldErrors, setFieldErrors] = useState<{ reason?: string; detail?: string }>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const firstReasonRef = useRef<HTMLInputElement>(null);
  const detailRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!open) return;
    setReason('');
    setDetail('');
    setFieldErrors({});
    setError(null);
    setBusy(false);
  }, [open, message?.id]);

  const detailCount = countChars(detail);
  const handleClose = () => {
    if (busy) return;
    onClose();
  };

  const clearErrors = () => {
    setError(null);
    setFieldErrors({});
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || !message) return;

    const nextErrors: { reason?: string; detail?: string } = {};
    if (!reason) {
      nextErrors.reason = '请选择举报原因';
    }
    let cleanDetail: string | null = null;
    try {
      cleanDetail = validateReportDetail(detail);
    } catch (validationError) {
      nextErrors.detail =
        validationError instanceof AppError ? validationError.message : '补充说明格式不正确';
    }

    if (Object.keys(nextErrors).length > 0 || !reason) {
      const firstMessage = nextErrors.reason ?? nextErrors.detail ?? '请检查填写的内容';
      setFieldErrors(nextErrors);
      setError(firstMessage);
      if (nextErrors.reason) firstReasonRef.current?.focus();
      else detailRef.current?.focus();
      return;
    }

    setFieldErrors({});
    setError(null);
    setBusy(true);
    try {
      const result = await reportMessage(shareCode, message.id, {
        reason,
        ...(cleanDetail ? { detail: cleanDetail } : {}),
      });
      onReported({ ...message, reportPending: true }, result.alreadyReported);
    } catch (caught) {
      if (caught instanceof ApiError) {
        const text = caught.message || '举报没有提交成功，请稍后再试';
        if (caught.field === 'reason') {
          setFieldErrors({ reason: text });
          setError(text);
          firstReasonRef.current?.focus();
        } else if (caught.field === 'detail') {
          setFieldErrors({ detail: text });
          setError(text);
          detailRef.current?.focus();
        } else {
          setError(text);
          if (INTERRUPT_CODES.has(caught.code)) {
            onInterrupt(caught.code, text);
          }
        }
      } else {
        setError('举报没有提交成功，请稍后再试');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={handleClose}
      size="md"
      variant="paper"
      testId="report-modal"
      closeTestId="report-close"
      closeLabel="关闭举报弹层"
      labelledBy="report-title"
      closeDisabled={busy}
      initialFocusRef={firstReasonRef}
    >
      <div className="sheet-body">
        <header className="sheet-head">
          <p className="modal-eyebrow">
            <Flag size={12} aria-hidden="true" />
            <span>REPORT A WISH</span>
          </p>
          <h2 id="report-title" className="modal-title">
            举报这条祝福
          </h2>
          <p className="modal-sub">
            如果这条留言让你感到不适，请告诉管理员。我们会认真处理，也感谢你一起守护这棵树。
          </p>
        </header>

        <OrnamentRule tone="pine" className="sheet-rule" />

        <form className="form" onSubmit={handleSubmit} noValidate>
          <fieldset className="reason-fieldset">
            <legend className="field__label">举报原因</legend>
            <div className="reason-grid">
              {REPORT_REASONS.map((item, index) => (
                <label
                  key={item.value}
                  className={`reason-option ${reason === item.value ? 'is-checked' : ''}`.trim()}
                >
                  <input
                    ref={index === 0 ? firstReasonRef : undefined}
                    type="radio"
                    name="report-reason"
                    value={item.value}
                    checked={reason === item.value}
                    onChange={() => {
                      setReason(item.value);
                      clearErrors();
                    }}
                    data-testid="report-reason"
                    disabled={busy}
                  />
                  <span>{item.label}</span>
                </label>
              ))}
            </div>
            {fieldErrors.reason ? (
              <p className="field__error" role="alert">
                {fieldErrors.reason}
              </p>
            ) : null}
          </fieldset>

          <div className="field">
            <div className="field__label-row">
              <label className="field__label" htmlFor="report-detail-input">
                补充说明 <span className="field__optional">（选填）</span>
              </label>
              <span className={`counter ${detailCount > MAX_REPORT_DETAIL_LENGTH ? 'counter--over' : ''}`.trim()}>
                {detailCount} / {MAX_REPORT_DETAIL_LENGTH}
              </span>
            </div>
            <textarea
              ref={detailRef}
              id="report-detail-input"
              name="detail"
              className="input textarea"
              rows={3}
              value={detail}
              onChange={(event) => {
                setDetail(event.target.value);
                clearErrors();
              }}
              placeholder="可以告诉管理员具体哪里让你不舒服，方便我们判断。"
              aria-invalid={Boolean(fieldErrors.detail)}
              aria-describedby={fieldErrors.detail ? 'report-detail-error' : undefined}
              data-testid="report-detail"
              disabled={busy}
            />
            {fieldErrors.detail ? (
              <p className="field__error" id="report-detail-error" role="alert">
                {fieldErrors.detail}
              </p>
            ) : null}
          </div>

          <p className="form-note">
            <span>举报后，管理员会在后台看到这条祝福的内容；处理期间它会显示为「已举报 · 处理中」。</span>
          </p>

          {error ? (
            <div className="form-error" role="alert" data-testid="report-error">
              <AlertCircle size={16} aria-hidden="true" />
              <span>{error}</span>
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
              data-testid="report-submit"
            >
              {busy ? '正在提交…' : '提交举报'}
            </button>
          </div>
        </form>
      </div>
    </Modal>
  );
}
