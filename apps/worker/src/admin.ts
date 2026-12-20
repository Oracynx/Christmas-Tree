import {
  AppError,
  normaliseSearchQuery,
  validatePassword,
  validationError,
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
import type { D1Database } from './env';
import { dbAll, dbBatch, dbFirst, escapeLike } from './db';
import { deleteUserSessions, hashPassword } from './auth';
import {
  countActiveAdmins,
  findReportById,
  findTreeByShareCode,
  findUserById,
  getAdminReportRow,
  getAdminTreeRow,
  getAdminUserRow,
} from './queries';
import {
  normalizeRecoveryCode,
  toAdminReportRow,
  toAdminTreeRow,
  toAdminUserRow,
  type AdminReportJoinRow,
  type AdminTreeJoinRow,
  type AdminUserJoinRow,
  type UserRow,
} from './model';
import { deleteTreeCascade } from './tree';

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

function isBlank(value: unknown): boolean {
  return value === undefined || value === null || value === '';
}

/* ------------------------------------------------------------------ */
/* Overview                                                            */
/* ------------------------------------------------------------------ */

export async function getAdminOverview(db: D1Database, now: Date): Promise<AdminOverview> {
  const results = await db.batch([
    db.prepare('SELECT COUNT(*) AS count FROM users'),
    db.prepare("SELECT COUNT(*) AS count FROM users WHERE status = 'active'"),
    db.prepare("SELECT COUNT(*) AS count FROM users WHERE status = 'disabled'"),
    db.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'admin'"),
    db.prepare('SELECT COUNT(*) AS count FROM trees'),
    db.prepare("SELECT COUNT(*) AS count FROM trees WHERE status = 'active'"),
    db.prepare("SELECT COUNT(*) AS count FROM trees WHERE status = 'blocked'"),
    db.prepare('SELECT COUNT(*) AS count FROM messages'),
    db.prepare("SELECT COUNT(*) AS count FROM messages WHERE status = 'active'"),
    db.prepare(
      "SELECT COUNT(*) AS count FROM opened_messages o JOIN messages m ON m.id = o.message_id WHERE m.status = 'active'",
    ),
    db.prepare("SELECT COUNT(*) AS count FROM reports WHERE status = 'pending'"),
  ]);
  const scalar = (index: number): number => {
    const rows = results[index]?.results as Array<{ count?: number }> | undefined;
    return Number(rows?.[0]?.count ?? 0);
  };

  return {
    serverTime: now.toISOString(),
    users: {
      total: scalar(0),
      active: scalar(1),
      disabled: scalar(2),
      admins: scalar(3),
    },
    trees: {
      total: scalar(4),
      active: scalar(5),
      blocked: scalar(6),
    },
    messages: {
      total: scalar(7),
      active: scalar(8),
      opened: scalar(9),
    },
    reports: {
      pending: scalar(10),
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

export async function listAdminReports(
  db: D1Database,
  options: { status?: unknown; limit: number; offset: number },
): Promise<AdminReportListResponse> {
  const rawStatus = isBlank(options.status) ? 'pending' : options.status;
  if (rawStatus !== 'pending' && rawStatus !== 'resolved' && rawStatus !== 'all') {
    throw validationError('举报筛选状态不正确', 'status');
  }
  const filterStatus = rawStatus as 'pending' | 'resolved' | 'all';
  const pendingRow = await dbFirst<{ count: number }>(
    db,
    "SELECT COUNT(*) AS count FROM reports WHERE status = 'pending'",
  );
  const pendingCount = Number(pendingRow?.count ?? 0);

  let where = '';
  if (filterStatus === 'pending') where = "WHERE r.status = 'pending'";
  else if (filterStatus === 'resolved') where = "WHERE r.status IN ('dismissed', 'actioned')";

  const totalRow = await dbFirst<{ count: number }>(db, `SELECT COUNT(*) AS count FROM reports r ${where}`);
  const total = Number(totalRow?.count ?? 0);

  let orderBy: string;
  if (filterStatus === 'pending') {
    orderBy = 'ORDER BY r.created_at DESC, r.id DESC';
  } else if (filterStatus === 'resolved') {
    orderBy = 'ORDER BY COALESCE(r.resolved_at, r.created_at) DESC, r.id DESC';
  } else {
    orderBy = "ORDER BY CASE WHEN r.status = 'pending' THEN 0 ELSE 1 END ASC, r.created_at DESC, r.id DESC";
  }

  const rows = await dbAll<AdminReportJoinRow>(
    db,
    `${REPORT_JOIN_SELECT} ${where} ${orderBy} LIMIT ? OFFSET ?`,
    options.limit,
    options.offset,
  );

  return {
    reports: rows.map(toAdminReportRow),
    total,
    pendingCount,
    limit: options.limit,
    offset: options.offset,
  };
}

export async function resolveAdminReport(
  db: D1Database,
  reportId: string,
  input: { action: unknown },
  admin: UserRow,
  now: Date,
): Promise<AdminReportUpdateResponse> {
  const action = parseReportAction(input.action);
  const report = await findReportById(db, reportId);
  if (!report) {
    throw new AppError('REPORT_NOT_FOUND', 404, '这条举报不存在或所属的树已被删除');
  }
  if (report.status !== 'pending') {
    throw new AppError('REPORT_NOT_PENDING', 409, '这条举报已经处理过了');
  }

  const resolvedAt = now.toISOString();
  if (action === 'dismiss') {
    const results = await dbBatch(db, [
      db
        .prepare(
          "UPDATE reports SET status = 'dismissed', resolved_at = ?, resolved_by = ? WHERE id = ? AND status = 'pending'",
        )
        .bind(resolvedAt, admin.id, report.id),
    ]);
    if (results[0]?.changes === 0) {
      throw new AppError('REPORT_NOT_PENDING', 409, '这条举报已经处理过了');
    }
  } else {
    await dbBatch(db, [
      db
        .prepare("UPDATE messages SET status = 'deleted', deleted_at = ? WHERE id = ? AND status = 'active'")
        .bind(resolvedAt, report.message_id),
      db
        .prepare(
          "UPDATE reports SET status = 'actioned', resolved_at = ?, resolved_by = ? WHERE message_id = ? AND status = 'pending'",
        )
        .bind(resolvedAt, admin.id, report.message_id),
    ]);
  }

  const updated = await getAdminReportRow(db, reportId);
  if (!updated) {
    throw new AppError('REPORT_NOT_FOUND', 404, '这条举报不存在或所属的树已被删除');
  }
  return { report: toAdminReportRow(updated) };
}

/* ------------------------------------------------------------------ */
/* Users                                                               */
/* ------------------------------------------------------------------ */

export async function listAdminUsers(
  db: D1Database,
  options: { query?: unknown; role?: unknown; status?: unknown; limit: number; offset: number },
): Promise<AdminUserListResponse> {
  const query = normaliseSearchQuery(options.query);
  const role = isBlank(options.role) ? null : parseRole(options.role);
  const status = isBlank(options.status) ? null : parseStatus(options.status);

  const clauses: string[] = [];
  const params: Array<string | number> = [];
  if (query) {
    // Admins can find a user by username or by the identity code the user sends them
    // (codes are stored canonical, without dashes).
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

  const totalRow = await dbFirst<{ count: number }>(
    db,
    `SELECT COUNT(*) AS count FROM users u ${where}`,
    ...params,
  );

  const rows = await dbAll<AdminUserJoinRow>(
    db,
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
    ...params,
    options.limit,
    options.offset,
  );

  return {
    users: rows.map(toAdminUserRow),
    total: Number(totalRow?.count ?? 0),
    limit: options.limit,
    offset: options.offset,
  };
}

export async function updateAdminUser(
  db: D1Database,
  userId: string,
  input: { status?: unknown; role?: unknown },
  admin: UserRow,
  _now: Date,
): Promise<AdminUserUpdateResponse> {
  const target = await findUserById(db, userId);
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
  if (losesActiveAdmin && (await countActiveAdmins(db)) <= 1) {
    throw new AppError('LAST_ADMIN', 409, '至少需要保留一名可用的管理员');
  }

  const statements = [
    db.prepare('UPDATE users SET status = ?, role = ? WHERE id = ?').bind(nextStatus, nextRole, target.id),
  ];
  const identityChanged = nextStatus === 'disabled' || nextRole !== target.role;
  if (identityChanged) {
    statements.push(db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(target.id));
  }
  await dbBatch(db, statements);

  const row = await getAdminUserRow(db, target.id);
  if (!row) {
    throw new AppError('USER_NOT_FOUND', 404, '用户不存在');
  }
  return { user: toAdminUserRow(row) };
}

export async function resetAdminUserPassword(
  db: D1Database,
  userId: string,
  input: { newPassword: unknown },
  admin: UserRow,
): Promise<{ ok: true }> {
  const target = await findUserById(db, userId);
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
    if (error instanceof AppError) throw validationError(error.message, 'newPassword');
    throw error;
  }
  const hash = await hashPassword(password);
  await dbBatch(db, [
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').bind(hash, target.id),
    db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(target.id),
  ]);
  return { ok: true };
}

export async function deleteAdminUser(db: D1Database, userId: string, admin: UserRow): Promise<{ ok: true }> {
  const target = await findUserById(db, userId);
  if (!target) {
    throw new AppError('USER_NOT_FOUND', 404, '用户不存在');
  }
  if (target.id === admin.id) {
    throw new AppError('CANNOT_MODIFY_SELF', 400, '不能删除自己的账号');
  }
  if (
    target.role === 'admin' &&
    target.status === 'active' &&
    (await countActiveAdmins(db)) <= 1
  ) {
    throw new AppError('LAST_ADMIN', 409, '至少需要保留一名可用的管理员');
  }

  // Wishes the user left on other people's trees stay, but the internal sender
  // reference is severed. Everything owned by the user (tree, wishes, opened
  // rows, reports, sessions, creation log) is removed explicitly in one batch.
  await dbBatch(db, [
    db
      .prepare("UPDATE messages SET sender_key = 'deleted:' || id, sender_user_id = NULL WHERE sender_user_id = ?")
      .bind(target.id),
    db.prepare('DELETE FROM reports WHERE tree_id IN (SELECT id FROM trees WHERE owner_id = ?)').bind(target.id),
    db
      .prepare('DELETE FROM opened_messages WHERE tree_id IN (SELECT id FROM trees WHERE owner_id = ?)')
      .bind(target.id),
    db.prepare('DELETE FROM messages WHERE tree_id IN (SELECT id FROM trees WHERE owner_id = ?)').bind(target.id),
    db.prepare('DELETE FROM trees WHERE owner_id = ?').bind(target.id),
    db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(target.id),
    db.prepare('DELETE FROM tree_creation_log WHERE user_id = ?').bind(target.id),
    db.prepare('DELETE FROM users WHERE id = ?').bind(target.id),
  ]);
  return { ok: true };
}

/* ------------------------------------------------------------------ */
/* Trees                                                               */
/* ------------------------------------------------------------------ */

export async function listAdminTrees(
  db: D1Database,
  options: { query?: unknown; status?: unknown; limit: number; offset: number },
  now: Date,
): Promise<AdminTreeListResponse> {
  const query = normaliseSearchQuery(options.query);
  const status = isBlank(options.status) ? null : parseTreeStatus(options.status);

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

  const totalRow = await dbFirst<{ count: number }>(
    db,
    `SELECT COUNT(*) AS count FROM trees t JOIN users u ON u.id = t.owner_id ${where}`,
    ...params,
  );

  const rows = await dbAll<AdminTreeJoinRow>(
    db,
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
    ...params,
    options.limit,
    options.offset,
  );

  return {
    trees: rows.map((row) => toAdminTreeRow(row, now)),
    total: Number(totalRow?.count ?? 0),
    limit: options.limit,
    offset: options.offset,
  };
}

export async function updateAdminTreeStatus(
  db: D1Database,
  shareCode: string,
  input: { status: unknown },
  now: Date,
): Promise<AdminTreeUpdateResponse> {
  const status = parseTreeStatus(input.status);
  const tree = await findTreeByShareCode(db, shareCode);
  if (!tree) {
    throw new AppError('TREE_NOT_FOUND', 404, '这棵圣诞树不存在');
  }
  await db.prepare('UPDATE trees SET status = ?, updated_at = ? WHERE id = ?').bind(status, now.toISOString(), tree.id).run();
  const row = await getAdminTreeRow(db, shareCode);
  if (!row) {
    throw new AppError('TREE_NOT_FOUND', 404, '这棵圣诞树不存在');
  }
  return { tree: toAdminTreeRow(row, now) };
}

export async function adminDeleteTree(db: D1Database, shareCode: string): Promise<{ ok: true }> {
  const tree = await findTreeByShareCode(db, shareCode);
  if (!tree) {
    throw new AppError('TREE_NOT_FOUND', 404, '这棵圣诞树不存在');
  }
  await deleteTreeCascade(db, tree.id);
  return { ok: true };
}

export type { AdminReportRow, AdminTreeRow, AdminUserRow };
