/** Server-only password hashing helpers.
 *
 *  Uses Node's built-in `crypto.scrypt` so we avoid pulling in `bcrypt` /
 *  `argon2` deps. Each hash carries its own 16-byte salt; the stored
 *  format is `salt-hex:hash-hex` (lowercase, no padding). Verification
 *  re-derives the hash from the user-supplied password and compares with
 *  `timingSafeEqual` so the response time leaks nothing about correctness.
 */

import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const scryptAsync = promisify(scrypt) as (
  password: string,
  salt: Buffer,
  keylen: number,
) => Promise<Buffer>;

const KEY_LEN = 32;
const SALT_LEN = 16;

export async function hashPassword(plaintext: string): Promise<string> {
  const salt = randomBytes(SALT_LEN);
  const derived = await scryptAsync(plaintext, salt, KEY_LEN);
  return `${salt.toString("hex")}:${derived.toString("hex")}`;
}

export async function verifyPassword(
  plaintext: string,
  stored: string,
): Promise<boolean> {
  const [saltHex, hashHex] = stored.split(":");
  if (!saltHex || !hashHex) return false;
  let salt: Buffer;
  let expected: Buffer;
  try {
    salt = Buffer.from(saltHex, "hex");
    expected = Buffer.from(hashHex, "hex");
  } catch {
    return false;
  }
  if (expected.length === 0) return false;
  const derived = await scryptAsync(plaintext, salt, expected.length);
  if (derived.length !== expected.length) return false;
  return timingSafeEqual(derived, expected);
}
