import type { OrnamentColor, OrnamentShape, ReportReason } from './constants.js';

export type Role = 'user' | 'admin';
export type UserStatus = 'active' | 'disabled';
export type TreeStatus = 'active' | 'blocked';
export type MessageStatus = 'active' | 'deleted';
export type ReportStatus = 'pending' | 'dismissed' | 'actioned';
export type ReportAction = 'dismiss' | 'remove_message';

/** The authenticated account, safe to return to its owner. */
export interface SelfUser {
  id: string;
  username: string;
  role: Role;
  createdAt: string;
  /**
   * Persistent identity-confirmation code shown after register/login and to admins.
   * It is NOT a login credential; admins use it to verify identity before resetting a password.
   */
  recoveryCode: string;
}

/** A short reference to a tree, safe to return to anyone who may know the tree. */
export interface TreeSummary {
  shareCode: string;
  title: string;
  unlockAt: string;
  status: TreeStatus;
}

export interface MeResponse {
  user: SelfUser | null;
  tree: TreeSummary | null;
}

export interface AuthResponse {
  user: SelfUser;
  tree: TreeSummary | null;
}

/** Geometry and decoration of an ornament. x / y are percentages (0-100) of the tree stage. */
export interface OrnamentBase {
  id: string;
  shape: OrnamentShape;
  color: OrnamentColor;
  x: number;
  y: number;
  rotation: number;
  scale: number;
}

/**
 * Public ornament metadata. Owner-only fields (`opened`, `openedAt`, `reportPending`)
 * are omitted for visitors.
 */
export interface OrnamentView extends OrnamentBase {
  opened?: boolean;
  openedAt?: string | null;
  reportPending?: boolean;
}

export interface OwnerView {
  openedCount: number;
  allOpened: boolean;
}

export interface TreeView {
  shareCode: string;
  title: string;
  /** Public owner username, shown on the tree page and in the exported wish book. */
  ownerUsername: string;
  unlockAt: string;
  createdAt: string;
  unlocked: boolean;
  messageCount: number;
  ornaments: OrnamentView[];
  /** Present only when the caller is the tree owner. */
  ownerView: OwnerView | null;
}

export interface TreeViewer {
  isOwner: boolean;
  isAdmin: boolean;
  loggedIn: boolean;
  canSend: boolean;
  canOpen: boolean;
}

export interface TreeDetailResponse {
  serverTime: string;
  tree: TreeView;
  viewer: TreeViewer;
}

export interface OpenedMessageView {
  id: string;
  content: string;
  displayName: string;
  anonymous: boolean;
  createdAt: string;
  openedAt: string;
  ornament: OrnamentBase;
  reportPending: boolean;
}

export interface OpenMessageResponse {
  message: OpenedMessageView;
  openedAt: string;
  openedCount: number;
  messageCount: number;
  allOpened: boolean;
}

export interface CollectionResponse {
  messages: OpenedMessageView[];
  openedCount: number;
  messageCount: number;
  allOpened: boolean;
}

export interface CreateMessageResponse {
  ornament: OrnamentBase;
  messageCount: number;
  duplicate: boolean;
}

export interface CreateTreeRequest {
  title: string;
  unlockAt: string;
}

export interface UpdateTreeRequest {
  title: string;
}

export interface DeleteTreeRequest {
  confirmTitle: string;
}

export interface ReportMessageRequest {
  reason: ReportReason;
  detail?: string;
}

export interface ReportMessageResponse {
  reportId: string;
  alreadyReported: boolean;
  reportPending: boolean;
}

export interface DeleteMessageResponse {
  ok: true;
  messageCount: number;
  openedCount: number;
  allOpened: boolean;
}

export interface ChangePasswordRequest {
  currentPassword: string;
  newPassword: string;
}

/* ---------- Admin DTOs ---------- */

export interface AdminOverview {
  serverTime: string;
  users: { total: number; active: number; disabled: number; admins: number };
  trees: { total: number; active: number; blocked: number };
  messages: { total: number; active: number; opened: number };
  reports: { pending: number };
}

export interface AdminTreeRef {
  shareCode: string;
  title: string;
  status: TreeStatus;
  unlockAt: string;
}

export interface AdminUserRow {
  id: string;
  username: string;
  role: Role;
  status: UserStatus;
  createdAt: string;
  lastLoginAt: string | null;
  /** Identity-confirmation code used to verify a user before resetting their password. */
  recoveryCode: string;
  tree: (AdminTreeRef & { messageCount: number; openedCount: number }) | null;
}

export interface AdminUserListResponse {
  users: AdminUserRow[];
  total: number;
  limit: number;
  offset: number;
}

export interface AdminTreeRow {
  shareCode: string;
  title: string;
  status: TreeStatus;
  unlocked: boolean;
  unlockAt: string;
  createdAt: string;
  owner: { id: string; username: string; status: UserStatus };
  messageCount: number;
  openedCount: number;
  pendingReports: number;
}

export interface AdminTreeListResponse {
  trees: AdminTreeRow[];
  total: number;
  limit: number;
  offset: number;
}

export interface AdminReportRow {
  id: string;
  reason: ReportReason;
  detail: string | null;
  status: ReportStatus;
  createdAt: string;
  resolvedAt: string | null;
  tree: {
    shareCode: string;
    title: string;
    status: TreeStatus;
    ownerUsername: string;
  };
  message: {
    id: string;
    content: string;
    displayName: string;
    anonymous: boolean;
    createdAt: string;
    status: MessageStatus;
  };
}

export interface AdminReportListResponse {
  reports: AdminReportRow[];
  total: number;
  pendingCount: number;
  limit: number;
  offset: number;
}

export interface AdminUserUpdateResponse {
  user: AdminUserRow;
}

export interface AdminTreeUpdateResponse {
  tree: AdminTreeRow;
}

export interface AdminReportUpdateResponse {
  report: AdminReportRow;
}

export interface AdminListQuery {
  query?: string;
  status?: string;
  role?: string;
  limit?: number;
  offset?: number;
}

export interface TreeDetailQuery {
  shareCode: string;
}
