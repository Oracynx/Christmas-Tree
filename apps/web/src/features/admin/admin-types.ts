import type { SelfUser } from '@gift-tree/core';

export type ToastTone = 'success' | 'error' | 'info';

export type TabKey = 'reports' | 'users' | 'trees';

/** Shared contract every admin tab receives from AdminPage. */
export interface AdminTabCommonProps {
  /** The signed-in administrator (used to hide self-destructive actions). */
  currentUser: SelfUser;
  /** Bumped by the global "刷新数据" button; tabs refresh in place when it changes. */
  refreshKey: number;
  /** True while the overview panel is showing its error state (keeps retry test ids unique). */
  overviewFailed: boolean;
  /** Handles 401 (redirect to login) and 403 (permission toast); returns true when consumed. */
  handleAuthFailure: (error: unknown) => boolean;
  pushToast: (tone: ToastTone, message: string) => void;
  /** Refresh the top overview after a mutation. Never rejects. */
  onDataChanged: () => Promise<void>;
}
