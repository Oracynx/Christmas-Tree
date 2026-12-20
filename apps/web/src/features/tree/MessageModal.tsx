import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import { AlertCircle, Lock, PenLine } from 'lucide-react';
import {
  AppError,
  MAX_MESSAGE_LENGTH,
  MAX_MESSAGE_LINES,
  MAX_NICKNAME_LENGTH,
  countChars,
  validateContent,
  validateNickname,
  type CreateMessageResponse,
} from '@gift-tree/core';
import { ApiError, createMessage } from '../../lib/api';
import type { ApiErrorCode } from '../../lib/errors';
import { createClientRequestId } from '../../lib/clipboard';
import { Modal } from '../../components/Modal';
import { OrnamentRule } from '../../components/OrnamentRule';

interface MessageModalProps {
  open: boolean;
  shareCode: string;
  treeTitle: string;
  defaultNickname: string;
  isGuest: boolean;
  onClose: () => void;
  onCreated: (result: CreateMessageResponse) => void;
  onInterrupt: (code: ApiErrorCode, message: string) => void;
}

const INTERRUPT_CODES: ReadonlySet<string> = new Set([
  'TREE_SEALED',
  'TREE_BLOCKED',
  'TREE_NOT_FOUND',
  'OWNER_CANNOT_SEND',
  'AUTH_REQUIRED',
]);

export function MessageModal({
  open,
  shareCode,
  treeTitle,
  defaultNickname,
  isGuest,
  onClose,
  onCreated,
  onInterrupt,
}: MessageModalProps) {
  const [content, setContent] = useState('');
  const [anonymous, setAnonymous] = useState(false);
  const [nickname, setNickname] = useState(defaultNickname);
  const [fieldErrors, setFieldErrors] = useState<{ content?: string; nickname?: string }>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const contentRef = useRef<HTMLTextAreaElement>(null);
  const nicknameRef = useRef<HTMLInputElement>(null);
  const requestIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setContent('');
    setAnonymous(false);
    setNickname(defaultNickname);
    setFieldErrors({});
    setError(null);
    setBusy(false);
    requestIdRef.current = null;
  }, [open, defaultNickname]);

  const contentCount = countChars(content);
  const lineCount = content ? content.split('\n').length : 1;
  const overChars = contentCount > MAX_MESSAGE_LENGTH;
  const overLines = lineCount > MAX_MESSAGE_LINES;
  const nicknameCount = countChars(nickname);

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
    if (busy) return;

    const nextFieldErrors: { content?: string; nickname?: string } = {};
    let cleanContent = '';
    try {
      cleanContent = validateContent(content);
    } catch (validationError) {
      nextFieldErrors.content =
        validationError instanceof AppError ? validationError.message : '留言内容格式不正确';
    }

    let cleanNickname: string | undefined;
    if (!anonymous) {
      try {
        cleanNickname = validateNickname(nickname);
      } catch (validationError) {
        nextFieldErrors.nickname =
          validationError instanceof AppError ? validationError.message : '昵称格式不正确';
      }
    }

    if (Object.keys(nextFieldErrors).length > 0) {
      const firstMessage = nextFieldErrors.content ?? nextFieldErrors.nickname ?? '请检查填写的内容';
      setFieldErrors(nextFieldErrors);
      setError(firstMessage);
      if (nextFieldErrors.content) contentRef.current?.focus();
      else nicknameRef.current?.focus();
      return;
    }

    setFieldErrors({});
    setError(null);
    setBusy(true);

    const requestId = requestIdRef.current ?? createClientRequestId();
    requestIdRef.current = requestId;

    try {
      const result = await createMessage(shareCode, {
        content: cleanContent,
        anonymous,
        ...(anonymous ? {} : { nickname: cleanNickname ?? '' }),
        clientRequestId: requestId,
      });
      requestIdRef.current = null;
      onCreated(result);
    } catch (caught) {
      if (caught instanceof ApiError) {
        const message = caught.message || '祝福没有挂上，请稍后再试';
        const field = caught.field;
        if (field === 'content') {
          setFieldErrors({ content: message });
          setError(message);
          contentRef.current?.focus();
        } else if (field === 'nickname') {
          setFieldErrors({ nickname: message });
          setError(message);
          nicknameRef.current?.focus();
        } else if (field === 'clientRequestId') {
          // A malformed id is never retried; the next attempt gets a fresh one.
          requestIdRef.current = null;
          setError(message);
        } else {
          setError(message);
          if (INTERRUPT_CODES.has(caught.code)) {
            onInterrupt(caught.code, message);
          }
        }
      } else {
        setError('祝福没有挂上，请稍后再试');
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
      testId="message-modal"
      closeTestId="message-close"
      labelledBy="message-modal-title"
      closeDisabled={busy}
      initialFocusRef={contentRef}
    >
      <div className="sheet-body">
        <header className="sheet-head">
          <p className="modal-eyebrow">
            <PenLine size={12} aria-hidden="true" />
            <span>HANG A WISH</span>
          </p>
          <h2 id="message-modal-title" className="modal-title">
            挂一颗祝福
          </h2>
          <p className="modal-sub">
            写给「{treeTitle}」的树主人。在揭晓之前，它会被好好封存，谁也不会读到。
          </p>
        </header>

        <OrnamentRule tone="pine" className="sheet-rule" />

        <form className="form" onSubmit={handleSubmit} noValidate>
          <div className="field">
            <div className="field__label-row">
              <label className="field__label" htmlFor="message-content-input">
                想说的话
              </label>
              <span
                className={`counter ${overChars || overLines ? 'counter--over' : ''}`.trim()}
                data-testid="message-char-count"
              >
                {contentCount} / {MAX_MESSAGE_LENGTH} 字 · {lineCount} / {MAX_MESSAGE_LINES} 行
              </span>
            </div>
            <textarea
              ref={contentRef}
              id="message-content-input"
              name="content"
              className="input textarea"
              rows={5}
              value={content}
              onChange={(event) => {
                setContent(event.target.value);
                clearErrors();
              }}
              placeholder="例如：愿新的一年，所念皆如愿，所行化坦途。"
              aria-invalid={Boolean(fieldErrors.content)}
              aria-describedby={
                fieldErrors.content ? 'message-content-error message-content-hint' : 'message-content-hint'
              }
              data-testid="message-content"
              disabled={busy}
            />
            <div className="field__label-row field__label-row--hint">
              <p className="field__hint" id="message-content-hint">
                最多 {MAX_MESSAGE_LENGTH} 字、{MAX_MESSAGE_LINES} 行；换行会被原样保留。
              </p>
            </div>
            {fieldErrors.content ? (
              <p className="field__error" id="message-content-error" role="alert">
                {fieldErrors.content}
              </p>
            ) : null}
          </div>

          <div className="mode-switch-row">
            <div className="mode-switch-row__text">
              <span className="field__label">署名方式</span>
              <p className="mode-switch-row__hint">
                {anonymous ? '树主人只会看到「匿名访客」' : '你的昵称会出现在祝福上'}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={anonymous}
              aria-label="匿名留言"
              className={`mode-switch ${anonymous ? 'is-anonymous' : ''}`.trim()}
              onClick={() => {
                setAnonymous((value) => !value);
                clearErrors();
              }}
              data-testid="message-anonymous-toggle"
              disabled={busy}
            >
              <span className={`mode-switch__label ${!anonymous ? 'is-active' : ''}`.trim()}>署名</span>
              <span className="mode-switch__track" aria-hidden="true">
                <span className="mode-switch__thumb" />
              </span>
              <span className={`mode-switch__label ${anonymous ? 'is-active' : ''}`.trim()}>匿名</span>
            </button>
          </div>

          {anonymous ? (
            <div className="anon-note">
              <Lock size={15} aria-hidden="true" />
              <p>
                选择匿名后，树主人只会看到「匿名访客」，你的账号和身份不会出现在任何地方。
              </p>
            </div>
          ) : (
            <div className="field">
              <div className="field__label-row">
                <label className="field__label" htmlFor="message-nickname-input">
                  你的称呼
                </label>
                <span
                  className={`counter ${nicknameCount > MAX_NICKNAME_LENGTH ? 'counter--over' : ''}`.trim()}
                >
                  {nicknameCount} / {MAX_NICKNAME_LENGTH}
                </span>
              </div>
              <input
                ref={nicknameRef}
                id="message-nickname-input"
                name="nickname"
                type="text"
                className="input"
                value={nickname}
                onChange={(event) => {
                  setNickname(event.target.value);
                  clearErrors();
                }}
                placeholder="例如：隔壁的小林"
                autoComplete="nickname"
                aria-invalid={Boolean(fieldErrors.nickname)}
                aria-describedby={
                  fieldErrors.nickname ? 'message-nickname-error message-nickname-hint' : 'message-nickname-hint'
                }
                data-testid="message-nickname"
                disabled={busy}
              />
              <p className="field__hint" id="message-nickname-hint">
                {isGuest
                  ? '游客也可以留言。署名时请填一个称呼，或者切换成匿名。'
                  : `最多 ${MAX_NICKNAME_LENGTH} 个字符，可以改成朋友认得出的称呼。`}
              </p>
              {fieldErrors.nickname ? (
                <p className="field__error" id="message-nickname-error" role="alert">
                  {fieldErrors.nickname}
                </p>
              ) : null}
            </div>
          )}

          {error ? (
            <div className="form-error" role="alert" data-testid="message-error">
              <AlertCircle size={16} aria-hidden="true" />
              <span>{error}</span>
            </div>
          ) : null}

          <div className="modal-actions">
            <button type="button" className="btn btn--ghost" onClick={handleClose} disabled={busy}>
              再想想
            </button>
            <button
              type="submit"
              className="btn btn--primary"
              disabled={busy}
              aria-busy={busy}
              data-testid="message-submit"
            >
              {busy ? '正在挂上…' : '挂上枝头'}
            </button>
          </div>
        </form>
      </div>
    </Modal>
  );
}
