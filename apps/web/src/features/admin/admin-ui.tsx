import type { ReactNode } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  LoaderCircle,
  RefreshCw,
  ShieldCheck,
  Trash,
  TriangleExclamationPoint,
  Undo2,
} from 'lucide-react';
import type { ReportStatus, Role, TreeStatus, UserStatus } from '@gift-tree/core';

export function AdminSpinner({ size = 16, className }: { size?: number; className?: string }) {
  return <LoaderCircle size={size} className={className ? `admin-spin ${className}` : 'admin-spin'} aria-hidden="true" />;
}

/* ------------------------------------------------------------------ */
/* Badges                                                              */
/* ------------------------------------------------------------------ */

export function RoleBadge({ role }: { role: Role }) {
  if (role === 'admin') {
    return (
      <span className="admin-badge admin-badge--gold">
        <ShieldCheck size={12} aria-hidden="true" />
        管理员
      </span>
    );
  }
  return <span className="admin-badge admin-badge--plain">普通用户</span>;
}

export function UserStatusBadge({ status }: { status: UserStatus }) {
  if (status === 'active') {
    return (
      <span className="admin-badge admin-badge--ok">
        <span className="admin-dot" aria-hidden="true" />
        正常
      </span>
    );
  }
  return (
    <span className="admin-badge admin-badge--danger">
      <span className="admin-dot" aria-hidden="true" />
      已停用
    </span>
  );
}

export function TreeStatusBadge({ status }: { status: TreeStatus }) {
  if (status === 'active') {
    return (
      <span className="admin-badge admin-badge--ok">
        <span className="admin-dot" aria-hidden="true" />
        正常
      </span>
    );
  }
  return (
    <span className="admin-badge admin-badge--danger">
      <span className="admin-dot" aria-hidden="true" />
      已屏蔽
    </span>
  );
}

export function ReportStatusBadge({ status }: { status: ReportStatus }) {
  if (status === 'pending') {
    return (
      <span className="admin-badge admin-badge--warn">
        <span className="admin-dot" aria-hidden="true" />
        待处理
      </span>
    );
  }
  if (status === 'dismissed') {
    return (
      <span className="admin-badge admin-badge--neutral">
        <Undo2 size={12} aria-hidden="true" />
        已忽略
      </span>
    );
  }
  return (
    <span className="admin-badge admin-badge--danger">
      <Trash size={12} aria-hidden="true" />
      已删除留言
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Empty / error / stale states                                        */
/* ------------------------------------------------------------------ */

export function AdminEmpty({
  icon,
  title,
  hint,
  action,
}: {
  icon: ReactNode;
  title: string;
  hint?: string;
  action?: ReactNode;
}) {
  return (
    <div className="admin-empty" data-testid="admin-empty">
      <span className="admin-empty-icon" aria-hidden="true">
        {icon}
      </span>
      <p className="admin-empty-title">{title}</p>
      {hint ? <p className="admin-empty-hint">{hint}</p> : null}
      {action ? <div className="admin-empty-action">{action}</div> : null}
    </div>
  );
}

export function AdminErrorState({
  title,
  message,
  onRetry,
  retryTestId,
  testId,
  retryLabel = '重新加载',
}: {
  title: string;
  message: string;
  onRetry: () => void;
  retryTestId: string;
  testId?: string;
  retryLabel?: string;
}) {
  return (
    <div className="admin-error-state" role="alert" data-testid={testId}>
      <span className="admin-error-icon" aria-hidden="true">
        <TriangleExclamationPoint size={24} />
      </span>
      <p className="admin-error-title">{title}</p>
      <p className="admin-error-message">{message}</p>
      <button type="button" className="admin-btn admin-btn--primary" onClick={onRetry} data-testid={retryTestId}>
        <RefreshCw size={15} aria-hidden="true" />
        {retryLabel}
      </button>
    </div>
  );
}

/** Shown above rows when a background refresh fails but stale data is still on screen. */
export function AdminStaleBanner({
  message,
  onRetry,
  retryTestId,
}: {
  message: string;
  onRetry: () => void;
  retryTestId: string;
}) {
  return (
    <div className="admin-stale" role="alert">
      <TriangleExclamationPoint size={16} aria-hidden="true" />
      <p className="admin-stale-text">
        <strong>刷新失败，当前显示的可能不是最新数据。</strong>
        <span>{message}</span>
      </p>
      <button type="button" className="admin-btn admin-btn--outline admin-btn--sm" onClick={onRetry} data-testid={retryTestId}>
        <RefreshCw size={13} aria-hidden="true" />
        重试
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Pagination                                                          */
/* ------------------------------------------------------------------ */

export type PaginationPrefix = 'report' | 'user' | 'tree';

export function AdminPagination({
  total,
  limit,
  offset,
  loading,
  onPrev,
  onNext,
  prefix,
}: {
  total: number;
  limit: number;
  offset: number;
  loading: boolean;
  onPrev: () => void;
  onNext: () => void;
  prefix: PaginationPrefix;
}) {
  const safeLimit = limit > 0 ? limit : 10;
  const page = Math.floor(offset / safeLimit) + 1;
  const pageCount = Math.max(1, Math.ceil(total / safeLimit));
  const hasPrev = offset > 0;
  const hasNext = offset + safeLimit < total;

  return (
    <nav className="admin-pagination" aria-label="分页">
      <p className="admin-pagination-info">
        第 <strong>{page}</strong> / {pageCount} 页<span aria-hidden="true"> · </span>共 {total} 条
      </p>
      <div className="admin-pagination-actions">
        <button
          type="button"
          className="admin-btn admin-btn--outline"
          onClick={onPrev}
          disabled={!hasPrev || loading}
          data-testid={`admin-${prefix}-prev`}
          aria-label="上一页"
        >
          <ChevronLeft size={16} aria-hidden="true" />
          上一页
        </button>
        <button
          type="button"
          className="admin-btn admin-btn--outline"
          onClick={onNext}
          disabled={!hasNext || loading}
          data-testid={`admin-${prefix}-next`}
          aria-label="下一页"
        >
          下一页
          <ChevronRight size={16} aria-hidden="true" />
        </button>
      </div>
    </nav>
  );
}

/* ------------------------------------------------------------------ */
/* Skeletons                                                           */
/* ------------------------------------------------------------------ */

export function AdminReportSkeleton() {
  return (
    <div className="admin-skeleton-list" role="status" aria-live="polite">
      <span className="admin-sr-only">正在加载举报列表…</span>
      {[0, 1, 2].map((item) => (
        <div className="admin-skeleton-card" aria-hidden="true" key={item}>
          <div className="admin-skeleton-row admin-skeleton-row--head">
            <span className="admin-skel admin-skel--pill" />
            <span className="admin-skel admin-skel--pill admin-skel--short" />
            <span className="admin-skel admin-skel--text admin-skel--right" />
          </div>
          <span className="admin-skel admin-skel--block" />
          <span className="admin-skel admin-skel--block admin-skel--block-short" />
          <div className="admin-skeleton-row">
            <span className="admin-skel admin-skel--text admin-skel--third" />
            <span className="admin-skel admin-skel--text admin-skel--third" />
            <span className="admin-skel admin-skel--text admin-skel--third" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function AdminTableSkeleton({ label = '正在加载列表…' }: { label?: string }) {
  return (
    <div className="admin-skeleton-table" role="status" aria-live="polite">
      <span className="admin-sr-only">{label}</span>
      {[0, 1, 2, 3, 4].map((row) => (
        <div className="admin-skeleton-table-row" aria-hidden="true" key={row}>
          <span className="admin-skel admin-skel--text admin-skel--w20" />
          <span className="admin-skel admin-skel--text admin-skel--w25" />
          <span className="admin-skel admin-skel--text admin-skel--w15" />
          <span className="admin-skel admin-skel--text admin-skel--w15" />
          <span className="admin-skel admin-skel--pill admin-skel--w20" />
        </div>
      ))}
    </div>
  );
}
