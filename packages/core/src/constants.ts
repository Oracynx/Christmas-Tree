export const APP_NAME = 'Christmas Tree';
export const APP_NAME_CN = '圣诞树';
export const APP_TAGLINE = '把祝福留在时间里';
export const ANONYMOUS_NAME = '匿名访客';

/** Developer contact shown in the site footer and docs. */
export const DEVELOPER_QQ = '3888648198';
export const DEVELOPER_QQ_URL = `https://wpa.qq.com/msgrd?v=3&uin=${DEVELOPER_QQ}&site=qq&menu=yes`;

/**
 * Microsoft Clarity project id. Clarity ids are short alphanumeric strings from
 * clarity.microsoft.com; invalid/empty values disable the analytics snippet.
 */
export const CLARITY_PROJECT_ID_PATTERN = /^[A-Za-z0-9]{4,64}$/;

export function normalizeClarityProjectId(raw: unknown): string | null {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!value) return null;
  return CLARITY_PROJECT_ID_PATTERN.test(value) ? value : null;
}

/**
 * Trees no longer have a wish capacity: any number of wishes may be hung.
 * Anti-abuse limits are per sender / per day / per IP instead (see below).
 */

/** A sender may leave at most this many active wishes on one tree. */
export const MAX_MESSAGES_PER_SENDER_PER_TREE = 5;

/** Minimum gap between two new wishes from the same sender on the same tree. */
export const MESSAGE_COOLDOWN_MS = 6_000;

/** Rolling 24h cap on wishes from one sender (account or guest cookie) across all trees. */
export const MAX_MESSAGES_PER_SENDER_PER_DAY = 20;

/** Rolling window used for the per-sender daily wish cap and duplicate-content check. */
export const MESSAGE_ABUSE_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Text-quality floor: at least this many letters/CJK/digits, and not all the same. */
export const MIN_MEANINGFUL_CHARS = 2;

/** Rolling 24h cap on how often one account may create a tree (delete + replant counts). */
export const MAX_TREE_CREATIONS_PER_USER_PER_DAY = 5;

/** Rolling window for the per-account tree-creation cap. */
export const TREE_CREATION_WINDOW_MS = 24 * 60 * 60 * 1000;

export const MAX_MESSAGE_LENGTH = 200;
export const MAX_MESSAGE_LINES = 10;
export const MAX_NICKNAME_LENGTH = 20;
export const MAX_TITLE_LENGTH = 30;
export const MIN_TITLE_LENGTH = 1;
export const MAX_REPORT_DETAIL_LENGTH = 100;
export const MAX_CLIENT_REQUEST_ID_LENGTH = 64;
export const MAX_USER_AGENT_LENGTH = 240;

/** Minimum lead time for an unlock time chosen by a client, in milliseconds. */
export const MIN_UNLOCK_LEAD_MS = 5_000;
export const MAX_UNLOCK_AHEAD_DAYS = 400;

export const USERNAME_MIN_LENGTH = 2;
export const USERNAME_MAX_LENGTH = 20;
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 72;

export const USER_SESSION_TTL_HOURS = 24 * 14;
export const ADMIN_SESSION_TTL_HOURS = 12;

export const REPORT_REASONS = [
  { value: 'spam', label: '垃圾广告' },
  { value: 'harassment', label: '骚扰辱骂' },
  { value: 'sexual', label: '色情低俗' },
  { value: 'illegal', label: '违法有害' },
  { value: 'privacy', label: '侵犯隐私' },
  { value: 'other', label: '其他' },
] as const;

export type ReportReason = (typeof REPORT_REASONS)[number]['value'];

export const REPORT_REASON_VALUES: readonly ReportReason[] = REPORT_REASONS.map((r) => r.value);

export function reportReasonLabel(reason: string): string {
  return REPORT_REASONS.find((r) => r.value === reason)?.label ?? '其他';
}

export const ORNAMENT_SHAPES = ['ball', 'bell', 'gift', 'candy', 'star', 'snowflake'] as const;
export type OrnamentShape = (typeof ORNAMENT_SHAPES)[number];

export const ORNAMENT_COLORS = ['gold', 'crimson', 'ivory', 'blush', 'sky', 'emerald'] as const;
export type OrnamentColor = (typeof ORNAMENT_COLORS)[number];

/** Public URL prefix of an ornament SVG in the web app. */
export function ornamentAssetPath(shape: OrnamentShape, color: OrnamentColor): string {
  return `/assets/ornaments/${shape}-${color}.svg`;
}

export const DEFAULT_TREE_TITLE = '我的圣诞树';
