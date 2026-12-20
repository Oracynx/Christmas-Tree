import { useCallback, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  ChevronDown,
  LogOut,
  MoreHorizontal,
  Pencil,
  Settings,
  Share2,
  ShieldCheck,
  Trash2,
  TreePine,
} from 'lucide-react';
import { Brand } from './Brand';
import { Menu, type MenuAction } from './Menu';
import { AccountSettingsModal } from './AccountSettingsModal';
import { logout as logoutApi, getErrorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useToast } from '../lib/toast';
import { loginHrefFor } from '../lib/navigation';

export interface HeaderOwnerActions {
  onEditTitle: () => void;
  onDeleteTree: () => void;
}

interface SiteHeaderProps {
  /** Renders a share button (tree page). */
  onShare?: () => void;
  /** Renders the tree-owner management menu (tree page, owner only). */
  ownerActions?: HeaderOwnerActions;
  /** testid for the guest login entry (landing uses `landing-login`). */
  loginTestId?: string;
  /** testid for the wrapper around the account menu / guest login entry (tree page uses `tree-account`). */
  accountTestId?: string;
  /** Brand only — used on the login / register page. */
  minimal?: boolean;
}

function initialOf(username: string): string {
  const first = Array.from(username.trim())[0];
  return first ? first.toUpperCase() : '客';
}

export function SiteHeader({
  onShare,
  ownerActions,
  loginTestId = 'header-login',
  accountTestId,
  minimal = false,
}: SiteHeaderProps) {
  const { user, tree, clearSession } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  const nextPath = location.pathname.startsWith('/t/') ? `${location.pathname}${location.search}` : null;
  const loginHref = loginHrefFor(nextPath);

  const handleLogout = useCallback(async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await logoutApi();
      clearSession('logout');
      toast('已退出登录', 'success');
      navigate('/', { replace: true });
    } catch (error) {
      toast(getErrorMessage(error, '退出登录没有成功，请稍后重试'), 'error');
    } finally {
      setLoggingOut(false);
    }
  }, [clearSession, loggingOut, navigate, toast]);

  const accountItems: MenuAction[] = [];
  if (user) {
    if (tree) {
      accountItems.push({
        key: 'my-tree',
        label: '我的圣诞树',
        icon: <TreePine size={16} />,
        to: `/t/${tree.shareCode}`,
        testId: 'account-my-tree',
      });
    } else {
      // Logged-in visitors who have just left a wish on someone else's tree get a
      // clear route to plant their own tree from the account menu too.
      accountItems.push({
        key: 'create-tree',
        label: '种一棵我的圣诞树',
        icon: <TreePine size={16} />,
        to: '/create',
        testId: 'account-create-tree',
      });
    }
    accountItems.push({
      key: 'settings',
      label: '账号设置',
      icon: <Settings size={16} />,
      testId: 'account-settings',
      onSelect: () => setSettingsOpen(true),
    });
    if (user.role === 'admin') {
      accountItems.push({
        key: 'admin',
        label: '管理后台',
        icon: <ShieldCheck size={16} />,
        to: '/admin',
        testId: 'admin-link',
      });
    }
    accountItems.push({
      key: 'logout',
      label: '退出登录',
      icon: <LogOut size={16} />,
      tone: 'danger',
      testId: 'logout-button',
      disabled: loggingOut,
      onSelect: () => {
        void handleLogout();
      },
    });
  }

  const ownerItems: MenuAction[] = [
    {
      key: 'edit-title',
      label: '修改树名',
      icon: <Pencil size={16} />,
      testId: 'edit-title',
      onSelect: () => ownerActions?.onEditTitle(),
    },
    {
      key: 'delete-tree',
      label: '删除我的圣诞树',
      icon: <Trash2 size={16} />,
      tone: 'danger',
      testId: 'delete-tree',
      onSelect: () => ownerActions?.onDeleteTree(),
    },
  ];

  return (
    <header className="site-header">
      <div className="container site-header__inner">
        <Brand />
        <div className="site-header__actions">
          {!minimal && ownerActions ? (
            <Menu
              trigger={<MoreHorizontal size={20} aria-hidden="true" />}
              triggerLabel="树主人菜单"
              triggerTestId="owner-menu"
              triggerClassName="icon-btn icon-btn--ghost"
              items={ownerItems}
              align="end"
              menuTestId="owner-menu-list"
              header={<p className="menu__caption">树主人管理</p>}
            />
          ) : null}
          {!minimal && onShare ? (
            <button
              type="button"
              className="btn btn--ghost btn--sm header-share"
              onClick={onShare}
              data-testid="tree-share"
              aria-label="分享这棵树"
            >
              <Share2 size={16} aria-hidden="true" />
              <span className="header-share__label">分享</span>
            </button>
          ) : null}
          {!minimal ? (
            <div className="header-account" data-testid={accountTestId}>
              {user ? (
                <Menu
                  trigger={
                    <span className="account-trigger">
                      <span className="account-avatar" aria-hidden="true">
                        {initialOf(user.username)}
                      </span>
                      <span className="account-name">{user.username}</span>
                      <ChevronDown size={13} aria-hidden="true" className="account-caret" />
                    </span>
                  }
                  triggerLabel={`账号菜单（${user.username}）`}
                  triggerTestId="account-menu"
                  triggerClassName="account-btn"
                  items={accountItems}
                  align="end"
                  menuTestId="account-menu-list"
                  header={
                    <div className="menu-user">
                      <span className="menu-user__avatar" aria-hidden="true">
                        {initialOf(user.username)}
                      </span>
                      <div className="menu-user__text">
                        <p className="menu-user__name">{user.username}</p>
                        <p className="menu-user__meta">
                          {user.role === 'admin' ? '管理员账号' : '已登录'}
                        </p>
                      </div>
                    </div>
                  }
                />
              ) : (
                <Link
                  to={loginHref}
                  className="btn btn--ghost btn--sm header-login"
                  data-testid={loginTestId}
                >
                  登录
                </Link>
              )}
            </div>
          ) : null}
        </div>
      </div>
      <AccountSettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </header>
  );
}
