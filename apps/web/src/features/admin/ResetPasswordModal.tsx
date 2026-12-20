import { useId, useRef, useState } from 'react';
import { Eye, EyeOff, KeyRound, ShieldCheck, TriangleExclamationPoint, WandSparkles } from 'lucide-react';
import type { AdminUserRow } from '@gift-tree/core';
import { apiFetch, getErrorMessage } from '../../lib/api';
import { AdminModal } from './AdminModal';
import { AdminSpinner } from './admin-ui';
import { PASSWORD_HINT, generatePassword, validateNewPassword } from './admin-utils';

export interface ResetPasswordModalProps {
  user: AdminUserRow;
  onClose: () => void;
  /** Called after a successful reset; parent closes the modal, toasts and refreshes. */
  onSuccess: (user: AdminUserRow) => Promise<void>;
  /**
   * Called for API errors before showing them inline. Return true when the parent handled
   * the error (navigated to login, closed the modal, toasted, refreshed).
   */
  onError: (error: unknown) => boolean;
}

/** Reset another user's password: validation, show/hide, random generation, inline errors. */
export function ResetPasswordModal({ user, onClose, onSuccess, onError }: ResetPasswordModalProps) {
  const baseId = useId();
  const newId = `${baseId}-new`;
  const confirmId = `${baseId}-confirm`;
  const hintId = `${baseId}-hint`;
  const errorId = `${baseId}-error`;

  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [generated, setGenerated] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const onSuccessRef = useRef(onSuccess);
  onSuccessRef.current = onSuccess;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const handlePasswordChange = (value: string) => {
    setPassword(value);
    setGenerated(false);
    if (error) setError(null);
  };

  const handleConfirmChange = (value: string) => {
    setConfirm(value);
    if (error) setError(null);
  };

  const handleGenerate = () => {
    const next = generatePassword();
    setPassword(next);
    setConfirm(next);
    setShow(true);
    setGenerated(true);
    setError(null);
  };

  const handleSubmit = async () => {
    if (busyRef.current) return;
    const validation = validateNewPassword(password, confirm, user.username);
    if (validation) {
      setError(validation);
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await apiFetch<{ ok: true }>(`/api/admin/users/${encodeURIComponent(user.id)}/reset-password`, {
        method: 'POST',
        body: { newPassword: password },
      });
      await onSuccessRef.current(user);
    } catch (caught) {
      if (onErrorRef.current(caught)) return;
      setError(getErrorMessage(caught, '重置密码失败，请稍后重试'));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const describedBy = [hintId, error ? errorId : undefined].filter(Boolean).join(' ');

  return (
    <AdminModal
      title="重置密码"
      eyebrow="账号安全"
      icon={<KeyRound size={20} aria-hidden="true" />}
      kind="reset-password"
      description={
        <p>
          先与用户核对身份确认码，确认是本人后，再为 <strong>{user.username}</strong> 设置新密码。重置后，该账号的全部登录会话会立即失效，需要使用新密码重新登录。
        </p>
      }
      confirmLabel="重置密码"
      confirmBusyLabel="正在重置…"
      busy={busy}
      onConfirm={() => void handleSubmit()}
      onCancel={onClose}
    >
      <div className="admin-reset-verify">
        <div className="admin-reset-verify__head">
          <ShieldCheck size={15} aria-hidden="true" />
          <span>先核对身份确认码</span>
        </div>
        <code className="admin-reset-verify__code" data-testid="admin-reset-recovery-code">
          {user.recoveryCode}
        </code>
        <p className="admin-reset-verify__hint">
          请让用户提供其保存的身份确认码，与上方一致后再重置密码。用户可在登录后的提示或「账号设置」中查看；若无法核对，请勿重置。
        </p>
      </div>

      <div className="admin-field">
        <label className="admin-label" htmlFor={newId}>
          新密码
        </label>
        <div className="admin-password-field">
          <input
            id={newId}
            className="admin-input"
            data-testid="admin-password-input"
            data-autofocus=""
            type={show ? 'text' : 'password'}
            value={password}
            onChange={(event) => handlePasswordChange(event.target.value)}
            placeholder="输入新密码"
            autoComplete="new-password"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            aria-required="true"
            aria-invalid={error ? true : undefined}
            aria-describedby={describedBy || undefined}
            disabled={busy}
          />
          <button
            type="button"
            className="admin-password-toggle"
            onClick={() => setShow((value) => !value)}
            aria-label={show ? '隐藏密码' : '显示密码'}
            aria-pressed={show}
            data-testid="admin-password-toggle"
            disabled={busy}
          >
            {show ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
          </button>
        </div>
        <p className="admin-field-hint" id={hintId}>
          {PASSWORD_HINT}
        </p>
      </div>

      <div className="admin-field">
        <label className="admin-label" htmlFor={confirmId}>
          确认新密码
        </label>
        <input
          id={confirmId}
          className="admin-input"
          data-testid="admin-password-confirm-input"
          type={show ? 'text' : 'password'}
          value={confirm}
          onChange={(event) => handleConfirmChange(event.target.value)}
          placeholder="再次输入新密码"
          autoComplete="new-password"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          aria-required="true"
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy || undefined}
          disabled={busy}
        />
      </div>

      <div className="admin-password-tools">
        <button
          type="button"
          className="admin-btn admin-btn--ghost admin-btn--sm"
          onClick={handleGenerate}
          data-testid="admin-password-generate"
          disabled={busy}
        >
          <WandSparkles size={15} aria-hidden="true" />
          生成随机密码
        </button>
        {generated ? (
          <p className="admin-password-note" role="status" data-testid="admin-password-generated">
            已生成随机密码并填入两个输入框，请复制后安全地告知用户。
          </p>
        ) : (
          <p className="admin-password-note admin-password-note--muted">密码不会在后台保存，请复制后通过可靠渠道告知用户。</p>
        )}
      </div>

      {error ? (
        <p className="admin-form-error" id={errorId} role="alert" data-testid="admin-password-error">
          <TriangleExclamationPoint size={15} aria-hidden="true" />
          <span>{error}</span>
        </p>
      ) : null}

      {busy ? (
        <p className="admin-form-status" role="status">
          <AdminSpinner size={14} /> 正在重置密码并注销旧会话…
        </p>
      ) : null}
    </AdminModal>
  );
}
