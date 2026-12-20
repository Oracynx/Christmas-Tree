/** Date / countdown formatting helpers. All times are rendered in the visitor's local time zone. */

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'] as const;

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function parseDate(iso: string | number | Date): Date | null {
  const date = iso instanceof Date ? iso : new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
}

export interface DateTimeFormatOptions {
  /** Include the year. Defaults to true. */
  year?: boolean;
  /** Include the weekday. Defaults to true. */
  weekday?: boolean;
  /** Use a space-free, compact style such as `12 月 25 日 20:00`. */
  compact?: boolean;
}

/**
 * Formats an ISO timestamp in local time:
 * `2026 年 12 月 25 日 周五 20:00` (or `12 月 25 日 20:00` when compact).
 */
export function formatDateTime(input: string | number | Date, options: DateTimeFormatOptions = {}): string {
  const date = parseDate(input);
  if (!date) return '时间未知';
  const { year = true, weekday = true, compact = false } = options;
  const parts: string[] = [];
  if (year) parts.push(`${date.getFullYear()} 年`);
  parts.push(`${date.getMonth() + 1} 月 ${date.getDate()} 日`);
  let text = parts.join(' ');
  if (weekday && !compact) text += ` 周${WEEKDAYS[date.getDay()]}`;
  text += ` ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  return text;
}

/** Short timestamp for letters and lists; adds the year when it is not the current year. */
export function formatDateTimeShort(input: string | number | Date, now = new Date()): string {
  const date = parseDate(input);
  if (!date) return '时间未知';
  const sameYear = date.getFullYear() === now.getFullYear();
  return formatDateTime(date, { year: !sameYear, weekday: false, compact: true });
}

export interface CountdownParts {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  /** Whether there is still time left (strictly greater than zero). */
  active: boolean;
}

/** Splits a remaining duration (ms) into display parts. Rounds up so the last second is visible. */
export function splitCountdown(remainingMs: number): CountdownParts {
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) {
    return { days: 0, hours: 0, minutes: 0, seconds: 0, active: false };
  }
  const totalSeconds = Math.ceil(remainingMs / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return { days, hours, minutes, seconds, active: true };
}

/** Local `<input type="datetime-local">` value, e.g. `2026-12-25T20:00`. */
export function toDatetimeLocalValue(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}T${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

/** Parses a `datetime-local` value as local time. Returns null if it is empty or invalid. */
export function parseDatetimeLocal(value: string): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * The default reveal moment: the next December 25th at 20:00 local time.
 * If this year's moment is already here (or less than a few seconds away), next year's is used.
 */
export function nextRevealDate(now = new Date()): Date {
  const candidate = new Date(now.getFullYear(), 11, 25, 20, 0, 0, 0);
  if (candidate.getTime() <= now.getTime() + 5_000) {
    return new Date(now.getFullYear() + 1, 11, 25, 20, 0, 0, 0);
  }
  return candidate;
}

/** Human-friendly "10 天 03:21:45" style text for compact contexts. */
export function countdownLabel(remainingMs: number): string {
  const { days, hours, minutes, seconds } = splitCountdown(remainingMs);
  const clock = `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`;
  return days > 0 ? `${days} 天 ${clock}` : clock;
}
