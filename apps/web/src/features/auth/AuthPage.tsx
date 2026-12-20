import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AlertCircle, ArrowRight, Eye, EyeOff, Info, Lock } from 'lucide-react';
import {
  AppError,
  PASSWORD_MIN_LENGTH,
  USERNAME_MAX_LENGTH,
  USERNAME_MIN_LENGTH,
  parseUsername,
  validatePassword,
} from '@gift-tree/core';
import { ApiError, getErrorMessage, login, register } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { useToast } from '../../lib/toast';
import { safeNextPath } from '../../lib/navigation';
import { PageLoader } from '../../components/PageLoader';
import { SiteHeader } from '../../components/Header';
import { SiteFooter } from '../../components/Footer';
import { TreeDisplay } from '../../components/TreeDisplay';
import { OrnamentRule, StarGlyph } from '../../components/OrnamentRule';
import { RecoveryCodeModal } from '../../components/RecoveryCodeModal';
import './auth.css';

type Mode = 'login' | 'register';

interface FieldErrors {
  username?: string;
  password?: string;
  confirm?: string;
}

interface CodeNotice {
  username: string;
  code: string;
  registered: boolean;
  target: string;
}

const ASIDE_SLOTS = [0, 2, 4, 9, 5, 17] as const;

export function AuthPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { status, user, setSession } = useAuth();
  const { toast } = useToast();

  const mode: Mode = searchParams.get('mode') === 'register' ? 'register' : 'login';
  const nextParam = searchParams.get('next');
  const intentCreate = searchParams.get('intent') === 'create';
  const target = safeNextPath(nextParam) ?? (intentCreate ? '/create' : '/');

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [codeNotice, setCodeNotice] = useState<CodeNotice | null>(null);

  const usernameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLInputElement>(null);
  const loginTabRef = useRef<HTMLButtonElement>(null);
  const registerTabRef = useRef<HTMLButtonElement>(null);

  // Already signed in → straight to the intended destination. After a fresh login /
  // registration we first show the identity-confirmation code notice, so hold the
  // redirect until the user has seen (or dismissed) it.
  useEffect(() => {
    if (status === 'ready' && user && !codeNotice) {
      navigate(target, { replace: true });
    }
  }, [status, user, target, navigate, codeNotice]);

  const handleCodeContinue = useCallback(() => {
    if (!codeNotice) return;
    const { username: name, registered, target: destination } = codeNotice;
    setCodeNotice(null);
    toast(registered ? `账号已创建，欢迎你，${name}` : `欢迎回来，${name}`, 'success');
    navigate(destination, { replace: true });
  }, [codeNotice, navigate, toast]);

  const clearError = (key: keyof FieldErrors) => {
    setErrors((prev) => {
      if (!prev[key]) return prev;
      const copy = { ...prev };
      delete copy[key];
      return copy;
    });
  };

  const switchMode = useCallback(
    (nextMode: Mode) => {
      if (nextMode === mode) return;
      // Clear transient errors and secrets synchronously in the click handler.
      // (Doing it in a `mode` effect races with fast typing: the effect could run
      // after the user / password manager already filled the new tab's field.)
      setErrors({});
      setFormError(null);
      setPassword('');
      setConfirm('');
      setShowPassword(false);
      const params = new URLSearchParams(searchParams);
      if (nextMode === 'register') params.set('mode', 'register');
      else params.delete('mode');
      setSearchParams(params, { replace: true });
    },
    [mode, searchParams, setSearchParams],
  );

  const onTabKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const nextMode: Mode = event.key === 'ArrowRight' ? 'register' : 'login';
    switchMode(nextMode);
    window.requestAnimationFrame(() => {
      if (nextMode === 'register') registerTabRef.current?.focus();
      else loginTabRef.current?.focus();
    });
  };

  const validate = (): FieldErrors => {
    const nextErrors: FieldErrors = {};
    const usernameValue = username.trim();

    if (mode === 'register') {
      try {
        parseUsername(usernameValue, { reserveCheck: true });
      } catch (error) {
        nextErrors.username = error instanceof AppError ? error.message : '用户名格式不正确';
      }
      try {
        validatePassword(password);
      } catch (error) {
        nextErrors.password = error instanceof AppError ? error.message : '密码格式不正确';
      }
      if (!confirm) nextErrors.confirm = '请再输入一次密码';
      else if (confirm !== password) nextErrors.confirm = '两次输入的密码不一致';
    } else {
      if (!usernameValue) nextErrors.username = '请输入用户名';
      if (!password) nextErrors.password = '请输入密码';
    }
    return nextErrors;
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;

    const nextErrors = validate();
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      const firstMessage = nextErrors.username ?? nextErrors.password ?? nextErrors.confirm ?? '请检查填写的内容';
      setFormError(firstMessage);
      if (nextErrors.username) usernameRef.current?.focus();
      else if (nextErrors.password) passwordRef.current?.focus();
      else confirmRef.current?.focus();
      return;
    }

    setErrors({});
    setFormError(null);
    setBusy(true);
    try {
      const result =
        mode === 'register'
          ? await register(username.trim(), password)
          : await login(username.trim(), password);
      setSession({ user: result.user, tree: result.tree });
      // Pause navigation so the user can screenshot/save the identity-confirmation code.
      // The redirect effect above is suppressed while `codeNotice` is set.
      setCodeNotice({
        username: result.user.username,
        code: result.user.recoveryCode,
        registered: mode === 'register',
        target,
      });
    } catch (error) {
      if (error instanceof ApiError) {
        const message = error.message || '操作没有成功，请稍后再试';
        setFormError(message);
        if (error.field === 'username') {
          setErrors({ username: message });
          usernameRef.current?.focus();
        } else if (error.field === 'password') {
          setErrors({ password: message });
          passwordRef.current?.focus();
        } else if (error.field === 'confirm') {
          setErrors({ confirm: message });
          confirmRef.current?.focus();
        } else if (error.code === 'USERNAME_TAKEN') {
          setErrors({ username: message });
          usernameRef.current?.focus();
        } else if (error.code === 'INVALID_CREDENTIALS') {
          usernameRef.current?.focus();
        }
      } else {
        setFormError(getErrorMessage(error, '操作没有成功，请稍后再试'));
      }
    } finally {
      setBusy(false);
    }
  };

  if (status === 'loading' || (user && !codeNotice)) {
    return (
      <div className="auth-page auth-page--loading">
        <PageLoader label={user ? '正在回到你的圣诞树…' : '正在确认你的身份…'} />
      </div>
    );
  }

  const isRegister = mode === 'register';

  return (
    <div className="auth-page" data-testid="auth-page">
      <SiteHeader minimal />
      <main id="main" tabIndex={-1} className="auth-main">
        <div className="container auth-layout">
          <aside className="auth-aside" aria-label="关于圣诞树">
            <div className="auth-aside__stage">
              <span className="auth-aside__halo" aria-hidden="true" />
              <TreeDisplay seed="auth-2026" slots={ASIDE_SLOTS} className="auth-aside__tree" />
            </div>
            <div className="auth-aside__quote">
              <OrnamentRule />
              <p className="auth-quote">
                「把想说的话挂在枝头，
                <br />
                等一个刚刚好的时刻，被认真拆开。」
              </p>
              <p className="auth-aside__caption">
                <StarGlyph size={10} />
                <span>A TREE OF WISHES</span>
              </p>
            </div>
          </aside>

          <section className="auth-card paper paper-scope" aria-labelledby="auth-title">
            <header className="auth-card__head">
              <p className="modal-eyebrow">
                <StarGlyph size={10} />
                <span>{isRegister ? 'PLANT A TREE' : 'WELCOME BACK'}</span>
              </p>
              <h1 id="auth-title" className="auth-title">
                {isRegister ? '开始种一棵圣诞树' : '欢迎回来'}
              </h1>
              <p className="auth-sub">
                {isRegister
                  ? '用一个名字和密码，种下属于你的那棵树。'
                  : '回到你的圣诞树，看看谁把祝福挂上了枝头。'}
              </p>
            </header>

            <div className="auth-tabs" role="tablist" aria-label="登录或注册" onKeyDown={onTabKeyDown}>
              <button
                ref={loginTabRef}
                type="button"
                role="tab"
                id="auth-tab-login"
                aria-selected={!isRegister}
                aria-controls="auth-panel"
                tabIndex={!isRegister ? 0 : -1}
                className={`auth-tab ${!isRegister ? 'is-active' : ''}`.trim()}
                data-testid="auth-tab-login"
                onClick={() => switchMode('login')}
              >
                登录
              </button>
              <button
                ref={registerTabRef}
                type="button"
                role="tab"
                id="auth-tab-register"
                aria-selected={isRegister}
                aria-controls="auth-panel"
                tabIndex={isRegister ? 0 : -1}
                className={`auth-tab ${isRegister ? 'is-active' : ''}`.trim()}
                data-testid="auth-tab-register"
                onClick={() => switchMode('register')}
              >
                注册
              </button>
              <span className={`auth-tabs__thumb ${isRegister ? 'is-right' : ''}`.trim()} aria-hidden="true" />
            </div>

            <form
              id="auth-panel"
              role="tabpanel"
              aria-labelledby={isRegister ? 'auth-tab-register' : 'auth-tab-login'}
              className="form auth-form"
              onSubmit={handleSubmit}
              noValidate
            >
              <div className="field">
                <div className="field__label-row">
                  <label className="field__label" htmlFor="auth-username">
                    用户名
                  </label>
                  {isRegister ? (
                    <span className="field__hint">
                      {USERNAME_MIN_LENGTH}–{USERNAME_MAX_LENGTH} 位中英文、数字或下划线
                    </span>
                  ) : null}
                </div>
                <input
                  ref={usernameRef}
                  id="auth-username"
                  name="username"
                  type="text"
                  className="input"
                  value={username}
                  onChange={(event) => {
                    setUsername(event.target.value);
                    clearError('username');
                  }}
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder={isRegister ? '给自己起个名字' : '输入用户名'}
                  aria-invalid={Boolean(errors.username)}
                  aria-describedby={errors.username ? 'auth-username-error' : undefined}
                  data-testid="auth-username"
                  disabled={busy}
                />
                {errors.username ? (
                  <p className="field__error" id="auth-username-error" role="alert">
                    {errors.username}
                  </p>
                ) : null}
              </div>

              <div className="field">
                <div className="field__label-row">
                  <label className="field__label" htmlFor="auth-password">
                    密码
                  </label>
                  {isRegister ? (
                    <span className="field__hint">
                      {PASSWORD_MIN_LENGTH} 位以上，同时包含字母和数字
                    </span>
                  ) : null}
                </div>
                <div className="input-affix">
                  <input
                    ref={passwordRef}
                    id="auth-password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    className="input input--with-affix"
                    value={password}
                    onChange={(event) => {
                      setPassword(event.target.value);
                      clearError('password');
                    }}
                    autoComplete={isRegister ? 'new-password' : 'current-password'}
                    placeholder={isRegister ? '设置一个密码' : '输入密码'}
                    aria-invalid={Boolean(errors.password)}
                    aria-describedby={errors.password ? 'auth-password-error' : undefined}
                    data-testid="auth-password"
                    disabled={busy}
                  />
                  <button
                    type="button"
                    className="input-affix__btn"
                    onClick={() => setShowPassword((value) => !value)}
                    aria-label={showPassword ? '隐藏密码' : '显示密码'}
                    aria-pressed={showPassword}
                    tabIndex={-1}
                    data-testid="auth-password-toggle"
                  >
                    {showPassword ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
                  </button>
                </div>
                {errors.password ? (
                  <p className="field__error" id="auth-password-error" role="alert">
                    {errors.password}
                  </p>
                ) : null}
              </div>

              {isRegister ? (
                <div className="field">
                  <label className="field__label" htmlFor="auth-confirm">
                    确认密码
                  </label>
                  <input
                    ref={confirmRef}
                    id="auth-confirm"
                    name="confirm"
                    type={showPassword ? 'text' : 'password'}
                    className="input"
                    value={confirm}
                    onChange={(event) => {
                      setConfirm(event.target.value);
                      clearError('confirm');
                    }}
                    autoComplete="new-password"
                    placeholder="再输入一次密码"
                    aria-invalid={Boolean(errors.confirm)}
                    aria-describedby={errors.confirm ? 'auth-confirm-error' : undefined}
                    data-testid="auth-confirm"
                    disabled={busy}
                  />
                  {errors.confirm ? (
                    <p className="field__error" id="auth-confirm-error" role="alert">
                      {errors.confirm}
                    </p>
                  ) : null}
                </div>
              ) : null}

              {formError ? (
                <div className="form-error auth-error" role="alert" data-testid="auth-error">
                  <AlertCircle size={16} aria-hidden="true" />
                  <span>{formError}</span>
                </div>
              ) : null}

              <button
                type="submit"
                className="btn btn--primary btn--lg auth-submit"
                disabled={busy}
                aria-busy={busy}
                data-testid="auth-submit"
              >
                {busy ? (
                  <span>{isRegister ? '正在为你种树…' : '正在登录…'}</span>
                ) : (
                  <>
                    <span>{isRegister ? '注册并开始' : '登录'}</span>
                    <ArrowRight size={17} aria-hidden="true" />
                  </>
                )}
              </button>

              {intentCreate && isRegister ? (
                <p className="auth-intent">
                  <Lock size={13} aria-hidden="true" />
                  <span>注册后会直接进入「种树」这一步。</span>
                </p>
              ) : null}
            </form>

            <div className="auth-foot">
              <p className="auth-help">
                <Info size={14} aria-hidden="true" />
                <span>忘记密码？把身份确认码发给管理员核对后重置。</span>
              </p>
              <p className="auth-switch">
                {isRegister ? (
                  <>
                    已经有账号了？
                    <button type="button" className="link-btn" onClick={() => switchMode('login')}>
                      直接登录
                    </button>
                  </>
                ) : (
                  <>
                    第一次来？
                    <button type="button" className="link-btn" onClick={() => switchMode('register')}>
                      种一棵我的圣诞树
                    </button>
                  </>
                )}
              </p>
            </div>
          </section>
        </div>
      </main>
      <SiteFooter />
      <RecoveryCodeModal
        open={Boolean(codeNotice)}
        username={codeNotice?.username ?? ''}
        code={codeNotice?.code ?? ''}
        registered={codeNotice?.registered ?? false}
        onContinue={handleCodeContinue}
      />
    </div>
  );
}
