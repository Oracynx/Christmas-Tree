import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ChevronDown,
  ExternalLink,
  FunnelX,
  RotateCcw,
  Search,
  SearchX,
  ShieldBan,
  Trash,
  TreePine,
  TriangleExclamationPoint,
  X,
} from 'lucide-react';
import type {
  AdminTreeListResponse,
  AdminTreeRow,
  AdminTreeUpdateResponse,
  TreeStatus,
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
  TreeStatusBadge,
} from './admin-ui';
import { useAdminList } from './admin-hooks';
import type { AdminTabCommonProps } from './admin-types';
import { buildQuery, formatDateTime } from './admin-utils';

const PAGE_SIZE = 10;

type TreeActionKey = 'block' | 'unblock' | 'delete';
type TreeConfirmType = 'block' | 'delete';
type TreeConfirm = { type: TreeConfirmType; tree: AdminTreeRow };

export function TreesTab({
  currentUser: _currentUser,
  refreshKey,
  overviewFailed,
  handleAuthFailure,
  pushToast,
  onDataChanged,
}: AdminTabCommonProps) {
  const [input, setInput] = useState('');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<'all' | TreeStatus>('all');
  const [offset, setOffset] = useState(0);

  const [busy, setBusy] = useState<{ shareCode: string; action: TreeActionKey } | null>(null);
  const busyRef = useRef(false);
  const [confirm, setConfirm] = useState<TreeConfirm | null>(null);

  const { data, loading, error, load } = useAdminList<AdminTreeListResponse>(
    (signal) =>
      apiFetch<AdminTreeListResponse>(
        `/api/admin/trees${buildQuery({
          query,
          status: status === 'all' ? '' : status,
          limit: PAGE_SIZE,
          offset,
        })}`,
        { signal },
      ),
    [query, status, offset],
    { handleAuthFailure, refreshKey, fallback: '圣诞树列表加载失败，请稍后重试' },
  );

  const retryTestId = overviewFailed ? 'admin-trees-retry' : 'admin-retry';
  const trees = data?.trees ?? [];
  const hasActiveFilters = query !== '' || status !== 'all';

  useEffect(() => {
    const trimmed = input.trim();
    if (trimmed === query) return;
    const timer = window.setTimeout(() => {
      setQuery(trimmed);
      setOffset(0);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [input, query]);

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
    setStatus('all');
    setOffset(0);
  };

  const runTreeAction = async (tree: AdminTreeRow, action: TreeActionKey): Promise<void> => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy({ shareCode: tree.shareCode, action });
    try {
      let successMessage: string;
      if (action === 'delete') {
        await apiFetch<{ ok: true }>(`/api/admin/trees/${encodeURIComponent(tree.shareCode)}`, { method: 'DELETE' });
        successMessage = `已永久删除《${tree.title}》及其全部留言、拆开记录与举报`;
      } else {
        const nextStatus = action === 'block' ? 'blocked' : 'active';
        await apiFetch<AdminTreeUpdateResponse>(`/api/admin/trees/${encodeURIComponent(tree.shareCode)}`, {
          method: 'PATCH',
          body: { status: nextStatus },
        });
        successMessage =
          action === 'block'
            ? `已屏蔽《${tree.title}》，树主人与访客均无法访问`
            : `已恢复《${tree.title}》的访问`;
      }
      setConfirm(null);
      pushToast('success', successMessage);
      await Promise.all([load({ keepData: true }), onDataChanged()]);
    } catch (caught) {
      setConfirm(null);
      if (handleAuthFailure(caught)) return;
      const fallback = action === 'delete' ? '删除圣诞树失败，请稍后重试' : '操作没有成功，请稍后重试';
      pushToast('error', getErrorMessage(caught, fallback));
      // TREE_NOT_FOUND means the row is stale: refresh the list and overview.
      if (caught instanceof ApiError && caught.status >= 400 && caught.status < 500) {
        await Promise.all([load({ keepData: true }), onDataChanged()]);
      }
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  };

  const handleConfirm = () => {
    if (!confirm) return;
    const target = confirm;
    if (target.type === 'block') void runTreeAction(target.tree, 'block');
    else void runTreeAction(target.tree, 'delete');
  };

  const renderEmpty = () => {
    if (hasActiveFilters) {
      return (
        <AdminEmpty
          icon={<SearchX size={26} />}
          title="没有找到匹配的圣诞树"
          hint="试试树名、分享码或树主人用户名，或调整状态筛选。"
          action={
            <button type="button" className="admin-btn admin-btn--outline" onClick={clearFilters} data-testid="admin-empty-clear">
              <FunnelX size={14} aria-hidden="true" />
              重置筛选
            </button>
          }
        />
      );
    }
    return <AdminEmpty icon={<TreePine size={26} />} title="还没有圣诞树" hint="用户创建圣诞树后会出现在这里。" />;
  };

  const confirmBusy = busy !== null && confirm !== null && busy.shareCode === confirm.tree.shareCode;

  return (
    <section
      className="admin-panel"
      role="tabpanel"
      id="admin-panel-trees"
      aria-labelledby="admin-tab-trees"
      data-testid="admin-panel-trees"
    >
      <div className="admin-panel-head">
        <div className="admin-panel-heading">
          <h2 className="admin-panel-title">圣诞树管理</h2>
          <p className="admin-panel-desc">
            搜索圣诞树、查看公开页、屏蔽违规树或永久删除。屏蔽后树主人与访客均无法访问，数据保留，可随时恢复。
          </p>
        </div>
        {data ? (
          <p className="admin-panel-summary" data-testid="admin-tree-summary">
            共 <strong>{data.total}</strong> 棵圣诞树
            {loading ? (
              <span className="admin-refreshing" role="status">
                <AdminSpinner size={12} /> 刷新中…
              </span>
            ) : null}
          </p>
        ) : null}
      </div>

      <form className="admin-toolbar admin-toolbar--trees" role="search" aria-label="搜索与筛选圣诞树" onSubmit={applySearch}>
        <div className="admin-search">
          <Search size={16} className="admin-search-icon" aria-hidden="true" />
          <input
            type="search"
            className="admin-input admin-search-input"
            value={input}
            onChange={(event) => setInput(event.target.value)}
            placeholder="搜索树名、分享码或树主人用户名"
            aria-label="按树名、分享码或树主人用户名搜索"
            data-testid="admin-tree-search"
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
              data-testid="admin-tree-search-clear"
            >
              <X size={15} aria-hidden="true" />
            </button>
          ) : null}
        </div>
        <button type="submit" className="admin-btn admin-btn--outline admin-search-submit" data-testid="admin-tree-search-submit">
          <Search size={15} aria-hidden="true" />
          搜索
        </button>
        <label className="admin-select">
          <span className="admin-sr-only">按圣诞树状态筛选</span>
          <select
            value={status}
            onChange={(event) => {
              setStatus(event.target.value as 'all' | TreeStatus);
              setOffset(0);
            }}
            data-testid="admin-tree-status-filter"
          >
            <option value="all">全部状态</option>
            <option value="active">正常</option>
            <option value="blocked">已屏蔽</option>
          </select>
          <ChevronDown size={15} className="admin-select-icon" aria-hidden="true" />
        </label>
        {hasActiveFilters ? (
          <button
            type="button"
            className="admin-btn admin-btn--ghost admin-toolbar-reset"
            onClick={clearFilters}
            data-testid="admin-tree-clear-filters"
          >
            <FunnelX size={14} aria-hidden="true" />
            重置筛选
          </button>
        ) : null}
      </form>

      {!data && loading ? <AdminTableSkeleton label="正在加载圣诞树列表…" /> : null}

      {!data && !loading && error ? (
        <AdminErrorState
          title="圣诞树列表加载失败"
          message={error}
          onRetry={() => void load()}
          retryTestId={retryTestId}
          testId="admin-trees-error"
        />
      ) : null}

      {data ? (
        <>
          {error ? (
            <AdminStaleBanner message={error} onRetry={() => void load({ keepData: true })} retryTestId={retryTestId} />
          ) : null}

          {trees.length === 0 ? (
            data.total > 0 ? (
              <AdminTableSkeleton label="正在加载圣诞树列表…" />
            ) : (
              renderEmpty()
            )
          ) : (
            <>
              <div className="admin-table-wrap">
                <table
                  className="admin-table admin-table--trees"
                  data-testid="admin-tree-list"
                  aria-label="圣诞树列表"
                  aria-busy={loading || undefined}
                >
                  <thead>
                    <tr>
                      <th scope="col">圣诞树</th>
                      <th scope="col">树主人</th>
                      <th scope="col">祝福与举报</th>
                      <th scope="col">揭晓时间</th>
                      <th scope="col">创建时间</th>
                      <th scope="col">状态</th>
                      <th scope="col">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {trees.map((tree) => {
                      const busyAction = busy?.shareCode === tree.shareCode ? busy.action : null;
                      const publicHref = `/t/${encodeURIComponent(tree.shareCode)}`;
                      const ownerIsActive = tree.owner.status === 'active';
                      return (
                        <tr
                          key={tree.shareCode}
                          data-testid="admin-tree-row"
                          data-share-code={tree.shareCode}
                          data-status={tree.status}
                          data-owner={tree.owner.username}
                        >
                          <td className="admin-cell-tree">
                            <div className="admin-tree-cell">
                              <span className="admin-tree-cell-title">{tree.title}</span>
                              <span className="admin-tree-cell-meta">
                                <a
                                  className="admin-share-link"
                                  href={publicHref}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  title={`在新标签打开《${tree.title}》公开页`}
                                  data-testid="admin-tree-share-link"
                                >
                                  <code>/t/{tree.shareCode}</code>
                                  <ExternalLink size={11} aria-hidden="true" />
                                </a>
                                <span className={`admin-badge ${tree.unlocked ? 'admin-badge--gold' : 'admin-badge--neutral'}`}>
                                  {tree.unlocked ? '已解锁' : '未解锁'}
                                </span>
                              </span>
                            </div>
                          </td>
                          <td data-label="树主人" className="admin-cell-owner">
                            <div className="admin-owner">
                              <span className="admin-owner-name">{tree.owner.username}</span>
                              <span className={`admin-badge ${ownerIsActive ? 'admin-badge--ok' : 'admin-badge--danger'}`}>
                                <span className="admin-dot" aria-hidden="true" />
                                账号{ownerIsActive ? '正常' : '已停用'}
                              </span>
                            </div>
                            {!ownerIsActive ? (
                              <p className="admin-owner-note">树主人账号已停用，无法登录或管理该树</p>
                            ) : null}
                          </td>
                          <td data-label="祝福与举报" className="admin-cell-stats">
                            <div className="admin-stat-chips">
                              <span className="admin-mini-stat" title="有效祝福（未删除）">
                                有效 <b>{tree.messageCount}</b>
                              </span>
                              <span className="admin-mini-stat" title="已拆开的祝福">
                                已拆开 <b>{tree.openedCount}</b>
                              </span>
                              <span
                                className={`admin-mini-stat${tree.pendingReports > 0 ? ' is-alert' : ''}`}
                                title={`待处理举报 ${tree.pendingReports} 条`}
                              >
                                待处理举报 <b>{tree.pendingReports}</b>
                              </span>
                            </div>
                          </td>
                          <td data-label="揭晓时间" className="admin-cell-time">
                            <time dateTime={tree.unlockAt}>{formatDateTime(tree.unlockAt)}</time>
                          </td>
                          <td data-label="创建时间" className="admin-cell-time">
                            <time dateTime={tree.createdAt}>{formatDateTime(tree.createdAt)}</time>
                          </td>
                          <td data-label="状态" className="admin-cell-status">
                            <TreeStatusBadge status={tree.status} />
                          </td>
                          <td data-label="操作" className="admin-cell-actions">
                            <div className="admin-row-actions">
                              <a
                                className="admin-btn admin-btn--outline admin-btn--sm admin-tree-link"
                                href={publicHref}
                                target="_blank"
                                rel="noopener noreferrer"
                                title={`在新标签打开《${tree.title}》公开页`}
                                data-testid="admin-tree-link"
                              >
                                <ExternalLink size={13} aria-hidden="true" />
                                查看公开页
                              </a>
                              {tree.status === 'active' ? (
                                <button
                                  type="button"
                                  className="admin-btn admin-btn--danger-ghost admin-btn--sm"
                                  onClick={() => setConfirm({ type: 'block', tree })}
                                  disabled={busy !== null}
                                  data-testid="admin-tree-action-block"
                                  title={`屏蔽《${tree.title}》`}
                                >
                                  {busyAction === 'block' ? (
                                    <>
                                      <AdminSpinner size={13} />
                                      处理中…
                                    </>
                                  ) : (
                                    <>
                                      <ShieldBan size={13} aria-hidden="true" />
                                      屏蔽
                                    </>
                                  )}
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  className="admin-btn admin-btn--outline admin-btn--sm"
                                  onClick={() => void runTreeAction(tree, 'unblock')}
                                  disabled={busy !== null}
                                  data-testid="admin-tree-action-unblock"
                                  title={`恢复《${tree.title}》的访问`}
                                >
                                  {busyAction === 'unblock' ? (
                                    <>
                                      <AdminSpinner size={13} />
                                      处理中…
                                    </>
                                  ) : (
                                    <>
                                      <RotateCcw size={13} aria-hidden="true" />
                                      恢复
                                    </>
                                  )}
                                </button>
                              )}
                              <button
                                type="button"
                                className="admin-btn admin-btn--danger-ghost admin-btn--sm admin-action-delete"
                                onClick={() => setConfirm({ type: 'delete', tree })}
                                disabled={busy !== null}
                                data-testid="admin-tree-action-delete"
                                title={`永久删除《${tree.title}》`}
                              >
                                {busyAction === 'delete' ? (
                                  <>
                                    <AdminSpinner size={13} />
                                    处理中…
                                  </>
                                ) : (
                                  <>
                                    <Trash size={13} aria-hidden="true" />
                                    永久删除
                                  </>
                                )}
                              </button>
                            </div>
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
                prefix="tree"
                onPrev={() => setOffset(Math.max(0, offset - data.limit))}
                onNext={() => setOffset(offset + data.limit)}
              />
            </>
          )}
        </>
      ) : null}

      {confirm ? (
        <TreeConfirmModal
          confirm={confirm}
          busy={confirmBusy}
          onConfirm={handleConfirm}
          onCancel={() => {
            if (!busyRef.current) setConfirm(null);
          }}
        />
      ) : null}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Confirm dialog for block / permanent delete                         */
/* ------------------------------------------------------------------ */

function TreeConfirmModal({
  confirm,
  busy,
  onConfirm,
  onCancel,
}: {
  confirm: TreeConfirm;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { tree, type } = confirm;

  const config =
    type === 'block'
      ? {
          title: '屏蔽这棵圣诞树？',
          eyebrow: '圣诞树管理',
          icon: <ShieldBan size={20} aria-hidden="true" />,
          description:
            '屏蔽后，树主人与访客均无法访问这棵树，也不能再留言或拆开祝福。树上的留言、拆开记录与举报数据都会保留，可以随时恢复。',
          confirmLabel: '屏蔽圣诞树',
          confirmBusyLabel: '正在屏蔽…',
          note: '屏蔽期间，公开分享链接会显示为不可访问；恢复后一切照旧。',
        }
      : {
          title: '永久删除这棵圣诞树？',
          eyebrow: '危险操作',
          icon: <Trash size={20} aria-hidden="true" />,
          description:
            '将永久删除这棵圣诞树及其全部留言、拆开记录与举报，且不可恢复。树主人账号会保留，之后可以重新种树。',
          confirmLabel: '永久删除圣诞树',
          confirmBusyLabel: '正在删除…',
          note:
            (tree.pendingReports > 0
              ? `这棵树还有 ${tree.pendingReports} 条待处理举报，删除后会一并清除。`
              : '') + '此操作不可恢复，请确认已核实违规情况。',
        };

  return (
    <AdminModal
      title={config.title}
      eyebrow={config.eyebrow}
      tone="danger"
      icon={config.icon}
      kind={`tree-${type}`}
      description={<p>{config.description}</p>}
      confirmLabel={config.confirmLabel}
      confirmBusyLabel={config.confirmBusyLabel}
      busy={busy}
      onConfirm={onConfirm}
      onCancel={onCancel}
    >
      <div className="admin-target-card">
        <div className="admin-target-tree">
          <span className="admin-target-tree-title">《{tree.title}》</span>
          <span className="admin-target-badges">
            <TreeStatusBadge status={tree.status} />
            <span className={`admin-badge ${tree.unlocked ? 'admin-badge--gold' : 'admin-badge--neutral'}`}>
              {tree.unlocked ? '已解锁' : '未解锁'}
            </span>
          </span>
        </div>
        <p className="admin-target-meta">
          <code className="admin-share-code">/t/{tree.shareCode}</code>
          <span aria-hidden="true"> · </span>
          树主人 {tree.owner.username}（账号{tree.owner.status === 'active' ? '正常' : '已停用'}）
        </p>
        <p className="admin-target-meta">
          有效祝福 {tree.messageCount} 条<span aria-hidden="true"> · </span>已拆开 {tree.openedCount} 条
          <span aria-hidden="true"> · </span>待处理举报 {tree.pendingReports} 条
        </p>
      </div>
      <p className="admin-modal-note admin-modal-note--danger">
        <TriangleExclamationPoint size={15} aria-hidden="true" />
        <span>{config.note}</span>
      </p>
    </AdminModal>
  );
}
