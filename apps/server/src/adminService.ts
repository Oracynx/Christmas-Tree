import type { DatabaseSync } from 'node:sqlite';
import {
  AppError,
  normaliseSearchQuery,
  validationError,
  validatePassword,
  type AdminOverview,
  type AdminReportListResponse,
  type AdminReportRow,
  type AdminReportUpdateResponse,
  type AdminTreeListResponse,
  type AdminTreeRow,
  type AdminTreeUpdateResponse,
  type AdminUserListResponse,
  type AdminUserRow,
  type AdminUserUpdateResponse,
  type ReportAction,
  type Role,
  type TreeStatus,
  type UserStatus,
} from '@gift-tree/core';
import { hashPassword, deleteUserSessions } from './auth.js';
import {
  countActiveAdmins,
  findReportById,
  findTreeByShareCode,
  findUserById,
  getAdminReportRow,
  getAdminTreeRow,
  getAdminUserRow,
} from './queries.js';
import {
  normalizeRecoveryCode,
  toAdminReportRow,
  toAdminTreeRow,
  toAdminUserRow,
  type AdminReportJoinRow,
  type AdminTreeJoinRow,
  type AdminUserJoinRow,
  type UserRow,
} from './model.js';

function escapeLike(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

function parseReportAction(raw: unknown): ReportAction {
  if (raw === 'dismiss' || raw === 'remove_message') return raw;
  throw validationError('请选择处理方式', 'action');
}

function parseRole(raw: unknown): Role {
  if (raw === 'user' || raw === 'admin') return raw;
  throw validationError('角色参数不正确', 'role');
}

function parseStatus(raw: unknown): UserStatus {
  if (raw === 'active' || raw === 'disabled') return raw;
  throw validationError('状态参数不正确', 'status');
}

function parseTreeStatus(raw: unknown): TreeStatus {
  if (raw === 'active' || raw === 'blocked') return raw;
  throw validationError('状态参数不正确', 'status');
}

/* ------------------------------------------------------------------ */
/* Overview                                                            */
/* ------------------------------------------------------------------ */

export function getAdminOverview(db: DatabaseSync, now: Date): AdminOverview {
  const scalar = (sql: string, ...params: Array<string | number>): number => {
    const row = db.prepare(sql).get(...params) as unknown as { count: number } | undefined;
    return row?.count ?? 0;
  };

  return {
    serverTime: now.toISOString(),
    users: {
      total: scalar('SELECT COUNT(*) AS count FROM users'),
      active: scalar("SELECT COUNT(*) AS count FROM users WHERE status = 'active'"),
      disabled: scalar("SELECT COUNT(*) AS count FROM users WHERE status = 'disabled'"),
      admins: scalar("SELECT COUNT(*) AS count FROM users WHERE role = 'admin'"),
    },
    trees: {
      total: scalar('SELECT COUNT(*) AS count FROM trees'),
      active: scalar("SELECT COUNT(*) AS count FROM trees WHERE status = 'active'"),
      blocked: scalar("SELECT COUNT(*) AS count FROM trees WHERE status = 'blocked'"),
    },
    messages: {
      total: scalar('SELECT COUNT(*) AS count FROM messages'),
      active: scalar("SELECT COUNT(*) AS count FROM messages WHERE status = 'active'"),
      opened: scalar(
        "SELECT COUNT(*) AS count FROM opened_messages o JOIN messages m ON m.id = o.message_id WHERE m.status = 'active'",
      ),
    },
    reports: {
      pending: scalar("SELECT COUNT(*) AS count FROM reports WHERE status = 'pending'"),
    },
  };
}

/* ------------------------------------------------------------------ */
/* Reports                                                             */
/* ------------------------------------------------------------------ */

const REPORT_JOIN_SELECT = `
  SELECT r.id AS report_id, r.reason, r.detail, r.status AS report_status,
         r.created_at AS report_created_at, r.resolved_at,
         t.share_code AS tree_share_code, t.title AS tree_title, t.status AS tree_status,
         u.username AS owner_username,
         m.id AS message_id, m.content AS message_content, m.display_name AS message_display_name,
         m.anonymous AS message_anonymous, m.created_at AS message_created_at, m.status AS message_status
  FROM reports r
  JOIN messages m ON m.id = r.message_id
  JOIN trees t ON t.id = r.tree_id
  JOIN users u ON u.id = t.owner_id
`;

export function listAdminReports(
  db: DatabaseSync,
  options: { status?: unknown; limit: number; offset: number },
): AdminReportListResponse {
  const rawStatus = options.status === undefined || options.status === '' ? 'pending' : options.status;
  if (rawStatus !== 'pending' && rawStatus !== 'resolved' && rawStatus !== 'all') {
    throw validationError('举报筛选状态不正确', 'status');
  }
  const filterStatus = rawStatus as 'pending' | 'resolved' | 'all';
  const pendingCountRow = db
    .prepare("SELECT COUNT(*) AS count FROM reports WHERE status = 'pending'")
    .get() as unknown as { count: number };
  const pendingCount = pendingCountRow.count;

  let where = '';
  if (filterStatus === 'pending') where = "WHERE r.status = 'pending'";
  else if (filterStatus === 'resolved') where = "WHERE r.status IN ('dismissed', 'actioned')";

  const totalRow = db.prepare(`SELECT COUNT(*) AS count FROM reports r ${where}`).get() as unknown as { count: number };

  let orderBy: string;
  if (filterStatus === 'pending') {
    orderBy = 'ORDER BY r.created_at DESC, r.id DESC';
  } else if (filterStatus === 'resolved') {
    orderBy = 'ORDER BY COALESCE(r.resolved_at, r.created_at) DESC, r.id DESC';
  } else {
    orderBy = "ORDER BY CASE WHEN r.status = 'pending' THEN 0 ELSE 1 END ASC, r.created_at DESC, r.id DESC";
  }

  const rows = db
    .prepare(`${REPORT_JOIN_SELECT} ${where} ${orderBy} LIMIT ? OFFSET ?`)
    .all(options.limit, options.offset) as unknown as AdminReportJoinRow[];

  return {
    reports: rows.map(toAdminReportRow),
    total: totalRow.count,
    pendingCount,
    limit: options.limit,
    offset: options.offset,
  };
}

export function resolveAdminReport(
  db: DatabaseSync,
  reportId: string,
  input: { action: unknown },
  admin: UserRow,
  now: Date,
): AdminReportUpdateResponse {
  const action = parseReportAction(input.action);
  const report = findReportById(db, reportId);
  if (!report) {
    throw new AppError('REPORT_NOT_FOUND', 404, '这条举报不存在或所属的树已被删除');
  }
  if (report.status !== 'pending') {
    throw new AppError('REPORT_NOT_PENDING', 409, '这条举报已经处理过了');
  }

  const resolvedAt = now.toISOString();
  if (action === 'dismiss') {
    const result = db
      .prepare(
        "UPDATE reports SET status = 'dismissed', resolved_at = ?, resolved_by = ? WHERE id = ? AND status = 'pending'",
      )
      .run(resolvedAt, admin.id, report.id);
    if (Number(result.changes) === 0) {
      throw new AppError('REPORT_NOT_PENDING', 409, '这条举报已经处理过了');
    }
  } else {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare("UPDATE messages SET status = 'deleted', deleted_at = ? WHERE id = ? AND status = 'active'").run(
        resolvedAt,
        report.message_id,
      );
      db.prepare(
        "UPDATE reports SET status = 'actioned', resolved_at = ?, resolved_by = ? WHERE message_id = ? AND status = 'pending'",
      ).run(resolvedAt, admin.id, report.message_id);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  const updated = getAdminReportRow(db, reportId);
  if (!updated) {
    throw new AppError('REPORT_NOT_FOUND', 404, '这条举报不存在或所属的树已被删除');
  }
  return { report: toAdminReportRow(updated) };
}

/* ------------------------------------------------------------------ */
/* Users                                                               */
/* ------------------------------------------------------------------ */

export function listAdminUsers(
  db: DatabaseSync,
  options: { query?: unknown; role?: unknown; status?: unknown; limit: number; offset: number },
): AdminUserListResponse {
  const query = normaliseSearchQuery(options.query);
  const role = options.role === undefined || options.role === '' ? null : parseRole(options.role);
  const status = options.status === undefined || options.status === '' ? null : parseStatus(options.status);

  const clauses: string[] = [];
  const params: Array<string | number> = [];
  if (query) {
    // Admins can find a user by username or by the identity code the user sends them
    // (the code is stored canonical, without dashes).
    const codeQuery = normalizeRecoveryCode(query);
    if (codeQuery.length >= 4) {
      clauses.push("(u.username LIKE ? ESCAPE '\\' OR u.recovery_code LIKE ? ESCAPE '\\')");
      params.push(`%${escapeLike(query)}%`, `%${escapeLike(codeQuery)}%`);
    } else {
      clauses.push("u.username LIKE ? ESCAPE '\\'");
      params.push(`%${escapeLike(query)}%`);
    }
  }
  if (role) {
    clauses.push('u.role = ?');
    params.push(role);
  }
  if (status) {
    clauses.push('u.status = ?');
    params.push(status);
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';

  const totalRow = db.prepare(`SELECT COUNT(*) AS count FROM users u ${where}`).get(...params) as unknown as {
    count: number;
  };

  const rows = db
    .prepare(
      `SELECT u.id, u.username, u.role, u.status, u.created_at, u.last_login_at, u.recovery_code,
              t.share_code, t.title AS tree_title, t.status AS tree_status, t.unlock_at,
              (SELECT COUNT(*) FROM messages m WHERE m.tree_id = t.id AND m.status = 'active') AS message_count,
              (SELECT COUNT(*) FROM opened_messages o JOIN messages m ON m.id = o.message_id
                WHERE o.tree_id = t.id AND m.status = 'active') AS opened_count
       FROM users u
       LEFT JOIN trees t ON t.owner_id = u.id
       ${where}
       ORDER BY u.created_at DESC, u.id DESC
       LIMIT ? OFFSET ?`,
    )
    .all(...params, options.limit, options.offset) as unknown as AdminUserJoinRow[];

  return {
    users: rows.map(toAdminUserRow),
    total: totalRow.count,
    limit: options.limit,
    offset: options.offset,
  };
}

export function updateAdminUser(
  db: DatabaseSync,
  userId: string,
  input: { status?: unknown; role?: unknown },
  admin: UserRow,
  now: Date,
): AdminUserUpdateResponse {
  const target = findUserById(db, userId);
  if (!target) {
    throw new AppError('USER_NOT_FOUND', 404, '用户不存在');
  }

  const statusProvided = input.status !== undefined;
  const roleProvided = input.role !== undefined;
  if (!statusProvided && !roleProvided) {
    throw validationError('请提供要修改的状态或角色');
  }
  const nextStatus = statusProvided ? parseStatus(input.status) : target.status;
  const nextRole = roleProvided ? parseRole(input.role) : target.role;

  const isSelf = target.id === admin.id;
  if (isSelf) {
    if (nextStatus !== target.status) {
      throw new AppError('CANNOT_MODIFY_SELF', 400, '不能停用自己的账号');
    }
    if (nextRole !== target.role) {
      throw new AppError('CANNOT_MODIFY_SELF', 400, '不能修改自己的管理员角色');
    }
  }

  const losesActiveAdmin =
    target.role === 'admin' && target.status === 'active' && (nextStatus !== 'active' || nextRole !== 'admin');
  if (losesActiveAdmin && countActiveAdmins(db) <= 1) {
    throw new AppError('LAST_ADMIN', 409, '至少需要保留一名可用的管理员');
  }

  db.prepare('UPDATE users SET status = ?, role = ? WHERE id = ?').run(nextStatus, nextRole, target.id);
  const identityChanged = nextStatus === 'disabled' || nextRole !== target.role;
  if (identityChanged) {
    deleteUserSessions(db, target.id);
  }
  void now;

  const row = getAdminUserRow(db, target.id);
  if (!row) {
    throw new AppError('USER_NOT_FOUND', 404, '用户不存在');
  }
  return { user: toAdminUserRow(row) };
}

export async function resetAdminUserPassword(
  db: DatabaseSync,
  userId: string,
  input: { newPassword: unknown },
  admin: UserRow,
): Promise<{ ok: true }> {
  const target = findUserById(db, userId);
  if (!target) {
    throw new AppError('USER_NOT_FOUND', 404, '用户不存在');
  }
  if (target.id === admin.id) {
    throw new AppError('CANNOT_RESET_SELF', 400, '请前往账号设置修改自己的密码');
  }
  let password: string;
  try {
    password = validatePassword(input.newPassword, { usernameKey: target.username_key });
  } catch (error) {
    if (error instanceof AppError) {
      throw validationError(error.message, 'newPassword');
    }
    throw error;
  }
  const hash = await hashPassword(password);
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, target.id);
  deleteUserSessions(db, target.id);
  return { ok: true };
}

export function deleteAdminUser(db: DatabaseSync, userId: string, admin: UserRow): { ok: true } {
  const target = findUserById(db, userId);
  if (!target) {
    throw new AppError('USER_NOT_FOUND', 404, '用户不存在');
  }
  if (target.id === admin.id) {
    throw new AppError('CANNOT_MODIFY_SELF', 400, '不能删除自己的账号');
  }
  if (target.role === 'admin' && target.status === 'active' && countActiveAdmins(db) <= 1) {
    throw new AppError('LAST_ADMIN', 409, '至少需要保留一名可用的管理员');
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    // Wishes the user left on other people's trees stay, but the internal sender reference is severed.
    db.prepare("UPDATE messages SET sender_key = 'deleted:' || id, sender_user_id = NULL WHERE sender_user_id = ?").run(
      target.id,
    );
    // Clean up account-scoped anti-abuse records so nothing is left pointing at the deleted account.
    db.prepare('DELETE FROM tree_creation_log WHERE user_id = ?').run(target.id);
    db.prepare('DELETE FROM message_abuse_log WHERE sender_key = ?').run(`u:${target.id}`);
    db.prepare('DELETE FROM users WHERE id = ?').run(target.id);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return { ok: true };
}

/* ------------------------------------------------------------------ */
/* Trees                                                               */
/* ------------------------------------------------------------------ */

export function listAdminTrees(
  db: DatabaseSync,
  options: { query?: unknown; status?: unknown; limit: number; offset: number },
  now: Date,
): AdminTreeListResponse {
  const query = normaliseSearchQuery(options.query);
  const status = options.status === undefined || options.status === '' ? null : parseTreeStatus(options.status);

  const clauses: string[] = [];
  const params: Array<string | number> = [];
  if (query) {
    clauses.push("(t.title LIKE ? ESCAPE '\\' OR t.share_code LIKE ? ESCAPE '\\' OR u.username LIKE ? ESCAPE '\\')");
    const pattern = `%${escapeLike(query)}%`;
    params.push(pattern, pattern, pattern);
  }
  if (status) {
    clauses.push('t.status = ?');
    params.push(status);
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';

  const totalRow = db
    .prepare(`SELECT COUNT(*) AS count FROM trees t JOIN users u ON u.id = t.owner_id ${where}`)
    .get(...params) as unknown as { count: number };

  const rows = db
    .prepare(
      `SELECT t.share_code, t.title, t.status, t.unlock_at, t.created_at,
              u.id AS owner_id, u.username AS owner_username, u.status AS owner_status,
              (SELECT COUNT(*) FROM messages m WHERE m.tree_id = t.id AND m.status = 'active') AS message_count,
              (SELECT COUNT(*) FROM opened_messages o JOIN messages m ON m.id = o.message_id
                WHERE o.tree_id = t.id AND m.status = 'active') AS opened_count,
              (SELECT COUNT(*) FROM reports r WHERE r.tree_id = t.id AND r.status = 'pending') AS pending_reports
       FROM trees t
       JOIN users u ON u.id = t.owner_id
       ${where}
       ORDER BY t.created_at DESC, t.id DESC
       LIMIT ? OFFSET ?`,
    )
    .all(...params, options.limit, options.offset) as unknown as AdminTreeJoinRow[];

  return {
    trees: rows.map((row) => toAdminTreeRow(row, now)),
    total: totalRow.count,
    limit: options.limit,
    offset: options.offset,
  };
}

export function updateAdminTreeStatus(
  db: DatabaseSync,
  shareCode: string,
  input: { status: unknown },
  now: Date,
): AdminTreeUpdateResponse {
  const status = parseTreeStatus(input.status);
  const tree = findTreeByShareCode(db, shareCode);
  if (!tree) {
    throw new AppError('TREE_NOT_FOUND', 404, '这棵圣诞树不存在');
  }
  db.prepare('UPDATE trees SET status = ?, updated_at = ? WHERE id = ?').run(status, now.toISOString(), tree.id);
  const row = getAdminTreeRow(db, shareCode);
  if (!row) {
    throw new AppError('TREE_NOT_FOUND', 404, '这棵圣诞树不存在');
  }
  return { tree: toAdminTreeRow(row, now) };
}

export function adminDeleteTree(db: DatabaseSync, shareCode: string): { ok: true } {
  const tree = findTreeByShareCode(db, shareCode);
  if (!tree) {
    throw new AppError('TREE_NOT_FOUND', 404, '这棵圣诞树不存在');
  }
  db.prepare('DELETE FROM trees WHERE id = ?').run(tree.id);
  return { ok: true };
}
