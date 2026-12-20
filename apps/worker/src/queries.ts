import type { MeResponse, TreeSummary } from '@gift-tree/core';
import type { D1Database } from './env';
import { dbFirst } from './db';
import {
  toSelfUser,
  toTreeSummary,
  type AdminReportJoinRow,
  type AdminTreeJoinRow,
  type AdminUserJoinRow,
  type MessageRow,
  type OpenedRow,
  type ReportRow,
  type TreeRow,
  type UserRow,
} from './model';

export function findUserById(db: D1Database, id: string): Promise<UserRow | null> {
  return dbFirst<UserRow>(db, 'SELECT * FROM users WHERE id = ?', id);
}

export function findUserByUsernameKey(db: D1Database, usernameKey: string): Promise<UserRow | null> {
  return dbFirst<UserRow>(db, 'SELECT * FROM users WHERE username_key = ?', usernameKey);
}

export function findTreeByOwnerId(db: D1Database, ownerId: string): Promise<TreeRow | null> {
  return dbFirst<TreeRow>(db, 'SELECT * FROM trees WHERE owner_id = ?', ownerId);
}

export function findTreeByShareCode(db: D1Database, shareCode: string): Promise<TreeRow | null> {
  return dbFirst<TreeRow>(db, 'SELECT * FROM trees WHERE share_code = ?', shareCode);
}

export function findTreeById(db: D1Database, id: string): Promise<TreeRow | null> {
  return dbFirst<TreeRow>(db, 'SELECT * FROM trees WHERE id = ?', id);
}

export function findMessageById(db: D1Database, id: string): Promise<MessageRow | null> {
  return dbFirst<MessageRow>(db, 'SELECT * FROM messages WHERE id = ?', id);
}

export function findMessageForTree(db: D1Database, treeId: string, messageId: string): Promise<MessageRow | null> {
  return dbFirst<MessageRow>(db, 'SELECT * FROM messages WHERE tree_id = ? AND id = ?', treeId, messageId);
}

export function findActiveMessageByRequestId(
  db: D1Database,
  treeId: string,
  senderKey: string,
  clientRequestId: string,
): Promise<MessageRow | null> {
  return dbFirst<MessageRow>(
    db,
    "SELECT * FROM messages WHERE tree_id = ? AND sender_key = ? AND client_request_id = ? AND status = 'active' LIMIT 1",
    treeId,
    senderKey,
    clientRequestId,
  );
}

export function findOpened(db: D1Database, treeId: string, messageId: string): Promise<OpenedRow | null> {
  return dbFirst<OpenedRow>(
    db,
    'SELECT * FROM opened_messages WHERE tree_id = ? AND message_id = ?',
    treeId,
    messageId,
  );
}

export function findPendingReportByMessage(db: D1Database, messageId: string): Promise<ReportRow | null> {
  return dbFirst<ReportRow>(
    db,
    "SELECT * FROM reports WHERE message_id = ? AND status = 'pending' LIMIT 1",
    messageId,
  );
}

export function findReportById(db: D1Database, reportId: string): Promise<ReportRow | null> {
  return dbFirst<ReportRow>(db, 'SELECT * FROM reports WHERE id = ?', reportId);
}

export async function getMeResponse(db: D1Database, user: UserRow | null): Promise<MeResponse> {
  if (!user) return { user: null, tree: null };
  const tree = await findTreeByOwnerId(db, user.id);
  return {
    user: toSelfUser(user),
    tree: tree ? toTreeSummary(tree) : null,
  };
}

export function getTreeSummary(tree: TreeRow | null | undefined): TreeSummary | null {
  return tree ? toTreeSummary(tree) : null;
}

export async function countActiveAdmins(db: D1Database): Promise<number> {
  const row = await dbFirst<{ count: number }>(
    db,
    "SELECT COUNT(*) AS count FROM users WHERE role = 'admin' AND status = 'active'",
  );
  return Number(row?.count ?? 0);
}

export function getAdminUserRow(db: D1Database, userId: string): Promise<AdminUserJoinRow | null> {
  return dbFirst<AdminUserJoinRow>(
    db,
    `SELECT u.id, u.username, u.role, u.status, u.created_at, u.last_login_at, u.recovery_code,
            t.share_code, t.title AS tree_title, t.status AS tree_status, t.unlock_at,
            (SELECT COUNT(*) FROM messages m WHERE m.tree_id = t.id AND m.status = 'active') AS message_count,
            (SELECT COUNT(*) FROM opened_messages o JOIN messages m ON m.id = o.message_id
              WHERE o.tree_id = t.id AND m.status = 'active') AS opened_count
     FROM users u
     LEFT JOIN trees t ON t.owner_id = u.id
     WHERE u.id = ?`,
    userId,
  );
}

export function getAdminTreeRow(db: D1Database, shareCode: string): Promise<AdminTreeJoinRow | null> {
  return dbFirst<AdminTreeJoinRow>(
    db,
    `SELECT t.share_code, t.title, t.status, t.unlock_at, t.created_at,
            u.id AS owner_id, u.username AS owner_username, u.status AS owner_status,
            (SELECT COUNT(*) FROM messages m WHERE m.tree_id = t.id AND m.status = 'active') AS message_count,
            (SELECT COUNT(*) FROM opened_messages o JOIN messages m ON m.id = o.message_id
              WHERE o.tree_id = t.id AND m.status = 'active') AS opened_count,
            (SELECT COUNT(*) FROM reports r WHERE r.tree_id = t.id AND r.status = 'pending') AS pending_reports
     FROM trees t
     JOIN users u ON u.id = t.owner_id
     WHERE t.share_code = ?`,
    shareCode,
  );
}

export function getAdminReportRow(db: D1Database, reportId: string): Promise<AdminReportJoinRow | null> {
  return dbFirst<AdminReportJoinRow>(
    db,
    `SELECT r.id AS report_id, r.reason, r.detail, r.status AS report_status,
            r.created_at AS report_created_at, r.resolved_at,
            t.share_code AS tree_share_code, t.title AS tree_title, t.status AS tree_status,
            u.username AS owner_username,
            m.id AS message_id, m.content AS message_content, m.display_name AS message_display_name,
            m.anonymous AS message_anonymous, m.created_at AS message_created_at, m.status AS message_status
     FROM reports r
     JOIN messages m ON m.id = r.message_id
     JOIN trees t ON t.id = r.tree_id
     JOIN users u ON u.id = t.owner_id
     WHERE r.id = ?`,
    reportId,
  );
}
