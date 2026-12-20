import { useEffect, useState } from 'react';
import { Camera, Check, Copy, Lock, ShieldCheck } from 'lucide-react';
import { copyToClipboard } from '../lib/clipboard';
import { Modal } from './Modal';
import { OrnamentRule } from './OrnamentRule';
import './recovery-code.css';

export interface RecoveryCodeModalProps {
  open: boolean;
  username: string;
  code: string;
  /** True right after registration (so the copy can say "账号已创建"). */
  registered?: boolean;
  onContinue: () => void;
}

/**
 * Shown after every register/login so the user can screenshot/save their persistent
 * identity-confirmation code. It is intentionally not a login credential: an admin
 * compares this code with the user before resetting a forgotten password.
 */
export function RecoveryCodeModal({ open, username, code, registered = false, onContinue }: RecoveryCodeModalProps) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) {
      setCopied(false);
      return;
    }
    setCopied(false);
    const timer = window.setTimeout(() => setCopied(false), 2600);
    return () => window.clearTimeout(timer);
  }, [open, code]);

  const handleCopy = async () => {
    const ok = await copyToClipboard(code);
    setCopied(ok);
  };

  return (
    <Modal
      open={open}
      onClose={onContinue}
      size="md"
      variant="paper"
      testId="recovery-code-modal"
      closeTestId="recovery-code-close"
      closeLabel="关闭身份确认码提示"
      labelledBy="recovery-code-title"
      backdropDismiss={false}
    >
      <div className="sheet-body recovery-notice" data-testid="recovery-code-notice" data-clarity-mask="true">
        <header className="sheet-head">
          <p className="modal-eyebrow">
            <ShieldCheck size={13} aria-hidden="true" />
            <span>KEEP THIS SAFE</span>
          </p>
          <h2 id="recovery-code-title" className="modal-title">
            {registered ? '账号已创建，先保存身份确认码' : '你的身份确认码'}
          </h2>
          <p className="modal-sub">
            这是专属于 <strong className="ink-pine">{username}</strong> 的一串随机代码。
            <strong>请现在截图保存</strong>，忘记密码时会用它向管理员确认身份。
          </p>
        </header>

        <OrnamentRule tone="pine" className="sheet-rule" />

        <div className="recovery-card">
          <div className="recovery-card__head">
            <span className="recovery-card__seal" aria-hidden="true">
              <ShieldCheck size={16} />
            </span>
            <span>
              账号 <strong>{username}</strong>
            </span>
          </div>
          <p className="recovery-card__label">身份确认码</p>
          <code className="recovery-card__code" data-testid="recovery-code-value" aria-label="身份确认码">
            {code}
          </code>
          <div className="recovery-card__actions">
            <button
              type="button"
              className="btn btn--ghost btn--sm recovery-card__copy"
              onClick={() => void handleCopy()}
              data-testid="recovery-code-copy"
            >
              {copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
              <span>{copied ? '已复制' : '复制确认码'}</span>
            </button>
          </div>
        </div>

        <ul className="recovery-points">
          <li>
            <Camera size={15} aria-hidden="true" />
            <span>现在就截图，或复制到备忘录 / 相册里保存。</span>
          </li>
          <li>
            <ShieldCheck size={15} aria-hidden="true" />
            <span>忘记密码时，把这串代码发给管理员核对身份；管理员确认后可以帮你重置密码。</span>
          </li>
          <li>
            <Lock size={15} aria-hidden="true" />
            <span>它不能用来登录，但请像密码一样妥善保管，不要发给陌生人。</span>
          </li>
        </ul>

        <div className="modal-actions recovery-actions">
          <button
            type="button"
            className="btn btn--primary btn--lg btn--block"
            onClick={onContinue}
            data-testid="recovery-code-continue"
          >
            <Camera size={17} aria-hidden="true" />
            <span>我已截图保存，继续</span>
          </button>
        </div>

        <p className="recovery-footnote">
          以后也可以在「账号设置」里再次查看这串代码。
          <button
            type="button"
            className="link-btn recovery-footnote__link"
            onClick={onContinue}
            data-testid="recovery-code-later"
          >
            稍后再说
          </button>
        </p>
      </div>
    </Modal>
  );
}
