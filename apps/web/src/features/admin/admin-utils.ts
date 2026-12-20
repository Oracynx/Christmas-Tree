import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '@gift-tree/core';

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/**
 * Formats an ISO timestamp in the browser's local timezone as `YYYY-MM-DD HH:mm`.
 * The admin console always shows absolute local time so records can be compared with logs.
 */
export function formatDateTime(value: string | null | undefined, fallback = '—'): string {
  if (!value) return fallback;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return fallback;
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

export const PASSWORD_HINT = `至少 ${PASSWORD_MIN_LENGTH} 位，且同时包含字母和数字；不能包含空格，也不能与用户名相同。`;

/** Mirror of the server-side password rule, used for instant feedback before calling the API. */
export function validateNewPassword(password: string, confirm: string, username: string): string | null {
  if (!password) return '请输入新密码';
  if (/\s/.test(password)) return '密码不能包含空格';
  const length = Array.from(password).length;
  if (length < PASSWORD_MIN_LENGTH || length > PASSWORD_MAX_LENGTH) {
    return `密码长度需为 ${PASSWORD_MIN_LENGTH}–${PASSWORD_MAX_LENGTH} 位`;
  }
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return '密码需同时包含字母和数字';
  if (password.toLowerCase() === username.toLowerCase()) return '密码不能与用户名相同';
  if (confirm !== password) return '两次输入的密码不一致';
  return null;
}

const PASSWORD_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const PASSWORD_DIGITS = '23456789';
const PASSWORD_ALPHABET = PASSWORD_LETTERS + PASSWORD_DIGITS;

function randomIndex(max: number): number {
  const cryptoApi = typeof globalThis.crypto !== 'undefined' ? globalThis.crypto : undefined;
  if (cryptoApi && typeof cryptoApi.getRandomValues === 'function') {
    const buffer = new Uint32Array(1);
    cryptoApi.getRandomValues(buffer);
    return (buffer[0] ?? 0) % max;
  }
  return Math.floor(Math.random() * max);
}

/** Generates a 14-character password that always contains letters and digits (no ambiguous glyphs). */
export function generatePassword(length = 14): string {
  const size = Math.max(length, PASSWORD_MIN_LENGTH);
  const chars: string[] = [
    PASSWORD_LETTERS[randomIndex(PASSWORD_LETTERS.length)] ?? 'A',
    PASSWORD_DIGITS[randomIndex(PASSWORD_DIGITS.length)] ?? '1',
  ];
  while (chars.length < size) {
    chars.push(PASSWORD_ALPHABET[randomIndex(PASSWORD_ALPHABET.length)] ?? 'a');
  }
  for (let index = chars.length - 1; index > 0; index -= 1) {
    const swapIndex = randomIndex(index + 1);
    const current = chars[index] ?? '';
    chars[index] = chars[swapIndex] ?? '';
    chars[swapIndex] = current;
  }
  return chars.join('');
}

/** Builds an admin list query string, omitting empty / default values. */
export function buildQuery(params: Record<string, string | number | null | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === null || value === undefined || value === '') continue;
    search.set(key, String(value));
  }
  const query = search.toString();
  return query ? `?${query}` : '';
}

/** First visible glyph of a username, used for the small initials avatars. */
export function usernameInitial(username: string): string {
  const first = Array.from(username.trim())[0];
  return first ? first.toUpperCase() : '?';
}
