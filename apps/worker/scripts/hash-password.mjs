#!/usr/bin/env node
/**
 * Generates a PBKDF2-SHA256 hash in the exact format the Cloudflare Worker
 * stores (`pbkdf2$150000$<salt-b64url>$<hash-b64url>`).
 *
 * Useful for emergency admin recovery: if the ADMIN_PASSWORD secret is lost or
 * the admin account already exists (changing the secret never overwrites an
 * existing admin), you can set a new password hash directly in the D1 console.
 *
 * Usage:
 *   npm run cf:hash-password -- 'NewAdminPass9'
 *   npm run cf:hash-password -- 'NewAdminPass9' admin
 *
 * The second argument is the admin username (default: admin); it only affects
 * the printed SQL snippet. The output contains a one-way hash, not the password,
 * but treat it as sensitive: anyone with it can update the admin row.
 */
import crypto from 'node:crypto';

const ITERATIONS = 150_000;
const SALT_BYTES = 16;
const KEY_BYTES = 32;

const password = process.argv[2] ?? '';
const username = (process.argv[3] ?? 'admin').trim().toLowerCase();
if (!password) {
  console.error("Usage: npm run cf:hash-password -- '<new-password>' [admin-username]");
  process.exit(1);
}
if (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password) || /\s/.test(password)) {
  console.error('Password should be 8–72 characters and contain both letters and digits (no spaces).');
  process.exit(1);
}

const toBase64Url = (buffer) =>
  buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const salt = crypto.randomBytes(SALT_BYTES);
const derived = crypto.pbkdf2Sync(password, salt, ITERATIONS, KEY_BYTES, 'sha256');
const stored = `pbkdf2$${ITERATIONS}$${toBase64Url(salt)}$${toBase64Url(derived)}`;

console.log(stored);
console.error('\n--- Emergency admin password reset (Cloudflare dashboard → D1 → christmas-tree → Console) ---');
console.error(`UPDATE users SET password_hash = '${stored}' WHERE username_key = '${username.replace(/'/g, "''")}' AND role = 'admin';`);
console.error(`DELETE FROM sessions WHERE user_id = (SELECT id FROM users WHERE username_key = '${username.replace(/'/g, "''")}');`);
console.error('Then log in again as the admin user. (Alternatively, log in and use account settings.)');
