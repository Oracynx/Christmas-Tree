import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  CircleCheck,
  CircleX,
  ExternalLink,
  Flag,
  House,
  Info,
  LockKeyhole,
  LogOut,
  Mail,
  MailOpen,
  MessageCircle,
  RefreshCw,
  ShieldX,
  TreePine,
  TriangleExclamationPoint,
  Users,
  X,
} from 'lucide-react';
import { DEVELOPER_QQ, DEVELOPER_QQ_URL, type AdminOverview, type SelfUser } from '@gift-tree/core';
import { ApiError, apiFetch, getErrorMessage, getMe, isAbortError, logout } from '../../lib/api';
import { AdminMark } from './AdminMark';
import { AdminSpinner } from './admin-ui';
import { ReportsTab } from './ReportsTab';
import { TreesTab } from './TreesTab';
import { UsersTab } from './UsersTab';
import type { AdminTabCommonProps, TabKey, ToastTone } from './admin-types';
import { formatDateTime, usernameInitial } from './admin-utils';
import './admin.css';

const TAB_ORDER: readonly TabKey[] = ['reports', 'users', 'trees'];

const ADMIN_LOGIN_URL = `/login?next=${encodeURIComponent('/admin')}`;

/**
 * Full-page navigation is deliberate for auth transitions: the public shell keeps its own
 * session context, and a hard load guarantees it re-reads `/api/auth/me` after logout or a
 * 401 instead of bouncing back into `/admin` with a stale user.
 */
function redirectToAdminLogin(): void {
  window.location.replace(ADMIN_LOGIN_URL);
}

type AuthState =
  | { phase: 'loading' }
  | { phase: 'redirecting' }
  | { phase: 'error'; message: string }
  | { phase: 'denied'; user: SelfUser }
  | { phase: 'admin'; user: SelfUser };

interface ToastState {
  id: number;
  tone: ToastTone;
  message: string;
}

/* ------------------------------------------------------------------ */
/* AdminPage — auth gate + shell                                       */
/* ------------------------------------------------------------------ */

export default function AdminPage() {
  const navigate = useNavigate();
  const [auth, setAuth] = useState<AuthState>({ phase: 'loading' });
  const [authAttempt, setAuthAttempt] = useState(0);
  const [switching, setSwitching] = useState(false);
  const [switchError, setSwitchError] = useState<string | null>(null);
  const switchRef = useRef(false);

  const isWorkspace = auth.phase === 'admin';

  // The public app uses a dark color scheme; the console workspace is warm paper.
  // Scope the override to this mount and restore it when leaving /admin.
  useEffect(() => {
    const root = document.documentElement;
    const previousScheme = root.style.colorScheme;
    const previousBodyBackground = document.body.style.backgroundColor;
    root.style.colorScheme = isWorkspace ? 'light' : 'dark';
    document.body.style.backgroundColor = isWorkspace ? '#f5f0e4' : '#0b211b';
    return () => {
      root.style.colorScheme = previousScheme;
      document.body.style.backgroundColor = previousBodyBackground;
    };
  }, [isWorkspace]);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setAuth({ phase: 'loading' });

    getMe(controller.signal)
      .then((me) => {
        if (!active) return;
        if (!me.user) {
          setAuth({ phase: 'redirecting' });
          redirectToAdminLogin();
          return;
        }
        if (me.user.role !== 'admin') {
          setAuth({ phase: 'denied', user: me.user });
          return;
        }
        setAuth({ phase: 'admin', user: me.user });
      })
      .catch((caught: unknown) => {
        if (!active || isAbortError(caught)) return;
        setAuth({ phase: 'error', message: getErrorMessage(caught, '暂时无法连接后台，请稍后重试') });
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [authAttempt]);

  const switchAccount = async () => {
    if (switchRef.current) return;
    switchRef.current = true;
    setSwitching(true);
    setSwitchError(null);
    try {
      await logout();
      redirectToAdminLogin();
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 401) {
        redirectToAdminLogin();
        return;
      }
      if (!isAbortError(caught)) {
        setSwitchError(getErrorMessage(caught, '退出登录失败，请稍后重试'));
      }
    } finally {
      switchRef.current = false;
      setSwitching(false);
    }
  };

  if (auth.phase === 'loading' || auth.phase === 'redirecting') {
    return <AdminGateLoading redirecting={auth.phase === 'redirecting'} />;
  }
  if (auth.phase === 'error') {
    return (
      <AdminGateError
        message={auth.message}
        onRetry={() => setAuthAttempt((count) => count + 1)}
        onHome={() => navigate('/')}
      />
    );
  }
  if (auth.phase === 'denied') {
    return (
      <AdminDenied
        user={auth.user}
        switching={switching}
        error={switchError}
        onHome={() => navigate('/')}
        onSwitch={() => void switchAccount()}
      />
    );
  }
  return <AdminWorkspace user={auth.user} />;
}

/* ------------------------------------------------------------------ */
/* Gates: loading / error / denied                                     */
/* ------------------------------------------------------------------ */

function AdminGateLoading({ redirecting }: { redirecting: boolean }) {
  return (
    <div className="admin-gate admin-gate--loading" data-testid="admin-loading" role="status" aria-live="polite">
      <div className="admin-gate-inner">
        <AdminMark size={76} />
        <p className="admin-gate-brand">Christmas Tree</p>
        <p className="admin-gate-sub">管理后台</p>
        <span className="admin-gate-rule" aria-hidden="true" />
        <p className="admin-gate-loading-text">
          <AdminSpinner size={16} />
          {redirecting ? '正在前往登录…' : '正在核对管理权限…'}
        </p>
      </div>
    </div>
  );
}

function AdminGateError({
  message,
  onRetry,
  onHome,
}: {
  message: string;
  onRetry: () => void;
  onHome: () => void;
}) {
  return (
    <div className="admin-gate admin-gate--error" data-testid="admin-auth-error">
      <div className="admin-gate-card">
        <div className="admin-gate-card-brand">
          <AdminMark size={42} />
          <span>
            Christmas Tree <em>管理后台</em>
          </span>
        </div>
        <span className="admin-gate-icon admin-gate-icon--error" aria-hidden="true">
          <TriangleExclamationPoint size={26} />
        </span>
        <h1 className="admin-gate-title">暂时无法进入管理后台</h1>
        <p className="admin-gate-text">{message}</p>
        <p className="admin-gate-text admin-gate-text--muted">
          请检查网络连接后重试；如果问题持续出现，请联系站点维护者。
        </p>
        <div className="admin-gate-actions">
          <button type="button" className="admin-btn admin-btn--primary" onClick={onRetry} data-testid="admin-retry">
            <RefreshCw size={15} aria-hidden="true" />
            重试
          </button>
          <button type="button" className="admin-btn admin-btn--outline" onClick={onHome} data-testid="admin-gate-home">
            <House size={15} aria-hidden="true" />
            返回首页
          </button>
        </div>
      </div>
    </div>
  );
}

function AdminDenied({
  user,
  switching,
  error,
  onHome,
  onSwitch,
}: {
  user: SelfUser;
  switching: boolean;
  error: string | null;
  onHome: () => void;
  onSwitch: () => void;
}) {
  return (
    <div className="admin-gate admin-gate--denied" data-testid="admin-denied">
      <div className="admin-gate-card">
        <div className="admin-gate-card-brand">
          <AdminMark size={42} />
          <span>
            Christmas Tree <em>管理后台</em>
          </span>
        </div>
        <span className="admin-gate-icon" aria-hidden="true">
          <ShieldX size={26} />
        </span>
        <p className="admin-gate-overline">Access Restricted</p>
        <h1 className="admin-gate-title">无管理权限</h1>
        <p className="admin-gate-text">
          当前登录的账号没有管理后台的访问权限。如需处理举报、管理用户或圣诞树，请切换到管理员账号。
        </p>
        <div className="admin-gate-account">
          <span className="admin-avatar" aria-hidden="true">
            {usernameInitial(user.username)}
          </span>
          <div className="admin-gate-account-text">
            <span className="admin-gate-account-label">当前账号</span>
            <span className="admin-gate-account-name">{user.username}</span>
          </div>
          <span className="admin-badge admin-badge--plain">普通用户</span>
        </div>
        {error ? (
          <p className="admin-form-error" role="alert" data-testid="admin-denied-error">
            <TriangleExclamationPoint size={15} aria-hidden="true" />
            <span>{error}</span>
          </p>
        ) : null}
        <div className="admin-gate-actions">
          <button
            type="button"
            className="admin-btn admin-btn--primary"
            onClick={onSwitch}
            disabled={switching}
            data-testid="admin-login-switch"
            aria-busy={switching || undefined}
          >
            {switching ? (
              <>
                <AdminSpinner size={15} />
                正在退出…
              </>
            ) : (
              <>
                <LogOut size={15} aria-hidden="true" />
                切换账号
              </>
            )}
          </button>
          <button type="button" className="admin-btn admin-btn--outline" onClick={onHome} data-testid="admin-denied-home">
            <House size={15} aria-hidden="true" />
            返回首页
          </button>
        </div>
        <p className="admin-gate-foot">
          切换账号会先退出当前登录，再前往管理员登录页；如果你刚被设为管理员，请重新登录后再试。
        </p>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Workspace: header, overview, tabs, panel, footer, toast             */
/* ------------------------------------------------------------------ */

function AdminWorkspace({ user }: { user: SelfUser }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get('tab');
  const activeTab: TabKey = tabParam === 'users' || tabParam === 'trees' ? tabParam : 'reports';

  /* ---------- toast ---------- */
  const [toast, setToast] = useState<ToastState | null>(null);
  const toastSeq = useRef(0);
  const pushToast = useCallback((tone: ToastTone, message: string) => {
    toastSeq.current += 1;
    setToast({ id: toastSeq.current, tone, message });
  }, []);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(
      () => {
        setToast((current) => (current && current.id === toast.id ? null : current));
      },
      toast.tone === 'error' ? 7000 : 5000,
    );
    return () => window.clearTimeout(timer);
  }, [toast]);

  /* ---------- overview ---------- */
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const overviewRef = useRef<AdminOverview | null>(null);
  overviewRef.current = overview;
  const [overviewLoading, setOverviewLoading] = useState(true);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const overviewRequestRef = useRef(0);
  const [pendingCount, setPendingCount] = useState(0);
  const [refreshKey, setRefreshKey] = useState(0);

  const handleAuthFailure = useCallback(
    (caught: unknown): boolean => {
      if (!(caught instanceof ApiError)) return false;
      if (caught.status === 401 || caught.code === 'AUTH_REQUIRED') {
        redirectToAdminLogin();
        return true;
      }
      if (caught.status === 403 || caught.code === 'FORBIDDEN') {
        pushToast('error', caught.message || '当前账号没有管理权限');
        return true;
      }
      return false;
    },
    [pushToast],
  );

  const fetchOverview = useCallback(async (): Promise<void> => {
    const requestId = ++overviewRequestRef.current;
    setOverviewLoading(true);
    if (overviewRef.current === null) setOverviewError(null);
    try {
      const result = await apiFetch<AdminOverview>('/api/admin/overview');
      if (requestId !== overviewRequestRef.current) return;
      overviewRef.current = result;
      setOverview(result);
      setPendingCount(result.reports.pending);
      setOverviewError(null);
      setOverviewLoading(false);
    } catch (caught) {
      if (requestId !== overviewRequestRef.current) return;
      setOverviewLoading(false);
      const isForbidden = caught instanceof ApiError && (caught.status === 403 || caught.code === 'FORBIDDEN');
      if (handleAuthFailure(caught)) {
        if (isForbidden && overviewRef.current === null) {
          setOverviewError('当前账号没有管理权限，请重新登录管理员账号');
        }
        return;
      }
      const message = getErrorMessage(caught, '概览加载失败，请稍后重试');
      if (overviewRef.current !== null) {
        pushToast('error', `概览刷新失败：${message}`);
      } else {
        setOverviewError(message);
      }
    }
  }, [handleAuthFailure, pushToast]);

  useEffect(() => {
    void fetchOverview();
  }, [fetchOverview]);

  const handleRefresh = useCallback(() => {
    setRefreshKey((key) => key + 1);
    void fetchOverview();
  }, [fetchOverview]);

  const handleDataChanged = useCallback(async (): Promise<void> => {
    await fetchOverview();
  }, [fetchOverview]);

  const overviewFailed = overview === null && overviewError !== null;

  /* ---------- header logout ---------- */
  const [loggingOut, setLoggingOut] = useState(false);
  const logoutRef = useRef(false);
  const handleLogout = async () => {
    if (logoutRef.current) return;
    logoutRef.current = true;
    setLoggingOut(true);
    try {
      await logout();
      redirectToAdminLogin();
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 401) {
        redirectToAdminLogin();
        return;
      }
      if (!isAbortError(caught)) pushToast('error', getErrorMessage(caught, '退出登录失败，请稍后重试'));
    } finally {
      logoutRef.current = false;
      setLoggingOut(false);
    }
  };

  /* ---------- tabs (URL-synced: ?tab=users|trees) ---------- */
  const tabRefs = useRef<Record<TabKey, HTMLButtonElement | null>>({ reports: null, users: null, trees: null });
  const activateTab = useCallback(
    (key: TabKey, moveFocus = false) => {
      const next = new URLSearchParams(searchParams);
      if (key === 'reports') next.delete('tab');
      else next.set('tab', key);
      setSearchParams(next, { replace: true });
      if (moveFocus) tabRefs.current[key]?.focus();
    },
    [searchParams, setSearchParams],
  );

  const handleTabKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, key: TabKey) => {
    const index = TAB_ORDER.indexOf(key);
    let next: TabKey | null = null;
    if (event.key === 'ArrowRight') next = TAB_ORDER[(index + 1) % TAB_ORDER.length] ?? null;
    else if (event.key === 'ArrowLeft') next = TAB_ORDER[(index - 1 + TAB_ORDER.length) % TAB_ORDER.length] ?? null;
    else if (event.key === 'Home') next = TAB_ORDER[0] ?? null;
    else if (event.key === 'End') next = TAB_ORDER[TAB_ORDER.length - 1] ?? null;
    if (!next) return;
    event.preventDefault();
    activateTab(next, true);
  };

  const tabs: ReadonlyArray<{ key: TabKey; label: string; icon: ReactNode }> = [
    { key: 'reports', label: '举报处理', icon: <Flag size={16} aria-hidden="true" /> },
    { key: 'users', label: '用户管理', icon: <Users size={16} aria-hidden="true" /> },
    { key: 'trees', label: '圣诞树管理', icon: <TreePine size={16} aria-hidden="true" /> },
  ];

  const tabCommon: AdminTabCommonProps = {
    currentUser: user,
    refreshKey,
    overviewFailed,
    handleAuthFailure,
    pushToast,
    onDataChanged: handleDataChanged,
  };

  const openedShare =
    overview && overview.messages.active > 0
      ? `${Math.min(100, Math.round((overview.messages.opened / overview.messages.active) * 100))}%`
      : null;

  return (
    <div className="admin-page" data-testid="admin-page">
      <header className="admin-header">
        <div className="admin-shell admin-header-inner">
          <div className="admin-brand">
            <AdminMark size={40} />
            <div className="admin-brand-text">
              <span className="admin-brand-name">Christmas Tree</span>
              <span className="admin-brand-sub">管理后台</span>
            </div>
          </div>
          <div className="admin-header-actions">
            <span className="admin-account" title={`当前管理员：${user.username}`}>
              <span className="admin-account-avatar" aria-hidden="true">
                {usernameInitial(user.username)}
              </span>
              <span className="admin-account-text">
                <span className="admin-account-name">{user.username}</span>
                <span className="admin-account-role">管理员</span>
              </span>
            </span>
            <a
              className="admin-header-link"
              href="/"
              target="_blank"
              rel="noopener noreferrer"
              title="在新标签打开前台首页"
              data-testid="admin-view-site"
            >
              <ExternalLink size={15} aria-hidden="true" />
              <span>查看前台</span>
            </a>
            <button
              type="button"
              className="admin-header-logout"
              onClick={() => void handleLogout()}
              disabled={loggingOut}
              data-testid="admin-logout"
              aria-busy={loggingOut || undefined}
            >
              {loggingOut ? <AdminSpinner size={15} /> : <LogOut size={15} aria-hidden="true" />}
              <span>{loggingOut ? '正在退出…' : '退出登录'}</span>
            </button>
          </div>
        </div>
      </header>

      <main className="admin-main" id="main">
        <div className="admin-shell">
          <div className="admin-title-row">
            <div className="admin-title-text">
              <p className="admin-overline">
                <span className="admin-overline-line" aria-hidden="true" />
                Admin Console
              </p>
              <h1 className="admin-title">管理后台</h1>
              <p className="admin-subtitle">
                {overview ? (
                  <>
                    今日巡查 · 服务器时间{' '}
                    <time dateTime={overview.serverTime}>{formatDateTime(overview.serverTime)}</time>
                    <span className="admin-subtitle-dim">（本地时区）</span>
                  </>
                ) : overviewError ? (
                  '今日巡查 · 服务器时间暂不可用'
                ) : (
                  '正在同步服务器时间…'
                )}
              </p>
            </div>
            <div className="admin-title-actions">
              <button
                type="button"
                className="admin-btn admin-btn--outline admin-refresh-btn"
                onClick={handleRefresh}
                disabled={overviewLoading}
                data-testid="admin-refresh"
                aria-busy={overviewLoading || undefined}
              >
                <RefreshCw size={15} className={overviewLoading ? 'admin-spin' : undefined} aria-hidden="true" />
                <span>{overviewLoading ? '刷新中…' : '刷新数据'}</span>
              </button>
            </div>
          </div>

          <section className="admin-overview" aria-label="数据概览" aria-busy={overviewLoading || undefined}>
            {overview ? (
              <div className="admin-stats">
                <StatCard
                  testId="admin-stat-users"
                  icon={<Users size={18} aria-hidden="true" />}
                  label="用户总数"
                  value={overview.users.total}
                  meta={`活跃 ${overview.users.active} · 停用 ${overview.users.disabled} · 管理员 ${overview.users.admins}`}
                />
                <StatCard
                  testId="admin-stat-trees"
                  icon={<TreePine size={18} aria-hidden="true" />}
                  label="圣诞树"
                  value={overview.trees.total}
                  meta={`正常 ${overview.trees.active} · 已屏蔽 ${overview.trees.blocked}`}
                />
                <StatCard
                  testId="admin-stat-messages"
                  icon={<Mail size={18} aria-hidden="true" />}
                  label="有效祝福"
                  value={overview.messages.active}
                  meta={`累计记录 ${overview.messages.total} 条`}
                  hint="有效祝福指未删除的留言；累计记录包含已删除的留言。"
                />
                <StatCard
                  testId="admin-stat-opened"
                  icon={<MailOpen size={18} aria-hidden="true" />}
                  label="已拆开"
                  value={overview.messages.opened}
                  meta={openedShare ? `占有效祝福 ${openedShare}` : '暂无有效祝福'}
                />
                <StatCard
                  testId="admin-stat-pending"
                  icon={<Flag size={18} aria-hidden="true" />}
                  label="待处理举报"
                  value={overview.reports.pending}
                  meta={overview.reports.pending > 0 ? '请尽快处理举报' : '暂无待处理举报'}
                  tone={overview.reports.pending > 0 ? 'alert' : undefined}
                />
              </div>
            ) : overviewError ? (
              <div className="admin-overview-error" role="alert" data-testid="admin-overview-error">
                <span className="admin-overview-error-icon" aria-hidden="true">
                  <TriangleExclamationPoint size={20} />
                </span>
                <div className="admin-overview-error-text">
                  <p className="admin-overview-error-title">概览数据加载失败</p>
                  <p className="admin-overview-error-message">{overviewError}</p>
                </div>
                <button
                  type="button"
                  className="admin-btn admin-btn--outline"
                  onClick={handleRefresh}
                  data-testid="admin-retry"
                >
                  <RefreshCw size={14} aria-hidden="true" />
                  重试
                </button>
              </div>
            ) : (
              <div className="admin-stats" aria-hidden="true">
                {[0, 1, 2, 3, 4].map((item) => (
                  <div className="admin-stat admin-stat--skeleton" key={item}>
                    <span className="admin-skel admin-skel--label" />
                    <span className="admin-skel admin-skel--value" />
                    <span className="admin-skel admin-skel--meta" />
                  </div>
                ))}
              </div>
            )}
          </section>

          <div className="admin-tabs-row">
            <div className="admin-tabs" role="tablist" aria-label="管理后台分区">
              {tabs.map((tab) => {
                const active = activeTab === tab.key;
                return (
                  <button
                    key={tab.key}
                    ref={(node) => {
                      tabRefs.current[tab.key] = node;
                    }}
                    type="button"
                    role="tab"
                    id={`admin-tab-${tab.key}`}
                    aria-selected={active}
                    aria-controls={active ? `admin-panel-${tab.key}` : undefined}
                    tabIndex={active ? 0 : -1}
                    className={`admin-tab${active ? ' is-active' : ''}`}
                    onClick={() => activateTab(tab.key)}
                    onKeyDown={(event) => handleTabKeyDown(event, tab.key)}
                    data-testid={`admin-tab-${tab.key}`}
                  >
                    <span className="admin-tab-icon" aria-hidden="true">
                      {tab.icon}
                    </span>
                    <span className="admin-tab-label">{tab.label}</span>
                    {tab.key === 'reports' ? (
                      <span className={`admin-tab-badge${pendingCount === 0 ? ' is-zero' : ''}`}>
                        <span className="admin-sr-only">待处理 </span>
                        {pendingCount}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
            <p className="admin-tabs-note">时间均为本地时区 · 操作即时生效</p>
          </div>

          <div className="admin-tab-panels">
            {activeTab === 'reports' ? <ReportsTab {...tabCommon} onPendingCount={setPendingCount} /> : null}
            {activeTab === 'users' ? <UsersTab {...tabCommon} /> : null}
            {activeTab === 'trees' ? <TreesTab {...tabCommon} /> : null}
          </div>
        </div>
      </main>

      <footer className="admin-footer">
        <div className="admin-shell admin-footer-inner">
          <div className="admin-footer-brand">
            <AdminMark size={30} />
            <div className="admin-footer-brand-text">
              <span className="admin-footer-name">Christmas Tree</span>
              <span className="admin-footer-tag">把祝福留在时间里</span>
            </div>
          </div>
          <div className="admin-footer-meta">
            <p className="admin-footer-note">
              <LockKeyhole size={14} aria-hidden="true" />
              <span>
                隐私边界：管理员仅能查看被举报留言的正文，未举报的祝福内容不可见。所有操作即时生效，请谨慎处理用户数据。
              </span>
            </p>
            <a
              className="admin-footer-qq"
              href={DEVELOPER_QQ_URL}
              target="_blank"
              rel="noopener noreferrer"
              title="点击联系开发者（QQ）"
              data-testid="admin-developer-qq"
            >
              <MessageCircle size={14} aria-hidden="true" />
              <span>开发者 QQ：{DEVELOPER_QQ}</span>
            </a>
          </div>
        </div>
      </footer>

      <div className="admin-toast-region" aria-live="polite" aria-atomic="true">
        {toast ? (
          <div
            key={toast.id}
            className={`admin-toast admin-toast--${toast.tone}`}
            data-testid="admin-toast"
            data-tone={toast.tone}
            role={toast.tone === 'error' ? 'alert' : 'status'}
          >
            <span className="admin-toast-icon" aria-hidden="true">
              {toast.tone === 'success' ? (
                <CircleCheck size={18} />
              ) : toast.tone === 'error' ? (
                <CircleX size={18} />
              ) : (
                <Info size={18} />
              )}
            </span>
            <p className="admin-toast-message">{toast.message}</p>
            <button
              type="button"
              className="admin-toast-close"
              onClick={() => setToast(null)}
              aria-label="关闭提示"
              data-testid="admin-toast-dismiss"
            >
              <X size={15} aria-hidden="true" />
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Overview stat card                                                  */
/* ------------------------------------------------------------------ */

function StatCard({
  testId,
  icon,
  label,
  value,
  meta,
  tone,
  hint,
}: {
  testId: string;
  icon: ReactNode;
  label: string;
  value: number;
  meta: string;
  tone?: 'alert';
  hint?: string;
}) {
  return (
    <div
      className={`admin-stat${tone === 'alert' ? ' admin-stat--alert' : ''}`}
      data-testid={testId}
      title={hint}
    >
      <div className="admin-stat-top">
        <span className="admin-stat-icon" aria-hidden="true">
          {icon}
        </span>
        <span className="admin-stat-label">{label}</span>
      </div>
      <p className="admin-stat-value">{value}</p>
      <p className="admin-stat-meta">{meta}</p>
    </div>
  );
}
