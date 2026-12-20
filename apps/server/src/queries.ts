import type { DatabaseSync } from 'node:sqlite';
import type { MeResponse, TreeSummary } from '@gift-tree/core';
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
} from './model.js';

export function findUserById(db: DatabaseSync, id: string): UserRow | undefined {
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id) as unknown as UserRow | undefined;
}

export function findUserByUsernameKey(db: DatabaseSync, usernameKey: string): UserRow | undefined {
  return db.prepare('SELECT * FROM users WHERE username_key = ?').get(usernameKey) as unknown as UserRow | undefined;
}

export function findTreeByOwnerId(db: DatabaseSync, ownerId: string): TreeRow | undefined {
  return db.prepare('SELECT * FROM trees WHERE owner_id = ?').get(ownerId) as unknown as TreeRow | undefined;
}

export function findTreeByShareCode(db: DatabaseSync, shareCode: string): TreeRow | undefined {
  return db.prepare('SELECT * FROM trees WHERE share_code = ?').get(shareCode) as unknown as TreeRow | undefined;
}

export function findTreeById(db: DatabaseSync, id: string): TreeRow | undefined {
  return db.prepare('SELECT * FROM trees WHERE id = ?').get(id) as unknown as TreeRow | undefined;
}

export function findMessageById(db: DatabaseSync, id: string): MessageRow | undefined {
  return db.prepare('SELECT * FROM messages WHERE id = ?').get(id) as unknown as MessageRow | undefined;
}

export function findMessageForTree(db: DatabaseSync, treeId: string, messageId: string): MessageRow | undefined {
  return db
    .prepare('SELECT * FROM messages WHERE tree_id = ? AND id = ?')
    .get(treeId, messageId) as unknown as MessageRow | undefined;
}

export function findOpened(db: DatabaseSync, treeId: string, messageId: string): OpenedRow | undefined {
  return db
    .prepare('SELECT * FROM opened_messages WHERE tree_id = ? AND message_id = ?')
    .get(treeId, messageId) as unknown as OpenedRow | undefined;
}

export function findPendingReportByMessage(db: DatabaseSync, messageId: string): ReportRow | undefined {
  return db
    .prepare("SELECT * FROM reports WHERE message_id = ? AND status = 'pending'")
    .get(messageId) as unknown as ReportRow | undefined;
}

export function findReportById(db: DatabaseSync, reportId: string): ReportRow | undefined {
  return db.prepare('SELECT * FROM reports WHERE id = ?').get(reportId) as unknown as ReportRow | undefined;
}

export function getMeResponse(db: DatabaseSync, user: UserRow | null): MeResponse {
  if (!user) return { user: null, tree: null };
  const tree = findTreeByOwnerId(db, user.id);
  return {
    user: toSelfUser(user),
    tree: tree ? toTreeSummary(tree) : null,
  };
}

export function getTreeSummary(db: DatabaseSync, tree: TreeRow | undefined): TreeSummary | null {
  return tree ? toTreeSummary(tree) : null;
}

export function countActiveAdmins(db: DatabaseSync): number {
  const row = db
    .prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'admin' AND status = 'active'")
    .get() as unknown as { count: number };
  return row.count;
}

export function getAdminUserRow(db: DatabaseSync, userId: string): AdminUserJoinRow | undefined {
  return db
    .prepare(
      `SELECT u.id, u.username, u.role, u.status, u.created_at, u.last_login_at, u.recovery_code,
              t.share_code, t.title AS tree_title, t.status AS tree_status, t.unlock_at,
              (SELECT COUNT(*) FROM messages m WHERE m.tree_id = t.id AND m.status = 'active') AS message_count,
              (SELECT COUNT(*) FROM opened_messages o JOIN messages m ON m.id = o.message_id
                WHERE o.tree_id = t.id AND m.status = 'active') AS opened_count
       FROM users u
       LEFT JOIN trees t ON t.owner_id = u.id
       WHERE u.id = ?`,
    )
    .get(userId) as unknown as AdminUserJoinRow | undefined;
}

export function getAdminTreeRow(db: DatabaseSync, shareCode: string): AdminTreeJoinRow | undefined {
  return db
    .prepare(
      `SELECT t.share_code, t.title, t.status, t.unlock_at, t.created_at,
              u.id AS owner_id, u.username AS owner_username, u.status AS owner_status,
              (SELECT COUNT(*) FROM messages m WHERE m.tree_id = t.id AND m.status = 'active') AS message_count,
              (SELECT COUNT(*) FROM opened_messages o JOIN messages m ON m.id = o.message_id
                WHERE o.tree_id = t.id AND m.status = 'active') AS opened_count,
              (SELECT COUNT(*) FROM reports r WHERE r.tree_id = t.id AND r.status = 'pending') AS pending_reports
       FROM trees t
       JOIN users u ON u.id = t.owner_id
       WHERE t.share_code = ?`,
    )
    .get(shareCode) as unknown as AdminTreeJoinRow | undefined;
}

export function getAdminReportRow(db: DatabaseSync, reportId: string): AdminReportJoinRow | undefined {
  return db
    .prepare(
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
    )
    .get(reportId) as unknown as AdminReportJoinRow | undefined;
}
