import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { AlertCircle, Check, CheckCircle2, Copy, KeyRound, ShieldCheck } from 'lucide-react';
import { AppError, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, validatePassword } from '@gift-tree/core';
import { ApiError, changePassword, getErrorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { copyToClipboard } from '../lib/clipboard';
import { useToast } from '../lib/toast';
import { Modal } from './Modal';
import { OrnamentRule } from './OrnamentRule';
import './recovery-code.css';

interface FieldErrors {
  current?: string;
  next?: string;
  confirm?: string;
}

interface AccountSettingsModalProps {
  open: boolean;
  onClose: () => void;
}

export function AccountSettingsModal({ open, onClose }: AccountSettingsModalProps) {
  const { user, clearSession } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const currentRef = useRef<HTMLInputElement>(null);
  const nextRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLInputElement>(null);

  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [codeCopied, setCodeCopied] = useState(false);

  useEffect(() => {
    if (!open) return;
    setCurrent('');
    setNext('');
    setConfirm('');
    setErrors({});
    setFormError(null);
    setBusy(false);
    setCodeCopied(false);
  }, [open]);

  const handleCopyCode = async () => {
    if (!user?.recoveryCode) return;
    const ok = await copyToClipboard(user.recoveryCode);
    setCodeCopied(ok);
    if (ok) {
      toast('身份确认码已复制，请妥善保存', 'success');
      window.setTimeout(() => setCodeCopied(false), 2400);
    } else {
      toast('复制没有成功，请长按确认码手动复制', 'error');
    }
  };

  const clearError = (key: keyof FieldErrors) => {
    setErrors((prev) => {
      if (!prev[key]) return prev;
      const copy = { ...prev };
      delete copy[key];
      return copy;
    });
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;

    const nextErrors: FieldErrors = {};
    if (!current) nextErrors.current = '请输入当前密码';
    let validatedNew: string | null = null;
    try {
      validatedNew = validatePassword(next);
    } catch (error) {
      nextErrors.next = error instanceof AppError ? error.message : '新密码格式不正确';
    }
    if (!confirm) {
      nextErrors.confirm = '请再输入一次新密码';
    } else if (next && confirm !== next) {
      nextErrors.confirm = '两次输入的新密码不一致';
    }

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      setFormError(nextErrors.current ?? nextErrors.next ?? nextErrors.confirm ?? null);
      if (nextErrors.current) currentRef.current?.focus();
      else if (nextErrors.next) nextRef.current?.focus();
      else confirmRef.current?.focus();
      return;
    }

    setErrors({});
    setFormError(null);
    setBusy(true);
    try {
      await changePassword(current, validatedNew ?? next);
      toast('密码已更新，其他设备已退出登录', 'success');
      onClose();
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.code === 'AUTH_REQUIRED') {
          onClose();
          clearSession();
          toast('登录状态已过期，请重新登录', 'info');
          const currentPath = `${location.pathname}${location.search}`;
          navigate(`/login?next=${encodeURIComponent(currentPath)}`, { replace: true });
          return;
        }
        if (error.code === 'INVALID_CURRENT_PASSWORD' || error.field === 'currentPassword') {
          const message = error.message || '当前密码不正确';
          setErrors({ current: message });
          setFormError(message);
          currentRef.current?.focus();
          return;
        }
        if (error.field === 'newPassword') {
          const message = error.message || '新密码格式不正确';
          setErrors({ next: message });
          setFormError(message);
          nextRef.current?.focus();
          return;
        }
        setFormError(error.message || '密码没有修改成功，请稍后再试');
        return;
      }
      setFormError(getErrorMessage(error, '密码没有修改成功，请稍后再试'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!busy) onClose();
      }}
      size="md"
      variant="paper"
      testId="account-settings-modal"
      closeTestId="account-settings-close"
      labelledBy="account-settings-title"
      closeDisabled={busy}
      initialFocusRef={currentRef}
    >
      <div className="sheet-body" data-clarity-mask="true">
        <header className="sheet-head">
          <p className="modal-eyebrow">ACCOUNT</p>
          <h2 id="account-settings-title" className="modal-title">
            账号设置
          </h2>
          <p className="modal-sub">
            当前账号 <strong className="ink-pine">{user?.username ?? '—'}</strong>
            。修改密码后，其他设备上的登录会失效。
          </p>
        </header>

        <OrnamentRule tone="pine" className="sheet-rule" />

        {user ? (
          <div className="account-code" data-testid="account-recovery-card">
            <div className="account-code__head">
              <p className="account-code__title">
                <ShieldCheck size={14} aria-hidden="true" />
                <span>身份确认码</span>
              </p>
              <button
                type="button"
                className="account-code__copy"
                onClick={() => void handleCopyCode()}
                data-testid="account-recovery-copy"
              >
                {codeCopied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                <span>{codeCopied ? '已复制' : '复制'}</span>
              </button>
            </div>
            <code className="account-code__value" data-testid="account-recovery-code">
              {user.recoveryCode}
            </code>
            <p className="account-code__hint">
              忘记密码时，把这串代码发给管理员核对身份（它不是登录密码，请勿公开发送给陌生人）。
            </p>
          </div>
        ) : null}

        <form className="form" onSubmit={handleSubmit} noValidate>
          <div className="field">
            <label className="field__label" htmlFor="current-password">
              当前密码
            </label>
            <input
              ref={currentRef}
              id="current-password"
              name="current-password"
              type="password"
              className="input"
              value={current}
              onChange={(event) => {
                setCurrent(event.target.value);
                clearError('current');
              }}
              autoComplete="current-password"
              placeholder="输入现在的密码"
              aria-invalid={Boolean(errors.current)}
              aria-describedby={errors.current ? 'current-password-error' : undefined}
              data-testid="current-password"
              disabled={busy}
            />
            {errors.current ? (
              <p className="field__error" id="current-password-error" role="alert">
                {errors.current}
              </p>
            ) : null}
          </div>

          <div className="field">
            <div className="field__label-row">
              <label className="field__label" htmlFor="new-password">
                新密码
              </label>
              <span className="field__hint">
                {PASSWORD_MIN_LENGTH}–{PASSWORD_MAX_LENGTH} 位，同时包含字母和数字
              </span>
            </div>
            <input
              ref={nextRef}
              id="new-password"
              name="new-password"
              type="password"
              className="input"
              value={next}
              onChange={(event) => {
                setNext(event.target.value);
                clearError('next');
              }}
              autoComplete="new-password"
              placeholder="设置一个新密码"
              aria-invalid={Boolean(errors.next)}
              aria-describedby={errors.next ? 'new-password-error' : 'new-password-hint'}
              data-testid="new-password"
              disabled={busy}
            />
            <p className="field__hint" id="new-password-hint">
              不能包含空格，也不要和用户名相同。
            </p>
            {errors.next ? (
              <p className="field__error" id="new-password-error" role="alert">
                {errors.next}
              </p>
            ) : null}
          </div>

          <div className="field">
            <label className="field__label" htmlFor="confirm-new-password">
              确认新密码
            </label>
            <input
              ref={confirmRef}
              id="confirm-new-password"
              name="confirm-new-password"
              type="password"
              className="input"
              value={confirm}
              onChange={(event) => {
                setConfirm(event.target.value);
                clearError('confirm');
              }}
              autoComplete="new-password"
              placeholder="再输入一次新密码"
              aria-invalid={Boolean(errors.confirm)}
              aria-describedby={errors.confirm ? 'confirm-new-password-error' : undefined}
              data-testid="confirm-password"
              disabled={busy}
            />
            {errors.confirm ? (
              <p className="field__error" id="confirm-new-password-error" role="alert">
                {errors.confirm}
              </p>
            ) : null}
          </div>

          {formError ? (
            <div className="form-error" role="alert" data-testid="account-settings-error">
              <AlertCircle size={16} aria-hidden="true" />
              <span>{formError}</span>
            </div>
          ) : null}

          <div className="form-note">
            <KeyRound size={14} aria-hidden="true" />
            <span>忘记密码？把身份确认码发给管理员核对后重置。</span>
          </div>

          <div className="modal-actions">
            <button type="button" className="btn btn--ghost" onClick={onClose} disabled={busy}>
              取消
            </button>
            <button
              type="submit"
              className="btn btn--primary"
              disabled={busy}
              aria-busy={busy}
              data-testid="change-password-submit"
            >
              {busy ? (
                '正在保存…'
              ) : (
                <>
                  <CheckCircle2 size={16} aria-hidden="true" />
                  保存新密码
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </Modal>
  );
}
