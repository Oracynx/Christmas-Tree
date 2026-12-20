/**
 * Web Crypto based primitives for the Workers runtime.
 *
 * Passwords use PBKDF2-SHA256 (150,000 iterations, random 16-byte salt) and are
 * stored as `pbkdf2$<iterations>$<salt-b64url>$<hash-b64url>`. This is a
 * different format from the Node server's scrypt hashes, so the two databases
 * are not interchangeable (documented in docs/CF_WORKER.md).
 */

const encoder = new TextEncoder();

export const PBKDF2_PREFIX = 'pbkdf2';
export const PBKDF2_ITERATIONS = 150_000;
export const PBKDF2_HASH = 'SHA-256';
const PBKDF2_SALT_BYTES = 16;
const PBKDF2_KEY_BYTES = 32;

export function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  // Back the view with a plain ArrayBuffer so it is directly assignable to Web Crypto's BufferSource.
  const bytes = new Uint8Array(new ArrayBuffer(length));
  crypto.getRandomValues(bytes);
  return bytes;
}

export function toHex(bytes: Uint8Array): string {
  let out = '';
  for (const byte of bytes) out += byte.toString(16).padStart(2, '0');
  return out;
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const normalised = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalised + '='.repeat((4 - (normalised.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

/** SHA-256 hex digest. Used to store session tokens (the raw token never touches the DB). */
export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  return toHex(new Uint8Array(digest));
}

async function derivePassword(
  password: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number,
  keyBytes: number,
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: PBKDF2_HASH, salt, iterations },
    key,
    keyBytes * 8,
  );
  return new Uint8Array(bits);
}

/** Constant-time-ish byte comparison (no early exit over the compared bytes). */
function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= (a[i] as number) ^ (b[i] as number);
  return diff === 0;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(PBKDF2_SALT_BYTES);
  const derived = await derivePassword(password, salt, PBKDF2_ITERATIONS, PBKDF2_KEY_BYTES);
  return `${PBKDF2_PREFIX}$${PBKDF2_ITERATIONS}$${bytesToBase64Url(salt)}$${bytesToBase64Url(derived)}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  try {
    const parts = stored.split('$');
    if (parts.length !== 4 || parts[0] !== PBKDF2_PREFIX) return false;
    const iterations = Number.parseInt(parts[1] ?? '', 10);
    if (!Number.isFinite(iterations) || iterations < 10_000 || iterations > 1_000_000) return false;
    const salt = base64UrlToBytes(parts[2] ?? '');
    const expected = base64UrlToBytes(parts[3] ?? '');
    if (salt.length < 8 || salt.length > 64) return false;
    if (expected.length < 16 || expected.length > 64) return false;
    const derived = await derivePassword(password, salt, iterations, expected.length);
    return timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

/**
 * A lazily created dummy hash so logins for unknown usernames still perform a
 * PBKDF2 derivation and do not reveal account existence through timing.
 */
let dummyHashPromise: Promise<string> | null = null;

export async function verifyDummyPassword(password: string): Promise<void> {
  if (!dummyHashPromise) dummyHashPromise = hashPassword('timing-equalisation-only');
  await verifyPassword(password, await dummyHashPromise);
}
