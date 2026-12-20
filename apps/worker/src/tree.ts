import {
  ANONYMOUS_NAME,
  AppError,
  MAX_MESSAGES_PER_SENDER_PER_DAY,
  MAX_MESSAGES_PER_SENDER_PER_TREE,
  MAX_TREE_CREATIONS_PER_USER_PER_DAY,
  MESSAGE_ABUSE_WINDOW_MS,
  MESSAGE_COOLDOWN_MS,
  TREE_CREATION_WINDOW_MS,
  meaningfulText,
  ornamentForSlot,
  validateBoolean,
  validateClientRequestId,
  validateContent,
  validateDeleteTreeRequest,
  validateNickname,
  validateReportDetail,
  validateReportReason,
  validateShareCode,
  validateTitle,
  validateUnlockAt,
  type CollectionResponse,
  type CreateMessageResponse,
  type DeleteMessageResponse,
  type OpenMessageResponse,
  type OpenedMessageView,
  type OrnamentBase,
  type OrnamentView,
  type ReportMessageResponse,
  type TreeDetailResponse,
  type TreeSummary,
  type TreeView,
  type TreeViewer,
} from '@gift-tree/core';
import type { D1Database } from './env';
import { dbAll, dbBatch, dbFirst, isUniqueError } from './db';
import {
  findActiveMessageByRequestId,
  findMessageById,
  findMessageForTree,
  findOpened,
  findPendingReportByMessage,
  findTreeByOwnerId,
  findTreeById,
  findTreeByShareCode,
  findUserById,
} from './queries';
import {
  generateShareCode,
  newId,
  toTreeSummary,
  treeUnlocked,
  type MessageRow,
  type TreeRow,
  type UserRow,
} from './model';

interface Counts {
  messageCount: number;
  openedCount: number;
  allOpened: boolean;
}

async function getCounts(db: D1Database, treeId: string): Promise<Counts> {
  const row = await dbFirst<{ message_count: number; opened_count: number }>(
    db,
    `SELECT
       (SELECT COUNT(*) FROM messages WHERE tree_id = ? AND status = 'active') AS message_count,
       (SELECT COUNT(*) FROM opened_messages o JOIN messages m ON m.id = o.message_id
         WHERE o.tree_id = ? AND m.status = 'active') AS opened_count`,
    treeId,
    treeId,
  );
  const messageCount = Number(row?.message_count ?? 0);
  const openedCount = Number(row?.opened_count ?? 0);
  return {
    messageCount,
    openedCount,
    allOpened: messageCount > 0 && openedCount === messageCount,
  };
}

async function loadTreeByCode(db: D1Database, rawShareCode: unknown): Promise<TreeRow> {
  const shareCode = validateShareCode(rawShareCode);
  const tree = shareCode ? await findTreeByShareCode(db, shareCode) : null;
  if (!tree) {
    throw new AppError('TREE_NOT_FOUND', 404, '这棵圣诞树不存在，可能已经被删除了');
  }
  if (tree.status === 'blocked') {
    throw new AppError('TREE_BLOCKED', 403, '这棵圣诞树暂时被屏蔽了');
  }
  return tree;
}

async function requireTreeOwner(db: D1Database, user: UserRow, rawShareCode: unknown): Promise<TreeRow> {
  const tree = await loadTreeByCode(db, rawShareCode);
  if (tree.owner_id !== user.id) {
    throw new AppError('NOT_TREE_OWNER', 403, '只有树主人才能进行这个操作');
  }
  return tree;
}

function baseOrnament(message: MessageRow): OrnamentBase {
  return ornamentForSlot(message.slot, message.id, message.id);
}

async function pendingReportMessageIds(db: D1Database, treeId: string): Promise<Set<string>> {
  const rows = await dbAll<{ message_id: string }>(
    db,
    "SELECT message_id FROM reports WHERE tree_id = ? AND status = 'pending'",
    treeId,
  );
  return new Set(rows.map((row) => row.message_id));
}

async function openedAtByMessage(db: D1Database, treeId: string): Promise<Map<string, string>> {
  const rows = await dbAll<{ message_id: string; opened_at: string }>(
    db,
    'SELECT message_id, opened_at FROM opened_messages WHERE tree_id = ?',
    treeId,
  );
  return new Map(rows.map((row) => [row.message_id, row.opened_at]));
}

async function activeMessages(db: D1Database, treeId: string): Promise<MessageRow[]> {
  return dbAll<MessageRow>(
    db,
    "SELECT * FROM messages WHERE tree_id = ? AND status = 'active' ORDER BY slot ASC",
    treeId,
  );
}

function buildOpenedMessageView(message: MessageRow, openedAt: string, reportPending: boolean): OpenedMessageView {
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

/** Deletes a tree and all of its children. Explicit order keeps this safe with or without D1 FK enforcement. */
export async function deleteTreeCascade(db: D1Database, treeId: string): Promise<void> {
  await dbBatch(db, [
    db.prepare('DELETE FROM reports WHERE tree_id = ?').bind(treeId),
    db.prepare('DELETE FROM opened_messages WHERE tree_id = ?').bind(treeId),
    db.prepare('DELETE FROM messages WHERE tree_id = ?').bind(treeId),
    db.prepare('DELETE FROM trees WHERE id = ?').bind(treeId),
  ]);
}

/* ------------------------------------------------------------------ */
/* Tree read / create / update / delete                                */
/* ------------------------------------------------------------------ */

export async function getTreeDetail(
  db: D1Database,
  rawShareCode: unknown,
  viewerUser: UserRow | null,
  now: Date,
): Promise<TreeDetailResponse> {
  const tree = await loadTreeByCode(db, rawShareCode);
  const isOwner = viewerUser !== null && viewerUser.id === tree.owner_id;
  const isAdmin = viewerUser !== null && viewerUser.role === 'admin';
  const unlocked = treeUnlocked(tree.unlock_at, now);
  const messages = await activeMessages(db, tree.id);
  const openedMap = await openedAtByMessage(db, tree.id);
  const pendingReports = isOwner ? await pendingReportMessageIds(db, tree.id) : new Set<string>();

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

  const owner = await findUserById(db, tree.owner_id);
  const treeView: TreeView = {
    shareCode: tree.share_code,
    title: tree.title,
    ownerUsername: owner?.username ?? '树主人',
    unlockAt: tree.unlock_at,
    createdAt: tree.created_at,
    unlocked,
    messageCount: messages.length,
    ornaments,
    ownerView,
  };

  return { serverTime: now.toISOString(), tree: treeView, viewer };
}

export async function createTree(
  db: D1Database,
  user: UserRow,
  input: { title: unknown; unlockAt: unknown },
  now: Date,
  extraBlockedWords: readonly string[] = [],
): Promise<{ tree: TreeSummary }> {
  if (await findTreeByOwnerId(db, user.id)) {
    throw new AppError('TREE_EXISTS', 409, '你已经有一棵圣诞树了，去看看吧');
  }
  const title = validateTitle(input.title, extraBlockedWords);
  const unlockAt = validateUnlockAt(input.unlockAt, now);

  // Anti-abuse: one tree per account exists, but someone could delete/replant to
  // flood the site with meaningless trees. Count creations (including deleted
  // trees) in a rolling 24h window; durable across restarts and isolates.
  const creationWindowStart = new Date(now.getTime() - TREE_CREATION_WINDOW_MS).toISOString();
  const creationStats = await dbFirst<{ count: number }>(
    db,
    'SELECT COUNT(*) AS count FROM tree_creation_log WHERE user_id = ? AND created_at >= ?',
    user.id,
    creationWindowStart,
  );
  if (Number(creationStats?.count ?? 0) >= MAX_TREE_CREATIONS_PER_USER_PER_DAY) {
    throw new AppError('RATE_LIMITED', 429, '今天已经种过好几棵树啦，先照顾好眼前这一棵，明天再来吧');
  }

  const id = newId('t', 10);
  const createdAt = now.toISOString();
  const updatedAt = createdAt;

  for (let attempt = 0; attempt < 8; attempt += 1) {
    const shareCode = generateShareCode();
    if (await findTreeByShareCode(db, shareCode)) continue;
    try {
      // Atomic guard: only insert while the account is still under its 24h creation cap.
      // The log row is inserted in the same batch only when the tree row exists.
      const results = await dbBatch(db, [
        db
          .prepare(
            `INSERT INTO trees (id, share_code, owner_id, title, unlock_at, status, created_at, updated_at)
             SELECT ?, ?, ?, ?, ?, 'active', ?, ?
             WHERE (SELECT COUNT(*) FROM tree_creation_log WHERE user_id = ? AND created_at >= ?) < ?`,
          )
          .bind(
            id,
            shareCode,
            user.id,
            title,
            unlockAt,
            createdAt,
            updatedAt,
            user.id,
            creationWindowStart,
            MAX_TREE_CREATIONS_PER_USER_PER_DAY,
          ),
        db
          .prepare(
            `INSERT INTO tree_creation_log (user_id, created_at)
             SELECT ?, ? WHERE EXISTS (SELECT 1 FROM trees WHERE id = ? AND owner_id = ?)`,
          )
          .bind(user.id, createdAt, id, user.id),
      ]);
      const treeInsert = results[0];
      if (treeInsert && treeInsert.changes === 0) {
        throw new AppError('RATE_LIMITED', 429, '今天已经种过好几棵树啦，先照顾好眼前这一棵，明天再来吧');
      }
      if (!treeInsert || !(await findTreeById(db, id))) {
        throw new AppError('RATE_LIMITED', 429, '今天已经种过好几棵树啦，先照顾好眼前这一棵，明天再来吧');
      }
      return {
        tree: {
          shareCode,
          title,
          unlockAt,
          status: 'active',
        },
      };
    } catch (error) {
      if (error instanceof AppError) throw error;
      if (isUniqueError(error)) {
        if (await findTreeByOwnerId(db, user.id)) {
          throw new AppError('TREE_EXISTS', 409, '你已经有一棵圣诞树了，去看看吧');
        }
        continue; // share-code collision: try another code
      }
      throw error;
    }
  }
  throw new Error('Unable to allocate a unique share code');
}

export async function updateTreeTitle(
  db: D1Database,
  user: UserRow,
  rawShareCode: unknown,
  input: { title: unknown },
  now: Date,
  extraBlockedWords: readonly string[] = [],
): Promise<{ tree: TreeSummary }> {
  const tree = await requireTreeOwner(db, user, rawShareCode);
  const title = validateTitle(input.title, extraBlockedWords);
  await db.prepare('UPDATE trees SET title = ?, updated_at = ? WHERE id = ?').bind(title, now.toISOString(), tree.id).run();
  return { tree: { ...toTreeSummary(tree), title } };
}

export async function deleteTree(
  db: D1Database,
  user: UserRow,
  rawShareCode: unknown,
  input: { confirmTitle: unknown },
): Promise<{ ok: true }> {
  const tree = await requireTreeOwner(db, user, rawShareCode);
  validateDeleteTreeRequest(input.confirmTitle, tree.title);
  await deleteTreeCascade(db, tree.id);
  return { ok: true };
}

/* ------------------------------------------------------------------ */
/* Messages                                                            */
/* ------------------------------------------------------------------ */

export interface Actor {
  user: UserRow | null;
  visitorId: string;
}

const MESSAGE_RATE_LIMITED = (message: string): AppError => new AppError('MESSAGE_RATE_LIMITED', 429, message);

/**
 * Anti-abuse checks in the documented order: 24h sender total → duplicate
 * content (active only) → per-tree sender cap → cooldown. Deleted messages
 * still count toward the daily / per-tree / cooldown limits (matching Node),
 * while only active messages count for duplicate-content detection.
 */
async function diagnoseSendLimits(
  db: D1Database,
  treeId: string,
  senderKey: string,
  contentKey: string,
  now: Date,
): Promise<void> {
  const abuseWindowStart = new Date(now.getTime() - MESSAGE_ABUSE_WINDOW_MS).toISOString();

  const daily = await dbFirst<{ count: number }>(
    db,
    'SELECT COUNT(*) AS count FROM messages WHERE sender_key = ? AND created_at >= ?',
    senderKey,
    abuseWindowStart,
  );
  if (Number(daily?.count ?? 0) >= MAX_MESSAGES_PER_SENDER_PER_DAY) {
    throw MESSAGE_RATE_LIMITED('今天已经挂了不少祝福啦，把心意留一点给明天吧');
  }

  const duplicate = await dbFirst<{ found: number }>(
    db,
    `SELECT 1 AS found FROM messages
     WHERE sender_key = ? AND status = 'active' AND created_at >= ? AND content_key = ? LIMIT 1`,
    senderKey,
    abuseWindowStart,
    contentKey,
  );
  if (duplicate) {
    throw MESSAGE_RATE_LIMITED('这句祝福刚刚已经挂过啦，换一句新的吧');
  }

  const senderStats = await dbFirst<{ count: number; latest: string | null }>(
    db,
    `SELECT COUNT(*) AS count, MAX(created_at) AS latest
     FROM messages WHERE tree_id = ? AND sender_key = ?`,
    treeId,
    senderKey,
  );
  if (Number(senderStats?.count ?? 0) >= MAX_MESSAGES_PER_SENDER_PER_TREE) {
    throw MESSAGE_RATE_LIMITED('你已经为这棵树挂满 5 颗祝福啦，把机会留给其他朋友吧');
  }
  if (senderStats?.latest) {
    const elapsed = now.getTime() - Date.parse(senderStats.latest);
    if (Number.isFinite(elapsed) && elapsed < MESSAGE_COOLDOWN_MS) {
      throw MESSAGE_RATE_LIMITED('挂得有点快，稍等几秒再挂下一颗吧');
    }
  }
}

export async function createMessage(
  db: D1Database,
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
): Promise<{ status: 200 | 201; body: CreateMessageResponse }> {
  // Validation order matches the Node server and docs/API.md.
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

  const tree = await loadTreeByCode(db, rawShareCode);
  const senderKey = actor.user ? `u:${actor.user.id}` : `g:${actor.visitorId}`;
  const senderUserId = actor.user?.id ?? null;

  if (actor.user && actor.user.id === tree.owner_id) {
    throw new AppError('OWNER_CANNOT_SEND', 403, '这是你自己的圣诞树，把祝福留给朋友吧');
  }

  // Idempotent replay: same sender + tree + client request id returns the original ornament.
  const existing = await findActiveMessageByRequestId(db, tree.id, senderKey, clientRequestId);
  if (existing) {
    const counts = await getCounts(db, tree.id);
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

  // Shared replay response: a concurrent retry with the same clientRequestId may
  // have won the race at any point below (before our insert, or during it). Re-check
  // before surfacing a limit error so retries stay idempotent (200 duplicate)
  // instead of turning into a spurious cooldown / per-tree / daily 429.
  const replayIfRaced = async (): Promise<{ status: 200; body: CreateMessageResponse } | null> => {
    const raced = await findActiveMessageByRequestId(db, tree.id, senderKey, clientRequestId);
    if (!raced) return null;
    const counts = await getCounts(db, tree.id);
    return {
      status: 200,
      body: {
        ornament: baseOrnament(raced),
        messageCount: counts.messageCount,
        duplicate: true,
      },
    };
  };

  const contentKey = meaningfulText(content);
  try {
    await diagnoseSendLimits(db, tree.id, senderKey, contentKey, now);
  } catch (error) {
    const raced = await replayIfRaced();
    if (raced) return raced;
    throw error;
  }

  const abuseWindowStart = new Date(now.getTime() - MESSAGE_ABUSE_WINDOW_MS).toISOString();
  const cooldownThreshold = new Date(now.getTime() - MESSAGE_COOLDOWN_MS).toISOString();
  const createdAt = now.toISOString();

  for (let attempt = 0; attempt < 4; attempt += 1) {
    const id = newId('m', 12);
    try {
      // One atomic statement: slot = max+1 and all anti-abuse guards are evaluated
      // inside the same write, so concurrent requests cannot exceed the per-tree
      // cap, the cooldown, the daily cap or the duplicate-content window.
      const result = await db
        .prepare(
          `INSERT INTO messages
             (id, tree_id, slot, sender_key, sender_user_id, content, content_key, anonymous, display_name, created_at, status, client_request_id)
           SELECT
             ?, ?, COALESCE((SELECT MAX(slot) FROM messages WHERE tree_id = ?), -1) + 1,
             ?, ?, ?, ?, ?, ?, ?, 'active', ?
           WHERE (SELECT COUNT(*) FROM messages WHERE sender_key = ? AND created_at >= ?) < ?
             AND NOT EXISTS (
               SELECT 1 FROM messages
               WHERE sender_key = ? AND status = 'active' AND created_at >= ? AND content_key = ?
             )
             AND (SELECT COUNT(*) FROM messages WHERE tree_id = ? AND sender_key = ?) < ?
             AND NOT EXISTS (
               SELECT 1 FROM messages WHERE tree_id = ? AND sender_key = ? AND created_at > ?
             )`,
        )
        .bind(
          id,
          tree.id,
          tree.id,
          senderKey,
          senderUserId,
          content,
          contentKey,
          anonymous ? 1 : 0,
          displayName,
          createdAt,
          clientRequestId,
          senderKey,
          abuseWindowStart,
          MAX_MESSAGES_PER_SENDER_PER_DAY,
          senderKey,
          abuseWindowStart,
          contentKey,
          tree.id,
          senderKey,
          MAX_MESSAGES_PER_SENDER_PER_TREE,
          tree.id,
          senderKey,
          cooldownThreshold,
        )
        .run();

      if (Number(result.meta?.changes ?? 0) === 0) {
        // A concurrent retry may have inserted this exact request; replay it as 200.
        const raced = await replayIfRaced();
        if (raced) return raced;
        // Otherwise another request consumed a limit between our pre-check and the insert.
        await diagnoseSendLimits(db, tree.id, senderKey, contentKey, now);
        throw MESSAGE_RATE_LIMITED('挂得有点快，稍等几秒再挂下一颗吧');
      }

      const inserted = await findMessageById(db, id);
      if (!inserted) throw new Error('Inserted message could not be loaded');
      const counts = await getCounts(db, tree.id);
      return {
        status: 201,
        body: {
          ornament: baseOrnament(inserted),
          messageCount: counts.messageCount,
          duplicate: false,
        },
      };
    } catch (error) {
      if (error instanceof AppError) throw error;
      if (isUniqueError(error)) {
        // Idempotency race: a concurrent retry with the same clientRequestId won.
        const raced = await replayIfRaced();
        if (raced) return raced;
        // Slot / primary-key collision under concurrency: retry with a fresh id.
        continue;
      }
      throw error;
    }
  }
  throw new Error('Unable to insert message after retries');
}

export async function openMessage(
  db: D1Database,
  user: UserRow,
  rawShareCode: unknown,
  rawMessageId: unknown,
  now: Date,
): Promise<OpenMessageResponse> {
  const tree = await requireTreeOwner(db, user, rawShareCode);
  if (!treeUnlocked(tree.unlock_at, now)) {
    throw new AppError('TREE_LOCKED', 409, '还没到揭晓时间，再等等吧');
  }
  const messageId = typeof rawMessageId === 'string' ? rawMessageId : '';
  const message = messageId ? await findMessageForTree(db, tree.id, messageId) : null;
  if (!message || message.status !== 'active') {
    throw new AppError('MESSAGE_NOT_FOUND', 404, '这条祝福不存在或已经被删除了');
  }

  let opened = await findOpened(db, tree.id, message.id);
  if (!opened) {
    await db
      .prepare(
        'INSERT OR IGNORE INTO opened_messages (tree_id, message_id, owner_user_id, opened_at) VALUES (?, ?, ?, ?)',
      )
      .bind(tree.id, message.id, user.id, now.toISOString())
      .run();
    opened = await findOpened(db, tree.id, message.id);
  }
  const openedAt = opened?.opened_at ?? now.toISOString();
  const counts = await getCounts(db, tree.id);
  const pending = (await findPendingReportByMessage(db, message.id)) !== null;

  return {
    message: buildOpenedMessageView(message, openedAt, pending),
    openedAt,
    openedCount: counts.openedCount,
    messageCount: counts.messageCount,
    allOpened: counts.allOpened,
  };
}

export async function getCollection(
  db: D1Database,
  user: UserRow,
  rawShareCode: unknown,
  now: Date,
): Promise<CollectionResponse> {
  const tree = await requireTreeOwner(db, user, rawShareCode);
  if (!treeUnlocked(tree.unlock_at, now)) {
    throw new AppError('TREE_LOCKED', 409, '还没到揭晓时间，再等等吧');
  }
  const rows = await dbAll<MessageRow & { opened_at: string }>(
    db,
    `SELECT m.*, o.opened_at AS opened_at
     FROM messages m
     JOIN opened_messages o ON o.message_id = m.id AND o.tree_id = m.tree_id
     WHERE m.tree_id = ? AND m.status = 'active'
     ORDER BY o.opened_at ASC, m.slot ASC`,
    tree.id,
  );
  const pending = await pendingReportMessageIds(db, tree.id);
  const messages = rows.map((row) => buildOpenedMessageView(row, row.opened_at, pending.has(row.id)));
  const counts = await getCounts(db, tree.id);
  return {
    messages,
    openedCount: counts.openedCount,
    messageCount: counts.messageCount,
    allOpened: counts.allOpened,
  };
}

export async function deleteOpenedMessage(
  db: D1Database,
  user: UserRow,
  rawShareCode: unknown,
  rawMessageId: unknown,
  now: Date,
): Promise<DeleteMessageResponse> {
  const tree = await requireTreeOwner(db, user, rawShareCode);
  const messageId = typeof rawMessageId === 'string' ? rawMessageId : '';
  const message = messageId ? await findMessageForTree(db, tree.id, messageId) : null;
  if (!message) {
    throw new AppError('MESSAGE_NOT_FOUND', 404, '这条祝福不存在或已经被删除了');
  }
  if (message.status === 'active') {
    const opened = await findOpened(db, tree.id, message.id);
    if (!opened) {
      throw new AppError('MESSAGE_NOT_OPENED', 409, '先拆开这份祝福，再决定是否删除');
    }
    await dbBatch(db, [
      db
        .prepare("UPDATE messages SET status = 'deleted', deleted_at = ? WHERE id = ?")
        .bind(now.toISOString(), message.id),
      db
        .prepare(
          "UPDATE reports SET status = 'dismissed', resolved_at = ?, resolved_by = NULL WHERE message_id = ? AND status = 'pending'",
        )
        .bind(now.toISOString(), message.id),
    ]);
  }
  const counts = await getCounts(db, tree.id);
  return {
    ok: true,
    messageCount: counts.messageCount,
    openedCount: counts.openedCount,
    allOpened: counts.allOpened,
  };
}

export async function reportMessage(
  db: D1Database,
  user: UserRow,
  rawShareCode: unknown,
  rawMessageId: unknown,
  input: { reason: unknown; detail?: unknown },
  now: Date,
): Promise<{ status: 200 | 201; body: ReportMessageResponse }> {
  const tree = await requireTreeOwner(db, user, rawShareCode);
  if (!treeUnlocked(tree.unlock_at, now)) {
    throw new AppError('TREE_LOCKED', 409, '还没到揭晓时间，再等等吧');
  }
  const messageId = typeof rawMessageId === 'string' ? rawMessageId : '';
  const message = messageId ? await findMessageForTree(db, tree.id, messageId) : null;
  if (!message || message.status !== 'active') {
    throw new AppError('MESSAGE_NOT_FOUND', 404, '这条祝福不存在或已经被删除了');
  }
  if (!(await findOpened(db, tree.id, message.id))) {
    throw new AppError('MESSAGE_NOT_OPENED', 409, '拆开这份祝福后才能举报');
  }

  const reason = validateReportReason(input.reason);
  const detail = validateReportDetail(input.detail);

  const existing = await findPendingReportByMessage(db, message.id);
  if (existing) {
    return {
      status: 200,
      body: { reportId: existing.id, alreadyReported: true, reportPending: true },
    };
  }

  const reportId = newId('r', 10);
  try {
    await db
      .prepare(
        `INSERT INTO reports (id, tree_id, message_id, reporter_user_id, reason, detail, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`,
      )
      .bind(reportId, tree.id, message.id, user.id, reason, detail, now.toISOString())
      .run();
  } catch (error) {
    if (isUniqueError(error)) {
      const pending = await findPendingReportByMessage(db, message.id);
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
