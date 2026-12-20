import type { DatabaseSync } from 'node:sqlite';
import {
  ANONYMOUS_NAME,
  AppError,
  MAX_MESSAGE_LENGTH,
  MAX_MESSAGES_PER_SENDER_PER_DAY,
  MAX_MESSAGES_PER_SENDER_PER_TREE,
  MAX_TREE_CREATIONS_PER_USER_PER_DAY,
  MESSAGE_ABUSE_WINDOW_MS,
  MESSAGE_COOLDOWN_MS,
  REPORT_REASON_VALUES,
  TREE_CREATION_WINDOW_MS,
  meaningfulText,
  ornamentForSlot,
  validateClientRequestId,
  validateContent,
  validateDeleteTreeRequest,
  validateNickname,
  validateReportDetail,
  validateReportReason,
  validateShareCode,
  validateTitle,
  validateUnlockAt,
  validateBoolean,
  type CollectionResponse,
  type CreateMessageResponse,
  type DeleteMessageResponse,
  type OpenMessageResponse,
  type OpenedMessageView,
  type OrnamentBase,
  type ReportMessageResponse,
  type TreeDetailResponse,
  type TreeSummary,
  type TreeView,
  type TreeViewer,
  type OrnamentView,
  type ReportReason,
} from '@gift-tree/core';
import {
  findMessageById,
  findMessageForTree,
  findOpened,
  findPendingReportByMessage,
  findTreeByOwnerId,
  findTreeByShareCode,
  findUserById,
  getAdminReportRow,
} from './queries.js';
import {
  generateShareCode,
  newId,
  nowIso,
  toTreeSummary,
  treeUnlocked,
  type MessageRow,
  type TreeRow,
  type UserRow,
} from './model.js';

interface Counts {
  messageCount: number;
  openedCount: number;
  allOpened: boolean;
}

function getCounts(db: DatabaseSync, treeId: string): Counts {
  const active = db
    .prepare("SELECT COUNT(*) AS count FROM messages WHERE tree_id = ? AND status = 'active'")
    .get(treeId) as unknown as { count: number };
  const opened = db
    .prepare(
      `SELECT COUNT(*) AS count
       FROM opened_messages o JOIN messages m ON m.id = o.message_id
       WHERE o.tree_id = ? AND m.status = 'active'`,
    )
    .get(treeId) as unknown as { count: number };
  return {
    messageCount: active.count,
    openedCount: opened.count,
    allOpened: active.count > 0 && opened.count === active.count,
  };
}

function loadTreeByCode(db: DatabaseSync, rawShareCode: unknown): TreeRow {
  const shareCode = validateShareCode(rawShareCode);
  const tree = shareCode ? findTreeByShareCode(db, shareCode) : undefined;
  if (!tree) {
    throw new AppError('TREE_NOT_FOUND', 404, '这棵圣诞树不存在，可能已经被删除了');
  }
  if (tree.status === 'blocked') {
    throw new AppError('TREE_BLOCKED', 403, '这棵圣诞树暂时被屏蔽了');
  }
  return tree;
}

function requireTreeOwner(db: DatabaseSync, user: UserRow, rawShareCode: unknown): TreeRow {
  const tree = loadTreeByCode(db, rawShareCode);
  if (tree.owner_id !== user.id) {
    throw new AppError('NOT_TREE_OWNER', 403, '只有树主人才能进行这个操作');
  }
  return tree;
}

function baseOrnament(message: MessageRow): OrnamentBase {
  return ornamentForSlot(message.slot, message.id, message.id);
}

function pendingReportMessageIds(db: DatabaseSync, treeId: string): Set<string> {
  const rows = db
    .prepare("SELECT message_id FROM reports WHERE tree_id = ? AND status = 'pending'")
    .all(treeId) as unknown as Array<{ message_id: string }>;
  return new Set(rows.map((row) => row.message_id));
}

function openedAtByMessage(db: DatabaseSync, treeId: string): Map<string, string> {
  const rows = db
    .prepare('SELECT message_id, opened_at FROM opened_messages WHERE tree_id = ?')
    .all(treeId) as unknown as Array<{ message_id: string; opened_at: string }>;
  return new Map(rows.map((row) => [row.message_id, row.opened_at]));
}

function activeMessages(db: DatabaseSync, treeId: string): MessageRow[] {
  return db
    .prepare("SELECT * FROM messages WHERE tree_id = ? AND status = 'active' ORDER BY slot ASC")
    .all(treeId) as unknown as MessageRow[];
}

function buildOpenedMessageView(
  message: MessageRow,
  openedAt: string,
  reportPending: boolean,
): OpenedMessageView {
  return {
    id: message.id,
    content: message.content,
    displayName: message.display_name,
    anonymous: Boolean(message.anonymous),
    createdAt: message.created_at,
    openedAt,
    ornament: baseOrnament(message),
    reportPending,
  };
}

/* ------------------------------------------------------------------ */
/* Tree read / create / update / delete                                */
/* ------------------------------------------------------------------ */

export function getTreeDetail(
  db: DatabaseSync,
  rawShareCode: unknown,
  viewerUser: UserRow | null,
  now: Date,
): TreeDetailResponse {
  const tree = loadTreeByCode(db, rawShareCode);
  const isOwner = viewerUser !== null && viewerUser.id === tree.owner_id;
  const isAdmin = viewerUser !== null && viewerUser.role === 'admin';
  const unlocked = treeUnlocked(tree.unlock_at, now);
  const messages = activeMessages(db, tree.id);
  const openedMap = openedAtByMessage(db, tree.id);
  const pendingReports = isOwner ? pendingReportMessageIds(db, tree.id) : new Set<string>();

  const ornaments: OrnamentView[] = messages.map((message) => {
    const base = baseOrnament(message);
    if (!isOwner) return base;
    const openedAt = openedMap.get(message.id) ?? null;
    return {
      ...base,
      opened: openedAt !== null,
      openedAt,
      reportPending: pendingReports.has(message.id),
    };
  });

  let ownerView: TreeView['ownerView'] = null;
  if (isOwner) {
    let openedCount = 0;
    for (const message of messages) {
      if (openedMap.has(message.id)) openedCount += 1;
    }
    ownerView = {
      openedCount,
      allOpened: messages.length > 0 && openedCount === messages.length,
    };
  }

  const viewer: TreeViewer = {
    isOwner,
    isAdmin,
    loggedIn: viewerUser !== null,
    // There is no tree capacity limit; only sealed/unlocked state and ownership stop sending.
    canSend: !isOwner && !unlocked,
    canOpen: isOwner && unlocked,
  };

  const treeView: TreeView = {
    shareCode: tree.share_code,
    title: tree.title,
    ownerUsername: findUserById(db, tree.owner_id)?.username ?? '树主人',
    unlockAt: tree.unlock_at,
    createdAt: tree.created_at,
    unlocked,
    messageCount: messages.length,
    ornaments,
    ownerView,
  };

  return { serverTime: now.toISOString(), tree: treeView, viewer };
}

export function createTree(
  db: DatabaseSync,
  user: UserRow,
  input: { title: unknown; unlockAt: unknown },
  now: Date,
  extraBlockedWords: readonly string[] = [],
): { tree: TreeSummary } {
  if (findTreeByOwnerId(db, user.id)) {
    throw new AppError('TREE_EXISTS', 409, '你已经有一棵圣诞树了，去看看吧');
  }
  const title = validateTitle(input.title, extraBlockedWords);
  const unlockAt = validateUnlockAt(input.unlockAt, now);

  // Anti-abuse: one tree per account exists, but someone could delete/replant to
  // flood the site with meaningless trees. Count creations (including deleted
  // trees) in a rolling 24h window; this is durable across restarts.
  const creationWindowStart = new Date(now.getTime() - TREE_CREATION_WINDOW_MS).toISOString();
  const creationStats = db
    .prepare('SELECT COUNT(*) AS count FROM tree_creation_log WHERE user_id = ? AND created_at >= ?')
    .get(user.id, creationWindowStart) as unknown as { count: number };
  if (creationStats.count >= MAX_TREE_CREATIONS_PER_USER_PER_DAY) {
    throw new AppError('RATE_LIMITED', 429, '今天已经种过好几棵树啦，先照顾好眼前这一棵，明天再来吧');
  }

  const id = newId('t', 10);
  const createdAt = now.toISOString();
  const updatedAt = createdAt;

  for (let attempt = 0; attempt < 8; attempt += 1) {
    const shareCode = generateShareCode();
    if (findTreeByShareCode(db, shareCode)) continue;
    try {
      db.prepare(
        `INSERT INTO trees (id, share_code, owner_id, title, unlock_at, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'active', ?, ?)`,
      ).run(id, shareCode, user.id, title, unlockAt, createdAt, updatedAt);
      db.prepare('INSERT INTO tree_creation_log (user_id, created_at) VALUES (?, ?)').run(user.id, createdAt);
      return {
        tree: {
          shareCode,
          title,
          unlockAt,
          status: 'active',
        },
      };
    } catch (error) {
      const text = String(error);
      if (text.includes('UNIQUE') || text.includes('constraint')) {
        if (findTreeByOwnerId(db, user.id)) {
          throw new AppError('TREE_EXISTS', 409, '你已经有一棵圣诞树了，去看看吧');
        }
        continue;
      }
      throw error;
    }
  }
  throw new Error('Unable to allocate a unique share code');
}

export function updateTreeTitle(
  db: DatabaseSync,
  user: UserRow,
  rawShareCode: unknown,
  input: { title: unknown },
  now: Date,
  extraBlockedWords: readonly string[] = [],
): { tree: TreeSummary } {
  const tree = requireTreeOwner(db, user, rawShareCode);
  const title = validateTitle(input.title, extraBlockedWords);
  db.prepare('UPDATE trees SET title = ?, updated_at = ? WHERE id = ?').run(title, now.toISOString(), tree.id);
  return { tree: { ...toTreeSummary(tree), title } };
}

export function deleteTree(
  db: DatabaseSync,
  user: UserRow,
  rawShareCode: unknown,
  input: { confirmTitle: unknown },
): { ok: true } {
  const tree = requireTreeOwner(db, user, rawShareCode);
  validateDeleteTreeRequest(input.confirmTitle, tree.title);
  db.prepare('DELETE FROM trees WHERE id = ?').run(tree.id);
  return { ok: true };
}

/* ------------------------------------------------------------------ */
/* Messages                                                            */
/* ------------------------------------------------------------------ */

export interface Actor {
  user: UserRow | null;
  visitorId: string;
}

export function createMessage(
  db: DatabaseSync,
  actor: Actor,
  rawShareCode: unknown,
  input: {
    content: unknown;
    anonymous: unknown;
    nickname?: unknown;
    clientRequestId: unknown;
  },
  now: Date,
  extraBlockedWords: readonly string[] = [],
): { status: 200 | 201; body: CreateMessageResponse } {
  const clientRequestId = validateClientRequestId(input.clientRequestId);
  const anonymous = validateBoolean(input.anonymous, 'anonymous', '匿名选项');
  const content = validateContent(input.content, extraBlockedWords);

  const rawNickname = input.nickname;
  const nicknameIsBlank =
    rawNickname === undefined ||
    rawNickname === null ||
    (typeof rawNickname === 'string' && rawNickname.trim() === '');
  let displayName = ANONYMOUS_NAME;
  if (!anonymous) {
    const effectiveNickname = nicknameIsBlank && actor.user ? actor.user.username : rawNickname;
    displayName = validateNickname(effectiveNickname, extraBlockedWords);
  }

  const tree = loadTreeByCode(db, rawShareCode);
  const senderKey = actor.user ? `u:${actor.user.id}` : `g:${actor.visitorId}`;
  const senderUserId = actor.user?.id ?? null;

  if (actor.user && actor.user.id === tree.owner_id) {
    throw new AppError('OWNER_CANNOT_SEND', 403, '这是你自己的圣诞树，把祝福留给朋友吧');
  }

  // Idempotent replay: same sender + tree + client request id returns the original ornament.
  const existing = db
    .prepare(
      "SELECT * FROM messages WHERE tree_id = ? AND sender_key = ? AND client_request_id = ? AND status = 'active'",
    )
    .get(tree.id, senderKey, clientRequestId) as unknown as MessageRow | undefined;
  if (existing) {
    const counts = getCounts(db, tree.id);
    return {
      status: 200,
      body: {
        ornament: baseOrnament(existing),
        messageCount: counts.messageCount,
        duplicate: true,
      },
    };
  }

  if (treeUnlocked(tree.unlock_at, now)) {
    throw new AppError('TREE_SEALED', 409, '揭晓时间已到，祝福已经封存，不能再留言了');
  }

  // Anti-abuse guards (there is no per-tree gift capacity anymore):
  // 1) rolling 24h cap across ALL trees for this sender;
  // 2) identical / near-identical content within 24h (punctuation and emoji ignored);
  // 3) per-tree sender cap + cooldown below.
  const abuseWindowStart = new Date(now.getTime() - MESSAGE_ABUSE_WINDOW_MS).toISOString();
  // The abuse log is durable: deleting a wish or an entire tree does NOT reset
  // the sender's 24h volume / duplicate history.
  const dailyStats = db
    .prepare('SELECT COUNT(*) AS count FROM message_abuse_log WHERE sender_key = ? AND created_at >= ?')
    .get(senderKey, abuseWindowStart) as unknown as { count: number };
  if (dailyStats.count >= MAX_MESSAGES_PER_SENDER_PER_DAY) {
    throw new AppError(
      'MESSAGE_RATE_LIMITED',
      429,
      '今天已经挂了不少祝福啦，把心意留一点给明天吧',
    );
  }
  const duplicateKey = meaningfulText(content);
  const duplicate = db
    .prepare(
      'SELECT 1 AS found FROM message_abuse_log WHERE sender_key = ? AND content_key = ? AND created_at >= ? LIMIT 1',
    )
    .get(senderKey, duplicateKey, abuseWindowStart);
  if (duplicate) {
    throw new AppError('MESSAGE_RATE_LIMITED', 429, '这句祝福刚刚已经挂过啦，换一句新的吧');
  }

  const senderStats = db
    .prepare(
      `SELECT COUNT(*) AS count, MAX(created_at) AS latest
       FROM messages WHERE tree_id = ? AND sender_key = ?`,
    )
    .get(tree.id, senderKey) as unknown as { count: number; latest: string | null };
  if (senderStats.count >= MAX_MESSAGES_PER_SENDER_PER_TREE) {
    throw new AppError('MESSAGE_RATE_LIMITED', 429, '你已经为这棵树挂满 5 颗祝福啦，把机会留给其他朋友吧');
  }
  if (senderStats.latest) {
    const elapsed = now.getTime() - Date.parse(senderStats.latest);
    if (Number.isFinite(elapsed) && elapsed < MESSAGE_COOLDOWN_MS) {
      throw new AppError('MESSAGE_RATE_LIMITED', 429, '挂得有点快，稍等几秒再挂下一颗吧');
    }
  }

  const id = newId('m', 12);
  // Slots only ever grow; deleted rows keep their slot so existing ornaments never move.
  const nextSlot = db
    .prepare('SELECT COALESCE(MAX(slot), -1) + 1 AS next FROM messages WHERE tree_id = ?')
    .get(tree.id) as unknown as { next: number };
  const slot = nextSlot.next;
  const createdAt = now.toISOString();
  try {
    db.prepare(
      `INSERT INTO messages
        (id, tree_id, slot, sender_key, sender_user_id, content, anonymous, display_name, created_at, status, client_request_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`,
    ).run(id, tree.id, slot, senderKey, senderUserId, content, anonymous ? 1 : 0, displayName, createdAt, clientRequestId);
  } catch (error) {
    const text = String(error);
    if (text.includes('UNIQUE') || text.includes('constraint')) {
      const raced = db
        .prepare(
          "SELECT * FROM messages WHERE tree_id = ? AND sender_key = ? AND client_request_id = ? AND status = 'active'",
        )
        .get(tree.id, senderKey, clientRequestId) as unknown as MessageRow | undefined;
      if (raced) {
        const counts = getCounts(db, tree.id);
        return {
          status: 200,
          body: {
            ornament: baseOrnament(raced),
            messageCount: counts.messageCount,
            duplicate: true,
          },
        };
      }
      // Single-process synchronous SQLite writes make slot/lock races unreachable;
      // surface anything unexpected as an internal error rather than a fake "full".
      throw error;
    }
    throw error;
  }

  // Record the send in the durable abuse history and trim entries older than the window.
  db.prepare('INSERT INTO message_abuse_log (sender_key, content_key, created_at) VALUES (?, ?, ?)').run(
    senderKey,
    duplicateKey,
    createdAt,
  );
  db.prepare('DELETE FROM message_abuse_log WHERE created_at < ?').run(abuseWindowStart);

  const counts = getCounts(db, tree.id);
  return {
    status: 201,
    body: {
      ornament: ornamentForSlot(slot, id, id),
      messageCount: counts.messageCount,
      duplicate: false,
    },
  };
}

export function openMessage(
  db: DatabaseSync,
  user: UserRow,
  rawShareCode: unknown,
  rawMessageId: unknown,
  now: Date,
): OpenMessageResponse {
  const tree = requireTreeOwner(db, user, rawShareCode);
  if (!treeUnlocked(tree.unlock_at, now)) {
    throw new AppError('TREE_LOCKED', 409, '还没到揭晓时间，再等等吧');
  }
  const messageId = typeof rawMessageId === 'string' ? rawMessageId : '';
  const message = messageId ? findMessageForTree(db, tree.id, messageId) : undefined;
  if (!message || message.status !== 'active') {
    throw new AppError('MESSAGE_NOT_FOUND', 404, '这条祝福不存在或已经被删除了');
  }

  let opened = findOpened(db, tree.id, message.id);
  if (!opened) {
    db.prepare(
      'INSERT OR IGNORE INTO opened_messages (tree_id, message_id, owner_user_id, opened_at) VALUES (?, ?, ?, ?)',
    ).run(tree.id, message.id, user.id, now.toISOString());
    opened = findOpened(db, tree.id, message.id);
  }
  const openedAt = opened?.opened_at ?? now.toISOString();
  const counts = getCounts(db, tree.id);
  const pending = findPendingReportByMessage(db, message.id) !== undefined;

  return {
    message: buildOpenedMessageView(message, openedAt, pending),
    openedAt,
    openedCount: counts.openedCount,
    messageCount: counts.messageCount,
    allOpened: counts.allOpened,
  };
}

export function getCollection(db: DatabaseSync, user: UserRow, rawShareCode: unknown, now: Date): CollectionResponse {
  const tree = requireTreeOwner(db, user, rawShareCode);
  if (!treeUnlocked(tree.unlock_at, now)) {
    throw new AppError('TREE_LOCKED', 409, '还没到揭晓时间，再等等吧');
  }
  const rows = db
    .prepare(
      `SELECT m.*, o.opened_at AS opened_at
       FROM messages m
       JOIN opened_messages o ON o.message_id = m.id AND o.tree_id = m.tree_id
       WHERE m.tree_id = ? AND m.status = 'active'
       ORDER BY o.opened_at ASC, m.slot ASC`,
    )
    .all(tree.id) as unknown as Array<MessageRow & { opened_at: string }>;
  const pending = pendingReportMessageIds(db, tree.id);
  const messages = rows.map((row) => buildOpenedMessageView(row, row.opened_at, pending.has(row.id)));
  const counts = getCounts(db, tree.id);
  return {
    messages,
    openedCount: counts.openedCount,
    messageCount: counts.messageCount,
    allOpened: counts.allOpened,
  };
}

export function deleteOpenedMessage(
  db: DatabaseSync,
  user: UserRow,
  rawShareCode: unknown,
  rawMessageId: unknown,
  now: Date,
): DeleteMessageResponse {
  const tree = requireTreeOwner(db, user, rawShareCode);
  const messageId = typeof rawMessageId === 'string' ? rawMessageId : '';
  const message = messageId ? findMessageForTree(db, tree.id, messageId) : undefined;
  if (!message) {
    throw new AppError('MESSAGE_NOT_FOUND', 404, '这条祝福不存在或已经被删除了');
  }
  if (message.status === 'active') {
    const opened = findOpened(db, tree.id, message.id);
    if (!opened) {
      throw new AppError('MESSAGE_NOT_OPENED', 409, '先拆开这份祝福，再决定是否删除');
    }
    db.prepare("UPDATE messages SET status = 'deleted', deleted_at = ? WHERE id = ?").run(now.toISOString(), message.id);
    db.prepare(
      "UPDATE reports SET status = 'dismissed', resolved_at = ?, resolved_by = NULL WHERE message_id = ? AND status = 'pending'",
    ).run(now.toISOString(), message.id);
  }
  const counts = getCounts(db, tree.id);
  return {
    ok: true,
    messageCount: counts.messageCount,
    openedCount: counts.openedCount,
    allOpened: counts.allOpened,
  };
}

export function reportMessage(
  db: DatabaseSync,
  user: UserRow,
  rawShareCode: unknown,
  rawMessageId: unknown,
  input: { reason: unknown; detail?: unknown },
  now: Date,
): { status: 200 | 201; body: ReportMessageResponse } {
  const tree = requireTreeOwner(db, user, rawShareCode);
  if (!treeUnlocked(tree.unlock_at, now)) {
    throw new AppError('TREE_LOCKED', 409, '还没到揭晓时间，再等等吧');
  }
  const messageId = typeof rawMessageId === 'string' ? rawMessageId : '';
  const message = messageId ? findMessageForTree(db, tree.id, messageId) : undefined;
  if (!message || message.status !== 'active') {
    throw new AppError('MESSAGE_NOT_FOUND', 404, '这条祝福不存在或已经被删除了');
  }
  if (!findOpened(db, tree.id, message.id)) {
    throw new AppError('MESSAGE_NOT_OPENED', 409, '拆开这份祝福后才能举报');
  }

  const reason = validateReportReason(input.reason);
  const detail = validateReportDetail(input.detail);

  const existing = findPendingReportByMessage(db, message.id);
  if (existing) {
    return {
      status: 200,
      body: { reportId: existing.id, alreadyReported: true, reportPending: true },
    };
  }

  const reportId = newId('r', 10);
  try {
    db.prepare(
      `INSERT INTO reports (id, tree_id, message_id, reporter_user_id, reason, detail, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`,
    ).run(reportId, tree.id, message.id, user.id, reason, detail, now.toISOString());
  } catch (error) {
    const text = String(error);
    if (text.includes('UNIQUE') || text.includes('constraint')) {
      const pending = findPendingReportByMessage(db, message.id);
      if (pending) {
        return {
          status: 200,
          body: { reportId: pending.id, alreadyReported: true, reportPending: true },
        };
      }
    }
    throw error;
  }
  return {
    status: 201,
    body: { reportId, alreadyReported: false, reportPending: true },
  };
}

/** Kept for potential future admin linking; returns false when the report cannot be linked. */
export function reportExists(db: DatabaseSync, reportId: string): boolean {
  return getAdminReportRow(db, reportId) !== undefined;
}

export { REPORT_REASON_VALUES, MAX_MESSAGE_LENGTH, nowIso };
export type { ReportReason };
