import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Ban,
  ChevronDown,
  ExternalLink,
  FunnelX,
  LockKeyhole,
  Search,
  ShieldCheck,
  ShieldOff,
  Trash,
  TriangleExclamationPoint,
  UserSearch,
  Users,
  X,
} from 'lucide-react';
import type {
  AdminUserListResponse,
  AdminUserRow,
  AdminUserUpdateResponse,
  Role,
  UserStatus,
} from '@gift-tree/core';
import { ApiError, apiFetch, getErrorMessage } from '../../lib/api';
import { AdminModal } from './AdminModal';
import {
  AdminEmpty,
  AdminErrorState,
  AdminPagination,
  AdminSpinner,
  AdminStaleBanner,
  AdminTableSkeleton,
  RoleBadge,
  TreeStatusBadge,
  UserStatusBadge,
} from './admin-ui';
import { useAdminList } from './admin-hooks';
import type { AdminTabCommonProps } from './admin-types';
import { buildQuery, formatDateTime, usernameInitial } from './admin-utils';
import { ResetPasswordModal } from './ResetPasswordModal';

const PAGE_SIZE = 10;

type UserActionKey = 'disable' | 'enable' | 'promote' | 'demote' | 'delete';
type UserConfirmType = 'disable' | 'demote' | 'delete';
type UserConfirm = { type: UserConfirmType; user: AdminUserRow };

export function UsersTab({
  currentUser,
  refreshKey,
  overviewFailed,
  handleAuthFailure,
  pushToast,
  onDataChanged,
}: AdminTabCommonProps) {
  const [input, setInput] = useState('');
  const [query, setQuery] = useState('');
  const [role, setRole] = useState<'all' | Role>('all');
  const [status, setStatus] = useState<'all' | UserStatus>('all');
  const [offset, setOffset] = useState(0);

  const [busy, setBusy] = useState<{ id: string; action: UserActionKey } | null>(null);
  const busyRef = useRef(false);
  const [confirm, setConfirm] = useState<UserConfirm | null>(null);
  const [passwordUser, setPasswordUser] = useState<AdminUserRow | null>(null);

  const { data, loading, error, load } = useAdminList<AdminUserListResponse>(
    (signal) =>
      apiFetch<AdminUserListResponse>(
        `/api/admin/users${buildQuery({
          query,
          role: role === 'all' ? '' : role,
          status: status === 'all' ? '' : status,
          limit: PAGE_SIZE,
          offset,
        })}`,
        { signal },
      ),
    [query, role, status, offset],
    { handleAuthFailure, refreshKey, fallback: '用户列表加载失败，请稍后重试' },
  );

  const retryTestId = overviewFailed ? 'admin-users-retry' : 'admin-retry';
  const users = data?.users ?? [];
  const hasActiveFilters = query !== '' || role !== 'all' || status !== 'all';

  // Debounced search (300ms); Enter / the search button apply immediately.
  useEffect(() => {
    const trimmed = input.trim();
    if (trimmed === query) return;
    const timer = window.setTimeout(() => {
      setQuery(trimmed);
      setOffset(0);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [input, query]);

  // Step back to the last valid page when a mutation shortens the list.
  useEffect(() => {
    if (!data) return;
    const maxOffset = Math.max(0, Math.ceil(data.total / Math.max(1, data.limit)) - 1) * data.limit;
    if (offset > maxOffset) setOffset(maxOffset);
  }, [data, offset]);

  const applySearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setQuery(input.trim());
    setOffset(0);
  };

  const clearSearch = () => {
    setInput('');
    setQuery('');
    setOffset(0);
  };

  const clearFilters = () => {
    setInput('');
    setQuery('');
    setRole('all');
    setStatus('all');
    setOffset(0);
  };

  const runUserAction = async (user: AdminUserRow, action: UserActionKey): Promise<void> => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy({ id: user.id, action });
    try {
      let successMessage: string;
      if (action === 'delete') {
        await apiFetch<{ ok: true }>(`/api/admin/users/${encodeURIComponent(user.id)}`, { method: 'DELETE' });
        successMessage = `已永久删除账号 ${user.username}`;
      } else {
        const body =
          action === 'disable'
            ? { status: 'disabled' }
            : action === 'enable'
              ? { status: 'active' }
              : action === 'promote'
                ? { role: 'admin' }
                : { role: 'user' };
        await apiFetch<AdminUserUpdateResponse>(`/api/admin/users/${encodeURIComponent(user.id)}`, {
          method: 'PATCH',
          body,
        });
        successMessage =
          action === 'disable'
            ? `已禁用账号 ${user.username}，其登录会话已失效`
            : action === 'enable'
              ? `已启用账号 ${user.username}`
              : action === 'promote'
                ? `已将 ${user.username} 设为管理员`
                : `已取消 ${user.username} 的管理员身份，其会话已失效`;
      }
      setConfirm(null);
      pushToast('success', successMessage);
      await Promise.all([load({ keepData: true }), onDataChanged()]);
    } catch (caught) {
      setConfirm(null);
      if (handleAuthFailure(caught)) return;
      const fallback = action === 'delete' ? '删除账号失败，请稍后重试' : '操作没有成功，请稍后重试';
      pushToast('error', getErrorMessage(caught, fallback));
      // USER_NOT_FOUND / LAST_ADMIN / CANNOT_MODIFY_SELF mean the list is stale: refresh it.
      if (caught instanceof ApiError && caught.status >= 400 && caught.status < 500) {
        await Promise.all([load({ keepData: true }), onDataChanged()]);
      }
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  };

  const openPassword = (user: AdminUserRow) => {
    if (busyRef.current) return;
    setPasswordUser(user);
  };

  const handlePasswordSuccess = async (user: AdminUserRow) => {
    setPasswordUser(null);
    pushToast('success', `已重置 ${user.username} 的密码，旧会话已失效`);
    await Promise.all([load({ keepData: true }), onDataChanged()]);
  };

  const handlePasswordError = (caught: unknown): boolean => {
    if (handleAuthFailure(caught)) {
      setPasswordUser(null);
      return true;
    }
    if (caught instanceof ApiError && (caught.code === 'USER_NOT_FOUND' || caught.code === 'CANNOT_RESET_SELF')) {
      setPasswordUser(null);
      pushToast('error', caught.message);
      void Promise.all([load({ keepData: true }), onDataChanged()]);
      return true;
    }
    return false;
  };

  const handleConfirm = () => {
    if (!confirm) return;
    const target = confirm;
    if (target.type === 'disable') void runUserAction(target.user, 'disable');
    else if (target.type === 'demote') void runUserAction(target.user, 'demote');
    else void runUserAction(target.user, 'delete');
  };

  const renderEmpty = () => {
    if (hasActiveFilters) {
      return (
        <AdminEmpty
          icon={<UserSearch size={26} />}
          title="没有找到匹配的用户"
          hint="试试更换用户名关键词，或调整角色与状态筛选。"
          action={
            <button type="button" className="admin-btn admin-btn--outline" onClick={clearFilters} data-testid="admin-empty-clear">
              <FunnelX size={14} aria-hidden="true" />
              重置筛选
            </button>
          }
        />
      );
    }
    return <AdminEmpty icon={<Users size={26} />} title="还没有用户" hint="新用户注册后会出现在这里。" />;
  };

  const confirmBusy = busy !== null && confirm !== null && busy.id === confirm.user.id;

  return (
    <section
      className="admin-panel"
      role="tabpanel"
      id="admin-panel-users"
      aria-labelledby="admin-tab-users"
      data-testid="admin-panel-users"
    >
      <div className="admin-panel-head">
        <div className="admin-panel-heading">
          <h2 className="admin-panel-title">用户管理</h2>
          <p className="admin-panel-desc">
            搜索账号或身份确认码、停用或启用、重置密码、调整角色或永久删除。用户忘记密码时，先核对身份确认码再重置。当前登录的管理员账号不可在此停用、降级或删除。
          </p>
        </div>
        {data ? (
          <p className="admin-panel-summary" data-testid="admin-user-summary">
            共 <strong>{data.total}</strong> 位用户
            {loading ? (
              <span className="admin-refreshing" role="status">
                <AdminSpinner size={12} /> 刷新中…
              </span>
            ) : null}
          </p>
        ) : null}
      </div>

      <form className="admin-toolbar" role="search" aria-label="搜索与筛选用户" onSubmit={applySearch}>
        <div className="admin-search">
          <Search size={16} className="admin-search-icon" aria-hidden="true" />
          <input
            type="search"
            className="admin-input admin-search-input"
            value={input}
            onChange={(event) => setInput(event.target.value)}
            placeholder="搜索用户名 / 身份确认码"
            aria-label="按用户名或身份确认码搜索"
            data-testid="admin-user-search"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            enterKeyHint="search"
          />
          {input !== '' ? (
            <button
              type="button"
              className="admin-search-clear"
              onClick={clearSearch}
              aria-label="清除搜索内容"
              data-testid="admin-user-search-clear"
            >
              <X size={15} aria-hidden="true" />
            </button>
          ) : null}
        </div>
        <button type="submit" className="admin-btn admin-btn--outline admin-search-submit" data-testid="admin-user-search-submit">
          <Search size={15} aria-hidden="true" />
          搜索
        </button>
        <label className="admin-select">
          <span className="admin-sr-only">按角色筛选</span>
          <select
            value={role}
            onChange={(event) => {
              setRole(event.target.value as 'all' | Role);
              setOffset(0);
            }}
            data-testid="admin-user-role-filter"
          >
            <option value="all">全部角色</option>
            <option value="user">普通用户</option>
            <option value="admin">管理员</option>
          </select>
          <ChevronDown size={15} className="admin-select-icon" aria-hidden="true" />
        </label>
        <label className="admin-select">
          <span className="admin-sr-only">按账号状态筛选</span>
          <select
            value={status}
            onChange={(event) => {
              setStatus(event.target.value as 'all' | UserStatus);
              setOffset(0);
            }}
            data-testid="admin-user-status-filter"
          >
            <option value="all">全部状态</option>
            <option value="active">正常</option>
            <option value="disabled">已停用</option>
          </select>
          <ChevronDown size={15} className="admin-select-icon" aria-hidden="true" />
        </label>
        {hasActiveFilters ? (
          <button
            type="button"
            className="admin-btn admin-btn--ghost admin-toolbar-reset"
            onClick={clearFilters}
            data-testid="admin-user-clear-filters"
          >
            <FunnelX size={14} aria-hidden="true" />
            重置筛选
          </button>
        ) : null}
      </form>

      {!data && loading ? <AdminTableSkeleton label="正在加载用户列表…" /> : null}

      {!data && !loading && error ? (
        <AdminErrorState
          title="用户列表加载失败"
          message={error}
          onRetry={() => void load()}
          retryTestId={retryTestId}
          testId="admin-users-error"
        />
      ) : null}

      {data ? (
        <>
          {error ? (
            <AdminStaleBanner message={error} onRetry={() => void load({ keepData: true })} retryTestId={retryTestId} />
          ) : null}

          {users.length === 0 ? (
            data.total > 0 ? (
              <AdminTableSkeleton label="正在加载用户列表…" />
            ) : (
              renderEmpty()
            )
          ) : (
            <>
              <div className="admin-table-wrap">
                <table
                  className="admin-table admin-table--users"
                  data-testid="admin-user-list"
                  aria-label="用户列表"
                  aria-busy={loading || undefined}
                >
                  <thead>
                    <tr>
                      <th scope="col">用户</th>
                      <th scope="col">圣诞树</th>
                      <th scope="col">创建时间</th>
                      <th scope="col">最近登录</th>
                      <th scope="col">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {users.map((user) => {
                      const isSelf = user.id === currentUser.id;
                      const busyAction = busy?.id === user.id ? busy.action : null;
                      return (
                        <tr
                          key={user.id}
                          data-testid="admin-user-row"
                          data-user-id={user.id}
                          data-username={user.username}
                          data-role={user.role}
                          data-status={user.status}
                        >
                          <td className="admin-cell-user">
                            <div className="admin-user-identity">
                              <span className="admin-avatar" aria-hidden="true">
                                {usernameInitial(user.username)}
                              </span>
                              <div className="admin-user-name-wrap">
                                <span className="admin-username">{user.username}</span>
                                <span className="admin-badge-row">
                                  <RoleBadge role={user.role} />
                                  <UserStatusBadge status={user.status} />
                                  {isSelf ? <span className="admin-badge admin-badge--self">当前账号</span> : null}
                                </span>
                                <span
                                  className="admin-recovery-line"
                                  title="用户忘记密码时，用这串身份确认码与本人核对后再重置密码"
                                >
                                  <span className="admin-recovery-label">
                                    <ShieldCheck size={11} aria-hidden="true" />
                                    <span>身份确认码</span>
                                  </span>
                                  <code className="admin-recovery-code" data-testid="admin-user-recovery-code">
                                    {user.recoveryCode}
                                  </code>
                                </span>
                              </div>
                            </div>
                          </td>
                          <td data-label="圣诞树" className="admin-cell-tree">
                            {user.tree ? (
                              <div className="admin-tree-cell">
                                <span className="admin-tree-cell-title">{user.tree.title}</span>
                                <span className="admin-tree-cell-meta">
                                  <a
                                    className="admin-share-link"
                                    href={`/t/${encodeURIComponent(user.tree.shareCode)}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    title={`在新标签打开《${user.tree.title}》公开页`}
                                    data-testid="admin-user-tree-link"
                                  >
                                    <code>/t/{user.tree.shareCode}</code>
                                    <ExternalLink size={11} aria-hidden="true" />
                                  </a>
                                  <TreeStatusBadge status={user.tree.status} />
                                </span>
                                <span className="admin-tree-cell-stats">
                                  有效祝福 <b>{user.tree.messageCount}</b>
                                  <span aria-hidden="true"> · </span>
                                  已拆开 <b>{user.tree.openedCount}</b>
                                </span>
                              </div>
                            ) : (
                              <span className="admin-muted">未种树</span>
                            )}
                          </td>
                          <td data-label="创建时间" className="admin-cell-time">
                            <time dateTime={user.createdAt}>{formatDateTime(user.createdAt)}</time>
                          </td>
                          <td data-label="最近登录" className="admin-cell-time">
                            {user.lastLoginAt ? (
                              <time dateTime={user.lastLoginAt}>{formatDateTime(user.lastLoginAt)}</time>
                            ) : (
                              <span className="admin-muted">从未登录</span>
                            )}
                          </td>
                          <td data-label="操作" className="admin-cell-actions">
                            {isSelf ? (
                              <p className="admin-self-hint">
                                <LockKeyhole size={13} aria-hidden="true" />
                                <span>当前账号：请在账号设置中修改密码；不可在此停用、降级或删除。</span>
                              </p>
                            ) : (
                              <div className="admin-row-actions">
                                {user.status === 'active' ? (
                                  <button
                                    type="button"
                                    className="admin-btn admin-btn--danger-ghost admin-btn--sm"
                                    onClick={() => setConfirm({ type: 'disable', user })}
                                    disabled={busy !== null}
                                    data-testid="admin-user-action-disable"
                                    title={`停用账号 ${user.username}`}
                                  >
                                    {busyAction === 'disable' ? (
                                      <>
                                        <AdminSpinner size={13} />
                                        处理中…
                                      </>
                                    ) : (
                                      '禁用'
                                    )}
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    className="admin-btn admin-btn--outline admin-btn--sm"
                                    onClick={() => void runUserAction(user, 'enable')}
                                    disabled={busy !== null}
                                    data-testid="admin-user-action-enable"
                                    title={`启用账号 ${user.username}`}
                                  >
                                    {busyAction === 'enable' ? (
                                      <>
                                        <AdminSpinner size={13} />
                                        处理中…
                                      </>
                                    ) : (
                                      '启用'
                                    )}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className="admin-btn admin-btn--outline admin-btn--sm"
                                  onClick={() => openPassword(user)}
                                  disabled={busy !== null}
                                  data-testid="admin-user-action-reset"
                                  title={`重置 ${user.username} 的密码`}
                                >
                                  重置密码
                                </button>
                                {user.role === 'admin' ? (
                                  <button
                                    type="button"
                                    className="admin-btn admin-btn--danger-ghost admin-btn--sm"
                                    onClick={() => setConfirm({ type: 'demote', user })}
                                    disabled={busy !== null}
                                    data-testid="admin-user-action-role"
                                    data-action="demote"
                                    title={`取消 ${user.username} 的管理员身份`}
                                  >
                                    {busyAction === 'demote' ? (
                                      <>
                                        <AdminSpinner size={13} />
                                        处理中…
                                      </>
                                    ) : (
                                      '取消管理员'
                                    )}
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    className="admin-btn admin-btn--outline admin-btn--sm"
                                    onClick={() => void runUserAction(user, 'promote')}
                                    disabled={busy !== null}
                                    data-testid="admin-user-action-role"
                                    data-action="promote"
                                    title={`将 ${user.username} 设为管理员`}
                                  >
                                    {busyAction === 'promote' ? (
                                      <>
                                        <AdminSpinner size={13} />
                                        处理中…
                                      </>
                                    ) : (
                                      '设为管理员'
                                    )}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className="admin-btn admin-btn--danger-ghost admin-btn--sm admin-action-delete"
                                  onClick={() => setConfirm({ type: 'delete', user })}
                                  disabled={busy !== null}
                                  data-testid="admin-user-action-delete"
                                  title={`永久删除账号 ${user.username}`}
                                >
                                  {busyAction === 'delete' ? (
                                    <>
                                      <AdminSpinner size={13} />
                                      处理中…
                                    </>
                                  ) : (
                                    '删除'
                                  )}
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <AdminPagination
                total={data.total}
                limit={data.limit}
                offset={offset}
                loading={loading}
                prefix="user"
                onPrev={() => setOffset(Math.max(0, offset - data.limit))}
                onNext={() => setOffset(offset + data.limit)}
              />
            </>
          )}
        </>
      ) : null}

      {confirm ? (
        <UserConfirmModal
          confirm={confirm}
          busy={confirmBusy}
          onConfirm={handleConfirm}
          onCancel={() => {
            if (!busyRef.current) setConfirm(null);
          }}
        />
      ) : null}

      {passwordUser ? (
        <ResetPasswordModal
          user={passwordUser}
          onClose={() => {
            if (!busyRef.current) setPasswordUser(null);
          }}
          onSuccess={handlePasswordSuccess}
          onError={handlePasswordError}
        />
      ) : null}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Confirm dialog for disable / demote / delete                        */
/* ------------------------------------------------------------------ */

function UserConfirmModal({
  confirm,
  busy,
  onConfirm,
  onCancel,
}: {
  confirm: UserConfirm;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { user, type } = confirm;

  const config =
    type === 'disable'
      ? {
          title: '禁用这个账号？',
          eyebrow: '账号管理',
          icon: <Ban size={20} aria-hidden="true" />,
          description:
            '禁用后，该用户会立即退出所有登录会话并无法再登录。其圣诞树不会被自动隐藏；如需隐藏，请到「圣诞树管理」中屏蔽或删除。',
          confirmLabel: '禁用账号',
          confirmBusyLabel: '正在禁用…',
          note: '禁用只影响登录，不会删除任何数据；之后可随时重新启用。',
        }
      : type === 'demote'
        ? {
            title: '取消管理员身份？',
            eyebrow: '权限变更',
            icon: <ShieldOff size={20} aria-hidden="true" />,
            description:
              '取消后，该用户将无法进入管理后台，其现有登录会话会立即失效，需要重新登录。',
            confirmLabel: '取消管理员',
            confirmBusyLabel: '正在取消…',
            note: '请确认仍有其他可用的管理员来处理举报与用户管理；若该账号是最后一名可用管理员，系统会拒绝此操作。',
          }
        : {
            title: '永久删除这个账号？',
            eyebrow: '危险操作',
            icon: <Trash size={20} aria-hidden="true" />,
            description:
              '将永久删除该账号及其圣诞树、树上的全部留言、拆开记录与举报。该用户在别人树上发出的留言会保留，展示昵称不变。此操作不可恢复。',
            confirmLabel: '永久删除账号',
            confirmBusyLabel: '正在删除…',
            note: user.role === 'admin'
              ? '该账号拥有管理员权限；若删除后不再有可用管理员，系统会拒绝此操作。删除后无法找回账号或数据。'
              : '删除后无法找回账号或数据；请确认已核实相关情况。',
          };

  return (
    <AdminModal
      title={config.title}
      eyebrow={config.eyebrow}
      tone="danger"
      icon={config.icon}
      kind={`user-${type}`}
      description={<p>{config.description}</p>}
      confirmLabel={config.confirmLabel}
      confirmBusyLabel={config.confirmBusyLabel}
      busy={busy}
      onConfirm={onConfirm}
      onCancel={onCancel}
    >
      <div className="admin-target-card">
        <div className="admin-target-user">
          <span className="admin-avatar admin-avatar--sm" aria-hidden="true">
            {usernameInitial(user.username)}
          </span>
          <div className="admin-target-user-text">
            <span className="admin-target-name">{user.username}</span>
            <span className="admin-target-badges">
              <RoleBadge role={user.role} />
              <UserStatusBadge status={user.status} />
            </span>
          </div>
        </div>
        {type === 'delete' ? (
          <p className="admin-target-meta">
            {user.tree
              ? `将同时永久删除其圣诞树《${user.tree.title}》及树上全部留言、拆开记录与举报。`
              : '该账号当前没有圣诞树。'}
          </p>
        ) : type === 'disable' ? (
          <p className="admin-target-meta">
            {user.tree
              ? `其圣诞树《${user.tree.title}》不会被自动隐藏；如需隐藏，请到圣诞树管理中屏蔽或删除。`
              : '该账号当前没有圣诞树。'}
          </p>
        ) : (
          <p className="admin-target-meta">该用户当前可进入管理后台，处理举报、用户与圣诞树。</p>
        )}
      </div>
      <p className="admin-modal-note admin-modal-note--danger">
        <TriangleExclamationPoint size={15} aria-hidden="true" />
        <span>{config.note}</span>
      </p>
    </AdminModal>
  );
}
