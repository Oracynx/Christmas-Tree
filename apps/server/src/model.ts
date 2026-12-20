import crypto from 'node:crypto';
import type {
  AdminReportRow,
  AdminTreeRow,
  AdminUserRow,
  Role,
  SelfUser,
  TreeStatus,
  TreeSummary,
  UserStatus,
} from '@gift-tree/core';

export type { Role, SelfUser, TreeStatus, TreeSummary, UserStatus };

export function newId(prefix: string, randomBytes = 9): string {
  return `${prefix}_${crypto.randomBytes(randomBytes).toString('hex')}`;
}

export function generateShareCode(): string {
  // No 0/1/i/l/o to keep codes easy to read and dictate.
  const alphabet = '23456789abcdefghjkmnpqrstuvwxyz';
  const bytes = crypto.randomBytes(9);
  let code = '';
  for (let i = 0; i < 9; i += 1) {
    code += alphabet[(bytes[i] ?? 0) % alphabet.length];
  }
  return code;
}

/** Alphabet for human-transcribed identity codes: no 0/O/1/I/L to avoid confusion. */
const RECOVERY_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const RECOVERY_CODE_LENGTH = 16;

/**
 * Generates a canonical (unformatted) 16-character identity-confirmation code.
 * 16 chars × 5 bits = 80 bits of entropy; shown grouped as XXXX-XXXX-XXXX-XXXX.
 */
export function generateRecoveryCode(): string {
  const bytes = crypto.randomBytes(RECOVERY_CODE_LENGTH);
  let code = '';
  for (let i = 0; i < RECOVERY_CODE_LENGTH; i += 1) {
    code += RECOVERY_CODE_ALPHABET[(bytes[i] ?? 0) % RECOVERY_CODE_ALPHABET.length];
  }
  return code;
}

/** Normalises user input / search terms for recovery-code comparison. */
export function normalizeRecoveryCode(raw: string): string {
  return raw
    .normalize('NFKC')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 64);
}

/** Formats a canonical code as XXXX-XXXX-XXXX-XXXX for display. */
export function formatRecoveryCode(raw: string | null | undefined): string {
  const normalized = normalizeRecoveryCode(raw ?? '');
  return normalized.replace(/(.{4})(?=.)/g, '$1-');
}

export function generateVisitorId(): string {
  return crypto.randomBytes(16).toString('hex');
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function nowIso(now: Date = new Date()): string {
  return now.toISOString();
}

export function treeUnlocked(unlockAt: string, now: Date): boolean {
  return now.getTime() >= Date.parse(unlockAt);
}

/* ------------------------------------------------------------------ */
/* Database row shapes                                                 */
/* ------------------------------------------------------------------ */

export interface UserRow {
  id: string;
  username: string;
  username_key: string;
  password_hash: string;
  role: Role;
  status: UserStatus;
  created_at: string;
  last_login_at: string | null;
  recovery_code: string;
}

export interface TreeRow {
  id: string;
  share_code: string;
  owner_id: string;
  title: string;
  unlock_at: string;
  status: TreeStatus;
  created_at: string;
  updated_at: string;
}

export interface MessageRow {
  id: string;
  tree_id: string;
  slot: number;
  sender_key: string;
  sender_user_id: string | null;
  content: string;
  anonymous: number;
  display_name: string;
  created_at: string;
  status: 'active' | 'deleted';
  deleted_at: string | null;
  client_request_id: string;
}

export interface OpenedRow {
  tree_id: string;
  message_id: string;
  owner_user_id: string;
  opened_at: string;
}

export interface ReportRow {
  id: string;
  tree_id: string;
  message_id: string;
  reporter_user_id: string;
  reason: string;
  detail: string | null;
  status: 'pending' | 'dismissed' | 'actioned';
  created_at: string;
  resolved_at: string | null;
  resolved_by: string | null;
}

export interface AdminReportJoinRow {
  report_id: string;
  reason: string;
  detail: string | null;
  report_status: 'pending' | 'dismissed' | 'actioned';
  report_created_at: string;
  resolved_at: string | null;
  tree_share_code: string;
  tree_title: string;
  tree_status: TreeStatus;
  owner_username: string;
  message_id: string;
  message_content: string;
  message_display_name: string;
  message_anonymous: number;
  message_created_at: string;
  message_status: 'active' | 'deleted';
}

export interface AdminUserJoinRow {
  id: string;
  username: string;
  role: Role;
  status: UserStatus;
  created_at: string;
  last_login_at: string | null;
  recovery_code: string;
  share_code: string | null;
  tree_title: string | null;
  tree_status: TreeStatus | null;
  unlock_at: string | null;
  message_count: number | null;
  opened_count: number | null;
}

export interface AdminTreeJoinRow {
  share_code: string;
  title: string;
  status: TreeStatus;
  unlock_at: string;
  created_at: string;
  owner_id: string;
  owner_username: string;
  owner_status: UserStatus;
  message_count: number;
  opened_count: number;
  pending_reports: number;
}

/* ------------------------------------------------------------------ */
/* Mappers                                                             */
/* ------------------------------------------------------------------ */

export function toSelfUser(row: UserRow): SelfUser {
  return {
    id: row.id,
    username: row.username,
    role: row.role,
    createdAt: row.created_at,
    recoveryCode: formatRecoveryCode(row.recovery_code),
  };
}

export function toTreeSummary(row: TreeRow): TreeSummary {
  return {
    shareCode: row.share_code,
    title: row.title,
    unlockAt: row.unlock_at,
    status: row.status,
  };
}

export function toAdminUserRow(row: AdminUserJoinRow): AdminUserRow {
  const tree =
    row.share_code && row.tree_title && row.tree_status && row.unlock_at
      ? {
          shareCode: row.share_code,
          title: row.tree_title,
          status: row.tree_status,
          unlockAt: row.unlock_at,
          messageCount: row.message_count ?? 0,
          openedCount: row.opened_count ?? 0,
        }
      : null;
  return {
    id: row.id,
    username: row.username,
    role: row.role,
    status: row.status,
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at,
    recoveryCode: formatRecoveryCode(row.recovery_code),
    tree,
  };
}

export function toAdminTreeRow(row: AdminTreeJoinRow, now: Date): AdminTreeRow {
  return {
    shareCode: row.share_code,
    title: row.title,
    status: row.status,
    unlocked: treeUnlocked(row.unlock_at, now),
    unlockAt: row.unlock_at,
    createdAt: row.created_at,
    owner: {
      id: row.owner_id,
      username: row.owner_username,
      status: row.owner_status,
    },
    messageCount: row.message_count,
    openedCount: row.opened_count,
    pendingReports: row.pending_reports,
  };
}

export function toAdminReportRow(row: AdminReportJoinRow): AdminReportRow {
  return {
    id: row.report_id,
    reason: row.reason as AdminReportRow['reason'],
    detail: row.detail,
    status: row.report_status,
    createdAt: row.report_created_at,
    resolvedAt: row.resolved_at,
    tree: {
      shareCode: row.tree_share_code,
      title: row.tree_title,
      status: row.tree_status,
      ownerUsername: row.owner_username,
    },
    message: {
      id: row.message_id,
      content: row.message_content,
      displayName: row.message_display_name,
      anonymous: Boolean(row.message_anonymous),
      createdAt: row.message_created_at,
      status: row.message_status,
    },
  };
}
