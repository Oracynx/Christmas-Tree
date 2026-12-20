/**
 * Lightweight, dependency-free local moderation.
 *
 * This is a first line of defence, not a complete content safety service.
 * Production deployments that need stronger coverage should additionally
 * review reports in the admin panel and/or integrate a dedicated moderation
 * API (Tencent Cloud TMS, WeChat msgSecCheck, etc.) before `createMessage`.
 *
 * Hardening notes:
 * - NFKC normalisation folds full-width and compatibility forms.
 * - Zero-width / bidi / soft-hyphen format characters are stripped before checks.
 * - Common obfuscations are folded for matching (spaces between characters,
 *   `x[.]com` / `x。com` / `x[dot]`-style links, spaced phone digits).
 * - Text stored in the database is the original (trimmed) user text; only the
 *   safety check uses these normalised candidates.
 */

export type SafetyReason = 'link' | 'contact' | 'blocked_word' | 'markup';

export interface SafetyResult {
  ok: boolean;
  reason?: SafetyReason;
  message?: string;
}

const SAFETY_MESSAGES: Record<SafetyReason, string> = {
  link: '暂不支持链接或网址',
  contact: '暂不支持手机号、微信号等联系方式',
  blocked_word: '包含不当用语，请修改后再试',
  markup: '暂不支持 HTML 代码或脚本',
};

/**
 * Curated base list. Deliberately focused on clearly disallowed / spammy terms
 * rather than broad words that would block ordinary holiday wishes.
 */
export const DEFAULT_BLOCKED_WORDS: readonly string[] = [
  // gambling / fraud / spam
  '赌博',
  '賭博',
  '博彩',
  '网赌',
  '六合彩',
  '刷单',
  '返利',
  '兼职日结',
  '高利贷',
  '裸贷',
  '套现',
  '洗钱',
  '诈骗',
  '詐騙',
  '传销',
  '办证',
  '假证',
  '发票代开',
  '木马',
  '钓鱼网站',
  '外挂',
  // drugs / weapons
  '毒品',
  '冰毒',
  '海洛因',
  '大麻',
  '摇头丸',
  '枪支',
  '槍支',
  '弹药',
  '彈藥',
  '爆炸物',
  '迷药',
  '迷藥',
  '催情药',
  '催情藥',
  // sexual / exploitative
  '色情',
  '裸聊',
  '约炮',
  '約炮',
  '嫖娼',
  '卖淫',
  '賣淫',
  '卖卵',
  '代孕',
  '儿童色情',
  '兒童色情',
  '偷拍',
  '偷窥',
  '偷窺',
  // hate / harmful
  '邪教',
  '法轮功',
  '自杀',
  '自殺',
  '自残',
  '自殘',
  '暴力恐怖',
  // english spam / adult keywords
  'porn',
  'nudes',
  'escort',
  'casino',
  'betting',
  'viagra',
];

const URL_PATTERN =
  /(?:https?:\/\/|hxxps?:\/\/|www\.|[a-z0-9][a-z0-9-]{0,62}\.(?:com|cn|net|org|top|xyz|cc|vip|link|me|io|shop|site|club|info|biz|dev|app|ly|gg|to|tv|co|ai|online|store|fun|live|pro|icu|buzz|wiki|cloud|tech|space|website|ru|uk|de|fr|jp|it|es|nl|ca|au|in|us|br|kr|hk|tw|sg|my|id|ph|vn|th|tr|pl|se|no|fi|dk|ch|at|be|cz|pt|gr|ie|il|ae|sa|mx|ar|cl)(?:\/|\b)|t\.me\/|discord\.gg\/|(?:\d{1,3}\.){3}\d{1,3}(?::\d{2,5})?(?:\/|\b))/i;

const MOBILE_PATTERN = /(?<!\d)(?:\+?86)?1[3-9]\d{9}(?!\d)/;
const LANDLINE_PATTERN = /(?<!\d)0\d{2,3}\d{7,8}(?!\d)/;

const CONTACT_PATTERNS: readonly RegExp[] = [
  /(?:加|添加|联系|私聊|私信|找)\s*(?:我|本人|一下)?\s*(?:v|vx|v信|微信|weixin|wechat|wx|qq|扣扣|企鹅)\s*(?:号|群)?\s*[:：]?\s*[a-z0-9_-]{3,}/i,
  /(?:加|添加|联系|私聊|私信|找)\s*(?:我|本人|一下)?\s*(?:微信|weixin|wechat|vx|v信|wx|qq|扣扣|企鹅)/i,
  /(?:微信|vx|v信|wx|qq|扣扣)\s*(?:号|群)?\s*[:：]?\s*[a-z0-9_-]{3,}/i,
  /(?:^|[^a-z0-9])v\s*[:：]\s*(?=[a-z0-9_-]{4,})(?=[a-z0-9_-]*[a-z])[a-z0-9_-]+/i,
  /(?:扫码|二维码).{0,6}(?:领取|返现|加|进群)/i,
];

const MARKUP_PATTERN =
  /<\s*\/?\s*(?:script|iframe|object|embed|svg|img|style|link|meta|form|input|body|html|video|audio)\b|javascript\s*:|on(?:error|load|click|mouseover|focus)\s*=/i;

const FORMAT_CHARS = /[\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206f\ufeff]/g;

function normaliseForCheck(text: string): string {
  return text
    .normalize('NFKC')
    .replace(FORMAT_CHARS, '')
    .toLowerCase()
    .replace(/[\u3000\s]+/g, ' ')
    .trim();
}

/** Candidate for link matching: folds [.] / (.) / 。 into dots and removes spaces. */
function linkCandidate(normalised: string): string {
  return normalised
    .replace(/\[\s*(?:\.|dot)\s*\]|\(\s*(?:\.|dot)\s*\)|。|｡/gi, '.')
    .replace(/\s+/g, '');
}

/** Candidate for blocked-word matching: strips spaces, punctuation and separators. */
function compactCandidate(normalised: string): string {
  return normalised.replace(/[\s\-_·•*~|.,，、/+&=~^]+/g, '');
}

/** Candidate for contact matching: strips spaces and separators, keeps ':' and ids. */
function contactCandidate(normalised: string): string {
  return normalised.replace(/[\s\-_·•*~|,，、/+&=~^]+/g, '');
}

/** Digits candidate for phone matching: drops separators and folds letter O to zero. */
function digitCandidate(normalised: string): string {
  return normalised.replace(/[\s\-_.·()（）]/g, '').replace(/o/g, '0');
}

/** Small leet-speak fold used only for English blocked words (p0rn, b3tting, ...). */
function leetCandidate(normalised: string): string {
  return normalised
    .replace(/0/g, 'o')
    .replace(/1/g, 'i')
    .replace(/3/g, 'e')
    .replace(/4/g, 'a')
    .replace(/5/g, 's')
    .replace(/7/g, 't')
    .replace(/@/g, 'a')
    .replace(/\$/g, 's');
}

/**
 * Checks text for links, contact details, HTML markup and blocked words.
 * `extraWords` lets the operator add deployment-specific terms via env.
 */
export function checkTextSafety(text: string, extraWords: readonly string[] = []): SafetyResult {
  const lowered = normaliseForCheck(text);

  if (MARKUP_PATTERN.test(lowered)) {
    return { ok: false, reason: 'markup', message: SAFETY_MESSAGES.markup };
  }
  if (URL_PATTERN.test(linkCandidate(lowered))) {
    return { ok: false, reason: 'link', message: SAFETY_MESSAGES.link };
  }

  const digits = digitCandidate(lowered);
  if (MOBILE_PATTERN.test(digits) || LANDLINE_PATTERN.test(digits)) {
    return { ok: false, reason: 'contact', message: SAFETY_MESSAGES.contact };
  }

  const contact = contactCandidate(lowered);
  if (CONTACT_PATTERNS.some((pattern) => pattern.test(contact))) {
    return { ok: false, reason: 'contact', message: SAFETY_MESSAGES.contact };
  }

  const compact = compactCandidate(lowered);
  const leetCompact = compactCandidate(leetCandidate(lowered));
  const words = [...DEFAULT_BLOCKED_WORDS, ...extraWords.map((w) => normaliseForCheck(w.trim()))].filter(
    (w) => w.length >= 2,
  );
  for (const rawWord of words) {
    const normalisedWord = normaliseForCheck(rawWord);
    const word = compactCandidate(normalisedWord);
    if (word.length < 2) continue;
    if (lowered.includes(normalisedWord) || compact.includes(word)) {
      return { ok: false, reason: 'blocked_word', message: SAFETY_MESSAGES.blocked_word };
    }
    // Leet-speak folding for ASCII/latin words: p0rn -> porn, b3tting -> betting.
    if (/^[a-z0-9]+$/.test(word)) {
      const leetWord = compactCandidate(leetCandidate(normalisedWord));
      if (leetWord.length >= 3 && leetCompact.includes(leetWord)) {
        return { ok: false, reason: 'blocked_word', message: SAFETY_MESSAGES.blocked_word };
      }
    }
  }

  return { ok: true };
}

export function parseExtraBlockedWords(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(/[,，\n]/)
    .map((word) => word.trim())
    .filter((word) => word.length >= 2)
    .slice(0, 200);
}
