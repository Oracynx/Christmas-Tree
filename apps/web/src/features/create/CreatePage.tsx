import {
  useCallback,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { AlertCircle, ArrowRight, CalendarHeart, Lock, Sparkles } from 'lucide-react';
import {
  AppError,
  MAX_TITLE_LENGTH,
  MAX_UNLOCK_AHEAD_DAYS,
  MIN_UNLOCK_LEAD_MS,
  countChars,
  validateTitle,
} from '@gift-tree/core';
import { ApiError, createTree, getErrorMessage } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { useToast } from '../../lib/toast';
import {
  formatDateTime,
  nextRevealDate,
  parseDatetimeLocal,
  toDatetimeLocalValue,
} from '../../lib/format';
import { PageLoader } from '../../components/PageLoader';
import { SiteHeader } from '../../components/Header';
import { SiteFooter } from '../../components/Footer';
import { TreeDisplay } from '../../components/TreeDisplay';
import { OrnamentRule, StarGlyph } from '../../components/OrnamentRule';
import './create.css';

interface FieldErrors {
  title?: string;
  unlockAt?: string;
}

const ASIDE_SLOTS = [0, 2, 4, 9, 5, 17] as const;

const DAY_MS = 24 * 60 * 60 * 1000;

export function CreatePage() {
  const navigate = useNavigate();
  const { status, user, tree, loggedOut, refresh, clearSession } = useAuth();
  const { toast } = useToast();

  const [title, setTitle] = useState('');
  const [unlockValue, setUnlockValue] = useState(() => toDatetimeLocalValue(nextRevealDate()));
  const [minValue, setMinValue] = useState(() => toDatetimeLocalValue(new Date()));
  const [maxValue, setMaxValue] = useState(() =>
    toDatetimeLocalValue(new Date(Date.now() + MAX_UNLOCK_AHEAD_DAYS * DAY_MS)),
  );
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const titleRef = useRef<HTMLInputElement>(null);
  const unlockRef = useRef<HTMLInputElement>(null);

  // NOTE: do not poll `/api/auth/me` while this page is open. An earlier version
  // refreshed whenever `user && !tree`, which looped continuously and — worse —
  // could resolve with the freshly created tree while navigation was in flight,
  // letting the guard redirect below replace `/t/<code>?share=1` with `/t/<code>`
  // and swallowing the "tree planted" share sheet. The auth context is loaded on
  // app start / login; the guard below still covers an existing tree.

  const titleCount = countChars(title);
  const previewDate = parseDatetimeLocal(unlockValue);
  const previewIso = previewDate ? previewDate.toISOString() : null;
  const previewDays = previewDate
    ? Math.ceil((previewDate.getTime() - Date.now()) / DAY_MS)
    : null;

  const clearError = (key: keyof FieldErrors) => {
    setErrors((prev) => {
      if (!prev[key]) return prev;
      const copy = { ...prev };
      delete copy[key];
      return copy;
    });
  };

  const handleUnlockFocus = () => {
    const now = new Date();
    setMinValue(toDatetimeLocalValue(now));
    setMaxValue(toDatetimeLocalValue(new Date(now.getTime() + MAX_UNLOCK_AHEAD_DAYS * DAY_MS)));
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;

    const nextErrors: FieldErrors = {};
    let cleanTitle = '';
    try {
      cleanTitle = validateTitle(title);
    } catch (error) {
      nextErrors.title = error instanceof AppError ? error.message : '请给圣诞树起个名字';
    }

    let unlockIso: string | null = null;
    const parsed = parseDatetimeLocal(unlockValue);
    if (!parsed) {
      nextErrors.unlockAt = '请选择揭晓时间';
    } else {
      const now = Date.now();
      if (parsed.getTime() < now + MIN_UNLOCK_LEAD_MS) {
        nextErrors.unlockAt = '揭晓时间需晚于当前时间，请选择一个未来的时刻';
      } else if (parsed.getTime() > now + MAX_UNLOCK_AHEAD_DAYS * DAY_MS) {
        nextErrors.unlockAt = `揭晓时间最多可设置到 ${MAX_UNLOCK_AHEAD_DAYS} 天后`;
      } else {
        unlockIso = parsed.toISOString();
      }
    }

    if (Object.keys(nextErrors).length > 0 || !unlockIso) {
      setErrors(nextErrors);
      const firstMessage = nextErrors.title ?? nextErrors.unlockAt ?? '请检查填写的内容';
      setFormError(firstMessage);
      if (nextErrors.title) titleRef.current?.focus();
      else if (nextErrors.unlockAt) unlockRef.current?.focus();
      return;
    }

    setErrors({});
    setFormError(null);
    setBusy(true);
    try {
      const result = await createTree(cleanTitle, unlockIso);
      // The tree page opens the share sheet from `?share=1` and syncs the auth
      // context itself; not updating `tree` here avoids racing with the guard
      // redirect and losing the "tree planted" share sheet.
      toast('圣诞树已种好，把邀请送给朋友吧', 'success');
      navigate(`/t/${result.tree.shareCode}?share=1`, { replace: true });
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.code === 'TREE_EXISTS') {
          const me = await refresh();
          if (me?.tree) {
            toast('你已经有一棵圣诞树了，正在带你回去', 'info');
            navigate(`/t/${me.tree.shareCode}`, { replace: true });
            return;
          }
          setFormError(error.message || '你已经有一棵圣诞树了');
          return;
        }
        if (error.code === 'AUTH_REQUIRED') {
          clearSession();
          toast('登录状态已过期，请重新登录', 'info');
          navigate('/login?next=%2Fcreate', { replace: true });
          return;
        }
        const message = error.message || '圣诞树没有种下，请稍后再试';
        setFormError(message);
        if (error.field === 'title') {
          setErrors({ title: message });
          titleRef.current?.focus();
        } else if (error.field === 'unlockAt') {
          setErrors({ unlockAt: message });
          unlockRef.current?.focus();
        }
      } else {
        setFormError(getErrorMessage(error, '圣诞树没有种下，请稍后再试'));
      }
    } finally {
      setBusy(false);
    }
  };

  if (status === 'loading') {
    return (
      <div className="create-page create-page--loading">
        <PageLoader label="正在看看你的院子…" />
      </div>
    );
  }

  if (!user) {
    // After an explicit logout, land on the quiet landing page instead of the
    // login form; a guest opening /create directly is sent to login.
    return <Navigate to={loggedOut ? '/' : '/login?next=%2Fcreate'} replace />;
  }

  if (tree) {
    return <Navigate to={`/t/${tree.shareCode}`} replace />;
  }

  return (
    <div className="create-page" data-testid="create-page">
      <SiteHeader />
      <main id="main" tabIndex={-1} className="create-main">
        <div className="container create-layout">
          <aside className="create-aside" aria-label="关于种树">
            <div className="create-aside__stage">
              <span className="create-aside__halo" aria-hidden="true" />
              <TreeDisplay seed="create-2026" slots={ASIDE_SLOTS} className="create-aside__tree" />
            </div>
            <div className="create-aside__copy">
              <p className="eyebrow">
                <StarGlyph size={10} />
                <span>PLANT A TREE</span>
              </p>
              <h2 className="create-aside__title">
                为这棵树，
                <br />
                定下一个揭晓的时刻
              </h2>
              <p className="create-aside__text">
                在揭晓之前，所有祝福都会被好好封存；等到那一刻，你亲手拆开每一颗。
              </p>
              <ul className="create-aside__notes">
                <li>
                  <Lock size={14} aria-hidden="true" />
                  <span>揭晓前，连树主人也读不到祝福</span>
                </li>
                <li>
                  <Sparkles size={14} aria-hidden="true" />
                  <span>到点自动封存，不需要你守着</span>
                </li>
              </ul>
            </div>
          </aside>

          <section className="create-card paper paper-scope" aria-labelledby="create-heading">
            <header className="create-card__head">
              <p className="modal-eyebrow">
                <StarGlyph size={10} />
                <span>STEP 1 OF 1 · 种树</span>
              </p>
              <h1 id="create-heading" className="auth-title">
                给你的圣诞树起个名字
              </h1>
              <p className="auth-sub">
                它会成为朋友们挂祝福的地方。名字之后可以修改，揭晓时间不可以。
              </p>
            </header>

            <OrnamentRule tone="pine" className="sheet-rule" />

            <form className="form create-form" onSubmit={handleSubmit} noValidate>
              <div className="field">
                <div className="field__label-row">
                  <label className="field__label" htmlFor="create-title-input">
                    树的名字
                  </label>
                  <span className={`counter ${titleCount > MAX_TITLE_LENGTH ? 'counter--over' : ''}`.trim()}>
                    {titleCount} / {MAX_TITLE_LENGTH}
                  </span>
                </div>
                <input
                  ref={titleRef}
                  id="create-title-input"
                  name="title"
                  type="text"
                  className="input"
                  value={title}
                  onChange={(event) => {
                    setTitle(event.target.value);
                    clearError('title');
                  }}
                  placeholder="例如：小林的平安夜"
                  autoComplete="off"
                  aria-invalid={Boolean(errors.title)}
                  aria-describedby={errors.title ? 'create-title-error' : 'create-title-hint'}
                  data-testid="create-title"
                  disabled={busy}
                />
                <p className="field__hint" id="create-title-hint">
                  1–{MAX_TITLE_LENGTH} 个字符。它会出现在分享卡片和朋友的树页上。
                </p>
                {errors.title ? (
                  <p className="field__error" id="create-title-error" role="alert">
                    {errors.title}
                  </p>
                ) : null}
              </div>

              <div className="field">
                <div className="field__label-row">
                  <label className="field__label" htmlFor="create-unlock-input">
                    揭晓时间
                  </label>
                  <span className="field__hint">到点自动解锁</span>
                </div>
                <div className="input-affix input-affix--date">
                  <CalendarHeart size={17} aria-hidden="true" className="input-affix__icon" />
                  <input
                    ref={unlockRef}
                    id="create-unlock-input"
                    name="unlockAt"
                    type="datetime-local"
                    className="input input--with-icon"
                    value={unlockValue}
                    onChange={(event) => {
                      setUnlockValue(event.target.value);
                      clearError('unlockAt');
                    }}
                    onFocus={handleUnlockFocus}
                    min={minValue}
                    max={maxValue}
                    step={60}
                    aria-invalid={Boolean(errors.unlockAt)}
                    aria-describedby={errors.unlockAt ? 'create-unlock-error' : 'create-unlock-hint'}
                    data-testid="create-unlock"
                    disabled={busy}
                  />
                </div>
                <div className="unlock-preview" aria-live="polite">
                  {previewIso && previewDays !== null ? (
                    <>
                      <Sparkles size={14} aria-hidden="true" />
                      <span>
                        将在 <strong>{formatDateTime(previewIso)}</strong> 揭晓
                        {previewDays >= 0 ? `（还有 ${previewDays} 天）` : ''}
                      </span>
                    </>
                  ) : (
                    <span>选择一个你期待的日期与时刻。</span>
                  )}
                </div>
                <p className="field__hint" id="create-unlock-hint">
                  默认是下一个 12 月 25 日 20:00，也可以选任何一个你期待的夜晚。
                </p>
                {errors.unlockAt ? (
                  <p className="field__error" id="create-unlock-error" role="alert">
                    {errors.unlockAt}
                  </p>
                ) : null}
              </div>

              <div className="create-promise">
                <Lock size={15} aria-hidden="true" />
                <p>
                  <strong>揭晓时间创建后不可修改</strong>
                  ，这是对留言者的承诺。请选一个你确定能守约的时刻。
                </p>
              </div>

              {formError ? (
                <div className="form-error" role="alert" data-testid="create-error">
                  <AlertCircle size={16} aria-hidden="true" />
                  <span>{formError}</span>
                </div>
              ) : null}

              <button
                type="submit"
                className="btn btn--primary btn--lg create-submit"
                disabled={busy}
                aria-busy={busy}
                data-testid="create-submit"
              >
                {busy ? (
                  <span>正在把树苗种下…</span>
                ) : (
                  <>
                    <span>种下我的圣诞树</span>
                    <ArrowRight size={17} aria-hidden="true" />
                  </>
                )}
              </button>

              <p className="create-form__note">
                种下之后，把链接分享给朋友，请他们来挂上第一颗祝福。
              </p>
            </form>
          </section>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
