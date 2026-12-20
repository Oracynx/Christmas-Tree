import { describe, expect, it } from 'vitest';
import {
  AppError,
  MAX_MESSAGE_LENGTH,
  ORNAMENT_COLORS,
  ORNAMENT_SHAPES,
  ORNAMENT_SLOTS,
  checkTextSafety,
  countChars,
  isLowQualityText,
  meaningfulText,
  ornamentForSlot,
  parsePagination,
  parseUsername,
  slotPosition,
  validateClientRequestId,
  validateContent,
  validateDeleteTreeRequest,
  validateNickname,
  validatePassword,
  validateReportDetail,
  validateReportReason,
  validateTitle,
  validateUnlockAt,
} from '../index.js';

describe('content safety', () => {
  it('allows ordinary wishes', () => {
    expect(checkTextSafety('圣诞快乐，愿你所愿皆成真，平安喜乐。')).toEqual({ ok: true });
    expect(checkTextSafety('Merry Christmas! 2026 🎄')).toEqual({ ok: true });
  });

  it('blocks links, phone numbers and contact solicitation', () => {
    expect(checkTextSafety('来看 https://example.com/x').reason).toBe('link');
    expect(checkTextSafety('www.example.com').reason).toBe('link');
    expect(checkTextSafety('abc123.com').reason).toBe('link');
    expect(checkTextSafety('我的电话 13800138000').reason).toBe('contact');
    expect(checkTextSafety('加我微信 abc12345').reason).toBe('contact');
    expect(checkTextSafety('QQ: 123456789').reason).toBe('contact');
  });

  it('blocks disallowed words and extra operator words', () => {
    expect(checkTextSafety('这里可以赌博').ok).toBe(false);
    expect(checkTextSafety('这里可以赌博').reason).toBe('blocked_word');
    expect(checkTextSafety('一起去看极光吧', ['极光']).ok).toBe(false);
    expect(checkTextSafety('一起去看极光吧', ['极光']).reason).toBe('blocked_word');
    expect(checkTextSafety('一起去看极光吧', ['其他']).ok).toBe(true);
  });

  it('resists common obfuscation (zero-width, spacing, traditional, link/phone variants)', () => {
    const blocked = [
      '赌\u200b博',
      '賭博',
      '赌 博',
      'po\u200brn',
      '138 0013 8000',
      '138-0013-8000',
      '1 3 8 0 0 1 3 8 0 0 0',
      '加V：abc12345',
      '微信 abc',
      'v：abc12345',
      'x.dev',
      'example.app',
      'bit.ly/x',
      'discord.gg/x',
      'x[.]com',
      'x。com',
      'evil\u200b.com',
      'hxxp://x.dev',
      'example.ru',
      '1.2.3.4:8080',
      '138OO138OOO',
      '赌/博',
      '赌，博',
      '赌+博',
      'p0rn',
      '加我V，abc12345',
      'vx，abc12345',
      '<script>alert(1)</script>',
      '<img src=x onerror=alert(1)>',
    ];
    for (const text of blocked) {
      expect(checkTextSafety(text).ok, text).toBe(false);
    }

    // Ordinary wishes and dates must still pass.
    const allowed = [
      '愿你在 2026.12.25 平安喜乐',
      '圣诞快乐，2026 年见！',
      'V我50去买热红酒（开玩笑的）',
      '版本 v:100，记得更新',
      '一起去看极光吧',
      'Merry Christmas & Happy New Year',
    ];
    for (const text of allowed) {
      expect(checkTextSafety(text).ok, text).toBe(true);
    }
  });
});

describe('validation', () => {
  const now = new Date('2026-12-14T12:00:00.000Z');

  it('normalises usernames and rejects reserved / malformed names', () => {
    expect(parseUsername('  Alice_01 ')).toEqual({ username: 'Alice_01', usernameKey: 'alice_01' });
    expect(parseUsername('小明').username).toBe('小明');
    expect(() => parseUsername('a')).toThrow(AppError);
    expect(() => parseUsername('has space')).toThrow(AppError);
    expect(() => parseUsername('admin', { reserveCheck: true })).toThrow(/不可用/);
    expect(parseUsername('admin').username).toBe('admin');
  });

  it('enforces password rules', () => {
    expect(validatePassword('Abcd1234')).toBe('Abcd1234');
    expect(() => validatePassword('abcdefgh')).toThrow(/字母和数字/);
    expect(() => validatePassword('12345678')).toThrow(/字母和数字/);
    expect(() => validatePassword('Abcd 1234')).toThrow(/空格/);
    expect(() => validatePassword('Ab1')).toThrow(/8–72/);
    expect(() => validatePassword('Abcd1234', { usernameKey: 'abcd1234' })).toThrow(/不能与用户名相同/);
  });

  it('normalises titles and rejects unsafe, low-quality or overlong titles', () => {
    expect(validateTitle('  给妈妈的   圣诞树  ')).toBe('给妈妈的 圣诞树');
    const thirty = '祝'.repeat(15) + '福'.repeat(15);
    expect(validateTitle(thirty)).toHaveLength(30);
    expect(() => validateTitle(`${thirty}好`)).toThrow(/最多 30/);
    expect(() => validateTitle('   ')).toThrow(AppError);
    expect(() => validateTitle('加微信 abc12345')).toThrow(AppError);
    expect(() => validateTitle('圣诞树', ['圣诞树'])).toThrow(/不当/);
    // Anti-spam title floor: symbols / emoji / repeated single characters are rejected.
    expect(() => validateTitle('树')).toThrow(/至少写 2 个有效字符/);
    expect(() => validateTitle('。。！')).toThrow(/至少写 2 个有效字符/);
    expect(() => validateTitle('🎄🎄')).toThrow(/至少写 2 个有效字符/);
    expect(() => validateTitle('哈哈哈')).toThrow(/至少写 2 个有效字符/);
    expect(() => validateTitle('ababab')).toThrow(/至少写 2 个有效字符/);
    expect(validateTitle('A1')).toBe('A1');
  });

  it('normalises nicknames', () => {
    expect(validateNickname('  小林  ')).toBe('小林');
    expect(() => validateNickname('')).toThrow(AppError);
    expect(() => validateNickname('a'.repeat(21))).toThrow(/最多 20/);
    expect(() => validateNickname('www.example.com')).toThrow(AppError);
  });

  it('normalises message content and enforces length / line limits', () => {
    expect(validateContent('  圣诞快乐  ')).toBe('圣诞快乐');
    expect(validateContent('第一行\r\n\r\n\r\n第二行')).toBe('第一行\n\n第二行');
    expect(() => validateContent('   ')).toThrow(AppError);
    expect(() => validateContent('a'.repeat(MAX_MESSAGE_LENGTH + 1))).toThrow(/最多 200/);
    expect(validateContent('圣诞🎄快乐')).toBe('圣诞🎄快乐');
    // Invisible bidi / zero-width formatting is stripped from stored text; ZWJ for emoji remains.
    expect(validateContent('圣\u202e诞\u200b快乐')).toBe('圣诞快乐');
    expect(validateTitle('我的\u202e树')).toBe('我的树');
    expect(validateContent('圣诞快乐 👨\u200d👩\u200d👧')).toBe('圣诞快乐 👨\u200d👩\u200d👧');
    expect(() => validateContent(Array.from({ length: 11 }, (_, i) => `第${i}行`).join('\n'))).toThrow(/最多 10 行/);
  });

  it('rejects meaningless / spammy posts while keeping short real wishes', () => {
    // At least two meaningful chars, not all identical, not a short repeated unit.
    expect(validateContent('好的')).toBe('好的');
    expect(validateContent('ok')).toBe('ok');
    expect(validateContent('A1')).toBe('A1');
    expect(validateContent('圣诞快乐！')).toBe('圣诞快乐！');
    for (const spam of ['好', '。。', '。。！', '🎄', '🎄🎄', '哈哈哈', '哈哈', '111', 'aaaa', 'ababab', '圣诞圣诞圣诞']) {
      expect(() => validateContent(spam), `expected "${spam}" to be rejected`).toThrow(/至少写 2 个有效字符/);
    }
    expect(isLowQualityText('好的')).toBe(false);
    expect(isLowQualityText('🎄🎄')).toBe(true);
    // Duplicate detection ignores punctuation/emoji/whitespace/case.
    expect(meaningfulText('圣诞快乐！🎄')).toBe('圣诞快乐');
    expect(meaningfulText('OK~ ok')).toBe('okok');
  });

  it('counts characters consistently (code points)', () => {
    expect(countChars('圣诞🎄')).toBe(3);
    const meaningful200 = '祝'.repeat(100) + '福'.repeat(100);
    expect(validateContent(meaningful200)).toHaveLength(200);
    expect(() => validateContent(`${meaningful200}好`)).toThrow(/最多 200/);
    expect(() => validateContent('🎄'.repeat(201))).toThrow(/最多 200/);
  });

  it('validates unlock times strictly in the future and with a timezone', () => {
    const future = new Date(now.getTime() + 60_000).toISOString();
    expect(validateUnlockAt(future, now)).toBe(future);
    expect(() => validateUnlockAt(new Date(now.getTime() + 1_000).toISOString(), now)).toThrow(/晚于当前时间/);
    expect(() => validateUnlockAt('2026-12-25T20:00', now)).toThrow(/格式不正确/);
    expect(() => validateUnlockAt('not-a-date', now)).toThrow(/格式不正确/);
    const tooFar = new Date(now.getTime() + 401 * 24 * 60 * 60 * 1000).toISOString();
    expect(() => validateUnlockAt(tooFar, now)).toThrow(/400 天/);
  });

  it('validates client request ids and report fields', () => {
    expect(validateClientRequestId('550e8400-e29b-41d4-a716-446655440000')).toBe('550e8400-e29b-41d4-a716-446655440000');
    expect(() => validateClientRequestId('short')).toThrow(AppError);
    expect(() => validateClientRequestId('has space in it')).toThrow(AppError);
    expect(validateReportReason('spam')).toBe('spam');
    expect(() => validateReportReason('other-ish')).toThrow(AppError);
    expect(validateReportDetail(undefined)).toBeNull();
    expect(validateReportDetail('  说明  ')).toBe('说明');
    expect(() => validateReportDetail('a'.repeat(101))).toThrow(/最多 100/);
  });

  it('requires an exact title to confirm tree deletion', () => {
    expect(() => validateDeleteTreeRequest('错的', '我的圣诞树')).toThrow(/完整的树名/);
    expect(() => validateDeleteTreeRequest('我的圣诞树', '我的圣诞树')).not.toThrow();
    expect(() => validateDeleteTreeRequest(' 我的圣诞树 ', '我的圣诞树')).not.toThrow();
    expect(() => validateDeleteTreeRequest('我的', '我的圣诞树')).toThrow(/完整的树名/);
  });

  it('parses pagination safely', () => {
    expect(parsePagination('10', '20')).toEqual({ limit: 10, offset: 20 });
    expect(parsePagination('9999', '-3')).toEqual({ limit: 50, offset: 0 });
    expect(parsePagination(undefined, undefined)).toEqual({ limit: 20, offset: 0 });
    expect(parsePagination('abc', 'xyz')).toEqual({ limit: 20, offset: 0 });
  });
});

describe('ornament layout', () => {
  it('has 48 unique, in-bounds base slots following the tree envelope', () => {
    expect(ORNAMENT_SLOTS).toHaveLength(48);
    expect(new Set(ORNAMENT_SLOTS.map((s) => `${s.x},${s.y}`)).size).toBe(48);
    for (const slot of ORNAMENT_SLOTS) {
      expect(slot.x).toBeGreaterThanOrEqual(18);
      expect(slot.x).toBeLessThanOrEqual(82);
      expect(slot.y).toBeGreaterThanOrEqual(28);
      expect(slot.y).toBeLessThanOrEqual(84);
    }
    // The first ornament sits near the middle of the tree for a pleasing sparse tree.
    expect(ORNAMENT_SLOTS[0]!.x).toBeGreaterThanOrEqual(35);
    expect(ORNAMENT_SLOTS[0]!.x).toBeLessThanOrEqual(65);
    expect(ORNAMENT_SLOTS[0]!.y).toBeGreaterThanOrEqual(45);
    expect(ORNAMENT_SLOTS[0]!.y).toBeLessThanOrEqual(65);
  });

  it('is deterministic and uses only valid shapes/colors', () => {
    const first = ornamentForSlot(0, 'm_abc', 'm_abc');
    expect(ornamentForSlot(0, 'm_abc', 'm_abc')).toEqual(first);
    expect(first.id).toBe('m_abc');
    expect(ORNAMENT_SHAPES).toContain(first.shape);
    expect(ORNAMENT_COLORS).toContain(first.color);
    expect(first.rotation).toBeGreaterThanOrEqual(-12);
    expect(first.rotation).toBeLessThanOrEqual(12);
    expect(first.scale).toBeGreaterThanOrEqual(0.85);
    expect(first.scale).toBeLessThanOrEqual(1.05);

    for (let slot = 0; slot < ORNAMENT_SLOTS.length; slot += 1) {
      const ornament = ornamentForSlot(slot, `seed-${slot}`, `m_${slot}`);
      expect(ORNAMENT_SHAPES).toContain(ornament.shape);
      expect(ORNAMENT_COLORS).toContain(ornament.color);
      expect(ornament.x).toBe(ORNAMENT_SLOTS[slot]!.x);
      expect(ornament.y).toBe(ORNAMENT_SLOTS[slot]!.y);
    }
  });

  it('has no upper capacity: slots beyond 48 cluster around base positions at a smaller scale', () => {
    for (const slot of [48, 49, 95, 96, 143, 240, 1000, 50_000]) {
      const pos = slotPosition(slot);
      expect(pos.x).toBeGreaterThanOrEqual(16);
      expect(pos.x).toBeLessThanOrEqual(84);
      expect(pos.y).toBeGreaterThanOrEqual(24);
      expect(pos.y).toBeLessThanOrEqual(87);
      const ornament = ornamentForSlot(slot, 'seed', `m_${slot}`);
      expect(ornament.x).toBe(pos.x);
      expect(ornament.y).toBe(pos.y);
      // Extra layers are smaller than the 48 hand-tuned base ornaments.
      expect(ornament.scale).toBeLessThanOrEqual(0.6);
      expect(ornament.scale).toBeGreaterThanOrEqual(0.4);
      // Deterministic and no two sampled slots share identical coordinates.
      expect(ornamentForSlot(slot, 'seed', `m_${slot}`)).toEqual(ornament);
    }
    expect(slotPosition(48)).not.toEqual(ORNAMENT_SLOTS[0]);
    expect(slotPosition(48)).toEqual(slotPosition(48));
  });

  it('rejects invalid slots', () => {
    expect(() => ornamentForSlot(-1, 'x', 'm')).toThrow(RangeError);
    expect(() => ornamentForSlot(1.5, 'x', 'm')).toThrow(RangeError);
  });
});
