import {
  MAX_MESSAGE_LENGTH,
  MAX_MESSAGE_LINES,
  MAX_NICKNAME_LENGTH,
  MAX_REPORT_DETAIL_LENGTH,
  MAX_TITLE_LENGTH,
  MAX_UNLOCK_AHEAD_DAYS,
  MIN_MEANINGFUL_CHARS,
  MIN_TITLE_LENGTH,
  MIN_UNLOCK_LEAD_MS,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  REPORT_REASON_VALUES,
  USERNAME_MAX_LENGTH,
  USERNAME_MIN_LENGTH,
  type ReportReason,
} from './constants.js';
import { checkTextSafety } from './content-safety.js';
import { AppError, validationError } from './errors.js';

export function countChars(value: string): number {
  return Array.from(value).length;
}

/** Reserved names that could be confused with staff. Admin seeding bypasses this check. */
export const RESERVED_USERNAMES: readonly string[] = [
  'admin',
  'administrator',
  'root',
  'system',
  '管理员',
  '官方',
  '客服',
];

const USERNAME_PATTERN = /^[A-Za-z0-9_\u3400-\u4dbf\u4e00-\u9fff]{2,20}$/;
// C0/C1 controls plus invisible format / bidi / zero-width characters.
// U+200D (zero-width joiner) is intentionally kept so emoji sequences survive.
const CONTROL_CHARS =
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b\u200c\u200e\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206f\ufeff]/g;
const SINGLE_LINE_WHITESPACE = /[\s\u3000]+/g;
const ISO_DATETIME_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:?\d{2})$/;
const CLIENT_REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

function requireString(value: unknown, field: string, label: string): string {
  if (typeof value !== 'string') {
    throw validationError(`请输入${label}`, field);
  }
  return value;
}

function safetyMessage(prefix: string, message: string): string {
  return `${prefix}${message}`;
}

/**
 * Letters / digits / CJK characters only, NFKC-normalised and lower-cased.
 * Emoji, punctuation, symbols and whitespace are intentionally excluded.
 */
const MEANINGFUL_CHAR = /[\p{L}\p{N}]/u;

export function meaningfulText(value: string): string {
  let out = '';
  for (const char of value.normalize('NFKC').toLowerCase()) {
    if (MEANINGFUL_CHAR.test(char)) out += char;
  }
  return out;
}

/**
 * Anti-spam quality floor for wish text and tree titles: at least two meaningful
 * characters, not all the same character, and not a short unit repeated 3+ times
 * (e.g. "ababab", "圣诞圣诞圣诞"). Punctuation/emoji-only posts are rejected.
 */
export function isLowQualityText(value: string): boolean {
  const chars = Array.from(meaningfulText(value));
  if (chars.length < MIN_MEANINGFUL_CHARS) return true;
  if (new Set(chars).size < 2) return true;
  const compact = chars.join('');
  if (compact.length >= 6 && /^(.{1,4})\1+$/.test(compact)) return true;
  return false;
}

export interface ParsedUsername {
  username: string;
  usernameKey: string;
}

export function parseUsername(raw: unknown, options: { reserveCheck?: boolean } = {}): ParsedUsername {
  const value = requireString(raw, 'username', '用户名').normalize('NFKC').trim();
  if (!USERNAME_PATTERN.test(value)) {
    throw validationError(
      `用户名需为 ${USERNAME_MIN_LENGTH}–${USERNAME_MAX_LENGTH} 位中英文、数字或下划线`,
      'username',
    );
  }
  const usernameKey = value.toLowerCase();
  if (options.reserveCheck && RESERVED_USERNAMES.includes(usernameKey)) {
    throw validationError('该用户名不可用，请换一个', 'username');
  }
  return { username: value, usernameKey };
}

export function validatePassword(raw: unknown, options: { usernameKey?: string } = {}): string {
  const value = requireString(raw, 'password', '密码');
  if (/\s/.test(value)) {
    throw validationError('密码不能包含空格', 'password');
  }
  const length = countChars(value);
  if (length < PASSWORD_MIN_LENGTH || length > PASSWORD_MAX_LENGTH) {
    throw validationError(`密码长度需为 ${PASSWORD_MIN_LENGTH}–${PASSWORD_MAX_LENGTH} 位`, 'password');
  }
  if (!/[A-Za-z]/.test(value) || !/\d/.test(value)) {
    throw validationError('密码需同时包含字母和数字', 'password');
  }
  if (options.usernameKey && value.toLowerCase() === options.usernameKey) {
    throw validationError('密码不能与用户名相同', 'password');
  }
  return value;
}

export function validateNewPassword(raw: unknown, field = 'newPassword'): string {
  try {
    return validatePassword(raw);
  } catch (error) {
    if (error instanceof AppError) {
      throw validationError(error.message, field);
    }
    throw error;
  }
}

function cleanSingleLine(raw: unknown, field: string, label: string): string {
  const value = requireString(raw, field, label);
  return value
    .replace(/\r\n?/g, '\n')
    .replace(CONTROL_CHARS, '')
    .replace(SINGLE_LINE_WHITESPACE, ' ')
    .trim();
}

export function validateTitle(raw: unknown, extraBlockedWords: readonly string[] = []): string {
  const value = cleanSingleLine(raw, 'title', '树名');
  const length = countChars(value);
  if (length < MIN_TITLE_LENGTH) {
    throw validationError('请给圣诞树起个名字', 'title');
  }
  if (length > MAX_TITLE_LENGTH) {
    throw validationError(`树名最多 ${MAX_TITLE_LENGTH} 个字符`, 'title');
  }
  if (isLowQualityText(value)) {
    throw validationError('树名至少写 2 个有效字符（汉字 / 字母 / 数字），不要只写符号、表情或重复字符', 'title');
  }
  const safety = checkTextSafety(value, extraBlockedWords);
  if (!safety.ok) {
    throw validationError(safetyMessage('树名', safety.message ?? '包含不当内容'), 'title');
  }
  return value;
}

export function validateNickname(raw: unknown, extraBlockedWords: readonly string[] = []): string {
  const value = cleanSingleLine(raw, 'nickname', '昵称');
  const length = countChars(value);
  if (length < 1) {
    throw validationError('请填写你的称呼，或选择匿名留言', 'nickname');
  }
  if (length > MAX_NICKNAME_LENGTH) {
    throw validationError(`昵称最多 ${MAX_NICKNAME_LENGTH} 个字符`, 'nickname');
  }
  const safety = checkTextSafety(value, extraBlockedWords);
  if (!safety.ok) {
    throw validationError(safetyMessage('昵称', safety.message ?? '包含不当内容'), 'nickname');
  }
  return value;
}

export function validateContent(raw: unknown, extraBlockedWords: readonly string[] = []): string {
  const original = requireString(raw, 'content', '留言内容');
  let value = original
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, ' ')
    .replace(CONTROL_CHARS, '')
    .split('\n')
    .map((line) => line.replace(/[ \u3000]+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (!value) {
    throw validationError('写下你想说的祝福吧', 'content');
  }
  if (countChars(value) > MAX_MESSAGE_LENGTH) {
    throw validationError(`留言最多 ${MAX_MESSAGE_LENGTH} 个字符`, 'content');
  }
  if (value.split('\n').length > MAX_MESSAGE_LINES) {
    throw validationError(`留言最多 ${MAX_MESSAGE_LINES} 行`, 'content');
  }
  if (isLowQualityText(value)) {
    throw validationError('留言至少写 2 个有效字符（汉字 / 字母 / 数字），不要只写符号、表情或重复字符', 'content');
  }
  const safety = checkTextSafety(value, extraBlockedWords);
  if (!safety.ok) {
    throw validationError(safetyMessage('留言', safety.message ?? '包含不当内容'), 'content');
  }
  return value;
}

export function validateClientRequestId(raw: unknown): string {
  if (typeof raw !== 'string' || !CLIENT_REQUEST_ID_PATTERN.test(raw)) {
    throw validationError('请求标识无效，请刷新页面后重试', 'clientRequestId');
  }
  return raw;
}

export function validateUnlockAt(raw: unknown, now: Date): string {
  const value = requireString(raw, 'unlockAt', '揭晓时间').trim();
  if (!ISO_DATETIME_PATTERN.test(value)) {
    throw validationError('揭晓时间格式不正确', 'unlockAt');
  }
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) {
    throw validationError('揭晓时间格式不正确', 'unlockAt');
  }
  if (timestamp < now.getTime() + MIN_UNLOCK_LEAD_MS) {
    throw validationError('揭晓时间需晚于当前时间', 'unlockAt');
  }
  if (timestamp > now.getTime() + MAX_UNLOCK_AHEAD_DAYS * 24 * 60 * 60 * 1000) {
    throw validationError(`揭晓时间最多可设置到 ${MAX_UNLOCK_AHEAD_DAYS} 天后`, 'unlockAt');
  }
  return new Date(timestamp).toISOString();
}

export function validateReportReason(raw: unknown): ReportReason {
  if (typeof raw !== 'string' || !REPORT_REASON_VALUES.includes(raw as ReportReason)) {
    throw validationError('请选择举报原因', 'reason');
  }
  return raw as ReportReason;
}

export function validateReportDetail(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'string') {
    throw validationError('补充说明格式不正确', 'detail');
  }
  const value = raw
    .replace(/\r\n?/g, '\n')
    .replace(CONTROL_CHARS, '')
    .replace(/\t/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!value) return null;
  if (countChars(value) > MAX_REPORT_DETAIL_LENGTH) {
    throw validationError(`补充说明最多 ${MAX_REPORT_DETAIL_LENGTH} 个字符`, 'detail');
  }
  return value;
}

export function validateDeleteTreeRequest(rawConfirmTitle: unknown, actualTitle: string): void {
  if (typeof rawConfirmTitle !== 'string' || rawConfirmTitle.trim() !== actualTitle) {
    throw validationError('请输入完整的树名以确认删除', 'confirmTitle');
  }
}

export function validateShareCode(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().toLowerCase() : '';
}

export function normaliseSearchQuery(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(CONTROL_CHARS, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 50);
}

export interface Pagination {
  limit: number;
  offset: number;
}

export function parsePagination(
  rawLimit: unknown,
  rawOffset: unknown,
  options: { defaultLimit?: number; maxLimit?: number } = {},
): Pagination {
  const defaultLimit = options.defaultLimit ?? 20;
  const maxLimit = options.maxLimit ?? 50;
  const limitNum = Number.parseInt(typeof rawLimit === 'string' ? rawLimit : '', 10);
  const offsetNum = Number.parseInt(typeof rawOffset === 'string' ? rawOffset : '', 10);
  const limit = Number.isFinite(limitNum) ? Math.min(Math.max(limitNum, 1), maxLimit) : defaultLimit;
  const offset = Number.isFinite(offsetNum) && offsetNum > 0 ? Math.min(offsetNum, 100_000) : 0;
  return { limit, offset };
}

export function validateBoolean(raw: unknown, field: string, label: string): boolean {
  if (typeof raw !== 'boolean') {
    throw validationError(`${label}格式不正确`, field);
  }
  return raw;
}
