import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Clock3,
  ExternalLink,
  Flag,
  FlagOff,
  Inbox,
  MessageSquareQuote,
  Trash,
  TriangleExclamationPoint,
  Undo2,
} from 'lucide-react';
import {
  reportReasonLabel,
  type AdminReportListResponse,
  type AdminReportRow,
  type AdminReportUpdateResponse,
} from '@gift-tree/core';
import { ApiError, apiFetch, getErrorMessage } from '../../lib/api';
import { AdminModal } from './AdminModal';
import {
  AdminEmpty,
  AdminErrorState,
  AdminPagination,
  AdminReportSkeleton,
  AdminSpinner,
  AdminStaleBanner,
  ReportStatusBadge,
  TreeStatusBadge,
} from './admin-ui';
import { useAdminList } from './admin-hooks';
import type { AdminTabCommonProps } from './admin-types';
import { buildQuery, formatDateTime } from './admin-utils';

const PAGE_SIZE = 10;

type ReportFilter = 'pending' | 'resolved' | 'all';
type ReportAction = 'dismiss' | 'remove_message';

const FILTERS: ReadonlyArray<{ value: ReportFilter; label: string; testId: string }> = [
  { value: 'pending', label: '待处理', testId: 'admin-report-filter-pending' },
  { value: 'resolved', label: '已处理', testId: 'admin-report-filter-resolved' },
  { value: 'all', label: '全部', testId: 'admin-report-filter-all' },
];

interface ReportsTabProps extends AdminTabCommonProps {
  onPendingCount: (count: number) => void;
}

export function ReportsTab({
  currentUser: _currentUser,
  refreshKey,
  overviewFailed,
  handleAuthFailure,
  pushToast,
  onDataChanged,
  onPendingCount,
}: ReportsTabProps) {
  const [filter, setFilter] = useState<ReportFilter>('pending');
  const [offset, setOffset] = useState(0);
  const [busy, setBusy] = useState<{ id: string; action: ReportAction } | null>(null);
  const busyRef = useRef(false);
  const [confirmRemove, setConfirmRemove] = useState<AdminReportRow | null>(null);

  const { data, setData, loading, error, load } = useAdminList<AdminReportListResponse>(
    (signal) =>
      apiFetch<AdminReportListResponse>(
        `/api/admin/reports${buildQuery({ status: filter, limit: PAGE_SIZE, offset })}`,
        { signal },
      ),
    [filter, offset],
    { handleAuthFailure, refreshKey, fallback: '举报列表加载失败，请稍后重试' },
  );

  const retryTestId = overviewFailed ? 'admin-reports-retry' : 'admin-retry';
  const reports = data?.reports ?? [];

  // Keep the pending badge in the tab strip in sync with the freshest list response.
  useEffect(() => {
    if (data) onPendingCount(data.pendingCount);
  }, [data, onPendingCount]);

  // Step back to the last valid page when a mutation empties the current page.
  useEffect(() => {
    if (!data) return;
    const maxOffset = Math.max(0, Math.ceil(data.total / Math.max(1, data.limit)) - 1) * data.limit;
    if (offset > maxOffset) setOffset(maxOffset);
  }, [data, offset]);

  const changeFilter = (next: ReportFilter) => {
    if (next === filter) return;
    setFilter(next);
    setOffset(0);
  };

  const applyReportUpdate = useCallback(
    (updated: AdminReportRow) => {
      setData((previous) => {
        if (!previous) return previous;
        if (filter === 'pending') {
          return {
            ...previous,
            reports: previous.reports.filter((item) => item.id !== updated.id),
            total: Math.max(0, previous.total - 1),
            pendingCount: Math.max(0, previous.pendingCount - 1),
          };
        }
        return {
          ...previous,
          reports: previous.reports.map((item) => (item.id === updated.id ? updated : item)),
          pendingCount: Math.max(0, previous.pendingCount - 1),
        };
      });
    },
    [filter, setData],
  );

  const runAction = async (report: AdminReportRow, action: ReportAction): Promise<void> => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy({ id: report.id, action });
    try {
      const result = await apiFetch<AdminReportUpdateResponse>(
        `/api/admin/reports/${encodeURIComponent(report.id)}`,
        { method: 'PATCH', body: { action } },
      );
      setConfirmRemove(null);
      applyReportUpdate(result.report);
      pushToast('success', action === 'dismiss' ? '已忽略该举报，留言保留' : '已删除该留言，举报已处理');
      await Promise.all([load({ keepData: true }), onDataChanged()]);
    } catch (caught) {
      setConfirmRemove(null);
      if (handleAuthFailure(caught)) return;

      if (caught instanceof ApiError && (caught.code === 'REPORT_NOT_PENDING' || caught.code === 'REPORT_NOT_FOUND')) {
        pushToast(
          'info',
          caught.code === 'REPORT_NOT_PENDING'
            ? '这条举报已被处理，列表已刷新'
            : '这条举报不存在或所属的树已被删除，列表已刷新',
        );
        await Promise.all([load({ keepData: true }), onDataChanged()]);
        return;
      }

      pushToast(
        'error',
        getErrorMessage(caught, action === 'dismiss' ? '忽略举报失败，请稍后重试' : '删除留言失败，请稍后重试'),
      );
      if (caught instanceof ApiError && caught.status >= 400 && caught.status < 500) {
        await Promise.all([load({ keepData: true }), onDataChanged()]);
      }
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  };

  const renderEmpty = () => {
    if (filter === 'pending') {
      return (
        <AdminEmpty
          icon={<Flag size={26} />}
          title="目前没有待处理的举报"
          hint="树主人举报违规留言后，会出现在这里等待处理。"
          action={
            <button
              type="button"
              className="admin-btn admin-btn--outline"
              onClick={() => changeFilter('resolved')}
              data-testid="admin-empty-clear"
            >
              查看已处理记录
            </button>
          }
        />
      );
    }
    if (filter === 'resolved') {
      return (
        <AdminEmpty
          icon={<Undo2 size={26} />}
          title="还没有已处理的举报"
          hint="忽略举报或删除留言后，处理结果与时间会保留在这里。"
          action={
            <button
              type="button"
              className="admin-btn admin-btn--outline"
              onClick={() => changeFilter(data && data.pendingCount > 0 ? 'pending' : 'all')}
              data-testid="admin-empty-clear"
            >
              {data && data.pendingCount > 0 ? `查看待处理举报（${data.pendingCount}）` : '查看全部举报'}
            </button>
          }
        />
      );
    }
    return (
      <AdminEmpty
        icon={<Inbox size={26} />}
        title="还没有收到举报"
        hint="这里会汇总所有举报记录与处理结果。"
      />
    );
  };

  const isRemoving = busy !== null && confirmRemove !== null && busy.id === confirmRemove.id && busy.action === 'remove_message';

  return (
    <section
      className="admin-panel"
      role="tabpanel"
      id="admin-panel-reports"
      aria-labelledby="admin-tab-reports"
      data-testid="admin-panel-reports"
    >
      <div className="admin-panel-head">
        <div className="admin-panel-heading">
          <h2 className="admin-panel-title">举报处理</h2>
          <p className="admin-panel-desc">
            树主人举报的留言会出现在这里。管理员仅能查看被举报留言的正文，未举报的祝福内容不可见。
          </p>
        </div>
        {data ? (
          <p className="admin-panel-summary" data-testid="admin-report-summary">
            共 <strong>{data.total}</strong> 条<span aria-hidden="true"> · </span>待处理{' '}
            <strong className={data.pendingCount > 0 ? 'is-alert' : undefined}>{data.pendingCount}</strong> 条
            {loading ? (
              <span className="admin-refreshing" role="status">
                <AdminSpinner size={12} /> 刷新中…
              </span>
            ) : null}
          </p>
        ) : null}
      </div>

      <div className="admin-report-filters" role="group" aria-label="举报状态筛选">
        {FILTERS.map((item) => {
          const active = filter === item.value;
          return (
            <button
              key={item.value}
              type="button"
              className={`admin-filter-btn${active ? ' is-active' : ''}`}
              aria-pressed={active}
              onClick={() => changeFilter(item.value)}
              data-testid={item.testId}
            >
              {item.label}
              {item.value === 'pending' ? (
                <span className={`admin-filter-count${data && data.pendingCount > 0 ? ' is-alert' : ''}`}>
                  {data ? data.pendingCount : '…'}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      {!data && loading ? <AdminReportSkeleton /> : null}

      {!data && !loading && error ? (
        <AdminErrorState
          title="举报列表加载失败"
          message={error}
          onRetry={() => void load()}
          retryTestId={retryTestId}
          testId="admin-reports-error"
        />
      ) : null}

      {data ? (
        <>
          {error ? (
            <AdminStaleBanner message={error} onRetry={() => void load({ keepData: true })} retryTestId={retryTestId} />
          ) : null}

          {reports.length === 0 ? (
            data.total > 0 ? (
              <AdminReportSkeleton />
            ) : (
              renderEmpty()
            )
          ) : (
            <>
              <div className="admin-report-list" data-testid="admin-report-list" aria-busy={loading || undefined}>
                {reports.map((report) => (
                  <ReportCard
                    key={report.id}
                    report={report}
                    busy={busy}
                    onDismiss={() => void runAction(report, 'dismiss')}
                    onRemove={() => {
                      if (busyRef.current) return;
                      setConfirmRemove(report);
                    }}
                  />
                ))}
              </div>
              <AdminPagination
                total={data.total}
                limit={data.limit}
                offset={offset}
                loading={loading}
                prefix="report"
                onPrev={() => setOffset(Math.max(0, offset - data.limit))}
                onNext={() => setOffset(offset + data.limit)}
              />
            </>
          )}
        </>
      ) : null}

      {confirmRemove ? (
        <AdminModal
          title="删除这条留言？"
          eyebrow="举报处理"
          tone="danger"
          icon={<Trash size={20} aria-hidden="true" />}
          kind="report-remove"
          description={
            <p>
              删除后，这条留言会从树主人的树页移除，且无法恢复；该留言的其它待处理举报也会一并关闭。
            </p>
          }
          confirmLabel="删除留言"
          confirmBusyLabel="正在删除…"
          busy={isRemoving}
          onConfirm={() => {
            if (confirmRemove) void runAction(confirmRemove, 'remove_message');
          }}
          onCancel={() => {
            if (!busyRef.current) setConfirmRemove(null);
          }}
        >
          <div className="admin-target-card">
            <p className="admin-target-label">
              被举报留言 · {confirmRemove.message.anonymous ? '匿名访客' : confirmRemove.message.displayName}
              {confirmRemove.message.anonymous ? '（匿名）' : '（署名）'}
            </p>
            <blockquote className="admin-target-quote">{confirmRemove.message.content}</blockquote>
            <p className="admin-target-meta">
              所属树：《{confirmRemove.tree.title}》 · 树主人 {confirmRemove.tree.ownerUsername}
            </p>
          </div>
          <p className="admin-modal-note admin-modal-note--danger">
            <TriangleExclamationPoint size={15} aria-hidden="true" />
            <span>此操作不可恢复，请确认该留言确实违反了社区规范。</span>
          </p>
        </AdminModal>
      ) : null}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Report card                                                         */
/* ------------------------------------------------------------------ */

function ReportCard({
  report,
  busy,
  onDismiss,
  onRemove,
}: {
  report: AdminReportRow;
  busy: { id: string; action: ReportAction } | null;
  onDismiss: () => void;
  onRemove: () => void;
}) {
  const isPending = report.status === 'pending';
  const messageDeleted = report.message.status === 'deleted';
  const busyAction = busy?.id === report.id ? busy.action : null;
  const treeHref = `/t/${encodeURIComponent(report.tree.shareCode)}`;
  const resolutionLabel =
    report.status === 'dismissed' ? '已忽略举报，留言保留' : '已删除留言，举报关闭';

  return (
    <article
      className={`admin-report-card${isPending ? ' is-pending' : ' is-resolved'}`}
      data-testid="admin-report-item"
      data-report-id={report.id}
      data-status={report.status}
      data-reason={report.reason}
    >
      <header className="admin-report-head">
        <div className="admin-report-tags">
          <ReportStatusBadge status={report.status} />
          <span className="admin-reason-tag">
            <Flag size={12} aria-hidden="true" />
            {reportReasonLabel(report.reason)}
          </span>
          {!isPending ? <span className="admin-report-resolved-tag">处理结果已记录</span> : null}
        </div>
        <p className="admin-report-time">
          <Clock3 size={13} aria-hidden="true" />
          <span>举报于</span>
          <time dateTime={report.createdAt}>{formatDateTime(report.createdAt)}</time>
        </p>
      </header>

      <div className="admin-report-body">
        <div className="admin-report-main">
          <div className="admin-quote-head">
            <MessageSquareQuote size={14} aria-hidden="true" />
            <span>被举报留言</span>
          </div>
          <blockquote className="admin-quote">{report.message.content}</blockquote>

          {report.detail ? (
            <div className="admin-report-detail">
              <span className="admin-detail-label">举报补充</span>
              <p>{report.detail}</p>
            </div>
          ) : null}

          {!isPending ? (
            <div className="admin-report-resolution">
              <span className="admin-resolution-label">处理结果</span>
              <span className="admin-resolution-value">{resolutionLabel}</span>
              {report.resolvedAt ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span>
                    处理于 <time dateTime={report.resolvedAt}>{formatDateTime(report.resolvedAt)}</time>
                  </span>
                </>
              ) : null}
            </div>
          ) : null}
        </div>

        <dl className="admin-report-meta">
          <div className="admin-meta-row">
            <dt>署名</dt>
            <dd>
              <span>{report.message.anonymous ? '匿名访客' : report.message.displayName}</span>
              <span className={`admin-tag${report.message.anonymous ? ' admin-tag--muted' : ''}`}>
                {report.message.anonymous ? '匿名' : '署名'}
              </span>
            </dd>
          </div>
          <div className="admin-meta-row">
            <dt>留言时间</dt>
            <dd>
              <time dateTime={report.message.createdAt}>{formatDateTime(report.message.createdAt)}</time>
            </dd>
          </div>
          <div className="admin-meta-row">
            <dt>留言状态</dt>
            <dd className={messageDeleted ? 'admin-text-danger' : undefined}>
              {messageDeleted ? '已删除' : '正常展示'}
            </dd>
          </div>
          <div className="admin-meta-row">
            <dt>所属树</dt>
            <dd className="admin-meta-tree">
              <a
                className="admin-tree-ref"
                href={treeHref}
                target="_blank"
                rel="noopener noreferrer"
                title={`在新标签打开《${report.tree.title}》公开页`}
              >
                <span className="admin-tree-ref-title">《{report.tree.title}》</span>
                <code className="admin-share-code">/t/{report.tree.shareCode}</code>
                <ExternalLink size={12} aria-hidden="true" />
              </a>
              <TreeStatusBadge status={report.tree.status} />
            </dd>
          </div>
          <div className="admin-meta-row">
            <dt>树主人</dt>
            <dd>{report.tree.ownerUsername}</dd>
          </div>
          <div className="admin-meta-row">
            <dt>举报人</dt>
            <dd>树主人</dd>
          </div>
        </dl>
      </div>

      {isPending ? (
        <footer className="admin-report-actions">
          <p className="admin-report-hint">忽略仅关闭举报；删除留言会将其从树页移除并关闭该留言的其它待处理举报。</p>
          <div className="admin-report-buttons">
            <button
              type="button"
              className="admin-btn admin-btn--outline"
              onClick={onDismiss}
              disabled={busy !== null}
              data-testid="admin-report-dismiss"
              title="忽略该举报，留言保留"
            >
              {busyAction === 'dismiss' ? (
                <>
                  <AdminSpinner size={14} />
                  处理中…
                </>
              ) : (
                <>
                  <FlagOff size={15} aria-hidden="true" />
                  忽略举报
                </>
              )}
            </button>
            <button
              type="button"
              className="admin-btn admin-btn--danger-ghost"
              onClick={onRemove}
              disabled={busy !== null}
              data-testid="admin-report-remove"
              title="删除被举报的留言"
            >
              {busyAction === 'remove_message' ? (
                <>
                  <AdminSpinner size={14} />
                  处理中…
                </>
              ) : (
                <>
                  <Trash size={15} aria-hidden="true" />
                  删除留言
                </>
              )}
            </button>
          </div>
        </footer>
      ) : null}
    </article>
  );
}
